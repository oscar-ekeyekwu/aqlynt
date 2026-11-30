import type { ReactNode } from 'react';
import { EmptyState } from './EmptyState';

export function SectionHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="section-header">
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="section-actions">{actions}</div> : null}
    </div>
  );
}

export function NoProject({ action }: { action?: ReactNode }) {
  return (
    <div style={{ padding: 32 }}>
      <EmptyState icon="folder" title="Open a project to use this view" action={action}>
        AQLYNT works on one project folder at a time. Add a folder and agents get controlled, audited access to it — nothing
        is changed without your approval.
      </EmptyState>
    </div>
  );
}
