/**
 * Typed client over `window.aqlynt`. Unwraps IpcResult into values or thrown IpcCallErrors,
 * and provides small hooks for async loading and main-process events.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DependencyList } from 'react';
import type { IpcChannel, IpcEventName, IpcEvents, IpcInput, IpcOutput } from '../../shared/ipc';

export class IpcCallError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'IpcCallError';
    this.code = code;
  }
}

function bridge(): Window['aqlynt'] | undefined {
  return typeof window.aqlynt === 'undefined' ? undefined : window.aqlynt;
}

export function bridgeAvailable(): boolean {
  return bridge() !== undefined;
}

export async function call<C extends IpcChannel>(channel: C, input: IpcInput<C>): Promise<IpcOutput<C>> {
  const api = bridge();
  if (!api) throw new IpcCallError('NO_BRIDGE', 'The Aqlynt bridge is unavailable. Restart the application.');
  const result = await api.invoke(channel, input);
  if (result.ok) return result.value;
  throw new IpcCallError(result.error.code, result.error.message);
}

export function errorMessage(error: unknown): string {
  if (error instanceof IpcCallError) return error.message || error.code;
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unexpected error';
}

export interface AsyncState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => void;
  setData: (updater: T | ((prev: T | undefined) => T)) => void;
}

/** Runs `fn` whenever `deps` change (or `reload()` is called). Ignores stale responses. */
export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList): AsyncState<T> {
  const [state, setState] = useState<{ data: T | undefined; error: string | null; loading: boolean }>({
    data: undefined,
    error: null,
    loading: true,
  });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    fnRef.current().then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      },
      (err: unknown) => {
        if (!cancelled) setState((s) => ({ ...s, error: errorMessage(err), loading: false }));
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const setData = useCallback((updater: T | ((prev: T | undefined) => T)) => {
    setState((s) => ({
      ...s,
      data: typeof updater === 'function' ? (updater as (prev: T | undefined) => T)(s.data) : updater,
    }));
  }, []);

  return { ...state, reload, setData };
}

/** Subscribes to a main-process event for the lifetime of the component. */
export function useEvent<E extends IpcEventName>(event: E, listener: (payload: IpcEvents[E]) => void): void {
  const ref = useRef(listener);
  useEffect(() => {
    ref.current = listener;
  });
  useEffect(() => {
    const api = bridge();
    if (!api) return undefined;
    return api.on(event, (payload) => ref.current(payload));
  }, [event]);
}

/** Opens an https URL in the user's browser via main (which re-validates it). */
export async function openExternal(url: string): Promise<void> {
  if (!/^https:\/\//i.test(url)) throw new IpcCallError('INVALID_URL', 'Only https links can be opened.');
  await call('app.openExternal', { url });
}
