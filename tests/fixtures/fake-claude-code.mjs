#!/usr/bin/env node
/*
 * A stand-in for the Claude Code CLI, used by tests. It implements `auth status --json` and one scripted
 * `--print` turn that writes the same stream-json lines Claude Code 2.1 writes, calling AQLYNT's tools
 * through the MCP server named in --mcp-config (the real bridge relay). Every invocation is appended to
 * FAKE_CLAUDE_LOG so tests can check the arguments and environment AQLYNT used.
 *
 * Prompt keywords: "hang" (never finishes), "limit" (plan limit reached), "propose" (propose_change),
 * anything else reads README.md.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const log = (entry) => {
  if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify(entry)}\n`);
};
const env = { hasApiKey: !!process.env.ANTHROPIC_API_KEY, hasToken: !!process.env.AQLYNT_TOKEN, nonblocking: process.env.MCP_CONNECTION_NONBLOCKING ?? null };

if (argv[0] === 'auth' && argv[1] === 'status') {
  log({ command: 'auth status', argv, env });
  if (process.env.FAKE_CLAUDE_AUTH === 'signed-out') {
    out({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' });
    process.exit(1);
  }
  out({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'person@example.com', orgId: 'org-0001', orgName: "Person's Organization", subscriptionType: 'max' });
  process.exit(0);
}

const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

let prompt = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt += chunk;
log({ command: 'print', argv, env, prompt });

const sessionId = opt('--session-id') ?? opt('--resume') ?? 'missing';
const usage = { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 0, output_tokens: 20 };
let nextMessage = 1;
const assistant = (content) => out({ type: 'assistant', message: { id: `msg_${nextMessage++}`, type: 'message', role: 'assistant', content, usage }, parent_tool_use_id: null, session_id: sessionId });
const finish = (extra = {}) => {
  out({ type: 'result', subtype: 'success', is_error: false, result: 'done', stop_reason: 'end_turn', session_id: sessionId, total_cost_usd: 0.42, usage, modelUsage: { 'claude-fake': { contextWindow: 200000 } }, ...extra });
  mcp?.child.kill();
  process.exit(0);
};

function mcpClient(server) {
  const child = spawn(server.command, server.args ?? [], { env: { ...process.env, ...(server.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let stderr = '';
  let next = 1;
  const pending = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  child.stderr.on('data', (d) => (stderr += d));
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = next++;
      const t = setTimeout(() => reject(new Error(`timeout ${method}: ${stderr}`)), 15_000);
      pending.set(id, (msg) => {
        clearTimeout(t);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const notify = (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  return { child, request, notify };
}

const server = JSON.parse(readFileSync(opt('--mcp-config'), 'utf8')).mcpServers?.aqlynt;
let mcp;
let tools = [];
let status = 'missing';
if (server) {
  mcp = mcpClient(server);
  try {
    await mcp.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-claude-code', version: '1' } });
    mcp.notify('notifications/initialized');
    tools = (await mcp.request('tools/list', {})).tools.map((t) => `mcp__aqlynt__${t.name}`);
    status = 'connected';
  } catch {
    status = 'failed';
  }
}
out({ type: 'system', subtype: 'init', cwd: process.cwd(), session_id: sessionId, tools, mcp_servers: [{ name: 'aqlynt', status }], model: 'claude-fake', permissionMode: opt('--permission-mode'), apiKeySource: process.env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : 'none', claude_code_version: '0.0.0-fake' });

async function callTool(id, name, input) {
  assistant([{ type: 'tool_use', id, name: `mcp__aqlynt__${name}`, input }]);
  const r = await mcp.request('tools/call', { name, arguments: input });
  out({ type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: r.content, ...(r.isError ? { is_error: true } : {}) }] }, parent_tool_use_id: null, session_id: sessionId });
  return r;
}

if (prompt.includes('hang')) {
  setInterval(() => undefined, 1000);
} else if (prompt.includes('limit')) {
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1796469600, rateLimitType: 'five_hour' }, session_id: sessionId });
  finish({ subtype: 'success', is_error: true, result: "You've hit your limit · resets 3pm" });
} else if (prompt.includes('propose')) {
  const r = await callTool('toolu_propose', 'propose_change', { title: 'Add notes', edits: [{ path: 'NOTES.md', kind: 'create', content: 'notes from claude\n' }] });
  const applied = !r.isError && r.content.some((c) => c.text.includes('"applied"'));
  assistant([{ type: 'text', text: applied ? 'Added NOTES.md.' : 'The change was not applied.' }]);
  finish();
} else {
  // Streamed text first (as with --include-partial-messages), then the complete block.
  const id = `msg_${nextMessage}`;
  out({ type: 'stream_event', event: { type: 'message_start', message: { id } }, session_id: sessionId });
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, session_id: sessionId });
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Reading ' } }, session_id: sessionId });
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'the README.' } }, session_id: sessionId });
  out({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 }, session_id: sessionId });
  assistant([{ type: 'text', text: 'Reading the README.' }]);
  const r = await callTool('toolu_read', 'read_file', { path: 'README.md' });
  const text = r.content.map((c) => c.text).join('');
  assistant([{ type: 'text', text: `README says: ${text.includes('# Demo project') ? '# Demo project' : 'something else'}` }]);
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1796469600, rateLimitType: 'five_hour' }, session_id: sessionId });
  finish();
}
