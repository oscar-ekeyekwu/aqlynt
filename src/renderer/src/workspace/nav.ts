import { createContext, useContext } from 'react';
import type { IconName } from '../components/Icon';

export type SectionId =
  | 'overview'
  | 'sessions'
  | 'changes'
  | 'checkpoints'
  | 'ledger'
  | 'knowledge'
  | 'permissions'
  | 'agents'
  | 'skills'
  | 'orchestration'
  | 'routing'
  | 'providers'
  | 'mcp'
  | 'tools'
  | 'settings';

export type SettingsCategory = 'general' | 'appearance' | 'privacy' | 'execution' | 'updates' | 'about';

export interface NavParams {
  skillId?: string;
  sessionId?: string;
  taskId?: string;
  /** One-shot intent for the destination view, e.g. open the "new session" dialog. */
  action?: 'new-session' | 'add-provider' | 'add-agent';
  category?: SettingsCategory;
  /** Changes on every navigation so a view can react to repeated intents. */
  nonce?: number;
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
  icon: IconName;
  needsProject: boolean;
  /** `fill` views manage their own panes and scrolling; `page` views scroll as a document. */
  layout: 'page' | 'fill';
  /** One plain sentence: what this view is for. Shown in tooltips and the command palette. */
  description: string;
  shortcut?: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Project',
    items: [
      {
        id: 'overview',
        label: 'Overview',
        icon: 'home',
        needsProject: true,
        layout: 'page',
        description: 'Project home: status, recent sessions and next steps',
        shortcut: 'mod+1',
      },
      {
        id: 'sessions',
        label: 'Sessions',
        icon: 'sessions',
        needsProject: true,
        layout: 'fill',
        description: 'Give an agent a task and follow its work step by step',
        shortcut: 'mod+2',
      },
      {
        id: 'changes',
        label: 'Changes',
        icon: 'diff',
        needsProject: true,
        layout: 'fill',
        description: 'Review file changes agents propose — apply, reject or revert',
        shortcut: 'mod+3',
      },
      {
        id: 'checkpoints',
        label: 'Checkpoints',
        icon: 'flag',
        needsProject: true,
        layout: 'page',
        description: 'Snapshots of your working tree you can restore',
        shortcut: 'mod+4',
      },
      {
        id: 'ledger',
        label: 'Ledger',
        icon: 'ledger',
        needsProject: true,
        layout: 'page',
        description: 'Tamper-evident record of what agents did through AQLYNT',
        shortcut: 'mod+5',
      },
      {
        id: 'knowledge',
        label: 'Knowledge',
        icon: 'graph',
        needsProject: true,
        layout: 'page',
        description: 'What AQLYNT has learned about this codebase',
      },
      {
        id: 'permissions',
        label: 'Permissions',
        icon: 'shield',
        needsProject: true,
        layout: 'page',
        description: 'What agents may do here without asking you first',
      },
    ],
  },
  {
    title: 'Agents',
    items: [
      {
        id: 'agents',
        label: 'Agents',
        icon: 'cpu',
        needsProject: false,
        layout: 'page',
        description: 'Coding agents AQLYNT can run: external (ACP) and native',
      },
      {
        id: 'skills',
        label: 'Skills',
        icon: 'book',
        needsProject: false,
        layout: 'page',
        description: 'Reusable engineering playbooks you can run in a session',
      },
      {
        id: 'orchestration',
        label: 'Orchestration',
        icon: 'fork',
        needsProject: true,
        layout: 'page',
        description: 'Run several agents on one task and compare the results',
      },
      {
        id: 'routing',
        label: 'Routing',
        icon: 'route',
        needsProject: true,
        layout: 'page',
        description: 'Get a recommendation for which agent suits a task',
      },
    ],
  },
  {
    title: 'Integrations',
    items: [
      {
        id: 'providers',
        label: 'Model providers',
        icon: 'layers',
        needsProject: false,
        layout: 'page',
        description: 'Model APIs (Anthropic, OpenAI, Ollama…) for native agents',
      },
      {
        id: 'mcp',
        label: 'MCP',
        icon: 'plug',
        needsProject: false,
        layout: 'page',
        description: 'The controlled tools agents use, and extra MCP servers',
      },
      {
        id: 'tools',
        label: 'Toolchain',
        icon: 'package',
        needsProject: false,
        layout: 'page',
        description: 'Git, test runners, build systems and other detected tools',
      },
    ],
  },
];

export const SETTINGS_ITEM: NavItem = {
  id: 'settings',
  label: 'Settings',
  icon: 'sliders',
  needsProject: false,
  layout: 'page',
  description: 'Appearance, privacy, execution limits, updates and app info',
  shortcut: 'mod+,',
};

export const ALL_NAV_ITEMS: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_ITEM];

export function navItem(id: SectionId): NavItem {
  return ALL_NAV_ITEMS.find((i) => i.id === id) ?? SETTINGS_ITEM;
}

export function isSectionId(value: string | null): value is SectionId {
  return value !== null && ALL_NAV_ITEMS.some((i) => i.id === value);
}
