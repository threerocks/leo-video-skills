#!/usr/bin/env node
/**
 * parse_bili_metadata.mjs — Auto-discover video, 16:9 & 4:3 covers, and metadata
 * from a leo-video-editor output/ directory and adapt to Bilibili hard limits:
 *   - Title <= 80 chars
 *   - Tags  <= 10 items (each <= 20 chars)
 *   - Desc  <= 2000 chars
 */

import fs from 'node:fs';
import path from 'node:path';

export function normalizeChapterLines(text) {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (/^\s+\d{1,2}:\d{2}(?::\d{2})?\s+/.test(line) ? line.trimStart() : line))
    .join('\n')
    .trim();
}

export function parsePublishMarkdownForBili(mdPath) {
  const raw = fs.readFileSync(mdPath, 'utf-8');
  const candidates = [];

  const titleSec = raw.match(/##\s*一[、.．][\s\S]*?(?=\n##\s*二[、.．]|$)/);
  if (titleSec) {
    const matches = [...titleSec[0].matchAll(/\n\s*\*\*([^*\n]{8,120})\*\*/g)];
    for (const m of matches) {
      const t = m[1].trim();
      if (!/^首选推荐|^备选/.test(t)) candidates.push(t);
    }
  }

  // Pick first candidate <= 80 chars, otherwise truncate first candidate cleanly
  let title = candidates.find((t) => t.length <= 80) || (candidates[0] || '').slice(0, 80);

  let description = '';
  const descSec = raw.match(/##\s*二[、.．][\s\S]*?(?=\n##\s*三[、.．]|$)/);
  if (descSec) {
    const block = descSec[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
    if (block) {
      description = normalizeChapterLines(block[1]);
      if (description.length > 1990) {
        description = description.slice(0, 1987) + '...';
      }
    }
  }

  let tags = [];
  const tagsSec = raw.match(/##\s*三[、.．][\s\S]*?(?=\n##\s*四[、.．]|$)/);
  if (tagsSec) {
    const block = tagsSec[0].match(/```(?:text|txt)?\n([\s\S]*?)\n```/);
    if (block) {
      tags = block[1]
        .replace(/\n/g, ',')
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && t.length <= 20)
        .slice(0, 10); // Bilibili hard cap: 10 tags
    }
  }

  return { title, description, tags, titleCandidates: candidates };
}

export function discoverBiliOutputDir(outputDir) {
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

  const images = entries.filter(
    (e) => e.stat.isFile() && /\.(jpe?g|png|webp)$/i.test(e.name) && !e.name.startsWith('.')
  );

  const cover16x9 =
    images.find((e) => /16x9/i.test(e.name)) ||
    images.find((e) => /^封面\.(jpe?g|png)$/i.test(e.name)) ||
    images.find((e) => !/4x3|3x4/i.test(e.name)) ||
    null;

  const cover4x3 = images.find((e) => /4x3/i.test(e.name)) || null;

  const mdFile =
    entries.find((e) => e.name === '视频发布信息.md') ||
    entries.find((e) => /发布信息|publish.*\.md$/i.test(e.name)) ||
    null;

  const meta = mdFile
    ? parsePublishMarkdownForBili(mdFile.full)
    : { title: '', description: '', tags: [] };

  return {
    outputDir: absDir,
    video: mp4s[0]?.full || '',
    cover16x9: cover16x9?.full || '',
    cover4x3: cover4x3?.full || '',
    metadataFile: mdFile?.full || '',
    ...meta,
  };
}
