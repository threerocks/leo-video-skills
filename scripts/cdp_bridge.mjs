#!/usr/bin/env node
/**
 * cdp_bridge.mjs — Persistent local Chrome CDP WebSocket bridge (zero dependencies, Node 22+).
 *
 * Keeps ONE authorized Chrome remote-debugging WebSocket alive on 127.0.0.1:3457 so that
 * youtube-studio-publisher, bilibili-publisher, and tiktok-publisher can run repeatedly
 * without triggering Chrome's "Allow remote debugging" prompt on every run.
 *
 * Endpoints:
 *   GET  /health         -> { status: "ok", connected: true|false }
 *   POST /cdp            -> body { method, params, sessionId } -> forwards raw CDP command
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const PORT = parseInt(process.env.LEO_CDP_BRIDGE_PORT || '3457', 10);
let ws = null;
let cmdId = 0;
const pending = new Map();
let connecting = null;

function checkTcp(port) {
  return new Promise((resolve) => {
    const s = net.createConnection(port, '127.0.0.1');
    const t = setTimeout(() => { s.destroy(); resolve(false); }, 1500);
    s.once('connect', () => { clearTimeout(t); s.destroy(); resolve(true); });
    s.once('error', () => { clearTimeout(t); resolve(false); });
  });
}

async function discoverWsUrl() {
  if (process.env.CDP_WS_URL) return process.env.CDP_WS_URL;
  const home = os.homedir();
  const files = os.platform() === 'darwin'
    ? [path.join(home, 'Library/Application Support/Google/Chrome/DevToolsActivePort')]
    : os.platform() === 'linux'
      ? [path.join(home, '.config/google-chrome/DevToolsActivePort')]
      : [path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/User Data/DevToolsActivePort')];

  for (const f of files) {
    try {
      const [pLine, wsPath] = fs.readFileSync(f, 'utf-8').trim().split('\n').map((s) => s.trim());
      const p = parseInt(pLine, 10);
      if (p > 0 && (await checkTcp(p))) {
        return wsPath ? `ws://127.0.0.1:${p}${wsPath}` : `ws://127.0.0.1:${p}/devtools/browser`;
      }
    } catch { /* fallback */ }
  }

  for (const port of [9222, 9229, 9333]) {
    if (await checkTcp(port)) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (res.ok) {
          const info = await res.json();
          if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
        }
      } catch { /* ignore */ }
      return `ws://127.0.0.1:${port}/devtools/browser`;
    }
  }
  throw new Error('No Chrome remote debugging port found (enable chrome://inspect/#remote-debugging).');
}

async function ensureConnected() {
  if (ws && ws.readyState === 1) return;
  if (connecting) return connecting;
  connecting = (async () => {
    const url = await discoverWsUrl();
    await new Promise((resolve, reject) => {
      const sock = new WebSocket(url);
      const timer = setTimeout(() => {
        try { sock.close(); } catch {}
        reject(new Error('Timed out waiting for Chrome "Allow remote debugging" confirmation.'));
      }, 180000);
      sock.addEventListener('open', () => {
        clearTimeout(timer);
        ws = sock;
        console.log(`[cdp-bridge] Connected to Chrome: ${url}`);
        resolve();
      });
      sock.addEventListener('error', (e) => {
        clearTimeout(timer);
        reject(new Error(e?.message || 'WebSocket connection failed'));
      });
      sock.addEventListener('close', () => {
        if (ws === sock) ws = null;
        for (const [, p] of pending) {
          clearTimeout(p.timer);
          p.reject(new Error('Chrome WebSocket disconnected'));
        }
        pending.clear();
      });
      sock.addEventListener('message', (evt) => {
        const msg = JSON.parse(typeof evt.data === 'string' ? evt.data : evt.data.toString());
        if (msg.id && pending.has(msg.id)) {
          const entry = pending.get(msg.id);
          clearTimeout(entry.timer);
          pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message));
          else entry.resolve(msg.result);
        }
      });
    });
  })().finally(() => { connecting = null; });
  return connecting;
}

function sendRawCDP(method, params = {}, sessionId = null) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) return reject(new Error('Not connected to Chrome'));
    const id = ++cmdId;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP timeout: ${method}`));
    }, 45000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify(payload));
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    if (req.url === '/health' && req.method === 'GET') {
      res.end(JSON.stringify({ status: 'ok', connected: Boolean(ws && ws.readyState === 1) }));
      return;
    }
    if (req.url === '/cdp' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { method, params = {}, sessionId = null } = JSON.parse(body || '{}');
      await ensureConnected();
      const result = await sendRawCDP(method, params, sessionId);
      res.end(JSON.stringify({ result }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not found' }));
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err?.message || String(err) }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[cdp-bridge] Listening on http://127.0.0.1:${PORT}`);
  ensureConnected().catch((e) => console.error('[cdp-bridge] Initial connect deferred:', e.message));
});
