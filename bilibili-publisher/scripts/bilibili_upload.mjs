#!/usr/bin/env node
/**
 * bilibili_upload.mjs — Anti-detection Bilibili Creator Center uploader via Chrome CDP.
 *
 * Pure browser-native mouse & keyboard input (Input.dispatchMouseEvent, Input.dispatchKeyEvent,
 * Input.insertText -> isTrusted: true). Zero synthetic DOM .click() or dispatchEvent().
 *
 * Defaults to SAFE DRAFT mode (--mode draft -> clicks「存草稿」).
 *
 * Usage:
 *   node bilibili_upload.mjs --output-dir ~/video/x-1/output --category "科技" --sub-category "计算机技术" --mode draft
 *   node bilibili_upload.mjs --output-dir ~/video/x-1/output --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import { HumanCDPClient, humanPause, sleep } from './cdp_human.mjs';
import { discoverBiliOutputDir, normalizeChapterLines } from './parse_bili_metadata.mjs';

function parseArgs(argv) {
  const args = {
    outputDir: '',
    video: '',
    cover: '',
    cover4x3: '',
    title: '',
    description: '',
    descriptionFile: '',
    tags: [],
    type: 'original', // original (自制) | repost (转载)
    repostSource: '',
    category: '科技',
    subCategory: '计算机技术',
    mode: 'draft', // draft | publish | form-only
    confirmPublish: false,
    schedule: '', // "YYYY-MM-DD HH:MM"
    resumeTarget: '',
    cdpPort: null,
    screenshotDir: '/tmp/bili-publisher',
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
      case '--cover-4x3':
        args.cover4x3 = next();
        break;
      case '--title':
        args.title = next();
        break;
      case '--description':
        args.description = next();
        break;
      case '--description-file':
        args.descriptionFile = next();
        break;
      case '--tags':
        args.tags = next()
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter((s) => s && s.length <= 20)
          .slice(0, 10);
        break;
      case '--type':
        args.type = next().toLowerCase();
        break;
      case '--repost-source':
        args.repostSource = next();
        args.type = 'repost';
        break;
      case '--category':
        args.category = next();
        break;
      case '--sub-category':
        args.subCategory = next();
        break;
      case '--mode':
        args.mode = next().toLowerCase();
        break;
      case '--confirm-publish':
        args.confirmPublish = true;
        break;
      case '--schedule':
        args.schedule = next();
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
bilibili_upload.mjs — Anti-detection Bilibili Creator Center Uploader (Native Mouse & Keyboard)

Options:
  --output-dir, -o <dir>     Auto-discover MP4, 16:9/4:3 covers, 视频发布信息.md
  --video <file>             Explicit video MP4 path
  --cover <file>             Explicit 16:9 cover image path
  --title <text>             Video title (Bilibili max 80 chars)
  --description-file <file>  Description text file (Bilibili max 2000 chars)
  --tags <csv>               Comma-separated tags (Bilibili max 10 tags, each <= 20 chars)
  --type original|repost     Copyright type (default: original / 自制)
  --repost-source <url>      Source URL when --type repost
  --category <name>          Main category (default: 科技)
  --sub-category <name>      Sub category (default: 计算机技术)
  --mode draft|form-only|publish   Default: draft (clicks「存草稿」)
  --confirm-publish          Required safety flag when using --mode publish
  --schedule "YYYY-MM-DD HH:MM"    Optional scheduled publish time
  --resume-target <id>       Attach to an already-open Bilibili upload tab
  --screenshot-dir <dir>     Where to save step verification screenshots
  --close-tab                Close working tab after saving
  --dry-run                  Parse & print payload without touching Chrome
`);
}

function buildJob(args) {
  let d = { video: '', cover16x9: '', cover4x3: '', title: '', description: '', tags: [], metadataFile: '' };
  if (args.outputDir) {
    d = discoverBiliOutputDir(args.outputDir);
  }

  let description = args.description || d.description;
  if (args.descriptionFile) {
    description = fs.readFileSync(path.resolve(args.descriptionFile), 'utf-8');
  }
  description = normalizeChapterLines(description);
  if (description.length > 1990) {
    console.warn(`[warn] Description truncated to 1990 chars for Bilibili limit.`);
    description = description.slice(0, 1987) + '...';
  }

  let title = (args.title || d.title || '').trim();
  if (title.length > 80) {
    console.warn(`[warn] Title exceeds Bilibili 80-char cap (${title.length}); truncating.`);
    title = title.slice(0, 80);
  }

  const tags = (args.tags.length > 0 ? args.tags : d.tags)
    .filter((t) => t && t.length <= 20)
    .slice(0, 10);

  const job = {
    video: args.video ? path.resolve(args.video) : d.video,
    cover: args.cover ? path.resolve(args.cover) : d.cover16x9,
    cover4x3: args.cover4x3 ? path.resolve(args.cover4x3) : d.cover4x3,
    title,
    description,
    tags,
    type: args.type,
    repostSource: args.repostSource.trim(),
    category: args.category.trim(),
    subCategory: args.subCategory.trim(),
    mode: args.mode,
    confirmPublish: args.confirmPublish,
    schedule: args.schedule.trim(),
  };

  if (job.mode === 'publish' && !job.confirmPublish) {
    throw new Error(
      'Safety gate: --mode publish requires explicit --confirm-publish flag. Default safe mode is --mode draft.'
    );
  }
  if (!args.resumeTarget && (!job.video || !fs.existsSync(job.video))) {
    throw new Error(`Video file not found: ${job.video || '(none)'}`);
  }
  if (job.cover && !fs.existsSync(job.cover)) {
    throw new Error(`Cover image not found: ${job.cover}`);
  }

  return job;
}

async function waitForSelector(cdp, sid, selector, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await cdp.evalReadOnly(sid, `Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (ok) return true;
    await sleep(400);
  }
  return false;
}

async function findVisibleRectByText(cdp, sid, textPattern, { exact = false, rootSelector = 'body' } = {}) {
  return cdp.evalReadOnly(
    sid,
    `(() => {
      const root = document.querySelector(${JSON.stringify(rootSelector)}) || document.body;
      const needle = ${JSON.stringify(textPattern.toLowerCase())};
      const exact = ${Boolean(exact)};
      const els = Array.from(root.querySelectorAll('span, div, button, a, label, p, li'));
      let best = null;
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        if (r.bottom < 0 || r.top > window.innerHeight) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 60) continue;
        const norm = txt.toLowerCase();
        if (!(exact ? norm === needle : norm.includes(needle))) continue;
        const area = r.width * r.height;
        if (!best || area < best.area) {
          best = { area, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } };
        }
      }
      return best ? best.rect : null;
    })()`
  );
}

async function uploadCoverImage(cdp, sid, coverPath, screenshotDir) {
  console.log(`[step] Uploading Bilibili cover: ${path.basename(coverPath)}...`);
  const triggerSel = '.cover-upload-mask, .bcc-upload-wrapper, .cover-content-upload, .cover-main-img';
  if (await waitForSelector(cdp, sid, triggerSel, 6000)) {
    await cdp.clickSelector(sid, triggerSel);
    await humanPause(900, 1500);
  } else {
    const rect = await findVisibleRectByText(cdp, sid, '更改封面') || await findVisibleRectByText(cdp, sid, '上传封面');
    if (rect) {
      await cdp.clickRect(sid, rect);
      await humanPause(900, 1500);
    }
  }

  // Click "上传封面" tab inside modal if shown
  const uploadTab = await findVisibleRectByText(cdp, sid, '上传封面', { exact: true });
  if (uploadTab) {
    await cdp.clickRect(sid, uploadTab);
    await humanPause(600, 1000);
  }

  // Assign cover image via native DOM.setFileInputFiles
  const imgInputSel = 'input[type=file][accept*="image"], input[type=file][accept*=".png"], input[type=file][accept*=".jpg"]';
  if (await waitForSelector(cdp, sid, imgInputSel, 6000)) {
    await cdp.setFiles(sid, imgInputSel, [coverPath]);
    await humanPause(1800, 2600);
    await cdp.screenshot(sid, path.join(screenshotDir, '02_cover_modal.png'));

    // Click "完成" button inside cover cropper modal
    const doneBtn =
      (await findVisibleRectByText(cdp, sid, '完成', { exact: true })) ||
      (await findVisibleRectByText(cdp, sid, '确认', { exact: true }));
    if (doneBtn) {
      await cdp.clickRect(sid, doneBtn);
      await humanPause(1200, 1800);
      console.log('[ok] Cover uploaded and confirmed.');
      return true;
    }
  }

  console.warn('[warn] Cover upload input or confirm button not found; please verify in screenshot.');
  return false;
}

async function selectCategory(cdp, sid, category, subCategory) {
  const triggerSel = '.select-controller, .type-select .select-container';
  if (!(await waitForSelector(cdp, sid, triggerSel, 5000))) {
    console.warn('[warn] Category dropdown not found.');
    return false;
  }

  console.log(`[step] Selecting category: ${category} -> ${subCategory}...`);
  await cdp.clickSelector(sid, triggerSel);
  await humanPause(700, 1100);

  const mainRect = await findVisibleRectByText(cdp, sid, category, { exact: true });
  if (mainRect) {
    await cdp.clickRect(sid, mainRect);
    await humanPause(600, 1000);
  }

  if (subCategory) {
    const subRect = await findVisibleRectByText(cdp, sid, subCategory, { exact: true });
    if (subRect) {
      await cdp.clickRect(sid, subRect);
      await humanPause(500, 900);
      console.log(`[ok] Category set to ${category} / ${subCategory}.`);
      return true;
    }
  }
  return false;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  const job = buildJob(args);

  console.log('=== Bilibili Creator Publisher Job ===');
  console.log(`Video      : ${job.video || '(resuming active tab)'}`);
  console.log(`Cover 16:9 : ${job.cover || '(none)'}`);
  console.log(`Cover 4:3  : ${job.cover4x3 || '(none)'}`);
  console.log(`Title (${job.title.length}/80): ${job.title}`);
  console.log(`Desc (${job.description.length}/2000): ${job.description.split('\n').length} lines`);
  console.log(`Tags (${job.tags.length}/10): ${job.tags.join(', ')}`);
  console.log(`Type       : ${job.type === 'repost' ? `转载 (${job.repostSource})` : '自制'}`);
  console.log(`Category   : ${job.category} -> ${job.subCategory}`);
  console.log(`Mode       : ${job.mode}${job.schedule ? ` (schedule ${job.schedule})` : ''}`);
  console.log('======================================');

  if (args.dryRun) {
    console.log('\n[dry-run] Description preview:\n');
    console.log(job.description);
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
      console.log(`[cdp] Attached & focused existing Bilibili tab: ${targetId}`);
    } else {
      console.log('[cdp] Opening Bilibili Creator Center upload page...');
      const tab = await cdp.createTab('https://member.bilibili.com/platform/upload/video/frame', {
        background: false,
      });
      targetId = tab.targetId;
      sid = tab.sessionId;
      createdTab = true;
      await cdp.activateTab(targetId, sid);
      await humanPause(1800, 2600);

      // Select video file via native DOM.setFileInputFiles
      const videoInputSel = 'input[type=file][name="buploader"][accept*=".mp4"], input[type=file][accept*=".mp4"]';
      const hasInput = await waitForSelector(cdp, sid, videoInputSel, 15000);
      if (!hasInput) {
        throw new Error('Bilibili video upload input not found. Please make sure you are logged into member.bilibili.com.');
      }
      console.log(`[upload] Selecting video file: ${job.video}`);
      await cdp.setFiles(sid, videoInputSel, [job.video]);
      await humanPause(2500, 3800);
    }

    // Wait for Bilibili video metadata form
    const titleSel = '.video-title input.input-val, input[placeholder*="标题"], input[maxlength="80"]';
    if (!(await waitForSelector(cdp, sid, titleSel, 25000))) {
      throw new Error('Bilibili metadata form (title input) did not appear after selecting video.');
    }
    await cdp.screenshot(sid, path.join(args.screenshotDir, '01_form_ready.png'));

    // 1. Cover
    if (job.cover) {
      await uploadCoverImage(cdp, sid, job.cover, args.screenshotDir);
    }

    // 2. Title
    if (job.title) {
      console.log(`[step] Typing title (${job.title.length} chars)...`);
      await cdp.clickSelector(sid, titleSel);
      await humanPause(250, 450);
      await cdp.selectAllAndClear(sid);
      await cdp.typeText(sid, job.title, { fastPasteLong: false });
      await humanPause(450, 850);
    }

    // 3. Copyright Type (自制 / 转载)
    const typeLabel = job.type === 'repost' ? '转载' : '自制';
    const typeRect = await findVisibleRectByText(cdp, sid, typeLabel, { exact: true });
    if (typeRect) {
      console.log(`[step] Selecting type -> ${typeLabel}`);
      await cdp.clickRect(sid, typeRect);
      await humanPause(350, 650);
    }

    // 4. Category
    if (job.category) {
      await selectCategory(cdp, sid, job.category, job.subCategory);
    }

    // 5. Tags (up to 10)
    const tagSel = '.tag-input-wrp input.input-val, input[placeholder*="Enter创建标签"], input[placeholder*="标签"]';
    if (job.tags.length > 0 && (await waitForSelector(cdp, sid, tagSel, 6000))) {
      console.log(`[step] Typing ${job.tags.length} tags...`);
      await cdp.clickSelector(sid, tagSel);
      await humanPause(250, 450);
      for (const tag of job.tags) {
        await cdp.typeText(sid, tag, { fastPasteLong: false });
        await humanPause(100, 220);
        await cdp.pressKey(sid, 'Enter');
        await humanPause(160, 340);
      }
    }

    // 6. Description (Quill editor or textarea)
    const descSel = '.desc-text .ql-editor, .archive-info-editor .ql-editor, textarea[placeholder*="简介"]';
    if (job.description && (await waitForSelector(cdp, sid, descSel, 6000))) {
      console.log(`[step] Typing description (${job.description.length} chars)...`);
      await cdp.clickSelector(sid, descSel);
      await humanPause(250, 450);
      await cdp.selectAllAndClear(sid);
      await cdp.typeText(sid, job.description, { fastPasteLong: true });
      await humanPause(700, 1200);
    }

    await cdp.screenshot(sid, path.join(args.screenshotDir, '03_form_filled.png'));

    // 7. Save Draft vs Publish
    if (job.mode === 'form-only') {
      console.log('[step] Mode=form-only -> leaving form open for manual review.');
    } else if (job.mode === 'draft') {
      const draftSel = '.submit-draft';
      if (await waitForSelector(cdp, sid, draftSel, 4000)) {
        console.log('[step] Clicking Save Draft (存草稿)...');
        await cdp.clickSelector(sid, draftSel);
      } else {
        const draftRect = await findVisibleRectByText(cdp, sid, '存草稿', { exact: true });
        if (!draftRect) throw new Error('Save Draft button (存草稿) not found.');
        console.log('[step] Clicking Save Draft (存草稿)...');
        await cdp.clickRect(sid, draftRect);
      }
      await humanPause(2200, 3200);
      await cdp.screenshot(sid, path.join(args.screenshotDir, '04_after_draft.png'));
    } else if (job.mode === 'publish') {
      const pubSel = '.submit-add';
      if (await waitForSelector(cdp, sid, pubSel, 4000)) {
        console.log('[step] Clicking Publish (立即投稿)...');
        await cdp.clickSelector(sid, pubSel);
      } else {
        const pubRect = await findVisibleRectByText(cdp, sid, '立即投稿', { exact: true });
        if (!pubRect) throw new Error('Publish button (立即投稿) not found.');
        console.log('[step] Clicking Publish (立即投稿)...');
        await cdp.clickRect(sid, pubRect);
      }
      await humanPause(2500, 3500);
      await cdp.screenshot(sid, path.join(args.screenshotDir, '04_after_publish.png'));
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          platform: 'bilibili',
          targetId,
          mode: job.mode,
          title: job.title,
          tagsCount: job.tags.length,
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
