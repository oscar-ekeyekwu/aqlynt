import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type {
  AgentDTO,
  RoutingDecisionDTO,
  SessionDTO,
  SessionEventDTO,
  SkillDTO,
} from '../../../shared/models';
import { call, errorMessage, useAsync, useEvent } from '../api';
import { useRunner, useToast } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Badge, StatusBadge } from '../components/Badge';
import { Banner, ErrorBanner } from '../components/ErrorBanner';
import { Loading } from '../components/Spinner';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Field } from '../components/Field';
import { formatCost, formatRelative } from '../format';
import { useNav } from '../workspace/nav';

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

export function SessionsSection({
  projectId,
  initialSkillId,
  initialSessionId,
}: {
  projectId: string;
  initialSkillId?: string;
  initialSessionId?: string;
}) {
  const sessions = useAsync(() => call('sessions.list', { projectId }), [projectId]);
  useEvent('sessions.changed', (all) => sessions.setData(all.filter((s) => s.projectId === projectId)));
  const [activeId, setActiveId] = useState<string | null>(initialSessionId ?? null);
  const [startOpen, setStartOpen] = useState(false);

  const list = useMemo(
    () => [...(sessions.data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [sessions.data],
  );

  useEffect(() => {
    if (activeId && list.some((s) => s.id === activeId)) return;
    const firstOpen = list.find((s) => s.state !== 'closed') ?? list[0];
    setActiveId(firstOpen?.id ?? null);
  }, [list, activeId]);

  const active = list.find((s) => s.id === activeId) ?? null;

  return (
    <div className="stack">
      <SectionHeader
        title="Sessions"
        description="Work with ACP agents and Aqlynt-native agents. Every operation they request is permission-checked and recorded in the ledger."
        actions={
          <Button variant="primary" onClick={() => setStartOpen(true)}>
            New session
          </Button>
        }
      />
      {sessions.error ? <ErrorBanner message={sessions.error} onRetry={sessions.reload} /> : null}
      <div className="session-layout">
        <div className="session-list" aria-label="Sessions">
          {sessions.loading && !sessions.data ? <Loading /> : null}
          {list.length === 0 && !sessions.loading ? (
            <EmptyState title="No sessions yet" action={<Button onClick={() => setStartOpen(true)}>Start one</Button>}>
              Start a session with an available agent.
            </EmptyState>
          ) : null}
          {list.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`session-item ${s.id === activeId ? 'active' : ''}`}
              onClick={() => setActiveId(s.id)}
              aria-current={s.id === activeId ? 'true' : undefined}
            >
              <div className="row between nowrap-row">
                <strong className="truncate">{s.title}</strong>
                <StatusBadge status={s.state} />
              </div>
              <div className="row subtle">
                <span className="truncate">{s.agentName}</span>
                {s.remote ? <Badge tone="warning">remote</Badge> : <Badge tone="success">local</Badge>}
                <span>{formatRelative(s.updatedAt)}</span>
              </div>
            </button>
          ))}
        </div>
        {active ? (
          <ChatView key={active.id} session={active} initialSkillId={initialSkillId} />
        ) : (
          <EmptyState title="Select or start a session" />
        )}
      </div>
      <StartSessionModal
        open={startOpen}
        projectId={projectId}
        onClose={() => setStartOpen(false)}
        onStarted={(s) => {
          sessions.setData((prev) => [s, ...(prev ?? []).filter((x) => x.id !== s.id)]);
          setActiveId(s.id);
          setStartOpen(false);
        }}
      />
    </div>
  );
}

function StartSessionModal({
  open,
  projectId,
  onClose,
  onStarted,
}: {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onStarted: (session: SessionDTO) => void;
}) {
  const agents = useAsync(() => (open ? call('agents.list', {}) : Promise.resolve([] as AgentDTO[])), [open]);
  const usable = (agents.data ?? []).filter((a) => a.enabled && a.status.availability === 'available');
  const [agentId, setAgentId] = useState('');
  const [title, setTitle] = useState('');
  const [recommendation, setRecommendation] = useState<RoutingDecisionDTO | null>(null);
  const { busy, run } = useRunner();

  useEffect(() => {
    if (!agentId && usable[0]) setAgentId(usable[0].id);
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

  return (
    <Modal
      open={open}
      title="Start a session"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void start()} busy={busy === 'start'} disabled={!agentId}>
            Start session
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Title or task" hint="Used as the session title and for routing recommendations.">
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Investigate flaky login test" />
        </Field>
        {agents.loading ? <Loading label="Loading agents…" /> : null}
        {agents.error ? <ErrorBanner message={agents.error} onRetry={agents.reload} /> : null}
        {!agents.loading && usable.length === 0 ? (
          <Banner tone="warning" title="No available agents">
            Configure a provider for an Aqlynt-native agent, or install an ACP agent from the Agents view.
          </Banner>
        ) : null}
        {usable.length > 0 ? (
          <div className="row nowrap-row" style={{ alignItems: 'flex-end' }}>
            <div className="grow">
              <Field label="Agent">
                <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                  {usable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.runtime === 'acp' ? 'ACP' : 'native'} · {a.profile.locality}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Button onClick={() => void recommend()} busy={busy === 'recommend'}>
              Recommend
            </Button>
          </div>
        ) : null}
        {recommendation ? (
          <div className="banner info">
            <div className="banner-body">
              <strong>
                {primary ? `Recommended: ${primary.agentName} (score ${primary.total.toFixed(2)})` : 'No eligible agent found'}
              </strong>
              <div className="small">
                {recommendation.category} · {recommendation.complexity} complexity — {recommendation.explanation}
              </div>
            </div>
          </div>
        ) : null}
        {usable.find((a) => a.id === agentId)?.profile.locality === 'remote' ? (
          <Banner tone="warning" title="This agent is remote">
            Prompts and project content you share in this session will be sent to the agent&apos;s provider.
          </Banner>
        ) : null}
      </div>
    </Modal>
  );
}

function TranscriptEvent({ ev }: { ev: SessionEventDTO }) {
  switch (ev.type) {
    case 'message':
      if (ev.role === 'thought') {
        return (
          <details className="thought">
            <summary>Thinking</summary>
            <div style={{ whiteSpace: 'pre-wrap' }}>{ev.text}</div>
          </details>
        );
      }
      return <div className={`msg ${ev.role === 'user' ? 'user' : 'agent'}`}>{ev.text}</div>;
    case 'tool_call':
      return (
        <div className={`tool-card ${ev.status}`}>
          <div className="row between nowrap-row">
            <div className="row nowrap-row grow">
              <Badge tone="accent">{ev.kind}</Badge>
              <strong className="truncate">{ev.title}</strong>
            </div>
            <StatusBadge status={ev.status} />
          </div>
          {ev.locations && ev.locations.length > 0 ? (
            <div className="subtle mono" style={{ marginTop: 4 }}>
              {ev.locations.map((l) => `${l.path}${l.line ? `:${l.line}` : ''}`).join(', ')}
            </div>
          ) : null}
          {ev.detail ? (
            <details style={{ marginTop: 4 }}>
              <summary className="subtle">Details</summary>
              <pre>{ev.detail}</pre>
            </details>
          ) : null}
        </div>
      );
    case 'plan':
      return (
        <div className="plan" aria-label="Agent plan">
          <h4>Plan</h4>
          <ul>
            {ev.entries.map((p, i) => (
              <li key={i}>
                <span aria-hidden="true">{p.status === 'completed' ? '☑' : p.status === 'in_progress' ? '◐' : '☐'}</span>
                <span className={p.status === 'completed' ? 'muted' : undefined}>{p.content}</span>
                {p.priority === 'high' ? <Badge tone="warning">high</Badge> : null}
              </li>
            ))}
          </ul>
        </div>
      );
    case 'commands':
      return (
        <details className="subtle">
          <summary>Agent commands available ({ev.commands.length})</summary>
          <ul className="list-plain">
            {ev.commands.map((c) => (
              <li key={c.name}>
                <code>/{c.name}</code> — {c.description}
              </li>
            ))}
          </ul>
        </details>
      );
    case 'mode':
      return <div className="turn-divider">Mode changed to {ev.currentModeId}</div>;
    case 'usage':
      return (
        <div className="subtle">
          Context {ev.used?.toLocaleString() ?? '?'} / {ev.size?.toLocaleString() ?? '?'} tokens
          {ev.costUsd !== undefined ? ` · ${formatCost(ev.costUsd)}` : ''}
        </div>
      );
    case 'status':
      return (
        <div className="subtle">
          Session {ev.state}
          {ev.detail ? ` — ${ev.detail}` : ''}
        </div>
      );
    case 'turn_end':
      return <div className="turn-divider">Turn ended · {ev.stopReason.replace(/_/g, ' ')}</div>;
    case 'notice':
      return <Banner tone={ev.level === 'error' ? 'danger' : ev.level === 'warning' ? 'warning' : 'info'}>{ev.text}</Banner>;
    default:
      return null;
  }
}

function ChatView({ session, initialSkillId }: { session: SessionDTO; initialSkillId?: string }) {
  const toast = useToast();
  const { navigate } = useNav();
  const transcript = useAsync(() => call('sessions.transcript', { sessionId: session.id }), [session.id]);
  const skills = useAsync(() => call('skills.list', {}), []);
  const [text, setText] = useState('');
  const [skillId, setSkillId] = useState(initialSkillId ?? '');
  const [sending, setSending] = useState(false);
  const { busy, run } = useRunner();
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  useEvent('session.event', ({ sessionId, event }) => {
    if (sessionId !== session.id) return;
    transcript.setData((prev) => mergeEvent(prev ?? [], event));
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [transcript.data]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const send = async () => {
    const value = text.trim();
    if (!value) return;
    setSending(true);
    try {
      const res = await call('sessions.prompt', { sessionId: session.id, text: value, ...(skillId ? { skillId } : {}) });
      if (!res.accepted) toast('warning', 'The agent did not accept the prompt. It may still be busy.');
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

  const closed = session.state === 'closed';
  const canPrompt = session.state === 'ready';
  const skillList: SkillDTO[] = skills.data?.skills ?? [];
  const selectedSkill = skillList.find((s) => s.id === skillId);

  return (
    <section className="chat" aria-label={`Session ${session.title}`}>
      <div className="chat-header">
        <div className="grow" style={{ minWidth: 0 }}>
          <strong className="truncate">{session.title}</strong>
          <div className="row subtle">
            <span>{session.agentName}</span>
            <Badge tone="outline">{session.runtime === 'acp' ? 'ACP' : 'native'}</Badge>
            <StatusBadge status={session.state} />
            {session.usage?.costUsd !== undefined ? <span>{formatCost(session.usage.costUsd)}</span> : null}
            {session.usage?.contextUsed !== undefined && session.usage.contextSize ? (
              <span>
                ctx {Math.round((session.usage.contextUsed / session.usage.contextSize) * 100)}%
              </span>
            ) : null}
            {session.taskId ? (
              <button type="button" className="link small" onClick={() => navigate('ledger', { taskId: session.taskId })}>
                View in ledger
              </button>
            ) : null}
          </div>
        </div>
        {session.modes && session.modes.available.length > 0 ? (
          <label className="row small">
            <span>Mode</span>
            <select
              value={session.modes.current}
              style={{ width: 'auto' }}
              disabled={closed}
              onChange={(e) =>
                void run('mode', () => call('sessions.setMode', { sessionId: session.id, modeId: e.target.value }))
              }
            >
              {session.modes.available.map((m) => (
                <option key={m.id} value={m.id} title={m.description}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {session.state === 'busy' ? (
          <Button
            size="sm"
            onClick={() => void run('cancel', () => call('sessions.cancel', { sessionId: session.id }), 'Cancellation requested')}
            busy={busy === 'cancel'}
          >
            Cancel turn
          </Button>
        ) : null}
        {!closed ? (
          <Button size="sm" onClick={() => void run('close', () => call('sessions.close', { sessionId: session.id }))} busy={busy === 'close'}>
            Close
          </Button>
        ) : null}
      </div>
      {session.remote ? (
        <div style={{ padding: '8px 14px 0' }}>
          <Banner tone="warning">
            Prompts and project content you share in this session are sent to {session.agentName}.
          </Banner>
        </div>
      ) : null}
      {session.error ? (
        <div style={{ padding: '8px 14px 0' }}>
          <ErrorBanner title="Session error" message={session.error} />
        </div>
      ) : null}
      <div className="transcript" ref={scrollRef} onScroll={onScroll} aria-live="polite" aria-busy={session.state === 'busy'}>
        {transcript.loading && !transcript.data ? <Loading label="Loading transcript…" /> : null}
        {transcript.error ? <ErrorBanner message={transcript.error} onRetry={transcript.reload} /> : null}
        {transcript.data && transcript.data.length === 0 ? (
          <p className="muted">No messages yet. Describe what you want the agent to do.</p>
        ) : null}
        {(transcript.data ?? []).map((ev) => (
          <TranscriptEvent key={`${ev.type}:${ev.type === 'tool_call' ? ev.toolCallId : ev.id}`} ev={ev} />
        ))}
      </div>
      <div className="composer">
        <div className="row nowrap-row">
          <select
            aria-label="Run a skill"
            value={skillId}
            onChange={(e) => setSkillId(e.target.value)}
            style={{ width: 'auto', maxWidth: 280 }}
            disabled={closed}
          >
            <option value="">No skill</option>
            {skillList.map((s) => (
              <option key={s.id} value={s.id}>
                Skill: {s.name}
              </option>
            ))}
          </select>
          {selectedSkill && selectedSkill.missingTools.length > 0 ? (
            <span className="subtle">Missing tools: {selectedSkill.missingTools.join(', ')}</span>
          ) : selectedSkill ? (
            <span className="subtle truncate">{selectedSkill.description}</span>
          ) : null}
        </div>
        <textarea
          aria-label="Message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={closed ? 'This session is closed.' : 'Describe the task… (Ctrl+Enter to send)'}
          disabled={closed}
          rows={3}
        />
        <div className="row between">
          <span className="subtle">
            {canPrompt ? 'Ctrl+Enter to send' : session.state === 'busy' ? 'The agent is working…' : `Session is ${session.state}`}
          </span>
          <Button variant="primary" onClick={() => void send()} busy={sending} disabled={!canPrompt || !text.trim()}>
            Send
          </Button>
        </div>
      </div>
    </section>
  );
}
