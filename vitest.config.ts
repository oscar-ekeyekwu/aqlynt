import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// On Windows, a lower-case drive letter in the working directory (common in VS Code terminals)
// makes Vitest load two module instances. Normalising the root avoids it.
const root = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());

export default defineConfig({
  root,
  resolve: {
    alias: { '@shared': resolve(root, 'src/shared'), '@core': resolve(root, 'src/core') },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
