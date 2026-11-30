import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';

/** A titled region with a hairline header. Use `flush` when the body is a list or table. */
export function Panel({
  title,
  icon,
  meta,
  actions,
  footer,
  flush = false,
  children,
  label,
}: {
  title: ReactNode;
  icon?: IconName;
  meta?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  label?: string;
}) {
  return (
    <section className="panel" aria-label={label ?? (typeof title === 'string' ? title : undefined)}>
      <header className="panel-header">
        {icon ? <Icon name={icon} size={15} className="muted" /> : null}
        <h3>{title}</h3>
        {meta ? <span className="panel-meta">{meta}</span> : null}
        <span className="grow" />
        {actions}
      </header>
      <div className={flush ? 'panel-body flush' : 'panel-body'}>{children}</div>
      {footer ? <footer className="panel-footer">{footer}</footer> : null}
    </section>
  );
}

export function SettingRow({
  label,
  description,
  children,
  stacked = false,
}: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div className={stacked ? 'setting-row stacked' : 'setting-row'}>
      <div className="setting-label">
        <strong>{label}</strong>
        {description ? <span>{description}</span> : null}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}
