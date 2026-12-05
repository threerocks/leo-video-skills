#!/usr/bin/env node
/**
 * tiktok_upload.mjs — Anti-detection TikTok Studio uploader via Chrome CDP.
 *
 * Pure browser-native mouse & keyboard input (Input.dispatchMouseEvent, Input.dispatchKeyEvent,
 * Input.insertText -> isTrusted: true). Zero synthetic DOM .click() or dispatchEvent().
 *
 * Supports both English and Simplified Chinese TikTok Studio UI.
 * Defaults to SAFE DRAFT mode (--mode draft -> clicks "Save draft" / "保存草稿").
 *
 * Usage:
 *   node tiktok_upload.mjs --output-dir ~/video/short-1/output --mode draft
 *   node tiktok_upload.mjs --video clip_3x4.mp4 --cover 封面_3x4.jpg --caption "Hook..." --hashtags "AI,TechTips" --mode draft
 */

import fs from 'node:fs';
import path from 'node:path';
import { HumanCDPClient, humanPause, sleep } from './cdp_human.mjs';
import { discoverTikTokOutputDir, probeVideoMeta } from './parse_tiktok_metadata.mjs';

function parseArgs(argv) {
  const args = {
    outputDir: '',
    video: '',
    cover: '',
    caption: '',
    captionFile: '',
    hashtags: [],
    visibility: 'everyone', // everyone | friends | private
    mode: 'draft',          // draft | form-only | post
    confirmPost: false,
    allowOver6m: false,
    resumeTarget: '',
    cdpPort: null,
    screenshotDir: '/tmp/tiktok-publisher',
    closeTab: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i] ?? '';
    switch (k) {
      case '--output-dir':
      case '-o':
        args.outputDir = next();
        break;
      case '--video':
        args.video = next();
        break;
      case '--cover':
      case '--thumbnail':
        args.cover = next();
        break;
      case '--caption':
      case '--description':
        args.caption = next();
        break;
      case '--caption-file':
        args.captionFile = next();
        break;
      case '--hashtags':
      case '--tags':
        args.hashtags = next()
          .split(/[,，\s]+/)
          .map((s) => s.replace(/^#+/, '').trim())
          .filter(Boolean);
        break;
      case '--visibility':
        args.visibility = next().toLowerCase();
        break;
      case '--mode':
        args.mode = next().toLowerCase();
        break;
      case '--confirm-post':
        args.confirmPost = true;
        break;
      case '--allow-over-6m':
        args.allowOver6m = true;
        break;
      case '--resume-target':
        args.resumeTarget = next();
        break;
      case '--cdp-port':
        args.cdpPort = parseInt(next(), 10) || null;
        break;
      case '--screenshot-dir':
        args.screenshotDir = next();
        break;
      case '--close-tab':
        args.closeTab = true;
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        console.warn(`[warn] Unknown argument ignored: ${k}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`
tiktok_upload.mjs — Anti-detection TikTok Studio Uploader (Native Mouse & Keyboard)

Options:
  --output-dir, -o <dir>     Auto-discover 3:4 MP4, 封面_3x4.jpg, 短视频发布信息.md
  --video <file>             Explicit MP4 path
  --cover <file>             Explicit 3:4 cover image path
  --caption <text>           Caption text (max 2200 chars)
  --caption-file <file>      Read caption from file
  --hashtags <csv>           Additional #hashtags to type natively
  --visibility everyone|friends|private   Who can watch (default: everyone)
  --mode draft|form-only|post             Default: draft (clicks Save draft / 保存草稿)
  --confirm-post             Required safety flag when using --mode post
  --allow-over-6m            Override the 6-minute short-video duration guardrail
  --resume-target <id>       Attach to an already-open TikTok Studio tab
  --screenshot-dir <dir>     Where to save verification screenshots
  --close-tab                Close working tab after saving
  --dry-run                  Parse & print payload without touching Chrome
`);
}

function buildJob(args) {
  let d = { video: '', cover: '', caption: '', hashtags: [], metadataFile: '' };
  if (args.outputDir) {
    d = discoverTikTokOutputDir(args.outputDir);
  }

  let caption = args.caption || d.caption;
  if (args.captionFile) {
    caption = fs.readFileSync(path.resolve(args.captionFile), 'utf-8').trim();
  }

  // Deduplicate hashtags already inside caption
  const existingTags = new Set(
    [...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1].toLowerCase())
  );
  const extraTags = (args.hashtags.length > 0 ? args.hashtags : d.hashtags).filter(
    (t) => !existingTags.has(t.toLowerCase())
  );

  if (caption.length > 2100) {
    console.warn(`[warn] Caption truncated to 2100 chars for TikTok 2200-char limit.`);
    caption = caption.slice(0, 2097) + '...';
  }

  const video = args.video ? path.resolve(args.video) : d.video;
  const cover = args.cover ? path.resolve(args.cover) : d.cover;

  if (args.mode === 'post' && !args.confirmPost) {
    throw new Error(
      'Safety gate: --mode post requires explicit --confirm-post flag. Default safe mode is --mode draft.'
    );
  }
  if (!args.resumeTarget && (!video || !fs.existsSync(video))) {
    throw new Error(`Video file not found: ${video || '(none)'}`);
  }
  if (cover && !fs.existsSync(cover)) {
    throw new Error(`Cover file not found: ${cover}`);
  }

  const probe = video && fs.existsSync(video) ? probeVideoMeta(video) : { width: 0, height: 0, duration: 0 };
  if (probe.duration > 360 && !args.allowOver6m) {
    throw new Error(
      `Duration guardrail: video is ${Math.round(probe.duration)}s (> 6 min / 360s max for leo-short-video-editor). Trim/split first, or pass --allow-over-6m to override.`
    );
  }
  if (probe.duration > 180) {
    console.warn(
      `[warn] Video duration is ${Math.round(probe.duration)}s (> 3 min recommended sweet spot, within 6 min hard cap).`
    );
  }

  return {
    video,
    cover,
    caption,
    extraTags,
    visibility: args.visibility,
    mode: args.mode,
    confirmPost: args.confirmPost,
    probe,
  };
}

async function waitForSelector(cdp, sid, selector, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await cdp.evalReadOnly(sid, `Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (ok) return true;
    await sleep(450);
  }
  return false;
}

async function findVisibleRectByText(cdp, sid, patterns, { exact = false } = {}) {
  return cdp.evalReadOnly(
    sid,
    `(() => {
      const needles = ${JSON.stringify(patterns.map((p) => p.toLowerCase()))};
      const exact = ${Boolean(exact)};
      const els = Array.from(document.querySelectorAll('button, [role="button"], span, div, label, a'));
      let best = null;
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.width < 12 || r.height < 12) continue;
        if (r.bottom < 0 || r.top > window.innerHeight) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 60) continue;
        const norm = txt.toLowerCase();
        const hit = needles.some((n) => (exact ? norm === n : norm.includes(n)));
        if (!hit) continue;
        const area = r.width * r.height;
        if (!best || area < best.area) {
          best = { area, text: txt, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } };
        }
      }
      return best ? best.rect : null;
    })()`
  );
}

async function uploadTikTokCover(cdp, sid, coverPath, screenshotDir) {
  console.log(`[step] Uploading custom 3:4 cover: ${path.basename(coverPath)}...`);
  const editCoverRect = await findVisibleRectByText(cdp, sid, ['Edit cover', '编辑封面']);
  if (!editCoverRect) {
    console.warn('[warn] "Edit cover / 编辑封面" button not found; skipping cover.');
    return false;
  }

  await cdp.clickRect(sid, editCoverRect);
  await humanPause(1200, 1800);

  const uploadTabRect = await findVisibleRectByText(cdp, sid, ['Upload cover', '上传封面']);
  if (uploadTabRect) {
    await cdp.clickRect(sid, uploadTabRect);
    await humanPause(700, 1100);
  }

  const imgInputSel = 'input[type=file][accept*="image"]';
  if (await waitForSelector(cdp, sid, imgInputSel, 6000)) {
    await cdp.setFiles(sid, imgInputSel, [coverPath]);
    await humanPause(1800, 2600);
    await cdp.screenshot(sid, path.join(screenshotDir, '02_cover_modal.png'));

    const confirmRect = await findVisibleRectByText(cdp, sid, ['Confirm', '确认', 'Save', '保存'], { exact: true });
    if (confirmRect) {
      await cdp.clickRect(sid, confirmRect);
      await humanPause(1200, 1800);
      console.log('[ok] Custom 3:4 cover uploaded and confirmed.');
      return true;
    }
  }

  console.warn('[warn] Cover file input or Confirm button not found.');
  return false;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  const job = buildJob(args);

  console.log('=== TikTok Studio Publisher Job ===');
  console.log(`Video      : ${job.video || '(resuming active tab)'}`);
  if (job.probe.duration > 0) {
    console.log(`Specs      : ${job.probe.width}x${job.probe.height}, ${Math.round(job.probe.duration)}s`);
  }
  console.log(`Cover      : ${job.cover || '(default frame)'}`);
  console.log(`Caption    : ${job.caption.length} chars`);
  console.log(`Extra Tags : ${job.extraTags.map((t) => `#${t}`).join(' ') || '(none)'}`);
  console.log(`Visibility : ${job.visibility}`);
  console.log(`Mode       : ${job.mode}`);
  console.log('===================================');

  if (args.dryRun) {
    console.log('\n[dry-run] Caption preview:\n');
    console.log(job.caption);
    process.exit(0);
  }

  fs.mkdirSync(args.screenshotDir, { recursive: true });

  const cdp = new HumanCDPClient({ port: args.cdpPort });
  console.log('[cdp] Connecting to Chrome (if prompted "Allow remote debugging", click Allow)...');
  await cdp.connect();
  console.log('[cdp] Connected to real Chrome browser!');

  let targetId = args.resumeTarget;
  let sid = null;
  let createdTab = false;

  try {
    if (targetId) {
      sid = await cdp.attach(targetId);
      await cdp.activateTab(targetId, sid);
      console.log(`[cdp] Attached & focused TikTok Studio tab: ${targetId}`);
    } else {
      console.log('[cdp] Opening TikTok Studio upload page...');
      const tab = await cdp.createTab('https://www.tiktok.com/tiktokstudio/upload', { background: false });
      targetId = tab.targetId;
      sid = tab.sessionId;
      createdTab = true;
      await cdp.activateTab(targetId, sid);
      await humanPause(2000, 3000);

      const videoInputSel = 'input[type=file][accept*="video"]';
      const hasInput = await waitForSelector(cdp, sid, videoInputSel, 15000);
      if (!hasInput) {
        throw new Error('TikTok Studio video file input not found. Please make sure you are logged into tiktok.com/tiktokstudio.');
      }
      console.log(`[upload] Selecting video file: ${job.video}`);
      await cdp.setFiles(sid, videoInputSel, [job.video]);
      await humanPause(3000, 4500);
    }

    // Wait for caption editor (Draft.js / Lexical contenteditable; large files may take 30-60s)
    const editorSel = '.public-DraftEditor-content, div[contenteditable="true"][role="combobox"], div[contenteditable="true"]';
    if (!(await waitForSelector(cdp, sid, editorSel, 90000))) {
      throw new Error('TikTok Studio caption editor did not appear after selecting video.');
    }
    await cdp.screenshot(sid, path.join(args.screenshotDir, '01_upload_form.png'));

    // 1. Caption + Native Hashtags
    if (job.caption || job.extraTags.length > 0) {
      console.log(`[step] Typing TikTok caption (${job.caption.length} chars)...`);
      await cdp.clickSelector(sid, editorSel);
      await humanPause(300, 550);
      await cdp.selectAllAndClear(sid);
      if (job.caption) {
        await cdp.typeText(sid, job.caption, { fastPasteLong: true });
        await humanPause(500, 900);
      }

      if (job.extraTags.length > 0) {
        console.log(`[step] Typing ${job.extraTags.length} native #hashtags...`);
        await cdp.pressKey(sid, 'Enter');
        await humanPause(250, 450);
        for (const tag of job.extraTags) {
          await cdp.typeText(sid, `#${tag}`, { fastPasteLong: false });
          await humanPause(650, 1100); // wait for hashtag suggestion popup
          await cdp.pressKey(sid, 'Enter');
          await humanPause(250, 500);
        }
      }
    }

    // 2. Custom 3:4 Cover
    if (job.cover) {
      await uploadTikTokCover(cdp, sid, job.cover, args.screenshotDir);
    }

    // 3. Visibility (if not default everyone)
    if (job.visibility !== 'everyone') {
      const targetLabels =
        job.visibility === 'private'
          ? ['Only you', '仅自己']
          : ['Friends', '好友'];
      const visTrigger = await findVisibleRectByText(cdp, sid, ['Everyone', '所有人', 'Friends', '好友', 'Only you', '仅自己']);
      if (visTrigger) {
        await cdp.clickRect(sid, visTrigger);
        await humanPause(500, 900);
        const opt = await findVisibleRectByText(cdp, sid, targetLabels);
        if (opt) {
          await cdp.clickRect(sid, opt);
          await humanPause(400, 750);
        }
      }
    }

    // Helper to scroll down with real mouse wheel until a button label enters viewport
    const scrollToButtonText = async (labels, maxScrolls = 8) => {
      for (let i = 0; i < maxScrolls; i++) {
        const hit = await findVisibleRectByText(cdp, sid, labels, { exact: true });
        if (hit && hit.top > 20 && hit.bottom < 890) return hit;
        await cdp.wheelScroll(sid, 640, 500, 480);
        await humanPause(350, 600);
      }
      return findVisibleRectByText(cdp, sid, labels, { exact: true });
    };

    // 4. Save Draft vs Post
    if (job.mode === 'form-only') {
      await cdp.wheelScroll(sid, 640, 500, 550);
      await cdp.screenshot(sid, path.join(args.screenshotDir, '03_form_filled.png'));
      console.log('[step] Mode=form-only -> leaving TikTok Studio form open for manual review.');
    } else if (job.mode === 'draft') {
      const draftBtn = await scrollToButtonText(['Save draft', '保存草稿']);
      await cdp.screenshot(sid, path.join(args.screenshotDir, '03_form_filled.png'));
      if (!draftBtn) {
        throw new Error('TikTok Studio "Save draft / 保存草稿" button not found.');
      }
      console.log('[step] Clicking Save draft...');
      await cdp.clickRect(sid, draftBtn);
      await humanPause(2500, 3800);
      // Handle optional confirmation dialog ("Save" / "Confirm") if TikTok pops one up
      const confirmDraft = await findVisibleRectByText(cdp, sid, ['Save', 'Confirm', '确认'], { exact: true });
      if (confirmDraft) {
        await cdp.clickRect(sid, confirmDraft);
      }
      // Wait up to 12s for redirect to /content or draft confirmation toast
      for (let w = 0; w < 20; w++) {
        const curUrl = await cdp.evalReadOnly(sid, 'location.href');
        if (curUrl.includes('/content')) break;
        await sleep(600);
      }
      await humanPause(800, 1200);
      await cdp.screenshot(sid, path.join(args.screenshotDir, '04_after_draft.png'));
    } else if (job.mode === 'post') {
      const postBtn = await scrollToButtonText(['Post', '发布']);
      await cdp.screenshot(sid, path.join(args.screenshotDir, '03_form_filled.png'));
      if (!postBtn) {
        throw new Error('TikTok Studio "Post / 发布" button not found.');
      }
      console.log('[step] Clicking Post...');
      await cdp.clickRect(sid, postBtn);
      await humanPause(3000, 4500);
      await cdp.screenshot(sid, path.join(args.screenshotDir, '04_after_post.png'));
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          platform: 'tiktok',
          targetId,
          mode: job.mode,
          visibility: job.visibility,
          durationSec: Math.round(job.probe.duration),
          screenshots: fs.readdirSync(args.screenshotDir).map((f) => path.join(args.screenshotDir, f)),
        },
        null,
        2
      )
    );

    if (args.closeTab && createdTab) {
      await cdp.closeTab(targetId);
    }
  } finally {
    cdp.close();
  }
}

main().catch((err) => {
  console.error('[error]', err?.stack || err?.message || err);
  process.exit(1);
});
