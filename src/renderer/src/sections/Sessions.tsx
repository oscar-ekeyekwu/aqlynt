import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type {
  AgentDTO,
  ApprovalRequestDTO,
  RoutingDecisionDTO,
  SessionDTO,
  SessionEventDTO,
  SkillDTO,
  ToolCallKind,
} from '../../../shared/models';
import { call, errorMessage, openExternal, useAsync, useEvent } from '../api';
import { useApp } from '../state';
import { useRunner, useToast } from '../toast';
import { Button } from '../components/Button';
import { Badge, LocalityBadge, Status } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading, Spinner } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Field } from '../components/Field';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Kbd } from '../components/Kbd';
import { Tooltip } from '../components/Tooltip';
import { CopyButton } from '../components/CopyButton';
import { CodeBlock, Markdown } from '../components/Markdown';
import { DiffView } from '../components/DiffView';
import { formatCost, formatDate, formatRelative, pluralize } from '../format';
import { useNav } from '../workspace/nav';
import { PHASE_META, sessionPhase, useWorkspaceData } from '../workspace/data';
import type { SessionPhase } from '../workspace/data';
import { InspectorContent, InspectorSection } from '../workspace/Inspector';

type ToolCallEvent = Extract<SessionEventDTO, { type: 'tool_call' }>;

/** Merges a live event into the transcript (streamed chunks share an id; tool calls share a toolCallId). */
export function mergeEvent(list: SessionEventDTO[], ev: SessionEventDTO): SessionEventDTO[] {
  if (ev.type === 'tool_call') {
    const idx = list.findIndex((e) => e.type === 'tool_call' && e.toolCallId === ev.toolCallId);
    if (idx >= 0) {
      const prev = list[idx] as ToolCallEvent;
      const copy = list.slice();
      copy[idx] = {
        ...prev,
        ...ev,
        detail: ev.detail ?? prev.detail,
        locations: ev.locations ?? prev.locations,
        title: ev.title || prev.title,
      };
      return copy;
    }
    return [...list, ev];
  }
  const idx = list.findIndex((e) => e.id === ev.id && e.type === ev.type);
  if (idx >= 0) {
    const prev = list[idx];
    const copy = list.slice();
    if (ev.type === 'message' && prev && prev.type === 'message') {
      copy[idx] = { ...ev, text: ev.text.startsWith(prev.text) ? ev.text : prev.text + ev.text };
    } else {
      copy[idx] = ev;
    }
    return copy;
  }
  return [...list, ev];
}

// ═════════════════════════════════ Section ═════════════════════════════════

export function SessionsSection({ projectId }: { projectId: string }) {
  const { params } = useNav();
  const { approvals } = useApp();
  const { projectSessions } = useWorkspaceData();
  const [activeId, setActiveId] = useState<string | null>(params.sessionId ?? null);
  const [startOpen, setStartOpen] = useState(false);
  const [pendingSkill, setPendingSkill] = useState<string | undefined>(params.skillId);
  const [composerSkill, setComposerSkill] = useState<{ sessionId: string; skillId: string } | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const list = projectSessions;
  const open = useMemo(() => list.filter((s) => s.state !== 'closed'), [list]);
  const closed = useMemo(() => list.filter((s) => s.state === 'closed'), [list]);

  // React to navigation intents (palette, skills, project home), including repeated ones.
  useEffect(() => {
    if (params.sessionId) setActiveId(params.sessionId);
    if (params.action === 'new-session') {
      setPendingSkill(params.skillId);
      setStartOpen(true);
    } else if (params.skillId) {
      const target = list.find((s) => s.id === (params.sessionId ?? activeId) && s.state !== 'closed') ?? open[0];
      if (target) {
        setActiveId(target.id);
        setComposerSkill({ sessionId: target.id, skillId: params.skillId });
      } else {
        setPendingSkill(params.skillId);
        setStartOpen(true);
      }
    }
    // Only when a new navigation arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.nonce]);

  useEffect(() => {
    if (activeId && list.some((s) => s.id === activeId)) return;
    setActiveId(open[0]?.id ?? list[0]?.id ?? null);
  }, [list, open, activeId]);

  const active = list.find((s) => s.id === activeId) ?? null;

  const item = (s: SessionDTO) => {
    const phase = sessionPhase(s, approvals);
    const meta = PHASE_META[phase];
    return (
      <button key={s.id} type="button" className="item" aria-current={s.id === activeId ? 'true' : undefined} onClick={() => setActiveId(s.id)}>
        <span className="item-title">
          <span className={`dot tone-${meta.tone}${meta.pulse ? ' pulse' : ''}${meta.hollow ? ' hollow' : ''}`} aria-hidden="true" />
          <span className="truncate grow">{s.title}</span>
        </span>
        <span className="item-meta" style={{ paddingLeft: 15 }}>
          <span className="truncate">{s.agentName}</span>
          <span className="sep">·</span>
          <span className={phase === 'approval' ? 'ink-warning nowrap' : phase === 'working' ? 'ink-accent nowrap' : 'nowrap'}>{meta.label}</span>
          <span className="grow" />
          {s.remote ? <Icon name="globe" size={12} label="Remote agent" /> : null}
          <span className="nowrap">{formatRelative(s.updatedAt)}</span>
        </span>
      </button>
    );
  };

  return (
    <>
      <div className="split">
        <div className="split-list">
          <div className="split-toolbar">
            <h2 className="grow">Sessions</h2>
            <Tooltip label="Start a new session" shortcut="mod+n">
              <Button size="sm" variant="primary" icon="plus" onClick={() => setStartOpen(true)}>
                New
              </Button>
            </Tooltip>
          </div>
          <div className="split-scroll" aria-label="Sessions list">
            {list.length === 0 ? (
              <div style={{ padding: 14 }} className="subtle">
                No sessions in this project yet.
              </div>
            ) : null}
            {open.length > 0 ? <div className="split-group eyebrow">Open · {open.length}</div> : null}
            {open.map(item)}
            {closed.length > 0 ? (
              <button type="button" className="split-group eyebrow row nowrap-row" style={{ border: 'none', background: 'none', width: '100%', cursor: 'pointer' }} onClick={() => setShowClosed((v) => !v)} aria-expanded={showClosed}>
                <Icon name={showClosed ? 'chevronDown' : 'chevronRight'} size={12} />
                Closed · {closed.length}
              </button>
            ) : null}
            {showClosed ? closed.map(item) : null}
          </div>
        </div>
        <div className="split-detail">
          {active ? (
            <SessionView
              key={active.id}
              session={active}
              approvals={approvals}
              presetSkill={composerSkill?.sessionId === active.id ? composerSkill.skillId : undefined}
              onNewSession={() => setStartOpen(true)}
            />
          ) : (
            <SessionsIntro onStart={() => setStartOpen(true)} />
          )}
        </div>
      </div>
      <StartSessionModal
        open={startOpen}
        projectId={projectId}
        skillId={pendingSkill}
        onClose={() => {
          setStartOpen(false);
        }}
        onStarted={(s) => {
          setActiveId(s.id);
          if (pendingSkill) setComposerSkill({ sessionId: s.id, skillId: pendingSkill });
          setPendingSkill(undefined);
          setStartOpen(false);
        }}
      />
    </>
  );
}

/** Shown when the project has no sessions: explains the loop in plain terms. */
function SessionsIntro({ onStart }: { onStart: () => void }) {
  const steps: Array<{ icon: IconName; title: string; text: string }> = [
    { icon: 'sessions', title: 'Describe a task', text: 'Pick an agent and tell it what you need, in plain language.' },
    { icon: 'bolt', title: 'Watch it work', text: 'Every file it reads, search it runs and command it executes appears here, step by step.' },
    { icon: 'shieldCheck', title: 'Stay in control', text: 'Risky steps wait for your approval. File edits arrive as changes you apply or reject.' },
  ];
  return (
    <div style={{ flex: 1, overflow: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32 }}>
      <div style={{ maxWidth: 560, width: '100%' }} className="stack loose">
        <div>
          <span className="eyebrow">Sessions</span>
          <h1 style={{ margin: '8px 0 6px', fontSize: 24 }}>Work with an agent on this project</h1>
          <p className="muted" style={{ margin: 0 }}>
            A session is one conversation with one coding agent. It is permission-checked, recorded in the ledger, and every file
            change it makes is reversible.
          </p>
        </div>
        <ol className="list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {steps.map((s, i) => (
            <li key={s.title} className="list-row compact">
              <span className="list-row-lead">
                <Icon name={s.icon} size={15} />
              </span>
              <span className="list-row-main">
                <span className="list-row-title">
                  <span className="subtle mono">0{i + 1}</span> {s.title}
                </span>
                <span className="list-row-desc">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="row">
          <Button variant="primary" icon="plus" onClick={onStart}>
            Start a session
          </Button>
          <span className="subtle row tight">
            or press <Kbd keys="mod+n" />
          </span>
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════ Start session ═════════════════════════════════

function StartSessionModal({
  open,
  projectId,
  skillId,
  onClose,
  onStarted,
}: {
  open: boolean;
  projectId: string;
  skillId?: string;
  onClose: () => void;
  onStarted: (session: SessionDTO) => void;
}) {
  const { navigate } = useNav();
  const agents = useAsync(() => (open ? call('agents.list', {}) : Promise.resolve([] as AgentDTO[])), [open]);
  const skills = useAsync(() => (open && skillId ? call('skills.list', {}) : Promise.resolve(null)), [open, skillId]);
  const all = agents.data ?? [];
  const usable = all.filter((a) => a.enabled && a.status.availability === 'available');
  const [agentId, setAgentId] = useState('');
  const [title, setTitle] = useState('');
  const [recommendation, setRecommendation] = useState<RoutingDecisionDTO | null>(null);
  const { busy, run } = useRunner();
  const skill = skills.data?.skills.find((s) => s.id === skillId);

  useEffect(() => {
    if (open && skill && !title) setTitle(skill.name);
    // Prefill once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, skill]);

  useEffect(() => {
    if ((!agentId || !usable.some((a) => a.id === agentId)) && usable[0]) setAgentId(usable[0].id);
  }, [usable, agentId]);

  const recommend = () =>
    run('recommend', async () => {
      const decision = await call('routing.recommend', {
        projectId,
        task: title.trim() || 'General engineering session',
        mode: 'automatic',
      });
      setRecommendation(decision);
      if (decision.primary) setAgentId(decision.primary);
    });

  const start = () =>
    run('start', async () => {
      if (!agentId) throw new Error('Choose an agent first.');
      const session = await call('sessions.start', { projectId, agentId, ...(title.trim() ? { title: title.trim() } : {}) });
      onStarted(session);
      setTitle('');
      setRecommendation(null);
    });

  const primary = recommendation?.candidates.find((c) => c.agentId === recommendation.primary);
  const chosen = usable.find((a) => a.id === agentId);
  const unavailable = all.length - usable.length;

  const go = (section: 'providers' | 'agents', action?: 'add-provider') => {
    onClose();
    navigate(section, action ? { action } : {});
  };

  return (
    <Modal
      open={open}
      title="Start a session"
      onClose={onClose}
      footer={
        usable.length > 0 ? (
          <>
            <span className="subtle grow">You write the detailed instructions in the session.</span>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={() => void start()} busy={busy === 'start'} disabled={!agentId}>
              Start session
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      <div className="stack">
        {agents.loading ? <Loading label="Checking which agents are available…" /> : null}
        {agents.error ? <ErrorBanner message={agents.error} onRetry={agents.reload} /> : null}
        {!agents.loading && !agents.error && usable.length === 0 ? (
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>
              No agent is ready yet. AQLYNT can run two kinds — set up either one:
            </p>
            <div className="list">
              <div className="list-row">
                <span className="list-row-lead">
                  <Icon name="layers" size={15} />
                </span>
                <div className="list-row-main">
                  <span className="list-row-title">Connect a model provider</span>
                  <span className="list-row-desc">Add an API key (Anthropic, OpenAI, Gemini) or a local Ollama. AQLYNT then runs its own native agent on that model.</span>
                </div>
                <div className="list-row-actions">
                  <Button variant="primary" size="sm" onClick={() => go('providers', 'add-provider')}>
                    Connect
                  </Button>
                </div>
              </div>
              <div className="list-row">
                <span className="list-row-lead">
                  <Icon name="cpu" size={15} />
                </span>
                <div className="list-row-main">
                  <span className="list-row-title">Use an installed coding agent</span>
                  <span className="list-row-desc">External agents such as Claude, Codex or Gemini CLI connect over ACP and bring their own model access.</span>
                </div>
                <div className="list-row-actions">
                  <Button size="sm" onClick={() => go('agents')}>
                    Detect agents
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
        {usable.length > 0 ? (
          <>
            {skill ? (
              <Banner tone="info" title={`Skill: ${skill.name}`}>
                The skill’s playbook will be attached to your first message in this session.
              </Banner>
            ) : null}
            <Field label="Session title" hint="A short description of the task. Also used to recommend an agent.">
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Investigate the flaky login test" autoFocus />
            </Field>
            <div className="stack tight">
              <div className="row between">
                <span className="field-label">Agent</span>
                <Button size="sm" variant="ghost" icon="route" onClick={() => void recommend()} busy={busy === 'recommend'}>
                  Recommend for this task
                </Button>
              </div>
              <div className="list" role="radiogroup" aria-label="Agent">
                {usable.map((a) => (
                  <label key={a.id} className={`list-row compact interactive${a.id === agentId ? ' selected' : ''}`}>
                    <input type="radio" name="start-agent" checked={a.id === agentId} onChange={() => setAgentId(a.id)} />
                    <span className="list-row-main">
                      <span className="list-row-title">
                        {a.name}
                        {recommendation?.primary === a.id ? <Badge tone="accent">recommended</Badge> : null}
                      </span>
                      <span className="list-row-meta">
                        <span>{a.runtime === 'acp' ? 'External agent (ACP)' : 'Native agent'}</span>
                        {a.native ? <span className="mono">{a.native.model}</span> : a.status.version ? <span>v{a.status.version}</span> : null}
                      </span>
                    </span>
                    <LocalityBadge locality={a.profile.locality} />
                  </label>
                ))}
              </div>
              {unavailable > 0 ? (
                <span className="subtle">
                  {pluralize(unavailable, 'other agent')} not available.{' '}
                  <button type="button" className="link" onClick={() => go('agents')}>
                    Manage agents
                  </button>
                </span>
              ) : null}
            </div>
            {recommendation ? (
              <Banner tone="info" title={primary ? `${primary.agentName} fits best (score ${primary.total.toFixed(2)})` : 'No eligible agent found'}>
                {recommendation.category} · {recommendation.complexity} complexity — {recommendation.explanation}
              </Banner>
            ) : null}
            {chosen?.profile.locality === 'remote' ? (
              <Banner tone="warning" title="This agent is remote">
                Prompts and the project content it reads are sent to its provider. Your privacy settings decide when AQLYNT asks first.
              </Banner>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

// ═════════════════════════════════ Session view ═════════════════════════════════

const TOOL_ICON: Record<ToolCallKind, IconName> = {
  read: 'eye',
  edit: 'edit',
  delete: 'trash',
  move: 'move',
  search: 'search',
  execute: 'terminal',
  think: 'bulb',
  fetch: 'globe',
  switch_mode: 'toggle',
  other: 'bolt',
};

const STOP_LABEL: Record<string, string> = {
  end_turn: 'Turn complete',
  cancelled: 'Turn cancelled',
  max_tokens: 'Stopped — output limit reached',
  max_turn_requests: 'Stopped — tool-call limit reached',
  refusal: 'The agent declined this request',
};

function clock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** Shows paths inside the project relative to its root; agents often report absolute paths. */
export function projectRelative(path: string, root: string | undefined): string {
  if (!root) return path;
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const p = norm(path);
  const r = norm(root);
  if (p.toLowerCase() === r.toLowerCase()) return '.';
  return p.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? p.slice(r.length + 1) : path;
}

function looksLikeDiff(text: string): boolean {
  return /^(diff --git|--- |@@ )/m.test(text) && /^[+-]/m.test(text);
}

function ToolStatus({ status }: { status: ToolCallEvent['status'] }) {
  if (status === 'in_progress')
    return (
      <span className="tool-status in_progress">
        <Spinner label="Running" /> running
      </span>
    );
  if (status === 'pending')
    return (
      <span className="tool-status">
        <Icon name="circleDashed" size={13} /> queued
      </span>
    );
  if (status === 'completed')
    return (
      <span className="tool-status completed">
        <Icon name="check" size={13} strokeWidth={2} /> done
      </span>
    );
  return (
    <span className="tool-status failed">
      <Icon name="x" size={13} strokeWidth={2} /> failed
    </span>
  );
}

function ToolCall({ ev, root }: { ev: ToolCallEvent; root: string | undefined }) {
  const [open, setOpen] = useState(ev.status === 'failed');
  useEffect(() => {
    if (ev.status === 'failed') setOpen(true);
  }, [ev.status]);
  const hasDetail = Boolean(ev.detail && ev.detail.trim());
  const row = (
    <>
      <Icon name={TOOL_ICON[ev.kind] ?? 'bolt'} size={14} className="muted" />
      <span className="tool-kind">{ev.kind.replace('_', ' ')}</span>
      <span className="tool-title" title={ev.title}>
        {ev.title}
      </span>
      <ToolStatus status={ev.status} />
      {hasDetail ? <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} className="muted" /> : null}
    </>
  );
  return (
    <div className={`tool ${ev.status}`}>
      {hasDetail ? (
        <button type="button" className="tool-row" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {row}
        </button>
      ) : (
        <div className="tool-row">{row}</div>
      )}
      {ev.locations && ev.locations.length > 0 ? (
        <div className="tool-locs">
          {ev.locations.slice(0, 12).map((l, i) => (
            <span key={i} className="loc" title={`${l.path}${l.line ? `:${l.line}` : ''}`}>
              {projectRelative(l.path, root)}
              {l.line ? `:${l.line}` : ''}
            </span>
          ))}
          {ev.locations.length > 12 ? <span className="subtle">+{ev.locations.length - 12} more</span> : null}
        </div>
      ) : null}
      {open && ev.detail ? (
        <div className="tool-detail">
          {looksLikeDiff(ev.detail) ? (
            <DiffView diff={ev.detail} label={`Diff from ${ev.title}`} />
          ) : (
            <CodeBlock code={ev.detail} lang={ev.kind === 'execute' ? 'output' : 'details'} terminal={ev.kind === 'execute'} />
          )}
        </div>
      ) : null}
    </div>
  );
}

interface Block {
  key: string;
  marker: ReactNode;
  markerClass: string;
  body: ReactNode;
  kind: 'block' | 'divider' | 'system';
}

function buildBlocks(events: SessionEventDTO[], session: SessionDTO, onLink: (url: string) => void, root: string | undefined): Block[] {
  const blocks: Block[] = [];
  for (const ev of events) {
    const key = `${ev.type}:${ev.type === 'tool_call' ? ev.toolCallId : ev.id}`;
    switch (ev.type) {
      case 'message':
        if (ev.role === 'thought') {
          blocks.push({
            key,
            kind: 'block',
            markerClass: 'small',
            marker: <Icon name="bulb" size={11} />,
            body: (
              <details className="tl-thought">
                <summary>
                  <Icon name="chevronRight" size={12} className="chev" />
                  Reasoning
                </summary>
                <div className="thought-text">{ev.text}</div>
              </details>
            ),
          });
        } else if (ev.role === 'user') {
          blocks.push({
            key,
            kind: 'block',
            markerClass: 'user',
            marker: <Icon name="user" size={12} strokeWidth={2} />,
            body: (
              <>
                <div className="tl-head">
                  <strong>You</strong>
                  <span>instruction</span>
                  <span title={formatDate(ev.ts)}>{clock(ev.ts)}</span>
                </div>
                <div className="tl-user-text">{ev.text}</div>
              </>
            ),
          });
        } else {
          blocks.push({
            key,
            kind: 'block',
            markerClass: 'agent',
            marker: <Icon name="cpu" size={12} />,
            body: (
              <>
                <div className="tl-head">
                  <strong>{session.agentName}</strong>
                  <span title={formatDate(ev.ts)}>{clock(ev.ts)}</span>
                  <span className="grow" />
                  {ev.text ? <CopyButton text={ev.text} label="Copy response" /> : null}
                </div>
                <div className="tl-agent-text">
                  <Markdown text={ev.text} onLink={onLink} />
                </div>
              </>
            ),
          });
        }
        break;
      case 'tool_call':
        blocks.push({
          key,
          kind: 'block',
          markerClass: 'small',
          marker: <span className={`dot tone-${ev.status === 'completed' ? 'success' : ev.status === 'failed' ? 'danger' : ev.status === 'in_progress' ? 'accent' : 'neutral'}${ev.status === 'pending' ? ' hollow' : ''}`} />,
          body: <ToolCall ev={ev} root={root} />,
        });
        break;
      case 'plan': {
        const done = ev.entries.filter((p) => p.status === 'completed').length;
        blocks.push({
          key,
          kind: 'block',
          markerClass: 'small',
          marker: <Icon name="ledger" size={11} />,
          body: (
            <div className="plan" aria-label="Agent plan">
              <div className="plan-head">
                <span className="grow">Plan</span>
                <span className="subtle tabular">
                  {done} of {ev.entries.length} done
                </span>
                <span className="progress" aria-hidden="true">
                  <span style={{ width: `${ev.entries.length ? (done / ev.entries.length) * 100 : 0}%` }} />
                </span>
              </div>
              <ul>
                {ev.entries.map((p, i) => (
                  <li key={i} className={p.status}>
                    <Icon name={p.status === 'completed' ? 'checkCircle' : p.status === 'in_progress' ? 'circleHalf' : 'circle'} size={14} />
                    <span className="grow">{p.content}</span>
                    {p.priority === 'high' ? <Badge tone="warning">high</Badge> : null}
                    <span className="sr-only">{p.status.replace('_', ' ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          ),
        });
        break;
      }
      case 'commands':
        blocks.push({
          key,
          kind: 'system',
          markerClass: '',
          marker: null,
          body: (
            <details>
              <summary>
                {ev.commands.length} agent command{ev.commands.length === 1 ? '' : 's'} available
              </summary>
              <ul className="list-plain" style={{ marginTop: 6 }}>
                {ev.commands.map((c) => (
                  <li key={c.name}>
                    <code>/{c.name}</code> <span className="muted">— {c.description}</span>
                  </li>
                ))}
              </ul>
            </details>
          ),
        });
        break;
      case 'mode':
        blocks.push({ key, kind: 'divider', markerClass: '', marker: null, body: <>Mode → {ev.currentModeId}</> });
        break;
      case 'status':
        if (ev.state === 'busy' || ev.state === 'ready') break;
        blocks.push({
          key,
          kind: 'system',
          markerClass: '',
          marker: null,
          body: (
            <>
              <Icon name={ev.state === 'error' ? 'alertCircle' : 'info'} size={12} className={ev.state === 'error' ? 'ink-danger' : undefined} />
              Session {ev.state}
              {ev.detail ? ` — ${ev.detail}` : ''}
            </>
          ),
        });
        break;
      case 'turn_end':
        blocks.push({
          key,
          kind: 'divider',
          markerClass: '',
          marker: null,
          body: (
            <span className={ev.stopReason === 'end_turn' ? undefined : ev.stopReason === 'cancelled' ? undefined : 'ink-warning'}>
              {STOP_LABEL[ev.stopReason] ?? `Stopped — ${ev.stopReason.replace(/_/g, ' ')}`} · {clock(ev.ts)}
            </span>
          ),
        });
        break;
      case 'notice':
        blocks.push({
          key,
          kind: 'block',
          markerClass: 'small',
          marker: <Icon name={ev.level === 'error' ? 'alertCircle' : ev.level === 'warning' ? 'alertTriangle' : 'info'} size={11} />,
          body: <Banner tone={ev.level === 'error' ? 'danger' : ev.level === 'warning' ? 'warning' : 'info'}>{ev.text}</Banner>,
        });
        break;
      default:
        break;
    }
  }
  return blocks;
}

function SessionView({
  session,
  approvals,
  presetSkill,
  onNewSession,
}: {
  session: SessionDTO;
  approvals: ApprovalRequestDTO[];
  presetSkill?: string;
  onNewSession: () => void;
}) {
  const toast = useToast();
  const { navigate } = useNav();
  const { openApprovals, currentProject } = useApp();
  const transcript = useAsync(() => call('sessions.transcript', { sessionId: session.id }), [session.id]);
  const skills = useAsync(() => call('skills.list', {}), []);
  const agents = useAsync(() => call('agents.list', {}), []);
  const [text, setText] = useState('');
  const [skillId, setSkillId] = useState(presetSkill ?? '');
  const [sending, setSending] = useState(false);
  const { busy, run } = useRunner();
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    if (presetSkill) setSkillId(presetSkill);
  }, [presetSkill]);

  useEvent('session.event', ({ sessionId, event }) => {
    if (sessionId !== session.id) return;
    transcript.setData((prev) => mergeEvent(prev ?? [], event));
  });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [transcript.data, session.state]);

  // Grow the composer with its content, up to the CSS max-height.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [text]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const phase: SessionPhase = sessionPhase(session, approvals);
  const meta = PHASE_META[phase];
  const closed = session.state === 'closed';
  const canPrompt = session.state === 'ready';
  const skillList: SkillDTO[] = skills.data?.skills ?? [];
  const selectedSkill = skillList.find((s) => s.id === skillId);
  const agent = (agents.data ?? []).find((a) => a.id === session.agentId);
  const events = transcript.data ?? [];
  const waiting = approvals.filter((a) => a.actor.sessionId === session.id);

  const send = async () => {
    const value = text.trim();
    if (!value || !canPrompt) return;
    setSending(true);
    try {
      const res = await call('sessions.prompt', { sessionId: session.id, text: value, ...(skillId ? { skillId } : {}) });
      if (!res.accepted) toast('warning', 'The agent did not accept the message. It may still be busy — try again when it is ready.');
      else {
        setText('');
        setSkillId('');
        stickToBottom.current = true;
      }
    } catch (err) {
      toast('error', errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void send();
    }
  };

  const onLink = (url: string) => {
    openExternal(url).catch((err: unknown) => toast('error', errorMessage(err)));
  };

  const root = currentProject?.id === session.projectId ? currentProject.rootPath : undefined;
  const blocks = buildBlocks(events, session, onLink, root);

  const runningTool = [...events].reverse().find((e): e is ToolCallEvent => e.type === 'tool_call' && (e.status === 'in_progress' || e.status === 'pending'));

  return (
    <>
      <div className="session-head">
        <div className="grow" style={{ minWidth: 0 }}>
          <h2 title={session.title}>{session.title}</h2>
          <div className="session-sub">
            <Status tone={meta.tone} pulse={meta.pulse} hollow={meta.hollow} label={meta.label} />
            <span>·</span>
            <span className="truncate">{session.agentName}</span>
            <span>·</span>
            <span>{session.runtime === 'acp' ? 'ACP' : 'native'}</span>
            {agent?.native ? (
              <>
                <span>·</span>
                <span className="mono truncate">{agent.native.model}</span>
              </>
            ) : null}
          </div>
        </div>
        {session.modes && session.modes.available.length > 0 ? (
          <label className="row tight small">
            <span className="subtle">Mode</span>
            <select
              className="compact"
              value={session.modes.current}
              disabled={closed}
              onChange={(e) => void run('mode', () => call('sessions.setMode', { sessionId: session.id, modeId: e.target.value }))}
            >
              {session.modes.available.map((m) => (
                <option key={m.id} value={m.id} title={m.description}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {!closed ? (
          <Tooltip label="End this session and stop the agent process. The transcript is kept.">
            <Button size="sm" variant="ghost" icon="x" onClick={() => void run('close', () => call('sessions.close', { sessionId: session.id }))} busy={busy === 'close'}>
              Close
            </Button>
          </Tooltip>
        ) : null}
      </div>

      {session.remote || session.error ? (
        <div className="session-notice stack tight">
          {session.remote ? (
            <Banner tone="warning">
              Remote agent — prompts and the project content it reads are sent to {session.agentName}’s provider.
            </Banner>
          ) : null}
          {session.error ? <ErrorBanner title="Session error" message={session.error} /> : null}
        </div>
      ) : null}

      <div className="timeline" ref={scrollRef} onScroll={onScroll} aria-label="Session transcript" aria-busy={session.state === 'busy'}>
        <div className="timeline-inner" role="log" aria-live="polite" aria-relevant="additions">
          {transcript.loading && !transcript.data ? <Loading label="Loading transcript…" /> : null}
          {transcript.error ? <ErrorBanner message={transcript.error} onRetry={transcript.reload} /> : null}
          {transcript.data && events.length === 0 ? (
            <EmptyState icon="sessions" title={session.state === 'starting' ? 'Connecting to the agent…' : 'Ready for your first instruction'} plain>
              {session.state === 'starting'
                ? 'AQLYNT is launching the agent and giving it this project’s controlled tools.'
                : 'Describe what you want done below. Be specific about files, expected behaviour and how to verify the result.'}
            </EmptyState>
          ) : null}
          {blocks.map((b, i) => {
            if (b.kind === 'divider')
              return (
                <div key={b.key} className="tl-divider">
                  {b.body}
                </div>
              );
            if (b.kind === 'system')
              return (
                <div key={b.key} className="tl-system">
                  {b.body}
                </div>
              );
            const nextIsBlock = blocks.slice(i + 1).some((n) => n.kind === 'block');
            return (
              <div key={b.key} className={`tl${nextIsBlock ? '' : ' last'}`}>
                <div className={`tl-marker ${b.markerClass}`}>
                  <span className="glyph">{b.marker}</span>
                </div>
                <div className="tl-body">{b.body}</div>
              </div>
            );
          })}
          {phase === 'approval' ? (
            <div className="live-status approval" role="status">
              <Icon name="inbox" size={15} className="ink-warning" />
              <span className="grow">
                <strong>Waiting for your approval</strong>
                {waiting[0] ? <span className="muted"> — {waiting[0].title}</span> : null}
              </span>
              <Button size="sm" variant="primary" onClick={openApprovals}>
                Review
              </Button>
            </div>
          ) : phase === 'working' ? (
            <div className="live-status" role="status">
              <Spinner label="Working" />
              <span className="grow truncate">
                {runningTool ? (
                  <>
                    Running <span className="mono">{runningTool.kind}</span> — {runningTool.title}
                  </>
                ) : (
                  <>{session.agentName} is working on your request</>
                )}
              </span>
              <Button size="sm" icon="stop" onClick={() => void run('cancel', () => call('sessions.cancel', { sessionId: session.id }), 'Cancellation requested')} busy={busy === 'cancel'}>
                Stop
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="composer">
        {closed ? (
          <div className="composer-inner row" style={{ padding: '12px 14px' }}>
            <Icon name="lock" size={15} className="muted" />
            <span className="grow muted small">This session is closed. Its transcript and changes are kept.</span>
            <Button size="sm" variant="primary" icon="plus" onClick={onNewSession}>
              New session
            </Button>
          </div>
        ) : (
          <div className="composer-inner">
            <textarea
              ref={inputRef}
              aria-label="Instruction for the agent"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={
                session.state === 'starting'
                  ? 'Connecting to the agent…'
                  : session.state === 'busy'
                    ? 'The agent is working — you can type your next instruction.'
                    : 'Describe the task. Mention files, expected behaviour and how to verify it…'
              }
              rows={2}
            />
            <div className="composer-bar">
              <select aria-label="Attach a skill" value={skillId} onChange={(e) => setSkillId(e.target.value)} title={selectedSkill?.description}>
                <option value="">No skill</option>
                {skillList.map((s) => (
                  <option key={s.id} value={s.id}>
                    Skill: {s.name}
                  </option>
                ))}
              </select>
              {selectedSkill && selectedSkill.missingTools.length > 0 ? (
                <span className="composer-hint ink-warning truncate">Missing tools: {selectedSkill.missingTools.join(', ')}</span>
              ) : selectedSkill ? (
                <span className="composer-hint truncate">{selectedSkill.description}</span>
              ) : null}
              <span className="grow" />
              <span className="composer-hint row tight nowrap">
                <Kbd keys="mod+enter" /> to send
              </span>
              <Button variant="primary" size="sm" icon="arrowUp" onClick={() => void send()} busy={sending} disabled={!canPrompt || !text.trim()}>
                Send
              </Button>
            </div>
          </div>
        )}
      </div>

      <SessionInspector session={session} agent={agent} events={events} phase={phase} root={root} onLedger={() => session.taskId && navigate('ledger', { taskId: session.taskId })} />
    </>
  );
}

function SessionInspector({
  session,
  agent,
  events,
  phase,
  root,
  onLedger,
}: {
  session: SessionDTO;
  agent: AgentDTO | undefined;
  events: SessionEventDTO[];
  phase: SessionPhase;
  root: string | undefined;
  onLedger: () => void;
}) {
  const meta = PHASE_META[phase];
  const tools = events.filter((e): e is ToolCallEvent => e.type === 'tool_call');
  const plan = [...events].reverse().find((e): e is Extract<SessionEventDTO, { type: 'plan' }> => e.type === 'plan');
  const lastUsage = [...events].reverse().find((e): e is Extract<SessionEventDTO, { type: 'usage' }> => e.type === 'usage');
  const used = lastUsage?.used ?? session.usage?.contextUsed;
  const size = lastUsage?.size ?? session.usage?.contextSize;
  const cost = lastUsage?.costUsd ?? session.usage?.costUsd;
  const files = new Map<string, number>();
  for (const t of tools)
    for (const l of t.locations ?? []) {
      const p = projectRelative(l.path, root);
      files.set(p, (files.get(p) ?? 0) + 1);
    }
  const byStatus = { completed: 0, failed: 0, running: 0 };
  for (const t of tools) {
    if (t.status === 'completed') byStatus.completed += 1;
    else if (t.status === 'failed') byStatus.failed += 1;
    else byStatus.running += 1;
  }
  const planDone = plan ? plan.entries.filter((p) => p.status === 'completed').length : 0;

  return (
    <InspectorContent title="Session details">
      <InspectorSection title="Agent">
        <dl className="insp-kv">
          <dt>State</dt>
          <dd>
            <Status tone={meta.tone} pulse={meta.pulse} hollow={meta.hollow} label={meta.label} />
          </dd>
          <dt>Agent</dt>
          <dd>{session.agentName}</dd>
          <dt>Runtime</dt>
          <dd>{session.runtime === 'acp' ? 'External (ACP)' : 'Native (AQLYNT)'}</dd>
          {agent?.native ? (
            <>
              <dt>Model</dt>
              <dd className="mono">{agent.native.model}</dd>
              <dt>Provider</dt>
              <dd className="mono">{agent.native.providerId}</dd>
            </>
          ) : agent?.status.negotiated?.agentInfo ? (
            <>
              <dt>Reports as</dt>
              <dd>
                {agent.status.negotiated.agentInfo.title ?? agent.status.negotiated.agentInfo.name} {agent.status.negotiated.agentInfo.version ?? ''}
              </dd>
            </>
          ) : null}
          <dt>Data</dt>
          <dd>{session.remote ? <LocalityBadge locality="remote" /> : <LocalityBadge locality="local" />}</dd>
          {session.modes ? (
            <>
              <dt>Mode</dt>
              <dd>{session.modes.available.find((m) => m.id === session.modes?.current)?.name ?? session.modes.current}</dd>
            </>
          ) : null}
        </dl>
      </InspectorSection>

      {plan ? (
        <InspectorSection title="Plan">
          <div className="row nowrap-row" style={{ marginBottom: 8 }}>
            <span className="progress grow">
              <span style={{ width: `${plan.entries.length ? (planDone / plan.entries.length) * 100 : 0}%` }} />
            </span>
            <span className="subtle tabular nowrap">
              {planDone}/{plan.entries.length}
            </span>
          </div>
          <ul className="insp-list">
            {plan.entries.map((p, i) => (
              <li key={i} className={p.status === 'completed' ? 'subtle' : undefined}>
                <Icon
                  name={p.status === 'completed' ? 'checkCircle' : p.status === 'in_progress' ? 'circleHalf' : 'circle'}
                  size={12}
                  className={p.status === 'completed' ? 'ink-success' : p.status === 'in_progress' ? 'ink-accent' : 'muted'}
                />
                <span className="truncate" title={p.content}>
                  {p.content}
                </span>
              </li>
            ))}
          </ul>
        </InspectorSection>
      ) : null}

      <InspectorSection title="Tool activity">
        {tools.length === 0 ? (
          <span className="subtle">No tool calls yet.</span>
        ) : (
          <dl className="insp-kv">
            <dt>Total</dt>
            <dd className="tabular">{tools.length}</dd>
            <dt>Completed</dt>
            <dd className="tabular ink-success">{byStatus.completed}</dd>
            {byStatus.running > 0 ? (
              <>
                <dt>In progress</dt>
                <dd className="tabular ink-accent">{byStatus.running}</dd>
              </>
            ) : null}
            {byStatus.failed > 0 ? (
              <>
                <dt>Failed</dt>
                <dd className="tabular ink-danger">{byStatus.failed}</dd>
              </>
            ) : null}
          </dl>
        )}
      </InspectorSection>

      {files.size > 0 ? (
        <InspectorSection title={`Files touched · ${files.size}`}>
          <ul className="insp-list">
            {Array.from(files.entries())
              .slice(0, 20)
              .map(([path, n]) => (
                <li key={path}>
                  <Icon name="file" size={12} className="muted" />
                  <span className="mono truncate grow" style={{ fontSize: 11 }} title={path}>
                    {path}
                  </span>
                  {n > 1 ? <span className="subtle">×{n}</span> : null}
                </li>
              ))}
          </ul>
        </InspectorSection>
      ) : null}

      <InspectorSection title="Usage">
        {used === undefined && cost === undefined && session.usage?.inputTokens === undefined ? (
          <span className="subtle">The agent has not reported usage.</span>
        ) : (
          <dl className="insp-kv">
            {used !== undefined && size ? (
              <>
                <dt>Context</dt>
                <dd>
                  <div className="row nowrap-row">
                    <span className="progress grow">
                      <span style={{ width: `${Math.min(100, (used / size) * 100)}%` }} />
                    </span>
                    <span className="tabular nowrap">{Math.round((used / size) * 100)}%</span>
                  </div>
                  <span className="subtle tabular">
                    {used.toLocaleString()} / {size.toLocaleString()} tokens
                  </span>
                </dd>
              </>
            ) : null}
            {session.usage?.inputTokens !== undefined ? (
              <>
                <dt>Tokens</dt>
                <dd className="tabular">
                  {session.usage.inputTokens.toLocaleString()} in · {(session.usage.outputTokens ?? 0).toLocaleString()} out
                </dd>
              </>
            ) : null}
            {cost !== undefined ? (
              <>
                <dt>Cost</dt>
                <dd className="tabular">{formatCost(cost)}</dd>
              </>
            ) : null}
          </dl>
        )}
      </InspectorSection>

      <InspectorSection title="Record">
        <dl className="insp-kv">
          <dt>Started</dt>
          <dd title={formatDate(session.createdAt)}>{formatRelative(session.createdAt)}</dd>
          <dt>Last activity</dt>
          <dd title={formatDate(session.updatedAt)}>{formatRelative(session.updatedAt)}</dd>
          <dt>Session</dt>
          <dd className="row nowrap-row" style={{ gap: 2 }}>
            <span className="mono truncate grow" style={{ fontSize: 11 }}>
              {session.id}
            </span>
            <CopyButton text={session.id} label="Copy session id" />
          </dd>
        </dl>
        {session.taskId ? (
          <Button size="sm" icon="ledger" onClick={onLedger} style={{ marginTop: 10 }}>
            View in ledger
          </Button>
        ) : null}
      </InspectorSection>
    </InspectorContent>
  );
}
