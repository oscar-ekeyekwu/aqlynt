import { promises as fsp } from 'node:fs';
import { basename, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { SkillDTO, SkillDetailDTO, SkillLoadError } from '../../shared/models';
import { AqlyntError, ErrorCodes } from '../util/errors';
import { ensureDir, pathExists } from '../util/fs';

export const MAX_SKILL_BODY = 8000;

const taskCategory = z.enum(['understand', 'architecture', 'implement', 'debug', 'refactor', 'review', 'security', 'database', 'test', 'readiness', 'general']);

export const skillFrontmatterSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, 'id must be kebab-case (2–64 chars)'),
    name: z.string().min(1).max(120),
    description: z.string().min(1).max(500),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/, 'version must be semver'),
    category: taskCategory,
    objective: z.string().min(1).max(2000),
    requiredContext: z.array(z.string().max(500)).max(30),
    tools: z.array(z.string().regex(/^[a-z_]+$/)).max(40),
    steps: z.array(z.string().max(1000)).min(1).max(40),
    outputs: z.array(z.string().max(500)).min(1).max(30),
    verification: z.array(z.string().max(500)).min(1).max(30),
    author: z.string().max(120).optional(),
    license: z.string().max(60).optional(),
    tags: z.array(z.string().max(40)).max(20).optional(),
  })
  .strict();

export type SkillFrontmatter = z.infer<typeof skillFrontmatterSchema>;

export interface LoadedSkill extends SkillFrontmatter {
  body: string;
  source: SkillDTO['source'];
  path: string;
  overridden?: boolean;
}

export function parseSkillFile(text: string): { frontmatter: SkillFrontmatter; body: string } {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error('SKILL.md must start with YAML frontmatter delimited by ---');
  const raw = parseYaml(m[1]!) as unknown;
  const parsed = skillFrontmatterSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '));
  }
  const body = m[2]!.trim();
  if (body.length > MAX_SKILL_BODY) throw new Error(`Skill body exceeds ${MAX_SKILL_BODY} characters (${body.length})`);
  return { frontmatter: parsed.data, body };
}

/**
 * Engineering skills: reusable, provider-independent playbooks. Sources, in increasing precedence:
 * built-in (shipped) → community (imported) → user. A higher-precedence skill with the same id overrides.
 */
export class SkillRegistry {
  private skills = new Map<string, LoadedSkill>();
  private errors: SkillLoadError[] = [];
  private loaded = false;

  constructor(
    private readonly dirs: { builtin: string; community: string; user: string },
    private readonly toolNames: () => string[],
  ) {}

  private async loadDir(dir: string, source: SkillDTO['source']): Promise<LoadedSkill[]> {
    const out: LoadedSkill[] = [];
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const file = join(dir, e.name, 'SKILL.md');
      if (!(await pathExists(file))) continue;
      try {
        const { frontmatter, body } = parseSkillFile(await fsp.readFile(file, 'utf8'));
        if (frontmatter.id !== e.name) throw new Error(`id "${frontmatter.id}" must match its folder name "${e.name}"`);
        out.push({ ...frontmatter, body, source, path: file });
      } catch (err) {
        this.errors.push({ path: file, message: (err as Error).message });
      }
    }
    return out;
  }

  async reload(): Promise<{ skills: SkillDTO[]; errors: SkillLoadError[] }> {
    this.errors = [];
    const map = new Map<string, LoadedSkill>();
    for (const [dir, source] of [
      [this.dirs.builtin, 'builtin'],
      [this.dirs.community, 'community'],
      [this.dirs.user, 'user'],
    ] as const) {
      for (const s of await this.loadDir(dir, source)) {
        const prev = map.get(s.id);
        map.set(s.id, prev ? { ...s, overridden: true } : s);
      }
    }
    this.skills = map;
    this.loaded = true;
    return { skills: this.listSync(), errors: this.errors };
  }

  private listSync(): SkillDTO[] {
    const tools = new Set(this.toolNames());
    return [...this.skills.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        version: s.version,
        source: s.source,
        category: s.category,
        tools: s.tools,
        missingTools: s.tools.filter((t) => !tools.has(t)),
        ...(s.overridden ? { overridden: true } : {}),
        path: s.path,
      }));
  }

  async list(): Promise<{ skills: SkillDTO[]; errors: SkillLoadError[] }> {
    if (!this.loaded) return this.reload();
    return { skills: this.listSync(), errors: this.errors };
  }

  async get(id: string): Promise<SkillDetailDTO> {
    if (!this.loaded) await this.reload();
    const s = this.skills.get(id);
    if (!s) throw new AqlyntError(ErrorCodes.NotFound, `Unknown skill: ${id}`);
    const dto = this.listSync().find((x) => x.id === id)!;
    return {
      ...dto,
      objective: s.objective,
      requiredContext: s.requiredContext,
      steps: s.steps,
      outputs: s.outputs,
      verification: s.verification,
      body: s.body,
      ...(s.author ? { author: s.author } : {}),
      ...(s.license ? { license: s.license } : {}),
    };
  }

  /** Validate a skill folder and copy it into the user or community skills directory. */
  async import(folder: string, source: 'user' | 'community'): Promise<SkillDTO> {
    const file = join(folder, 'SKILL.md');
    const text = await fsp.readFile(file, 'utf8').catch(() => {
      throw new AqlyntError(ErrorCodes.InvalidInput, `No SKILL.md found in ${folder}`);
    });
    let parsed: ReturnType<typeof parseSkillFile>;
    try {
      parsed = parseSkillFile(text);
    } catch (err) {
      throw new AqlyntError(ErrorCodes.InvalidInput, `Invalid skill: ${(err as Error).message}`);
    }
    const target = join(source === 'user' ? this.dirs.user : this.dirs.community, parsed.frontmatter.id);
    await ensureDir(target);
    // Only SKILL.md and plain reference files are copied (no executables are ever run from skills).
    for (const e of await fsp.readdir(folder, { withFileTypes: true })) {
      if (!e.isFile()) continue;
      if (!/\.(md|txt|json|ya?ml)$/i.test(e.name)) continue;
      await fsp.copyFile(join(folder, e.name), join(target, basename(e.name)));
    }
    await this.reload();
    const dto = this.listSync().find((s) => s.id === parsed.frontmatter.id);
    if (!dto) throw new AqlyntError(ErrorCodes.Internal, 'Imported skill failed to load');
    return dto;
  }

  async remove(id: string): Promise<void> {
    if (!this.loaded) await this.reload();
    const s = this.skills.get(id);
    if (!s) throw new AqlyntError(ErrorCodes.NotFound, `Unknown skill: ${id}`);
    if (s.source === 'builtin') throw new AqlyntError(ErrorCodes.PermissionDenied, 'Built-in skills cannot be removed (override them with a user skill instead).');
    await fsp.rm(join(s.path, '..'), { recursive: true, force: true });
    await this.reload();
  }

  /** Render a skill into a provider-independent prompt for any agent runtime. */
  async renderPrompt(id: string, task: string): Promise<string> {
    const s = await this.get(id);
    const list = (items: string[]): string => items.map((i, n) => `${n + 1}. ${i}`).join('\n');
    return [
      `# Skill: ${s.name} (v${s.version})`,
      `Objective: ${s.objective}`,
      s.requiredContext.length ? `## Required context\n${s.requiredContext.map((c) => `- ${c}`).join('\n')}` : '',
      s.tools.length ? `## Aqlynt tools to use (via the "aqlynt" MCP server)\n${s.tools.map((t) => `- ${t}${s.missingTools.includes(t) ? ' (unavailable in this session)' : ''}`).join('\n')}` : '',
      `## Steps\n${list(s.steps)}`,
      `## Expected outputs\n${s.outputs.map((o) => `- ${o}`).join('\n')}`,
      `## Verification criteria\n${s.verification.map((v) => `- ${v}`).join('\n')}`,
      s.body ? `## Playbook\n${s.body}` : '',
      `## Rules\n- Propose file changes only via propose_change; never claim a change is applied unless the tool says so.\n- Record unverified conclusions with record_finding (they are stored as hypotheses).\n- Distinguish verified facts (with evidence) from hypotheses in your report.`,
      `## Task\n${task}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
}
