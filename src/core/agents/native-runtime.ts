import { z } from 'zod';
import type { ActorDTO, ToolCallKind } from '../../shared/models';
import type { LedgerService } from '../ledger/ledger';
import type { ChatBlock, ChatMessage, ChatTool, Effort, ModelProvider } from '../providers/types';
import type { ToolExecutor } from '../tools/executor';
import type { ToolCategory } from '../tools/types';
import { AqlyntError, ErrorCodes, toErrorMessage } from '../util/errors';
import { newId, nowIso } from '../util/ids';
import type { AgentSession, SessionBinding, SessionEventSink, TurnResult } from './types';

const CATEGORY_KIND: Record<ToolCategory, ToolCallKind> = {
  project: 'read',
  files: 'read',
  git: 'read',
  navigation: 'search',
  tests: 'execute',
  build: 'execute',
  changes: 'edit',
  metadata: 'read',
  history: 'read',
  knowledge: 'think',
  skills: 'read',
};

export interface NativeHost {
  binding: SessionBinding;
  actor: ActorDTO;
  provider: ModelProvider;
  model: string;
  executor: ToolExecutor;
  ledger: LedgerService;
  emit: SessionEventSink;
  projectName: string;
  effort?: Effort;
  maxIterations?: number;
}

function systemPrompt(projectName: string): string {
  // Stable text (no timestamps/ids) so the provider can cache the prefix.
  return [
    `You are an engineering agent working inside Aqlynt on the project "${projectName}".`,
    'You can only act through the provided tools. They are the same controlled tools Aqlynt exposes over MCP:',
    '- Inspect before acting: project_overview, knowledge_query, list_files, search_text, read_file, find_symbols, find_definition, find_references, git_status, git_diff.',
    '- Commands run only as detected targets (list_command_targets → run_tests / run_build / run_analysis).',
    '- Change files ONLY with propose_change. Keep edits minimal and focused; use exact `replacements` for small edits. The user or their policy approves every change, and you must respect rejections.',
    '- Record conclusions you could not verify with record_finding; they are stored as hypotheses.',
    'Working rules:',
    '- Distinguish verified facts (backed by file contents, tool output or test results) from hypotheses, and say which is which.',
    '- Verify your work (run the relevant tests or build) when targets exist, and report the actual result.',
    '- If a tool fails or is denied, adapt or explain; never claim an action succeeded unless the tool result says so.',
    '- Finish with a concise summary: what you found or changed, how it was verified, and any open questions.',
  ].join('\n');
}

/**
 * Aqlynt-native agent: a provider-agnostic tool loop. The model proposes tool calls; every call runs
 * through the ToolExecutor (validation → permission → approval → audit), exactly like MCP calls.
 */
export class NativeAgentSession implements AgentSession {
  readonly runtime = 'native' as const;
  private readonly history: ChatMessage[] = [];
  private readonly tools: ChatTool[];
  private abort: AbortController | null = null;

  constructor(private readonly host: NativeHost) {
    this.tools = host.executor
      .all()
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => {
        const schema = z.toJSONSchema(t.input) as Record<string, unknown>;
        delete schema.$schema;
        return { name: t.name, description: t.description, inputSchema: schema };
      });
  }

  async prompt(text: string, signal: AbortSignal): Promise<TurnResult> {
    this.abort = new AbortController();
    const turnSignal = AbortSignal.any([signal, this.abort.signal]);
    const { binding, provider, executor, emit } = this.host;
    const maxIterations = this.host.maxIterations ?? 40;
    const usage = { inputTokens: 0, outputTokens: 0 };
    // If a previous turn was cancelled between a tool request and its result, close those calls first
    // so the conversation stays well-formed for every provider.
    const last = this.history[this.history.length - 1];
    const dangling = last?.role === 'assistant' ? last.content.filter((b): b is Extract<ChatBlock, { type: 'tool_use' }> => b.type === 'tool_use') : [];
    this.history.push({
      role: 'user',
      content: [
        ...dangling.map((d): ChatBlock => ({ type: 'tool_result', toolUseId: d.id, isError: true, content: 'Cancelled by the user before this tool ran.' })),
        { type: 'text', text },
      ],
    });

    try {
      for (let iteration = 0; iteration < maxIterations; iteration++) {
        if (turnSignal.aborted) return { stopReason: 'cancelled', usage };
        const textId = newId('msg');
        const thoughtId = newId('msg');
        let acc = '';
        let thought = '';
        const result = await provider.turn(
          { model: this.host.model, system: systemPrompt(this.host.projectName), messages: this.history, tools: this.tools, ...(this.host.effort ? { effort: this.host.effort } : {}) },
          (e) => {
            if (e.type === 'text_delta') {
              acc += e.text;
              emit({ type: 'message', id: textId, role: 'agent', text: acc, ts: nowIso() });
            } else {
              thought += e.text;
              emit({ type: 'message', id: thoughtId, role: 'thought', text: thought, ts: nowIso() });
            }
          },
          turnSignal,
        );
        usage.inputTokens += result.usage.inputTokens ?? 0;
        usage.outputTokens += result.usage.outputTokens ?? 0;
        await this.host.ledger.append(binding.projectId, {
          type: 'provider.request',
          actor: this.host.actor,
          sessionId: binding.sessionId,
          ...(binding.taskId ? { taskId: binding.taskId } : {}),
          summary: `${provider.kind}/${this.host.model} → ${result.stopReason}`,
          data: { providerId: provider.id, model: this.host.model, servedBy: result.servedBy, stopReason: result.stopReason, usage: result.usage, locality: provider.locality },
        });
        // Text that arrived without deltas (non-streaming providers) is still shown.
        const finalText = result.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
        if (finalText && !acc) emit({ type: 'message', id: textId, role: 'agent', text: finalText, ts: nowIso() });
        if (usage.inputTokens || usage.outputTokens) emit({ type: 'usage', id: newId('evt'), used: usage.inputTokens + usage.outputTokens, ts: nowIso() });

        this.history.push({ role: 'assistant', content: result.content, ...(result.native ? { native: result.native } : {}) });

        if (result.stopReason === 'refusal') {
          emit({ type: 'notice', id: newId('evt'), level: 'warning', text: 'The model declined this request.', ts: nowIso() });
          return { stopReason: 'refusal', usage };
        }
        if (result.stopReason === 'pause_turn') continue;

        const toolUses = result.content.filter((b): b is Extract<ChatBlock, { type: 'tool_use' }> => b.type === 'tool_use');
        if (toolUses.length === 0) return { stopReason: result.stopReason === 'max_tokens' ? 'max_tokens' : 'end_turn', usage };

        const results: ChatBlock[] = [];
        for (const call of toolUses) {
          const tool = executor.get(call.name);
          const kind = tool ? CATEGORY_KIND[tool.category] : 'other';
          const toolCallId = call.id;
          const title = tool ? `${tool.title}` : call.name;
          const detail = JSON.stringify(call.input ?? {}, null, 2).slice(0, 2000);
          emit({ type: 'tool_call', id: `tc_${toolCallId}`, toolCallId, title, kind, status: 'in_progress', detail, ts: nowIso() });

          if (result.stopReason === 'max_tokens') {
            // A tool input cut off at max_tokens may parse as a valid partial object: never run it.
            results.push({ type: 'tool_result', toolUseId: call.id, isError: true, content: 'Tool input was truncated (output limit reached). Retry with smaller inputs, e.g. split the change into several propose_change calls.' });
            emit({ type: 'tool_call', id: `tc_${toolCallId}`, toolCallId, title, kind, status: 'failed', detail: 'Truncated input — not executed', ts: nowIso() });
            continue;
          }
          if (result.invalidToolInputs?.includes(call.id)) {
            results.push({ type: 'tool_result', toolUseId: call.id, isError: true, content: JSON.stringify({ INVALID_JSON: JSON.stringify(call.input) }) });
            emit({ type: 'tool_call', id: `tc_${toolCallId}`, toolCallId, title, kind, status: 'failed', detail: 'Invalid JSON input', ts: nowIso() });
            continue;
          }
          const r = await executor.invoke(call.name, call.input, {
            projectId: binding.projectId,
            actor: this.host.actor,
            sessionId: binding.sessionId,
            ...(binding.taskId ? { taskId: binding.taskId } : {}),
            signal: turnSignal,
            ...(binding.proposalOnly ? { proposalOnly: true } : {}),
            ...(binding.isolated ? { workspaceOverride: binding.workspace } : {}),
          });
          results.push({ type: 'tool_result', toolUseId: call.id, content: r.text, ...(r.ok ? {} : { isError: true }) });
          emit({
            type: 'tool_call',
            id: `tc_${toolCallId}`,
            toolCallId,
            title,
            kind,
            status: r.ok ? 'completed' : 'failed',
            detail: r.ok ? r.text.slice(0, 2000) : `${r.error?.code}: ${r.error?.message}`,
            ts: nowIso(),
          });
        }
        // All tool results go back in a single user message.
        this.history.push({ role: 'user', content: results });
      }
      emit({ type: 'notice', id: newId('evt'), level: 'warning', text: `Stopped after ${maxIterations} model turns. Send another message to continue.`, ts: nowIso() });
      return { stopReason: 'max_turn_requests', usage };
    } catch (err) {
      if (turnSignal.aborted) return { stopReason: 'cancelled', usage };
      throw err instanceof AqlyntError ? err : new AqlyntError(ErrorCodes.ProviderError, toErrorMessage(err));
    } finally {
      this.abort = null;
    }
  }

  async cancel(): Promise<void> {
    this.abort?.abort();
  }

  async dispose(): Promise<void> {
    this.abort?.abort();
  }
}
