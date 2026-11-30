import { createContext, useContext } from 'react';

export type SectionId =
  | 'overview'
  | 'sessions'
  | 'changes'
  | 'checkpoints'
  | 'ledger'
  | 'knowledge'
  | 'skills'
  | 'routing'
  | 'orchestration'
  | 'agents'
  | 'tools'
  | 'providers'
  | 'mcp'
  | 'permissions'
  | 'settings'
  | 'about';

export interface NavParams {
  skillId?: string;
  sessionId?: string;
  taskId?: string;
}

export interface NavContextValue {
  section: SectionId;
  params: NavParams;
  navigate: (section: SectionId, params?: NavParams) => void;
}

export const NavContext = createContext<NavContextValue>({
  section: 'overview',
  params: {},
  navigate: () => undefined,
});

export function useNav(): NavContextValue {
  return useContext(NavContext);
}

export interface NavItem {
  id: SectionId;
  label: string;
  needsProject: boolean;
}

export const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Project',
    items: [
      { id: 'overview', label: 'Overview', needsProject: true },
      { id: 'sessions', label: 'Sessions', needsProject: true },
      { id: 'changes', label: 'Changes', needsProject: true },
      { id: 'checkpoints', label: 'Checkpoints', needsProject: true },
      { id: 'ledger', label: 'Ledger', needsProject: true },
      { id: 'knowledge', label: 'Knowledge', needsProject: true },
    ],
  },
  {
    title: 'Agents',
    items: [
      { id: 'routing', label: 'Routing', needsProject: true },
      { id: 'orchestration', label: 'Orchestration', needsProject: true },
      { id: 'agents', label: 'Agents', needsProject: false },
      { id: 'skills', label: 'Skills', needsProject: false },
    ],
  },
  {
    title: 'Platform',
    items: [
      { id: 'providers', label: 'Providers', needsProject: false },
      { id: 'mcp', label: 'MCP', needsProject: false },
      { id: 'tools', label: 'Tools & Integrations', needsProject: false },
      { id: 'permissions', label: 'Permissions', needsProject: true },
    ],
  },
  {
    title: 'Application',
    items: [
      { id: 'settings', label: 'Settings', needsProject: false },
      { id: 'about', label: 'About & Updates', needsProject: false },
    ],
  },
];
