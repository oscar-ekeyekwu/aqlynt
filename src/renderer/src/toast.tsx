import { createContext, useCallback, useContext, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ToastDTO } from '../../shared/models';
import { errorMessage, useEvent } from './api';

type Level = ToastDTO['level'];
type PushToast = (level: Level, message: string) => void;

interface ToastItem {
  id: number;
  level: Level;
  message: string;
}

const ToastContext = createContext<PushToast>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback<PushToast>(
    (level, message) => {
      counter.current += 1;
      const id = counter.current;
      setToasts((list) => [...list.slice(-4), { id, level, message }]);
      window.setTimeout(() => dismiss(id), level === 'error' ? 9000 : 5000);
    },
    [dismiss],
  );

  useEvent('toast', (t) => push(t.level, t.message));

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite" aria-relevant="additions">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.level}`} role={t.level === 'error' ? 'alert' : 'status'}>
            <div className="grow">{t.message}</div>
            <button type="button" className="btn ghost sm" onClick={() => dismiss(t.id)} aria-label="Dismiss notification">
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): PushToast {
  return useContext(ToastContext);
}

/**
 * Runs an async action with a busy key, reporting failures as toasts.
 * Returns undefined when the action failed.
 */
export function useRunner() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(key);
      try {
        const result = await fn();
        if (success) toast('success', success);
        return result;
      } catch (err) {
        toast('error', errorMessage(err));
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, run };
}
