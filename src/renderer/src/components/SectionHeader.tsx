import type { ReactNode } from 'react';

export function SectionHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="section-header">
      <div>
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export function NoProject() {
  return (
    <div className="empty">
      <h3>No project selected</h3>
      <div>Add or select a project from the sidebar to use this view.</div>
    </div>
  );
}
