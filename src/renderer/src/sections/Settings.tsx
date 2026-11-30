import { useEffect, useState } from 'react';
import type { PolicyPreset } from '../../../shared/capabilities';
import type { PrivacyMode, SettingsDTO, Theme, UpdateChannel } from '../../../shared/models';
import { call } from '../api';
import { useApp } from '../state';
import { useRunner } from '../toast';
import { SectionHeader } from '../components/SectionHeader';
import { Button } from '../components/Button';
import { Banner } from '../components/ErrorBanner';
import { Checkbox, Field } from '../components/Field';
import { useConfirm } from '../components/Confirm';

const PRIVACY_OPTIONS: Array<{ id: PrivacyMode; title: string; description: string }> = [
  {
    id: 'local-only',
    title: 'Local only',
    description: 'Never send project content to remote providers or remote agents. Only local models and local agents can be used.',
  },
  {
    id: 'ask',
    title: 'Ask each time (recommended)',
    description: 'Before project content is sent to a remote provider or agent, Aqlynt asks you, per project.',
  },
  {
    id: 'allow-configured',
    title: 'Allow configured providers',
    description: 'Providers and agents you configured may receive project content without asking. Disclosure banners are still shown.',
  },
];

function NumberField({
  label,
  value,
  min,
  max,
  hint,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  hint?: string;
  onCommit: (v: number) => void;
}) {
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
    <Field label={label} hint={hint ?? `${min}–${max}`}>
      <input type="number" min={min} max={max} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </Field>
  );
}

/** Execution, privacy and update settings. Used by Settings and onboarding's security step. */
export function SecuritySettings() {
  const { settings, updateSettings } = useApp();
  const s: SettingsDTO = settings;
  return (
    <div className="stack">
      <div className="card stack">
        <h3>Privacy</h3>
        <div className="stack tight" role="radiogroup" aria-label="Privacy mode">
          {PRIVACY_OPTIONS.map((o) => (
            <label key={o.id} className={`radio-card ${s.privacy.mode === o.id ? 'selected' : ''}`}>
              <input
                type="radio"
                name="privacy-mode"
                checked={s.privacy.mode === o.id}
                onChange={() => void updateSettings({ privacy: { mode: o.id } })}
              />
              <span>
                <strong>{o.title}</strong>
                <br />
                <span className="small muted">{o.description}</span>
              </span>
            </label>
          ))}
        </div>
        <Checkbox
          checked={s.privacy.redactHomePath}
          onChange={(v) => void updateSettings({ privacy: { redactHomePath: v } })}
          label="Replace my home directory with ~ in tool output sent to agents"
        />
        <p className="subtle" style={{ margin: 0 }}>
          Aqlynt sends no telemetry. Project indexing, memory, Git operations and local tools always stay on this machine.
        </p>
      </div>

      <div className="card stack">
        <h3>Execution security</h3>
        <div className="form-grid">
          <Field label="Default permission preset for new projects">
            <select
              value={s.execution.defaultPreset}
              onChange={(e) => void updateSettings({ execution: { defaultPreset: e.target.value as PolicyPreset } })}
            >
              <option value="strict">Strict</option>
              <option value="balanced">Balanced</option>
              <option value="autonomous">Autonomous</option>
            </select>
          </Field>
          <NumberField
            label="Command timeout (seconds)"
            value={s.execution.commandTimeoutSec}
            min={5}
            max={3600}
            onCommit={(v) => void updateSettings({ execution: { commandTimeoutSec: v } })}
          />
          <NumberField
            label="Maximum command output (KB)"
            value={s.execution.maxOutputKb}
            min={16}
            max={16384}
            onCommit={(v) => void updateSettings({ execution: { maxOutputKb: v } })}
          />
          <NumberField
            label="Approval timeout (seconds)"
            value={s.execution.approvalTimeoutSec}
            min={15}
            max={3600}
            hint="Unanswered approvals are rejected after this time."
            onCommit={(v) => void updateSettings({ execution: { approvalTimeoutSec: v } })}
          />
        </div>
        <Checkbox
          checked={s.execution.checkpointBeforeAgentTurns}
          onChange={(v) => void updateSettings({ execution: { checkpointBeforeAgentTurns: v } })}
          label="Create a checkpoint before every agent turn (recommended)"
        />
        {!s.execution.checkpointBeforeAgentTurns ? (
          <Banner tone="warning">
            Without turn checkpoints, changes an external agent makes outside Aqlynt&apos;s protocol hooks may be harder to undo.
          </Banner>
        ) : null}
      </div>

      <div className="card stack">
        <h3>Updates</h3>
        <div className="form-grid">
          <Field label="Update channel">
            <select
              value={s.updates.channel}
              onChange={(e) => {
                const channel = e.target.value as UpdateChannel;
                void updateSettings({ updates: { channel } });
                void call('updates.setChannel', { channel }).catch(() => undefined);
              }}
            >
              <option value="stable">Stable</option>
              <option value="beta">Beta (pre-release builds)</option>
            </select>
          </Field>
        </div>
        <Checkbox
          checked={s.updates.checkOnStartup}
          onChange={(v) => void updateSettings({ updates: { checkOnStartup: v } })}
          label="Check for updates when Aqlynt starts"
        />
        <Checkbox
          checked={s.updates.autoDownload}
          onChange={(v) => void updateSettings({ updates: { autoDownload: v } })}
          label="Download updates automatically (installation always waits for you)"
        />
      </div>
    </div>
  );
}

export function SettingsSection() {
  const { settings, updateSettings, setOnboarding } = useApp();
  const { busy, run } = useRunner();
  const { dialog, confirm } = useConfirm();

  const rerun = async () => {
    const ok = await confirm({
      title: 'Re-run onboarding?',
      body: <p>Your projects, providers and settings are kept. The setup wizard opens so you can review each step.</p>,
      confirmLabel: 'Open setup',
    });
    if (!ok) return;
    await run('reset', async () => setOnboarding(await call('onboarding.reset', {})));
  };

  return (
    <div className="stack">
      <SectionHeader
        title="Settings"
        actions={
          <Button onClick={() => void rerun()} busy={busy === 'reset'}>
            Re-run onboarding
          </Button>
        }
      />
      <div className="card stack">
        <h3>Appearance</h3>
        <Field label="Theme">
          <select value={settings.theme} onChange={(e) => void updateSettings({ theme: e.target.value as Theme })} style={{ maxWidth: 240 }}>
            <option value="system">Follow system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </Field>
      </div>
      <SecuritySettings />
      {dialog}
    </div>
  );
}
