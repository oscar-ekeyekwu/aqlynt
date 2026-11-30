import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AnthropicProvider } from '../src/core/providers/anthropic';
import { GeminiProvider } from '../src/core/providers/gemini';
import { OpenAiCompatibleProvider } from '../src/core/providers/openai-compatible';
import { ProviderRegistry } from '../src/core/providers/registry';
import { InsecureTestBackend, SecretStore, type SecretBackend } from '../src/core/secrets/secret-store';
import type { ChatEvent, ChatRequest } from '../src/core/providers/types';
import { tempDir } from './helpers';

let server: Server | null = null;
afterEach(async () => {
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  server = null;
});

async function serve(handler: (req: IncomingMessage, body: string, res: ServerResponse) => void): Promise<string> {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => handler(req, body, res));
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function sse(res: ServerResponse, events: Array<{ event?: string; data: unknown }>): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  for (const e of events) res.write(`${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`);
  res.end();
}

const baseReq: ChatRequest = {
  model: 'm',
  system: 'You are a test.',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  tools: [{ name: 'read_file', description: 'Read', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }],
};

describe('Anthropic provider (official SDK)', () => {
  it('streams text, assembles tool_use, preserves native blocks and sends adaptive thinking + explicit effort', async () => {
    let captured: Record<string, unknown> = {};
    let path = '';
    const url = await serve((req, body, res) => {
      path = req.url ?? '';
      captured = JSON.parse(body) as Record<string, unknown>;
      sse(res, [
        { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 1 } } } },
        { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
        { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Reading ' } } },
        { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'the file.' } } },
        { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
        { event: 'content_block_start', data: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} } } },
        { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path": ' } } },
        { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"src/a.ts"}' } } },
        { event: 'content_block_stop', data: { type: 'content_block_stop', index: 1 } },
        { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 30 } } },
        { event: 'message_stop', data: { type: 'message_stop' } },
      ]);
    });
    const p = new AnthropicProvider({ id: 'a', kind: 'anthropic', name: 'A', apiKey: 'sk-test', baseUrl: url });
    const events: ChatEvent[] = [];
    const r = await p.turn({ ...baseReq, model: 'claude-opus-5-5' }, (e) => events.push(e), new AbortController().signal);
    expect(path).toContain('/v1/messages');
    expect(events.filter((e) => e.type === 'text_delta').map((e) => e.text).join('')).toBe('Reading the file.');
    expect(r.stopReason).toBe('tool_use');
    expect(r.content).toEqual([
      { type: 'text', text: 'Reading the file.' },
      { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'src/a.ts' } },
    ]);
    expect(r.native?.providerKind).toBe('anthropic');
    expect(r.usage).toMatchObject({ inputTokens: 12, outputTokens: 30 });
    expect(captured.model).toBe('claude-opus-5-5');
    expect(captured.max_tokens).toBe(64000);
    expect(captured.stream).toBe(true);
    expect(captured.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(captured.output_config).toEqual({ effort: 'high' });
    expect((captured.system as Array<{ cache_control?: unknown }>)[0]!.cache_control).toEqual({ type: 'ephemeral' });
    // Behind a custom gateway, fields a proxy may reject are omitted.
    expect((captured.tools as Array<Record<string, unknown>>)[0]!.eager_input_streaming).toBeUndefined();
    expect(captured.fallbacks).toBeUndefined();
  });

  it('replays native assistant content verbatim on the next turn and maps auth errors', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const url = await serve((_req, body, res) => {
      bodies.push(JSON.parse(body) as Record<string, unknown>);
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
    });
    const p = new AnthropicProvider({ id: 'a', kind: 'anthropic', name: 'A', apiKey: 'bad', baseUrl: url });
    const nativeBlocks = [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text: 'prev' }];
    await expect(
      p.turn(
        { ...baseReq, model: 'claude-sonnet-5-5', messages: [...baseReq.messages, { role: 'assistant', content: [{ type: 'text', text: 'prev' }], native: { providerKind: 'anthropic', content: nativeBlocks } }, { role: 'user', content: [{ type: 'text', text: 'next' }] }] },
        () => undefined,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'provider_error', message: expect.stringContaining('401') });
    expect((bodies[0]!.messages as Array<{ content: unknown }>)[1]!.content).toEqual(nativeBlocks);
  });
});

describe('OpenAI-compatible provider', () => {
  it('assembles streamed tool calls and flags invalid JSON arguments', async () => {
    let captured: Record<string, unknown> = {};
    const url = await serve((_req, body, res) => {
      captured = JSON.parse(body) as Record<string, unknown>;
      sse(res, [
        { data: { choices: [{ delta: { content: 'Checking' } }] } },
        { data: { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'read_', arguments: '{"pa' } }] } }] } },
        { data: { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'file', arguments: 'th":"x.ts"}' } }] } }] } },
        { data: { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_b', function: { name: 'read_file', arguments: '{broken' } }] } }] } },
        { data: { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 7 } } },
        { data: '[DONE]' },
      ]);
    });
    const p = new OpenAiCompatibleProvider({ id: 'o', kind: 'openai-compatible', name: 'Local', baseUrl: `${url}/v1` });
    expect(p.locality).toBe('local');
    const r = await p.turn(
      { ...baseReq, messages: [...baseReq.messages, { role: 'assistant', content: [{ type: 'tool_use', id: 't0', name: 'read_file', input: { path: 'y' } }] }, { role: 'user', content: [{ type: 'tool_result', toolUseId: 't0', content: '{"ok":true}' }] }] },
      () => undefined,
      new AbortController().signal,
    );
    expect(r.stopReason).toBe('tool_use');
    expect(r.content[0]).toEqual({ type: 'text', text: 'Checking' });
    expect(r.content[1]).toEqual({ type: 'tool_use', id: 'call_a', name: 'read_file', input: { path: 'x.ts' } });
    expect(r.invalidToolInputs).toEqual(['call_b']);
    expect(r.usage).toEqual({ inputTokens: 5, outputTokens: 7 });
    const msgs = captured.messages as Array<{ role: string; tool_calls?: unknown; tool_call_id?: string }>;
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(msgs[3]!.tool_call_id).toBe('t0');
    expect((captured.tools as Array<{ type: string }>)[0]!.type).toBe('function');
  });
});

describe('Gemini provider', () => {
  it('streams text and function calls via SSE', async () => {
    let captured: Record<string, unknown> = {};
    let reqUrl = '';
    let apiKeyHeader = '';
    const url = await serve((req, body, res) => {
      reqUrl = req.url ?? '';
      apiKeyHeader = String(req.headers['x-goog-api-key'] ?? '');
      captured = JSON.parse(body) as Record<string, unknown>;
      sse(res, [
        { data: { candidates: [{ content: { parts: [{ text: 'On it. ' }] } }] } },
        { data: { candidates: [{ content: { parts: [{ functionCall: { name: 'read_file', args: { path: 'main.go' } } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4 } } },
      ]);
    });
    const p = new GeminiProvider({ id: 'g', kind: 'gemini', name: 'G', apiKey: 'gk', baseUrl: url });
    const r = await p.turn({ ...baseReq, model: 'gemini-test' }, () => undefined, new AbortController().signal);
    expect(reqUrl).toBe('/models/gemini-test:streamGenerateContent?alt=sse');
    expect(apiKeyHeader).toBe('gk');
    expect(r.stopReason).toBe('tool_use');
    expect(r.content[1]).toMatchObject({ type: 'tool_use', name: 'read_file', input: { path: 'main.go' } });
    const decl = (captured.tools as Array<{ functionDeclarations: Array<{ parameters: Record<string, unknown> }> }>)[0]!.functionDeclarations[0]!;
    expect(decl.parameters.additionalProperties).toBeUndefined();
  });
});

describe('provider registry', () => {
  it('stores keys only in the secret store and never exposes them', async () => {
    const dir = await tempDir();
    const reg = new ProviderRegistry(dir, new SecretStore(dir, new InsecureTestBackend()));
    const p = await reg.save({ kind: 'anthropic', name: 'Claude', apiKey: 'sk-ant-secret', enabled: true });
    expect(p.hasCredential).toBe(true);
    expect(p.defaultModel).toBe('claude-opus-5-5');
    expect(JSON.stringify(p)).not.toContain('sk-ant-secret');
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(`${dir}/providers.json`, 'utf8')).not.toContain('sk-ant-secret');
    expect(await readFile(`${dir}/secrets.json`, 'utf8')).not.toContain('sk-ant-secret');
    expect(p.models.find((m) => m.id === 'claude-opus-5-5')?.inputCostPerMTok).toBe(4);
  });

  it('refuses to persist credentials without secure storage', async () => {
    const dir = await tempDir();
    const unavailable: SecretBackend = { isAvailable: () => false, backendName: () => 'none', encrypt: () => Buffer.alloc(0), decrypt: () => '' };
    const reg = new ProviderRegistry(dir, new SecretStore(dir, unavailable));
    await expect(reg.save({ kind: 'openai', name: 'OpenAI', apiKey: 'sk-x', enabled: true })).rejects.toMatchObject({ code: 'unavailable' });
  });
});
