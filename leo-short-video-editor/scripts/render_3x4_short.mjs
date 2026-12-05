#!/usr/bin/env node
/**
 * render_3x4_short.mjs — Fast, zero-libass, hardware-accelerated 1080x1440 (3:4)
 * Long-to-Short Vertical Renderer for leo-short-video-editor.
 *
 * Uses an ephemeral Headless Chrome CDP instance (never touches user's daily Chrome)
 * to render:
 *   1. Crisp 1080x1440 transparent cutout studio frame (top hook title, glowing window
 *      border, optional 4-item takeaway card, bottom TikTok/X safe-zone footer)
 *   2. 1080x8 glowing gradient progress bar
 *   3. Agency-grade frosted-glass mobile bilingual subtitle PNG track (when --burn-mobile-subs
 *      is enabled, zero libass dependency!)
 * Then composites with Apple Silicon h264_videotoolbox + -14 LUFS audio mastering +
 * attached_pic 3:4 cover embedding + 6-frame QA contact sheet.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

function parseArgs(argv) {
  const args = {
    input: '',
    output: '',
    start: 0,
    end: 0,
    speed: 1.0,
    cropBottomPct: 0,
    badge: '@leo_xiaolei · AI & IP',
    titleLine1: '',
    titleLine2: '',
    accent: '#38BDF8',
    accent2: '#A855F7',
    zhSrt: '',
    enSrt: '',
    burnMobileSubs: false,
    takeaways: [],
    cover: '',
    qaSheet: '',
    workDir: '/tmp/leo-short-render',
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i] ?? '';
    switch (k) {
      case '--input': args.input = next(); break;
      case '--output': args.output = next(); break;
      case '--start': args.start = parseFloat(next()); break;
      case '--end': args.end = parseFloat(next()); break;
      case '--speed': args.speed = parseFloat(next()) || 1.0; break;
      case '--crop-bottom-pct': args.cropBottomPct = parseFloat(next()) || 0; break;
      case '--badge': args.badge = next(); break;
      case '--title1': args.titleLine1 = next(); break;
      case '--title2': args.titleLine2 = next(); break;
      case '--accent': args.accent = next(); break;
      case '--accent2': args.accent2 = next(); break;
      case '--zh-srt': args.zhSrt = next(); break;
      case '--en-srt': args.enSrt = next(); break;
      case '--burn-mobile-subs': args.burnMobileSubs = true; break;
      case '--takeaways': args.takeaways = next().split('|').map((s) => s.trim()).filter(Boolean); break;
      case '--cover': args.cover = next(); break;
      case '--qa-sheet': args.qaSheet = next(); break;
      case '--work-dir': args.workDir = next(); break;
    }
  }
  return args;
}

function parseSrt(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf-8').replace(/\r\n/g, '\n');
  const cues = [];
  for (const block of raw.trim().split(/\n\s*\n/)) {
    const lines = block.split('\n');
    if (lines.length < 3) continue;
    const m = lines[1].match(/(\d+):(\d+):(\d+),(\d+)\s*-->\s*(\d+):(\d+):(\d+),(\d+)/);
    if (!m) continue;
    const start = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
    const end = +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 1000;
    const text = lines.slice(2).join(' ').trim();
    cues.push({ start, end, text });
  }
  return cues;
}

function fmtSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
}

function writeTrimmedSrt(cues, outPath) {
  const lines = cues.map((c, idx) => `${idx + 1}\n${fmtSrtTime(c.start)} --> ${fmtSrtTime(c.end)}\n${c.text}\n`);
  fs.writeFileSync(outPath, lines.join('\n'), 'utf-8');
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// --- Ephemeral Headless Chrome CDP Renderer (fast batch PNG rendering) ---

class HeadlessRenderer {
  constructor(workDir) {
    this.workDir = workDir;
    this.port = 19200 + Math.floor(Math.random() * 6000);
    this.proc = null;
    this.ws = null;
    this.cmdId = 0;
    this.pending = new Map();
  }

  async start() {
    const chromeBin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const userDataDir = path.join(this.workDir, `chrome-profile-${this.port}`);
    fs.mkdirSync(userDataDir, { recursive: true });

    this.proc = spawn(
      chromeBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        `--remote-debugging-port=${this.port}`,
        `--user-data-dir=${userDataDir}`,
        'about:blank',
      ],
      { stdio: 'ignore' }
    );

    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/json`);
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // waiting for Chrome
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!wsUrl) throw new Error('Failed to start headless Chrome CDP renderer');

    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
      ws.addEventListener('message', (evt) => {
        const msg = JSON.parse(typeof evt.data === 'string' ? evt.data : evt.data.toString());
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      });
    });

    await this.send('Page.enable');
    await this.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.cmdId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  async renderHtml(html, outPng, { width, height }) {
    await this.setViewport(width, height);
    await this.send('Page.setDocumentContent', {
      frameId: (await this.send('Page.getFrameTree')).frameTree.frame.id,
      html,
    });
    const shot = await this.send('Page.captureScreenshot', {
      format: 'png',
      omitBackground: true,
    });
    fs.writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
  }

  async renderSubtitleBatch(pairs, outDir, { width = 1080, height = 260, accent = '#38BDF8' } = {}) {
    fs.mkdirSync(outDir, { recursive: true });
    await this.setViewport(width, height);
    const frameId = (await this.send('Page.getFrameTree')).frameTree.frame.id;

    const shellHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body {
        width: ${width}px; height: ${height}px; overflow: hidden; background: transparent;
        font-family: "PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif;
        display: flex; align-items: center; justify-content: center;
      }
      .wrap {
        width: 900px; margin-right: 76px;
        display: flex; justify-content: center;
      }
      .pill {
        max-width: 890px;
        padding: 18px 28px;
        border-radius: 22px;
        background: rgba(8, 13, 25, 0.84);
        border: 1.5px solid rgba(255, 255, 255, 0.18);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.52), 0 0 24px ${accent}1f;
        text-align: center;
      }
      .zh {
        font-size: 42px; font-weight: 800; line-height: 1.3; color: #FFFFFF;
        letter-spacing: 0.5px; text-shadow: 0 2px 10px rgba(0,0,0,0.45);
      }
      .en {
        margin-top: 8px;
        font-size: 24px; font-weight: 500; line-height: 1.3; color: #CBD5E1;
      }
    </style></head><body><div class="wrap"><div class="pill" id="pill"><div class="zh" id="zh"></div><div class="en" id="en"></div></div></div></body></html>`;

    await this.send('Page.setDocumentContent', { frameId, html: shellHtml });

    // Blank transparent PNG for gaps
    await this.send('Runtime.evaluate', { expression: `document.getElementById('pill').style.visibility = 'hidden'` });
    const blankShot = await this.send('Page.captureScreenshot', { format: 'png', omitBackground: true });
    const blankPng = path.join(outDir, 'blank.png');
    fs.writeFileSync(blankPng, Buffer.from(blankShot.data, 'base64'));

    await this.send('Runtime.evaluate', { expression: `document.getElementById('pill').style.visibility = 'visible'` });

    const rendered = [];
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      await this.send('Runtime.evaluate', {
        expression: `(() => {
          document.getElementById('zh').textContent = ${JSON.stringify(p.zh)};
          const enEl = document.getElementById('en');
          enEl.textContent = ${JSON.stringify(p.en || '')};
          enEl.style.display = ${JSON.stringify(p.en ? 'block' : 'none')};
        })()`,
      });
      const shot = await this.send('Page.captureScreenshot', { format: 'png', omitBackground: true });
      const pngPath = path.join(outDir, `sub_${String(i).padStart(4, '0')}.png`);
      fs.writeFileSync(pngPath, Buffer.from(shot.data, 'base64'));
      rendered.push({ ...p, pngPath });
    }
    return { blankPng, rendered };
  }

  close() {
    try { this.ws?.close(); } catch {}
    try { this.proc?.kill('SIGKILL'); } catch {}
  }
}

function buildFrameOverlayHtml(args, stageRect) {
  const { x, y, w, h } = stageRect;
  const r = 24;
  const takeawaysHtml =
    args.takeaways.length > 0
      ? `
      <div class="card">
        <div class="card-head">
          <span class="dot"></span>
          <span>4 条防封避坑铁律 · 建议点赞收藏</span>
        </div>
        <div class="grid">
          ${args.takeaways
            .map(
              (item, idx) => `
            <div class="pill">
              <span class="num">0${idx + 1}</span>
              <span class="txt">${escapeHtml(item)}</span>
            </div>`
            )
            .join('')}
        </div>
      </div>`
      : '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1080px; height: 1440px; overflow: hidden; background: transparent;
    font-family: "PingFang SC", "Hiragino Sans GB", -apple-system, BlinkMacSystemFont, sans-serif;
    color: #F8FAFC; position: relative;
  }
  svg.bg-mask { position: absolute; inset: 0; width: 1080px; height: 1440px; }
  .header {
    position: absolute; left: 44px; right: 44px; top: 82px;
    display: flex; flex-direction: column; align-items: center; text-align: center;
  }
  .badge {
    display: inline-flex; align-items: center; gap: 10px;
    padding: 8px 22px; border-radius: 999px;
    background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.18);
    font-size: 24px; font-weight: 600; letter-spacing: 0.5px; color: #E2E8F0;
    margin-bottom: 18px;
  }
  .badge-dot {
    width: 10px; height: 10px; border-radius: 50%;
    background: ${args.accent}; box-shadow: 0 0 12px ${args.accent};
  }
  .t1 {
    font-size: 54px; font-weight: 900; line-height: 1.18; letter-spacing: 1px;
    color: #FFFFFF; text-shadow: 0 6px 22px rgba(0,0,0,0.45);
  }
  .t2 {
    margin-top: 8px;
    font-size: 60px; font-weight: 900; line-height: 1.16; letter-spacing: 1px;
    background: linear-gradient(90deg, ${args.accent}, #FDE047, ${args.accent2});
    -webkit-background-clip: text; -webkit-text-fill-color: transparent;
  }
  .card {
    position: absolute; left: 40px; right: 112px; top: ${y + h + 30}px;
    padding: 18px 22px; border-radius: 22px;
    background: rgba(15, 23, 42, 0.84);
    border: 1px solid rgba(255,255,255,0.16);
    box-shadow: 0 16px 36px rgba(0,0,0,0.45);
  }
  .card-head {
    display: flex; align-items: center; gap: 10px;
    font-size: 24px; font-weight: 700; color: #FDE047; margin-bottom: 14px;
  }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #FDE047; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; }
  .pill {
    display: flex; align-items: center; gap: 10px;
    padding: 10px 12px; border-radius: 12px;
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.09);
    font-size: 22px; font-weight: 600; color: #F1F5F9;
  }
  .num {
    font-size: 19px; font-weight: 900; color: #0F172A;
    background: ${args.accent}; padding: 2px 8px; border-radius: 7px; flex-shrink: 0;
  }
  .footer {
    position: absolute; left: 44px; right: 44px; bottom: 48px;
    display: flex; justify-content: space-between; align-items: center;
    font-size: 22px; font-weight: 600; color: rgba(226,232,240,0.36);
  }
</style>
</head>
<body>
  <svg class="bg-mask" viewBox="0 0 1080 1440" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#070B14" />
        <stop offset="50%" stop-color="#0D1528" />
        <stop offset="100%" stop-color="#070A12" />
      </linearGradient>
      <radialGradient id="glow1" cx="0.18" cy="0.12" r="0.45">
        <stop offset="0%" stop-color="${args.accent}" stop-opacity="0.22" />
        <stop offset="100%" stop-color="${args.accent}" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="glow2" cx="0.86" cy="0.24" r="0.45">
        <stop offset="0%" stop-color="${args.accent2}" stop-opacity="0.20" />
        <stop offset="100%" stop-color="${args.accent2}" stop-opacity="0" />
      </radialGradient>
      <pattern id="gridPat" width="44" height="44" patternUnits="userSpaceOnUse">
        <path d="M 44 0 L 0 0 0 44" fill="none" stroke="rgba(255,255,255,0.038)" stroke-width="1"/>
      </pattern>
      <mask id="cutoutMask">
        <rect x="0" y="0" width="1080" height="1440" fill="white" />
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="black" />
      </mask>
    </defs>
    <g mask="url(#cutoutMask)">
      <rect x="0" y="0" width="1080" height="1440" fill="url(#bgGrad)" />
      <rect x="0" y="0" width="1080" height="1440" fill="url(#glow1)" />
      <rect x="0" y="0" width="1080" height="1440" fill="url(#glow2)" />
      <rect x="0" y="0" width="1080" height="1440" fill="url(#gridPat)" />
    </g>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}"
          fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="3" />
  </svg>
  <div class="header">
    <div class="badge"><span class="badge-dot"></span>${escapeHtml(args.badge)}</div>
    <div class="t1">${escapeHtml(args.titleLine1)}</div>
    <div class="t2">${escapeHtml(args.titleLine2)}</div>
  </div>
  ${takeawaysHtml}
  <div class="footer">
    <span>@leo_xiaolei</span>
    <span>完整长视频见主页 / 评论区</span>
  </div>
</body>
</html>`;
}

function buildProgressBarHtml(accent, accent2) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:1080px;height:8px;overflow:hidden;background:linear-gradient(90deg,${accent},#FDE047,${accent2});}
  </style></head><body></body></html>`;
}

/** Build FFmpeg concat file with <= 2.0s chunked intervals so fps=30 never stalls RAM. */
function writeSubtitleConcat(rendered, blankPng, totalDur, concatPath) {
  const lines = [];
  const pushChunked = (file, dur) => {
    let rem = dur;
    while (rem > 0.005) {
      const step = Math.min(2.0, rem);
      lines.push(`file '${file.replace(/'/g, "'\\''")}'`);
      lines.push(`duration ${step.toFixed(4)}`);
      rem -= step;
    }
  };

  let cur = 0;
  for (const item of rendered) {
    const st = Math.max(cur, item.start);
    const en = Math.max(st, item.end);
    if (st > cur + 0.01) pushChunked(blankPng, st - cur);
    if (en > st + 0.01) pushChunked(item.pngPath, en - st);
    cur = en;
  }
  if (totalDur > cur + 0.01) pushChunked(blankPng, totalDur - cur);
  lines.push(`file '${blankPng.replace(/'/g, "'\\''")}'`);
  fs.writeFileSync(concatPath, lines.join('\n') + '\n', 'utf-8');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input || !args.output || args.end <= args.start) {
    console.error('Usage: node render_3x4_short.mjs --input <mp4> --output <mp4> --start <sec> --end <sec> --title1 <str> --title2 <str>');
    process.exit(1);
  }

  fs.mkdirSync(args.workDir, { recursive: true });
  fs.mkdirSync(path.dirname(args.output), { recursive: true });

  const rawDur = args.end - args.start;
  const finalDur = rawDur / args.speed;
  if (finalDur > 360) {
    throw new Error(`Duration ${finalDur.toFixed(1)}s exceeds 6-minute (360s) hard cap!`);
  }
  console.log(`[short] Rendering ${path.basename(args.output)} (${rawDur.toFixed(1)}s @ ${args.speed}x -> ${finalDur.toFixed(1)}s)`);

  const keepRatio = (100 - args.cropBottomPct) / 100;
  const stageW = 1008;
  let stageH = Math.round((stageW * 9 * keepRatio) / 16);
  stageH = stageH - (stageH % 2);
  const stageX = Math.round((1080 - stageW) / 2);
  const stageY = args.burnMobileSubs ? 336 : 312;

  // Trim & remap SRTs
  const remap = (cues) =>
    cues
      .filter((c) => c.end > args.start + 0.05 && c.start < args.end - 0.05)
      .map((c) => ({
        start: Math.max(0, (c.start - args.start) / args.speed),
        end: Math.min(finalDur, (c.end - args.start) / args.speed),
        text: c.text,
      }))
      .filter((c) => c.end - c.start >= 0.15);

  const zhTrim = remap(parseSrt(args.zhSrt));
  const enTrim = remap(parseSrt(args.enSrt));
  const outBase = args.output.replace(/\.mp4$/i, '');
  if (zhTrim.length) writeTrimmedSrt(zhTrim, `${outBase}.zh.srt`);
  if (enTrim.length) writeTrimmedSrt(enTrim, `${outBase}.en.srt`);

  // Pair ZH + EN cues by closest midpoint
  const pairs = zhTrim.map((z) => {
    const mid = (z.start + z.end) / 2;
    const hit = enTrim.find((e) => e.start <= mid && e.end >= mid) ||
      enTrim.reduce((best, e) => (!best || Math.abs((e.start + e.end) / 2 - mid) < Math.abs((best.start + best.end) / 2 - mid) ? e : best), null);
    const en = hit && Math.abs((hit.start + hit.end) / 2 - mid) < 2.2 ? hit.text : '';
    return { start: z.start, end: z.end, zh: z.text, en };
  });

  const overlayPng = path.join(args.workDir, 'frame_overlay.png');
  const barPng = path.join(args.workDir, 'progress_bar.png');
  let subConcat = '';

  const renderer = new HeadlessRenderer(args.workDir);
  try {
    await renderer.start();
    await renderer.renderHtml(buildFrameOverlayHtml(args, { x: stageX, y: stageY, w: stageW, h: stageH }), overlayPng, {
      width: 1080,
      height: 1440,
    });
    await renderer.renderHtml(buildProgressBarHtml(args.accent, args.accent2), barPng, {
      width: 1080,
      height: 8,
    });

    if (args.burnMobileSubs && pairs.length > 0) {
      console.log(`[subs] Rendering ${pairs.length} frosted-glass bilingual mobile subtitle PNGs...`);
      const { blankPng, rendered } = await renderer.renderSubtitleBatch(
        pairs,
        path.join(args.workDir, 'subs_png'),
        { width: 1080, height: 260, accent: args.accent }
      );
      subConcat = path.join(args.workDir, 'subs_concat.txt');
      writeSubtitleConcat(rendered, blankPng, finalDur + 0.5, subConcat);
    }
  } finally {
    renderer.close();
  }

  // FFmpeg hardware composite
  const rawMp4 = path.join(args.workDir, 'rendered_no_cover.mp4');
  const cropExpr = `crop=iw:trunc(ih*${keepRatio.toFixed(4)}/2)*2:0:0`;
  const ptsFactor = (1 / args.speed).toFixed(6);
  const atempoChain = args.speed === 1.0 ? '' : `atempo=${args.speed.toFixed(4)},`;
  const fadeOutStart = Math.max(0, finalDur - 0.35).toFixed(2);
  const subY = stageY + stageH + 34;

  const ffInputs = [
    '-y',
    '-ss', args.start.toFixed(3),
    '-t', rawDur.toFixed(3),
    '-i', args.input,
    '-i', overlayPng,
    '-i', barPng,
  ];
  const filterParts = [
    `color=c=black:s=1080x1440:r=30:d=${(finalDur + 0.5).toFixed(2)}[canvas]`,
    `[0:v]setpts=(PTS-STARTPTS)*${ptsFactor},${cropExpr},scale=${stageW}:${stageH}:flags=lanczos[fg]`,
    `[canvas][fg]overlay=${stageX}:${stageY}:shortest=1[withvid]`,
    `[withvid][1:v]overlay=0:0[framed]`,
    `[framed][2:v]overlay=x='-1080+1080*t/${finalDur.toFixed(3)}':y=0[withbar]`,
  ];

  let lastV = 'withbar';
  if (subConcat) {
    ffInputs.push('-f', 'concat', '-safe', '0', '-i', subConcat);
    filterParts.push(`[3:v]fps=30,format=yuva420p[subs]`);
    filterParts.push(`[${lastV}][subs]overlay=0:${subY}:shortest=1[withsubs]`);
    lastV = 'withsubs';
  }
  filterParts.push(`[${lastV}]fade=t=out:st=${fadeOutStart}:d=0.35,format=yuv420p[vout]`);
  filterParts.push(`[0:a]asetpts=PTS-STARTPTS,${atempoChain}loudnorm=I=-14:TP=-1.0:LRA=9,afade=t=in:st=0:d=0.15,afade=t=out:st=${fadeOutStart}:d=0.30[aout]`);

  console.log('[ffmpeg] Hardware encoding 1080x1440 3:4 H.264 VideoToolbox...');
  execFileSync(
    'ffmpeg',
    [
      ...ffInputs,
      '-filter_complex', filterParts.join(';'),
      '-map', '[vout]',
      '-map', '[aout]',
      '-r', '30',
      '-c:v', 'h264_videotoolbox', '-b:v', '10M', '-allow_sw', '1',
      '-pix_fmt', 'yuv420p', '-profile:v', 'high',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
      '-movflags', '+faststart',
      rawMp4,
    ],
    { stdio: 'pipe', timeout: 300000 }
  );

  // Embed 3:4 cover if provided
  if (args.cover && fs.existsSync(args.cover)) {
    console.log(`[ffmpeg] Embedding 3:4 cover: ${path.basename(args.cover)}`);
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i', rawMp4,
        '-i', args.cover,
        '-map', '0:v', '-map', '0:a', '-map', '1:v',
        '-c', 'copy', '-c:v:1', 'mjpeg', '-disposition:v:1', 'attached_pic',
        '-movflags', '+faststart',
        args.output,
      ],
      { stdio: 'pipe', timeout: 60000 }
    );
  } else {
    fs.copyFileSync(rawMp4, args.output);
  }

  // Generate 6-frame QA contact sheet (3x2 grid)
  if (args.qaSheet) {
    fs.mkdirSync(path.dirname(args.qaSheet), { recursive: true });
    const step = Math.max(1, finalDur / 7);
    const vf = `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${step.toFixed(2)})',scale=360:480,tile=3x2:padding=8:margin=8:color=0x111827`;
    execFileSync(
      'ffmpeg',
      ['-y', '-i', args.output, '-vf', vf, '-frames:v', '1', args.qaSheet],
      { stdio: 'pipe', timeout: 60000 }
    );
    console.log(`[qa] Saved 6-frame QA contact sheet: ${args.qaSheet}`);
  }

  console.log(`[done] Output ready: ${args.output} (${(fs.statSync(args.output).size / 1024 / 1024).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error('[error]', err?.stderr?.toString?.() || err?.message || err);
  process.exit(1);
});
