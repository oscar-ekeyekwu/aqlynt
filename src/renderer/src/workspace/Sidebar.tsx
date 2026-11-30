import type { RefObject } from 'react';
import type { ProjectSummary } from '../../../shared/models';
import { Brand, Icon } from '../components/Icon';
import { Tooltip } from '../components/Tooltip';
import { Menu, MenuItem, MenuLabel, MenuSeparator, useMenu } from '../components/Menu';
import { useApp } from '../state';
import { NAV_GROUPS, SETTINGS_ITEM, useNav } from './nav';
import type { NavItem } from './nav';
import { useWorkspaceData } from './data';

function initials(name: string): string {
  const parts = name.replace(/[-_.]/g, ' ').trim().split(/\s+/);
  const first = parts[0]?.[0] ?? '?';
  const second = parts.length > 1 ? (parts[1]?.[0] ?? '') : (parts[0]?.[1] ?? '');
  return `${first}${second}`;
}

function shortPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path;
}

export function ProjectMenu({
  anchorRef,
  open,
  onClose,
  onAdd,
  onRemove,
  placement = 'bottom-start',
}: {
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  onAdd: () => void;
  onRemove: (p: ProjectSummary) => void;
  placement?: 'bottom-start' | 'right-start';
}) {
  const { projects, projectId, setProjectId, currentProject } = useApp();
  return (
    <Menu anchorRef={anchorRef} open={open} onClose={onClose} label="Projects" placement={placement} minWidth={280}>
      <MenuLabel>Projects</MenuLabel>
      {projects.length === 0 ? <div className="menu-label subtle" style={{ textTransform: 'none', letterSpacing: 0 }}>No projects yet</div> : null}
      {projects.map((p) => (
        <MenuItem key={p.id} checked={p.id === projectId} onSelect={() => setProjectId(p.id)} sub={<span className="mono">{p.rootPath}</span>}>
          {p.name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem icon="folderPlus" onSelect={onAdd}>
        Add project folder…
      </MenuItem>
      {currentProject ? (
        <MenuItem icon="x" onSelect={() => onRemove(currentProject)} sub="Your files are not touched">
          Remove “{currentProject.name}” from AQLYNT
        </MenuItem>
      ) : null}
    </Menu>
  );
}

export function Sidebar({
  collapsed,
  onToggleCollapsed,
  onAddProject,
  onRemoveProject,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onAddProject: () => void;
  onRemoveProject: (p: ProjectSummary) => void;
}) {
  const { currentProject, projectId } = useApp();
  const { section, navigate } = useNav();
  const { projectSessions, pendingChanges } = useWorkspaceData();
  const menu = useMenu();

  const working = projectSessions.filter((s) => s.state === 'busy').length;

  const badgeFor = (item: NavItem) => {
    if (item.id === 'sessions' && working > 0)
      return (
        <span className="count-badge accent" aria-label={`${working} working`}>
          {working}
        </span>
      );
    if (item.id === 'changes' && pendingChanges)
      return (
        <span className="count-badge attention" aria-label={`${pendingChanges} awaiting review`}>
          {pendingChanges}
        </span>
      );
    return null;
  };

  const renderItem = (item: NavItem) => {
    const disabled = item.needsProject && !projectId;
    const active = section === item.id;
    const button = (
      <button
        key={item.id}
        type="button"
        className={`sb-item${active ? ' active' : ''}`}
        aria-current={active ? 'page' : undefined}
        aria-label={collapsed ? item.label : undefined}
        onClick={() => navigate(item.id)}
        disabled={disabled}
      >
        <Icon name={item.icon} size={16} />
        <span className="sb-item-label">{item.label}</span>
        {badgeFor(item)}
      </button>
    );
    return (
      <Tooltip
        key={item.id}
        side="right"
        label={
          collapsed ? (
            <span>
              <strong>{item.label}</strong>
              <span className="muted"> — {disabled ? 'add a project first' : item.description}</span>
            </span>
          ) : disabled ? (
            'Add a project first'
          ) : (
            item.description
          )
        }
        shortcut={item.shortcut}
      >
        {button}
      </Tooltip>
    );
  };

  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <div className="sb-top">
        {collapsed ? (
          <Tooltip label="Expand sidebar" shortcut="mod+b" side="right">
            <button type="button" className="btn ghost sm icon-only" style={{ padding: 0, width: 28, height: 28 }} onClick={onToggleCollapsed} aria-label="Expand sidebar">
              <Brand showWord={false} />
            </button>
          </Tooltip>
        ) : (
          <>
            <Brand />
            <Tooltip label="Collapse sidebar" shortcut="mod+b" side="right">
              <button type="button" className="btn ghost sm icon-only sb-collapse" onClick={onToggleCollapsed} aria-label="Collapse sidebar">
                <Icon name="panelLeft" size={15} />
              </button>
            </Tooltip>
          </>
        )}
      </div>

      <Tooltip label={currentProject ? `${currentProject.name} — switch project` : 'Add a project'} side="right" disabled={!collapsed}>
        <button
          ref={menu.anchorRef}
          type="button"
          className="sb-project"
          onClick={menu.toggle}
          aria-haspopup="menu"
          aria-expanded={menu.open}
          aria-label={currentProject ? `Project: ${currentProject.name}. Switch project` : 'No project. Add a project'}
        >
          <span className="sb-project-mono" aria-hidden="true">
            {currentProject ? initials(currentProject.name) : <Icon name="plus" size={14} />}
          </span>
          <span className="sb-project-text">
            <span className="sb-project-name truncate">{currentProject?.name ?? 'No project'}</span>
            <span className="sb-project-path truncate">{currentProject ? shortPath(currentProject.rootPath) : 'Add a folder to begin'}</span>
          </span>
          <Icon name="chevronsUpDown" size={14} />
        </button>
      </Tooltip>
      <ProjectMenu
        anchorRef={menu.anchorRef}
        open={menu.open}
        onClose={menu.close}
        onAdd={onAddProject}
        onRemove={onRemoveProject}
        placement={collapsed ? 'right-start' : 'bottom-start'}
      />

      <nav className="sb-nav" aria-label="Sections">
        {NAV_GROUPS.map((group) => (
          <div className="sb-group" key={group.title} role="group" aria-label={group.title}>
            <div className="sb-group-title eyebrow">{group.title}</div>
            {group.items.map(renderItem)}
          </div>
        ))}
      </nav>

      <div className="sb-footer">{renderItem(SETTINGS_ITEM)}</div>
    </aside>
  );
}
