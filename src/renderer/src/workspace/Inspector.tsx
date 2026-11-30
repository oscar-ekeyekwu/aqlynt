import { createContext, useContext, useEffect } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icon';
import { Tooltip } from '../components/Tooltip';
import { Badge, Status } from '../components/Badge';
import { CopyButton } from '../components/CopyButton';
import { useApp } from '../state';
import { formatDate, formatRelative } from '../format';
import { useNav } from './nav';
import { PHASE_META, sessionPhase, useWorkspaceData } from './data';

interface InspectorContextValue {
  target: HTMLElement | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Views that provide their own inspector content register while mounted. */
  claim: () => () => void;
}

export const InspectorContext = createContext<InspectorContextValue>({
  target: null,
  open: false,
  setOpen: () => undefined,
  claim: () => () => undefined,
});

export function useInspector(): InspectorContextValue {
  return useContext(InspectorContext);
}

export function InspectorHeader({ title }: { title: ReactNode }) {
  const { setOpen } = useInspector();
  return (
    <div className="inspector-header">
      <span className="eyebrow grow">{title}</span>
      <Tooltip label="Hide details" shortcut="mod+i" side="left">
        <button type="button" className="btn ghost sm icon-only" onClick={() => setOpen(false)} aria-label="Hide details panel">
          <Icon name="x" size={14} />
        </button>
      </Tooltip>
    </div>
  );
}

/** Renders contextual details into the shell's right-hand inspector while mounted. */
export function InspectorContent({ title, children }: { title: ReactNode; children: ReactNode }) {
  const { target, claim } = useInspector();
  useEffect(() => claim(), [claim]);
  if (!target) return null;
  return createPortal(
    <>
      <InspectorHeader title={title} />
      <div className="inspector-body">{children}</div>
    </>,
    target,
  );
}

export function InspectorSection({ title, children, action }: { title: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="insp-section">
      <h4 className="row between nowrap-row">
        <span>{title}</span>
        {action}
      </h4>
      {children}
    </section>
  );
}

/** Default inspector: the selected project's context and what is running in it. */
export function ProjectInspector() {
  const { currentProject, approvals } = useApp();
  const { projectSessions } = useWorkspaceData();
  const { navigate } = useNav();
  if (!currentProject) {
    return (
      <>
        <InspectorHeader title="Details" />
        <div className="inspector-body">
          <div className="insp-section subtle">Select or add a project to see its context here.</div>
        </div>
      </>
    );
  }
  const open = projectSessions.filter((s) => s.state !== 'closed');
  return (
    <>
      <InspectorHeader title="Project context" />
      <div className="inspector-body">
        <InspectorSection title="Project">
          <dl className="insp-kv">
            <dt>Name</dt>
            <dd>{currentProject.name}</dd>
            <dt>Path</dt>
            <dd className="row nowrap-row" style={{ gap: 2 }}>
              <span className="mono grow path-tail" style={{ fontSize: 11 }} title={currentProject.rootPath}>
                <bdi>{currentProject.rootPath}</bdi>
              </span>
              <CopyButton text={currentProject.rootPath} label="Copy path" />
            </dd>
            <dt>Trust</dt>
            <dd>
              {currentProject.trusted ? (
                <Status tone="success" label="Trusted" />
              ) : (
                <Status tone="warning" hollow label="Untrusted" title="Project-defined commands never run" />
              )}
            </dd>
            <dt>Permissions</dt>
            <dd>
              <button type="button" className="link" onClick={() => navigate('permissions')}>
                {currentProject.preset} preset
              </button>
            </dd>
            <dt>Version control</dt>
            <dd>{currentProject.isGitRepo ? 'Git repository' : 'No Git — local snapshots'}</dd>
            <dt>Added</dt>
            <dd title={formatDate(currentProject.addedAt)}>{formatRelative(currentProject.addedAt)}</dd>
          </dl>
        </InspectorSection>
        <InspectorSection
          title="Open sessions"
          action={
            <button type="button" className="link" style={{ textTransform: 'none', letterSpacing: 0 }} onClick={() => navigate('sessions')}>
              All
            </button>
          }
        >
          {open.length === 0 ? (
            <span className="subtle">No open sessions.</span>
          ) : (
            <ul className="insp-list">
              {open.slice(0, 8).map((s) => {
                const meta = PHASE_META[sessionPhase(s, approvals)];
                return (
                  <li key={s.id}>
                    <span className={`dot tone-${meta.tone}${meta.pulse ? ' pulse' : ''}`} aria-hidden="true" />
                    <button type="button" className="link truncate grow" style={{ textAlign: 'left', color: 'var(--fg)', textDecoration: 'none' }} onClick={() => navigate('sessions', { sessionId: s.id })}>
                      {s.title}
                    </button>
                    <span className="subtle nowrap">{meta.label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </InspectorSection>
        <InspectorSection title="Approvals">
          {approvals.filter((a) => a.projectId === currentProject.id).length === 0 ? (
            <span className="subtle">Nothing is waiting for you.</span>
          ) : (
            <Badge tone="warning">{approvals.filter((a) => a.projectId === currentProject.id).length} waiting for your decision</Badge>
          )}
        </InspectorSection>
      </div>
    </>
  );
}
