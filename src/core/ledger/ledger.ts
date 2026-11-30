import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ActorDTO, LedgerEntryDTO, LedgerEventType, LedgerVerifyResult, TaskSummaryDTO } from '../../shared/models';
import { TypedEmitter } from '../util/emitter';
import { ensureDir } from '../util/fs';
import { canonicalJson, sha256 } from '../util/hash';
import { newId, nowIso } from '../util/ids';

const GENESIS = '0'.repeat(64);
const MAX_STRING = 16 * 1024;

export interface LedgerAppend {
  type: LedgerEventType;
  actor: ActorDTO;
  summary: string;
  data?: Record<string, unknown>;
  taskId?: string;
  sessionId?: string;
}

export interface LedgerQuery {
  limit?: number;
  beforeSeq?: number;
  types?: LedgerEventType[];
  taskId?: string;
  sessionId?: string;
}

/** Keep the ledger lean: long strings are truncated with a marker (full content belongs in the blob store). */
function compact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[truncated ${value.length - MAX_STRING} chars]` : value;
  if (depth > 8) return '[depth]';
  if (Array.isArray(value)) return value.slice(0, 500).map((v) => compact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (v !== undefined) out[k] = compact(v, depth + 1);
    return out;
  }
  return value;
}

function hashEntry(entry: Omit<LedgerEntryDTO, 'hash'>): string {
  return sha256(canonicalJson(entry));
}

/**
 * Append-only, hash-chained execution ledger for one project (JSONL).
 * Each entry commits to its predecessor, so any edit or deletion is detectable by `verify()`.
 */
export class Ledger {
  private readonly file: string;
  private head: { seq: number; hash: string } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly projectId: string,
    dir: string,
    private readonly onAppend?: (entry: LedgerEntryDTO) => void,
  ) {
    this.file = join(dir, 'ledger.jsonl');
  }

  private async readAll(): Promise<LedgerEntryDTO[]> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const out: LedgerEntryDTO[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as LedgerEntryDTO);
      } catch {
        // A torn final line (crash mid-append) is tolerated; verify() reports it.
      }
    }
    return out;
  }

  private async loadHead(): Promise<{ seq: number; hash: string }> {
    if (this.head) return this.head;
    const all = await this.readAll();
    const last = all[all.length - 1];
    this.head = last ? { seq: last.seq, hash: last.hash } : { seq: 0, hash: GENESIS };
    return this.head;
  }

  append(input: LedgerAppend): Promise<LedgerEntryDTO> {
    const run = async (): Promise<LedgerEntryDTO> => {
      const head = await this.loadHead();
      const base: Omit<LedgerEntryDTO, 'hash'> = {
        seq: head.seq + 1,
        id: newId('led'),
        ts: nowIso(),
        type: input.type,
        projectId: this.projectId,
        ...(input.taskId ? { taskId: input.taskId } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        actor: input.actor,
        summary: input.summary.slice(0, 500),
        data: (compact(input.data ?? {}) as Record<string, unknown>) ?? {},
        prevHash: head.hash,
      };
      const entry: LedgerEntryDTO = { ...base, hash: hashEntry(base) };
      await ensureDir(join(this.file, '..'));
      await appendFile(this.file, `${JSON.stringify(entry)}\n`, 'utf8');
      this.head = { seq: entry.seq, hash: entry.hash };
      this.onAppend?.(entry);
      return entry;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async query(q: LedgerQuery = {}): Promise<LedgerEntryDTO[]> {
    const all = await this.readAll();
    const limit = q.limit ?? 200;
    const out: LedgerEntryDTO[] = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
      const e = all[i]!;
      if (q.beforeSeq !== undefined && e.seq >= q.beforeSeq) continue;
      if (q.types && !q.types.includes(e.type)) continue;
      if (q.taskId && e.taskId !== q.taskId) continue;
      if (q.sessionId && e.sessionId !== q.sessionId) continue;
      out.push(e);
    }
    return out;
  }

  async verify(): Promise<LedgerVerifyResult> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch {
      return { ok: true, entries: 0 };
    }
    const lines = text.split('\n').filter((l) => l.trim());
    let prev = GENESIS;
    let expectedSeq = 1;
    for (const line of lines) {
      let e: LedgerEntryDTO;
      try {
        e = JSON.parse(line) as LedgerEntryDTO;
      } catch {
        return { ok: false, entries: expectedSeq - 1, brokenAtSeq: expectedSeq, reason: 'unparseable entry' };
      }
      if (e.seq !== expectedSeq) return { ok: false, entries: expectedSeq - 1, brokenAtSeq: e.seq, reason: 'sequence gap' };
      if (e.prevHash !== prev) return { ok: false, entries: expectedSeq - 1, brokenAtSeq: e.seq, reason: 'chain broken (prevHash mismatch)' };
      const { hash, ...rest } = e;
      if (hashEntry(rest) !== hash) return { ok: false, entries: expectedSeq - 1, brokenAtSeq: e.seq, reason: 'entry content modified' };
      prev = hash;
      expectedSeq++;
    }
    return { ok: true, entries: lines.length };
  }

  async tasks(): Promise<TaskSummaryDTO[]> {
    const all = await this.readAll();
    const map = new Map<string, TaskSummaryDTO>();
    for (const e of all) {
      if (!e.taskId) continue;
      let t = map.get(e.taskId);
      if (!t) {
        t = { taskId: e.taskId, title: e.summary, startedAt: e.ts, actor: e.actor, eventCount: 0 };
        map.set(e.taskId, t);
      }
      t.eventCount++;
      if (e.type === 'task.started') {
        t.title = (e.data.title as string | undefined) ?? e.summary;
        t.startedAt = e.ts;
        t.actor = e.actor;
      }
      if (e.type === 'task.completed') {
        t.completedAt = e.ts;
        t.outcome = (e.data.outcome as TaskSummaryDTO['outcome']) ?? 'succeeded';
      }
    }
    return [...map.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /** All entries (oldest first). Used by routing statistics and evaluation. */
  async all(): Promise<LedgerEntryDTO[]> {
    return this.readAll();
  }
}

/** Ledger instances per project plus a global append stream for the UI. */
export class LedgerService {
  private readonly ledgers = new Map<string, Ledger>();
  readonly events = new TypedEmitter<{ appended: { projectId: string; entry: LedgerEntryDTO } }>();

  constructor(private readonly projectDir: (projectId: string) => string) {}

  forProject(projectId: string): Ledger {
    let l = this.ledgers.get(projectId);
    if (!l) {
      l = new Ledger(projectId, this.projectDir(projectId), (entry) => this.events.emit('appended', { projectId, entry }));
      this.ledgers.set(projectId, l);
    }
    return l;
  }

  append(projectId: string, input: LedgerAppend): Promise<LedgerEntryDTO> {
    return this.forProject(projectId).append(input);
  }
}

export const SYSTEM_ACTOR: ActorDTO = { kind: 'system' };
export const USER_ACTOR: ActorDTO = { kind: 'user' };
