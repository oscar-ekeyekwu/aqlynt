import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { CoreHandlers } from '../core/app-core';
import { isAqlyntError, toErrorMessage } from '../core/util/errors';
import type { Logger } from '../core/util/logger';
import { IPC_INVOKE_CHANNEL, ipcInputSchemas, type IpcChannel, type IpcResult } from '../shared/ipc';

/**
 * Single IPC entry point. Every call is checked for:
 *  1. a trusted sender frame (our renderer origin only),
 *  2. a known channel,
 *  3. a payload that passes the channel's zod schema (strict: unknown keys rejected),
 * before the handler runs. Errors are returned as data, never thrown across the boundary.
 */
export function registerIpcRouter(handlers: CoreHandlers, isTrusted: (url: string | undefined) => boolean, logger: Logger): void {
  ipcMain.handle(IPC_INVOKE_CHANNEL, async (event: IpcMainInvokeEvent, message: unknown): Promise<IpcResult<unknown>> => {
    if (!isTrusted(event.senderFrame?.url)) {
      logger.warn('Rejected IPC from untrusted frame', { url: event.senderFrame?.url });
      return { ok: false, error: { code: 'forbidden', message: 'Untrusted sender' } };
    }
    if (!message || typeof message !== 'object') return { ok: false, error: { code: 'invalid_input', message: 'Malformed IPC message' } };
    const { channel, input } = message as { channel?: unknown; input?: unknown };
    if (typeof channel !== 'string' || !Object.hasOwn(ipcInputSchemas, channel)) {
      return { ok: false, error: { code: 'unknown_channel', message: `Unknown channel: ${String(channel)}` } };
    }
    const schema = ipcInputSchemas[channel as IpcChannel];
    const parsed = schema.safeParse(input ?? {});
    if (!parsed.success) {
      return { ok: false, error: { code: 'invalid_input', message: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') } };
    }
    const handler = handlers[channel as IpcChannel] as ((i: unknown) => Promise<unknown>) | undefined;
    if (!handler) return { ok: false, error: { code: 'not_implemented', message: `No handler for ${channel}` } };
    try {
      const value = await handler(parsed.data);
      return { ok: true, value };
    } catch (err) {
      const code = isAqlyntError(err) ? err.code : 'internal';
      if (code === 'internal') logger.error(`IPC ${channel} failed`, { error: toErrorMessage(err), stack: (err as Error)?.stack });
      return { ok: false, error: { code, message: toErrorMessage(err) } };
    }
  });
}
