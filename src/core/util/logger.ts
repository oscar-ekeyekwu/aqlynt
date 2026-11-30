import { appendFile, mkdir, stat, rename } from 'node:fs/promises';
import { join } from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  child(scope: string): Logger;
}

const SECRET_KEYS = /(api[_-]?key|token|secret|password|authorization|credential)/i;

/** Redact values whose key names look secret, recursively. Logs must never contain credentials. */
export function redact(data: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth]';
  if (Array.isArray(data)) return data.map((d) => redact(d, depth + 1));
  if (data && typeof data === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '[redacted]' : redact(v, depth + 1);
    }
    return out;
  }
  return data;
}

/** Rotating file logger (single backup) that also mirrors warnings/errors to the console. */
export class FileLogger implements Logger {
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly scope = 'aqlynt',
    private readonly maxBytes = 5 * 1024 * 1024,
  ) {}

  child(scope: string): Logger {
    return new FileLogger(this.dir, `${this.scope}:${scope}`, this.maxBytes);
  }

  debug(msg: string, data?: Record<string, unknown>): void {
    this.write('debug', msg, data);
  }
  info(msg: string, data?: Record<string, unknown>): void {
    this.write('info', msg, data);
  }
  warn(msg: string, data?: Record<string, unknown>): void {
    this.write('warn', msg, data);
  }
  error(msg: string, data?: Record<string, unknown>): void {
    this.write('error', msg, data);
  }

  private write(level: LogLevel, msg: string, data?: Record<string, unknown>): void {
    const line = `${JSON.stringify({ ts: new Date().toISOString(), level, scope: this.scope, msg, data: data ? redact(data) : undefined })}\n`;
    if (level === 'warn' || level === 'error') console[level](`[${this.scope}] ${msg}`);
    const file = join(this.dir, 'main.log');
    this.pending = this.pending
      .then(async () => {
        await mkdir(this.dir, { recursive: true });
        const st = await stat(file).catch(() => undefined);
        if (st && st.size > this.maxBytes) await rename(file, `${file}.1`).catch(() => undefined);
        await appendFile(file, line, 'utf8');
      })
      .catch(() => undefined);
  }
}

export class MemoryLogger implements Logger {
  readonly lines: Array<{ level: LogLevel; msg: string; data?: Record<string, unknown> }> = [];
  child(): Logger {
    return this;
  }
  debug(msg: string, data?: Record<string, unknown>): void {
    this.lines.push({ level: 'debug', msg, ...(data ? { data } : {}) });
  }
  info(msg: string, data?: Record<string, unknown>): void {
    this.lines.push({ level: 'info', msg, ...(data ? { data } : {}) });
  }
  warn(msg: string, data?: Record<string, unknown>): void {
    this.lines.push({ level: 'warn', msg, ...(data ? { data } : {}) });
  }
  error(msg: string, data?: Record<string, unknown>): void {
    this.lines.push({ level: 'error', msg, ...(data ? { data } : {}) });
  }
}
