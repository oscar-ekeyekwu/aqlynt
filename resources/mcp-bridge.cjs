#!/usr/bin/env node
/*
 * Aqlynt MCP stdio bridge.
 *
 * A deliberately tiny, dependency-free relay between an MCP client's stdio and the Aqlynt
 * desktop app's local bridge endpoint (named pipe on Windows, unix socket elsewhere).
 * It has no capabilities of its own: it authenticates with a token, then copies bytes.
 * All validation, permission checks, approvals and auditing happen inside the Aqlynt app.
 *
 * Launched by agents as:  <Aqlynt executable> <this file>   with ELECTRON_RUN_AS_NODE=1
 * Environment:
 *   AQLYNT_TOKEN    required — per-session token (or the external-access token)
 *   AQLYNT_BRIDGE   optional — endpoint; otherwise read from the discovery file
 *   AQLYNT_PROJECT  optional — project id (external clients only)
 *   AQLYNT_DATA_DIR optional — Aqlynt data directory used to locate mcp-bridge.json
 */
'use strict';

const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function fail(message) {
  process.stderr.write(`[aqlynt-mcp-bridge] ${message}\n`);
  process.exit(1);
}

function defaultDataDirs() {
  const home = os.homedir();
  const names = ['Aqlynt', 'aqlynt'];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return names.map((n) => path.join(appData, n));
  }
  if (process.platform === 'darwin') return names.map((n) => path.join(home, 'Library', 'Application Support', n));
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return names.map((n) => path.join(xdg, n));
}

function resolveEndpoint() {
  if (process.env.AQLYNT_BRIDGE) return process.env.AQLYNT_BRIDGE;
  const dirs = process.env.AQLYNT_DATA_DIR ? [process.env.AQLYNT_DATA_DIR] : defaultDataDirs();
  for (const dir of dirs) {
    try {
      const info = JSON.parse(fs.readFileSync(path.join(dir, 'mcp-bridge.json'), 'utf8'));
      if (info && typeof info.endpoint === 'string') return info.endpoint;
    } catch (_) {
      /* try next */
    }
  }
  return null;
}

const token = process.env.AQLYNT_TOKEN;
if (!token) fail('AQLYNT_TOKEN is not set.');
const endpoint = resolveEndpoint();
if (!endpoint) fail('Cannot find the Aqlynt bridge endpoint. Is Aqlynt running with MCP access enabled?');

const socket = net.createConnection(endpoint);
let handshakeDone = false;
let buffer = Buffer.alloc(0);

const handshakeTimer = setTimeout(() => fail('Timed out waiting for Aqlynt to accept the connection.'), 10000);

socket.on('connect', () => {
  const hello = { aqlyntBridge: 1, token };
  if (process.env.AQLYNT_PROJECT) hello.project = process.env.AQLYNT_PROJECT;
  socket.write(`${JSON.stringify(hello)}\n`);
});

socket.on('data', (chunk) => {
  if (handshakeDone) {
    process.stdout.write(chunk);
    return;
  }
  buffer = Buffer.concat([buffer, chunk]);
  const nl = buffer.indexOf(0x0a);
  if (nl < 0) {
    if (buffer.length > 65536) fail('Invalid handshake response.');
    return;
  }
  let reply;
  try {
    reply = JSON.parse(buffer.subarray(0, nl).toString('utf8'));
  } catch (_) {
    fail('Invalid handshake response.');
  }
  if (!reply || reply.ok !== true) fail(`Connection refused: ${(reply && reply.error) || 'unknown error'}`);
  clearTimeout(handshakeTimer);
  handshakeDone = true;
  const rest = buffer.subarray(nl + 1);
  if (rest.length) process.stdout.write(rest);
  buffer = Buffer.alloc(0);
  process.stdin.pipe(socket);
});

socket.on('error', (err) => fail(`Bridge connection error: ${err.message}`));
socket.on('close', () => process.exit(handshakeDone ? 0 : 1));
process.stdin.on('end', () => socket.end());
