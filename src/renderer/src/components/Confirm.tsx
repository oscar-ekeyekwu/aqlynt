import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';

interface ConfirmOptions {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
}

/**
 * Promise-based confirmation dialog. Render `dialog` somewhere in the component tree
 * and `await confirm({...})` to ask. Cancel is focused by default.
 */
export function useConfirm(): { dialog: ReactNode; confirm: (opts: ConfirmOptions) => Promise<boolean> } {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const confirm = useCallback((o: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setOpts(o);
    });
  }, []);

  const close = (value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpts(null);
  };

  const dialog = (
    <Modal
      open={opts !== null}
      title={opts?.title ?? ''}
      onClose={() => close(false)}
      initialFocusRef={cancelRef}
      footer={
        <>
          <Button ref={cancelRef} onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant={opts?.danger ? 'danger' : 'primary'} onClick={() => close(true)}>
            {opts?.confirmLabel ?? 'Confirm'}
          </Button>
        </>
      }
    >
      {opts?.body}
    </Modal>
  );

  return { dialog, confirm };
}
