import { promises as fsp } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { ActorDTO, ChangeSetDTO, ChangeSetDetailDTO, ChangeStatus, FileChangeDTO } from '../../shared/models';
import type { ProjectWorkspace } from '../projects/workspace';
import { unifiedDiff } from '../util/diff';
import { TypedEmitter } from '../util/emitter';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { ensureDir, looksBinary, readJsonFile, writeFileAtomic, writeJsonFile } from '../util/fs';
import { sha256 } from '../util/hash';
import { newId, nowIso } from '../util/ids';
import { BlobStore } from './blobs';
import type { LedgerService } from './ledger';

export const editSchema = z.object({
  path: z.string().min(1).max(4096),
  kind: z.enum(['create', 'modify', 'delete']),
  /** Full new content (create, or modify-by-replacement). */
  content: z.string().max(5_000_000).optional(),
  /** Targeted replacements for modify. Each `search` must match exactly once unless replaceAll is set. */
  replacements: z
    .array(z.object({ search: z.string().min(1), replace: z.string(), replaceAll: z.boolean().optional() }))
    .max(200)
    .optional(),
});
export type EditInput = z.infer<typeof editSchema>;

interface ChangeRecord extends ChangeSetDTO {
  blobs: Record<string, { before: string | null; after: string | null }>;
}

export interface ProposeInput {
  projectId: string;
  title: string;
  description: string;
  actor: ActorDTO;
  edits: EditInput[];
  taskId?: string;
  sessionId?: string;
}

function applyReplacements(path: string, text: string, reps: NonNullable<EditInput['replacements']>): string {
  let out = text;
  for (const r of reps) {
    const first = out.indexOf(r.search);
    if (first < 0) throw new AqlyntError(ErrorCodes.Conflict, `Search text not found in ${path}: ${r.search.slice(0, 80)}`);
    if (r.replaceAll) {
      out = out.split(r.search).join(r.replace);
    } else {
      if (out.indexOf(r.search, first + r.search.length) >= 0) {
        throw new AqlyntError(ErrorCodes.Conflict, `Search text is ambiguous (multiple matches) in ${path}: ${r.search.slice(0, 80)}`);
      }
      out = out.slice(0, first) + r.replace + out.slice(first + r.search.length);
    }
  }
  return out;
}

/**
 * Proposed changes ("change sets"). Agents never write project files directly: they propose,
 * the proposal is approved (by policy or a human), and apply snapshots the prior content so the
 * change can be reverted. Apply and revert both detect concurrent modification and refuse to clobber.
 */
export class ChangeService {
  readonly events = new TypedEmitter<{ changed: { projectId: string; change: ChangeSetDTO } }>();

  constructor(
    private readonly projectDir: (projectId: string) => string,
    private readonly workspace: (projectId: string) => Promise<ProjectWorkspace>,
    private readonly ledger: LedgerService,
  ) {}

  private blobs(projectId: string): BlobStore {
    return new BlobStore(join(this.projectDir(projectId), 'blobs'));
  }

  private file(projectId: string, id: string): string {
    if (!/^chg_[a-z0-9]+$/.test(id)) throw new AqlyntError(ErrorCodes.InvalidInput, 'Invalid change id');
    return join(this.projectDir(projectId), 'changes', `${id}.json`);
  }

  private async load(projectId: string, id: string): Promise<ChangeRecord> {
    const rec = await readJsonFile<ChangeRecord>(this.file(projectId, id));
    if (!rec) throw new AqlyntError(ErrorCodes.NotFound, `Unknown change: ${id}`);
    return rec;
  }

  private async save(rec: ChangeRecord): Promise<void> {
    rec.updatedAt = nowIso();
    await writeJsonFile(this.file(rec.projectId, rec.id), rec);
    this.events.emit('changed', { projectId: rec.projectId, change: this.toDto(rec) });
  }

  private toDto(rec: ChangeRecord): ChangeSetDTO {
    const { blobs: _blobs, ...dto } = rec;
    return dto;
  }

  /** Resolve edits against a workspace into before/after contents (no side effects). */
  private async compute(ws: ProjectWorkspace, edits: EditInput[]): Promise<Array<{ rel: string; abs: string; kind: EditInput['kind']; before: string | null; after: string | null }>> {
    if (edits.length === 0) throw new AqlyntError(ErrorCodes.InvalidInput, 'A change must contain at least one edit');
    const out: Array<{ rel: string; abs: string; kind: EditInput['kind']; before: string | null; after: string | null }> = [];
    const seen = new Set<string>();
    for (const edit of edits.map((e) => editSchema.parse(e))) {
      const { abs, rel, exists } = await ws.resolve(edit.path);
      if (!rel || rel === '.') throw new AqlyntError(ErrorCodes.InvalidInput, 'Cannot edit the project root');
      if (seen.has(rel)) throw new AqlyntError(ErrorCodes.InvalidInput, `Duplicate edit for ${rel}`);
      seen.add(rel);
      if (rel === '.git' || rel.startsWith('.git/')) throw new AqlyntError(ErrorCodes.PermissionDenied, 'Edits inside .git are not allowed');

      let before: string | null = null;
      if (exists) {
        const st = await fsp.stat(abs);
        if (!st.isFile()) throw new AqlyntError(ErrorCodes.InvalidInput, `Not a file: ${rel}`);
        const buf = await fsp.readFile(abs);
        if (looksBinary(buf)) throw new AqlyntError(ErrorCodes.InvalidInput, `Binary files cannot be edited through change proposals: ${rel}`);
        before = buf.toString('utf8');
      }
      let after: string | null;
      switch (edit.kind) {
        case 'create':
          if (exists) throw new AqlyntError(ErrorCodes.Conflict, `Cannot create ${rel}: file already exists (use modify)`);
          after = edit.content ?? '';
          break;
        case 'modify':
          if (!exists || before === null) throw new AqlyntError(ErrorCodes.NotFound, `Cannot modify ${rel}: file does not exist (use create)`);
          if (edit.content !== undefined) after = edit.content;
          else if (edit.replacements?.length) after = applyReplacements(rel, before, edit.replacements);
          else throw new AqlyntError(ErrorCodes.InvalidInput, `Modify of ${rel} needs content or replacements`);
          break;
        case 'delete':
          if (!exists) throw new AqlyntError(ErrorCodes.NotFound, `Cannot delete ${rel}: file does not exist`);
          after = null;
          break;
      }
      out.push({ rel, abs, kind: edit.kind, before, after });
    }
    return out;
  }

  /**
   * Isolated workspaces (e.g. a git worktree used by a parallel evaluation run) are disposable copies:
   * edits are written directly there, never to the user's project.
   */
  async writeIsolated(ws: ProjectWorkspace, edits: EditInput[]): Promise<FileChangeDTO[]> {
    const computed = await this.compute(ws, edits);
    const files: FileChangeDTO[] = [];
    for (const c of computed) {
      if (c.after === null) await fsp.rm(c.abs, { force: true });
      else {
        await ensureDir(dirname(c.abs));
        await writeFileAtomic(c.abs, c.after);
      }
      const { stats } = unifiedDiff(c.rel, c.before, c.after);
      files.push({ path: c.rel, kind: c.kind, beforeHash: c.before === null ? null : sha256(c.before), afterHash: c.after === null ? null : sha256(c.after), additions: stats.additions, deletions: stats.deletions });
    }
    return files;
  }

  async propose(input: ProposeInput): Promise<ChangeSetDetailDTO> {
    const ws = await this.workspace(input.projectId);
    const blobs = this.blobs(input.projectId);
    const files: FileChangeDTO[] = [];
    const recBlobs: ChangeRecord['blobs'] = {};
    const diffs: Array<{ path: string; diff: string }> = [];
    for (const { rel, kind, before, after } of await this.compute(ws, input.edits)) {
      const beforeBlob = before === null ? null : await blobs.put(before);
      const afterBlob = after === null ? null : await blobs.put(after);
      recBlobs[rel] = { before: beforeBlob, after: afterBlob };
      const { diff, stats } = unifiedDiff(rel, before, after);
      diffs.push({ path: rel, diff });
      files.push({
        path: rel,
        kind,
        beforeHash: before === null ? null : sha256(before),
        afterHash: after === null ? null : sha256(after),
        additions: stats.additions,
        deletions: stats.deletions,
      });
    }

    const rec: ChangeRecord = {
      id: newId('chg'),
      projectId: input.projectId,
      title: input.title,
      description: input.description,
      status: 'pending',
      actor: input.actor,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      files,
      blobs: recBlobs,
    };
    await ensureDir(join(this.projectDir(input.projectId), 'changes'));
    await this.save(rec);
    await this.ledger.append(input.projectId, {
      type: 'change.proposed',
      actor: input.actor,
      summary: `Proposed change: ${input.title}`,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      data: { changeId: rec.id, files: files.map((f) => ({ path: f.path, kind: f.kind, additions: f.additions, deletions: f.deletions })) },
    });
    return { ...this.toDto(rec), diffs };
  }

  async list(projectId: string, status?: ChangeStatus): Promise<ChangeSetDTO[]> {
    const dir = join(this.projectDir(projectId), 'changes');
    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return [];
    }
    const out: ChangeSetDTO[] = [];
    for (const n of names.filter((x) => x.endsWith('.json'))) {
      const rec = await readJsonFile<ChangeRecord>(join(dir, n)).catch(() => undefined);
      if (rec && (!status || rec.status === status)) out.push(this.toDto(rec));
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async get(projectId: string, id: string): Promise<ChangeSetDetailDTO> {
    const rec = await this.load(projectId, id);
    const blobs = this.blobs(projectId);
    const diffs: Array<{ path: string; diff: string }> = [];
    for (const f of rec.files) {
      const b = rec.blobs[f.path]!;
      const before = b.before ? await blobs.getText(b.before) : null;
      const after = b.after ? await blobs.getText(b.after) : null;
      diffs.push({ path: f.path, diff: unifiedDiff(f.path, before, after).diff });
    }
    return { ...this.toDto(rec), diffs };
  }

  private async currentHash(ws: ProjectWorkspace, rel: string): Promise<string | null> {
    const { abs, exists } = await ws.resolve(rel);
    if (!exists) return null;
    return sha256(await fsp.readFile(abs, 'utf8'));
  }

  private async writeState(ws: ProjectWorkspace, blobs: BlobStore, rel: string, blob: string | null): Promise<void> {
    const { abs } = await ws.resolve(rel);
    if (blob === null) {
      await fsp.rm(abs, { force: true });
    } else {
      await ensureDir(dirname(abs));
      await writeFileAtomic(abs, await blobs.get(blob));
    }
  }

  /** Apply a pending change. Caller is responsible for authorization (Guard / user action). */
  async apply(projectId: string, id: string, actor: ActorDTO, extra: { checkpointId?: string } = {}): Promise<ChangeSetDTO> {
    const rec = await this.load(projectId, id);
    if (rec.status !== 'pending') throw new AqlyntError(ErrorCodes.Conflict, `Change ${id} is ${rec.status}, not pending`);
    const ws = await this.workspace(projectId);
    const blobs = this.blobs(projectId);

    const conflicts: string[] = [];
    for (const f of rec.files) if ((await this.currentHash(ws, f.path)) !== f.beforeHash) conflicts.push(f.path);
    if (conflicts.length) {
      rec.status = 'conflict';
      await this.save(rec);
      await this.ledger.append(projectId, {
        type: 'change.conflict',
        actor,
        summary: `Conflict applying: ${rec.title}`,
        data: { changeId: id, conflicts },
        ...(rec.taskId ? { taskId: rec.taskId } : {}),
      });
      throw new AqlyntError(ErrorCodes.Conflict, `Files changed since the proposal was made: ${conflicts.join(', ')}`);
    }

    const written: string[] = [];
    try {
      for (const f of rec.files) {
        await this.writeState(ws, blobs, f.path, rec.blobs[f.path]!.after);
        written.push(f.path);
      }
    } catch (err) {
      // Roll back partially applied files to their snapshots.
      for (const p of written) await this.writeState(ws, blobs, p, rec.blobs[p]!.before).catch(() => undefined);
      throw err;
    }
    rec.status = 'applied';
    if (extra.checkpointId) rec.checkpointId = extra.checkpointId;
    await this.save(rec);
    await this.ledger.append(projectId, {
      type: 'change.applied',
      actor,
      summary: `Applied change: ${rec.title}`,
      data: { changeId: id, files: rec.files.map((f) => f.path), proposedBy: rec.actor },
      ...(rec.taskId ? { taskId: rec.taskId } : {}),
      ...(rec.sessionId ? { sessionId: rec.sessionId } : {}),
    });
    return this.toDto(rec);
  }

  async reject(projectId: string, id: string, actor: ActorDTO, reason = 'rejected'): Promise<ChangeSetDTO> {
    const rec = await this.load(projectId, id);
    if (rec.status !== 'pending' && rec.status !== 'conflict') throw new AqlyntError(ErrorCodes.Conflict, `Change ${id} is ${rec.status}`);
    rec.status = 'rejected';
    await this.save(rec);
    await this.ledger.append(projectId, {
      type: 'change.rejected',
      actor,
      summary: `Rejected change: ${rec.title}`,
      data: { changeId: id, reason },
      ...(rec.taskId ? { taskId: rec.taskId } : {}),
    });
    return this.toDto(rec);
  }

  async revert(projectId: string, id: string, actor: ActorDTO): Promise<ChangeSetDTO> {
    const rec = await this.load(projectId, id);
    if (rec.status !== 'applied') throw new AqlyntError(ErrorCodes.Conflict, `Only applied changes can be reverted (status: ${rec.status})`);
    const ws = await this.workspace(projectId);
    const blobs = this.blobs(projectId);
    const conflicts: string[] = [];
    for (const f of rec.files) if ((await this.currentHash(ws, f.path)) !== f.afterHash) conflicts.push(f.path);
    if (conflicts.length) {
      throw new AqlyntError(
        ErrorCodes.Conflict,
        `Cannot revert safely: files were modified after the change was applied (${conflicts.join(', ')}). Restore a checkpoint instead.`,
      );
    }
    for (const f of rec.files) await this.writeState(ws, blobs, f.path, rec.blobs[f.path]!.before);
    rec.status = 'reverted';
    await this.save(rec);
    await this.ledger.append(projectId, {
      type: 'change.reverted',
      actor,
      summary: `Reverted change: ${rec.title}`,
      data: { changeId: id, files: rec.files.map((f) => f.path) },
      ...(rec.taskId ? { taskId: rec.taskId } : {}),
    });
    return this.toDto(rec);
  }
}
