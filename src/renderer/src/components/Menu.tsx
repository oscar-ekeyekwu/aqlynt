import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import type { IconName } from './Icon';

const ITEM_SELECTOR = '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled])';

/** State for a menu anchored to a trigger button. */
export function useMenu<T extends HTMLElement = HTMLButtonElement>() {
  const anchorRef = useRef<T>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((o) => !o), []);
  return { anchorRef, open, setOpen, close, toggle };
}

/**
 * Popover menu. Opens below (or beside) its anchor, traps arrow-key navigation among its items,
 * closes on Escape, outside click or selection, and returns focus to the trigger.
 */
export function Menu({
  anchorRef,
  open,
  onClose,
  placement = 'bottom-start',
  label,
  minWidth,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  placement?: 'bottom-start' | 'bottom-end' | 'right-start';
  label: string;
  minWidth?: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const a = anchorRef.current?.getBoundingClientRect();
    const m = ref.current?.getBoundingClientRect();
    if (!a || !m) return;
    let top = placement === 'right-start' ? a.top : a.bottom + 4;
    let left = placement === 'bottom-end' ? a.right - m.width : placement === 'right-start' ? a.right + 6 : a.left;
    left = Math.max(6, Math.min(left, window.innerWidth - m.width - 6));
    top = Math.max(6, Math.min(top, window.innerHeight - m.height - 6));
    setPos({ top, left });
  }, [open, anchorRef, placement]);

  useEffect(() => {
    if (!open) return undefined;
    const first = ref.current?.querySelector<HTMLElement>(ITEM_SELECTOR);
    first?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchorRef.current?.contains(t)) return;
      onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      anchorRef.current?.focus();
    }
  };

  return createPortal(
    <div
      ref={ref}
      className="menu"
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest(ITEM_SELECTOR)) {
          onClose();
          anchorRef.current?.focus();
        }
      }}
      style={{ ...(pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }), ...(minWidth ? { minWidth } : {}) }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon,
  onSelect,
  children,
  sub,
  checked,
  disabled,
  trailing,
}: {
  icon?: IconName;
  onSelect: () => void;
  children: ReactNode;
  sub?: ReactNode;
  checked?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
}) {
  const radio = checked !== undefined;
  return (
    <button
      type="button"
      className="menu-item"
      role={radio ? 'menuitemradio' : 'menuitem'}
      aria-checked={radio ? checked : undefined}
      disabled={disabled}
      tabIndex={-1}
      onClick={onSelect}
    >
      {radio ? (
        <Icon name="check" size={14} className="check" strokeWidth={checked ? 2 : 0} />
      ) : icon ? (
        <Icon name={icon} size={15} />
      ) : null}
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="truncate" style={{ display: 'block' }}>
          {children}
        </span>
        {sub ? <span className="menu-item-sub truncate">{sub}</span> : null}
      </span>
      {trailing}
    </button>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="menu-label eyebrow">{children}</div>;
}

export function MenuSeparator() {
  return <div className="menu-sep" role="separator" />;
}
