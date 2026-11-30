import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  AppInfo,
  ApprovalRequestDTO,
  OnboardingState,
  ProjectSummary,
  SettingsDTO,
} from '../../shared/models';
import { bridgeAvailable, call, errorMessage, useEvent } from './api';
import { AppContext, RESOLVED_THEME_KEY, readLocal, writeLocal } from './state';
import type { AppContextValue, DeepPartial } from './state';
import { ToastProvider, useToast } from './toast';
import { LaunchScreen, LAUNCH_MS } from './components/LaunchScreen';
import { ErrorBanner } from './components/ErrorBanner';
import { Onboarding } from './onboarding/Onboarding';
import { Workspace } from './workspace/Workspace';
import { ApprovalCenter } from './workspace/ApprovalCenter';

interface BootData {
  info: AppInfo;
  onboarding: OnboardingState;
  settings: SettingsDTO;
  projects: ProjectSummary[];
  approvals: ApprovalRequestDTO[];
}

const PROJECT_KEY = 'aqlynt.currentProject';

function useResolvedTheme(theme: SettingsDTO['theme'] | undefined): void {
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = theme === 'dark' || (theme !== 'light' && media.matches) ? 'dark' : 'light';
      root.setAttribute('data-theme', resolved);
      // Remembered so the next launch screen paints in the right theme before settings load.
      writeLocal(RESOLVED_THEME_KEY, resolved);
    };
    apply();
    if (theme === 'system' || theme === undefined) {
      media.addEventListener('change', apply);
      return () => media.removeEventListener('change', apply);
    }
    return undefined;
  }, [theme]);
}

export function App() {
  return (
    <ToastProvider>
      <AppRoot />
    </ToastProvider>
  );
}

function AppRoot() {
  const toast = useToast();
  const [boot, setBoot] = useState<BootData | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [projectId, setProjectIdState] = useState<string | null>(readLocal(PROJECT_KEY));
  const [approvalsOpen, setApprovalsOpen] = useState(false);

  useResolvedTheme(boot?.settings.theme);

  useEffect(() => {
    let cancelled = false;
    if (!bridgeAvailable()) {
      setBootError('The secure bridge to the AQLYNT core is not available. Please restart AQLYNT.');
      return undefined;
    }
    setBootError(null);
    Promise.all([
      call('app.info', {}),
      call('onboarding.get', {}),
      call('settings.get', {}),
      call('projects.list', {}),
      call('approvals.list', {}),
    ]).then(
      ([info, onboarding, settings, projects, approvals]) => {
        if (cancelled) return;
        setBoot({ info, onboarding, settings, projects, approvals });
      },
      (err: unknown) => {
        if (!cancelled) setBootError(errorMessage(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Keep the selected project valid.
  useEffect(() => {
    if (!boot) return;
    const exists = projectId !== null && boot.projects.some((p) => p.id === projectId);
    if (!exists) {
      const next = boot.projects[0]?.id ?? null;
      setProjectIdState(next);
      writeLocal(PROJECT_KEY, next);
    }
  }, [boot, projectId]);

  useEvent('approvals.changed', (approvals) => {
    setBoot((b) => (b ? { ...b, approvals } : b));
  });

  const setProjectId = useCallback((id: string | null) => {
    setProjectIdState(id);
    writeLocal(PROJECT_KEY, id);
  }, []);

  const reloadProjects = useCallback(async () => {
    const projects = await call('projects.list', {});
    setBoot((b) => (b ? { ...b, projects } : b));
    return projects;
  }, []);

  const updateSettings = useCallback(
    async (patch: DeepPartial<SettingsDTO>) => {
      try {
        const settings = await call('settings.update', { patch: patch as Record<string, unknown> });
        setBoot((b) => (b ? { ...b, settings } : b));
        return settings;
      } catch (err) {
        toast('error', errorMessage(err));
        return undefined;
      }
    },
    [toast],
  );

  const setOnboarding = useCallback((onboarding: OnboardingState) => {
    setBoot((b) => (b ? { ...b, onboarding } : b));
  }, []);

  const refreshApprovals = useCallback(() => {
    call('approvals.list', {}).then(
      (approvals) => setBoot((b) => (b ? { ...b, approvals } : b)),
      (err: unknown) => toast('error', errorMessage(err)),
    );
  }, [toast]);

  const ctx = useMemo<AppContextValue | null>(() => {
    if (!boot) return null;
    return {
      info: boot.info,
      settings: boot.settings,
      updateSettings,
      onboarding: boot.onboarding,
      setOnboarding,
      projects: boot.projects,
      reloadProjects,
      projectId,
      setProjectId,
      currentProject: boot.projects.find((p) => p.id === projectId) ?? null,
      approvals: boot.approvals,
      refreshApprovals,
      openApprovals: () => setApprovalsOpen(true),
    };
  }, [boot, updateSettings, setOnboarding, reloadProjects, projectId, setProjectId, refreshApprovals]);

  // The launch sequence plays once; the workspace appears when it has finished and start-up is
  // done, whichever comes later. With reduced motion nothing waits on the animation.
  const [introDone, setIntroDone] = useState(prefersReducedMotion);
  const [launchGone, setLaunchGone] = useState(false);
  const ready = introDone && (ctx !== null || bootError !== null);
  useEffect(() => {
    if (introDone) return undefined;
    const timer = window.setTimeout(() => setIntroDone(true), LAUNCH_MS);
    return () => window.clearTimeout(timer);
  }, [introDone]);
  useEffect(() => {
    if (!ready || launchGone) return undefined;
    const timer = window.setTimeout(() => setLaunchGone(true), prefersReducedMotion() ? 0 : 300);
    return () => window.clearTimeout(timer);
  }, [ready, launchGone]);

  let content: ReactNode = null;
  if (ready && bootError) {
    content = (
      <div className="center-screen" style={{ padding: 24 }}>
        <div style={{ maxWidth: 560, width: '100%' }}>
          <ErrorBanner title="AQLYNT could not start its workspace" message={bootError} onRetry={() => setAttempt((a) => a + 1)} />
        </div>
      </div>
    );
  } else if (ready && ctx) {
    content = (
      <AppContext.Provider value={ctx}>
        {ctx.onboarding.completedAt ? <Workspace /> : <Onboarding />}
        <ApprovalCenter viewOpen={approvalsOpen} onCloseView={() => setApprovalsOpen(false)} />
      </AppContext.Provider>
    );
  }

  // The launch screen keeps its place in the tree so it can fade out over the workspace.
  return (
    <>
      {content}
      {launchGone ? null : <LaunchScreen status="Starting AQLYNT…" leaving={ready} />}
    </>
  );
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
