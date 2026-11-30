import { z } from 'zod';
import type { CapabilityId } from '../../shared/capabilities';
import type { ToolDescriptorDTO } from '../../shared/models';
import { redactHome } from '../platform/paths';
import { AqlyntError, ErrorCodes, isAqlyntError, toErrorMessage } from '../util/errors';
import type { EngineeringTool, ToolAudit, ToolContext, ToolServices } from './types';

export interface ToolInvocationResult {
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string };
  /** JSON text suitable for MCP text content / model tool_result content. */
  text: string;
}

const MAX_RESULT_CHARS = 200_000;

function summarizeInput(input: unknown): unknown {
  const json = JSON.stringify(input) ?? '';
  if (json.length <= 2000) return input;
  return { truncated: true, preview: json.slice(0, 2000) };
}

/**
 * The single execution path for engineering tools, shared by the MCP server and the native agent runtime:
 *   validate → availability → authorize (policy / approval) → audit(invoked) → run → audit(completed|failed)
 */
export class ToolExecutor {
  private readonly tools = new Map<string, EngineeringTool>();

  constructor(private readonly services: ToolServices) {}

  register(...tools: EngineeringTool[]): void {
    for (const t of tools) {
      if (this.tools.has(t.name)) throw new Error(`Duplicate tool: ${t.name}`);
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(t.name)) throw new Error(`Invalid tool name: ${t.name}`);
      this.tools.set(t.name, t);
    }
  }

  get(name: string): EngineeringTool | undefined {
    return this.tools.get(name);
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  all(): EngineeringTool[] {
    return [...this.tools.values()];
  }

  async availability(tool: EngineeringTool): Promise<{ available: boolean; reason?: string }> {
    for (const req of tool.requires) {
      if (!(await this.services.toolchain.usable(req))) {
        return { available: false, reason: `Requires ${this.services.toolchain.definition(req)?.name ?? req}, which is not installed or is disabled.` };
      }
    }
    return { available: true };
  }

  async describeAll(): Promise<ToolDescriptorDTO[]> {
    const out: ToolDescriptorDTO[] = [];
    for (const t of this.tools.values()) {
      const av = await this.availability(t);
      out.push({
        name: t.name,
        title: t.title,
        description: t.description,
        category: t.category,
        capability: t.capability,
        readOnly: t.readOnly,
        requires: t.requires,
        available: av.available,
        ...(av.reason ? { unavailableReason: av.reason } : {}),
        inputSchema: z.toJSONSchema(t.input) as Record<string, unknown>,
      });
    }
    return out;
  }

  async invoke(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolInvocationResult> {
    const tool = this.tools.get(name);
    const ledger = this.services.ledger;
    const baseEntry = {
      actor: ctx.actor,
      ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
      ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
    };
    const fail = async (code: string, message: string, data: Record<string, unknown> = {}): Promise<ToolInvocationResult> => {
      await ledger.append(ctx.projectId, { ...baseEntry, type: 'tool.failed', summary: `${name} failed: ${message.slice(0, 200)}`, data: { tool: name, code, message, ...data } });
      return { ok: false, error: { code, message }, text: JSON.stringify({ error: { code, message } }) };
    };

    if (!tool) return fail(ErrorCodes.NotFound, `Unknown tool: ${name}`);

    const parsed = tool.input.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return fail(ErrorCodes.InvalidInput, `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`, {
        input: summarizeInput(rawInput),
      });
    }
    const input = parsed.data;

    const av = await this.availability(tool);
    if (!av.available) return fail(ErrorCodes.Unavailable, av.reason ?? 'Tool unavailable');

    let capability: CapabilityId = tool.capability;
    let authorizedVia = 'self';
    try {
      if (tool.capabilityFor) capability = await tool.capabilityFor(input, ctx, this.services);
      if (!tool.selfAuthorizing) {
        const desc = tool.describe
          ? await tool.describe(input, ctx, this.services)
          : { title: `${tool.title}`, detail: JSON.stringify(input, null, 2).slice(0, 4000) };
        const auth = await this.services.guard.authorize({
          projectId: ctx.projectId,
          capability,
          actor: ctx.actor,
          title: desc.title,
          detail: desc.detail,
          ...(desc.diff ? { diff: desc.diff } : {}),
          ...(desc.grantKey ? { grantKey: desc.grantKey } : {}),
          ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
          ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
          signal: ctx.signal,
        });
        authorizedVia = auth.via;
      }
    } catch (err) {
      const code = isAqlyntError(err) ? err.code : ErrorCodes.Internal;
      return fail(code, toErrorMessage(err), { capability });
    }

    await ledger.append(ctx.projectId, {
      ...baseEntry,
      type: 'tool.invoked',
      summary: `${tool.name}`,
      data: { tool: tool.name, capability, authorizedVia, input: summarizeInput(input) },
    });

    const audit: ToolAudit = { files: new Set(), notes: {} };
    const started = Date.now();
    try {
      if (ctx.signal.aborted) throw new AqlyntError(ErrorCodes.Timeout, 'Cancelled');
      const result = await tool.run(input, ctx, this.services, audit);
      const settings = await this.services.settings();
      let text = JSON.stringify(result, null, 2) ?? 'null';
      if (settings.privacy.redactHomePath) text = redactHome(text);
      if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}\n…[output truncated at ${MAX_RESULT_CHARS} characters]`;
      await ledger.append(ctx.projectId, {
        ...baseEntry,
        type: 'tool.completed',
        summary: `${tool.name} completed`,
        data: { tool: tool.name, durationMs: Date.now() - started, outputChars: text.length, files: [...audit.files].slice(0, 200), ...audit.notes },
      });
      return { ok: true, result, text };
    } catch (err) {
      const code = isAqlyntError(err) ? err.code : ErrorCodes.Internal;
      return fail(code, toErrorMessage(err), { durationMs: Date.now() - started, files: [...audit.files].slice(0, 200) });
    }
  }
}
