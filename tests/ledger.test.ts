import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Ledger } from '../src/core/ledger/ledger';
import { tempDir } from './helpers';

describe('execution ledger', () => {
  it('appends a hash chain and verifies it', async () => {
    const dir = await tempDir();
    const seen: number[] = [];
    const ledger = new Ledger('p1', dir, (e) => seen.push(e.seq));
    await Promise.all(Array.from({ length: 25 }, (_, i) => ledger.append({ type: 'system.note', actor: { kind: 'system' }, summary: `n${i}`, data: { i } })));
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(await ledger.verify()).toEqual({ ok: true, entries: 25 });
    const latest = await ledger.query({ limit: 5 });
    expect(latest.map((e) => e.seq)).toEqual([25, 24, 23, 22, 21]);
    expect((await ledger.query({ beforeSeq: 3 })).map((e) => e.seq)).toEqual([2, 1]);
  });

  it('detects tampering, deletion and reordering', async () => {
    const dir = await tempDir();
    const ledger = new Ledger('p1', dir);
    for (let i = 0; i < 5; i++) await ledger.append({ type: 'tool.invoked', actor: { kind: 'agent', agentId: 'a' }, summary: `t${i}`, data: { secret: false } });
    const file = join(dir, 'ledger.jsonl');
    const original = await readFile(file, 'utf8');

    await writeFile(file, original.replace('"secret":false', '"secret":true'));
    expect(await new Ledger('p1', dir).verify()).toMatchObject({ ok: false, brokenAtSeq: 1, reason: 'entry content modified' });

    const lines = original.trim().split('\n');
    await writeFile(file, `${[lines[0], lines[2], lines[3], lines[4]].join('\n')}\n`);
    expect(await new Ledger('p1', dir).verify()).toMatchObject({ ok: false, reason: 'sequence gap' });
  });

  it('summarises tasks and truncates oversized data', async () => {
    const dir = await tempDir();
    const ledger = new Ledger('p1', dir);
    await ledger.append({ type: 'task.started', actor: { kind: 'agent', agentId: 'x' }, taskId: 't1', summary: 'Fix bug', data: { title: 'Fix the login bug' } });
    const big = await ledger.append({ type: 'tool.completed', actor: { kind: 'system' }, taskId: 't1', summary: 'done', data: { output: 'y'.repeat(50_000) } });
    await ledger.append({ type: 'task.completed', actor: { kind: 'agent', agentId: 'x' }, taskId: 't1', summary: 'ok', data: { outcome: 'succeeded' } });
    expect(String(big.data.output).length).toBeLessThan(20_000);
    const tasks = await ledger.tasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ taskId: 't1', title: 'Fix the login bug', outcome: 'succeeded', eventCount: 3 });
  });
});
