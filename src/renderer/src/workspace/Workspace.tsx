import { useCallback, useMemo, useState } from 'react';
import type { SessionDTO } from '../../../shared/models';
import { call, useAsync, useEvent } from '../api';
import { useApp, readLocal, writeLocal } from '../state';
import { useRunner } from '../toast';
import { Button } from '../components/Button';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { NoProject } from '../components/SectionHeader';
import { NAV_GROUPS, NavContext } from './nav';
import type { NavParams, SectionId } from './nav';
import { OverviewSection } from '../sections/Overview';
import { SessionsSection } from '../sections/Sessions';
import { ChangesSection } from '../sections/Changes';
import { CheckpointsSection } from '../sections/Checkpoints';
import { LedgerSection } from '../sections/Ledger';
import { KnowledgeSection } from '../sections/Knowledge';
import { SkillsSection } from '../sections/Skills';
import { RoutingSection } from '../sections/Routing';
import { OrchestrationSection } from '../sections/Orchestration';
import { AgentsSection } from '../sections/Agents';
import { ToolsSection } from '../sections/Tools';
import { ProvidersSection } from '../sections/Providers';
import { McpSection } from '../sections/Mcp';
import { PermissionsSection } from '../sections/Permissions';
import { SettingsSection } from '../sections/Settings';
import { AboutSection } from '../sections/About';

const SECTION_KEY = 'aqlynt.section';
const ALL_SECTIONS = new Set<string>(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id)));

export function Workspace() {
  const { projects, projectId, setProjectId, currentProject, reloadProjects, approvals, openApprovals } = useApp();
  const { busy, run } = useRunner();
  const stored = readLocal(SECTION_KEY);
  const [section, setSection] = useState<SectionId>(
    stored && ALL_SECTIONS.has(stored) ? (stored as SectionId) : 'overview',
  );
  const [params, setParams] = useState<NavParams>({});

  const sessions = useAsync(() => call('sessions.list', {}), []);
  useEvent('sessions.changed', (all) => sessions.setData(all));

  const navigate = useCallback((next: SectionId, nextParams: NavParams = {}) => {
    setSection(next);
    setParams(nextParams);
    writeLocal(SECTION_KEY, next);
  }, []);

  const nav = useMemo(() => ({ section, params, navigate }), [section, params, navigate]);

  const remoteSessions: SessionDTO[] = (sessions.data ?? []).filter(
    (s) => s.remote && s.state !== 'closed' && (projectId === null || s.projectId === projectId),
  );
  const remoteNames = Array.from(new Set(remoteSessions.map((s) => s.agentName)));

  const addProject = () =>
    run(
      'add-project',
      async () => {
        const path = await call('dialog.selectDirectory', { title: 'Select a project folder' });
        if (!path) return;
        const project = await call('projects.add', { path });
        await reloadProjects();
        setProjectId(project.id);
      },
    );

  const renderSection = () => {
    const needsProject = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === section)?.needsProject ?? false;
    if (needsProject && !projectId) return <NoProject />;
    const pid = projectId ?? '';
    switch (section) {
      case 'overview':
        return <OverviewSection projectId={pid} />;
      case 'sessions':
        return <SessionsSection projectId={pid} initialSkillId={params.skillId} initialSessionId={params.sessionId} />;
      case 'changes':
        return <ChangesSection projectId={pid} />;
      case 'checkpoints':
        return <CheckpointsSection projectId={pid} />;
      case 'ledger':
        return <LedgerSection projectId={pid} initialTaskId={params.taskId} />;
      case 'knowledge':
        return <KnowledgeSection projectId={pid} />;
      case 'skills':
        return <SkillsSection />;
      case 'routing':
        return <RoutingSection projectId={pid} />;
      case 'orchestration':
        return <OrchestrationSection projectId={pid} />;
      case 'agents':
        return <AgentsSection />;
      case 'tools':
        return <ToolsSection projectId={projectId} />;
      case 'providers':
        return <ProvidersSection />;
      case 'mcp':
        return <McpSection />;
      case 'permissions':
        return <PermissionsSection projectId={pid} />;
      case 'settings':
        return <SettingsSection />;
      case 'about':
        return <AboutSection />;
      default:
        return null;
    }
  };

  return (
    <NavContext.Provider value={nav}>
      <div className="app-shell">
        <aside className="sidebar" aria-label="Workspace navigation">
          <div className="sidebar-brand">
            <span className="brand-mark" aria-hidden="true">
              A
            </span>
            Aqlynt
          </div>
          <div className="sidebar-project">
            <label className="field-label" htmlFor="project-switcher">
              Project
            </label>
            <div className="row nowrap-row" style={{ marginTop: 4 }}>
              {projects.length > 0 ? (
                <select
                  id="project-switcher"
                  value={projectId ?? ''}
                  onChange={(e) => setProjectId(e.target.value || null)}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span id="project-switcher" className="muted small grow">
                  No projects yet
                </span>
              )}
              <Button size="sm" onClick={() => void addProject()} busy={busy === 'add-project'} aria-label="Add project" title="Add project">
                +
              </Button>
            </div>
          </div>
          <nav className="sidebar-nav">
            {NAV_GROUPS.map((group) => (
              <div className="nav-group" key={group.title}>
                <div className="nav-group-title">{group.title}</div>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`nav-item ${section === item.id ? 'active' : ''}`}
                    aria-current={section === item.id ? 'page' : undefined}
                    onClick={() => navigate(item.id)}
                    disabled={item.needsProject && !projectId}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>
        </aside>
        <div className="main">
          <header className="topbar">
            <div className="project-title grow">
              <strong className="truncate">{currentProject?.name ?? 'No project selected'}</strong>
              {currentProject ? <span className="subtle mono truncate">{currentProject.rootPath}</span> : null}
            </div>
            {remoteNames.length > 0 ? (
              <span className="remote-indicator" role="status" title="Content you share in these sessions leaves this machine">
                ● Remote: content shared with {remoteNames.join(', ')}
              </span>
            ) : (
              <span className="local-indicator" role="status" title="No remote sessions are active for this project">
                ● No remote sessions active
              </span>
            )}
            <Button onClick={openApprovals} aria-label={`Approvals, ${approvals.length} pending`}>
              Approvals
              {approvals.length > 0 ? <span className="count-badge">{approvals.length}</span> : null}
            </Button>
          </header>
          <main className="content">
            <ErrorBoundary key={`${section}:${projectId ?? ''}`} label="This section">
              {renderSection()}
            </ErrorBoundary>
          </main>
        </div>
      </div>
    </NavContext.Provider>
  );
}
