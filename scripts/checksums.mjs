#!/usr/bin/env node
// Writes SHA256SUMS.txt (sha256sum-compatible) and release-metadata.json for release assets.
//
//   node scripts/checksums.mjs <dir> [--version x.y.z] [--recursive]
//
// SHA256SUMS.txt lines are "<hex>  <relative/path>", sorted by path, so users can run
//   sha256sum -c SHA256SUMS.txt          (Linux)
//   shasum -a 256 -c SHA256SUMS.txt      (macOS)
//   Get-FileHash -Algorithm SHA256 <file> (Windows; compare manually)
// release-metadata.json additionally records size and SHA-512 for each asset, plus the version
// and commit (GITHUB_SHA when run in CI).
//
// Exit codes: 0 = written, 1 = nothing to checksum, 2 = usage / I/O error. Pure Node, no deps.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const OUTPUT_FILES = new Set(['SHA256SUMS.txt', 'release-metadata.json']);
const IGNORED_DIRS = new Set(['win-unpacked', 'win-arm64-unpacked', 'linux-unpacked', 'mac', 'mac-arm64', '.icon-ico', '.icon-icns']);
const IGNORED_FILES = new Set(['builder-debug.yml', 'builder-effective-config.yaml']);

function usage(message) {
  if (message) console.error(`error: ${message}`);
  console.error('usage: node scripts/checksums.mjs <dir> [--version x.y.z] [--recursive]');
  process.exit(2);
}

const argv = process.argv.slice(2);
let dir = null;
let version = process.env.RELEASE_VERSION ?? null;
let recursive = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--version') version = argv[++i] ?? usage('--version needs a value');
  else if (a === '--recursive') recursive = true;
  else if (a === '-h' || a === '--help') usage();
  else if (a.startsWith('--')) usage(`unknown option ${a}`);
  else if (!dir) dir = a;
  else usage(`unexpected argument ${a}`);
}
if (!dir) usage('missing <dir>');
const root = resolve(dir);
if (!existsSync(root) || !statSync(root).isDirectory()) usage(`not a directory: ${root}`);

function collect(current) {
  const files = [];
  for (const name of readdirSync(current)) {
    const full = join(current, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (recursive && !IGNORED_DIRS.has(name)) files.push(...collect(full));
      continue;
    }
    if (!st.isFile()) continue;
    if (current === root && OUTPUT_FILES.has(name)) continue;
    if (IGNORED_FILES.has(name)) continue;
    files.push(full);
  }
  return files;
}

function hashFile(file) {
  return new Promise((resolveHash, reject) => {
    const sha256 = createHash('sha256');
    const sha512 = createHash('sha512');
    createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => {
        sha256.update(chunk);
        sha512.update(chunk);
      })
      .on('end', () => resolveHash({ sha256: sha256.digest('hex'), sha512: sha512.digest('base64') }));
  });
}

try {
  const files = collect(root)
    .map((full) => ({ full, rel: relative(root, full).split(sep).join('/') }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  if (files.length === 0) {
    console.error(`No files to checksum in ${root}`);
    process.exit(1);
  }
  const assets = [];
  for (const f of files) {
    const { sha256, sha512 } = await hashFile(f.full);
    assets.push({ name: f.rel, size: statSync(f.full).size, sha256, sha512 });
  }
  const sums = assets.map((a) => `${a.sha256}  ${a.name}`).join('\n') + '\n';
  writeFileSync(join(root, 'SHA256SUMS.txt'), sums);
  const metadata = {
    product: 'Aqlynt',
    version,
    commit: process.env.GITHUB_SHA ?? null,
    generatedAt: new Date().toISOString(),
    assets,
  };
  writeFileSync(join(root, 'release-metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
  console.log(`Wrote SHA256SUMS.txt and release-metadata.json for ${assets.length} file(s) in ${root}`);
} catch (err) {
  console.error(`error: ${err?.stack ?? err}`);
  process.exit(2);
}
