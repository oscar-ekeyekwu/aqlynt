import { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, MouseEvent, ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Kbd } from './Kbd';

type Side = 'top' | 'bottom' | 'left' | 'right';

interface TriggerProps {
  onMouseEnter?: (e: MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (e: MouseEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
  onMouseDown?: (e: MouseEvent<HTMLElement>) => void;
  'aria-describedby'?: string;
}

const GAP = 8;

/**
 * Hover/focus tooltip for icon-only and abbreviated controls. The trigger keeps its own
 * accessible name; the tooltip is linked with aria-describedby so it is announced as a hint.
 */
export function Tooltip({
  label,
  shortcut,
  side = 'bottom',
  disabled = false,
  children,
}: {
  label: ReactNode;
  shortcut?: string;
  side?: Side;
  disabled?: boolean;
  children: ReactElement<TriggerProps>;
}) {
  const id = useId();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const tipRef = useRef<HTMLDivElement>(null);

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setAnchor(null);
    setPos(null);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!anchor) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide, true);
    };
  }, [anchor, hide]);

  useLayoutEffect(() => {
    if (!anchor || !tipRef.current) return;
    const tip = tipRef.current.getBoundingClientRect();
    let top = 0;
    let left = 0;
    if (side === 'right') {
      top = anchor.top + anchor.height / 2 - tip.height / 2;
      left = anchor.right + GAP;
    } else if (side === 'left') {
      top = anchor.top + anchor.height / 2 - tip.height / 2;
      left = anchor.left - tip.width - GAP;
    } else if (side === 'top') {
      top = anchor.top - tip.height - GAP;
      left = anchor.left + anchor.width / 2 - tip.width / 2;
    } else {
      top = anchor.bottom + GAP;
      left = anchor.left + anchor.width / 2 - tip.width / 2;
    }
    left = Math.max(6, Math.min(left, window.innerWidth - tip.width - 6));
    top = Math.max(6, Math.min(top, window.innerHeight - tip.height - 6));
    setPos({ top, left });
  }, [anchor, side]);

  if (!isValidElement(children)) return children;
  if (disabled) return children;

  const show = (el: HTMLElement, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAnchor(el.getBoundingClientRect()), delay);
  };

  const p = children.props;
  const trigger = cloneElement(children, {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      p.onMouseEnter?.(e);
      show(e.currentTarget, 380);
    },
    onMouseLeave: (e: MouseEvent<HTMLElement>) => {
      p.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      p.onFocus?.(e);
      if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, 0);
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      p.onBlur?.(e);
      hide();
    },
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      p.onMouseDown?.(e);
      hide();
    },
    'aria-describedby': anchor ? id : p['aria-describedby'],
  });

  return (
    <>
      {trigger}
      {anchor
        ? createPortal(
            <div
              ref={tipRef}
              id={id}
              role="tooltip"
              className="tooltip"
              style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
            >
              <span>{label}</span>
              {shortcut ? <Kbd keys={shortcut} /> : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
