import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_NAMES } from '../src/core/tools/catalog';
import { SkillRegistry, parseSkillFile } from '../src/core/skills/skills';
import { runAnalyzers } from '../src/core/intelligence/analyzers';
import { KnowledgeService } from '../src/core/intelligence/knowledge';
import { buildProjectIndex } from '../src/core/projects/indexer';
import { ProjectWorkspace } from '../src/core/projects/workspace';
import { BUILTIN_SKILLS, makeProject, tempDir } from './helpers';

const EXPECTED_SKILLS = [
  'architecture-analysis',
  'bug-investigation',
  'code-review',
  'database-optimisation',
  'feature-implementation',
  'production-readiness',
  'refactoring',
  'security-assessment',
  'test-generation',
  'understand-project',
];

describe('engineering skills', () => {
  it('ships 10 valid built-in skills that only reference real tools', async () => {
    const dir = await tempDir();
    const reg = new SkillRegistry({ builtin: BUILTIN_SKILLS, community: join(dir, 'c'), user: join(dir, 'u') }, () => TOOL_NAMES);
    const { skills, errors } = await reg.reload();
    expect(errors).toEqual([]);
    expect(skills.map((s) => s.id).sort()).toEqual(EXPECTED_SKILLS);
    for (const s of skills) {
      expect(s.missingTools, s.id).toEqual([]);
      const d = await reg.get(s.id);
      expect(d.steps.length).toBeGreaterThan(2);
      expect(d.verification.length).toBeGreaterThan(0);
    }
    const prompt = await reg.renderPrompt('code-review', 'Review my change');
    expect(prompt).toContain('# Skill:');
    expect(prompt).toContain('## Verification criteria');
    expect(prompt).toContain('Review my change');
  });

  it('user skills override built-ins; invalid skills are reported, not loaded', async () => {
    const dir = await tempDir();
    const user = join(dir, 'u');
    await mkdir(join(user, 'code-review'), { recursive: true });
    await writeFile(
      join(user, 'code-review', 'SKILL.md'),
      `---\nid: code-review\nname: Team review\ndescription: Our review rules.\nversion: 2.0.0\ncategory: review\nobjective: Review like us.\nrequiredContext: []\ntools: [git_diff]\nsteps: [Read the diff]\noutputs: [Findings]\nverification: [Every finding cites a line]\n---\nBody`,
    );
    await mkdir(join(user, 'broken'), { recursive: true });
    await writeFile(join(user, 'broken', 'SKILL.md'), '---\nid: broken\nname: x\n---\n');
    const reg = new SkillRegistry({ builtin: BUILTIN_SKILLS, community: join(dir, 'c'), user }, () => TOOL_NAMES);
    const { skills, errors } = await reg.reload();
    const review = skills.find((s) => s.id === 'code-review')!;
    expect(review).toMatchObject({ source: 'user', name: 'Team review', overridden: true });
    expect(errors.some((e) => e.path.includes('broken'))).toBe(true);
    expect(() => parseSkillFile('no frontmatter')).toThrow();
    await expect(reg.remove('understand-project')).rejects.toMatchObject({ code: 'permission_denied' });
  });

  it('imports a community skill folder after validation', async () => {
    const dir = await tempDir();
    const src = join(dir, 'incoming', 'perf-audit');
    await mkdir(src, { recursive: true });
    await writeFile(
      join(src, 'SKILL.md'),
      `---\nid: perf-audit\nname: Performance audit\ndescription: Find hot paths.\nversion: 1.0.0\ncategory: general\nobjective: Find slow code.\nrequiredContext: []\ntools: [search_text]\nsteps: [Profile]\noutputs: [Report]\nverification: [Numbers included]\nauthor: Community\nlicense: MIT\ntags: [perf]\n---\nPlaybook`,
    );
    await writeFile(join(src, 'run.sh'), 'rm -rf /');
    const reg = new SkillRegistry({ builtin: BUILTIN_SKILLS, community: join(dir, 'c'), user: join(dir, 'u') }, () => TOOL_NAMES);
    const s = await reg.import(src, 'community');
    expect(s).toMatchObject({ id: 'perf-audit', source: 'community' });
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(join(dir, 'c', 'perf-audit'))).toEqual(['SKILL.md']); // executables are never copied
  });
});

describe('project intelligence', () => {
  it('derives verified facts with evidence, detects staleness, and keeps agent findings as hypotheses', async () => {
    const root = await makeProject({
      'package.json': JSON.stringify({ name: 'svc', main: 'src/index.ts', scripts: { test: 'vitest', build: 'tsc' }, dependencies: { express: '1' }, devDependencies: { vitest: '1' } }),
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      '.editorconfig': '[*]\nindent_style = space\nindent_size = 2\n',
      'src/index.ts': 'export function main() {}\n// TODO: handle errors\n',
      'src/routes/users.ts': 'export class UsersRoute {}\n',
      'src/routes/users.test.ts': 'test("x", () => {});\n',
      'docs/adr/0001-use-express.md': '# Use Express\n\nStatus: Accepted\n',
      '.github/workflows/ci.yml': 'on: push\n',
    });
    const ws = await ProjectWorkspace.open(root);
    const idx = await buildProjectIndex('p', ws);
    expect(idx.summary.languages[0]!.language).toBe('TypeScript');
    expect(idx.summary.entryPoints).toContain('src/index.ts');
    expect(idx.summary.manifests[0]).toMatchObject({ kind: 'npm', name: 'svc', dependencies: ['express'] });

    const facts = await runAnalyzers(ws, idx);
    const keys = facts.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['architecture:overview', 'entrypoint:src/index.ts', 'dependency:package.json', 'convention:editorconfig', 'convention:typescript', 'convention:tests', 'convention:ci', 'decision:docs/adr/0001-use-express.md', 'issue:markers']));
    expect(facts.find((f) => f.key === 'convention:typescript')!.statement).toContain('strict mode enabled');
    expect(facts.find((f) => f.kind === 'decision')!.statement).toContain('accepted');

    const dir = await tempDir();
    const store = new KnowledgeService(() => dir).forProject('p');
    await store.applyAnalyzerFacts(ws, facts);
    expect((await store.summary()).byStatus.verified).toBe(facts.length);

    const hyp = await store.addHypothesis(ws, { kind: 'finding', title: 'Users route lacks auth', statement: 'No auth middleware', evidence: ['src/routes/users.ts'], sourceFiles: ['src/routes/users.ts'], actor: { kind: 'agent', agentId: 'x' } });
    expect(hyp.status).toBe('hypothesis');

    await writeFile(join(root, 'tsconfig.json'), '{ "compilerOptions": { "strict": false } }');
    await writeFile(join(root, 'src/routes/users.ts'), 'export class UsersRoute { auth = true }\n');
    expect(await store.checkStaleness(ws)).toBeGreaterThanOrEqual(2);
    const ts = (await store.list()).find((f) => f.title === 'TypeScript configuration')!;
    expect(ts.status).toBe('stale');
    expect(ts.staleReason).toContain('tsconfig.json');

    // Controlled refresh re-verifies analyzer facts; agent hypotheses are never auto-promoted.
    await store.applyAnalyzerFacts(ws, await runAnalyzers(ws, await buildProjectIndex('p', ws)));
    const refreshed = await store.list();
    expect(refreshed.find((f) => f.title === 'TypeScript configuration')!).toMatchObject({ status: 'verified' });
    expect(refreshed.find((f) => f.id === hyp.id)!.status).toBe('stale');
    const verified = await store.setStatus(hyp.id, 'verified');
    expect(verified.provenance.evidence.some((e) => e.includes('Verified by the user'))).toBe(true);
  });
});
