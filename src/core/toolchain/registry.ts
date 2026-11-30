import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { CommandTargetDTO, IntegrationDTO, ProjectIndexSummary } from '../../shared/models';
import { runCommand } from '../exec/runner';
import { which } from '../exec/which';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { JsonStore } from '../util/json-store';
import { INTEGRATIONS, integrationById, type IntegrationDefinition } from './definitions';

const configSchema = z.record(z.string(), z.object({ enabled: z.boolean(), path: z.string().nullable().optional() }));

interface Detection {
  at: number;
  path: string | null;
  version?: string;
  error?: string;
}

/**
 * Registry of optional engineering toolchain integrations. Each integration is discovered
 * independently; a missing tool only disables the capabilities that need it.
 */
export class ToolchainRegistry {
  private readonly config: JsonStore<z.infer<typeof configSchema>>;
  private readonly detections = new Map<string, Detection>();

  constructor(
    dataDir: string,
    private readonly definitions: IntegrationDefinition[] = INTEGRATIONS,
  ) {
    this.config = new JsonStore(join(dataDir, 'toolchain.json'), configSchema, () => ({}));
  }

  private async detectOne(def: IntegrationDefinition, configuredPath: string | null | undefined): Promise<Detection> {
    if (def.executables.length === 0) return { at: Date.now(), path: '(built-in)' };
    let path: string | null = null;
    if (configuredPath) path = await which(configuredPath);
    for (const exe of def.executables) {
      if (path) break;
      path = await which(exe);
    }
    if (!path) return { at: Date.now(), path: null };
    if (!def.versionArgs) return { at: Date.now(), path };
    const r = await runCommand({ command: path, args: def.versionArgs, cwd: tmpdir(), timeoutMs: 8000, maxOutputBytes: 8192 });
    const firstLine = (r.stdout || r.stderr).split(/\r?\n/).find((l) => l.trim())?.trim();
    const version = firstLine ? (/\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/.exec(firstLine)?.[0] ?? firstLine.slice(0, 60)) : undefined;
    return { at: Date.now(), path, ...(version ? { version } : {}), ...(r.exitCode !== 0 && !version ? { error: (r.error ?? r.stderr).slice(0, 200) } : {}) };
  }

  async refresh(ids?: string[]): Promise<void> {
    const cfg = await this.config.get();
    const defs = this.definitions.filter((d) => !ids || ids.includes(d.id));
    // Bounded parallelism keeps startup responsive.
    const queue = [...defs];
    const workers = Array.from({ length: 6 }, async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        try {
          this.detections.set(d.id, await this.detectOne(d, cfg[d.id]?.path));
        } catch (err) {
          this.detections.set(d.id, { at: Date.now(), path: null, error: (err as Error).message });
        }
      }
    });
    await Promise.all(workers);
  }

  async ensureDetected(): Promise<void> {
    const missing = this.definitions.filter((d) => !this.detections.has(d.id)).map((d) => d.id);
    if (missing.length) await this.refresh(missing);
  }

  isAvailable(id: string): boolean {
    const d = this.detections.get(id);
    return !!d?.path;
  }

  resolvedPath(id: string): string | null {
    return this.detections.get(id)?.path ?? null;
  }

  private async enabled(id: string): Promise<boolean> {
    return (await this.config.get())[id]?.enabled ?? true;
  }

  /** Available AND enabled by the user. */
  async usable(id: string): Promise<boolean> {
    await this.ensureDetected();
    return this.isAvailable(id) && (await this.enabled(id));
  }

  async list(index?: ProjectIndexSummary | null, files?: Set<string>): Promise<IntegrationDTO[]> {
    await this.ensureDetected();
    const cfg = await this.config.get();
    const targets = index ? await this.targets(index, files ?? new Set()) : [];
    return this.definitions.map((def) => {
      const det = this.detections.get(def.id);
      const enabled = cfg[def.id]?.enabled ?? true;
      const status: IntegrationDTO['status'] = !enabled ? 'disabled' : det?.path ? 'available' : det?.error ? 'error' : def.planned ? 'planned' : 'missing';
      const configuredPath = cfg[def.id]?.path ?? undefined;
      return {
        id: def.id,
        name: def.name,
        category: def.category,
        description: def.description,
        status,
        enabled,
        capabilities: def.capabilities,
        ...(det?.version ? { version: det.version } : {}),
        ...(det?.path ? { path: det.path } : {}),
        ...(configuredPath ? { configuredPath } : {}),
        ...(def.languages ? { languages: def.languages } : {}),
        ...(def.install ? { install: def.install } : {}),
        ...(det?.error ? { detail: det.error } : {}),
        targets: targets.filter((t) => t.integrationId === def.id),
      };
    });
  }

  async configure(id: string, patch: { enabled?: boolean; path?: string | null }): Promise<void> {
    if (!integrationById(id)) throw new AqlyntError(ErrorCodes.NotFound, `Unknown integration: ${id}`);
    await this.config.update((c) => {
      const cur = c[id] ?? { enabled: true };
      c[id] = { enabled: patch.enabled ?? cur.enabled, path: patch.path === undefined ? (cur.path ?? null) : patch.path };
    });
    await this.refresh([id]);
  }

  async targets(index: ProjectIndexSummary, files: Set<string>): Promise<CommandTargetDTO[]> {
    await this.ensureDetected();
    const cfg = await this.config.get();
    const available = (id: string): boolean => this.isAvailable(id) && (cfg[id]?.enabled ?? true);
    const out: CommandTargetDTO[] = [];
    for (const def of this.definitions) {
      if (!def.targets) continue;
      try {
        out.push(...def.targets({ manifests: index.manifests, files, available }));
      } catch {
        // a faulty target provider must not break the others
      }
    }
    const seen = new Set<string>();
    return out.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  }

  definition(id: string): IntegrationDefinition | undefined {
    return integrationById(id);
  }
}
