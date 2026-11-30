#!/usr/bin/env node
// Prints the CHANGELOG.md section for a version (Keep a Changelog format) to stdout.
//
//   node scripts/release-notes.mjs <version> [changelogPath]
//
// Accepts "1.2.3" or "v1.2.3". Exit codes: 0 = printed, 3 = no section for that version, 2 = usage / I/O error.

import { existsSync, readFileSync } from 'node:fs';

const [, , rawVersion, changelogPath = 'CHANGELOG.md'] = process.argv;
if (!rawVersion) {
  console.error('usage: node scripts/release-notes.mjs <version> [changelogPath]');
  process.exit(2);
}
if (!existsSync(changelogPath)) {
  console.error(`error: ${changelogPath} not found`);
  process.exit(2);
}
const version = rawVersion.replace(/^v/, '');
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lines = readFileSync(changelogPath, 'utf8').split(/\r?\n/);
const heading = new RegExp(`^##\\s+\\[?${escaped}\\]?(\\s|$)`);
const start = lines.findIndex((l) => heading.test(l));
if (start < 0) {
  console.error(`No CHANGELOG section for ${version}`);
  process.exit(3);
}
let end = lines.length;
for (let i = start + 1; i < lines.length; i++) {
  if (/^##\s/.test(lines[i]) || /^\[[^\]]+\]:\s/.test(lines[i])) {
    end = i;
    break;
  }
}
const body = lines.slice(start + 1, end).join('\n').trim();
if (!body) {
  console.error(`CHANGELOG section for ${version} is empty`);
  process.exit(3);
}
process.stdout.write(body + '\n');
