import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ActorDTO, RunCandidateDTO, RunDTO } from '../../shared/models';
import type { SessionManager } from '../agents/sessions';
import type { GitService } from '../git/git';
import type { ChangeService } from '../ledger/changes';
import type { LedgerService } from '../ledger/ledger';
import type { Guard } from '../permissions/guard';
import type { ProjectRegistry } from '../projects/registry';
import { ProjectWorkspace } from '../projects/workspace';
import { TypedEmitter } from '../util/emitter';
import { AqlyntError, ErrorCodes, toErrorMessage } from '../util/errors';
import { readJsonFile, writeJsonFile } from '../util/fs';
import { newId, nowIso } from '../util/ids';
import type { Logger } from '../util/logger';

export interface OrchestratorDeps {
  sessions: SessionManager;
  projects: ProjectRegistry;
  git: GitService;
  changes: ChangeService;
  ledger: LedgerService;
  guard: Guard;
  worktreesDir: string;
  logger: Logger;
}

/**
 * Parallel and collaborative multi-agent runs with evaluation.
 *  - parallel: the same task goes to several agents at once. With Git, each runs in its own detached
 *    worktree (true isolation; the original project is never touched); without Git, agents run in
 *    proposal-only mode (writes become pending proposals the user can compare and apply).
 *  - collaborative: an implementer works on the project, then a reviewer critiques the result.
 * Every run records evaluation metrics that feed routing history.
 */
export class Orchestrator {
  readonly events = new TypedEmitter<{ changed: RunDTO }>();
  private readonly controllers = new Map<string, AbortController>();

  constructor(private readonly deps: OrchestratorDeps) {}

  private file(projectId: string, runId: string): string {
    return join(this.deps.projects.projectDataDir(projectId), 'runs', `${runId}.json`);
  }

  private async save(run: RunDTO): Promise<void> {
    const snapshot = structuredClone(run);
    await writeJsonFile(this.file(run.projectId, run.id), snapshot);
    this.events.emit('changed', snapshot);
  }

  async list(projectId: string): Promise<RunDTO[]> {
    const { readdir } = await import('node:fs/promises');
    const dir = join(this.deps.projects.projectDataDir(projectId), 'runs');
    const names = await readdir(dir).catch(() => [] as string[]);
    const out: RunDTO[] = [];
    for (const n of names.filter((x) => x.endsWith('.json'))) {
      const r = await readJsonFile<RunDTO>(join(dir, n)).catch(() => undefined);
      if (r) out.push(r);
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async start(input: { projectId: string; task: string; mode: 'parallel' | 'collaborative'; agentIds: string[]; routingDecisionId?: string }): Promise<RunDTO> {
    if (input.mode === 'collaborative' && input.agentIds.length < 2) throw new AqlyntError(ErrorCodes.InvalidInput, 'Collaborative runs need an implementer and a reviewer.');
    const project = await this.deps.projects.get(input.projectId);
    const run: RunDTO = {
      id: newId('run'),
      projectId: project.id,
      task: input.task,
      mode: input.mode,
      status: 'running',
      createdAt: nowIso(),
      ...(input.routingDecisionId ? { routingDecisionId: input.routingDecisionId } : {}),
      candidates: input.agentIds.map((agentId, i): RunCandidateDTO => ({
        id: newId('cand'),
        agentId,
        agentName: agentId,
        role: input.mode === 'parallel' ? 'solo' : i === 0 ? 'implementer' : 'reviewer',
        status: 'running',
        startedAt: nowIso(),
        changeSetIds: [],
        filesChanged: 0,
        linesChanged: 0,
        workspace: 'project',
      })),
    };
    const actor: ActorDTO = { kind: 'user' };
    await this.deps.guard.authorize({
      projectId: project.id,
      capability: 'agent.session',
      actor,
      title: `${input.mode === 'parallel' ? 'Parallel' : 'Collaborative'} run with ${input.agentIds.length} agents`,
      detail: `Task: ${input.task.slice(0, 1000)}\nAgents: ${input.agentIds.join(', ')}`,
    });
    await this.deps.ledger.append(project.id, { type: 'orchestration.started', actor, summary: `${run.mode} run: ${input.task.slice(0, 100)}`, data: { runId: run.id, agents: input.agentIds } });
    await mkdir(join(this.deps.projects.projectDataDir(project.id), 'runs'), { recursive: true });
    await this.save(run);
    const controller = new AbortController();
    this.controllers.set(run.id, controller);
    void (input.mode === 'parallel' ? this.runParallel(run, controller.signal) : this.runCollaborative(run, controller.signal))
      .catch((err) => this.deps.logger.error('orchestration failed', { error: toErrorMessage(err) }))
      .finally(() => this.controllers.delete(run.id));
    return run;
  }

  async cancel(runId: string): Promise<void> {
    this.controllers.get(runId)?.abort();
  }

  private async runCandidate(run: RunDTO, cand: RunCandidateDTO, prompt: string, opts: { isolated?: ProjectWorkspace; proposalOnly?: boolean }, signal: AbortSignal): Promise<void> {
    const started = Date.now();
    let sessionId: string | undefined;
    try {
      const s = await this.deps.sessions.start({
        projectId: run.projectId,
        agentId: cand.agentId,
        title: `Run ${run.id.slice(-6)} · ${cand.role}`,
        ...(opts.isolated ? { isolatedWorkspace: opts.isolated } : {}),
        ...(opts.proposalOnly ? { proposalOnly: true } : {}),
      });
      sessionId = s.id;
      cand.sessionId = s.id;
      cand.agentName = s.agentName;
      await this.save(run);
      const onAbort = (): void => void this.deps.sessions.cancel(s.id).catch(() => undefined);
      signal.addEventListener('abort', onAbort, { once: true });
      const result = await this.deps.sessions.promptAndWait(s.id, prompt);
      signal.removeEventListener('abort', onAbort);
      cand.stopReason = result.stopReason;
      cand.status = result.stopReason === 'cancelled' ? 'cancelled' : 'completed';
    } catch (err) {
      cand.status = signal.aborted ? 'cancelled' : 'failed';
      cand.summary = toErrorMessage(err).slice(0, 500);
    } finally {
      cand.finishedAt = nowIso();
      cand.durationMs = Date.now() - started;
      if (sessionId) {
        const transcript = await this.deps.sessions.transcript(sessionId).catch(() => []);
        const last = [...transcript].reverse().find((e) => e.type === 'message' && e.role === 'agent');
        if (last && last.type === 'message' && !cand.summary) cand.summary = last.text.slice(-1500);
        await this.deps.sessions.close(sessionId).catch(() => undefined);
      }
    }
  }

  private async measureWorktree(root: string, cand: RunCandidateDTO): Promise<void> {
    try {
      const st = await this.deps.git.status(root);
      cand.filesChanged = st.files.length;
      const { diff } = await this.deps.git.diff(root, { maxBytes: 4 * 1024 * 1024 });
      cand.linesChanged = diff.split('\n').filter((l) => (l.startsWith('+') || l.startsWith('-')) && !l.startsWith('+++') && !l.startsWith('---')).length;
    } catch {
      // measurement is best-effort
    }
  }

  private async runParallel(run: RunDTO, signal: AbortSignal): Promise<void> {
    const ws = await this.deps.projects.workspace(run.projectId);
    const useWorktrees = await this.deps.git.isRepo(ws.root);
    const worktrees: string[] = [];
    let base: string | undefined;
    if (useWorktrees) {
      // Snapshot the current working tree (including uncommitted changes) as the common starting point.
      base = (await this.deps.git.snapshotCommit(ws.root, `aqlynt run ${run.id} base`)).commit;
      await this.deps.git.updateRef(ws.root, `refs/aqlynt/runs/${run.id}/base`, base);
    }
    await Promise.all(
      run.candidates.map(async (cand) => {
        if (useWorktrees && base) {
          const dir = join(this.deps.worktreesDir, run.id, cand.id);
          await mkdir(join(this.deps.worktreesDir, run.id), { recursive: true });
          await this.deps.git.worktreeAdd(ws.root, dir, base);
          worktrees.push(dir);
          cand.workspace = 'worktree';
          const isolated = await ProjectWorkspace.open(dir);
          await this.runCandidate(run, cand, run.task, { isolated }, signal);
          await this.measureWorktree(dir, cand);
          // Preserve the candidate's result as a commit so it survives worktree cleanup.
          try {
            const snap = await this.deps.git.snapshotCommit(dir, `aqlynt run ${run.id} ${cand.agentId}`);
            await this.deps.git.updateRef(ws.root, `refs/aqlynt/runs/${run.id}/${cand.id}`, snap.commit);
          } catch (err) {
            this.deps.logger.warn('Could not snapshot candidate worktree', { error: toErrorMessage(err) });
          }
        } else {
          cand.workspace = 'proposal-only';
          await this.runCandidate(run, cand, run.task, { proposalOnly: true }, signal);
          const changes = (await this.deps.changes.list(run.projectId, 'pending')).filter((c) => c.sessionId === cand.sessionId);
          cand.changeSetIds = changes.map((c) => c.id);
          cand.filesChanged = new Set(changes.flatMap((c) => c.files.map((f) => f.path))).size;
          cand.linesChanged = changes.reduce((x, c) => x + c.files.reduce((y, f) => y + f.additions + f.deletions, 0), 0);
        }
        await this.save(run);
      }),
    );
    for (const dir of worktrees) {
      await this.deps.git.worktreeRemove(ws.root, dir).catch(() => undefined);
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    await this.finish(run, signal);
  }

  private async runCollaborative(run: RunDTO, signal: AbortSignal): Promise<void> {
    const [implementer, ...reviewers] = run.candidates;
    await this.runCandidate(run, implementer!, run.task, {}, signal);
    const changes = (await this.deps.changes.list(run.projectId)).filter((c) => c.sessionId === implementer!.sessionId);
    implementer!.changeSetIds = changes.map((c) => c.id);
    implementer!.filesChanged = new Set(changes.flatMap((c) => c.files.map((f) => f.path))).size;
    implementer!.linesChanged = changes.reduce((x, c) => x + c.files.reduce((y, f) => y + f.additions + f.deletions, 0), 0);
    await this.save(run);
    const reviewPrompt = [
      `Review the work another engineer just did for this task:`,
      `"""${run.task}"""`,
      changes.length ? `Their change sets: ${changes.map((c) => `${c.id} (${c.status}): ${c.title} — files ${c.files.map((f) => f.path).join(', ')}`).join('\n')}` : 'They made no recorded file changes.',
      implementer!.summary ? `Their summary:\n${implementer!.summary}` : '',
      'Use git_diff, list_changes and read_file to inspect the result. Run tests if targets exist. Report concrete defects with file/line, risks, and whether the task is complete. Do not modify files.',
    ]
      .filter(Boolean)
      .join('\n\n');
    for (const r of reviewers) {
      if (signal.aborted) {
        r.status = 'cancelled';
        continue;
      }
      await this.runCandidate(run, r, reviewPrompt, { proposalOnly: true }, signal);
      await this.save(run);
    }
    await this.finish(run, signal);
  }

  private async finish(run: RunDTO, signal: AbortSignal): Promise<void> {
    run.status = signal.aborted ? 'cancelled' : run.candidates.every((c) => c.status === 'failed') ? 'failed' : 'completed';
    for (const c of run.candidates) {
      await this.deps.ledger.append(run.projectId, {
        type: 'evaluation.recorded',
        actor: { kind: 'system' },
        summary: `${c.agentName}: ${c.status} in ${Math.round((c.durationMs ?? 0) / 1000)}s`,
        data: { runId: run.id, agentId: c.agentId, role: c.role, status: c.status, durationMs: c.durationMs, filesChanged: c.filesChanged, linesChanged: c.linesChanged, workspace: c.workspace },
      });
    }
    await this.deps.ledger.append(run.projectId, { type: 'orchestration.completed', actor: { kind: 'system' }, summary: `${run.mode} run ${run.status}`, data: { runId: run.id } });
    await this.save(run);
  }

  async rate(projectId: string | undefined, runId: string, candidateId: string, rating: number): Promise<RunDTO> {
    const projects = projectId ? [projectId] : (await this.deps.projects.list()).map((p) => p.id);
    for (const pid of projects) {
      const run = await readJsonFile<RunDTO>(this.file(pid, runId)).catch(() => undefined);
      if (!run) continue;
      const cand = run.candidates.find((c) => c.id === candidateId);
      if (!cand) throw new AqlyntError(ErrorCodes.NotFound, 'Unknown candidate');
      cand.rating = rating;
      await this.deps.ledger.append(pid, { type: 'evaluation.recorded', actor: { kind: 'user' }, summary: `Rated ${cand.agentName}: ${rating}/5`, data: { runId, agentId: cand.agentId, rating } });
      await this.save(run);
      return run;
    }
    throw new AqlyntError(ErrorCodes.NotFound, `Unknown run: ${runId}`);
  }
}
