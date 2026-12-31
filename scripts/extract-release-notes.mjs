import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const rawTag = (process.argv[2] || process.env.GITHUB_REF_NAME || '').trim();
const version = rawTag.replace(/^v/i, '');
const changelogPath = resolve('CHANGELOG.md');
const outPath = resolve('release/RELEASE_NOTES.md');

mkdirSync(dirname(outPath), { recursive: true });

if (!version) {
  throw new Error('Missing release version tag argument (e.g. v0.2.0)');
}

if (!existsSync(changelogPath)) {
  writeFileSync(outPath, `## Waystone v${version}\n\n暂无更新说明。\n`, 'utf8');
  console.log(`[release-notes] CHANGELOG.md not found, wrote fallback -> ${outPath}`);
  process.exit(0);
}

const content = readFileSync(changelogPath, 'utf8').replace(/\r\n/g, '\n');
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const headingRe = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s+.*)?$`, 'm');
const match = headingRe.exec(content);

if (!match || match.index === undefined) {
  writeFileSync(outPath, `## Waystone v${version}\n\n详见提交记录。\n`, 'utf8');
  console.log(`[release-notes] Section for ${version} not found, wrote fallback -> ${outPath}`);
  process.exit(0);
}

const startIdx = match.index + match[0].length;
const rest = content.slice(startIdx);
const nextHeadingIdx = rest.search(/^##\s+/m);
const body = (nextHeadingIdx >= 0 ? rest.slice(0, nextHeadingIdx) : rest).trim();

if (!body) {
  writeFileSync(outPath, `## Waystone v${version}\n\n详见提交记录。\n`, 'utf8');
} else {
  writeFileSync(outPath, `${body}\n`, 'utf8');
}

console.log(`[release-notes] Extracted notes for v${version} (${body.length} chars) -> ${outPath}`);
