import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ONBOARDING_STEPS } from '../../../shared/models';
import type { OnboardingStep, OnboardingStepStatus } from '../../../shared/models';
import { call, errorMessage, useAsync } from '../api';
import { useApp } from '../state';
import { useRunner, useToast } from '../toast';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Checkbox } from '../components/Field';
import { ProviderManager } from '../sections/Providers';
import { AgentList } from '../sections/Agents';
import { McpPanel } from '../sections/Mcp';
import { PermissionsEditor } from '../sections/Permissions';
import { SecuritySettings } from '../sections/Settings';

const STEP_META: Record<OnboardingStep, { title: string; optional: boolean }> = {
  welcome: { title: 'Welcome', optional: false },
  project: { title: 'Project folder', optional: true },
  providers: { title: 'Model providers', optional: true },
  agents: { title: 'Agents', optional: true },
  mcp: { title: 'MCP integration', optional: true },
  permissions: { title: 'Project permissions', optional: true },
  security: { title: 'Execution security', optional: true },
  workspace: { title: 'Enter workspace', optional: false },
};

export function Onboarding() {
  const { onboarding, setOnboarding } = useApp();
  const toast = useToast();
  const initial = useMemo(() => {
    const idx = ONBOARDING_STEPS.findIndex((s) => onboarding.steps[s] === 'pending');
    return idx < 0 ? ONBOARDING_STEPS.length - 1 : idx;
    // Only on first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [index, setIndex] = useState(initial);
  const [busy, setBusy] = useState(false);
  const step = ONBOARDING_STEPS[index] ?? 'welcome';
  const meta = STEP_META[step];
  const isLast = index === ONBOARDING_STEPS.length - 1;

  const mark = async (s: OnboardingStep, status: OnboardingStepStatus) => {
    const next = await call('onboarding.update', { step: s, status });
    setOnboarding(next);
    return next;
  };

  const advance = async (status: OnboardingStepStatus) => {
    setBusy(true);
    try {
      await mark(step, status);
      if (isLast) {
        setOnboarding(await call('onboarding.finish', {}));
      } else {
        setIndex((i) => Math.min(i + 1, ONBOARDING_STEPS.length - 1));
      }
    } catch (err) {
      toast('error', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const skipAll = async () => {
    setBusy(true);
    try {
      for (const s of ONBOARDING_STEPS) {
        if (onboarding.steps[s] === 'pending') await mark(s, STEP_META[s].optional ? 'skipped' : 'completed');
      }
      setOnboarding(await call('onboarding.finish', {}));
    } catch (err) {
      toast('error', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="onboarding">
      <nav className="onboarding-steps" aria-label="Setup steps">
        <div className="sidebar-brand" style={{ padding: '0 6px 14px' }}>
          <span className="brand-mark" aria-hidden="true">
            A
          </span>
          Aqlynt setup
        </div>
        {ONBOARDING_STEPS.map((s, i) => {
          const status = onboarding.steps[s];
          return (
            <button
              key={s}
              type="button"
              className={`onboarding-step ${i === index ? 'current' : ''}`}
              aria-current={i === index ? 'step' : undefined}
              onClick={() => setIndex(i)}
            >
              <span className={`step-dot ${status}`} aria-hidden="true">
                {status === 'completed' ? '✓' : i + 1}
              </span>
              <span className="grow">{STEP_META[s].title}</span>
              {status === 'skipped' ? <span className="subtle">skipped</span> : null}
            </button>
          );
        })}
        <div className="grow" />
        <p className="subtle" style={{ padding: '0 6px' }}>
          Optional steps can be skipped and completed later from the workspace.
        </p>
      </nav>
      <div className="onboarding-main">
        <div className="onboarding-body">
          <div className="inner stack">
            <div>
              <span className="subtle">
                Step {index + 1} of {ONBOARDING_STEPS.length}
                {meta.optional ? ' · optional' : ''}
              </span>
              <div className="progress" style={{ marginTop: 6 }} aria-hidden="true">
                <span style={{ width: `${((index + 1) / ONBOARDING_STEPS.length) * 100}%` }} />
              </div>
            </div>
            <StepContent step={step} onSkipAll={() => void skipAll()} skipBusy={busy} />
          </div>
        </div>
        <footer className="onboarding-footer">
          <Button onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0 || busy}>
            Back
          </Button>
          <div className="row">
            {meta.optional ? (
              <Button variant="ghost" onClick={() => void advance('skipped')} disabled={busy}>
                Skip for now
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => void advance('completed')} busy={busy}>
              {isLast ? 'Enter workspace' : step === 'welcome' ? 'Get started' : 'Continue'}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function StepContent({ step, onSkipAll, skipBusy }: { step: OnboardingStep; onSkipAll: () => void; skipBusy: boolean }) {
  switch (step) {
    case 'welcome':
      return <WelcomeStep onSkipAll={onSkipAll} skipBusy={skipBusy} />;
    case 'project':
      return <ProjectStep />;
    case 'providers':
      return (
        <StepFrame
          title="Connect model providers"
          intro="Providers power Aqlynt-native agents. They are optional: ACP agents such as coding CLIs bring their own model access. Local providers (e.g. Ollama) keep everything on this machine."
        >
          <ProviderManager />
        </StepFrame>
      );
    case 'agents':
      return (
        <StepFrame
          title="Discover agents"
          intro="Aqlynt detects coding agents that speak the Agent Client Protocol. Agents that are not installed show how to install them — Aqlynt never installs third-party software without your approval."
        >
          <AgentList compact />
        </StepFrame>
      );
    case 'mcp':
      return (
        <StepFrame
          title="MCP integration"
          intro="Aqlynt's MCP server gives agents controlled engineering tools: project inspection, search, Git, navigation, tests, builds and approved file changes. Each tool is permission-checked and audited."
        >
          <McpPanel compact />
        </StepFrame>
      );
    case 'permissions':
      return <PermissionsStep />;
    case 'security':
      return (
        <StepFrame title="Execution security" intro="Choose how commands run, when checkpoints are taken, and what may leave this machine.">
          <SecuritySettings />
        </StepFrame>
      );
    case 'workspace':
      return <SummaryStep />;
    default:
      return null;
  }
}

function StepFrame({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="stack">
      <div>
        <h1>{title}</h1>
        <p className="muted">{intro}</p>
      </div>
      {children}
    </div>
  );
}

function WelcomeStep({ onSkipAll, skipBusy }: { onSkipAll: () => void; skipBusy: boolean }) {
  const { info } = useApp();
  return (
    <div className="stack">
      <div>
        <h1>Welcome to Aqlynt</h1>
        <p className="muted">
          An agent-first engineering environment. Bring the coding agents and models you prefer; Aqlynt gives them controlled
          tools, keeps a verifiable record of everything they do, and makes every change reversible.
        </p>
      </div>
      <div className="feature-list">
        <div className="card tight">
          <strong>Agent-first</strong>
          <p className="small muted">Drive ACP agents and Aqlynt-native agents side by side, with routing based on measured results.</p>
        </div>
        <div className="card tight">
          <strong>Local-first</strong>
          <p className="small muted">
            Indexing, project memory, Git and tools run on this machine. Nothing leaves it unless you use a remote provider or agent —
            and Aqlynt tells you when that happens.
          </p>
        </div>
        <div className="card tight">
          <strong>You stay in control</strong>
          <p className="small muted">Granular permissions, explicit approvals, checkpoints and one-click revert for every applied change.</p>
        </div>
        <div className="card tight">
          <strong>No telemetry</strong>
          <p className="small muted">Aqlynt does not collect usage data. Credentials are protected by your operating system.</p>
        </div>
      </div>
      {!info.credentialStorage.available ? (
        <Banner tone="warning" title="Secure credential storage is unavailable">
          You can still use local providers and ACP agents. Saving API keys requires the OS credential store ({info.credentialStorage.backend}).
        </Banner>
      ) : null}
      <div className="row">
        <span className="muted small">Prefer to explore first?</span>
        <Button variant="ghost" onClick={onSkipAll} busy={skipBusy}>
          Skip setup — configure later
        </Button>
      </div>
    </div>
  );
}

function ProjectStep() {
  const { projects, reloadProjects, setProjectId, projectId } = useApp();
  const toast = useToast();
  const [trusted, setTrusted] = useState(false);
  const { busy, run } = useRunner();

  const add = () =>
    run('add', async () => {
      const path = await call('dialog.selectDirectory', { title: 'Select a project folder' });
      if (!path) return;
      const project = await call('projects.add', { path, trusted });
      await reloadProjects();
      setProjectId(project.id);
      toast('success', `Added ${project.name}`);
    });

  const toggleTrust = (id: string, value: boolean) =>
    run(`trust:${id}`, async () => {
      await call('projects.setTrust', { projectId: id, trusted: value });
      await reloadProjects();
    });

  return (
    <StepFrame
      title="Choose a project"
      intro="Pick a folder to work on. Aqlynt stores its own data (ledger, snapshots, knowledge) outside your project, so the folder stays clean."
    >
      <div className="card stack">
        <Checkbox
          checked={trusted}
          onChange={setTrusted}
          label="Trust this project (allows running its detected test, build and analysis commands once permissions allow)"
        />
        <div>
          <Button variant="primary" onClick={() => void add()} busy={busy === 'add'}>
            Select project folder…
          </Button>
        </div>
      </div>
      {projects.length > 0 ? (
        <div className="stack tight">
          <h3>Your projects</h3>
          {projects.map((p) => (
            <label key={p.id} className={`radio-card ${p.id === projectId ? 'selected' : ''}`}>
              <input type="radio" name="onboarding-project" checked={p.id === projectId} onChange={() => setProjectId(p.id)} />
              <span className="grow">
                <strong>{p.name}</strong> {p.isGitRepo ? <Badge tone="info">git</Badge> : null}
                <br />
                <span className="subtle mono">{p.rootPath}</span>
              </span>
              <Checkbox
                checked={p.trusted}
                onChange={(v) => void toggleTrust(p.id, v)}
                label="Trusted"
                disabled={busy === `trust:${p.id}`}
              />
            </label>
          ))}
        </div>
      ) : (
        <p className="muted">No project yet. You can add one later from the sidebar.</p>
      )}
    </StepFrame>
  );
}

function PermissionsStep() {
  const { projectId, currentProject } = useApp();
  return (
    <StepFrame
      title="Project permissions"
      intro="Decide what agents may do in this project without asking. You can change this any time; every decision is recorded in the ledger."
    >
      {projectId && currentProject ? (
        <>
          <span className="muted">
            Configuring <strong>{currentProject.name}</strong>
          </span>
          <PermissionsEditor projectId={projectId} />
        </>
      ) : (
        <Banner tone="info" title="No project selected">
          Add a project first, or skip this step — new projects use the default preset from Execution security.
        </Banner>
      )}
    </StepFrame>
  );
}

function SummaryStep() {
  const { projects, settings } = useApp();
  const providers = useAsync(() => call('providers.list', {}), []);
  const agents = useAsync(() => call('agents.list', {}), []);
  const available = (agents.data ?? []).filter((a) => a.enabled && a.status.availability === 'available');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(providers.error ?? agents.error ?? null);
  }, [providers.error, agents.error]);

  return (
    <StepFrame title="You're ready" intro="Here is what is set up. Everything can be changed later from the workspace.">
      {error ? <ErrorBanner message={error} /> : null}
      <div className="grid-3">
        <div className="card tight stat">
          <span className="stat-value">{projects.length}</span>
          <span className="stat-label">projects</span>
        </div>
        <div className="card tight stat">
          <span className="stat-value">{providers.data?.length ?? '…'}</span>
          <span className="stat-label">model providers</span>
        </div>
        <div className="card tight stat">
          <span className="stat-value">{agents.data ? available.length : '…'}</span>
          <span className="stat-label">available agents</span>
        </div>
        <div className="card tight stat">
          <span className="stat-value" style={{ fontSize: 15 }}>
            {settings.privacy.mode}
          </span>
          <span className="stat-label">privacy mode</span>
        </div>
      </div>
      {agents.data && available.length === 0 ? (
        <Banner tone="warning" title="No agent is available yet">
          Aqlynt still works for browsing projects, knowledge and history. Add a provider or install an ACP agent to start sessions.
        </Banner>
      ) : null}
    </StepFrame>
  );
}
