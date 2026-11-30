import type { ReactNode } from 'react';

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
      <div className="banner-body">
        <strong>{title}</strong>
        <div className="small">{message}</div>
      </div>
      {onRetry ? (
        <button type="button" className="btn sm" onClick={onRetry}>
          Retry
        </button>
      ) : null}
      {onDismiss ? (
        <button type="button" className="btn ghost sm" onClick={onDismiss} aria-label="Dismiss">
          ✕
        </button>
      ) : null}
    </div>
  );
}

export function Banner({
  tone = 'info',
  children,
  title,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  children?: ReactNode;
  title?: ReactNode;
}) {
  return (
    <div className={`banner ${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <div className="banner-body">
        {title ? <strong>{title}</strong> : null}
        {children ? <div className="small">{children}</div> : null}
      </div>
    </div>
  );
}
