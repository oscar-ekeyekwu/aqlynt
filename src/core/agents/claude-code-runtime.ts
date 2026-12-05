import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { ActorDTO, ToolCallKind, ToolCallStatus } from '../../shared/models';
import { buildEnv, killTree, runCommand, spawnControlled } from '../exec/runner';
import type { LedgerService } from '../ledger/ledger';
import { AqlyntError, ErrorCodes, toErrorMessage } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import type { Logger } from '../util/logger';
import { agentInstructions } from './instructions';
import type { AgentSession, SessionBinding, SessionEventSink, TurnResult } from './types';

/** Name AQLYNT's MCP server is registered under; Claude Code exposes its tools as mcp__aqlynt__<tool>. */
const AQLYNT_SERVER = 'aqlynt';
const TOOL_PREFIX = `mcp__${AQLYNT_SERVER}__`;

/**
 * The only options a user may add to a Claude Code agent. Everything else (tools, permissions, MCP,
 * settings sources) is fixed by AQLYNT, so an edited launch can never re-enable Claude Code's own shell
 * or file tools or skip permission checks.
 */
const USER_FLAGS = new Set(['--model', '--effort', '--fallback-model']);
const FLAG_VALUE = /^[A-Za-z0-9._:/[\]-]{1,100}$/;

/** Returns a user-facing problem with the launch arguments, or null when they are acceptable. */
export function claudeCodeArgsProblem(args: readonly string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const eq = arg.indexOf('=');
    const flag = arg.startsWith('--') && eq > 0 ? arg.slice(0, eq) : arg;
    if (!USER_FLAGS.has(flag)) {
      return `"${arg}" is not allowed for Claude Code agents. Only --model, --effort and --fallback-model can be set; AQLYNT sets the other options itself.`;
    }
    const value = flag === arg ? args[++i] : arg.slice(eq + 1);
    if (value === undefined || value.startsWith('-') || !FLAG_VALUE.test(value)) return `${flag} needs a plain value, for example "${flag} ${flag === '--effort' ? 'high' : 'sonnet'}".`;
  }
  return null;
}

/** Who pays for a Claude Code session, as far as AQLYNT can tell without reading any credential. */
export type ClaudeCodeBilling =
  | { kind: 'subscription'; plan?: string }
  | { kind: 'api-key' }
  | { kind: 'other'; method: string }
  | { kind: 'unknown'; reason: string };

// Only these fields are kept; account email and organisation are dropped by the schema.
const authStatusSchema = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().optional(),
  apiProvider: z.string().optional(),
  subscriptionType: z.string().nullable().optional(),
});

/**
 * Asks the installed CLI how it is signed in (`claude auth status --json`). Runs at session start, never
 * during detection. A credential AQLYNT injects (ANTHROPIC_API_KEY) takes precedence over any login.
 */
export async function checkClaudeCodeSignIn(command: string, env: Record<string, string>, cwd: string): Promise<ClaudeCodeBilling> {
  if (env.ANTHROPIC_API_KEY) return { kind: 'api-key' };
  const r = await runCommand({ command, args: ['auth', 'status', '--json'], cwd, env, envMode: 'scrubbed', timeoutMs: 20_000, maxOutputBytes: 64 * 1024 });
  let status: z.infer<typeof authStatusSchema> | undefined;
  const start = r.stdout.indexOf('{');
  if (start >= 0) {
    try {
      const parsed = authStatusSchema.safeParse(JSON.parse(r.stdout.slice(start)));
      if (parsed.success) status = parsed.data;
    } catch {
      // not JSON: older CLI versions print text
    }
  }
  if (!status) return { kind: 'unknown', reason: r.timedOut ? 'the check timed out' : (r.error ?? `\`claude auth status\` exited with code ${r.exitCode ?? 'n/a'}`) };
  if (!status.loggedIn) {
    throw new AqlyntError(ErrorCodes.Unavailable, 'Claude Code is not signed in. Open a terminal, run `claude` and sign in with your Claude account (or run `claude auth login`), then start the session again.');
  }
  if (status.apiProvider && status.apiProvider !== 'firstParty') return { kind: 'other', method: status.apiProvider };
  if (status.authMethod === 'claude.ai') return { kind: 'subscription', ...(status.subscriptionType ? { plan: status.subscriptionType } : {}) };
  return { kind: 'other', method: status.authMethod ?? 'an unknown method' };
}

function billingNotice(b: ClaudeCodeBilling): { level: 'info' | 'warning'; text: string } {
  switch (b.kind) {
    case 'subscription': {
      const plan = b.plan ? ` ${b.plan.charAt(0).toUpperCase()}${b.plan.slice(1)}` : '';
      return { level: 'info', text: `Claude Code is signed in with your Claude${plan} subscription. Usage counts against your plan's limits; no API credits are used.` };
    }
    case 'api-key':
      return { level: 'warning', text: 'Claude Code will use the API key from your AQLYNT provider settings, so usage is billed as API credits rather than to a Claude subscription.' };
    case 'other':
      return { level: 'info', text: `Claude Code is signed in with ${b.method}; usage is billed to that account.` };
    case 'unknown':
      return { level: 'warning', text: `Could not confirm how Claude Code is signed in (${b.reason}). Run \`claude auth status\` in a terminal to check who is billed.` };
  }
}

// ───────────── stream-json lines (only the fields AQLYNT uses) ─────────────

const contentBlockSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
  thinking: z.string().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  input: z.unknown().optional(),
  tool_use_id: z.string().optional(),
  content: z.unknown().optional(),
  is_error: z.boolean().optional(),
});
type ContentBlock = z.infer<typeof contentBlockSchema>;

const usageSchema = z.object({
  input_tokens: z.number().optional(),
  output_tokens: z.number().optional(),
  cache_read_input_tokens: z.number().optional(),
  cache_creation_input_tokens: z.number().optional(),
});

const lineSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('system'),
    subtype: z.string().optional(),
    session_id: z.string().optional(),
    apiKeySource: z.string().optional(),
    mcp_servers: z.array(z.object({ name: z.string(), status: z.string() })).optional(),
  }),
  z.object({ type: z.literal('stream_event'), event: z.object({ type: z.string(), index: z.number().optional(), message: z.object({ id: z.string().optional() }).optional(), content_block: z.object({ type: z.string() }).optional(), delta: z.object({ type: z.string(), text: z.string().optional(), thinking: z.string().optional() }).optional() }) }),
  z.object({ type: z.literal('assistant'), message: z.object({ id: z.string().optional(), content: z.array(contentBlockSchema), usage: usageSchema.optional() }) }),
  z.object({ type: z.literal('user'), message: z.object({ content: z.union([z.string(), z.array(contentBlockSchema)]) }) }),
  z.object({ type: z.literal('rate_limit_event'), rate_limit_info: z.object({ status: z.string(), resetsAt: z.number().optional(), rateLimitType: z.string().optional() }) }),
  z.object({
    type: z.literal('result'),
    subtype: z.string(),
    is_error: z.boolean().optional(),
    result: z.string().optional(),
    stop_reason: z.string().nullable().optional(),
    errors: z.array(z.string()).optional(),
    total_cost_usd: z.number().optional(),
    usage: usageSchema.optional(),
    modelUsage: z.record(z.string(), z.object({ contextWindow: z.number().optional() })).optional(),
  }),
]);
type Line = z.infer<typeof lineSchema>;

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c: unknown) => (typeof c === 'object' && c !== null && 'text' in c && typeof c.text === 'string' ? c.text : ''))
    .filter(Boolean)
    .join('\n');
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const RATE_LIMIT_LABEL: Record<string, string> = { five_hour: '5-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus' };

export interface ClaudeCodeHost {
  binding: SessionBinding;
  actor: ActorDTO;
  ledger: LedgerService;
  logger: Logger;
  emit: SessionEventSink;
  projectName: string;
  /** Display title and timeline kind for one of AQLYNT's tools (by its plain name, e.g. read_file). */
  describeTool(name: string): { title: string; kind: ToolCallKind } | undefined;
}

export interface ClaudeCodeLaunch {
  /** Resolved path of the installed `claude` executable. */
  command: string;
  /** User-chosen options, checked by claudeCodeArgsProblem. */
  args: string[];
  /** Extra environment, including credentials the user mapped from AQLYNT's provider settings. */
  env: Record<string, string>;
  /** AQLYNT's MCP bridge for this session, when it is running. */
  bridge?: { command: string; args: string[]; endpoint: string; token: string };
}

interface StreamedText {
  id: string;
  role: 'agent' | 'thought';
  text: string;
  done: boolean;
}

type TurnOutcome = { ok: TurnResult } | { err: Error };

/**
 * Runs the user's own, unmodified Claude Code CLI as an agent, under whatever sign-in that CLI already
 * has (a Claude subscription, or an API key). Each turn is one `claude --print` process that resumes the
 * same conversation; cancelling kills that process tree.
 *
 * Claude Code's built-in tools are switched off, so it can only act through AQLYNT's MCP tools, which
 * apply workspace confinement, permissions, approvals, change proposals and the audit ledger. Project
 * Claude settings (hooks, MCP servers) are not loaded because --print skips Claude Code's trust prompt.
 */
export class ClaudeCodeSession implements AgentSession {
  readonly runtime = 'claude-code' as const;

  private conversationId: string = randomUUID();
  private conversationStarted = false;
  private workDir: string | null = null;
  private child: ChildProcess | null = null;
  private cancelRequested = false;
  private closed = false;
  private apiKeySource = 'none';
  private apiKeyWarned = false;
  private costUsd = 0;
  private contextUsed = 0;
  private lastRateLimitStatus = 'allowed';
  private readonly toolCalls = new Map<string, { title: string; kind: ToolCallKind; status: ToolCallStatus; locations?: Array<{ path: string }>; detail?: string }>();
  private readonly streamed = new Map<string, StreamedText[]>();
  private readonly blocks = new Map<number, StreamedText>();
  private streamMessageId: string | null = null;

  private constructor(
    private readonly host: ClaudeCodeHost,
    private readonly launch: ClaudeCodeLaunch,
    readonly billing: ClaudeCodeBilling,
  ) {}

  static async start(host: ClaudeCodeHost, launch: ClaudeCodeLaunch): Promise<ClaudeCodeSession> {
    const problem = claudeCodeArgsProblem(launch.args);
    if (problem) throw new AqlyntError(ErrorCodes.InvalidInput, problem);
    const billing = await checkClaudeCodeSignIn(launch.command, launch.env, host.binding.workspace.root);
    const s = new ClaudeCodeSession(host, launch, billing);
    try {
      s.workDir = await mkdtemp(join(tmpdir(), 'aqlynt-claude-'));
      // Neither file holds a secret: the bridge token reaches the relay through the inherited environment.
      await writeFile(join(s.workDir, 'mcp.json'), JSON.stringify(s.mcpConfig()), 'utf8');
      await writeFile(join(s.workDir, 'instructions.md'), agentInstructions(host.projectName), 'utf8');
    } catch (err) {
      await s.dispose();
      throw new AqlyntError(ErrorCodes.Internal, `Could not prepare the Claude Code session: ${toErrorMessage(err)}`);
    }
    const notice = billingNotice(billing);
    host.emit({ type: 'notice', id: newId('evt'), level: notice.level, text: notice.text, ts: nowIso() });
    return s;
  }

  private mcpConfig(): { mcpServers: Record<string, unknown> } {
    const b = this.launch.bridge;
    if (!b) return { mcpServers: {} };
    return { mcpServers: { [AQLYNT_SERVER]: { type: 'stdio', command: b.command, args: b.args, env: { ELECTRON_RUN_AS_NODE: '1', AQLYNT_BRIDGE: b.endpoint } } } };
  }

  private turnArgs(): string[] {
    const dir = this.workDir!;
    return [
      ...this.launch.args,
      '--print',
      '--input-format', 'text',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--tools', '',
      '--strict-mcp-config',
      '--mcp-config', join(dir, 'mcp.json'),
      '--allowedTools', `mcp__${AQLYNT_SERVER}`,
      // Anything not allowed above is refused instead of prompting (there is no terminal to prompt in).
      '--permission-mode', 'dontAsk',
      '--setting-sources', 'user',
      '--append-system-prompt-file', join(dir, 'instructions.md'),
      ...(this.conversationStarted ? ['--resume', this.conversationId] : ['--session-id', this.conversationId]),
    ];
  }

  private turnEnv(): Record<string, string> {
    return {
      ...this.launch.env,
      // Wait for AQLYNT's tools to connect before the first model call instead of starting without them.
      MCP_CONNECTION_NONBLOCKING: '0',
      ...(this.launch.bridge ? { AQLYNT_TOKEN: this.launch.bridge.token } : {}),
    };
  }

  async prompt(text: string, signal: AbortSignal): Promise<TurnResult> {
    if (this.closed || !this.workDir) throw new AqlyntError(ErrorCodes.AgentError, 'Session is not ready');
    if (signal.aborted) return { stopReason: 'cancelled' };
    this.cancelRequested = false;
    const onAbort = (): void => void this.cancel();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await this.runTurn(text);
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.streamed.clear();
      this.blocks.clear();
      this.streamMessageId = null;
    }
  }

  private runTurn(text: string): Promise<TurnResult> {
    return new Promise<TurnResult>((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = spawnControlled(this.launch.command, this.turnArgs(), {
          cwd: this.host.binding.workspace.root,
          // Scrubbed: a stray ANTHROPIC_API_KEY in AQLYNT's own environment must not silently switch billing.
          env: buildEnv('scrubbed', this.turnEnv()),
          stdio: ['pipe', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
        });
      } catch (err) {
        reject(new AqlyntError(ErrorCodes.AgentError, `Could not start Claude Code: ${toErrorMessage(err)}`));
        return;
      }
      this.child = child;
      let outcome: TurnOutcome | null = null;
      let settled = false;
      let stdoutBuf = '';
      let stderrTail = '';
      let grace: NodeJS.Timeout | undefined;

      const settle = (code: number | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(grace);
        if (this.child === child) this.child = null;
        if (outcome && 'ok' in outcome) resolve(outcome.ok);
        else if (outcome) reject(outcome.err);
        else if (this.cancelRequested) resolve({ stopReason: 'cancelled' });
        else {
          const tail = stderrTail.trim().split('\n').slice(-5).join('\n');
          reject(new AqlyntError(ErrorCodes.AgentError, `Claude Code exited (code ${code ?? 'n/a'}) before finishing the turn.${tail ? `\n${tail}` : ''}`));
        }
      };

      child.stdout!.setEncoding('utf8');
      child.stdout!.on('data', (d: string) => {
        stdoutBuf += d;
        let nl: number;
        while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (!line) continue;
          const r = this.onLine(line);
          if (r && !outcome) {
            outcome = r;
            // Claude Code exits by itself after its result; stop it if it lingers.
            grace = setTimeout(() => void killTree(child), 5000);
            grace.unref();
          }
        }
      });
      child.stderr!.setEncoding('utf8');
      child.stderr!.on('data', (d: string) => {
        stderrTail = (stderrTail + d).slice(-8000);
      });
      child.once('error', (err) => {
        if (!outcome) outcome = { err: new AqlyntError(ErrorCodes.AgentError, `Could not start Claude Code: ${err.message}`) };
        if (child.pid === undefined) settle(null);
      });
      child.once('close', (code) => settle(code));
      // The prompt goes through stdin so no user text is ever placed on a command line.
      child.stdin!.on('error', () => undefined);
      child.stdin!.end(text);
    });
  }

  async cancel(): Promise<void> {
    this.cancelRequested = true;
    const child = this.child;
    if (child) await killTree(child);
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.cancel();
    if (this.workDir) await rm(this.workDir, { recursive: true, force: true }).catch(() => undefined);
  }

  // ───────────── stream-json → AQLYNT events ─────────────

  private onLine(line: string): TurnOutcome | null {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      this.host.logger.debug('Ignoring non-JSON output from Claude Code', { length: line.length });
      return null;
    }
    const parsed = lineSchema.safeParse(json);
    // Other message kinds (hook events, status updates, compaction notices) are not shown.
    if (!parsed.success) return null;
    const msg: Line = parsed.data;
    switch (msg.type) {
      case 'system':
        this.onSystem(msg);
        return null;
      case 'stream_event':
        this.onStreamEvent(msg.event);
        return null;
      case 'assistant':
        this.onAssistant(msg.message);
        return null;
      case 'user':
        if (Array.isArray(msg.message.content)) this.onToolResults(msg.message.content);
        return null;
      case 'rate_limit_event':
        this.onRateLimit(msg.rate_limit_info);
        return null;
      case 'result':
        return this.onResult(msg);
    }
  }

  private notice(level: 'info' | 'warning' | 'error', text: string): void {
    this.host.emit({ type: 'notice', id: newId('evt'), level, text, ts: nowIso() });
  }

  private onSystem(msg: Extract<Line, { type: 'system' }>): void {
    if (msg.subtype !== 'init') return;
    if (msg.session_id) this.conversationId = msg.session_id;
    this.conversationStarted = true;
    if (msg.apiKeySource) this.apiKeySource = msg.apiKeySource;
    if (this.apiKeySource !== 'none' && this.billing.kind === 'subscription' && !this.apiKeyWarned) {
      this.apiKeyWarned = true;
      this.notice('warning', `Claude Code is using an API key (${this.apiKeySource}) instead of your subscription, so this usage is billed as API credits. Check your Claude Code settings for an API key or apiKeyHelper.`);
    }
    if (this.launch.bridge) {
      const status = msg.mcp_servers?.find((s) => s.name === AQLYNT_SERVER)?.status ?? 'missing';
      if (status !== 'connected') this.notice('warning', `AQLYNT's tools did not connect to Claude Code (status: ${status}). Claude cannot read or change the project in this turn.`);
    }
  }

  private onStreamEvent(e: Extract<Line, { type: 'stream_event' }>['event']): void {
    switch (e.type) {
      case 'message_start':
        this.streamMessageId = e.message?.id ?? null;
        this.blocks.clear();
        break;
      case 'content_block_start': {
        const type = e.content_block?.type;
        if (e.index === undefined || (type !== 'text' && type !== 'thinking')) break;
        const entry: StreamedText = { id: newId('msg'), role: type === 'text' ? 'agent' : 'thought', text: '', done: false };
        this.blocks.set(e.index, entry);
        if (this.streamMessageId) this.streamed.set(this.streamMessageId, [...(this.streamed.get(this.streamMessageId) ?? []), entry]);
        break;
      }
      case 'content_block_delta': {
        const entry = e.index === undefined ? undefined : this.blocks.get(e.index);
        const chunk = e.delta?.type === 'text_delta' ? e.delta.text : e.delta?.type === 'thinking_delta' ? e.delta.thinking : undefined;
        if (!entry || !chunk) break;
        entry.text += chunk;
        this.host.emit({ type: 'message', id: entry.id, role: entry.role, text: entry.text, ts: nowIso() });
        break;
      }
      default:
        break;
    }
  }

  private onAssistant(message: Extract<Line, { type: 'assistant' }>['message']): void {
    for (const block of message.content) {
      if (block.type === 'text' || block.type === 'thinking') {
        const text = (block.type === 'text' ? block.text : block.thinking) ?? '';
        if (!text) continue;
        const role = block.type === 'text' ? 'agent' : 'thought';
        // The complete block replaces what was streamed for it, so nothing is shown twice.
        const entry = message.id ? this.streamed.get(message.id)?.find((s) => s.role === role && !s.done) : undefined;
        if (entry) entry.done = true;
        this.host.emit({ type: 'message', id: entry?.id ?? newId('msg'), role, text, ts: nowIso() });
      } else if (block.type === 'tool_use' && block.id) {
        this.onToolUse(block);
      }
    }
    const u = message.usage;
    if (u) this.contextUsed = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  }

  private recordToolCall(toolCallId: string): void {
    const tc = this.toolCalls.get(toolCallId);
    if (!tc) return;
    this.host.emit({ type: 'tool_call', id: `tc_${toolCallId}`, toolCallId, ...tc, ts: nowIso() });
    // Inputs and results stay out of the ledger: the tool executor already audits each call it runs.
    const { binding, actor } = this.host;
    void this.host.ledger
      .append(binding.projectId, {
        type: 'agent.tool_call',
        actor,
        sessionId: binding.sessionId,
        ...(binding.taskId ? { taskId: binding.taskId } : {}),
        summary: `${tc.title} [${tc.status}]`,
        data: { toolCallId, kind: tc.kind, status: tc.status, locations: tc.locations?.slice(0, 20), via: 'claude-code' },
      })
      .catch((err: unknown) => this.host.logger.warn('Failed to record a Claude Code tool call', { error: toErrorMessage(err) }));
  }

  private onToolUse(block: ContentBlock): void {
    const name = block.name ?? 'tool';
    const own = name.startsWith(TOOL_PREFIX) ? name.slice(TOOL_PREFIX.length) : undefined;
    const known = own ? this.host.describeTool(own) : undefined;
    const input = isRecord(block.input) ? block.input : {};
    const path = typeof input.path === 'string' ? input.path : undefined;
    this.toolCalls.set(block.id!, {
      title: known?.title ?? own ?? name,
      kind: known?.kind ?? 'other',
      status: 'in_progress',
      ...(path ? { locations: [{ path }] } : {}),
      detail: JSON.stringify(input, null, 2).slice(0, 2000),
    });
    this.recordToolCall(block.id!);
  }

  private onToolResults(content: ContentBlock[]): void {
    for (const block of content) {
      if (block.type !== 'tool_result' || !block.tool_use_id) continue;
      const tc = this.toolCalls.get(block.tool_use_id);
      if (!tc) continue;
      tc.status = block.is_error ? 'failed' : 'completed';
      const text = resultText(block.content).slice(0, 2000);
      if (text) tc.detail = text;
      this.recordToolCall(block.tool_use_id);
    }
  }

  private onRateLimit(info: Extract<Line, { type: 'rate_limit_event' }>['rate_limit_info']): void {
    if (info.status === this.lastRateLimitStatus) return;
    this.lastRateLimitStatus = info.status;
    if (info.status === 'allowed') return;
    const window = RATE_LIMIT_LABEL[info.rateLimitType ?? ''] ?? (info.rateLimitType?.replace(/_/g, ' ') || 'usage');
    const resets = info.resetsAt ? `; it resets at ${new Date(info.resetsAt * 1000).toLocaleString()}` : '';
    const reached = info.status === 'rejected';
    this.notice(reached ? 'error' : 'warning', `Your Claude plan's ${window} limit ${reached ? 'has been reached' : 'is nearly used up'}${resets}.`);
  }

  private onResult(msg: Extract<Line, { type: 'result' }>): TurnOutcome {
    const u = msg.usage;
    // Claude Code reports an API-equivalent price even on a subscription; it is only a charge with an API key.
    const billedPerToken = this.apiKeySource !== 'none';
    if (billedPerToken && msg.total_cost_usd) this.costUsd += msg.total_cost_usd;
    const size = Math.max(0, ...Object.values(msg.modelUsage ?? {}).map((m) => m.contextWindow ?? 0));
    this.host.emit({
      type: 'usage',
      id: newId('evt'),
      ...(this.contextUsed ? { used: this.contextUsed } : {}),
      ...(size ? { size } : {}),
      ...(billedPerToken ? { costUsd: this.costUsd } : {}),
      ts: nowIso(),
    });
    const usage: TurnResult['usage'] = {
      inputTokens: (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0),
      outputTokens: u?.output_tokens ?? 0,
      ...(billedPerToken && msg.total_cost_usd !== undefined ? { costUsd: msg.total_cost_usd } : {}),
    };
    if (msg.subtype === 'success' && !msg.is_error) return { ok: { stopReason: msg.stop_reason ?? 'end_turn', usage } };
    if (msg.subtype === 'error_max_turns') return { ok: { stopReason: 'max_turn_requests', usage } };
    const reason = msg.result?.trim() || msg.errors?.join('; ') || msg.subtype;
    return { err: new AqlyntError(ErrorCodes.AgentError, `Claude Code stopped: ${reason}`) };
  }
}
