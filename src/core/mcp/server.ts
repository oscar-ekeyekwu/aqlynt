import { McpServer } from '@modelcontextprotocol/server';
import type { ToolExecutor } from '../tools/executor';
import type { ToolContext } from '../tools/types';

export const MCP_SERVER_NAME = 'aqlynt';

const INSTRUCTIONS = `Aqlynt exposes controlled engineering tools for the user's project.
- Start with project_overview, then knowledge_query for what is already known.
- Read with list_files / search_text / read_file; navigate with find_symbols / find_definition / find_references.
- Commands run only as detected targets: list_command_targets, then run_tests / run_build / run_analysis.
- Modify files ONLY via propose_change. The user (or their policy) approves every change; applied changes are reversible.
- Record conclusions with record_finding; they are stored as hypotheses until a human verifies them.
- Some calls require user approval and may take a while to return, or be rejected — respect rejections.`;

/**
 * Build an MCP server bound to one tool context (one agent session or one external client).
 * Every call is delegated to the ToolExecutor, so MCP traffic gets exactly the same
 * validation, permission, approval and audit treatment as Aqlynt-native agents.
 */
export function createMcpServer(executor: ToolExecutor, context: () => Omit<ToolContext, 'signal'>, version: string): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, version }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  for (const tool of executor.all()) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: {
          title: tool.title,
          readOnlyHint: tool.readOnly,
          destructiveHint: tool.capability === 'project.write',
          idempotentHint: tool.readOnly,
          openWorldHint: false,
        },
      },
      async (args: unknown, ctx: { mcpReq: { signal: AbortSignal } }) => {
        const r = await executor.invoke(tool.name, args, { ...context(), signal: ctx.mcpReq.signal });
        return { content: [{ type: 'text' as const, text: r.text }], isError: !r.ok };
      },
    );
  }
  return server;
}
