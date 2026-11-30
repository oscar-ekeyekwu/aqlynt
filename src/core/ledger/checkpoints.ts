import { promises as fsp } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ActorDTO, CheckpointDTO, CheckpointDiffDTO, RestoreResultDTO } from '../../shared/models';
import type { GitService } from '../git/git';
import type { ProjectWorkspace } from '../projects/workspace';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { ensureDir, readJsonFile, writeFileAtomic, writeJsonFile } from '../util/fs';
import { sha256 } from '../util/hash';
import { newId, nowIso } from '../util/ids';
import { BlobStore } from './blobs';
import type { LedgerService } from './ledger';

interface CheckpointRecord extends CheckpointDTO {
  commit?: string;
  tree?: string;
  /** snapshot strategy: path → blob hash */
  manifest?: Record<string, string>;
}

const SNAPSHOT_MAX_FILE = 5 * 1024 * 1024;
const SNAPSHOT_MAX_TOTAL = 1024 * 1024 * 1024;
const SNAPSHOT_MAX_FILES = 25_000;

/**
 * Recovery points. With Git available the working tree is captured as an unreferenced commit
 * (temporary index; HEAD, index and files untouched) pinned under `refs/aqlynt/checkpoints/<id>`.
 * Without Git, a content-addressed file snapshot is taken (deduplicated across checkpoints).
 * Restoring first takes an automatic checkpoint so restores are themselves reversible.
 */
export class CheckpointService {
  constructor(
    private readonly projectDir: (projectId: string) => string,
    private readonly workspace: (projectId: string) => Promise<ProjectWorkspace>,
    private readonly git: GitService,
    private readonly ledger: LedgerService,
  ) {}

  private file(projectId: string, id: string): string {
    if (!/^ckp_[a-z0-9]+$/.test(id)) throw new AqlyntError(ErrorCodes.InvalidInput, 'Invalid checkpoint id');
    return join(this.projectDir(projectId), 'checkpoints', `${id}.json`);
  }

  private blobs(projectId: string): BlobStore {
    return new BlobStore(join(this.projectDir(projectId), 'blobs'));
  }

  private async load(projectId: string, id: string): Promise<CheckpointRecord> {
    const rec = await readJsonFile<CheckpointRecord>(this.file(projectId, id));
    if (!rec) throw new AqlyntError(ErrorCodes.NotFound, `Unknown checkpoint: ${id}`);
    return rec;
  }

  private toDto(rec: CheckpointRecord): CheckpointDTO {
    const { commit: _c, tree: _t, manifest: _m, ...dto } = rec;
    return dto;
  }

  async list(projectId: string): Promise<CheckpointDTO[]> {
    const dir = join(this.projectDir(projectId), 'checkpoints');
    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return [];
    }
    const out: CheckpointDTO[] = [];
    for (const n of names.filter((x) => x.endsWith('.json'))) {
      const rec = await readJsonFile<CheckpointRecord>(join(dir, n)).catch(() => undefined);
      if (rec) out.push(this.toDto(rec));
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async create(projectId: string, label: string, actor: ActorDTO, ctx: { taskId?: string; sessionId?: string } = {}): Promise<CheckpointDTO> {
    const ws = await this.workspace(projectId);
    const id = newId('ckp');
    let rec: CheckpointRecord;
    if (await this.git.isRepo(ws.root)) {
      const { commit, tree } = await this.git.snapshotCommit(ws.root, `aqlynt checkpoint: ${label}`);
      const ref = `refs/aqlynt/checkpoints/${id}`;
      await this.git.updateRef(ws.root, ref, commit);
      rec = { id, projectId, label, createdAt: nowIso(), strategy: 'git', ref, commit, tree, fileCount: 0, partial: false, actor };
    } else {
      const blobs = this.blobs(projectId);
      const manifest: Record<string, string> = {};
      let total = 0;
      let partial = false;
      for await (const f of ws.walk({ maxFiles: SNAPSHOT_MAX_FILES + 1 })) {
        if (Object.keys(manifest).length >= SNAPSHOT_MAX_FILES || total + f.size > SNAPSHOT_MAX_TOTAL) {
          partial = true;
          break;
        }
        if (f.size > SNAPSHOT_MAX_FILE) {
          partial = true;
          continue;
        }
        try {
          manifest[f.rel] = await blobs.put(await fsp.readFile(f.abs));
          total += f.size;
        } catch {
          partial = true;
        }
      }
      rec = { id, projectId, label, createdAt: nowIso(), strategy: 'snapshot', manifest, fileCount: Object.keys(manifest).length, partial, actor };
    }
    await ensureDir(join(this.projectDir(projectId), 'checkpoints'));
    await writeJsonFile(this.file(projectId, id), rec);
    await this.ledger.append(projectId, {
      type: 'checkpoint.created',
      actor,
      summary: `Checkpoint: ${label}`,
      data: { checkpointId: id, strategy: rec.strategy, ref: rec.ref, partial: rec.partial, fileCount: rec.fileCount },
      ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
      ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
    });
    return this.toDto(rec);
  }

  async diff(projectId: string, id: string): Promise<CheckpointDiffDTO> {
    const rec = await this.load(projectId, id);
    const ws = await this.workspace(projectId);
    const changed: CheckpointDiffDTO['changed'] = [];
    if (rec.strategy === 'git' && rec.tree) {
      const { tree: currentTree } = await this.git.snapshotCommit(ws.root, 'aqlynt diff probe');
      for (const d of await this.git.diffTrees(ws.root, rec.tree, currentTree)) {
        changed.push({ path: d.path, status: d.status.startsWith('A') ? 'added' : d.status.startsWith('D') ? 'deleted' : 'modified' });
      }
    } else {
      const manifest = rec.manifest ?? {};
      const seen = new Set<string>();
      for await (const f of ws.walk({ maxFiles: SNAPSHOT_MAX_FILES * 2 })) {
        seen.add(f.rel);
        const before = manifest[f.rel];
        if (!before) {
          changed.push({ path: f.rel, status: 'added' });
        } else if (f.size <= SNAPSHOT_MAX_FILE && sha256(await fsp.readFile(f.abs)) !== before) {
          changed.push({ path: f.rel, status: 'modified' });
        }
      }
      for (const p of Object.keys(manifest)) if (!seen.has(p)) changed.push({ path: p, status: 'deleted' });
    }
    return { checkpointId: id, changed: changed.sort((a, b) => a.path.localeCompare(b.path)) };
  }

  /** Restore the working tree (optionally limited to `paths`) to the checkpoint. Caller authorizes. */
  async restore(projectId: string, id: string, actor: ActorDTO, paths?: string[]): Promise<RestoreResultDTO> {
    const rec = await this.load(projectId, id);
    const ws = await this.workspace(projectId);
    const { changed } = await this.diff(projectId, id);
    const filter = paths ? new Set(paths) : null;
    const targets = changed.filter((c) => !filter || filter.has(c.path));
    const result: RestoreResultDTO = { checkpointId: id, restored: [], removed: [], skipped: [] };
    if (targets.length === 0) return result;

    // Make the restore itself reversible.
    const safety = await this.create(projectId, `Before restoring "${rec.label}"`, { kind: 'system' });

    if (rec.strategy === 'git' && rec.commit) {
      const toRestore = targets.filter((t) => t.status !== 'added').map((t) => t.path);
      await this.git.restoreWorktree(ws.root, rec.commit, toRestore);
      result.restored.push(...toRestore);
    } else {
      const blobs = this.blobs(projectId);
      for (const t of targets.filter((x) => x.status !== 'added')) {
        const hash = rec.manifest?.[t.path];
        if (!hash) {
          result.skipped.push({ path: t.path, reason: 'not in snapshot' });
          continue;
        }
        const { abs } = await ws.resolve(t.path);
        await ensureDir(dirname(abs));
        await writeFileAtomic(abs, await blobs.get(hash));
        result.restored.push(t.path);
      }
    }
    for (const t of targets.filter((x) => x.status === 'added')) {
      try {
        const { abs } = await ws.resolve(t.path);
        await fsp.rm(abs, { force: true });
        result.removed.push(t.path);
      } catch (err) {
        result.skipped.push({ path: t.path, reason: (err as Error).message });
      }
    }
    await this.ledger.append(projectId, {
      type: 'checkpoint.restored',
      actor,
      summary: `Restored checkpoint: ${rec.label}`,
      data: { checkpointId: id, safetyCheckpointId: safety.id, restored: result.restored, removed: result.removed, skipped: result.skipped },
    });
    return result;
  }
}
