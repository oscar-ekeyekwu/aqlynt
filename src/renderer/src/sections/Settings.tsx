import { useEffect, useState } from 'react';
import type { PolicyPreset } from '../../../shared/capabilities';
import type { PrivacyMode, Theme } from '../../../shared/models';
import { call } from '../api';
import { useApp } from '../state';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Banner } from '../components/ErrorBanner';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Kbd } from '../components/Kbd';
import { SettingRow } from '../components/Panel';
import { useConfirm } from '../components/Confirm';
import { useNav } from '../workspace/nav';
import type { SettingsCategory } from '../workspace/nav';
import { AboutPanel, UpdatesPanel } from './About';

const PRIVACY_OPTIONS: Array<{ id: PrivacyMode; title: string; description: string }> = [
  {
    id: 'local-only',
    title: 'Local only',
    description: 'Never send project content to remote providers or agents. Only local models and local agents can be used.',
  },
  {
    id: 'ask',
    title: 'Ask each time (recommended)',
    description: 'Before project content is sent to a remote provider or agent, AQLYNT asks you — per project.',
  },
  {
    id: 'allow-configured',
    title: 'Allow configured providers',
    description: 'Providers and agents you configured may receive project content without asking. Disclosure is still shown.',
  },
];

const PRESET_HELP: Record<PolicyPreset, string> = {
  strict: 'Ask before almost everything, including reading files.',
  balanced: 'Reading is allowed; writing, running and sending content need approval.',
  autonomous: 'Edits and detected tests/builds run without asking; arbitrary commands still ask.',
};

function NumberInput({ value, min, max, onCommit, label }: { value: number; min: number; max: number; onCommit: (v: number) => void; label: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(draft));
    if (!Number.isFinite(n) || n < min || n > max) {
      setDraft(String(value));
      return;
    }
    if (n !== value) onCommit(n);
  };
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      value={draft}
      style={{ width: 120 }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

export function PrivacySettings() {
  const { settings, updateSettings } = useApp();
  return (
    <section className="settings-group">
      <h2>Privacy</h2>
      <p>Decide when project content may leave this machine. Indexing, memory, Git and local tools always stay local.</p>
      <div className="stack">
        <div className="list" role="radiogroup" aria-label="Privacy mode">
          {PRIVACY_OPTIONS.map((o) => (
            <label key={o.id} className={`list-row interactive${settings.privacy.mode === o.id ? ' selected' : ''}`}>
              <input type="radio" name="privacy-mode" checked={settings.privacy.mode === o.id} onChange={() => void updateSettings({ privacy: { mode: o.id } })} style={{ marginTop: 3 }} />
              <span className="list-row-main">
                <span className="list-row-title">{o.title}</span>
                <span className="list-row-desc">{o.description}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="list">
          <SettingRow label="Hide my home folder in tool output" description="Replaces your home directory with ~ in anything sent to agents.">
            <input
              type="checkbox"
              aria-label="Replace my home directory with ~ in tool output sent to agents"
              checked={settings.privacy.redactHomePath}
              onChange={(e) => void updateSettings({ privacy: { redactHomePath: e.target.checked } })}
            />
          </SettingRow>
          <SettingRow label="Telemetry" description="AQLYNT does not collect usage data. There is nothing to switch off.">
            <span className="subtle">None</span>
          </SettingRow>
        </div>
      </div>
    </section>
  );
}

export function ExecutionSettings() {
  const { settings, updateSettings } = useApp();
  const s = settings.execution;
  return (
    <section className="settings-group">
      <h2>Execution</h2>
      <p>Limits that apply to every command an agent runs through AQLYNT. Commands never run in a shell.</p>
      <div className="stack">
        <div className="list">
          <SettingRow label="Permissions for new projects" description={PRESET_HELP[s.defaultPreset]}>
            <select value={s.defaultPreset} onChange={(e) => void updateSettings({ execution: { defaultPreset: e.target.value as PolicyPreset } })}>
              <option value="strict">Strict</option>
              <option value="balanced">Balanced</option>
              <option value="autonomous">Autonomous</option>
            </select>
          </SettingRow>
          <SettingRow label="Command timeout" description="Seconds before a command is stopped (5–3600).">
            <NumberInput label="Command timeout in seconds" value={s.commandTimeoutSec} min={5} max={3600} onCommit={(v) => void updateSettings({ execution: { commandTimeoutSec: v } })} />
          </SettingRow>
          <SettingRow label="Maximum command output" description="Kilobytes kept per command (16–16384).">
            <NumberInput label="Maximum command output in KB" value={s.maxOutputKb} min={16} max={16384} onCommit={(v) => void updateSettings({ execution: { maxOutputKb: v } })} />
          </SettingRow>
          <SettingRow label="Approval timeout" description="Unanswered approvals are rejected after this many seconds (15–3600).">
            <NumberInput label="Approval timeout in seconds" value={s.approvalTimeoutSec} min={15} max={3600} onCommit={(v) => void updateSettings({ execution: { approvalTimeoutSec: v } })} />
          </SettingRow>
          <SettingRow label="Checkpoint before every agent turn" description="Recommended. Makes any turn easy to undo from Checkpoints.">
            <input
              type="checkbox"
              aria-label="Create a checkpoint before every agent turn"
              checked={s.checkpointBeforeAgentTurns}
              onChange={(e) => void updateSettings({ execution: { checkpointBeforeAgentTurns: e.target.checked } })}
            />
          </SettingRow>
        </div>
        {!s.checkpointBeforeAgentTurns ? (
          <Banner tone="warning">Without turn checkpoints, changes an external agent makes outside AQLYNT’s protocol hooks may be harder to undo.</Banner>
        ) : null}
      </div>
    </section>
  );
}

/** Privacy, execution and update preferences. Used by onboarding's security step. */
export function SecuritySettings() {
  const { settings, updateSettings } = useApp();
  return (
    <div className="stack loose">
      <PrivacySettings />
      <ExecutionSettings />
      <section className="settings-group">
        <h2>Updates</h2>
        <div className="list">
          <SettingRow label="Check for updates when AQLYNT starts">
            <input
              type="checkbox"
              aria-label="Check for updates when AQLYNT starts"
              checked={settings.updates.checkOnStartup}
              onChange={(e) => void updateSettings({ updates: { checkOnStartup: e.target.checked } })}
            />
          </SettingRow>
          <SettingRow label="Download updates automatically" description="Installation always waits for you.">
            <input
              type="checkbox"
              aria-label="Download updates automatically"
              checked={settings.updates.autoDownload}
              onChange={(e) => void updateSettings({ updates: { autoDownload: e.target.checked } })}
            />
          </SettingRow>
        </div>
      </section>
    </div>
  );
}

function AppearanceSettings() {
  const { settings, updateSettings } = useApp();
  const options: Array<{ id: Theme; label: string; hint: string }> = [
    { id: 'system', label: 'Follow system', hint: 'Switches with your OS' },
    { id: 'light', label: 'Light', hint: 'Warm neutral' },
    { id: 'dark', label: 'Dark', hint: 'Low glare' },
  ];
  return (
    <section className="settings-group">
      <h2>Appearance</h2>
      <p>Choose how AQLYNT looks. Animations follow your operating system’s reduced-motion setting.</p>
      <div className="theme-choice" role="radiogroup" aria-label="Theme">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={settings.theme === o.id} className="theme-option" onClick={() => void updateSettings({ theme: o.id })}>
            <span className={`theme-preview ${o.id}`} aria-hidden="true">
              {o.id === 'system' ? (
                <>
                  <div />
                  <div />
                </>
              ) : (
                <>
                  <span className="tp-side">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="tp-main">
                    <i style={{ width: '70%' }} />
                    <i style={{ width: '90%' }} />
                    <i style={{ width: '50%' }} />
                  </span>
                </>
              )}
            </span>
            <span className="row between nowrap-row">
              <strong className="small">{o.label}</strong>
              {settings.theme === o.id ? <Icon name="checkCircle" size={14} className="ink-accent" /> : null}
            </span>
            <span className="subtle">{o.hint}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['mod+k', 'Command palette — search views, sessions, projects and actions'],
  ['mod+n', 'Start a new session'],
  ['mod+enter', 'Send the instruction in a session'],
  ['mod+1', 'Overview'],
  ['mod+2', 'Sessions'],
  ['mod+3', 'Changes'],
  ['mod+b', 'Collapse or expand the sidebar'],
  ['mod+i', 'Show or hide the details panel'],
  ['mod+j', 'Show or hide the activity panel'],
  ['mod+,', 'Settings'],
];

function GeneralSettings() {
  const { setOnboarding } = useApp();
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  const rerun = async () => {
    const ok = await confirm({
      title: 'Open the setup guide again?',
      body: <p>Your projects, providers and settings are kept. The guide opens so you can review each step.</p>,
      confirmLabel: 'Open setup guide',
    });
    if (!ok) return;
    await run('reset', async () => setOnboarding(await call('onboarding.reset', {})));
  };

  return (
    <div className="stack loose">
      <section className="settings-group">
        <h2>Setup</h2>
        <div className="list">
          <SettingRow label="Setup guide" description="Walk through project, providers, agents, MCP and permissions again.">
            <Button icon="flag" onClick={() => void rerun()} busy={busy === 'reset'}>
              Open guide
            </Button>
          </SettingRow>
        </div>
      </section>
      <section className="settings-group">
        <h2>Keyboard shortcuts</h2>
        <p>Most actions are also in the command palette, which shows each shortcut next to its command.</p>
        <div className="list">
          {SHORTCUTS.map(([keys, label]) => (
            <div key={keys} className="list-row compact">
              <span className="grow small">{label}</span>
              <Kbd keys={keys} />
            </div>
          ))}
        </div>
      </section>
      {dialog}
    </div>
  );
}

const CATEGORIES: Array<{ id: SettingsCategory; label: string; icon: IconName }> = [
  { id: 'general', label: 'General', icon: 'sliders' },
  { id: 'appearance', label: 'Appearance', icon: 'sun' },
  { id: 'privacy', label: 'Privacy', icon: 'lock' },
  { id: 'execution', label: 'Execution', icon: 'terminal' },
  { id: 'updates', label: 'Updates', icon: 'download' },
  { id: 'about', label: 'About', icon: 'info' },
];

export function SettingsSection() {
  const { params } = useNav();
  const [category, setCategory] = useState<SettingsCategory>(params.category ?? 'general');

  useEffect(() => {
    if (params.category) setCategory(params.category);
  }, [params.nonce, params.category]);

  return (
    <div className="stack">
      <SectionHeader title="Settings" description="Application preferences. Per-project permissions live under each project’s Permissions view." />
      <div className="settings">
        <nav className="settings-nav" aria-label="Settings categories">
          {CATEGORIES.map((c) => (
            <button key={c.id} type="button" className={`sb-item${category === c.id ? ' active' : ''}`} aria-current={category === c.id ? 'page' : undefined} onClick={() => setCategory(c.id)}>
              <Icon name={c.icon} size={15} />
              <span className="sb-item-label">{c.label}</span>
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {category === 'general' ? <GeneralSettings /> : null}
          {category === 'appearance' ? <AppearanceSettings /> : null}
          {category === 'privacy' ? <PrivacySettings /> : null}
          {category === 'execution' ? <ExecutionSettings /> : null}
          {category === 'updates' ? <UpdatesPanel /> : null}
          {category === 'about' ? <AboutPanel /> : null}
        </div>
      </div>
    </div>
  );
}
