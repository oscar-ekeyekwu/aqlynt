import { createContext, useContext } from 'react';
import type {
  AppInfo,
  ApprovalRequestDTO,
  OnboardingState,
  ProjectSummary,
  SettingsDTO,
} from '../../shared/models';

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export interface AppContextValue {
  info: AppInfo;
  settings: SettingsDTO;
  updateSettings: (patch: DeepPartial<SettingsDTO>) => Promise<SettingsDTO | undefined>;
  onboarding: OnboardingState;
  setOnboarding: (state: OnboardingState) => void;
  projects: ProjectSummary[];
  reloadProjects: () => Promise<ProjectSummary[]>;
  projectId: string | null;
  setProjectId: (id: string | null) => void;
  currentProject: ProjectSummary | null;
  approvals: ApprovalRequestDTO[];
  refreshApprovals: () => void;
  openApprovals: () => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppContext.Provider>');
  return ctx;
}

/** The theme last applied, so the launch screen can paint in it before settings arrive. */
export const RESOLVED_THEME_KEY = 'aqlynt.resolvedTheme';

export function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable; these values are conveniences only.
  }
}
