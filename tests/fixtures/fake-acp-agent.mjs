// A real ACP agent process used by integration tests. It exercises every client capability Aqlynt
// serves: session updates, fs read/write, permission requests, terminals, and the Aqlynt MCP bridge.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';

let sessionCwd = '';
let mcpServers = [];

function callMcp(server, calls) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    for (const e of server.env ?? []) env[e.name] = e.value;
    const child = spawn(server.command, server.args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    let id = 0;
    const waiting = new Map();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined) waiting.get(msg.id)?.(msg);
      }
    });
    child.on('error', reject);
    const req = (method, params) =>
      new Promise((res) => {
        const myId = ++id;
        waiting.set(myId, res);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: myId, method, params })}\n`);
      });
    (async () => {
      await req('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-agent', version: '1' } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      const results = [];
      for (const [name, args] of calls) results.push(await req('tools/call', { name, arguments: args }));
      child.kill();
      resolve(results);
    })().catch(reject);
  });
}

const app = acp
  .agent({ name: 'fake-agent' })
  .onRequest(acp.methods.agent.initialize, () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentCapabilities: { loadSession: false, promptCapabilities: { image: false, audio: false, embeddedContext: true }, mcpCapabilities: { http: false, sse: false } },
    agentInfo: { name: 'fake-agent', version: '9.9.9' },
    authMethods: [],
  }))
  .onRequest(acp.methods.agent.session.new, (ctx) => {
    sessionCwd = ctx.params.cwd;
    mcpServers = ctx.params.mcpServers;
    return { sessionId: 'fake-session-1', modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan only' }] } };
  })
  .onRequest(acp.methods.agent.session.setMode, () => ({}))
  .onNotification(acp.methods.agent.session.cancel, () => undefined)
  .onRequest(acp.methods.agent.session.prompt, async (ctx) => {
    const client = ctx.client;
    const sessionId = ctx.params.sessionId;
    const say = (text) => client.notify(acp.methods.client.session.update, { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } });
    await say('Looking at the project. ');
    await client.notify(acp.methods.client.session.update, {
      sessionId,
      update: { sessionUpdate: 'plan', entries: [{ content: 'Read README', priority: 'high', status: 'in_progress' }, { content: 'Write NOTES.md', priority: 'medium', status: 'pending' }] },
    });

    const readme = await client.request(acp.methods.client.fs.readTextFile, { sessionId, path: join(sessionCwd, 'README.md') });

    // Use Aqlynt's MCP tools through the bridge entry Aqlynt gave us.
    const aqlynt = mcpServers.find((s) => s.name === 'aqlynt');
    let projectName = 'unknown';
    if (aqlynt) {
      const [overview] = await callMcp(aqlynt, [['project_overview', {}]]);
      projectName = JSON.parse(overview.result.content[0].text).name;
    }

    await client.notify(acp.methods.client.session.update, {
      sessionId,
      update: { sessionUpdate: 'tool_call', toolCallId: 'tc-edit', title: 'Write NOTES.md', kind: 'edit', status: 'pending', locations: [{ path: join(sessionCwd, 'NOTES.md') }] },
    });
    const perm = await client.request(acp.methods.client.session.requestPermission, {
      sessionId,
      toolCall: { toolCallId: 'tc-edit', title: 'Write NOTES.md', kind: 'edit' },
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    });
    if (perm.outcome.outcome === 'selected' && perm.outcome.optionId === 'yes') {
      await client.request(acp.methods.client.fs.writeTextFile, { sessionId, path: join(sessionCwd, 'NOTES.md'), content: `# Notes\nREADME had ${readme.content.length} chars.\n` });
      await client.notify(acp.methods.client.session.update, { sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-edit', status: 'completed' } });
    } else {
      await client.notify(acp.methods.client.session.update, { sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-edit', status: 'failed' } });
    }

    const term = await client.request(acp.methods.client.terminal.create, { sessionId, command: process.execPath, args: ['-e', "console.log('terminal-ok')"] });
    const exit = await client.request(acp.methods.client.terminal.waitForExit, { sessionId, terminalId: term.terminalId });
    const out = await client.request(acp.methods.client.terminal.output, { sessionId, terminalId: term.terminalId });
    await client.request(acp.methods.client.terminal.release, { sessionId, terminalId: term.terminalId });

    await say(`Project is ${projectName}. Terminal said ${out.output.trim()} (exit ${exit.exitCode}).`);
    return { stopReason: 'end_turn' };
  });

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
