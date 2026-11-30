import { contextBridge, ipcRenderer } from 'electron';
import type { AqlyntBridgeApi } from '../shared/ipc';
import { IPC_EVENT_CHANNEL, IPC_EVENT_NAMES, IPC_INVOKE_CHANNEL } from '../shared/ipc-constants';

/**
 * Sandboxed preload. Exposes exactly two functions on `window.aqlynt`:
 *  - invoke(channel, input): forwarded on ONE IPC channel; main validates channel + payload.
 *  - on(event, listener): subscribe to a fixed allow-list of events.
 * No Node APIs, no ipcRenderer, and no credentials ever reach the renderer.
 */
const listeners = new Map<string, Set<(payload: unknown) => void>>();
const allowedEvents = new Set<string>(IPC_EVENT_NAMES);

ipcRenderer.on(IPC_EVENT_CHANNEL, (_event, message: { event?: unknown; payload?: unknown }) => {
  if (typeof message?.event !== 'string' || !allowedEvents.has(message.event)) return;
  for (const l of listeners.get(message.event) ?? []) {
    try {
      l(message.payload);
    } catch {
      // listener errors stay in the renderer
    }
  }
});

const api = {
  invoke(channel: string, input: unknown) {
    if (typeof channel !== 'string') return Promise.resolve({ ok: false, error: { code: 'invalid_input', message: 'channel must be a string' } });
    return ipcRenderer.invoke(IPC_INVOKE_CHANNEL, { channel, input });
  },
  on(event: string, listener: (payload: unknown) => void) {
    if (!allowedEvents.has(event) || typeof listener !== 'function') throw new Error(`Unknown event: ${event}`);
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  },
} as unknown as AqlyntBridgeApi;

contextBridge.exposeInMainWorld('aqlynt', api);
