import { promises as fsp } from 'node:fs';
import { z } from 'zod';
import type { CommandTargetDTO } from '../../shared/models';
import { editSchema } from '../ledger/changes';
import { runCommand } from '../exec/runner';
import { globToRegExp } from '../projects/ignore';
import { CODE_LANGUAGES, detectLanguage } from '../projects/languages';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { looksBinary } from '../util/fs';
import { parseDiagnostics, summarizeTestOutput } from './diagnostics';
import { defineTool, type EngineeringTool, type ToolContext, type ToolServices } from './types';

const relPath = z.string().max(4096).describe('Project-relative path (forward slashes).');

function tail(text: string, max = 20_000): string {
  return text.length > max ? `…[${text.length - max} earlier characters omitted]\n${text.slice(-max)}` : text;
}

async function resolveTarget(services: ToolServices, ctx: ToolContext, kind: CommandTargetDTO['kind'], targetId?: string): Promise<CommandTargetDTO> {
  const targets = (await services.targets(ctx.projectId)).filter((t) => t.kind === kind);
  if (targets.length === 0) throw new AqlyntError(ErrorCodes.Unavailable, `No ${kind} targets detected for this project (see list_command_targets).`);
  if (!targetId) return targets[0]!;
  const t = targets.find((x) => x.id === targetId);
  if (!t) throw new AqlyntError(ErrorCodes.NotFound, `Unknown ${kind} target: ${targetId}. Available: ${targets.map((x) => x.id).join(', ')}`);
  return t;
}

async function runTarget(services: ToolServices, ctx: ToolContext, target: CommandTargetDTO, timeoutSec?: number) {
  const ws = await services.workspace(ctx);
  const { abs } = await ws.resolve(target.cwd || '.');
  const settings = await services.settings();
  const result = await runCommand({
    command: target.command,
    args: target.args,
    cwd: abs,
    envMode: 'scrubbed',
    env: { CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' },
    timeoutMs: Math.min(timeoutSec ?? settings.execution.commandTimeoutSec, settings.execution.commandTimeoutSec) * 1000,
    maxOutputBytes: settings.execution.maxOutputKb * 1024,
    signal: ctx.signal,
  });
  await services.ledger.append(ctx.projectId, {
    type: 'command.executed',
    actor: ctx.actor,
    summary: `${target.command} ${target.args.join(' ')} → ${result.timedOut ? 'timeout' : `exit ${result.exitCode}`}`,
    data: { command: target.command, args: target.args, cwd: target.cwd, exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs, truncated: result.truncated },
    ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
    ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
  });
  return { ws, result };
}

const commandDescribe = (kind: CommandTargetDTO['kind']) =>
  async (input: { targetId?: string | undefined }, ctx: ToolContext, services: ToolServices) => {
    const t = await resolveTarget(services, ctx, kind, input.targetId);
    return {
      title: `Run ${kind}: ${t.label}`,
      detail: `Command: ${t.command} ${t.args.join(' ')}\nWorking directory: ${t.cwd || '(project root)'}\nRuns project code with your user permissions (no shell, scrubbed credentials, time-limited).`,
      grantKey: `command.${kind}:${t.id}`,
    };
  };

export function createToolCatalog(): EngineeringTool[] {
  const tools: EngineeringTool[] = [
    defineTool({
      name: 'project_overview',
      title: 'Project overview',
      description: 'Summary of the project: languages, build manifests, entry points, Git state, available command targets and the project knowledge summary. Start here.',
      category: 'project',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({}),
      async run(_i, ctx, s) {
        const project = await s.project(ctx.projectId);
        const idx = await (await s.index(ctx.projectId)).ensure();
        const ws = await s.workspace(ctx);
        const git = await s.git.status(ws.root).catch(() => null);
        const targets = await s.targets(ctx.projectId);
        return {
          name: project.name,
          indexedAt: idx.summary.indexedAt,
          files: idx.summary.fileCount,
          languages: idx.summary.languages.slice(0, 12),
          manifests: idx.summary.manifests.map((m) => ({ path: m.path, kind: m.kind, name: m.name, scripts: Object.keys(m.scripts ?? {}).slice(0, 30) })),
          entryPoints: idx.summary.entryPoints,
          git: git && git.isRepo ? { branch: git.branch, head: git.head, changedFiles: git.files.length, ahead: git.ahead, behind: git.behind } : { repository: false },
          commandTargets: targets.map((t) => ({ id: t.id, kind: t.kind, label: t.label })),
          knowledge: await s.knowledge.forProject(ctx.projectId).summary(),
        };
      },
    }),
    defineTool({
      name: 'project_metadata',
      title: 'Project metadata',
      description: 'Detailed build-manifest metadata (package names, scripts, dependencies) for all manifests or one manifest path.',
      category: 'metadata',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ manifest: relPath.optional() }),
      async run(i, ctx, s, audit) {
        const idx = await (await s.index(ctx.projectId)).ensure();
        const manifests = idx.summary.manifests.filter((m) => !i.manifest || m.path === i.manifest);
        for (const m of manifests) audit.files.add(m.path);
        return { manifests };
      },
    }),
    defineTool({
      name: 'list_files',
      title: 'List files',
      description: 'List files and directories. With `glob`, searches the whole project (e.g. "**/*.test.ts"). Ignored paths (.gitignore, node_modules, build output) are excluded.',
      category: 'files',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({
        path: relPath.optional(),
        glob: z.string().max(500).optional(),
        depth: z.number().int().min(1).max(6).optional(),
        limit: z.number().int().min(1).max(5000).optional(),
      }),
      async run(i, ctx, s) {
        const ws = await s.workspace(ctx);
        const limit = i.limit ?? 500;
        if (i.glob) {
          const re = globToRegExp(i.glob);
          const prefix = i.path ? `${ws.resolveLexical(i.path).rel}/` : '';
          const files: Array<{ path: string; size: number }> = [];
          for await (const f of ws.walk()) {
            if (prefix && !f.rel.startsWith(prefix)) continue;
            if (re.test(f.rel)) files.push({ path: f.rel, size: f.size });
            if (files.length >= limit) break;
          }
          return { files, truncated: files.length >= limit };
        }
        const out: Array<{ path: string; kind: string; size?: number }> = [];
        const visit = async (dir: string, depth: number): Promise<void> => {
          for (const e of await ws.listDir(dir)) {
            if (e.ignored) continue;
            if (out.length >= limit) return;
            out.push({ path: e.path, kind: e.kind, ...(e.size !== undefined ? { size: e.size } : {}) });
            if (e.kind === 'directory' && depth < (i.depth ?? 1)) await visit(e.path, depth + 1);
          }
        };
        await visit(i.path ?? '', 1);
        return { entries: out, truncated: out.length >= limit };
      },
    }),
    defineTool({
      name: 'search_text',
      title: 'Search text',
      description: 'Search file contents (literal or regular expression). Skips binary, very large, ignored and sensitive files.',
      category: 'files',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({
        query: z.string().min(1).max(1000),
        regex: z.boolean().optional(),
        caseSensitive: z.boolean().optional(),
        glob: z.string().max(500).optional(),
        path: relPath.optional(),
        maxResults: z.number().int().min(1).max(2000).optional(),
        contextLines: z.number().int().min(0).max(5).optional(),
      }),
      async run(i, ctx, s) {
        const ws = await s.workspace(ctx);
        let re: RegExp;
        try {
          re = new RegExp(i.regex ? i.query : i.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), i.caseSensitive ? '' : 'i');
        } catch (err) {
          throw new AqlyntError(ErrorCodes.InvalidInput, `Invalid regular expression: ${(err as Error).message}`);
        }
        const glob = i.glob ? globToRegExp(i.glob) : null;
        const prefix = i.path ? `${ws.resolveLexical(i.path).rel}/` : '';
        const max = i.maxResults ?? 200;
        const ctxLines = i.contextLines ?? 0;
        const matches: Array<{ path: string; line: number; text: string; context?: string[] }> = [];
        let skippedSensitive = 0;
        let filesScanned = 0;
        for await (const f of ws.walk()) {
          if (prefix && !f.rel.startsWith(prefix)) continue;
          if (glob && !glob.test(f.rel)) continue;
          if (f.size > 1024 * 1024) continue;
          if (ws.isSensitive(f.rel)) {
            skippedSensitive++;
            continue;
          }
          const buf = await fsp.readFile(f.abs).catch(() => null);
          if (!buf || looksBinary(buf)) continue;
          filesScanned++;
          const lines = buf.toString('utf8').split(/\r?\n/);
          for (let n = 0; n < lines.length; n++) {
            if (re.test(lines[n]!)) {
              matches.push({
                path: f.rel,
                line: n + 1,
                text: lines[n]!.slice(0, 400),
                ...(ctxLines ? { context: lines.slice(Math.max(0, n - ctxLines), n + ctxLines + 1).map((l) => l.slice(0, 400)) } : {}),
              });
              if (matches.length >= max) break;
            }
          }
          if (matches.length >= max) break;
        }
        return { matches, truncated: matches.length >= max, filesScanned, skippedSensitive };
      },
    }),
    defineTool({
      name: 'read_file',
      title: 'Read file',
      description: 'Read a text file (optionally a line range). Sensitive files (.env, keys, credentials) require explicit approval.',
      category: 'files',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ path: relPath, startLine: z.number().int().min(1).optional(), endLine: z.number().int().min(1).optional() }),
      async capabilityFor(i, ctx, s) {
        const ws = await s.workspace(ctx);
        return ws.isSensitive(ws.resolveLexical(i.path).rel) ? 'project.read.sensitive' : 'project.read';
      },
      describe(i) {
        return { title: `Read ${i.path}`, detail: `Read the file ${i.path}${i.startLine ? ` (lines ${i.startLine}–${i.endLine ?? 'end'})` : ''}.`, grantKey: `read:${i.path}` };
      },
      async run(i, ctx, s, audit) {
        const ws = await s.workspace(ctx);
        const f = await ws.readText(i.path);
        audit.files.add(f.path);
        if (f.binary) return { path: f.path, binary: true, size: f.size };
        const lines = f.content.split(/\r?\n/);
        const start = i.startLine ?? 1;
        const end = Math.min(i.endLine ?? lines.length, start + 1999, lines.length);
        return {
          path: f.path,
          startLine: start,
          endLine: end,
          totalLines: lines.length,
          content: lines.slice(start - 1, end).join('\n'),
          truncated: f.truncated || end < lines.length,
          size: f.size,
        };
      },
    }),
    defineTool({
      name: 'git_status',
      title: 'Git status',
      description: 'Current branch, HEAD, ahead/behind and changed files.',
      category: 'git',
      capability: 'git.read',
      readOnly: true,
      requires: ['git'],
      input: z.object({}),
      async run(_i, ctx, s) {
        return s.git.status((await s.workspace(ctx)).root);
      },
    }),
    defineTool({
      name: 'git_diff',
      title: 'Git diff',
      description: 'Unified diff of working-tree changes (or staged changes, or against a ref), optionally limited to a path.',
      category: 'git',
      capability: 'git.read',
      readOnly: true,
      requires: ['git'],
      input: z.object({ path: relPath.optional(), staged: z.boolean().optional(), ref: z.string().max(200).optional() }),
      async run(i, ctx, s) {
        const ws = await s.workspace(ctx);
        const path = i.path ? ws.resolveLexical(i.path).rel || '.' : undefined;
        return s.git.diff(ws.root, { ...(path ? { path } : {}), ...(i.staged ? { staged: true } : {}), ...(i.ref ? { ref: i.ref } : {}) });
      },
    }),
    defineTool({
      name: 'git_log',
      title: 'Git log',
      description: 'Recent commits (optionally for a path).',
      category: 'git',
      capability: 'git.read',
      readOnly: true,
      requires: ['git'],
      input: z.object({ limit: z.number().int().min(1).max(200).optional(), path: relPath.optional() }),
      async run(i, ctx, s) {
        const ws = await s.workspace(ctx);
        return { commits: await s.git.log(ws.root, { ...(i.limit ? { limit: i.limit } : {}), ...(i.path ? { path: ws.resolveLexical(i.path).rel || '.' } : {}) }) };
      },
    }),
    defineTool({
      name: 'find_symbols',
      title: 'Find symbols',
      description: 'Search declared symbols (functions, classes, types, …) by name across source files.',
      category: 'navigation',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ query: z.string().min(1).max(200), kind: z.string().max(30).optional(), limit: z.number().int().min(1).max(500).optional() }),
      async run(i, ctx, s) {
        const table = await (await s.index(ctx.projectId)).symbolTable();
        const q = i.query.toLowerCase();
        const hits = table
          .filter((sym) => sym.name.toLowerCase().includes(q) && (!i.kind || sym.kind === i.kind))
          .sort((a, b) => (a.name.toLowerCase() === q ? -1 : 0) - (b.name.toLowerCase() === q ? -1 : 0) || a.name.length - b.name.length)
          .slice(0, i.limit ?? 100);
        return { symbols: hits, engine: 'aqlynt-index (regex-based; install a language server for precise results)' };
      },
    }),
    defineTool({
      name: 'find_definition',
      title: 'Find definition',
      description: 'Locate where a symbol is declared.',
      category: 'navigation',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ symbol: z.string().min(1).max(200) }),
      async run(i, ctx, s, audit) {
        const table = await (await s.index(ctx.projectId)).symbolTable();
        const defs = table.filter((sym) => sym.name === i.symbol).slice(0, 50);
        for (const d of defs) audit.files.add(d.path);
        return { definitions: defs };
      },
    }),
    defineTool({
      name: 'find_references',
      title: 'Find references',
      description: 'Find whole-word occurrences of a symbol in source files.',
      category: 'navigation',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ symbol: z.string().min(1).max(200).regex(/^[\w$.:]+$/), limit: z.number().int().min(1).max(2000).optional() }),
      async run(i, ctx, s) {
        const ws = await s.workspace(ctx);
        const re = new RegExp(`(^|[^\\w$])${i.symbol.replace(/[.$]/g, '\\$&')}(?![\\w$])`);
        const max = i.limit ?? 300;
        const refs: Array<{ path: string; line: number; text: string }> = [];
        for await (const f of ws.walk()) {
          const lang = detectLanguage(f.rel);
          if (!lang || !CODE_LANGUAGES.has(lang) || f.size > 1024 * 1024 || ws.isSensitive(f.rel)) continue;
          const text = await fsp.readFile(f.abs, 'utf8').catch(() => '');
          const lines = text.split(/\r?\n/);
          for (let n = 0; n < lines.length && refs.length < max; n++) if (re.test(lines[n]!)) refs.push({ path: f.rel, line: n + 1, text: lines[n]!.trim().slice(0, 300) });
          if (refs.length >= max) break;
        }
        return { references: refs, truncated: refs.length >= max };
      },
    }),
    defineTool({
      name: 'list_command_targets',
      title: 'List command targets',
      description: 'Detected test, build and analysis commands for this project. Commands can only be run through these targets.',
      category: 'build',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({}),
      async run(_i, ctx, s) {
        return { targets: await s.targets(ctx.projectId) };
      },
    }),
    defineTool({
      name: 'run_tests',
      title: 'Run tests',
      description: 'Run a detected test target (defaults to the first). Returns pass/fail, counts and the output tail; results are recorded as verified test results.',
      category: 'tests',
      capability: 'command.test',
      readOnly: false,
      requires: [],
      input: z.object({ targetId: z.string().max(500).optional(), timeoutSec: z.number().int().min(5).max(3600).optional() }),
      describe: commandDescribe('test'),
      async run(i, ctx, s, audit) {
        const target = await resolveTarget(s, ctx, 'test', i.targetId);
        const { ws, result } = await runTarget(s, ctx, target, i.timeoutSec);
        const counts = summarizeTestOutput(result.output);
        const passed = result.exitCode === 0 && !result.timedOut;
        const diagnostics = parseDiagnostics(result.output, `test:${target.id}`, ws.root);
        s.diagnostics.set(ctx.projectId, `test:${target.id}`, diagnostics);
        audit.notes = { target: target.id, passed, counts };
        await s.ledger.append(ctx.projectId, {
          type: 'test.result',
          actor: ctx.actor,
          summary: `Tests ${passed ? 'passed' : 'failed'}: ${target.label}`,
          data: { target: target.id, passed, exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs, counts },
          ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
          ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
        });
        if (!ctx.workspaceOverride) {
          await s.knowledge.forProject(ctx.projectId).recordToolResult({
            kind: 'test-result',
            title: `${target.label}: ${passed ? 'passed' : result.timedOut ? 'timed out' : 'failed'}`,
            statement: `Exit ${result.exitCode ?? 'n/a'} in ${Math.round(result.durationMs / 1000)}s${counts.passed !== undefined ? `, ${counts.passed} passed` : ''}${counts.failed !== undefined ? `, ${counts.failed} failed` : ''}.`,
            evidence: [`command: ${target.command} ${target.args.join(' ')}`, `observed at ${new Date().toISOString()}`],
            tags: [target.integrationId],
          });
        }
        return { target: target.id, passed, exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs, counts, diagnostics: diagnostics.slice(0, 100), output: tail(result.output) };
      },
    }),
    defineTool({
      name: 'run_build',
      title: 'Run build',
      description: 'Run a detected build target and collect compiler diagnostics.',
      category: 'build',
      capability: 'command.build',
      readOnly: false,
      requires: [],
      input: z.object({ targetId: z.string().max(500).optional(), timeoutSec: z.number().int().min(5).max(3600).optional() }),
      describe: commandDescribe('build'),
      async run(i, ctx, s, audit) {
        const target = await resolveTarget(s, ctx, 'build', i.targetId);
        const { ws, result } = await runTarget(s, ctx, target, i.timeoutSec);
        const ok = result.exitCode === 0 && !result.timedOut;
        const diagnostics = parseDiagnostics(result.output, `build:${target.id}`, ws.root);
        s.diagnostics.set(ctx.projectId, `build:${target.id}`, diagnostics);
        audit.notes = { target: target.id, ok, diagnostics: diagnostics.length };
        await s.ledger.append(ctx.projectId, {
          type: 'build.result',
          actor: ctx.actor,
          summary: `Build ${ok ? 'succeeded' : 'failed'}: ${target.label}`,
          data: { target: target.id, ok, exitCode: result.exitCode, errors: diagnostics.filter((d) => d.severity === 'error').length, warnings: diagnostics.filter((d) => d.severity === 'warning').length },
          ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
          ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
        });
        if (!ctx.workspaceOverride) {
          await s.knowledge.forProject(ctx.projectId).recordToolResult({
            kind: 'build-result',
            title: `${target.label}: ${ok ? 'succeeded' : 'failed'}`,
            statement: `Exit ${result.exitCode ?? 'n/a'}; ${diagnostics.filter((d) => d.severity === 'error').length} errors, ${diagnostics.filter((d) => d.severity === 'warning').length} warnings.`,
            evidence: [`command: ${target.command} ${target.args.join(' ')}`],
            tags: [target.integrationId],
          });
        }
        return { target: target.id, ok, exitCode: result.exitCode, timedOut: result.timedOut, durationMs: result.durationMs, diagnostics: diagnostics.slice(0, 200), output: tail(result.output) };
      },
    }),
    defineTool({
      name: 'run_analysis',
      title: 'Run static analysis',
      description: 'Run a detected linter / type checker / analyzer and collect diagnostics.',
      category: 'build',
      capability: 'command.analyze',
      readOnly: false,
      requires: [],
      input: z.object({ targetId: z.string().max(500).optional(), timeoutSec: z.number().int().min(5).max(3600).optional() }),
      describe: commandDescribe('analyze'),
      async run(i, ctx, s, audit) {
        const target = await resolveTarget(s, ctx, 'analyze', i.targetId);
        const { ws, result } = await runTarget(s, ctx, target, i.timeoutSec);
        const diagnostics = parseDiagnostics(result.output, `analyze:${target.id}`, ws.root);
        s.diagnostics.set(ctx.projectId, `analyze:${target.id}`, diagnostics);
        audit.notes = { target: target.id, diagnostics: diagnostics.length };
        return { target: target.id, clean: result.exitCode === 0, exitCode: result.exitCode, durationMs: result.durationMs, diagnostics: diagnostics.slice(0, 300), output: tail(result.output, 10_000) };
      },
    }),
    defineTool({
      name: 'get_diagnostics',
      title: 'Get diagnostics',
      description: 'Most recent diagnostics collected from builds, tests and analysis (does not run anything).',
      category: 'build',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ path: relPath.optional(), severity: z.enum(['error', 'warning', 'info']).optional() }),
      async run(i, ctx, s) {
        return {
          sources: s.diagnostics.get(ctx.projectId).map((src) => ({
            source: src.source,
            at: src.at,
            items: src.items.filter((d) => (!i.path || d.path === i.path) && (!i.severity || d.severity === i.severity)).slice(0, 300),
          })),
        };
      },
    }),
    defineTool({
      name: 'propose_change',
      title: 'Propose file changes',
      description:
        'Propose creating, modifying or deleting files. The change is shown to the user as a diff and applied only after approval (policy or human). Every applied change is snapshotted and can be reverted. Prefer `replacements` (exact search/replace) for small edits to large files.',
      category: 'changes',
      capability: 'project.write',
      readOnly: false,
      requires: [],
      selfAuthorizing: true,
      input: z.object({
        title: z.string().min(1).max(200),
        description: z.string().max(5000).optional(),
        edits: z.array(editSchema).min(1).max(100),
        apply: z.boolean().optional().describe('Set false to leave the proposal pending for the user to review later.'),
      }),
      async run(i, ctx, s, audit) {
        if (ctx.workspaceOverride) {
          const files = await s.changes.writeIsolated(ctx.workspaceOverride, i.edits);
          for (const f of files) audit.files.add(f.path);
          audit.notes = { isolated: true };
          return { status: 'applied-in-isolated-workspace', files, message: 'Written to the isolated evaluation workspace only; the user compares results before anything reaches the project.' };
        }
        const proposal = await s.changes.propose({
          projectId: ctx.projectId,
          title: i.title,
          description: i.description ?? '',
          actor: ctx.actor,
          edits: i.edits,
          ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
          ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
        });
        for (const f of proposal.files) audit.files.add(f.path);
        audit.notes = { changeId: proposal.id };
        const files = proposal.files.map((f) => ({ path: f.path, kind: f.kind, additions: f.additions, deletions: f.deletions }));
        if (ctx.proposalOnly || i.apply === false) {
          return { changeId: proposal.id, status: 'pending', files, message: 'Proposal recorded; it will be applied only if the user approves it in Aqlynt.' };
        }
        const combined = proposal.diffs.map((d) => d.diff).join('\n');
        try {
          await s.guard.authorize({
            projectId: ctx.projectId,
            capability: 'project.write',
            actor: ctx.actor,
            title: `Apply change: ${i.title}`,
            detail: `${i.description ?? ''}\n\nFiles:\n${files.map((f) => `  ${f.kind.padEnd(6)} ${f.path} (+${f.additions} −${f.deletions})`).join('\n')}`.trim(),
            diff: combined.length > 200_000 ? `${combined.slice(0, 200_000)}\n…[diff truncated]` : combined,
            ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
            ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
            signal: ctx.signal,
          });
        } catch (err) {
          await s.changes.reject(ctx.projectId, proposal.id, ctx.actor, (err as Error).message).catch(() => undefined);
          return { changeId: proposal.id, status: 'rejected', files, reason: (err as Error).message };
        }
        const applied = await s.changes.apply(ctx.projectId, proposal.id, ctx.actor);
        return { changeId: applied.id, status: applied.status, files, message: 'Applied. The user can revert this change from Aqlynt.' };
      },
    }),
    defineTool({
      name: 'list_changes',
      title: 'List changes',
      description: 'Change proposals for this project and their status (pending, applied, rejected, reverted, conflict).',
      category: 'changes',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ status: z.enum(['pending', 'applied', 'rejected', 'reverted', 'conflict']).optional(), limit: z.number().int().min(1).max(200).optional() }),
      async run(i, ctx, s) {
        const list = await s.changes.list(ctx.projectId, i.status);
        return { changes: list.slice(0, i.limit ?? 50).map((c) => ({ id: c.id, title: c.title, status: c.status, actor: c.actor, createdAt: c.createdAt, files: c.files.map((f) => f.path) })) };
      },
    }),
    defineTool({
      name: 'task_history',
      title: 'Task history',
      description: 'Recent engineering tasks performed in this project, with outcomes.',
      category: 'history',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ limit: z.number().int().min(1).max(100).optional() }),
      async run(i, ctx, s) {
        const ledger = s.ledger.forProject(ctx.projectId);
        const tasks = (await ledger.tasks()).slice(0, i.limit ?? 20);
        const tests = await ledger.query({ types: ['test.result', 'build.result'], limit: 10 });
        return { tasks, recentResults: tests.map((t) => ({ ts: t.ts, type: t.type, summary: t.summary })) };
      },
    }),
    defineTool({
      name: 'knowledge_query',
      title: 'Query project knowledge',
      description: 'Search persistent project knowledge. Each fact is marked verified, hypothesis, stale or rejected — treat hypotheses and stale facts with caution.',
      category: 'knowledge',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({
        kind: z.string().max(30).optional(),
        status: z.enum(['verified', 'hypothesis', 'stale', 'rejected']).optional(),
        text: z.string().max(500).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
      async run(i, ctx, s) {
        const facts = await s.knowledge.forProject(ctx.projectId).list({
          ...(i.kind ? { kind: i.kind } : {}),
          ...(i.status ? { status: i.status } : {}),
          ...(i.text ? { text: i.text } : {}),
          limit: i.limit ?? 50,
        });
        return { facts: facts.map((f) => ({ id: f.id, kind: f.kind, status: f.status, title: f.title, statement: f.statement, source: f.provenance.source, evidence: f.provenance.evidence.slice(0, 5), staleReason: f.staleReason })) };
      },
    }),
    defineTool({
      name: 'record_finding',
      title: 'Record finding',
      description: 'Record a finding about the project in persistent memory. Agent findings are always stored as hypotheses until a human verifies them. Include concrete evidence.',
      category: 'knowledge',
      capability: 'knowledge.write',
      readOnly: false,
      requires: [],
      input: z.object({
        kind: z.enum(['finding', 'issue', 'convention', 'decision', 'architecture', 'module', 'dependency']),
        title: z.string().min(1).max(300),
        statement: z.string().min(1).max(10_000),
        evidence: z.array(z.string().max(1000)).min(1).max(20),
        sourceFiles: z.array(relPath).max(50).optional(),
        tags: z.array(z.string().max(50)).max(20).optional(),
      }),
      describe(i) {
        return { title: `Record ${i.kind}: ${i.title}`, detail: i.statement.slice(0, 2000) };
      },
      async run(i, ctx, s) {
        if (ctx.workspaceOverride) return { recorded: false, reason: 'Findings are not recorded from isolated evaluation runs.' };
        const fact = await s.knowledge.forProject(ctx.projectId).addHypothesis(await s.workspace(ctx), {
          kind: i.kind,
          title: i.title,
          statement: i.statement,
          evidence: i.evidence,
          ...(i.sourceFiles ? { sourceFiles: i.sourceFiles } : {}),
          ...(i.tags ? { tags: i.tags } : {}),
          actor: ctx.actor,
        });
        await s.ledger.append(ctx.projectId, {
          type: 'knowledge.updated',
          actor: ctx.actor,
          summary: `Hypothesis recorded: ${i.title}`,
          data: { factId: fact.id, kind: i.kind },
          ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
          ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
        });
        return { factId: fact.id, status: fact.status };
      },
    }),
    defineTool({
      name: 'list_skills',
      title: 'List skills',
      description: 'Engineering playbooks available in Aqlynt (understand a project, review code, investigate a bug, …).',
      category: 'skills',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({}),
      async run(_i, _ctx, s) {
        const { skills } = await s.skills.list();
        return { skills: skills.map((k) => ({ id: k.id, name: k.name, description: k.description, category: k.category })) };
      },
    }),
    defineTool({
      name: 'get_skill',
      title: 'Get skill',
      description: 'Full playbook for a skill: objective, required context, steps, outputs and verification criteria.',
      category: 'skills',
      capability: 'project.read',
      readOnly: true,
      requires: [],
      input: z.object({ id: z.string().min(1).max(64) }),
      async run(i, _ctx, s) {
        return s.skills.get(i.id);
      },
    }),
  ];
  return tools;
}

export const TOOL_NAMES = createToolCatalog().map((t) => t.name);
