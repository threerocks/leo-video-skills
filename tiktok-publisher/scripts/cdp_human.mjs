#!/usr/bin/env node
/**
 * cdp_human.mjs — Anti-detection, human-paced Chrome CDP input engine.
 *
 * Design principles:
 * 1. Connects to the user's real everyday Chrome (navigator.webdriver === false,
 *    real cookies, extensions, fonts, WebGL/Canvas fingerprint, residential IP).
 * 2. Uses ONLY browser-native CDP Input events (isTrusted === true):
 *    - Smooth cubic Bézier mouse movement with micro-tremor & easing
 *    - Randomized click coordinates inside element's inner safe box (never dead-center)
 *    - Realistic hover pause + mouse press/hold/release timing
 *    - Real mouseWheel scrolling (no synthetic window.scrollTo)
 *    - Native keyboard shortcuts (Cmd+A / Ctrl+A, Backspace, Enter, Escape, Tab)
 *    - Real keyDown/keyUp typing & native IME Input.insertText
 * 3. Runtime.evaluate is STRICTLY read-only (reads coordinates, text, state).
 *    NEVER calls el.click(), NEVER mutates .value/.textContent, NEVER dispatches
 *    synthetic JS Event objects.
 *
 * Zero external dependencies — requires Node.js 22+ (native WebSocket).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const IS_MAC = os.platform() === 'darwin';

// --- Randomness & human timing helpers ---

export function randBetween(min, max) {
  return min + Math.random() * (max - min);
}

export function randInt(min, max) {
  return Math.floor(randBetween(min, max + 1));
}

/** Approximate Gaussian distribution in [min, max] via Box-Muller / Irwin-Hall. */
export function randHuman(min, max) {
  const u = (Math.random() + Math.random() + Math.random()) / 3;
  return Math.round(min + u * (max - min));
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, Math.max(0, Math.round(ms))));
}

export function humanPause(minMs = 300, maxMs = 850) {
  return sleep(randHuman(minMs, maxMs));
}

// --- Chrome remote debugging port auto-discovery ---

function checkTcpPort(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection(port, '127.0.0.1');
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 1500);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

export async function discoverChromeWsUrl(explicitPort = null) {
  if (process.env.CDP_WS_URL) {
    return process.env.CDP_WS_URL;
  }

  if (explicitPort) {
    const ok = await checkTcpPort(explicitPort);
    if (ok) {
      try {
        const res = await fetch(`http://127.0.0.1:${explicitPort}/json/version`);
        if (res.ok) {
          const info = await res.json();
          if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
        }
      } catch {
        // Fallback to direct path
      }
      return `ws://127.0.0.1:${explicitPort}/devtools/browser`;
    }
  }

  const home = os.homedir();
  const candidates = [];
  if (IS_MAC) {
    candidates.push(
      path.join(home, 'Library/Application Support/Google/Chrome/DevToolsActivePort'),
      path.join(home, 'Library/Application Support/Google/Chrome Canary/DevToolsActivePort'),
      path.join(home, 'Library/Application Support/Chromium/DevToolsActivePort'),
    );
  } else if (os.platform() === 'linux') {
    candidates.push(
      path.join(home, '.config/google-chrome/DevToolsActivePort'),
      path.join(home, '.config/chromium/DevToolsActivePort'),
    );
  } else if (os.platform() === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    candidates.push(
      path.join(localAppData, 'Google/Chrome/User Data/DevToolsActivePort'),
      path.join(localAppData, 'Chromium/User Data/DevToolsActivePort'),
    );
  }

  for (const file of candidates) {
    try {
      const content = fs.readFileSync(file, 'utf-8').trim();
      const [portLine, wsPath] = content.split('\n').map((s) => s.trim());
      const port = parseInt(portLine, 10);
      if (port > 0 && port < 65536 && (await checkTcpPort(port))) {
        return wsPath
          ? `ws://127.0.0.1:${port}${wsPath}`
          : `ws://127.0.0.1:${port}/devtools/browser`;
      }
    } catch {
      // Try next path
    }
  }

  for (const port of [9222, 9229, 9333]) {
    if (await checkTcpPort(port)) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (res.ok) {
          const info = await res.json();
          if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
        }
      } catch {
        // ignore
      }
      return `ws://127.0.0.1:${port}/devtools/browser`;
    }
  }

  throw new Error(
    'No Chrome remote debugging port found.\n' +
      'Please enable chrome://inspect/#remote-debugging in Chrome (recommended),\n' +
      'or start Chrome with --remote-debugging-port=9222.'
  );
}

// --- Key definitions for CDP Input.dispatchKeyEvent ---

const SPECIAL_KEYS = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
};

// --- Main CDP Human Client ---

export class HumanCDPClient {
  constructor(options = {}) {
    this.port = options.port || null;
    this.wsUrl = options.wsUrl || null;
    this.bridgePort = parseInt(process.env.LEO_CDP_BRIDGE_PORT || '3457', 10);
    this.bridgeUrl = null;
    this.timeoutMs = options.timeoutMs || 45000;
    this.ws = null;
    this.cmdId = 0;
    this.pending = new Map();
    this.sessions = new Map(); // targetId -> sessionId
    this.cursor = { x: randInt(180, 420), y: randInt(160, 340) };
  }

  async connect() {
    if (this.bridgeUrl) return;
    if (this.ws && this.ws.readyState === 1) return;

    // Prefer persistent local cdp_bridge daemon (avoids repeated Chrome "Allow" prompts)
    if (!this.wsUrl && !this.port) {
      try {
        const res = await fetch(`http://127.0.0.1:${this.bridgePort}/health`, {
          signal: AbortSignal.timeout(800),
        });
        if (res.ok) {
          const h = await res.json();
          if (h?.status === 'ok') {
            this.bridgeUrl = `http://127.0.0.1:${this.bridgePort}`;
            return;
          }
        }
      } catch {
        // Bridge not running; fall back to direct WebSocket
      }
    }

    const url = this.wsUrl || (await discoverChromeWsUrl(this.port));
    const WS = globalThis.WebSocket;
    if (!WS) {
      throw new Error('Node.js 22+ is required (native WebSocket not found).');
    }

    await new Promise((resolve, reject) => {
      const ws = new WS(url);
      this.ws = ws;

      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(
          new Error(
            'Timed out waiting for Chrome CDP connection (60s). If Chrome showed an "Allow remote debugging" prompt, please click Allow and retry.'
          )
        );
      }, 60000);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });

      ws.addEventListener('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${err?.message || 'connection failed'}`));
      });

      ws.addEventListener('close', () => {
        this.ws = null;
        this.sessions.clear();
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error('CDP WebSocket closed'));
        }
        this.pending.clear();
      });

      ws.addEventListener('message', (evt) => {
        const raw = typeof evt.data === 'string' ? evt.data : evt.data.toString();
        const msg = JSON.parse(raw);
        if (msg.method === 'Target.attachedToTarget') {
          const { sessionId, targetInfo } = msg.params;
          this.sessions.set(targetInfo.targetId, sessionId);
        }
        if (msg.id && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          clearTimeout(entry.timer);
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      });
    });
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  async send(method, params = {}, sessionId = null) {
    if (this.bridgeUrl) {
      const res = await fetch(`${this.bridgeUrl}/cdp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, params, sessionId }),
        signal: AbortSignal.timeout(this.timeoutMs + 15000),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(`CDP ${method}: ${data.error || res.statusText}`);
      }
      return data.result;
    }

    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) {
        return reject(new Error('CDP WebSocket is not connected'));
      }
      const id = ++this.cmdId;
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async listTargets() {
    const res = await this.send('Target.getTargets');
    return (res.targetInfos || []).filter((t) => t.type === 'page');
  }

  async createTab(url, { background = true } = {}) {
    const res = await this.send('Target.createTarget', { url, background });
    const targetId = res.targetId;
    const sessionId = await this.attach(targetId);
    await this.waitForReady(sessionId);
    return { targetId, sessionId };
  }

  async attach(targetId) {
    if (this.sessions.has(targetId)) return this.sessions.get(targetId);
    const res = await this.send('Target.attachToTarget', { targetId, flatten: true });
    this.sessions.set(targetId, res.sessionId);
    return res.sessionId;
  }

  /**
   * Brings target tab to foreground so document.visibilityState === 'visible'
   * and Chrome gives full 60fps compositor + keyboard focus (essential for both
   * real Input.* delivery and anti-detection).
   */
  async activateTab(targetId, sessionId) {
    try {
      await this.send('Target.activateTarget', { targetId });
    } catch {
      // ignore if unsupported
    }
    if (sessionId) {
      try {
        await this.send('Page.bringToFront', {}, sessionId);
      } catch {
        // ignore
      }
    }
    await sleep(350);
  }

  async closeTab(targetId) {
    await this.send('Target.closeTarget', { targetId });
    this.sessions.delete(targetId);
  }

  async navigate(sessionId, url) {
    await this.send('Page.enable', {}, sessionId);
    await this.send('Page.navigate', { url }, sessionId);
    await this.waitForReady(sessionId);
  }

  async waitForReady(sessionId, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const state = await this.evalReadOnly(sessionId, 'document.readyState');
        if (state === 'complete') return true;
      } catch {
        // page still loading
      }
      await sleep(350);
    }
    return false;
  }

  /**
   * STRICTLY READ-ONLY JS evaluation (inspect coordinates, text, state).
   * Do not mutate DOM or call synthetic .click()/.dispatchEvent() here.
   */
  async evalReadOnly(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Runtime.evaluate exception');
    }
    return res.result?.value;
  }

  async screenshot(sessionId, filePath, format = 'png') {
    const res = await this.send(
      'Page.captureScreenshot',
      {
        format,
        quality: format === 'jpeg' ? 85 : undefined,
      },
      sessionId
    );
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(res.data, 'base64'));
    return filePath;
  }

  /** Native browser file assignment via CDP DOM.setFileInputFiles (no synthetic JS events). */
  async setFiles(sessionId, selector, files) {
    await this.send('DOM.enable', {}, sessionId);
    const doc = await this.send('DOM.getDocument', { depth: -1, pierce: true }, sessionId);
    const node = await this.send(
      'DOM.querySelector',
      { nodeId: doc.root.nodeId, selector },
      sessionId
    );
    if (!node?.nodeId) {
      throw new Error(`File input not found: ${selector}`);
    }
    await this.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files }, sessionId);
  }

  // --- Human-like Mouse Engine (100% Input.dispatchMouseEvent, isTrusted: true) ---

  async moveTo(sessionId, targetX, targetY) {
    const startX = this.cursor.x;
    const startY = this.cursor.y;
    const dist = Math.hypot(targetX - startX, targetY - startY);
    if (dist < 2) {
      this.cursor = { x: targetX, y: targetY };
      return;
    }

    // Randomized cubic Bézier control points for natural hand curve
    const spread = Math.min(120, Math.max(18, dist * 0.25));
    const cp1x = startX + (targetX - startX) * randBetween(0.2, 0.4) + randBetween(-spread, spread);
    const cp1y = startY + (targetY - startY) * randBetween(0.2, 0.4) + randBetween(-spread, spread);
    const cp2x = startX + (targetX - startX) * randBetween(0.6, 0.85) + randBetween(-spread * 0.6, spread * 0.6);
    const cp2y = startY + (targetY - startY) * randBetween(0.6, 0.85) + randBetween(-spread * 0.6, spread * 0.6);

    const steps = Math.min(18, Math.max(7, Math.round(dist / 45) + randInt(2, 5)));

    for (let i = 1; i <= steps; i++) {
      const linearT = i / steps;
      // Smooth ease-in-out cubic
      const t =
        linearT < 0.5
          ? 4 * linearT * linearT * linearT
          : 1 - Math.pow(-2 * linearT + 2, 3) / 2;
      const omt = 1 - t;

      let x =
        omt * omt * omt * startX +
        3 * omt * omt * t * cp1x +
        3 * omt * t * t * cp2x +
        t * t * t * targetX;
      let y =
        omt * omt * omt * startY +
        3 * omt * omt * t * cp1y +
        3 * omt * t * t * cp2y +
        t * t * t * targetY;

      // Subtle micro-tremor except on final landing point
      if (i < steps) {
        x += randBetween(-1.2, 1.2);
        y += randBetween(-1.2, 1.2);
      }

      await this.send(
        'Input.dispatchMouseEvent',
        {
          type: 'mouseMoved',
          x: Math.round(x * 10) / 10,
          y: Math.round(y * 10) / 10,
          pointerType: 'mouse',
        },
        sessionId
      );
      await sleep(randBetween(8, 19));
    }

    this.cursor = { x: targetX, y: targetY };
  }

  async clickPoint(sessionId, x, y, { button = 'left', clickCount = 1 } = {}) {
    await this.moveTo(sessionId, x, y);
    await sleep(randHuman(70, 180)); // Natural hover-before-click pause

    await this.send(
      'Input.dispatchMouseEvent',
      {
        type: 'mousePressed',
        x,
        y,
        button,
        buttons: 1,
        clickCount,
        pointerType: 'mouse',
      },
      sessionId
    );

    await sleep(randHuman(45, 115)); // Physical button hold duration

    await this.send(
      'Input.dispatchMouseEvent',
      {
        type: 'mouseReleased',
        x,
        y,
        button,
        buttons: 0,
        clickCount,
        pointerType: 'mouse',
      },
      sessionId
    );

    await sleep(randHuman(140, 320));
  }

  /** Clicks a randomized point inside the element's inner safe bounding box. */
  async clickRect(sessionId, rect) {
    const padX = Math.min(rect.width * 0.28, 16);
    const padY = Math.min(rect.height * 0.28, 10);
    const x = Math.round(randBetween(rect.left + padX, Math.max(rect.left + padX + 1, rect.right - padX)));
    const y = Math.round(randBetween(rect.top + padY, Math.max(rect.top + padY + 1, rect.bottom - padY)));
    await this.clickPoint(sessionId, x, y);
    return { x, y };
  }

  /** Real browser wheel scroll at given viewport point (never window.scrollTo). */
  async wheelScroll(sessionId, x, y, totalDeltaY) {
    await this.moveTo(sessionId, x, y);
    const sign = totalDeltaY >= 0 ? 1 : -1;
    let remaining = Math.abs(totalDeltaY);

    while (remaining > 0) {
      const step = Math.min(remaining, randInt(320, 480));
      remaining -= step;
      await this.send(
        'Input.dispatchMouseEvent',
        {
          type: 'mouseWheel',
          x,
          y,
          deltaX: 0,
          deltaY: sign * step,
          pointerType: 'mouse',
        },
        sessionId
      );
      await sleep(randHuman(18, 36));
    }
    await sleep(randHuman(100, 180));
  }

  /**
   * Read-only lookup of an element's viewport bounding box.
   * If outside the visible container bounds, scrolls naturally using real mouseWheel!
   */
  async getRectAndScrollIntoView(sessionId, selector, { containerSelector = null, timeoutMs = 35000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let scrolls = 0;
    while (Date.now() < deadline && scrolls < 26) {
      const info = await this.evalReadOnly(
        sessionId,
        `(() => {
          const els = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
          const el = els.find(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; }) || els[0];
          if (!el) return null;
          const r = el.getBoundingClientRect();
          const c = ${containerSelector ? `document.querySelector(${JSON.stringify(containerSelector)})` : 'null'};
          const cr = c
            ? c.getBoundingClientRect()
            : { top: 8, bottom: window.innerHeight - 8, left: 8, right: window.innerWidth - 8 };
          const pad = c ? 28 : 4;
          return {
            rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
            bounds: { top: cr.top + pad, bottom: cr.bottom - pad, cx: (cr.left + cr.right) / 2, cy: (cr.top + cr.bottom) / 2 }
          };
        })()`
      );

      if (!info || info.rect.width === 0 || info.rect.height === 0) {
        await sleep(300);
        continue;
      }

      const { rect, bounds } = info;
      const visTop = Math.max(rect.top, bounds.top);
      const visBottom = Math.min(rect.bottom, bounds.bottom);
      const visHeight = visBottom - visTop;

      // Fully visible OR tall element (e.g. long description box) with >= 60px visible inside container
      const fullyVisible = rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      const tallEnoughVisible = rect.height > (bounds.bottom - bounds.top) * 0.7 && visHeight >= 60;
      if (fullyVisible || tallEnoughVisible) {
        return {
          left: rect.left,
          right: rect.right,
          top: visTop,
          bottom: visBottom,
          width: rect.width,
          height: Math.max(1, visHeight),
        };
      }

      // Scroll using real mouseWheel over the container
      scrolls++;
      const rawDelta = rect.bottom > bounds.bottom
        ? rect.bottom - bounds.bottom + randInt(110, 190)
        : rect.top - bounds.top - randInt(110, 190);
      const delta = Math.max(-680, Math.min(680, rawDelta));
      await this.wheelScroll(
        sessionId,
        Math.round(bounds.cx + randBetween(-50, 50)),
        Math.round(bounds.cy + randBetween(-35, 35)),
        delta
      );
    }
    throw new Error(`Element not visible or not found: ${selector}`);
  }

  async clickSelector(sessionId, selector, options = {}) {
    const rect = await this.getRectAndScrollIntoView(sessionId, selector, options);
    return this.clickRect(sessionId, rect);
  }

  // --- Human-like Keyboard Engine (100% Input.dispatchKeyEvent / insertText, isTrusted: true) ---

  async pressKey(sessionId, keyName, { modifiers = 0, commands = undefined } = {}) {
    const spec = SPECIAL_KEYS[keyName] || {
      key: keyName,
      code: keyName.length === 1 ? `Key${keyName.toUpperCase()}` : keyName,
      keyCode: keyName.length === 1 ? keyName.toUpperCase().charCodeAt(0) : 0,
      text: keyName.length === 1 ? keyName : undefined,
    };

    const downParams = {
      type: spec.text && modifiers === 0 ? 'keyDown' : 'rawKeyDown',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
      modifiers,
    };
    if (spec.text && modifiers === 0) downParams.text = spec.text;
    if (commands) downParams.commands = commands;

    await this.send('Input.dispatchKeyEvent', downParams, sessionId);
    await sleep(randHuman(28, 72));
    await this.send(
      'Input.dispatchKeyEvent',
      {
        type: 'keyUp',
        key: spec.key,
        code: spec.code,
        windowsVirtualKeyCode: spec.keyCode,
        nativeVirtualKeyCode: spec.keyCode,
        modifiers,
      },
      sessionId
    );
    await sleep(randHuman(35, 95));
  }

  /** Native Cmd+A (macOS) / Ctrl+A (Win/Linux) followed by Backspace. */
  async selectAllAndClear(sessionId) {
    const mod = IS_MAC ? 4 : 2; // 4 = Meta, 2 = Ctrl
    await this.pressKey(sessionId, 'a', { modifiers: mod, commands: ['selectAll'] });
    await sleep(randHuman(90, 200));
    await this.pressKey(sessionId, 'Backspace');
    await sleep(randHuman(120, 260));
  }

  /**
   * Human-paced text input using ONLY native CDP keyboard / IME events:
   * - Short pure-ASCII text: real keyDown/keyUp per character with human WPM jitter
   * - CJK / Unicode / multiline text: chunked Input.insertText (browser-native IME commit)
   *   with real Enter key presses between lines.
   */
  async typeText(sessionId, text, { fastPasteLong = true } = {}) {
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    const isLong = text.length > 140;

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (line.length > 0) {
        const isSimpleAscii = /^[\x20-\x7E]+$/.test(line) && (!fastPasteLong || !isLong);
        if (isSimpleAscii && line.length <= 45) {
          for (const ch of line) {
            await this.send(
              'Input.dispatchKeyEvent',
              {
                type: 'keyDown',
                key: ch,
                text: ch,
                unmodifiedText: ch,
                windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0),
              },
              sessionId
            );
            await sleep(randHuman(22, 55));
            await this.send(
              'Input.dispatchKeyEvent',
              {
                type: 'keyUp',
                key: ch,
                windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0),
              },
              sessionId
            );
            await sleep(randHuman(35, 110));
          }
        } else {
          // Chunk into natural IME-phrase-sized pieces (12–38 chars)
          const chunkSize = isLong ? randInt(28, 65) : randInt(6, 18);
          for (let i = 0; i < line.length; i += chunkSize) {
            const chunk = line.slice(i, i + chunkSize);
            await this.send('Input.insertText', { text: chunk }, sessionId);
            await sleep(isLong ? randHuman(40, 110) : randHuman(70, 180));
          }
        }
      }

      if (li < lines.length - 1) {
        await this.pressKey(sessionId, 'Enter');
        await sleep(randHuman(45, 130));
      }
    }
  }
}
