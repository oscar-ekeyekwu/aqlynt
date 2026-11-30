import { rename } from 'node:fs/promises';
import type { z } from 'zod';
import { readJsonFile, writeJsonFile } from './fs';

/** Move an unreadable data file aside (never delete user data) so the app can recover with defaults. */
export async function quarantine(file: string): Promise<string> {
  const target = `${file}.invalid-${Date.now()}`;
  await rename(file, target).catch(() => undefined);
  return target;
}

/**
 * A small, schema-validated JSON document store with serialized writes.
 * Invalid documents on disk are quarantined (renamed) rather than silently discarded.
 */
export class JsonStore<T> {
  private cache: T | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly schema: z.ZodType<T>,
    private readonly defaults: () => T,
    private readonly mode?: number,
  ) {}

  async get(): Promise<T> {
    if (this.cache !== undefined) return this.cache;
    let raw: unknown;
    try {
      raw = await readJsonFile<unknown>(this.file);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      // Corrupt (unparseable) file: keep it for recovery, continue with defaults.
      await quarantine(this.file);
      this.cache = this.defaults();
      return this.cache;
    }
    if (raw === undefined) {
      this.cache = this.defaults();
      return this.cache;
    }
    const parsed = this.schema.safeParse(raw);
    if (parsed.success) {
      this.cache = parsed.data;
    } else {
      await quarantine(this.file);
      this.cache = this.defaults();
    }
    return this.cache;
  }

  /** Read-modify-write, serialized so concurrent updates never lose data. */
  update(mutator: (current: T) => T | void): Promise<T> {
    const run = async (): Promise<T> => {
      const current = structuredClone(await this.get());
      const result = mutator(current);
      const next = (result === undefined ? current : result) as T;
      const validated = this.schema.parse(next);
      await writeJsonFile(this.file, validated, this.mode);
      this.cache = validated;
      return validated;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async set(value: T): Promise<T> {
    return this.update(() => value);
  }
}
