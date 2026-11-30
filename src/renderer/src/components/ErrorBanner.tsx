import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';

const TONE_ICON: Record<'info' | 'warning' | 'danger' | 'success', IconName> = {
  info: 'info',
  warning: 'alertTriangle',
  danger: 'alertCircle',
  success: 'checkCircle',
};

export function ErrorBanner({
  message,
  onRetry,
  onDismiss,
  title = 'Something went wrong',
}: {
  message: ReactNode;
  onRetry?: () => void;
  onDismiss?: () => void;
  title?: string;
}) {
  return (
    <div className="banner danger" role="alert">
      <Icon name="alertCircle" size={16} />
      <div className="banner-body">
        <strong>{title}</strong>
        <div className="small">{message}</div>
      </div>
      {onRetry ? (
        <button type="button" className="btn sm" onClick={onRetry}>
          <Icon name="refresh" size={13} />
          Retry
        </button>
      ) : null}
      {onDismiss ? (
        <button type="button" className="btn ghost sm icon-only" onClick={onDismiss} aria-label="Dismiss">
          <Icon name="x" size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function Banner({
  tone = 'info',
  children,
  title,
  action,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  children?: ReactNode;
  title?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={`banner ${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon name={TONE_ICON[tone]} size={16} />
      <div className="banner-body">
        {title ? <strong>{title}</strong> : null}
        {children ? <div className={title ? 'small' : undefined}>{children}</div> : null}
      </div>
      {action}
    </div>
  );
}
