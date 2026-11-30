#!/usr/bin/env node
// Verifies electron-builder output before it is uploaded or published.
//
//   node scripts/verify-artifacts.mjs <dist-dir> [--platform win|mac|linux[,…]] [--allow-missing <label,…>]
//
// Checks:
//   1. The expected installers for the platform exist and are non-empty.
//   2. Every update-metadata file (latest*.yml, beta*.yml, alpha*.yml) parses, and every file it
//      references exists with a matching size and SHA-512 (base64) digest — exactly what
//      electron-updater will verify on the user's machine.
//   3. The top-level `path`/`sha512` pair (legacy updater field) is consistent.
//
// Exit codes: 0 = verified, 1 = verification failed, 2 = usage / I/O error.
// Pure Node, no dependencies, so it can run before or without `npm ci`.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const EXPECTED = {
  win: [
    { label: 'NSIS installer', pattern: /-Setup-.+\.exe$/ },
    { label: 'NSIS blockmap', pattern: /-Setup-.+\.exe\.blockmap$/ },
    { label: 'Portable executable', pattern: /-portable\.exe$/ },
    { label: 'MSI package', pattern: /\.msi$/ },
    { label: 'Windows update metadata', pattern: /^latest\.yml$/ },
  ],
  mac: [
    { label: 'DMG (arm64)', pattern: /-arm64\.dmg$/ },
    { label: 'DMG (x64)', pattern: /-x64\.dmg$/ },
    { label: 'ZIP (arm64)', pattern: /-arm64-mac\.zip$/ },
    { label: 'ZIP (x64)', pattern: /-x64-mac\.zip$/ },
    { label: 'macOS update metadata', pattern: /^latest-mac\.yml$/ },
  ],
  linux: [
    { label: 'AppImage', pattern: /\.AppImage$/ },
    { label: 'Debian package', pattern: /\.deb$/ },
    { label: 'RPM package', pattern: /\.rpm$/ },
    { label: 'Linux update metadata', pattern: /^latest-linux\.yml$/ },
  ],
};

const UPDATE_INFO = /^(latest|beta|alpha)(-mac|-linux(-arm64)?)?\.yml$/;

function usage(message) {
  if (message) console.error(`error: ${message}`);
  console.error('usage: node scripts/verify-artifacts.mjs <dist-dir> [--platform win|mac|linux[,...]] [--allow-missing label1,label2]');
  process.exit(2);
}

function parseArgs(argv) {
  const args = { dir: null, platforms: [], allowMissing: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--platform') args.platforms = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--allow-missing') args.allowMissing = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '-h' || a === '--help') usage();
    else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else if (!args.dir) args.dir = a;
    else usage(`unexpected argument ${a}`);
  }
  if (!args.dir) usage('missing <dist-dir>');
  for (const p of args.platforms) if (!EXPECTED[p]) usage(`unknown platform "${p}"`);
  return args;
}

/**
 * Minimal parser for electron-builder's update-info YAML. The format is fixed and simple:
 * top-level scalars plus a `files:` sequence of flat mappings. Anything else is ignored.
 */
export function parseUpdateInfo(text) {
  const result = { files: [] };
  let inFiles = false;
  let current = null;
  const unquote = (v) => {
    const s = v.trim();
    if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
      return s.slice(1, -1).replace(/''/g, "'");
    }
    return s;
  };
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const line = rawLine.trim();
    if (indent === 0) {
      current = null;
      const idx = line.indexOf(':');
      if (idx < 0) throw new Error(`unparseable line: ${rawLine}`);
      const key = line.slice(0, idx).trim();
      const value = line.slice(idx + 1);
      inFiles = key === 'files' && value.trim() === '';
      if (!inFiles) result[key] = unquote(value);
      continue;
    }
    if (!inFiles) continue;
    let body = line;
    if (body.startsWith('- ')) {
      current = {};
      result.files.push(current);
      body = body.slice(2);
    }
    if (!current) throw new Error(`file entry without "-": ${rawLine}`);
    const idx = body.indexOf(':');
    if (idx < 0) throw new Error(`unparseable file line: ${rawLine}`);
    current[body.slice(0, idx).trim()] = unquote(body.slice(idx + 1));
  }
  return result;
}

function digest(file, algorithm, encoding) {
  return new Promise((resolveDigest, reject) => {
    const hash = createHash(algorithm);
    createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolveDigest(hash.digest(encoding)));
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = resolve(args.dir);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) usage(`not a directory: ${dir}`);

  const entries = readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile());
  const failures = [];
  const ok = (msg) => console.log(`  ok    ${msg}`);
  const fail = (msg) => {
    failures.push(msg);
    console.log(`  FAIL  ${msg}`);
  };

  // 1. Expected artifacts.
  const platforms = args.platforms.length > 0 ? args.platforms : Object.keys(EXPECTED).filter((p) =>
    EXPECTED[p].some((e) => entries.some((n) => e.pattern.test(n))),
  );
  if (platforms.length === 0) fail('no recognised artifacts found');
  for (const platform of platforms) {
    console.log(`[${platform}] expected artifacts`);
    for (const expected of EXPECTED[platform]) {
      const matches = entries.filter((n) => expected.pattern.test(n));
      if (matches.length === 0) {
        if (args.allowMissing.includes(expected.label)) console.log(`  skip  ${expected.label} (allowed missing)`);
        else fail(`${expected.label}: missing`);
        continue;
      }
      for (const name of matches) {
        const size = statSync(join(dir, name)).size;
        if (size === 0) fail(`${expected.label}: ${name} is empty`);
        else ok(`${expected.label}: ${name} (${size} bytes)`);
      }
    }
  }

  // 2. Update metadata integrity.
  const infos = entries.filter((n) => UPDATE_INFO.test(n));
  for (const infoName of infos) {
    console.log(`[update metadata] ${infoName}`);
    let info;
    try {
      info = parseUpdateInfo(readFileSync(join(dir, infoName), 'utf8'));
    } catch (err) {
      fail(`${infoName}: ${err.message}`);
      continue;
    }
    if (!info.version) fail(`${infoName}: missing "version"`);
    if (info.files.length === 0) fail(`${infoName}: no "files" entries`);
    for (const file of info.files) {
      if (!file.url || !file.sha512) {
        fail(`${infoName}: file entry missing url/sha512`);
        continue;
      }
      const name = decodeURIComponent(file.url);
      const path = join(dir, name);
      if (!existsSync(path)) {
        fail(`${infoName}: referenced file not found: ${name}`);
        continue;
      }
      const actualSize = statSync(path).size;
      if (file.size !== undefined && Number(file.size) !== actualSize) {
        fail(`${infoName}: size mismatch for ${name} (metadata ${file.size}, actual ${actualSize})`);
        continue;
      }
      const actual = await digest(path, 'sha512', 'base64');
      if (actual !== file.sha512) fail(`${infoName}: sha512 mismatch for ${name}`);
      else ok(`${name}: size and sha512 match`);
    }
    if (info.path && info.sha512) {
      const legacy = info.files.find((f) => decodeURIComponent(f.url) === decodeURIComponent(info.path));
      if (legacy && legacy.sha512 !== info.sha512) fail(`${infoName}: top-level sha512 disagrees with files entry for ${info.path}`);
    }
  }
  if (infos.length === 0 && platforms.length > 0) {
    console.log('[update metadata] none found');
  }

  console.log('');
  if (failures.length > 0) {
    console.error(`Artifact verification FAILED (${failures.length} problem${failures.length === 1 ? '' : 's'}).`);
    process.exit(1);
  }
  console.log(`Artifact verification passed (${platforms.join(', ') || 'none'}; ${infos.length} metadata file(s)).`);
}

main().catch((err) => {
  console.error(`error: ${err?.stack ?? err}`);
  process.exit(2);
});
