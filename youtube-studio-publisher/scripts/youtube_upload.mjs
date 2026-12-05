#!/usr/bin/env node
/**
 * youtube_upload.mjs — Human-like, anti-detection YouTube Studio automation via Chrome CDP.
 *
 * All UI interactions use browser-native mouse & keyboard input (Input.dispatchMouseEvent,
 * Input.dispatchKeyEvent, Input.insertText -> isTrusted: true). Zero synthetic DOM .click()
 * or dispatchEvent() mutations.
 *
 * Usage:
 *   node youtube_upload.mjs --output-dir ~/video/x-1/output --playlist "X（原 Twitter）从 0 到 1 万粉保姆级教程" --visibility unlisted
 *   node youtube_upload.mjs --output-dir ~/video/x-1/output --visibility schedule --schedule "2026-12-06 20:00"
 *   node youtube_upload.mjs --output-dir ~/video/x-1/output --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  HumanCDPClient,
  humanPause,
  randInt,
  sleep,
} from './cdp_human.mjs';
import {
  discoverOutputDir,
  normalizeChapterLines,
  stripHttpsUrls,
} from './parse_metadata.mjs';

const DIALOG_SCROLL_CONTAINER = 'ytcp-uploads-dialog #scrollable-content';

function parseArgs(argv) {
  const args = {
    outputDir: '',
    video: '',
    thumbnail: '',
    title: '',
    description: '',
    descriptionFile: '',
    tags: [],
    playlist: '',
    language: '中文（简体）',
    category: '科学和技术',
    zhSrt: '',
    enSrt: '',
    skipSubtitles: false,
    subtitlesOnly: '',
    importEndscreen: '',
    visibility: 'unlisted', // draft | private | unlisted | schedule | public
    schedule: '',           // "YYYY-MM-DD HH:MM"
    confirmPublic: false,
    stripHttps: 'auto',     // auto | true | false
    resumeTarget: '',
    cdpPort: null,
    screenshotDir: '/tmp/yt-studio-publisher',
    keepTab: true,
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
      case '--thumbnail':
      case '--cover':
        args.thumbnail = next();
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
          .filter(Boolean);
        break;
      case '--playlist':
        args.playlist = next();
        break;
      case '--language':
        args.language = next();
        break;
      case '--category':
        args.category = next();
        break;
      case '--zh-srt':
        args.zhSrt = next();
        break;
      case '--en-srt':
        args.enSrt = next();
        break;
      case '--skip-subtitles':
        args.skipSubtitles = true;
        break;
      case '--subtitles-only':
        args.subtitlesOnly = next();
        break;
      case '--import-endscreen':
        args.importEndscreen = next();
        break;
      case '--visibility':
        args.visibility = next().toLowerCase();
        break;
      case '--schedule':
        args.schedule = next();
        args.visibility = 'schedule';
        break;
      case '--confirm-public':
        args.confirmPublic = true;
        break;
      case '--strip-https':
        args.stripHttps = 'true';
        break;
      case '--no-strip-https':
        args.stripHttps = 'false';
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
        args.keepTab = false;
        break;
      case '--keep-tab':
        args.keepTab = true;
        args.closeTab = false;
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
youtube_upload.mjs — Anti-detection YouTube Studio Uploader (Real Mouse & Keyboard via Chrome CDP)

Options:
  --output-dir, -o <dir>     Auto-discover MP4, 16:9 cover, 视频发布信息.md, .zh.srt, .en.srt
  --video <file>             Explicit video MP4 path
  --thumbnail <file>         Explicit 16:9 cover image path
  --title <text>             Override video title
  --description-file <file>  Read description from file
  --tags <csv>               Comma-separated tags
  --playlist <name>          Playlist name substring to check
  --language <name>          Video language (default: 中文（简体）)
  --category <name>          Category name (default: 科学和技术)
  --zh-srt <file>            Simplified Chinese SRT file
  --en-srt <file>            English SRT file
  --skip-subtitles           Skip uploading SRT files
  --import-endscreen <name>  Import end screen from an existing video (substring match)
  --visibility <mode>        draft | private | unlisted (default) | schedule | public
  --schedule "YYYY-MM-DD HH:MM"  Schedule publish date & time (sets visibility=schedule)
  --confirm-public           Required safety flag when using --visibility public
  --strip-https              Always strip https:// in description (default: auto-detect red error)
  --resume-target <id>       Attach to an already-open YouTube Studio upload dialog tab
  --screenshot-dir <dir>     Where to save step verification screenshots
  --close-tab                Close background tab after saving
  --dry-run                  Parse & print payload without touching Chrome
`);
}

function buildJob(args) {
  let discovered = {
    video: '',
    thumbnail: '',
    title: '',
    description: '',
    tags: [],
    zhSrt: '',
    enSrt: '',
    metadataFile: '',
  };

  if (args.outputDir) {
    discovered = discoverOutputDir(args.outputDir);
  }

  let description = args.description || discovered.description;
  if (args.descriptionFile) {
    description = fs.readFileSync(path.resolve(args.descriptionFile), 'utf-8');
  }
  description = normalizeChapterLines(description);
  if (args.stripHttps === 'true') {
    description = stripHttpsUrls(description);
  }

  const job = {
    video: args.video ? path.resolve(args.video) : discovered.video,
    thumbnail: args.thumbnail ? path.resolve(args.thumbnail) : discovered.thumbnail,
    title: (args.title || discovered.title || '').trim(),
    description,
    tags: args.tags.length > 0 ? args.tags : discovered.tags,
    playlist: args.playlist.trim(),
    language: args.language.trim(),
    category: args.category.trim(),
    zhSrt: args.skipSubtitles ? '' : (args.zhSrt ? path.resolve(args.zhSrt) : discovered.zhSrt),
    enSrt: args.skipSubtitles ? '' : (args.enSrt ? path.resolve(args.enSrt) : discovered.enSrt),
    importEndscreen: args.importEndscreen.trim(),
    visibility: args.visibility,
    schedule: args.schedule.trim(),
    confirmPublic: args.confirmPublic,
    stripHttps: args.stripHttps,
    metadataFile: discovered.metadataFile,
  };

  if (job.visibility === 'public' && !job.confirmPublic) {
    throw new Error(
      'Safety gate: --visibility public requires explicit --confirm-public flag. Use --visibility unlisted, draft, or schedule instead.'
    );
  }

  if (!args.resumeTarget && !args.subtitlesOnly && (!job.video || !fs.existsSync(job.video))) {
    throw new Error(`Video file not found: ${job.video || '(none)'}`);
  }
  if (job.thumbnail && !fs.existsSync(job.thumbnail)) {
    throw new Error(`Thumbnail file not found: ${job.thumbnail}`);
  }
  if (job.title.length > 100) {
    console.warn(`[warn] Title exceeds 100 chars (${job.title.length}); truncating to 100 chars.`);
    job.title = job.title.slice(0, 100);
  }

  return job;
}

async function waitForSelector(cdp, sid, selector, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const exists = await cdp.evalReadOnly(
      sid,
      `Boolean(document.querySelector(${JSON.stringify(selector)}))`
    );
    if (exists) return true;
    await sleep(400);
  }
  return false;
}

async function readVideoInfo(cdp, sid) {
  return cdp.evalReadOnly(
    sid,
    `(() => {
      const link = document.querySelector('a.ytcp-video-info, a[href*="youtu.be/"]')?.href || '';
      const idMatch = link.match(/youtu\\.be\\/([A-Za-z0-9_-]{6,})/) || location.href.match(/\\/video\\/([A-Za-z0-9_-]{6,})/);
      const progress = document.querySelector('.progress-label')?.textContent?.trim() || '';
      return { link, videoId: idMatch ? idMatch[1] : '', progress };
    })()`
  );
}

/** Read-only check if description box shows YouTube's red external-link verification error. */
async function hasDescriptionExternalLinkError(cdp, sid) {
  return cdp.evalReadOnly(
    sid,
    `(() => {
      const box = document.querySelector('#description-textarea');
      if (!box) return false;
      const txt = (box.textContent || '') + ' ' + (box.parentElement?.textContent || '');
      const hasInvalid = box.hasAttribute('invalid') || Boolean(box.querySelector('[invalid]'));
      return hasInvalid || /外部链接|一次性验证|external link|one-time verification/i.test(txt);
    })()`
  );
}

/** Find a visible element by exact/substring text (strictly read-only) and return its rect. */
async function findRectByText(cdp, sid, rootSelector, textPattern, { exact = false } = {}) {
  return cdp.evalReadOnly(
    sid,
    `(() => {
      const root = document.querySelector(${JSON.stringify(rootSelector)}) || document;
      const needle = ${JSON.stringify(textPattern.toLowerCase())};
      const exact = ${Boolean(exact)};
      const candidates = Array.from(root.querySelectorAll('span, div, tp-yt-paper-item, ytcp-ve, button, ytcp-button, a, label'));
      let best = null;
      for (const el of candidates) {
        const r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 6) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 180) continue;
        const norm = txt.toLowerCase();
        const match = exact ? norm === needle : norm.includes(needle);
        if (!match) continue;
        // Prefer deepest / tightest bounding box
        const area = r.width * r.height;
        if (!best || area < best.area) {
          best = {
            area,
            text: txt,
            rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
          };
        }
      }
      return best ? best.rect : null;
    })()`
  );
}

async function selectDropdownOption(cdp, sid, triggerSelector, optionText) {
  const current = await cdp.evalReadOnly(
    sid,
    `(document.querySelector(${JSON.stringify(triggerSelector)})?.textContent || '').trim()`
  );
  if (current.includes(optionText)) {
    console.log(`[ok] Dropdown already set to: ${optionText}`);
    return true;
  }

  console.log(`[step] Opening dropdown ${triggerSelector} to select "${optionText}"...`);
  await cdp.clickSelector(sid, triggerSelector, { containerSelector: DIALOG_SCROLL_CONTAINER });
  await humanPause(550, 950);

  // Locate option inside open tp-yt-paper-listbox
  for (let attempt = 0; attempt < 10; attempt++) {
    const info = await cdp.evalReadOnly(
      sid,
      `(() => {
        const lists = Array.from(document.querySelectorAll('tp-yt-paper-listbox')).filter(el => {
          const r = el.getBoundingClientRect();
          return r.width > 50 && r.height > 50;
        });
        const list = lists[lists.length - 1];
        if (!list) return null;
        const lr = list.getBoundingClientRect();
        const visTop = Math.max(lr.top, 20);
        const visBottom = Math.min(lr.bottom, window.innerHeight - 20);
        const needle = ${JSON.stringify(optionText.toLowerCase())};
        const items = Array.from(list.querySelectorAll('tp-yt-paper-item'));
        const hit = items.find(it => (it.textContent || '').trim().toLowerCase().includes(needle));
        if (!hit) return { found: false, listRect: { left: lr.left, top: visTop, right: lr.right, bottom: visBottom } };
        const r = hit.getBoundingClientRect();
        return {
          found: true,
          visible: r.top >= visTop + 8 && r.bottom <= visBottom - 8,
          rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
          listRect: { left: lr.left, top: visTop, right: lr.right, bottom: visBottom }
        };
      })()`
    );

    if (!info) break;
    if (info.found && info.visible) {
      await cdp.clickRect(sid, info.rect);
      await humanPause(400, 750);
      return true;
    }
    if (info.found && !info.visible) {
      const cx = Math.round((info.listRect.left + info.listRect.right) / 2);
      const cy = Math.round((info.listRect.top + info.listRect.bottom) / 2);
      const delta = info.rect.bottom > info.listRect.bottom ? 260 : -260;
      await cdp.wheelScroll(sid, cx, cy, delta);
      continue;
    }
    break;
  }

  // Close dropdown safely via Escape if not found
  await cdp.pressKey(sid, 'Escape');
  console.warn(`[warn] Dropdown option not found: ${optionText}`);
  return false;
}

async function focusAndReplaceText(cdp, sid, selector, text, { fastPasteLong = false } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await cdp.clickSelector(sid, selector, { containerSelector: DIALOG_SCROLL_CONTAINER });
    await humanPause(200, 400);
    const focused = await cdp.evalReadOnly(
      sid,
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        return Boolean(el && (document.activeElement === el || el.contains(document.activeElement)));
      })()`
    );
    if (focused) break;
  }
  await cdp.selectAllAndClear(sid);
  await cdp.typeText(sid, text, { fastPasteLong });
  await humanPause(400, 750);
}

async function fillStep1Details(cdp, sid, job, screenshotDir) {
  console.log('[step 1] Filling video details...');

  // 1. Title (idempotent)
  if (job.title) {
    const curTitle = await cdp.evalReadOnly(
      sid,
      `(document.querySelector('#title-textarea #textbox')?.textContent || '').trim()`
    );
    if (curTitle === job.title) {
      console.log('[ok] Title already matches; skipping retype.');
    } else {
      console.log(`[step 1] Typing title (${job.title.length} chars)...`);
      await focusAndReplaceText(cdp, sid, '#title-textarea #textbox', job.title, { fastPasteLong: false });
    }
  }

  // 2. Description (idempotent + auto external-link check)
  if (job.description) {
    const curDesc = await cdp.evalReadOnly(
      sid,
      `(document.querySelector('#description-textarea #textbox')?.innerText || '').replace(/\\r\\n/g, '\\n').trim()`
    );
    const hasErr = await hasDescriptionExternalLinkError(cdp, sid);
    const strippedDesc = stripHttpsUrls(job.description);
    if (!hasErr && (curDesc === job.description || curDesc === strippedDesc)) {
      console.log('[ok] Description already matches with no errors; skipping retype.');
    } else {
      console.log(`[step 1] Typing description (${job.description.length} chars)...`);
      await focusAndReplaceText(cdp, sid, '#description-textarea #textbox', job.description, { fastPasteLong: true });
      await humanPause(800, 1300);

      if (job.stripHttps === 'auto' && (await hasDescriptionExternalLinkError(cdp, sid))) {
        console.warn(
          '[warn] YouTube flagged external https:// links (Advanced Features verification pending). Auto-retrying with https:// stripped...'
        );
        await focusAndReplaceText(cdp, sid, '#description-textarea #textbox', strippedDesc, { fastPasteLong: true });
        await humanPause(700, 1200);
      }
    }
  }

  // 3. Thumbnail
  if (job.thumbnail) {
    console.log(`[step 1] Uploading thumbnail: ${path.basename(job.thumbnail)}`);
    await cdp.getRectAndScrollIntoView(sid, 'ytcp-video-thumbnail-editor', {
      containerSelector: DIALOG_SCROLL_CONTAINER,
    });
    await humanPause(350, 700);
    await cdp.setFiles(sid, 'ytcp-video-thumbnail-editor input#file-loader', [job.thumbnail]);
    await humanPause(1000, 1600);
  }

  // 4. Playlist
  if (job.playlist) {
    const currentPlaylistText = await cdp.evalReadOnly(
      sid,
      `(document.querySelector('ytcp-video-metadata-playlists ytcp-text-dropdown-trigger')?.textContent || '').trim()`
    );
    const playlistPrefix = job.playlist.slice(0, Math.min(8, job.playlist.length)).toLowerCase();
    if (currentPlaylistText.toLowerCase().includes(playlistPrefix)) {
      console.log(`[ok] Playlist already selected: ${currentPlaylistText}`);
    } else {
      console.log(`[step 1] Selecting playlist: ${job.playlist}`);
      await cdp.clickSelector(sid, 'ytcp-video-metadata-playlists ytcp-text-dropdown-trigger', {
        containerSelector: DIALOG_SCROLL_CONTAINER,
      });
      await humanPause(900, 1400);

      const itemInfo = await cdp.evalReadOnly(
        sid,
        `(() => {
          const needle = ${JSON.stringify(job.playlist.toLowerCase())};
          const labels = Array.from(document.querySelectorAll('span.label.label-text.ytcp-checkbox-group'));
          const hit = labels.find(el => (el.textContent || '').trim().toLowerCase().includes(needle));
          if (!hit) return null;
          const checkbox = hit.closest('ytcp-checkbox-lit, label, li')?.querySelector('ytcp-checkbox-lit');
          const checked = checkbox ? checkbox.hasAttribute('checked') || checkbox.getAttribute('aria-checked') === 'true' : false;
          const r = hit.getBoundingClientRect();
          return {
            text: hit.textContent.trim(),
            checked,
            rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
          };
        })()`
      );

      if (itemInfo) {
        if (!itemInfo.checked) {
          await cdp.clickRect(sid, itemInfo.rect);
          await humanPause(450, 800);
        } else {
          console.log(`[ok] Playlist already checked: ${itemInfo.text}`);
        }
      } else {
        console.warn(`[warn] Playlist not found in dialog: ${job.playlist}`);
      }

      await cdp.clickSelector(sid, 'ytcp-playlist-dialog ytcp-button.done-button');
      await humanPause(550, 950);
    }
  }

  // 5. Not Made For Kids
  const mfkChecked = await cdp.evalReadOnly(
    sid,
    `Boolean(document.querySelector('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]')?.hasAttribute('checked'))`
  );
  if (!mfkChecked) {
    console.log('[step 1] Setting Audience -> Not Made For Kids...');
    await cdp.clickSelector(sid, 'tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]', {
      containerSelector: DIALOG_SCROLL_CONTAINER,
    });
    await humanPause(450, 850);
  }

  // 6. Expand "Show More" if needed
  const tagsVisible = await cdp.evalReadOnly(
    sid,
    `(() => {
      const el = document.querySelector('ytcp-free-text-chip-bar input#text-input');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 10;
    })()`
  );
  if (!tagsVisible) {
    console.log('[step 1] Expanding Show More (展开)...');
    await cdp.clickSelector(sid, '#toggle-button', { containerSelector: DIALOG_SCROLL_CONTAINER });
    await humanPause(700, 1200);
  }

  // 7. Tags (typed one by one with Enter key)
  if (job.tags.length > 0) {
    const existingTags = await cdp.evalReadOnly(
      sid,
      `Array.from(document.querySelectorAll('ytcp-free-text-chip-bar ytcp-chip #chip-text')).map(e => (e.textContent || '').trim().toLowerCase())`
    );
    const toAdd = job.tags.filter((t) => !existingTags.includes(t.toLowerCase()));
    if (toAdd.length > 0) {
      console.log(`[step 1] Typing ${toAdd.length} tags...`);
      await cdp.clickSelector(sid, 'ytcp-free-text-chip-bar input#text-input', {
        containerSelector: DIALOG_SCROLL_CONTAINER,
      });
      await humanPause(250, 450);
      for (const tag of toAdd) {
        await cdp.typeText(sid, tag, { fastPasteLong: false });
        await humanPause(90, 200);
        await cdp.pressKey(sid, 'Enter');
        await humanPause(140, 320);
      }
      await humanPause(400, 700);
    } else {
      console.log('[ok] All tags already present.');
    }
  }

  // 8. Language & Category
  if (job.language) {
    await selectDropdownOption(cdp, sid, '#language-input ytcp-text-dropdown-trigger', job.language);
  }
  if (job.category) {
    await selectDropdownOption(cdp, sid, '#category ytcp-text-dropdown-trigger', job.category);
  }

  await cdp.screenshot(sid, path.join(screenshotDir, '01_details.png'));
}

async function selectEndscreenCardAndSave(cdp, sid, query) {
  const cardRect = await cdp.evalReadOnly(
    sid,
    `(() => {
      const cards = Array.from(document.querySelectorAll('ytcp-video-pick-dialog ytcp-entity-card'));
      if (!cards.length) return null;
      const q = ${JSON.stringify(query.toLowerCase())};
      const hit = (q === 'latest' || q === 'first')
        ? cards[0]
        : cards.find(c => (c.textContent || '').toLowerCase().includes(q));
      if (!hit) return null;
      const r = hit.getBoundingClientRect();
      return {
        text: (hit.textContent || '').trim().slice(0, 60),
        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
      };
    })()`
  );

  if (cardRect) {
    console.log(`[step 2] Clicking end screen source video: ${cardRect.text}`);
    await cdp.clickRect(sid, cardRect.rect);
    await humanPause(1400, 2200);
    await cdp.clickSelector(sid, 'ytve-endscreen-modal #save-button');
    await humanPause(1500, 2400);
    console.log('[ok] End screen imported and saved.');
    return true;
  }

  console.warn(`[warn] End screen source video not found: ${query}`);
  const closeRect = await cdp.evalReadOnly(
    sid,
    `(() => {
      const btn = document.querySelector('ytcp-video-pick-dialog ytcp-icon-button');
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    })()`
  );
  if (closeRect) {
    await cdp.clickRect(sid, closeRect);
    await humanPause(600, 1000);
  }
  const discardRect = await cdp.evalReadOnly(
    sid,
    `(() => {
      const btn = document.querySelector('ytve-endscreen-modal #discard-button, ytve-endscreen-modal ytcp-icon-button#close-button');
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    })()`
  );
  if (discardRect) {
    await cdp.clickRect(sid, discardRect);
    await humanPause(600, 1000);
  }
  return false;
}

async function handleStep2Elements(cdp, sid, job, screenshotDir, { alreadyOnStep2 = false } = {}) {
  if (!alreadyOnStep2) {
    console.log('[step 2] Advancing to Video Elements...');
    await cdp.clickSelector(sid, '#next-button');
    await humanPause(1100, 1700);
  }

  // Optional: Import End Screen if enabled & requested
  if (job.importEndscreen) {
    const pickerAlreadyOpen = await cdp.evalReadOnly(
      sid,
      `Boolean(document.querySelector('ytcp-video-pick-dialog ytcp-entity-card'))`
    );

    if (pickerAlreadyOpen) {
      console.log(`[step 2] Video picker already open; selecting "${job.importEndscreen}"...`);
      await selectEndscreenCardAndSave(cdp, sid, job.importEndscreen);
    } else {
      const endState = await cdp.evalReadOnly(
        sid,
        `(() => {
          const btn = document.querySelector('#endscreens-button');
          if (!btn) return { exists: false };
          return {
            exists: true,
            disabled: btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true'
          };
        })()`
      );

      if (endState.exists && !endState.disabled) {
        console.log(`[step 2] Importing end screen from "${job.importEndscreen}"...`);
        await cdp.clickSelector(sid, '#endscreens-button');
        await humanPause(1500, 2200);

        const importRect =
          (await findRectByText(cdp, sid, 'ytve-endscreen-modal', '从视频导入')) ||
          (await findRectByText(cdp, sid, 'ytve-endscreen-modal', 'Import from video'));
        if (importRect) {
          await cdp.clickRect(sid, importRect);
          await humanPause(1200, 1800);
          await selectEndscreenCardAndSave(cdp, sid, job.importEndscreen);
        }
      } else {
        console.log('[info] End screen button is disabled (SD processing still in progress); skipping.');
      }
    }
  }

  await cdp.screenshot(sid, path.join(screenshotDir, '02_elements.png'));
}

async function handleStep3Checks(cdp, sid, screenshotDir) {
  console.log('[step 3] Advancing to Checks...');
  await cdp.clickSelector(sid, '#next-button');
  await humanPause(1100, 1700);

  const checkSummary = await cdp.evalReadOnly(
    sid,
    `(document.querySelector('ytcp-uploads-checks')?.innerText || '').trim().slice(0, 300)`
  );
  console.log('[step 3] Checks status:', checkSummary.replace(/\n+/g, ' | '));
  await cdp.screenshot(sid, path.join(screenshotDir, '03_checks.png'));
}

async function handleStep4Visibility(cdp, sid, job, screenshotDir) {
  console.log(`[step 4] Advancing to Visibility (mode: ${job.visibility})...`);
  await cdp.clickSelector(sid, '#next-button');
  await humanPause(1200, 1800);

  if (job.visibility === 'draft') {
    console.log('[step 4] Visibility=draft -> leaving draft auto-saved without clicking Publish/Save.');
    await cdp.screenshot(sid, path.join(screenshotDir, '04_visibility_draft.png'));
    return;
  }

  if (job.visibility === 'private') {
    await cdp.clickSelector(sid, 'tp-yt-paper-radio-button[name="PRIVATE"]', {
      containerSelector: DIALOG_SCROLL_CONTAINER,
    });
  } else if (job.visibility === 'unlisted') {
    await cdp.clickSelector(sid, 'tp-yt-paper-radio-button[name="UNLISTED"]', {
      containerSelector: DIALOG_SCROLL_CONTAINER,
    });
  } else if (job.visibility === 'public') {
    await cdp.clickSelector(sid, 'tp-yt-paper-radio-button[name="PUBLIC"]', {
      containerSelector: DIALOG_SCROLL_CONTAINER,
    });
  } else if (job.visibility === 'schedule') {
    await cdp.clickSelector(sid, '#schedule-radio-button, tp-yt-paper-radio-button[name="SCHEDULE"]', {
      containerSelector: DIALOG_SCROLL_CONTAINER,
    });
    await humanPause(700, 1200);

    if (job.schedule) {
      const m = job.schedule.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}:\d{2})$/);
      if (!m) {
        throw new Error(`Invalid --schedule format "${job.schedule}". Expected "YYYY-MM-DD HH:MM".`);
      }
      const [, yyyy, mm, dd, hhmm] = m;
      const zhDate = `${yyyy}年${parseInt(mm, 10)}月${parseInt(dd, 10)}日`;

      console.log(`[step 4] Setting schedule date=${zhDate} time=${hhmm}...`);
      // Open datepicker and type date
      await cdp.clickSelector(sid, '#datepicker-trigger', { containerSelector: DIALOG_SCROLL_CONTAINER });
      await humanPause(500, 850);
      const dateInputExists = await waitForSelector(cdp, sid, 'ytcp-date-picker input', 4000);
      if (dateInputExists) {
        await cdp.clickSelector(sid, 'ytcp-date-picker input');
        await humanPause(200, 400);
        await cdp.selectAllAndClear(sid);
        await cdp.typeText(sid, zhDate, { fastPasteLong: false });
        await humanPause(250, 450);
        await cdp.pressKey(sid, 'Enter');
        await humanPause(500, 900);
      }

      // Set time input
      const timeSel = '#time-of-day-container input, ytcp-form-input-container#time-of-day-input input';
      if (await waitForSelector(cdp, sid, timeSel, 4000)) {
        await cdp.clickSelector(sid, timeSel, { containerSelector: DIALOG_SCROLL_CONTAINER });
        await humanPause(250, 450);
        await cdp.selectAllAndClear(sid);
        await cdp.typeText(sid, hhmm, { fastPasteLong: false });
        await humanPause(250, 450);
        await cdp.pressKey(sid, 'Enter');
        await humanPause(500, 900);
      }
    }
  } else {
    throw new Error(`Unsupported --visibility value: ${job.visibility}`);
  }

  await humanPause(600, 1000);
  const step4Info = await readVideoInfo(cdp, sid);
  await cdp.screenshot(sid, path.join(screenshotDir, '04_visibility_before_save.png'));

  console.log('[step 4] Clicking Save / Schedule button (#done-button)...');
  await cdp.clickSelector(sid, '#done-button');
  await humanPause(2200, 3200);
  await cdp.screenshot(sid, path.join(screenshotDir, '05_saved_confirmation.png'));
  return step4Info;
}

async function uploadPrimaryLanguageSrt(cdp, sid, srtPath) {
  console.log(`[subtitles] Uploading primary language SRT: ${path.basename(srtPath)}...`);
  const editorAlreadyOpen = await cdp.evalReadOnly(
    sid,
    `Boolean(document.querySelector('#publish-button') && document.querySelector('#publish-button').getBoundingClientRect().width > 0)`
  );

  if (!editorAlreadyOpen) {
    if (await waitForSelector(cdp, sid, 'input#captions-file-loader', 6000)) {
      await cdp.setFiles(sid, 'input#captions-file-loader', [srtPath]);
      await humanPause(1500, 2200);
    }
    const pubNow = await cdp.evalReadOnly(
      sid,
      `Boolean(document.querySelector('#publish-button') && document.querySelector('#publish-button').getBoundingClientRect().width > 0)`
    );
    if (!pubNow && (await waitForSelector(cdp, sid, '#m2-editor-button', 6000))) {
      await cdp.clickSelector(sid, '#m2-editor-button');
      await humanPause(1600, 2400);
    }
  }

  if (await waitForSelector(cdp, sid, '#publish-button', 8000)) {
    await cdp.clickSelector(sid, '#publish-button');
    await humanPause(1800, 2600);
    console.log('[ok] Primary language subtitles published.');
    return true;
  }
  console.warn('[warn] #publish-button did not appear for primary language subtitles.');
  return false;
}

async function selectLanguageFromAddMenu(cdp, sid, langTargets) {
  const alreadyOpen = await cdp.evalReadOnly(
    sid,
    `Array.from(document.querySelectorAll('tp-yt-paper-listbox')).some(el => el.getBoundingClientRect().height > 150)`
  );
  if (!alreadyOpen) {
    await cdp.clickSelector(sid, '#add-translations-button');
    await humanPause(700, 1100);
  }

  for (let attempt = 0; attempt < 30; attempt++) {
    const info = await cdp.evalReadOnly(
      sid,
      `(() => {
        const targets = ${JSON.stringify(langTargets.map((s) => s.toLowerCase()))};
        const lists = Array.from(document.querySelectorAll('tp-yt-paper-listbox')).filter(el => {
          const r = el.getBoundingClientRect();
          return r.width > 50 && r.height > 100;
        });
        const list = lists[lists.length - 1];
        if (!list) return null;
        const lr = list.getBoundingClientRect();
        const visTop = Math.max(lr.top, 20);
        const visBottom = Math.min(lr.bottom, window.innerHeight - 20);
        const items = Array.from(list.querySelectorAll('tp-yt-paper-item'));
        const hit = items.find(it => targets.includes((it.textContent || '').trim().toLowerCase()));
        if (!hit) return { found: false, listRect: { left: lr.left, top: visTop, right: lr.right, bottom: visBottom } };
        const r = hit.getBoundingClientRect();
        return {
          found: true,
          visible: r.top >= visTop + 12 && r.bottom <= visBottom - 12,
          rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
          listRect: { left: lr.left, top: visTop, right: lr.right, bottom: visBottom }
        };
      })()`
    );

    if (!info) break;
    if (info.found && info.visible) {
      await cdp.clickRect(sid, info.rect);
      await humanPause(1000, 1600);
      return true;
    }
    if (info.found && !info.visible) {
      const cx = Math.round((info.listRect.left + info.listRect.right) / 2);
      const cy = Math.round((info.listRect.top + info.listRect.bottom) / 2);
      const gap = info.rect.bottom > info.listRect.bottom
        ? info.rect.bottom - info.listRect.bottom + 140
        : info.rect.top - info.listRect.top - 140;
      const delta = Math.sign(gap) * Math.min(2200, Math.max(360, Math.abs(gap)));
      await cdp.wheelScroll(sid, cx, cy, delta);
      continue;
    }
    break;
  }
  await cdp.pressKey(sid, 'Escape');
  return false;
}

async function uploadTranslationLanguageSrt(cdp, sid, srtPath, langTargets) {
  console.log(`[subtitles] Uploading translation SRT (${langTargets[0]}): ${path.basename(srtPath)}...`);

  // Check if the unified Language Dialog (YouTube Studio 2026+) is already open
  let langDialogOpen = await cdp.evalReadOnly(
    sid,
    `Boolean(document.querySelector('#language-details-text-button-subtitles') && document.querySelector('#language-details-text-button-subtitles').getBoundingClientRect().width > 0)`
  );

  if (!langDialogOpen) {
    const hasRow = await cdp.evalReadOnly(
      sid,
      `(() => {
        const targets = ${JSON.stringify(langTargets.map((s) => s.toLowerCase()))};
        const rows = Array.from(document.querySelectorAll('ytgn-video-translation-row, [role="row"], tr, .table-row'));
        return rows.some(r => {
          const t = (r.textContent || '').toLowerCase();
          return r.getBoundingClientRect().height > 20 && targets.some(x => t.includes(x));
        });
      })()`
    );

    if (!hasRow) {
      const added = await selectLanguageFromAddMenu(cdp, sid, langTargets);
      if (!added) {
        console.warn(`[subtitles] Could not add language: ${langTargets.join(' / ')}`);
        return false;
      }
      await humanPause(900, 1400);
    }

    langDialogOpen = await cdp.evalReadOnly(
      sid,
      `Boolean(document.querySelector('#language-details-text-button-subtitles') && document.querySelector('#language-details-text-button-subtitles').getBoundingClientRect().width > 0)`
    );
  }

  if (langDialogOpen) {
    console.log('[subtitles] Clicking #language-details-text-button-subtitles...');
    await cdp.clickSelector(sid, '#language-details-text-button-subtitles');
    await humanPause(1500, 2200);
  } else {
    // Fallback for classic table-row UI
    const btnInfo = await cdp.evalReadOnly(
      sid,
      `(() => {
        const targets = ${JSON.stringify(langTargets.map((s) => s.toLowerCase()))};
        const rows = Array.from(document.querySelectorAll('ytgn-video-translation-row, [role="row"], tr, .table-row')).filter(r => r.getBoundingClientRect().height > 20);
        const row = rows.find(r => targets.some(x => (r.textContent || '').toLowerCase().includes(x)));
        if (!row) return null;
        const rr = row.getBoundingClientRect();
        return {
          rowRect: { left: rr.left, top: rr.top, right: rr.right, bottom: rr.bottom, width: rr.width, height: rr.height }
        };
      })()`
    );
    if (!btnInfo) {
      console.warn(`[subtitles] Translation dialog/row not found for ${langTargets[0]}`);
      return false;
    }
    await cdp.moveTo(sid, Math.round(btnInfo.rowRect.left + btnInfo.rowRect.width * 0.55), Math.round(btnInfo.rowRect.top + btnInfo.rowRect.height / 2));
    await humanPause(350, 650);
    const clickTarget = await cdp.evalReadOnly(
      sid,
      `(() => {
        const targets = ${JSON.stringify(langTargets.map((s) => s.toLowerCase()))};
        const rows = Array.from(document.querySelectorAll('ytgn-video-translation-row, [role="row"], tr, .table-row')).filter(r => r.getBoundingClientRect().height > 20);
        const row = rows.find(r => targets.some(x => (r.textContent || '').toLowerCase().includes(x)));
        if (!row) return null;
        const capCell = row.querySelector('[id*="captions"], [class*="captions"], .cell-body.tablecell-captions') || row;
        const btns = Array.from(capCell.querySelectorAll('ytcp-button, button, a')).filter(b => b.getBoundingClientRect().width > 10);
        const hit = btns.find(b => /添加|add|修改|edit|上传/i.test((b.textContent || '').trim())) || btns[0];
        if (!hit) return null;
        const r = hit.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      })()`
    );
    if (!clickTarget) {
      console.warn(`[subtitles] Subtitles Add button not found in row for ${langTargets[0]}`);
      return false;
    }
    await cdp.clickRect(sid, clickTarget);
    await humanPause(1500, 2200);
  }

  // Inside caption editor modal: attach SRT via input#captions-file-loader (or fallback input[type=file])
  let fileSel = 'input#captions-file-loader';
  if (!(await waitForSelector(cdp, sid, fileSel, 5000))) {
    const uploadOpt =
      (await findRectByText(cdp, sid, 'body', '上传文件')) ||
      (await findRectByText(cdp, sid, 'body', 'Upload file'));
    if (uploadOpt) {
      await cdp.clickRect(sid, uploadOpt);
      await humanPause(800, 1200);
    }
    fileSel = (await waitForSelector(cdp, sid, 'input#captions-file-loader', 3000))
      ? 'input#captions-file-loader'
      : 'input[type=file]:not(#file-loader)';
  }

  await cdp.setFiles(sid, fileSel, [srtPath]);
  await humanPause(2000, 2800);

  // Click Publish / Done inside caption editor
  if (await waitForSelector(cdp, sid, '#publish-button', 6000)) {
    await cdp.clickSelector(sid, '#publish-button');
    await humanPause(1800, 2600);
  } else {
    const doneRect =
      (await findRectByText(cdp, sid, 'body', '完成', { exact: true })) ||
      (await findRectByText(cdp, sid, 'body', 'Done', { exact: true })) ||
      (await findRectByText(cdp, sid, 'body', '发布', { exact: true })) ||
      (await findRectByText(cdp, sid, 'body', 'Publish', { exact: true }));
    if (doneRect) {
      await cdp.clickRect(sid, doneRect);
      await humanPause(1800, 2600);
    }
  }

  // If unified Language Dialog is still open with an enabled "更新" / "Update" button, click it!
  const updateRect = await cdp.evalReadOnly(
    sid,
    `(() => {
      const btns = Array.from(document.querySelectorAll('ytcp-button')).filter(b => {
        const r = b.getBoundingClientRect();
        const t = (b.textContent || '').trim();
        const disabled = b.hasAttribute('disabled') || b.getAttribute('aria-disabled') === 'true';
        return r.width > 20 && r.height > 20 && !disabled && /^(更新|update|发布|publish|保存|save)$/i.test(t);
      });
      if (!btns.length) return null;
      const r = btns[btns.length - 1].getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    })()`
  );
  if (updateRect) {
    console.log('[subtitles] Clicking Update/Save on Language Dialog...');
    await cdp.clickRect(sid, updateRect);
    await humanPause(1600, 2400);
  }

  console.log(`[ok] Translation subtitles published for ${langTargets[0]}.`);
  return true;
}

async function uploadSubtitlesAfterSave(cdp, sid, videoId, job, screenshotDir) {
  if (!videoId || (!job.zhSrt && !job.enSrt)) return;

  const targetUrl = `https://studio.youtube.com/video/${videoId}/translations`;
  const curUrl = await cdp.evalReadOnly(sid, 'location.href');
  if (!curUrl.includes(`/video/${videoId}/translations`)) {
    console.log(`[subtitles] Opening YouTube Studio Subtitles page for ${videoId}...`);
    await cdp.navigate(sid, targetUrl);
    await humanPause(2200, 3200);
  }

  if (job.zhSrt && fs.existsSync(job.zhSrt)) {
    await uploadPrimaryLanguageSrt(cdp, sid, job.zhSrt);
    await humanPause(1200, 1800);
  }

  if (job.enSrt && fs.existsSync(job.enSrt)) {
    await uploadTranslationLanguageSrt(cdp, sid, job.enSrt, ['英语', 'English']);
    await humanPause(1200, 1800);
  }

  await cdp.screenshot(sid, path.join(screenshotDir, '06_subtitles.png'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  const job = buildJob(args);

  console.log('=== YouTube Studio Publisher Job ===');
  console.log(`Video      : ${job.video || '(resuming active upload)'}`);
  console.log(`Thumbnail  : ${job.thumbnail || '(none)'}`);
  console.log(`Title      : ${job.title}`);
  console.log(`Description: ${job.description.length} chars (${job.description.split('\n').length} lines)`);
  console.log(`Tags (${job.tags.length})  : ${job.tags.join(', ')}`);
  console.log(`Playlist   : ${job.playlist || '(none)'}`);
  console.log(`Language   : ${job.language}`);
  console.log(`Category   : ${job.category}`);
  console.log(`Subtitles  : zh=${job.zhSrt ? path.basename(job.zhSrt) : '-'} | en=${job.enSrt ? path.basename(job.enSrt) : '-'}`);
  console.log(`Visibility : ${job.visibility}${job.schedule ? ` (${job.schedule})` : ''}`);
  console.log(`StripHTTPS : ${job.stripHttps}`);
  console.log('====================================');

  if (args.dryRun) {
    console.log('\n[dry-run] Description preview:\n');
    console.log(job.description);
    process.exit(0);
  }

  fs.mkdirSync(args.screenshotDir, { recursive: true });

  const cdp = new HumanCDPClient({ port: args.cdpPort });
  console.log('[cdp] Connecting to Chrome (if Chrome prompts "Allow remote debugging", please click Allow)...');
  await cdp.connect();
  console.log('[cdp] Connected to real Chrome browser!');

  let targetId = args.resumeTarget;
  let sid = null;
  let createdTab = false;

  try {
    if (args.subtitlesOnly) {
      if (targetId) {
        sid = await cdp.attach(targetId);
        await cdp.activateTab(targetId, sid);
      } else {
        const tab = await cdp.createTab(`https://studio.youtube.com/video/${args.subtitlesOnly}/translations`, { background: false });
        targetId = tab.targetId;
        sid = tab.sessionId;
        createdTab = true;
        await cdp.activateTab(targetId, sid);
      }
      await uploadSubtitlesAfterSave(cdp, sid, args.subtitlesOnly, job, args.screenshotDir);
      console.log(JSON.stringify({ ok: true, mode: 'subtitles-only', videoId: args.subtitlesOnly }, null, 2));
      return;
    }

    if (targetId) {
      sid = await cdp.attach(targetId);
      await cdp.activateTab(targetId, sid);
      console.log(`[cdp] Attached & focused tab: ${targetId}`);
    } else {
      console.log('[cdp] Opening YouTube Studio tab...');
      const tab = await cdp.createTab('https://studio.youtube.com/', { background: false });
      targetId = tab.targetId;
      sid = tab.sessionId;
      createdTab = true;
      await cdp.activateTab(targetId, sid);
      await humanPause(1500, 2200);

      // Click upload icon via real mouse movement & click
      const hasUploadIcon = await waitForSelector(cdp, sid, '#upload-icon', 15000);
      if (!hasUploadIcon) {
        throw new Error('Could not find #upload-icon in YouTube Studio. Are you logged into YouTube Studio in Chrome?');
      }
      await cdp.clickSelector(sid, '#upload-icon');
      await humanPause(900, 1400);

      // Assign video file via native DOM.setFileInputFiles
      const hasFileInput = await waitForSelector(cdp, sid, 'input[type=file][name="Filedata"]', 10000);
      if (!hasFileInput) {
        throw new Error('Upload file picker input[name="Filedata"] did not appear.');
      }
      console.log(`[upload] Selecting video file: ${job.video}`);
      await cdp.setFiles(sid, 'input[type=file][name="Filedata"]', [job.video]);
      await humanPause(2500, 3500);
    }

    // Detect whether we are resuming mid-wizard (e.g., already on Step 2 / End Screen modal)
    const resumeState = await cdp.evalReadOnly(
      sid,
      `(() => ({
        pickerOpen: Boolean(document.querySelector('ytcp-video-pick-dialog ytcp-entity-card')),
        onStep2: Boolean(document.querySelector('#endscreens-button') && document.querySelector('#endscreens-button').getBoundingClientRect().width > 0),
        onStep1: Boolean(document.querySelector('#title-textarea #textbox') && document.querySelector('#title-textarea #textbox').getBoundingClientRect().width > 0)
      }))()`
    );

    if (resumeState.pickerOpen || resumeState.onStep2) {
      console.log('[resume] Detected wizard already on Step 2 (Video Elements); continuing from Step 2...');
      const info = await readVideoInfo(cdp, sid);
      await handleStep2Elements(cdp, sid, job, args.screenshotDir, { alreadyOnStep2: true });
      await handleStep3Checks(cdp, sid, args.screenshotDir);
      const step4Info = await handleStep4Visibility(cdp, sid, job, args.screenshotDir);
      const mergedInfo = {
        videoId: step4Info?.videoId || info.videoId,
        link: step4Info?.link || info.link,
      };
      if (job.visibility !== 'draft' && mergedInfo.videoId && (job.zhSrt || job.enSrt)) {
        await uploadSubtitlesAfterSave(cdp, sid, mergedInfo.videoId, job, args.screenshotDir);
      }
      var finalInfo = mergedInfo;
    } else {
      // Wait for upload details form
      const ready = await waitForSelector(cdp, sid, '#title-textarea #textbox', 25000);
      if (!ready) {
        throw new Error('YouTube Studio upload details form (#title-textarea) did not appear.');
      }

      // Step 1: Details
      await fillStep1Details(cdp, sid, job, args.screenshotDir);

      // Capture video URL & ID
      const info = await readVideoInfo(cdp, sid);
      console.log(`[info] Video URL: ${info.link || '(pending)'} | Status: ${info.progress || '-'}`);

      // Step 2: Elements
      await handleStep2Elements(cdp, sid, job, args.screenshotDir);

      // Step 3: Checks
      await handleStep3Checks(cdp, sid, args.screenshotDir);

      // Step 4: Visibility
      const step4Info = await handleStep4Visibility(cdp, sid, job, args.screenshotDir);
      const mergedInfo = {
        videoId: step4Info?.videoId || info.videoId,
        link: step4Info?.link || info.link,
      };

      // Post-save subtitles upload (only after clicking Save/Schedule, not draft)
      if (job.visibility !== 'draft' && mergedInfo.videoId && (job.zhSrt || job.enSrt)) {
        await uploadSubtitlesAfterSave(cdp, sid, mergedInfo.videoId, job, args.screenshotDir);
      }
      var finalInfo = mergedInfo;
    }

    const summary = {
      ok: true,
      targetId,
      videoId: finalInfo.videoId,
      videoUrl: finalInfo.link,
      studioEditUrl: finalInfo.videoId ? `https://studio.youtube.com/video/${finalInfo.videoId}/edit` : '',
      visibility: job.visibility,
      schedule: job.schedule || null,
      screenshots: fs.readdirSync(args.screenshotDir).map((f) => path.join(args.screenshotDir, f)),
    };
    console.log('\n=== RESULT ===');
    console.log(JSON.stringify(summary, null, 2));

    if (args.closeTab && createdTab) {
      await cdp.closeTab(targetId);
      console.log(`[cdp] Closed background tab ${targetId}`);
    }
  } finally {
    cdp.close();
  }
}

main().catch((err) => {
  console.error('[error]', err?.stack || err?.message || err);
  process.exit(1);
});
