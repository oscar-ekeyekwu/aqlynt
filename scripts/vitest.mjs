#!/usr/bin/env node
// Runs Vitest with a normalised working directory.
// On Windows, a lower-case drive letter (e.g. `c:\projects`, common in VS Code terminals) makes Vitest
// load two instances of its runner and every suite fails with "Cannot read properties of undefined".
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());
const cli = join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(result.status ?? 1);
