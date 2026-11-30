#!/usr/bin/env node
// Lists the production dependency closure (package.json "dependencies", transitively) with
// versions and licence identifiers, to keep THIRD_PARTY_NOTICES.md accurate.
//
//   node scripts/list-licenses.mjs [--json]
//
// Exit codes: 0 = listed, 1 = a dependency has no licence field or a non-permissive licence, 2 = I/O error.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const PERMISSIVE = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'BlueOak-1.0.0', 'Unlicense', 'Python-2.0', 'CC0-1.0']);

function readPkg(dir) {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
}

// Resolve like Node: look in <from>/node_modules, then walk up.
function resolvePkgDir(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

try {
  const root = process.cwd();
  const rootPkg = readPkg(root);
  const seen = new Map();
  const queue = Object.keys(rootPkg.dependencies ?? {}).map((name) => ({ name, from: root }));
  while (queue.length > 0) {
    const { name, from } = queue.shift();
    const dir = resolvePkgDir(name, from);
    if (!dir) continue;
    const pkg = readPkg(dir);
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;
    const license = typeof pkg.license === 'string' ? pkg.license : Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => l.type).join(' OR ') : 'UNKNOWN';
    seen.set(key, { name: pkg.name, version: pkg.version, license });
    for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push({ name: dep, from: dir });
  }
  const rows = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else for (const r of rows) console.log(`${r.name.padEnd(40)} ${r.version.padEnd(12)} ${r.license}`);
  const flagged = rows.filter((r) => !r.license.split(/\s+OR\s+|[()]/).some((l) => PERMISSIVE.has(l.trim())));
  if (flagged.length > 0) {
    console.error(`\nReview required (${flagged.length}): ${flagged.map((r) => `${r.name}@${r.version} [${r.license}]`).join(', ')}`);
    process.exit(1);
  }
} catch (err) {
  console.error(`error: ${err?.stack ?? err}`);
  process.exit(2);
}
