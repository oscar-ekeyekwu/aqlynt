import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSummary } from '../../../shared/models';
import { call, useAsync } from '../api';
import { useApp, readLocal, writeLocal } from '../state';
import { useRunner, useToast } from '../toast';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Kbd, matchesShortcut } from '../components/Kbd';
import { Tooltip } from '../components/Tooltip';
import { useConfirm } from '../components/Confirm';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { NoProject } from '../components/SectionHeader';
import { runtimeLabel } from '../format';
import { ALL_NAV_ITEMS, NAV_GROUPS, NavContext, SETTINGS_ITEM, isSectionId, navItem } from './nav';
import type { NavParams, SectionId } from './nav';
import { WorkspaceDataProvider, useWorkspaceData } from './data';
import { InspectorContext, ProjectInspector } from './Inspector';
import { ActivityPanel } from './ActivityPanel';
import { CommandPalette } from './CommandPalette';
import type { Command } from './CommandPalette';
import { ProjectMenu, Sidebar } from './Sidebar';
import { useMenu } from '../components/Menu';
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

const SECTION_KEY = 'aqlynt.section';
const UI_KEY = 'aqlynt.ui';

interface UiPrefs {
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  activityOpen: boolean;
  activityHeight: number;
}

function readPrefs(): UiPrefs {
  const defaults: UiPrefs = {
    sidebarCollapsed: false,
    inspectorOpen: window.innerWidth >= 1280,
    activityOpen: false,
    activityHeight: 220,
  };
  try {
    const raw = readLocal(UI_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return defaults;
    const p = parsed as Record<string, unknown>;
    return {
      sidebarCollapsed: typeof p.sidebarCollapsed === 'boolean' ? p.sidebarCollapsed : defaults.sidebarCollapsed,
      inspectorOpen: typeof p.inspectorOpen === 'boolean' ? p.inspectorOpen : defaults.inspectorOpen,
      activityOpen: typeof p.activityOpen === 'boolean' ? p.activityOpen : defaults.activityOpen,
      activityHeight: typeof p.activityHeight === 'number' && p.activityHeight >= 120 ? p.activityHeight : defaults.activityHeight,
    };
  } catch {
    return defaults;
  }
}

function initialSection(): SectionId {
  const stored = readLocal(SECTION_KEY);
  if (stored === 'about') return 'settings';
  return isSectionId(stored) ? stored : 'overview';
}

export function Workspace() {
  return (
    <WorkspaceDataProvider>
      <WorkspaceShell />
    </WorkspaceDataProvider>
  );
}

function WorkspaceShell() {
  const app = useApp();
  const { projects, projectId, setProjectId, currentProject, reloadProjects, approvals, openApprovals, settings, updateSettings } = app;
  const { projectSessions, sessions, pendingChanges } = useWorkspaceData();
  const toast = useToast();
  const { run } = useRunner();
  const { dialog, confirm } = useConfirm();

  const [section, setSection] = useState<SectionId>(initialSection);
  const [params, setParams] = useState<NavParams>({});
  const [prefs, setPrefs] = useState<UiPrefs>(readPrefs);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [inspectorTarget, setInspectorTarget] = useState<HTMLElement | null>(null);
  const [claims, setClaims] = useState(0);
  const nonce = useRef(0);
  const crumbMenu = useMenu();

  const updatePrefs = useCallback((patch: Partial<UiPrefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      writeLocal(UI_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const navigate = useCallback((next: SectionId, nextParams: NavParams = {}) => {
    nonce.current += 1;
    setSection(next);
    setParams({ ...nextParams, nonce: nonce.current });
    writeLocal(SECTION_KEY, next);
  }, []);

  const nav = useMemo(() => ({ section, params, navigate }), [section, params, navigate]);

  const claim = useCallback(() => {
    setClaims((c) => c + 1);
    return () => setClaims((c) => c - 1);
  }, []);
  const inspectorCtx = useMemo(
    () => ({
      target: inspectorTarget,
      open: prefs.inspectorOpen,
      setOpen: (open: boolean) => updatePrefs({ inspectorOpen: open }),
      claim,
    }),
    [inspectorTarget, prefs.inspectorOpen, updatePrefs, claim],
  );

  const addProject = useCallback(
    () =>
      run('add-project', async () => {
        const path = await call('dialog.selectDirectory', { title: 'Select a project folder' });
        if (!path) return;
        const project = await call('projects.add', { path });
        await reloadProjects();
        setProjectId(project.id);
        toast('success', `Added ${project.name}. Agents can only act inside this folder, and only with your permission.`);
      }),
    [run, reloadProjects, setProjectId, toast],
  );

  const removeProject = useCallback(
    async (p: ProjectSummary) => {
      const ok = await confirm({
        title: `Remove “${p.name}” from AQLYNT?`,
        body: (
          <p>
            The project disappears from AQLYNT’s list. <strong>Files in {p.rootPath} are not touched.</strong> AQLYNT’s own
            records for it (ledger, snapshots, knowledge) are kept, so adding the folder again restores its history.
          </p>
        ),
        confirmLabel: 'Remove project',
        danger: true,
      });
      if (!ok) return;
      await run('remove-project', async () => {
        await call('projects.remove', { projectId: p.id });
        const list = await reloadProjects();
        setProjectId(list[0]?.id ?? null);
      });
    },
    [confirm, run, reloadProjects, setProjectId],
  );

  // ── Commands (palette) ──────────────────────────────────────────────────────────────
  const skills = useAsync(() => (paletteOpen ? call('skills.list', {}) : Promise.resolve(null)), [paletteOpen]);
  const agents = useAsync(() => (paletteOpen ? call('agents.list', {}) : Promise.resolve(null)), [paletteOpen]);

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [];
    const hasProject = projectId !== null;
    if (hasProject) {
      list.push({ id: 'new-session', group: 'Actions', label: 'Start a new session', hint: 'Give an agent a task', icon: 'plus', shortcut: 'mod+n', keywords: 'task agent prompt chat', run: () => navigate('sessions', { action: 'new-session' }) });
      if (pendingChanges) list.push({ id: 'review-changes', group: 'Actions', label: `Review ${pendingChanges} pending change${pendingChanges === 1 ? '' : 's'}`, icon: 'diff', run: () => navigate('changes') });
    }
    if (approvals.length > 0) list.push({ id: 'approvals', group: 'Actions', label: `Decide ${approvals.length} pending approval${approvals.length === 1 ? '' : 's'}`, icon: 'inbox', run: openApprovals });
    list.push({ id: 'add-project', group: 'Actions', label: 'Add project folder…', icon: 'folderPlus', keywords: 'open project folder', run: () => void addProject() });
    if (hasProject && currentProject) {
      list.push({
        id: 'reindex',
        group: 'Actions',
        label: 'Re-index this project',
        icon: 'refresh',
        keywords: 'scan index files',
        run: () => void run('reindex', () => call('projects.index', { projectId: currentProject.id }), 'Project re-indexed'),
      });
    }
    list.push({ id: 'add-provider', group: 'Actions', label: 'Connect a model provider…', icon: 'layers', keywords: 'api key anthropic openai ollama gemini', run: () => navigate('providers', { action: 'add-provider' }) });
    list.push({ id: 'approvals-view', group: 'Actions', label: 'Open approvals', icon: 'inbox', run: openApprovals });

    for (const item of ALL_NAV_ITEMS) {
      if (item.needsProject && !hasProject) continue;
      list.push({ id: `nav-${item.id}`, group: 'Go to', label: item.label, hint: item.description, icon: item.icon, shortcut: item.shortcut, keywords: item.description, run: () => navigate(item.id) });
    }
    list.push({ id: 'nav-about', group: 'Go to', label: 'About AQLYNT', hint: 'Version, system and data folders', icon: 'info', run: () => navigate('settings', { category: 'about' }) });

    for (const s of projectSessions.slice(0, 25)) {
      list.push({ id: `session-${s.id}`, group: 'Sessions', label: s.title, hint: `${s.agentName} · ${s.state}`, icon: 'sessions', keywords: `session ${s.agentName}`, run: () => navigate('sessions', { sessionId: s.id }) });
    }
    for (const p of projects) {
      if (p.id === projectId) continue;
      list.push({ id: `project-${p.id}`, group: 'Projects', label: `Switch to ${p.name}`, hint: p.rootPath, icon: 'folder', keywords: `project ${p.rootPath}`, run: () => setProjectId(p.id) });
    }
    if (hasProject) {
      for (const sk of skills.data?.skills ?? []) {
        list.push({ id: `skill-${sk.id}`, group: 'Skills', label: `Run skill: ${sk.name}`, hint: sk.description, icon: 'book', keywords: `skill ${sk.category}`, run: () => navigate('sessions', { skillId: sk.id, action: 'new-session' }) });
      }
    }
    for (const a of agents.data ?? []) {
      list.push({ id: `agent-${a.id}`, group: 'Agents', label: a.name, hint: `${runtimeLabel(a.runtime)} · ${a.enabled ? a.status.availability : 'disabled'}`, icon: 'cpu', keywords: `agent ${a.vendor ?? ''}`, run: () => navigate('agents') });
    }

    list.push({ id: 'toggle-sidebar', group: 'View', label: prefs.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar', icon: 'panelLeft', shortcut: 'mod+b', keywords: 'toggle show hide navigation', run: () => updatePrefs({ sidebarCollapsed: !prefs.sidebarCollapsed }) });
    list.push({ id: 'toggle-inspector', group: 'View', label: prefs.inspectorOpen ? 'Hide details panel' : 'Show details panel', icon: 'panelRight', shortcut: 'mod+i', keywords: 'toggle show hide inspector details', run: () => updatePrefs({ inspectorOpen: !prefs.inspectorOpen }) });
    list.push({ id: 'toggle-activity', group: 'View', label: prefs.activityOpen ? 'Hide activity panel' : 'Show activity panel', icon: 'panelBottom', shortcut: 'mod+j', keywords: 'toggle show hide log terminal output execution', run: () => updatePrefs({ activityOpen: !prefs.activityOpen }) });
    const themes: Array<{ id: 'dark' | 'light' | 'system'; label: string; icon: 'moon' | 'sun' | 'monitor' }> = [
      { id: 'dark', label: 'Theme: Dark', icon: 'moon' },
      { id: 'light', label: 'Theme: Light', icon: 'sun' },
      { id: 'system', label: 'Theme: Follow system', icon: 'monitor' },
    ];
    for (const t of themes) {
      list.push({ id: `theme-${t.id}`, group: 'Theme', label: t.label, hint: settings.theme === t.id ? 'current' : undefined, icon: t.icon, keywords: 'appearance color mode', run: () => void updateSettings({ theme: t.id }) });
    }
    return list;
  }, [projectId, currentProject, pendingChanges, approvals.length, openApprovals, addProject, run, navigate, projectSessions, projects, setProjectId, skills.data, agents.data, prefs, updatePrefs, settings.theme, updateSettings]);

  // ── Keyboard shortcuts ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesShortcut(e, 'mod+k') || matchesShortcut(e, 'mod+shift+p')) {
        if (document.querySelector('.modal-overlay')) return;
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (paletteOpen || document.querySelector('.modal-overlay')) return;
      const bindings: Array<[string, () => void]> = [
        ['mod+b', () => updatePrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })],
        ['mod+i', () => updatePrefs({ inspectorOpen: !prefs.inspectorOpen })],
        ['mod+j', () => updatePrefs({ activityOpen: !prefs.activityOpen })],
        ['mod+,', () => navigate('settings')],
        ['mod+n', () => projectId && navigate('sessions', { action: 'new-session' })],
      ];
      for (const item of ALL_NAV_ITEMS) {
        if (item.shortcut && item.id !== 'settings') bindings.push([item.shortcut, () => (!item.needsProject || projectId) && navigate(item.id)]);
      }
      for (const [keys, fn] of bindings) {
        if (matchesShortcut(e, keys)) {
          e.preventDefault();
          fn();
          return;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, prefs, updatePrefs, navigate, projectId]);

  // ── Section rendering ──────────────────────────────────────────────────────────────
  const item = navItem(section);
  const needsProject = item.needsProject && !projectId;

  const renderSection = () => {
    if (needsProject)
      return (
        <NoProject
          action={
            <Button variant="primary" icon="folderPlus" onClick={() => void addProject()}>
              Add project folder
            </Button>
          }
        />
      );
    const pid = projectId ?? '';
    switch (section) {
      case 'overview':
        return <OverviewSection projectId={pid} />;
      case 'sessions':
        return <SessionsSection projectId={pid} />;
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
      default:
        return null;
    }
  };

  const fill = item.layout === 'fill' && !needsProject;
  const working = projectSessions.filter((s) => s.state === 'busy');
  const remoteNames = Array.from(
    new Set(sessions.filter((s) => s.remote && s.state !== 'closed' && (projectId === null || s.projectId === projectId)).map((s) => s.agentName)),
  );
  const group = NAV_GROUPS.find((g) => g.items.some((i) => i.id === section))?.title ?? (section === SETTINGS_ITEM.id ? 'Application' : '');

  return (
    <NavContext.Provider value={nav}>
      <InspectorContext.Provider value={inspectorCtx}>
        <div className={`shell${prefs.sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
          <Sidebar
            collapsed={prefs.sidebarCollapsed}
            onToggleCollapsed={() => updatePrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })}
            onAddProject={() => void addProject()}
            onRemoveProject={(p) => void removeProject(p)}
          />
          <div className="main-col">
            <header className="app-header">
              <nav className="crumbs" aria-label="Location">
                {item.needsProject || section === 'overview' ? (
                  <>
                    <button
                      ref={crumbMenu.anchorRef}
                      type="button"
                      className="crumb"
                      onClick={crumbMenu.toggle}
                      aria-haspopup="menu"
                      aria-expanded={crumbMenu.open}
                    >
                      {currentProject?.name ?? 'No project'}
                    </button>
                    <ProjectMenu anchorRef={crumbMenu.anchorRef} open={crumbMenu.open} onClose={crumbMenu.close} onAdd={() => void addProject()} onRemove={(p) => void removeProject(p)} />
                  </>
                ) : (
                  <span className="crumb">{group}</span>
                )}
                <Icon name="chevronRight" size={13} className="crumb-sep" />
                <span className="crumb current" aria-current="page">
                  {item.label}
                </span>
              </nav>

              <div className="header-actions">
                {working.length > 0 ? (
                  <Tooltip label={working.map((s) => `${s.agentName}: ${s.title}`).join(' · ')}>
                    <button type="button" className="header-pill" onClick={() => navigate('sessions', { sessionId: working[0]?.id })}>
                      <span className="dot tone-accent pulse" aria-hidden="true" />
                      {working.length === 1 ? `${working[0]?.agentName ?? 'Agent'} working` : `${working.length} agents working`}
                    </button>
                  </Tooltip>
                ) : null}
                {remoteNames.length > 0 ? (
                  <Tooltip label="Prompts and project content you share in these sessions leave this machine">
                    <span className="header-pill remote" role="status">
                      <Icon name="globe" size={13} />
                      <span className="truncate">Remote: {remoteNames.join(', ')}</span>
                    </span>
                  </Tooltip>
                ) : (
                  <Tooltip label="No remote session is active for this project — nothing is being sent off this machine">
                    <span className="header-pill" role="status">
                      <Icon name="lock" size={13} />
                      Local
                    </span>
                  </Tooltip>
                )}
                <button type="button" className="palette-trigger" onClick={() => setPaletteOpen(true)} aria-label="Open command palette">
                  <Icon name="search" size={14} />
                  <span className="grow">Search or run a command</span>
                  <Kbd keys="mod+k" />
                </button>
                <span className="header-sep" />
                <Tooltip label={approvals.length > 0 ? `${approvals.length} waiting for your decision` : 'Approvals — nothing waiting'}>
                  <button
                    type="button"
                    className={`btn ghost sm${approvals.length > 0 ? '' : ' icon-only'}`}
                    onClick={openApprovals}
                    aria-label={`Approvals, ${approvals.length} pending`}
                    style={approvals.length > 0 ? { color: 'var(--warning)' } : undefined}
                  >
                    <Icon name="inbox" size={15} />
                    {approvals.length > 0 ? <span className="count-badge attention">{approvals.length}</span> : null}
                  </button>
                </Tooltip>
                <Tooltip label={prefs.activityOpen ? 'Hide activity' : 'Show activity'} shortcut="mod+j">
                  <button
                    type="button"
                    className="btn ghost sm icon-only"
                    aria-pressed={prefs.activityOpen}
                    aria-label="Activity panel"
                    onClick={() => updatePrefs({ activityOpen: !prefs.activityOpen })}
                  >
                    <Icon name="panelBottom" size={15} />
                  </button>
                </Tooltip>
                <Tooltip label={prefs.inspectorOpen ? 'Hide details' : 'Show details'} shortcut="mod+i">
                  <button
                    type="button"
                    className="btn ghost sm icon-only"
                    aria-pressed={prefs.inspectorOpen}
                    aria-label="Details panel"
                    onClick={() => updatePrefs({ inspectorOpen: !prefs.inspectorOpen })}
                  >
                    <Icon name="panelRight" size={15} />
                  </button>
                </Tooltip>
              </div>
            </header>

            <div className="workspace-body">
              <div className="workspace-center">
                <main className={fill ? 'content fill' : 'content page'} id="main-content">
                  <ErrorBoundary key={`${section}:${projectId ?? ''}`} label="This view">
                    {fill ? renderSection() : <div className="page-inner">{renderSection()}</div>}
                  </ErrorBoundary>
                </main>
                {prefs.activityOpen ? (
                  <ActivityPanel
                    projectId={projectId}
                    height={prefs.activityHeight}
                    onResize={(h) => updatePrefs({ activityHeight: h })}
                    onClose={() => updatePrefs({ activityOpen: false })}
                  />
                ) : null}
              </div>
              {prefs.inspectorOpen ? (
                <aside className="inspector" aria-label="Details">
                  <div ref={setInspectorTarget} style={{ display: claims > 0 ? 'contents' : 'none' }} />
                  {claims === 0 ? <ProjectInspector /> : null}
                </aside>
              ) : null}
            </div>
          </div>
        </div>
        <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
        {dialog}
      </InspectorContext.Provider>
    </NavContext.Provider>
  );
}
