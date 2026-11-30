import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';

/**
 * Explains why a view is empty and what to do next. Prefer giving an `action` that resolves
 * the situation directly, so the user never reaches a dead end.
 */
export function EmptyState({
  title,
  children,
  action,
  icon,
  plain = false,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  plain?: boolean;
}) {
  return (
    <div className={plain ? 'empty plain' : 'empty'}>
      {icon ? (
        <span className="empty-icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
      ) : null}
      <h3>{title}</h3>
      {children ? <div>{children}</div> : null}
      {action ? <div className="empty-actions">{action}</div> : null}
    </div>
  );
}
