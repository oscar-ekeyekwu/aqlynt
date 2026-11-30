import { join } from 'node:path';
import { z } from 'zod';
import type { ExternalMcpServerDTO } from '../../shared/models';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { newId } from '../util/ids';
import { JsonStore } from '../util/json-store';

const serverSchema = z.object({
  id: z.string(),
  name: z.string(),
  transport: z.enum(['stdio', 'http']),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  url: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean(),
  shareWithAgents: z.boolean(),
});

/** Third-party MCP servers the user chooses to offer to ACP agent sessions. */
export class ExternalMcpServerStore {
  private readonly store: JsonStore<{ servers: ExternalMcpServerDTO[] }>;

  constructor(dataDir: string) {
    this.store = new JsonStore(join(dataDir, 'mcp-servers.json'), z.object({ servers: z.array(serverSchema) }) as z.ZodType<{ servers: ExternalMcpServerDTO[] }>, () => ({ servers: [] }));
  }

  async list(): Promise<ExternalMcpServerDTO[]> {
    return (await this.store.get()).servers;
  }

  async save(input: Omit<ExternalMcpServerDTO, 'id'> & { id?: string | undefined }): Promise<ExternalMcpServerDTO> {
    if (input.name === 'aqlynt') throw new AqlyntError(ErrorCodes.InvalidInput, 'The name "aqlynt" is reserved.');
    if (input.transport === 'stdio' && !input.command) throw new AqlyntError(ErrorCodes.InvalidInput, 'stdio servers need a command.');
    if (input.transport === 'http' && !input.url) throw new AqlyntError(ErrorCodes.InvalidInput, 'http servers need a URL.');
    const id = input.id ?? newId('mcp');
    const rec: ExternalMcpServerDTO = {
      id,
      name: input.name,
      transport: input.transport,
      ...(input.command ? { command: input.command } : {}),
      ...(input.args ? { args: input.args } : {}),
      ...(input.url ? { url: input.url } : {}),
      ...(input.env ? { env: input.env } : {}),
      enabled: input.enabled,
      shareWithAgents: input.shareWithAgents,
    };
    await this.store.update((d) => {
      if (d.servers.some((s) => s.name === rec.name && s.id !== id)) throw new AqlyntError(ErrorCodes.Conflict, `An MCP server named ${rec.name} already exists.`);
      const i = d.servers.findIndex((s) => s.id === id);
      if (i >= 0) d.servers[i] = rec;
      else d.servers.push(rec);
    });
    return rec;
  }

  async remove(id: string): Promise<void> {
    await this.store.update((d) => {
      d.servers = d.servers.filter((s) => s.id !== id);
    });
  }
}
