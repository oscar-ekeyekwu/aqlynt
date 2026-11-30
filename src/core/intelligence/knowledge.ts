import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { ActorDTO, KnowledgeFactDTO, KnowledgeKind, KnowledgeStatus, KnowledgeSummaryDTO } from '../../shared/models';
import type { ProjectWorkspace } from '../projects/workspace';
import { TypedEmitter } from '../util/emitter';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { sha256 } from '../util/hash';
import { newId, nowIso } from '../util/ids';
import { JsonStore } from '../util/json-store';

interface StoredFact extends KnowledgeFactDTO {
  /** Stable key for analyzer-derived facts so refreshes update in place. */
  key?: string;
}

const factSchema: z.ZodType<StoredFact> = z.object({
  id: z.string(),
  key: z.string().optional(),
  projectId: z.string(),
  kind: z.enum(['architecture', 'module', 'entrypoint', 'dependency', 'convention', 'decision', 'issue', 'finding', 'test-result', 'build-result', 'task']),
  title: z.string(),
  statement: z.string(),
  status: z.enum(['verified', 'hypothesis', 'stale', 'rejected']),
  provenance: z.object({
    source: z.enum(['analyzer', 'agent', 'user', 'tool']),
    analyzer: z.string().optional(),
    actor: z.any().optional(),
    evidence: z.array(z.string()),
  }),
  sourceFiles: z.array(z.object({ path: z.string(), hash: z.string().nullable() })),
  tags: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
  verifiedAt: z.string().optional(),
  staleReason: z.string().optional(),
}) as z.ZodType<StoredFact>;

const docSchema = z.object({ facts: z.array(factSchema), lastRefreshedAt: z.string().nullable() });
type Doc = z.infer<typeof docSchema>;

export interface AnalyzerFact {
  key: string;
  kind: KnowledgeKind;
  title: string;
  statement: string;
  analyzer: string;
  evidence: string[];
  sourceFiles: string[];
  tags?: string[];
}

export interface KnowledgeFilter {
  kind?: string;
  status?: KnowledgeStatus;
  text?: string;
  limit?: number;
}

const MAX_TOOL_RESULTS_PER_KIND = 20;

/**
 * Persistent, project-scoped knowledge with explicit provenance.
 *  - verified: derived by an analyzer from files, observed by a tool (test/build), or confirmed by the user
 *  - hypothesis: produced by an agent; never auto-promoted
 *  - stale: its source files changed since it was recorded
 *  - rejected: dismissed by the user (kept for audit)
 */
export class KnowledgeStore {
  private readonly store: JsonStore<Doc>;

  constructor(
    readonly projectId: string,
    dir: string,
    private readonly events: TypedEmitter<{ changed: { projectId: string } }>,
  ) {
    this.store = new JsonStore(join(dir, 'knowledge.json'), docSchema, () => ({ facts: [], lastRefreshedAt: null }));
  }

  private strip(f: StoredFact): KnowledgeFactDTO {
    const { key: _k, ...dto } = f;
    return dto;
  }

  private changed(): void {
    this.events.emit('changed', { projectId: this.projectId });
  }

  async list(filter: KnowledgeFilter = {}): Promise<KnowledgeFactDTO[]> {
    const { facts } = await this.store.get();
    const text = filter.text?.toLowerCase();
    return facts
      .filter((f) => (!filter.kind || f.kind === filter.kind) && (!filter.status || f.status === filter.status))
      .filter((f) => !text || f.title.toLowerCase().includes(text) || f.statement.toLowerCase().includes(text) || f.tags.some((t) => t.toLowerCase().includes(text)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, filter.limit ?? 500)
      .map((f) => this.strip(f));
  }

  async summary(): Promise<KnowledgeSummaryDTO> {
    const { facts, lastRefreshedAt } = await this.store.get();
    const byStatus: Record<KnowledgeStatus, number> = { verified: 0, hypothesis: 0, stale: 0, rejected: 0 };
    const byKind: Partial<Record<KnowledgeKind, number>> = {};
    for (const f of facts) {
      byStatus[f.status]++;
      byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
    }
    return { projectId: this.projectId, total: facts.length, byStatus, byKind, lastRefreshedAt };
  }

  private async hashFiles(ws: ProjectWorkspace, paths: string[]): Promise<Array<{ path: string; hash: string | null }>> {
    const out: Array<{ path: string; hash: string | null }> = [];
    for (const p of paths.slice(0, 50)) {
      try {
        const { abs, rel, exists } = await ws.resolve(p);
        out.push({ path: rel, hash: exists ? sha256(await fsp.readFile(abs)) : null });
      } catch {
        out.push({ path: p, hash: null });
      }
    }
    return out;
  }

  /** Replace analyzer-derived facts; facts no longer produced are marked stale. */
  async applyAnalyzerFacts(ws: ProjectWorkspace, produced: AnalyzerFact[]): Promise<void> {
    const hashed = await Promise.all(produced.map(async (p) => ({ p, files: await this.hashFiles(ws, p.sourceFiles) })));
    await this.store.update((doc) => {
      const now = nowIso();
      const keys = new Set(produced.map((p) => p.key));
      for (const { p, files } of hashed) {
        const existing = doc.facts.find((f) => f.key === p.key);
        if (existing) {
          if (existing.status === 'rejected') continue;
          Object.assign(existing, {
            kind: p.kind,
            title: p.title,
            statement: p.statement,
            status: 'verified',
            provenance: { source: 'analyzer', analyzer: p.analyzer, evidence: p.evidence },
            sourceFiles: files,
            tags: p.tags ?? [],
            updatedAt: now,
            verifiedAt: now,
          });
          delete existing.staleReason;
        } else {
          doc.facts.push({
            id: newId('kn'),
            key: p.key,
            projectId: this.projectId,
            kind: p.kind,
            title: p.title,
            statement: p.statement,
            status: 'verified',
            provenance: { source: 'analyzer', analyzer: p.analyzer, evidence: p.evidence },
            sourceFiles: files,
            tags: p.tags ?? [],
            createdAt: now,
            updatedAt: now,
            verifiedAt: now,
          });
        }
      }
      for (const f of doc.facts) {
        if (f.provenance.source === 'analyzer' && f.key && !keys.has(f.key) && f.status === 'verified') {
          f.status = 'stale';
          f.staleReason = 'No longer detected by the analyzer';
          f.updatedAt = now;
        }
      }
      doc.lastRefreshedAt = now;
    });
    this.changed();
  }

  /** Mark facts whose source files changed as stale. Returns the number of newly stale facts. */
  async checkStaleness(ws: ProjectWorkspace): Promise<number> {
    const { facts } = await this.store.get();
    const updates = new Map<string, string>();
    for (const f of facts) {
      if (f.status === 'rejected' || f.status === 'stale' || f.sourceFiles.length === 0) continue;
      const current = await this.hashFiles(ws, f.sourceFiles.map((s) => s.path));
      const changed = current.filter((c, i) => c.hash !== f.sourceFiles[i]?.hash).map((c) => c.path);
      if (changed.length) updates.set(f.id, `Source changed: ${changed.slice(0, 5).join(', ')}`);
    }
    if (updates.size === 0) return 0;
    await this.store.update((doc) => {
      for (const f of doc.facts) {
        const reason = updates.get(f.id);
        if (reason) {
          f.status = 'stale';
          f.staleReason = reason;
          f.updatedAt = nowIso();
        }
      }
    });
    this.changed();
    return updates.size;
  }

  async addHypothesis(
    ws: ProjectWorkspace,
    input: { kind: KnowledgeKind; title: string; statement: string; evidence: string[]; sourceFiles?: string[]; tags?: string[]; actor: ActorDTO },
  ): Promise<KnowledgeFactDTO> {
    const files = await this.hashFiles(ws, input.sourceFiles ?? []);
    const now = nowIso();
    const fact: StoredFact = {
      id: newId('kn'),
      projectId: this.projectId,
      kind: input.kind,
      title: input.title,
      statement: input.statement,
      status: 'hypothesis',
      provenance: { source: 'agent', actor: input.actor, evidence: input.evidence },
      sourceFiles: files,
      tags: input.tags ?? [],
      createdAt: now,
      updatedAt: now,
    };
    await this.store.update((doc) => {
      doc.facts.push(fact);
    });
    this.changed();
    return this.strip(fact);
  }

  async addUserFact(
    ws: ProjectWorkspace,
    input: { kind: KnowledgeKind; title: string; statement: string; sourceFiles?: string[]; tags?: string[] },
  ): Promise<KnowledgeFactDTO> {
    const files = await this.hashFiles(ws, input.sourceFiles ?? []);
    const now = nowIso();
    const fact: StoredFact = {
      id: newId('kn'),
      projectId: this.projectId,
      kind: input.kind,
      title: input.title,
      statement: input.statement,
      status: 'verified',
      provenance: { source: 'user', actor: { kind: 'user' }, evidence: ['Entered by the user'] },
      sourceFiles: files,
      tags: input.tags ?? [],
      createdAt: now,
      updatedAt: now,
      verifiedAt: now,
    };
    await this.store.update((doc) => {
      doc.facts.push(fact);
    });
    this.changed();
    return this.strip(fact);
  }

  /** Tool-observed results (tests/builds) are verified by observation; keep only the most recent N per kind. */
  async recordToolResult(input: { kind: 'test-result' | 'build-result'; title: string; statement: string; evidence: string[]; tags?: string[] }): Promise<void> {
    const now = nowIso();
    await this.store.update((doc) => {
      doc.facts.push({
        id: newId('kn'),
        projectId: this.projectId,
        kind: input.kind,
        title: input.title,
        statement: input.statement,
        status: 'verified',
        provenance: { source: 'tool', evidence: input.evidence },
        sourceFiles: [],
        tags: input.tags ?? [],
        createdAt: now,
        updatedAt: now,
        verifiedAt: now,
      });
      const ofKind = doc.facts.filter((f) => f.kind === input.kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const drop = new Set(ofKind.slice(MAX_TOOL_RESULTS_PER_KIND).map((f) => f.id));
      doc.facts = doc.facts.filter((f) => !drop.has(f.id));
    });
    this.changed();
  }

  async setStatus(factId: string, status: 'verified' | 'hypothesis' | 'rejected'): Promise<KnowledgeFactDTO> {
    let result: StoredFact | undefined;
    await this.store.update((doc) => {
      const f = doc.facts.find((x) => x.id === factId);
      if (!f) throw new AqlyntError(ErrorCodes.NotFound, `Unknown fact: ${factId}`);
      f.status = status;
      f.updatedAt = nowIso();
      if (status === 'verified') {
        f.verifiedAt = f.updatedAt;
        f.provenance = { ...f.provenance, evidence: [...f.provenance.evidence, `Verified by the user at ${f.updatedAt}`] };
      }
      delete f.staleReason;
      result = f;
    });
    this.changed();
    return this.strip(result!);
  }
}

export class KnowledgeService {
  private readonly stores = new Map<string, KnowledgeStore>();
  readonly events = new TypedEmitter<{ changed: { projectId: string } }>();

  constructor(private readonly projectDir: (projectId: string) => string) {}

  forProject(projectId: string): KnowledgeStore {
    let s = this.stores.get(projectId);
    if (!s) {
      s = new KnowledgeStore(projectId, this.projectDir(projectId), this.events);
      this.stores.set(projectId, s);
    }
    return s;
  }
}
