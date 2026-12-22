import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ONBOARDING_STEPS } from '../../../shared/models';
import type { OnboardingStep, OnboardingStepStatus } from '../../../shared/models';
import { call, errorMessage, useAsync } from '../api';
import { useApp } from '../state';
import { useRunner, useToast } from '../toast';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Kbd } from '../components/Kbd';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Checkbox } from '../components/Field';
import { Brand, Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { ProviderManager } from '../sections/Providers';
import { AgentList } from '../sections/Agents';
import { McpPanel } from '../sections/Mcp';
import { PermissionsEditor } from '../sections/Permissions';
import { SecuritySettings } from '../sections/Settings';
import { HowItWorks } from '../sections/Overview';

const STEP_META: Record<OnboardingStep, { title: string; optional: boolean }> = {
  welcome: { title: 'Welcome', optional: false },
  project: { title: 'Project folder', optional: true },
  providers: { title: 'Model providers', optional: true },
  agents: { title: 'Agents', optional: true },
  mcp: { title: 'Tools (MCP)', optional: true },
  permissions: { title: 'Permissions', optional: true },
  security: { title: 'Privacy & execution', optional: true },
  workspace: { title: 'Enter workspace', optional: false },
};

const pad = (n: number) => String(n).padStart(2, '0');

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

  useEffect(() => {
    document.querySelector('.ob-body')?.scrollTo({ top: 0 });
  }, [index]);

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
    <div className="ob">
      <nav className="ob-rail" aria-label="Setup steps">
        <Brand size={24} />
        <ol className="ob-steps">
          {ONBOARDING_STEPS.map((s, i) => {
            const status = onboarding.steps[s];
            return (
              <li key={s}>
                <button type="button" className={`ob-step ${status}`} aria-current={i === index ? 'step' : undefined} onClick={() => setIndex(i)}>
                  <span className="ob-step-num" aria-hidden="true">
                    {status === 'completed' ? <Icon name="check" size={12} strokeWidth={2.4} /> : pad(i + 1)}
                  </span>
                  <span className="grow">{STEP_META[s].title}</span>
                  {status === 'skipped' ? <span className="tag">skipped</span> : STEP_META[s].optional && i === index ? <span className="tag">optional</span> : null}
                  <span className="sr-only">{status === 'completed' ? ' (done)' : status === 'skipped' ? ' (skipped)' : ''}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <span className="grow" />
        <p className="subtle" style={{ padding: '0 8px', margin: 0 }}>
          Everything after the welcome is optional. You can finish any step later from the workspace or Settings.
        </p>
      </nav>
      <div className="ob-main">
        <div className="ob-progress" aria-hidden="true">
          <span style={{ width: `${((index + 1) / ONBOARDING_STEPS.length) * 100}%` }} />
        </div>
        <div className="ob-body">
          <div className="inner">
            <StepContent step={step} index={index} onSkipAll={() => void skipAll()} skipBusy={busy} />
          </div>
        </div>
        <footer className="ob-footer">
          <Button icon="chevronLeft" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0 || busy}>
            Back
          </Button>
          <div className="row">
            <span className="subtle">
              Step {index + 1} of {ONBOARDING_STEPS.length}
            </span>
            {meta.optional ? (
              <Button variant="ghost" onClick={() => void advance('skipped')} disabled={busy}>
                Skip for now
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => void advance('completed')} busy={busy}>
              {isLast ? 'Enter workspace' : step === 'welcome' ? 'Get started' : 'Continue'}
              {isLast ? null : <Icon name="arrowRight" size={15} />}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function StepContent({ step, index, onSkipAll, skipBusy }: { step: OnboardingStep; index: number; onSkipAll: () => void; skipBusy: boolean }) {
  const eyebrow = `Step ${pad(index + 1)} · ${STEP_META[step].optional ? 'Optional' : 'Required'}`;
  switch (step) {
    case 'welcome':
      return <WelcomeStep onSkipAll={onSkipAll} skipBusy={skipBusy} />;
    case 'project':
      return <ProjectStep eyebrow={eyebrow} />;
    case 'providers':
      return (
        <StepFrame
          eyebrow={eyebrow}
          title="Connect a model provider"
          intro="Providers are model APIs — Anthropic, OpenAI, Gemini, any OpenAI-compatible endpoint, or a local Ollama. AQLYNT runs its own native agent on them."
          why={{
            title: 'Do I need one?',
            text: 'Only if you want the native agent. External coding agents (next step) bring their own model access: with a Claude subscription, skip this and use the Claude Code agent, which uses your plan instead of API credits. Local providers such as Ollama keep everything on this machine.',
          }}
        >
          <ProviderManager />
        </StepFrame>
      );
    case 'agents':
      return (
        <StepFrame
          eyebrow={eyebrow}
          title="Find your coding agents"
          intro="AQLYNT detects coding agents that speak the Agent Client Protocol (ACP). Ready agents can be used straight away; the rest show how to install them."
          why={{
            title: 'What does detection do?',
            text: 'It only runs version checks. AQLYNT never installs third-party software without your explicit approval.',
          }}
        >
          <AgentList compact />
        </StepFrame>
      );
    case 'mcp':
      return (
        <StepFrame
          eyebrow={eyebrow}
          title="The tools agents get"
          intro="Every agent AQLYNT starts receives a controlled set of engineering tools over MCP: inspect and search the project, Git, tests, builds, and proposing file changes."
          why={{
            title: 'Why controlled tools?',
            text: 'Agents never get an unrestricted shell or filesystem. Each tool has a schema, a permission check, and a record in the ledger — so you can see and undo what happened.',
          }}
        >
          <McpPanel compact />
        </StepFrame>
      );
    case 'permissions':
      return <PermissionsStep eyebrow={eyebrow} />;
    case 'security':
      return (
        <StepFrame
          eyebrow={eyebrow}
          title="Privacy and execution"
          intro="Choose when project content may leave this machine, how commands are limited, and how updates arrive."
          why={{
            title: 'Why it matters',
            text: 'Remote providers and agents receive what they read from your project. These settings decide when AQLYNT asks first. You can change them any time in Settings.',
          }}
        >
          <SecuritySettings />
        </StepFrame>
      );
    case 'workspace':
      return <SummaryStep eyebrow={eyebrow} />;
    default:
      return null;
  }
}

function StepFrame({
  eyebrow,
  title,
  intro,
  why,
  children,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  why?: { title: string; text: string };
  children: ReactNode;
}) {
  return (
    <div className="stack">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1 className="ob-title">{title}</h1>
        <p className="ob-intro" style={{ marginBottom: why ? 16 : undefined }}>
          {intro}
        </p>
        {why ? (
          <div className="why" style={{ marginBottom: 20 }}>
            <Icon name="info" size={16} />
            <span>
              <strong>{why.title}</strong> {why.text}
            </span>
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function WelcomeStep({ onSkipAll, skipBusy }: { onSkipAll: () => void; skipBusy: boolean }) {
  const { info } = useApp();
  const principles: Array<{ icon: IconName; title: string; text: string }> = [
    { icon: 'shieldCheck', title: 'You stay in control', text: 'Granular permissions, explicit approvals, checkpoints and one-step revert for every applied change.' },
    { icon: 'layers', title: 'Any agent, any model', text: 'Use the coding agents and model providers you prefer, side by side, routed by measured results.' },
    { icon: 'lock', title: 'Local-first', text: 'Indexing, project memory, Git and tools run here. AQLYNT tells you whenever content would leave this machine.' },
    { icon: 'ledger', title: 'Verifiable', text: 'A tamper-evident ledger records what agents do through AQLYNT. No telemetry; credentials are protected by your OS.' },
  ];
  return (
    <div className="stack loose">
      <div>
        <span className="eyebrow">Welcome to AQLYNT</span>
        <h1 className="ob-title" style={{ fontSize: 40 }}>
          Intelligence for engineering.
        </h1>
        <p className="ob-intro">
          AQLYNT is an engineering workspace where AI agents, tools and your own judgement work together. Agents do the work through
          controlled tools; you approve what matters, review every change, and can trace or undo what they did through those tools.
        </p>
      </div>
      <HowItWorks />
      <div className="principles">
        {principles.map((p) => (
          <div key={p.title} className="principle">
            <Icon name={p.icon} size={18} />
            <div>
              <strong>{p.title}</strong>
              <p>{p.text}</p>
            </div>
          </div>
        ))}
      </div>
      {!info.credentialStorage.available ? (
        <Banner tone="warning" title="Secure credential storage is unavailable">
          You can still use local providers and external agents. Saving API keys needs the OS credential store ({info.credentialStorage.backend}).
        </Banner>
      ) : null}
      <div className="row">
        <span className="muted small">Setup takes a few minutes. Prefer to look around first?</span>
        <Button variant="ghost" onClick={onSkipAll} busy={skipBusy}>
          Skip setup — I’ll configure later
        </Button>
      </div>
    </div>
  );
}

function ProjectStep({ eyebrow }: { eyebrow: string }) {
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
      eyebrow={eyebrow}
      title="Choose a project"
      intro="Pick a folder you want agents to work on. AQLYNT keeps its own records (ledger, snapshots, knowledge) outside the folder, so your project stays clean."
      why={{
        title: 'What access does this give?',
        text: 'Agents can only reach files inside this folder, through AQLYNT’s tools. Sensitive files such as .env are flagged, and nothing is written without your approval.',
      }}
    >
      <div className="list">
        <div className="list-row">
          <span className="list-row-lead">
            <Icon name="folderPlus" size={15} />
          </span>
          <div className="list-row-main">
            <span className="list-row-title">Add a project folder</span>
            <Checkbox
              checked={trusted}
              onChange={setTrusted}
              label="Trust it — allow running its detected test, build and analysis commands (still subject to permissions)"
            />
          </div>
          <div className="list-row-actions">
            <Button variant="primary" icon="folder" onClick={() => void add()} busy={busy === 'add'}>
              Select folder…
            </Button>
          </div>
        </div>
      </div>
      {projects.length > 0 ? (
        <div className="stack tight">
          <span className="eyebrow">Your projects</span>
          <div className="list" role="radiogroup" aria-label="Current project">
            {projects.map((p) => (
              <label key={p.id} className={`list-row compact interactive${p.id === projectId ? ' selected' : ''}`}>
                <input type="radio" name="onboarding-project" checked={p.id === projectId} onChange={() => setProjectId(p.id)} />
                <span className="list-row-main">
                  <span className="list-row-title">
                    {p.name} {p.isGitRepo ? <Badge tone="outline">git</Badge> : null}
                  </span>
                  <span className="list-row-meta mono">{p.rootPath}</span>
                </span>
                <Checkbox checked={p.trusted} onChange={(v) => void toggleTrust(p.id, v)} label="Trusted" disabled={busy === `trust:${p.id}`} />
              </label>
            ))}
          </div>
        </div>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>
          No project yet. You can also add one later from the sidebar.
        </p>
      )}
    </StepFrame>
  );
}

function PermissionsStep({ eyebrow }: { eyebrow: string }) {
  const { projectId, currentProject } = useApp();
  return (
    <StepFrame
      eyebrow={eyebrow}
      title="What agents may do without asking"
      intro="Pick a preset, then fine-tune individual capabilities. Anything set to “Ask” pauses the agent until you decide."
      why={{
        title: 'Why we ask about this',
        text: 'Reading code is low risk; running commands or sending content to a remote provider is not. Critical capabilities can never be set to “Allow”, and every decision — automatic or yours — is recorded.',
      }}
    >
      {projectId && currentProject ? (
        <>
          <span className="muted small">
            Configuring <strong style={{ color: 'var(--fg)' }}>{currentProject.name}</strong>
          </span>
          <PermissionsEditor projectId={projectId} />
        </>
      ) : (
        <Banner tone="info" title="No project selected">
          Add a project first, or skip this step — new projects use the default preset from the next step.
        </Banner>
      )}
    </StepFrame>
  );
}

function SummaryStep({ eyebrow }: { eyebrow: string }) {
  const { projects, settings, currentProject } = useApp();
  const providers = useAsync(() => call('providers.list', {}), []);
  const agents = useAsync(() => call('agents.list', {}), []);
  const available = (agents.data ?? []).filter((a) => a.enabled && a.status.availability === 'available');
  const error = providers.error ?? agents.error ?? null;

  return (
    <StepFrame eyebrow={eyebrow} title="You’re ready" intro="Here is what is set up. Everything can be changed later from the workspace.">
      {error ? <ErrorBanner message={error} /> : null}
      <div className="readout">
        <div className="readout-item">
          <span className="readout-label">Project</span>
          <span className="readout-value truncate">{currentProject?.name ?? <span className="unit">none yet</span>}</span>
        </div>
        <div className="readout-item">
          <span className="readout-label">Projects</span>
          <span className="readout-value">{projects.length}</span>
        </div>
        <div className="readout-item">
          <span className="readout-label">Providers</span>
          <span className="readout-value">{providers.data?.length ?? '…'}</span>
        </div>
        <div className="readout-item">
          <span className="readout-label">Ready agents</span>
          <span className="readout-value">{agents.data ? available.length : '…'}</span>
        </div>
        <div className="readout-item">
          <span className="readout-label">Privacy</span>
          <span className="readout-value" style={{ fontSize: 13 }}>
            {settings.privacy.mode === 'ask' ? 'Ask each time' : settings.privacy.mode === 'local-only' ? 'Local only' : 'Allow configured'}
          </span>
        </div>
      </div>
      {agents.data && available.length === 0 ? (
        <Banner tone="warning" title="No agent is ready yet">
          You can still browse projects, knowledge and history. The project home will guide you through connecting a provider or
          installing an agent when you are ready.
        </Banner>
      ) : agents.data ? (
        <div className="why">
          <Icon name="arrowRight" size={16} />
          <span>
            <strong>Next:</strong> open <em>Sessions</em> and start one with {available[0]?.name ?? 'an agent'}. Press{' '}
            <Kbd keys="mod+k" /> any time to search and run commands.
          </span>
        </div>
      ) : null}
    </StepFrame>
  );
}
