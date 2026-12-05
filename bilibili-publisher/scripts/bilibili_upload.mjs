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
    declaration: '内容无需标注', // 2026 Bilibili required field: * 创作声明
    category: '人工智能',
    subCategory: '',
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

async function waitForCoverModalClosed(cdp, sid, timeoutMs = 18000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const stillOpen = await findVisibleRectByText(cdp, sid, '封面制作', { exact: true });
    if (!stillOpen) return true;
    await sleep(500);
  }
  return false;
}

async function clickCoverSubmitAndWait(cdp, sid) {
  const submitSel = '.cover-editor-button .button.submit';
  for (let round = 0; round < 3; round++) {
    // Wait if button currently says "制作中..."
    for (let w = 0; w < 20; w++) {
      const txt = await cdp.evalReadOnly(
        sid,
        `(document.querySelector(${JSON.stringify(submitSel)})?.textContent || '').trim()`
      );
      if (!txt) return true; // modal already closed!
      if (!txt.includes('制作中')) break;
      await sleep(600);
    }

    const stillOpen = await findVisibleRectByText(cdp, sid, '封面制作', { exact: true });
    if (!stillOpen) return true;

    const btnExists = await cdp.evalReadOnly(sid, `Boolean(document.querySelector(${JSON.stringify(submitSel)}))`);
    if (btnExists) {
      console.log(`[step] Clicking cover modal submit (${submitSel})...`);
      await cdp.clickSelector(sid, submitSel);
    } else {
      const doneBtn = await findVisibleRectByText(cdp, sid, '完成', { exact: true });
      if (doneBtn) await cdp.clickRect(sid, doneBtn);
    }
    await humanPause(1500, 2200);

    // Handle secondary "确认同步" popup if it appears
    const syncBtn = await findVisibleRectByText(cdp, sid, '确认同步', { exact: true });
    if (syncBtn) {
      console.log('[step] Clicking secondary cover sync confirmation (确认同步)...');
      await cdp.clickRect(sid, syncBtn);
      await humanPause(1400, 2000);
      continue; // loop around to click 完成 a 2nd time
    }

    if (await waitForCoverModalClosed(cdp, sid, 12000)) {
      return true;
    }
  }
  return waitForCoverModalClosed(cdp, sid, 8000);
}

async function uploadCoverImage(cdp, sid, coverPath, screenshotDir) {
  // Handle already-open secondary sync confirmation dialog ("确认同步")
  const syncAlreadyOpen = await findVisibleRectByText(cdp, sid, '确认同步', { exact: true });
  if (syncAlreadyOpen) {
    console.log('[step] Confirming open cover sync dialog (确认同步)...');
    await cdp.clickRect(sid, syncAlreadyOpen);
    await humanPause(1400, 2000);
  }

  // If cover editor modal ("封面制作") is already open, submit & close it cleanly
  const editorAlreadyOpen = await findVisibleRectByText(cdp, sid, '封面制作', { exact: true });
  if (editorAlreadyOpen) {
    await clickCoverSubmitAndWait(cdp, sid);
    await humanPause(800, 1200);
    console.log('[ok] Cover editor closed and saved.');
    return true;
  }

  console.log(`[step] Uploading Bilibili cover: ${path.basename(coverPath)}...`);
  const triggerSel = '.cover-empty-pill, .cover-slot, .cover-upload-mask, .bcc-upload-wrapper, .cover-content-upload';
  if (await waitForSelector(cdp, sid, triggerSel, 6000)) {
    await cdp.clickSelector(sid, triggerSel);
    await humanPause(1000, 1600);
  } else {
    const rect =
      (await findVisibleRectByText(cdp, sid, '添加封面')) ||
      (await findVisibleRectByText(cdp, sid, '更改封面')) ||
      (await findVisibleRectByText(cdp, sid, '上传封面'));
    if (rect) {
      await cdp.clickRect(sid, rect);
      await humanPause(1000, 1600);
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
    await humanPause(2000, 2800);
    await cdp.screenshot(sid, path.join(screenshotDir, '02_cover_modal.png'));

    await clickCoverSubmitAndWait(cdp, sid);
    await humanPause(900, 1400);
    console.log('[ok] Cover uploaded and confirmed.');
    return true;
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

  const curCat = await cdp.evalReadOnly(
    sid,
    `(document.querySelector(${JSON.stringify(triggerSel)})?.textContent || '').trim()`
  );
  if (curCat === category || (subCategory && curCat.includes(subCategory))) {
    console.log(`[ok] Category already set to: ${curCat}`);
    return true;
  }

  console.log(`[step] Selecting category: ${category}${subCategory ? ` -> ${subCategory}` : ''}...`);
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
    }
  }
  console.log(`[ok] Category selected.`);
  return true;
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
      await humanPause(2000, 3000);
    }

    // Check if metadata form is already open; otherwise assign video file on upload landing view
    const titleSel = '.video-title input.input-val, input[placeholder*="标题"], input[maxlength="80"]';
    const formAlreadyOpen = await cdp.evalReadOnly(
      sid,
      `Boolean(document.querySelector(${JSON.stringify(titleSel)}))`
    );

    if (!formAlreadyOpen) {
      const videoInputSel = 'input[type=file][name="buploader"][accept*=".mp4"], input[type=file][accept*=".mp4"]';
      const hasInput = await waitForSelector(cdp, sid, videoInputSel, 35000);
      if (!hasInput) {
        throw new Error('Bilibili video upload input not found. Please make sure you are logged into member.bilibili.com.');
      }
      console.log(`[upload] Selecting video file: ${job.video}`);
      await cdp.setFiles(sid, videoInputSel, [job.video]);
      await humanPause(3000, 4500);
    }

    // Wait for Bilibili video metadata form
    if (!(await waitForSelector(cdp, sid, titleSel, 30000))) {
      throw new Error('Bilibili metadata form (title input) did not appear after selecting video.');
    }
    await cdp.screenshot(sid, path.join(args.screenshotDir, '01_form_ready.png'));

    // 1. Cover (prefer 4:3 cover for Bilibili primary feed card; skip if already uploaded on resume)
    const chosenCover = args.cover ? job.cover : (job.cover4x3 || job.cover);
    const coverAlreadySet = await cdp.evalReadOnly(
      sid,
      `Boolean(document.querySelector('.cover-img') && !document.querySelector('.cover-empty'))`
    );
    const modalStillOpen = await findVisibleRectByText(cdp, sid, '封面制作', { exact: true });
    if (chosenCover && (modalStillOpen || !(args.resumeTarget && coverAlreadySet))) {
      await uploadCoverImage(cdp, sid, chosenCover, args.screenshotDir);
    } else if (coverAlreadySet) {
      console.log('[ok] Cover already set on resumed tab; skipping re-upload.');
    }

    // 2. Title (verify focus + verify replacement)
    if (job.title) {
      const curTitle = await cdp.evalReadOnly(
        sid,
        `(document.querySelector(${JSON.stringify(titleSel)})?.value || '').trim()`
      );
      if (curTitle === job.title) {
        console.log('[ok] Title already matches; skipping.');
      } else {
        console.log(`[step] Typing title (${job.title.length} chars)...`);
        for (let attempt = 0; attempt < 2; attempt++) {
          await cdp.clickSelector(sid, titleSel);
          await humanPause(250, 450);
          const focused = await cdp.evalReadOnly(
            sid,
            `document.activeElement === document.querySelector(${JSON.stringify(titleSel)})`
          );
          if (focused) break;
        }
        await cdp.selectAllAndClear(sid);
        await cdp.send('Input.insertText', { text: job.title }, sid);
        await humanPause(500, 900);
      }
    }

    // 2.5. 2026 Required field: 创作声明 (e.g. 内容无需标注)
    const declSel = 'input[placeholder*="创作声明"]';
    if (await waitForSelector(cdp, sid, declSel, 3000)) {
      const curDecl = await cdp.evalReadOnly(sid, `(document.querySelector(${JSON.stringify(declSel)})?.value || '').trim()`);
      if (curDecl && curDecl.includes(args.declaration)) {
        console.log(`[ok] 创作声明 already set to: ${curDecl}`);
      } else {
        console.log(`[step] Setting 创作声明 -> ${args.declaration}...`);
        await cdp.clickSelector(sid, declSel);
        await humanPause(600, 1000);
        const optRect = await findVisibleRectByText(cdp, sid, args.declaration, { exact: true });
        if (optRect) {
          await cdp.clickRect(sid, optRect);
          await humanPause(450, 800);
        }
      }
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

    // 5. Tags (up to 10; skip existing tags, insert each cleanly + pause + Enter)
    const tagSel = 'input[placeholder*="按回车键Enter创建标签"], .tag-input-wrp input.input-val, input[placeholder*="标签"]';
    if (job.tags.length > 0 && (await waitForSelector(cdp, sid, tagSel, 6000))) {
      const existingTags = await cdp.evalReadOnly(
        sid,
        `Array.from(document.querySelectorAll('.label-item-v2-content, .tag-pre-wrp span')).map(e => (e.textContent || '').trim().toLowerCase()).filter(Boolean)`
      );
      const remaining = job.tags.filter((t) => !existingTags.includes(t.toLowerCase()));
      const maxToAdd = Math.max(0, 10 - existingTags.length);
      const toAdd = remaining.slice(0, maxToAdd);
      if (toAdd.length > 0) {
        console.log(`[step] Typing ${toAdd.length} tags (existing: ${existingTags.length})...`);
        await cdp.clickSelector(sid, tagSel);
        await humanPause(250, 450);
        for (const tag of toAdd) {
          // Only clear if input is non-empty (Backspace on empty input deletes previous tag chip!)
          const curVal = await cdp.evalReadOnly(
            sid,
            `(document.querySelector(${JSON.stringify(tagSel)})?.value || '').trim()`
          );
          if (curVal) {
            await cdp.selectAllAndClear(sid);
          }
          await cdp.send('Input.insertText', { text: tag }, sid);
          await humanPause(400, 650);
          await cdp.pressKey(sid, 'Enter');
          await humanPause(450, 700);
          const leftover = await cdp.evalReadOnly(
            sid,
            `(document.querySelector(${JSON.stringify(tagSel)})?.value || '').trim()`
          );
          if (leftover) {
            await cdp.pressKey(sid, 'Enter');
            await humanPause(350, 550);
          }
        }
      } else {
        console.log(`[ok] Tags already populated (${existingTags.length}/10).`);
      }
    }

    // 6. Description (Quill editor or textarea)
    const descSel = '.ql-editor, .desc-text .ql-editor, textarea[placeholder*="简介"]';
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
