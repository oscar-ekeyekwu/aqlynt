// Global declarations for the renderer. This file is a script (no top-level import/export)
// so the declarations below are global.

interface Window {
  /** Exposed by the sandboxed preload. The only channel between the UI and the main process. */
  aqlynt: import('../../shared/ipc').AqlyntBridgeApi;
}

declare module '*.css';
