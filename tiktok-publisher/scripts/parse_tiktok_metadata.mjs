#!/usr/bin/env node
/**
 * parse_tiktok_metadata.mjs — Auto-discover 3:4 MP4, 3:4 cover, caption & hashtags
 * from a leo-short-video-editor output/ directory (or fallback leo-video-editor output/).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function probeVideoMeta(videoPath) {
  try {
    const out = execFileSync(
      'ffprobe',
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:format=duration',
        '-of', 'json',
        videoPath,
      ],
      { encoding: 'utf-8', timeout: 8000 }
    );
    const data = JSON.parse(out);
    const s = data.streams?.[0] || {};
    const duration = parseFloat(data.format?.duration || '0');
    return { width: s.width || 0, height: s.height || 0, duration };
  } catch {
    return { width: 0, height: 0, duration: 0 };
  }
}

export function parseShortPublishMarkdown(mdPath) {
  const raw = fs.readFileSync(mdPath, 'utf-8');
  let caption = '';
  let hashtags = [];

  // 1. Primary TikTok caption block under "## 一、"
  const sec1 = raw.match(/##\s*一[、.．][\s\S]*?(?=\n##\s*二[、.．]|$)/);
  if (sec1) {
    const block = sec1[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
    if (block) {
      caption = block[1].trim();
    }
  }

  // 2. Optional TikTok hashtags block under "## 二、"
  const sec2 = raw.match(/##\s*二[、.．][\s\S]*?(?=\n##\s*三[、.．]|$)/);
  if (sec2) {
    const block = sec2[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
    if (block) {
      hashtags = block[1]
        .replace(/\n/g, ',')
        .split(/[,，\s]+/)
        .map((t) => t.replace(/^#+/, '').trim())
        .filter(Boolean);
    }
  }

  // Fallback: if this is a long-video 视频发布信息.md without TikTok section
  if (!caption) {
    const descSec = raw.match(/##\s*二[、.．][\s\S]*?(?=\n##\s*三[、.．]|$)/);
    if (descSec) {
      const block = descSec[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
      if (block) caption = block[1].trim().slice(0, 600);
    }
  }

  return { caption, hashtags };
}

export function discoverTikTokOutputDir(outputDir) {
  const absDir = path.resolve(outputDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    throw new Error(`Output directory does not exist: ${absDir}`);
  }

  const entries = fs.readdirSync(absDir).map((name) => ({
    name,
    full: path.join(absDir, name),
    stat: fs.statSync(path.join(absDir, name)),
  }));

  const mp4s = entries
    .filter((e) => e.stat.isFile() && /\.mp4$/i.test(e.name) && !e.name.startsWith('.'))
    .sort((a, b) => b.stat.size - a.stat.size);

  // Prefer *_3x4.mp4 if present, else largest .mp4
  const videoEntry = mp4s.find((e) => /3x4|vertical|short|竖/i.test(e.name)) || mp4s[0] || null;

  const images = entries.filter(
    (e) => e.stat.isFile() && /\.(jpe?g|png|webp)$/i.test(e.name) && !e.name.startsWith('.')
  );
  const coverEntry =
    images.find((e) => /3x4/i.test(e.name)) ||
    images.find((e) => /封面|cover/i.test(e.name) && !/16x9/i.test(e.name)) ||
    images[0] ||
    null;

  const mdEntry =
    entries.find((e) => e.name === '短视频发布信息.md') ||
    entries.find((e) => /tiktok|短视频.*发布.*\.md$/i.test(e.name)) ||
    entries.find((e) => e.name === '视频发布信息.md') ||
    null;

  const meta = mdEntry ? parseShortPublishMarkdown(mdEntry.full) : { caption: '', hashtags: [] };

  return {
    outputDir: absDir,
    video: videoEntry?.full || '',
    cover: coverEntry?.full || '',
    metadataFile: mdEntry?.full || '',
    ...meta,
  };
}
