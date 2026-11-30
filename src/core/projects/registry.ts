import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { PolicyPreset } from '../../shared/capabilities';
import type { ProjectSummary } from '../../shared/models';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { ensureDir } from '../util/fs';
import { nowIso } from '../util/ids';
import { JsonStore } from '../util/json-store';
import { ProjectWorkspace } from './workspace';

const projectRecord = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  addedAt: z.string(),
  lastOpenedAt: z.string().nullable(),
  trusted: z.boolean(),
  preset: z.enum(['strict', 'balanced', 'autonomous']),
});
type ProjectRecord = z.infer<typeof projectRecord>;

/** Stable project id derived from the canonical root path (re-adding a folder keeps its history). */
function projectIdFor(root: string): string {
  const key = process.platform === 'win32' || process.platform === 'darwin' ? root.toLowerCase() : root;
  return `prj_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
}

export class ProjectRegistry {
  private readonly store: JsonStore<{ projects: ProjectRecord[] }>;
  private readonly workspaces = new Map<string, ProjectWorkspace>();

  constructor(
    private readonly dataDir: string,
    private readonly isGitRepo: (root: string) => Promise<boolean>,
  ) {
    this.store = new JsonStore(join(dataDir, 'projects.json'), z.object({ projects: z.array(projectRecord) }), () => ({ projects: [] }));
  }

  projectDataDir(projectId: string): string {
    return join(this.dataDir, 'projects', projectId);
  }

  private async toSummary(r: ProjectRecord): Promise<ProjectSummary> {
    return { ...r, isGitRepo: await this.isGitRepo(r.rootPath).catch(() => false) };
  }

  async list(): Promise<ProjectSummary[]> {
    const { projects } = await this.store.get();
    return Promise.all(projects.map((p) => this.toSummary(p)));
  }

  async get(projectId: string): Promise<ProjectSummary> {
    const rec = (await this.store.get()).projects.find((p) => p.id === projectId);
    if (!rec) throw new AqlyntError(ErrorCodes.NotFound, `Unknown project: ${projectId}`);
    return this.toSummary(rec);
  }

  async add(path: string, defaults: { trusted?: boolean; preset: PolicyPreset }): Promise<ProjectSummary> {
    const ws = await ProjectWorkspace.open(path).catch((err: unknown) => {
      throw new AqlyntError(ErrorCodes.InvalidInput, `Cannot open project folder: ${(err as Error).message}`);
    });
    const id = projectIdFor(ws.root);
    const existing = (await this.store.get()).projects.find((p) => p.id === id);
    if (existing) return this.touch(id);
    const rec: ProjectRecord = {
      id,
      name: basename(ws.root) || ws.root,
      rootPath: ws.root,
      addedAt: nowIso(),
      lastOpenedAt: nowIso(),
      trusted: defaults.trusted ?? false,
      preset: defaults.preset,
    };
    await this.store.update((s) => {
      s.projects.push(rec);
    });
    await ensureDir(this.projectDataDir(id));
    this.workspaces.set(id, ws);
    return this.toSummary(rec);
  }

  async touch(projectId: string): Promise<ProjectSummary> {
    const s = await this.store.update((doc) => {
      const p = doc.projects.find((x) => x.id === projectId);
      if (p) p.lastOpenedAt = nowIso();
    });
    const rec = s.projects.find((p) => p.id === projectId);
    if (!rec) throw new AqlyntError(ErrorCodes.NotFound, `Unknown project: ${projectId}`);
    return this.toSummary(rec);
  }

  async update(projectId: string, patch: Partial<Pick<ProjectRecord, 'trusted' | 'preset' | 'name'>>): Promise<ProjectSummary> {
    const s = await this.store.update((doc) => {
      const p = doc.projects.find((x) => x.id === projectId);
      if (!p) throw new AqlyntError(ErrorCodes.NotFound, `Unknown project: ${projectId}`);
      Object.assign(p, patch);
    });
    return this.toSummary(s.projects.find((p) => p.id === projectId)!);
  }

  async remove(projectId: string, purgeData: boolean): Promise<void> {
    await this.store.update((doc) => {
      doc.projects = doc.projects.filter((p) => p.id !== projectId);
    });
    this.workspaces.delete(projectId);
    if (purgeData) await rm(this.projectDataDir(projectId), { recursive: true, force: true });
  }

  async workspace(projectId: string): Promise<ProjectWorkspace> {
    const cached = this.workspaces.get(projectId);
    if (cached) return cached;
    const p = await this.get(projectId);
    const ws = await ProjectWorkspace.open(p.rootPath);
    this.workspaces.set(projectId, ws);
    return ws;
  }
}
