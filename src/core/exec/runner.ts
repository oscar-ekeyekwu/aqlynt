import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { spawn as nodeSpawn } from 'node:child_process';
import { spawn as crossSpawn } from 'cross-spawn';

/**
 * Controlled process execution.
 *
 *  - Never uses a shell (Windows .cmd shims are handled by cross-spawn with strict escaping).
 *  - Enforces timeouts and output caps.
 *  - Scrubs credentials from the inherited environment unless explicitly told otherwise.
 *  - Kills the whole process tree on cancel/timeout.
 */

const SECRET_ENV = /(_API_KEY|_TOKEN|_SECRET|_PASSWORD|^AWS_SECRET|^AZURE_CLIENT_SECRET|^GH_TOKEN$|^GITHUB_TOKEN$|^NPM_TOKEN$|^AQLYNT_)/i;

export type EnvMode = 'scrubbed' | 'inherit';

export function buildEnv(mode: EnvMode, extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k.startsWith('AQLYNT_') || k === 'ELECTRON_RUN_AS_NODE') continue;
    if (mode === 'scrubbed' && SECRET_ENV.test(k)) continue;
    env[k] = v;
  }
  if (extra) Object.assign(env, extra);
  return env;
}

export interface RunOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  envMode?: EnvMode;
  timeoutMs: number;
  maxOutputBytes: number;
  signal?: AbortSignal;
  stdin?: string;
}

export interface RunResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  /** Interleaved stdout+stderr in arrival order (capped). */
  output: string;
  truncated: boolean;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
  error?: string;
}

class CappedBuffer {
  private chunks: string[] = [];
  private size = 0;
  truncated = false;
  constructor(private readonly max: number) {}
  push(text: string): void {
    if (this.size >= this.max) {
      this.truncated = true;
      return;
    }
    const room = this.max - this.size;
    if (text.length > room) {
      this.chunks.push(text.slice(0, room));
      this.size = this.max;
      this.truncated = true;
    } else {
      this.chunks.push(text);
      this.size += text.length;
    }
  }
  toString(): string {
    return this.chunks.join('');
  }
}

export function spawnControlled(command: string, args: string[], options: SpawnOptions): ChildProcess {
  return crossSpawn(command, args, { ...options, shell: false, windowsHide: true });
}

export async function killTree(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = nodeSpawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('exit', () => resolve());
      killer.on('error', () => {
        child.kill();
        resolve();
      });
    });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
    setTimeout(() => {
      try {
        if (child.exitCode === null && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }, 3000).unref();
  }
}

export function runCommand(opts: RunOptions): Promise<RunResult> {
  const started = Date.now();
  return new Promise<RunResult>((resolve) => {
    const out = new CappedBuffer(opts.maxOutputBytes);
    const stdout = new CappedBuffer(opts.maxOutputBytes);
    const stderr = new CappedBuffer(opts.maxOutputBytes);
    let timedOut = false;
    let cancelled = false;
    let settled = false;

    let child: ChildProcess;
    try {
      child = spawnControlled(opts.command, opts.args, {
        cwd: opts.cwd,
        env: buildEnv(opts.envMode ?? 'scrubbed', opts.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      });
    } catch (err) {
      resolve({
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: '',
        output: '',
        truncated: false,
        timedOut: false,
        cancelled: false,
        durationMs: Date.now() - started,
        error: (err as Error).message,
      });
      return;
    }

    const finish = (exitCode: number | null, signal: string | null, error?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        signal,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        output: out.toString(),
        truncated: out.truncated || stdout.truncated || stderr.truncated,
        timedOut,
        cancelled,
        durationMs: Date.now() - started,
        ...(error ? { error } : {}),
      });
    };

    const onAbort = (): void => {
      cancelled = true;
      void killTree(child);
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      void killTree(child);
    }, opts.timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      stdout.push(d);
      out.push(d);
    });
    child.stderr?.on('data', (d: string) => {
      stderr.push(d);
      out.push(d);
    });
    child.on('error', (err) => finish(null, null, err.message));
    child.on('close', (code, sig) => finish(code, sig));

    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin);
    else child.stdin?.end();
  });
}

/** A long-running process whose output can be polled (used for ACP `terminal/*` requests). */
export class ManagedProcess {
  private readonly buffer: CappedBuffer;
  private exit: { exitCode: number | null; signal: string | null } | null = null;
  private readonly exited: Promise<{ exitCode: number | null; signal: string | null }>;
  readonly child: ChildProcess;
  readonly startedAt = Date.now();

  constructor(opts: Omit<RunOptions, 'timeoutMs' | 'signal' | 'stdin'> & { timeoutMs?: number }) {
    this.buffer = new CappedBuffer(opts.maxOutputBytes);
    this.child = spawnControlled(opts.command, opts.args, {
      cwd: opts.cwd,
      env: buildEnv(opts.envMode ?? 'scrubbed', opts.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    this.child.stdout?.setEncoding('utf8');
    this.child.stderr?.setEncoding('utf8');
    this.child.stdout?.on('data', (d: string) => this.buffer.push(d));
    this.child.stderr?.on('data', (d: string) => this.buffer.push(d));
    this.exited = new Promise((resolve) => {
      this.child.on('error', (err) => {
        this.buffer.push(`\n[spawn error] ${err.message}\n`);
        this.exit = { exitCode: null, signal: null };
        resolve(this.exit);
      });
      this.child.on('close', (code, sig) => {
        this.exit = { exitCode: code, signal: sig };
        resolve(this.exit);
      });
    });
    if (opts.timeoutMs) {
      const t = setTimeout(() => void this.kill(), opts.timeoutMs);
      t.unref();
      void this.exited.then(() => clearTimeout(t));
    }
  }

  output(): { output: string; truncated: boolean; exitStatus: { exitCode: number | null; signal: string | null } | null } {
    return { output: this.buffer.toString(), truncated: this.buffer.truncated, exitStatus: this.exit };
  }

  waitForExit(): Promise<{ exitCode: number | null; signal: string | null }> {
    return this.exited;
  }

  async kill(): Promise<void> {
    await killTree(this.child);
  }
}
