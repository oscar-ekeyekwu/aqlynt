import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

/**
 * Three isolated bundles:
 *  - main:     Node/Electron main process (ESM). Hosts the Aqlynt core, IPC router, MCP bridge host.
 *  - preload:  Sandboxed preload (CommonJS — required by `sandbox: true`). Exposes a narrow typed API.
 *  - renderer: React UI. Has no Node access and never sees credentials.
 */
export default defineConfig({
  main: {
    resolve: { alias: { '@shared': resolve('src/shared'), '@core': resolve('src/core') } },
    build: {
      outDir: 'out/main',
      rolldownOptions: {
        input: { index: resolve('src/main/index.ts') },
      },
    },
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: {
      outDir: 'out/preload',
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: resolve('src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [react()],
    build: {
      outDir: 'out/renderer',
      minify: true,
      sourcemap: false,
      rolldownOptions: {
        input: { index: resolve('src/renderer/index.html') },
      },
    },
  },
});
