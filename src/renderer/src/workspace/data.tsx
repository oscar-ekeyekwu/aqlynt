import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { ApprovalRequestDTO, SessionDTO } from '../../../shared/models';
import { call, useAsync, useEvent } from '../api';
import { useApp } from '../state';

/**
 * Live workspace facts shared by the shell (sidebar badges, header status, command palette,
 * project home). Everything here comes from the core over IPC and its change events.
 */
export interface WorkspaceData {
  /** All sessions across projects, kept current by `sessions.changed`. */
  sessions: SessionDTO[];
  /** Sessions of the selected project, newest first. */
  projectSessions: SessionDTO[];
  /** Number of change sets awaiting review in the selected project (null while unknown). */
  pendingChanges: number | null;
  reloadPendingChanges: () => void;
}

const WorkspaceDataContext = createContext<WorkspaceData>({
  sessions: [],
  projectSessions: [],
  pendingChanges: null,
  reloadPendingChanges: () => undefined,
});

export function useWorkspaceData(): WorkspaceData {
  return useContext(WorkspaceDataContext);
}

export function WorkspaceDataProvider({ children }: { children: ReactNode }) {
  const { projectId } = useApp();
  const sessions = useAsync(() => call('sessions.list', {}), []);
  useEvent('sessions.changed', (all) => sessions.setData(all));

  const [pendingChanges, setPendingChanges] = useState<number | null>(null);
  const reloadPendingChanges = useCallback(() => {
    if (!projectId) {
      setPendingChanges(null);
      return;
    }
    call('changes.list', { projectId, status: 'pending' }).then(
      (list) => setPendingChanges(list.length),
      () => setPendingChanges(null),
    );
  }, [projectId]);

  useEffect(() => reloadPendingChanges(), [reloadPendingChanges]);
  useEvent('changes.changed', (p) => {
    if (p.projectId === projectId) reloadPendingChanges();
  });

  const value = useMemo<WorkspaceData>(() => {
    const all = sessions.data ?? [];
    return {
      sessions: all,
      projectSessions: all.filter((s) => s.projectId === projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      pendingChanges,
      reloadPendingChanges,
    };
  }, [sessions.data, projectId, pendingChanges, reloadPendingChanges]);

  return <WorkspaceDataContext.Provider value={value}>{children}</WorkspaceDataContext.Provider>;
}

/**
 * The phase shown for a session. Derived only from real state: the runtime's session state
 * plus any approval request this session is currently waiting on.
 */
export type SessionPhase = 'starting' | 'ready' | 'working' | 'approval' | 'failed' | 'closed';

export function sessionPhase(session: SessionDTO, approvals: ApprovalRequestDTO[]): SessionPhase {
  if (session.state === 'closed') return 'closed';
  if (session.state === 'error') return 'failed';
  if (session.state === 'starting') return 'starting';
  if (approvals.some((a) => a.actor.sessionId === session.id)) return 'approval';
  if (session.state === 'busy') return 'working';
  return 'ready';
}

export const PHASE_META: Record<SessionPhase, { label: string; tone: 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'neutral'; pulse: boolean; hollow: boolean }> = {
  starting: { label: 'Starting', tone: 'info', pulse: true, hollow: false },
  ready: { label: 'Ready', tone: 'success', pulse: false, hollow: false },
  working: { label: 'Working', tone: 'accent', pulse: true, hollow: false },
  approval: { label: 'Waiting for approval', tone: 'warning', pulse: true, hollow: false },
  failed: { label: 'Failed', tone: 'danger', pulse: false, hollow: false },
  closed: { label: 'Closed', tone: 'neutral', pulse: false, hollow: true },
};
