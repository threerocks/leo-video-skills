#!/usr/bin/env node
/**
 * parse_metadata.mjs — Auto-discover video, cover, subtitles, and publish metadata
 * from a leo-video-editor output/ directory (or explicit CLI arguments).
 */

import fs from 'node:fs';
import path from 'node:path';

/** Strip leading whitespace on timestamp lines like "  00:00 Intro" so YouTube chapters activate. */
export function normalizeChapterLines(text) {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (/^\s+\d{1,2}:\d{2}(?::\d{2})?\s+/.test(line) ? line.trimStart() : line))
    .join('\n')
    .trim();
}

/** Strip https:// or http:// protocol from URLs (workaround while YouTube Advanced Features is pending). */
export function stripHttpsUrls(text) {
  return text.replace(/https?:\/\/(?=[a-zA-Z0-9])/g, '');
}

/** Parse leo-video-editor's 视频发布信息.md into { title, description, tags, pinnedComment }. */
export function parsePublishMarkdown(mdPath) {
  const raw = fs.readFileSync(mdPath, 'utf-8');
  const result = {
    title: '',
    description: '',
    tags: [],
    pinnedComment: '',
  };

  // 1. Title: prefer first bold title under "## 一、" section
  const titleSec = raw.match(/##\s*一[、.．][\s\S]*?(?=\n##\s*二[、.．]|$)/);
  if (titleSec) {
    const sec = titleSec[0];
    // Look for line after "首选推荐" containing **...**
    const prefMatch = sec.match(/首选推荐[\s\S]*?\n\s*\*\*([^\n*]+)\*\*/);
    if (prefMatch) {
      result.title = prefMatch[1].trim();
    } else {
      // Fallback: first standalone **title** line
      const anyBold = sec.match(/\n\s*\*\*([^*\n]{8,100})\*\*/);
      if (anyBold) result.title = anyBold[1].trim();
    }
  }

  // 2. Description: fenced code block under "## 二、" section
  const descSec = raw.match(/##\s*二[、.．][\s\S]*?(?=\n##\s*三[、.．]|$)/);
  if (descSec) {
    const codeBlock = descSec[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
    if (codeBlock) {
      result.description = normalizeChapterLines(codeBlock[1]);
    }
  }

  // 3. Tags: fenced code block under "## 三、" section
  const tagsSec = raw.match(/##\s*三[、.．][\s\S]*?(?=\n##\s*四[、.．]|$)/);
  if (tagsSec) {
    const codeBlock = tagsSec[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
    if (codeBlock) {
      result.tags = codeBlock[1]
        .replace(/\n/g, ',')
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean);
    }
  }

  // 4. Pinned comment: fenced code block under "## 四、" section
  const pinSec = raw.match(/##\s*四[、.．][\s\S]*?(?=\n##\s*五[、.．]|$)/);
  if (pinSec) {
    const codeBlock = pinSec[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
    if (codeBlock) {
      result.pinnedComment = codeBlock[1].trim();
    }
  }

  return result;
}

/** Auto-discover assets inside an output directory produced by leo-video-editor. */
export function discoverOutputDir(outputDir) {
  const absDir = path.resolve(outputDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Output directory does not exist: ${absDir}`);
  }

  const entries = fs.readdirSync(absDir).map((name) => ({
    name,
    full: path.join(absDir, name),
    stat: fs.statSync(path.join(absDir, name)),
  }));

  // 1. Video: largest .mp4 file
  const mp4s = entries
    .filter((e) => e.stat.isFile() && /\.mp4$/i.test(e.name) && !e.name.startsWith('.'))
    .sort((a, b) => b.stat.size - a.stat.size);

  // 2. Cover 16:9: prioritize 封面_16x9.*, then 封面.*, then any non-4x3 image
  const images = entries.filter(
    (e) => e.stat.isFile() && /\.(jpe?g|png|webp)$/i.test(e.name) && !e.name.startsWith('.')
  );
  const cover =
    images.find((e) => /16x9/i.test(e.name)) ||
    images.find((e) => /^封面\.(jpe?g|png)$/i.test(e.name)) ||
    images.find((e) => !/4x3/i.test(e.name)) ||
    null;

  // 3. Subtitles: .zh.srt and .en.srt (ignore .zh-en.srt for YouTube single-language CC tracks)
  const srts = entries.filter((e) => e.stat.isFile() && /\.srt$/i.test(e.name));
  const zhSrt = srts.find((e) => /\.zh\.srt$/i.test(e.name)) || null;
  const enSrt = srts.find((e) => /\.en\.srt$/i.test(e.name)) || null;

  // 4. Metadata markdown
  const mdFile =
    entries.find((e) => e.name === '视频发布信息.md') ||
    entries.find((e) => /发布信息|publish.*\.md$/i.test(e.name)) ||
    null;

  const meta = mdFile ? parsePublishMarkdown(mdFile.full) : { title: '', description: '', tags: [], pinnedComment: '' };

  return {
    outputDir: absDir,
    video: mp4s[0]?.full || '',
    thumbnail: cover?.full || '',
    zhSrt: zhSrt?.full || '',
    enSrt: enSrt?.full || '',
    metadataFile: mdFile?.full || '',
    ...meta,
  };
}
