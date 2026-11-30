import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { forwardRef } from 'react';
import { Spinner } from './Spinner';
import { Icon } from './Icon';
import type { IconName } from './Icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * `danger` is the filled, final confirmation of a destructive action.
   * `danger-subtle` opens a destructive flow (it should lead to a confirmation).
   */
  variant?: 'primary' | 'secondary' | 'danger' | 'danger-subtle' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  busy?: boolean;
  icon?: IconName;
  /** Renders a square, icon-only button. Requires `aria-label`. */
  iconOnly?: boolean;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', busy = false, icon, iconOnly = false, disabled, className, children, type = 'button', ...rest },
  ref,
) {
  const classes = [
    'btn',
    variant !== 'secondary' ? variant : '',
    size !== 'md' ? size : '',
    iconOnly ? 'icon-only' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  const iconSize = size === 'sm' ? 14 : 16;
  return (
    <button ref={ref} type={type} className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Spinner label="Working" /> : icon ? <Icon name={icon} size={iconSize} /> : null}
      {iconOnly ? null : children}
    </button>
  );
});
