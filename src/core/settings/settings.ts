import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { OnboardingState, OnboardingStep, OnboardingStepStatus, SettingsDTO } from '../../shared/models';
import { ONBOARDING_STEPS } from '../../shared/models';
import { readJsonFile, writeJsonFile } from '../util/fs';
import { nowIso } from '../util/ids';
import { quarantine } from '../util/json-store';

export const SETTINGS_SCHEMA_VERSION = 1;

export const settingsSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']),
  privacy: z.object({
    mode: z.enum(['local-only', 'ask', 'allow-configured']),
    redactHomePath: z.boolean(),
  }),
  execution: z.object({
    defaultPreset: z.enum(['strict', 'balanced', 'autonomous']),
    commandTimeoutSec: z.number().int().min(5).max(3600),
    maxOutputKb: z.number().int().min(16).max(16_384),
    checkpointBeforeAgentTurns: z.boolean(),
    approvalTimeoutSec: z.number().int().min(15).max(86_400),
  }),
  updates: z.object({
    channel: z.enum(['stable', 'beta']),
    checkOnStartup: z.boolean(),
    autoDownload: z.boolean(),
  }),
  mcp: z.object({ externalAccessEnabled: z.boolean() }),
  telemetry: z.object({ enabled: z.literal(false) }),
}) satisfies z.ZodType<SettingsDTO>;

export function defaultSettings(): SettingsDTO {
  return {
    theme: 'system',
    privacy: { mode: 'ask', redactHomePath: true },
    execution: {
      defaultPreset: 'balanced',
      commandTimeoutSec: 300,
      maxOutputKb: 512,
      checkpointBeforeAgentTurns: true,
      approvalTimeoutSec: 600,
    },
    updates: { channel: 'stable', checkOnStartup: true, autoDownload: false },
    mcp: { externalAccessEnabled: false },
    telemetry: { enabled: false },
  };
}

const onboardingSchema = z.object({
  steps: z.record(z.string(), z.enum(['pending', 'completed', 'skipped'])),
  completedAt: z.string().nullable(),
});

function defaultOnboarding(): OnboardingState {
  const steps = Object.fromEntries(ONBOARDING_STEPS.map((s) => [s, 'pending'])) as Record<OnboardingStep, OnboardingStepStatus>;
  return { steps, completedAt: null };
}

interface SettingsFile {
  schemaVersion: number;
  settings: SettingsDTO;
  onboarding: OnboardingState;
}

type Migration = (doc: Record<string, unknown>) => Record<string, unknown>;

/** Ordered migrations: index N migrates schemaVersion N → N+1. */
const MIGRATIONS: Migration[] = [];

function deepMerge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const current = out[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && current && typeof current === 'object') {
      out[k] = deepMerge(current, v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

/**
 * Versioned settings store. Before any migration the old file is copied to
 * `settings.backups/` so a user can always roll back by restoring it.
 */
export class SettingsService {
  private doc: SettingsFile | undefined;
  private readonly file: string;
  private readonly backupsDir: string;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(s: SettingsDTO) => void>();

  constructor(dataDir: string) {
    this.file = join(dataDir, 'settings.json');
    this.backupsDir = join(dataDir, 'settings.backups');
  }

  onChange(listener: (s: SettingsDTO) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async load(): Promise<SettingsFile> {
    if (this.doc) return this.doc;
    let raw: Record<string, unknown> | undefined;
    try {
      raw = await readJsonFile<Record<string, unknown>>(this.file);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      await quarantine(this.file);
      raw = undefined;
    }
    if (!raw) {
      this.doc = { schemaVersion: SETTINGS_SCHEMA_VERSION, settings: defaultSettings(), onboarding: defaultOnboarding() };
      return this.doc;
    }
    let migrated = raw;
    let version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 0;
    if (version < SETTINGS_SCHEMA_VERSION) {
      await mkdir(this.backupsDir, { recursive: true });
      await copyFile(this.file, join(this.backupsDir, `settings.v${version}.${Date.now()}.json`));
      while (version < SETTINGS_SCHEMA_VERSION) {
        const m = MIGRATIONS[version];
        if (m) migrated = m(migrated);
        version++;
      }
    }
    const settings = settingsSchema.safeParse(deepMerge(defaultSettings(), migrated.settings));
    const onboarding = onboardingSchema.safeParse(migrated.onboarding);
    const base = defaultOnboarding();
    this.doc = {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      settings: settings.success ? settings.data : defaultSettings(),
      onboarding: onboarding.success
        ? { steps: { ...base.steps, ...(onboarding.data.steps as Record<OnboardingStep, OnboardingStepStatus>) }, completedAt: onboarding.data.completedAt }
        : base,
    };
    return this.doc;
  }

  private persist(mutate: (doc: SettingsFile) => void): Promise<SettingsFile> {
    const run = async (): Promise<SettingsFile> => {
      const doc = structuredClone(await this.load());
      mutate(doc);
      doc.settings = settingsSchema.parse(doc.settings);
      await writeJsonFile(this.file, doc);
      this.doc = doc;
      return doc;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async get(): Promise<SettingsDTO> {
    return structuredClone((await this.load()).settings);
  }

  async update(patch: unknown): Promise<SettingsDTO> {
    const doc = await this.persist((d) => {
      d.settings = deepMerge(d.settings, patch);
      d.settings.telemetry = { enabled: false };
    });
    for (const l of this.listeners) l(structuredClone(doc.settings));
    return structuredClone(doc.settings);
  }

  async getOnboarding(): Promise<OnboardingState> {
    return structuredClone((await this.load()).onboarding);
  }

  async updateOnboarding(step: OnboardingStep, status: OnboardingStepStatus): Promise<OnboardingState> {
    const doc = await this.persist((d) => {
      d.onboarding.steps[step] = status;
    });
    return structuredClone(doc.onboarding);
  }

  async finishOnboarding(): Promise<OnboardingState> {
    const doc = await this.persist((d) => {
      for (const s of ONBOARDING_STEPS) if (d.onboarding.steps[s] === 'pending') d.onboarding.steps[s] = 'skipped';
      d.onboarding.steps.workspace = 'completed';
      d.onboarding.completedAt = nowIso();
    });
    return structuredClone(doc.onboarding);
  }

  async resetOnboarding(): Promise<OnboardingState> {
    const doc = await this.persist((d) => {
      d.onboarding = defaultOnboarding();
    });
    return structuredClone(doc.onboarding);
  }
}
