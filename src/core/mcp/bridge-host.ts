import { createHash } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { McpServer } from '@modelcontextprotocol/server';
import type { ActorDTO } from '../../shared/models';
import type { ProjectWorkspace } from '../projects/workspace';
import { safeEqual } from '../util/hash';
import { newToken } from '../util/ids';
import type { Logger } from '../util/logger';
import { writeJsonFile } from '../util/fs';

export interface BridgeBinding {
  projectId: string;
  actor: ActorDTO;
  sessionId?: string;
  taskId?: string;
  proposalOnly?: boolean;
  workspaceOverride?: ProjectWorkspace;
  label: string;
}

/** Stable per-user endpoint derived from the data directory (one Aqlynt instance per data dir). */
export function defaultBridgeEndpoint(dataDir: string): string {
  const hash = createHash('sha256').update(dataDir.toLowerCase()).digest('hex').slice(0, 12);
  if (process.platform === 'win32') return `\\\\.\\pipe\\aqlynt-${hash}`;
  let uid = 'u';
  try {
    uid = String(userInfo().uid);
  } catch {
    // ignore
  }
  return join(tmpdir(), `aqlynt-${uid}`, `bridge-${hash}.sock`);
}

/**
 * Local MCP bridge host. Agents connect through `resources/mcp-bridge.cjs` (stdio relay);
 * each connection authenticates with a per-session 256-bit token that binds it to exactly one
 * project + actor + session. External MCP clients use a separate token that must be enabled by the user.
 */
export class McpBridgeHost {
  private server: net.Server | null = null;
  private readonly bindings = new Map<string, BridgeBinding>();
  private externalToken: string | null = null;
  private readonly sockets = new Set<net.Socket>();
  private readonly connections = new Set<McpServer>();

  constructor(
    readonly endpoint: string,
    private readonly serverFactory: (binding: BridgeBinding) => McpServer,
    private readonly projectExists: (projectId: string) => Promise<boolean>,
    private readonly logger: Logger,
    private readonly discoveryFile?: string,
  ) {}

  get running(): boolean {
    return this.server !== null;
  }

  get activeConnections(): number {
    return this.connections.size;
  }

  issueToken(binding: BridgeBinding): string {
    const token = newToken();
    this.bindings.set(token, binding);
    return token;
  }

  revokeToken(token: string): void {
    this.bindings.delete(token);
  }

  revokeWhere(predicate: (b: BridgeBinding) => boolean): void {
    for (const [t, b] of this.bindings) if (predicate(b)) this.bindings.delete(t);
  }

  setExternalToken(token: string | null): void {
    this.externalToken = token;
  }

  async start(): Promise<void> {
    if (this.server) return;
    if (process.platform !== 'win32') {
      const dir = join(this.endpoint, '..');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(dir, 0o700);
      await rm(this.endpoint, { force: true });
    }
    const server = net.createServer((socket) => this.handle(socket));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.endpoint, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.server = server;
    if (this.discoveryFile) await writeJsonFile(this.discoveryFile, { endpoint: this.endpoint, pid: process.pid, startedAt: new Date().toISOString() }, 0o600);
    this.logger.info('MCP bridge listening', { endpoint: this.endpoint });
  }

  async stop(): Promise<void> {
    for (const c of this.connections) await c.close().catch(() => undefined);
    for (const s of this.sockets) s.destroy();
    this.connections.clear();
    this.sockets.clear();
    if (this.server) await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
    if (this.discoveryFile) await rm(this.discoveryFile, { force: true });
    if (process.platform !== 'win32') await rm(this.endpoint, { force: true });
  }

  private resolveToken(token: string): BridgeBinding | 'external' | null {
    for (const [t, b] of this.bindings) if (safeEqual(t, token)) return b;
    if (this.externalToken && safeEqual(this.externalToken, token)) return 'external';
    return null;
  }

  private handle(socket: net.Socket): void {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => socket.destroy(), 10_000);
    const reject = (error: string): void => {
      clearTimeout(timer);
      socket.end(`${JSON.stringify({ ok: false, error })}\n`);
      this.logger.warn('MCP bridge connection rejected', { error });
    };
    const onData = (chunk: Buffer): void => {
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(0x0a);
      if (nl < 0) {
        if (buf.length > 16_384) reject('handshake too large');
        return;
      }
      socket.off('data', onData);
      socket.pause();
      const rest = buf.subarray(nl + 1);
      let hello: { aqlyntBridge?: number; token?: string; project?: string };
      try {
        hello = JSON.parse(buf.subarray(0, nl).toString('utf8')) as typeof hello;
      } catch {
        reject('malformed handshake');
        return;
      }
      void this.accept(socket, hello, rest, timer, reject);
    };
    socket.on('data', onData);
  }

  private async accept(
    socket: net.Socket,
    hello: { aqlyntBridge?: number; token?: string; project?: string },
    rest: Buffer,
    timer: NodeJS.Timeout,
    reject: (e: string) => void,
  ): Promise<void> {
    if (hello.aqlyntBridge !== 1 || typeof hello.token !== 'string') return reject('unsupported handshake');
    const resolved = this.resolveToken(hello.token);
    if (!resolved) return reject('invalid or expired token');
    let binding: BridgeBinding;
    if (resolved === 'external') {
      if (!hello.project || !(await this.projectExists(hello.project))) return reject('external clients must set AQLYNT_PROJECT to a known project id');
      binding = { projectId: hello.project, actor: { kind: 'agent', runtime: 'mcp-external', agentName: 'External MCP client' }, label: 'external' };
    } else {
      binding = resolved;
    }
    clearTimeout(timer);
    socket.write(`${JSON.stringify({ ok: true })}\n`);
    if (rest.length) socket.unshift(rest);
    const mcp = this.serverFactory(binding);
    const transport = new StdioServerTransport(socket, socket);
    this.connections.add(mcp);
    socket.on('close', () => {
      this.connections.delete(mcp);
      void mcp.close().catch(() => undefined);
    });
    try {
      await mcp.connect(transport);
      socket.resume();
      this.logger.info('MCP bridge connection accepted', { project: binding.projectId, label: binding.label });
    } catch (err) {
      this.logger.error('MCP bridge connect failed', { error: (err as Error).message });
      socket.destroy();
    }
  }
}
