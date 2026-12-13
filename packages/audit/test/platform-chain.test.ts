// S7: the platform log is chained and anchored, and a one-byte edit is detected.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { FileAuditStore, SYSTEM_ACTOR } from '../src/index.js';
import { controller, principal } from './helpers.js';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
const retention = { defaultRetentionMs: 86_400_000, minimumRetentionMs: 1000 };
const draft = (n: number) => ({ type: 'access.denied' as const, action: `act-${n}`, outcome: 'denied' as const, actor: SYSTEM_ACTOR });

async function store(opts: Partial<Parameters<typeof FileAuditStore.open>[0]> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'xo-s7-'));
  dirs.push(dir);
  return { dir, s: await FileAuditStore.open({ dir, retention, ...opts }) };
}

describe('S7: the platform log is a hash chain', () => {
  it('a fresh log verifies; a one-byte edit, a removed line and a moved line are each found and named', async () => {
    const { dir, s } = await store({ integrityKey: randomBytes(32) });
    for (let i = 1; i <= 5; i++) assert.ok((await s.append(draft(i))).ok);
    const good = await s.verifyChain();
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.equal(good.records, 5);
    const file = join(dir, 'audit.jsonl');
    const original = await readFile(file, 'utf8');
    // one byte
    await writeFile(file, original.replace('act-3', 'act-4'));
    const edited = await s.verifyChain();
    assert.equal(edited.ok, false);
    assert.match(edited.problem!.reason, /edited/);
    assert.equal(edited.problem!.seq, 3);
    // a line removed
    const lines = original.trimEnd().split('\n');
    await writeFile(file, [...lines.slice(0, 2), ...lines.slice(3)].join('\n') + '\n');
    assert.match((await s.verifyChain()).problem!.reason, /removed, added or moved/);
    // two lines swapped
    await writeFile(file, [lines[0], lines[2], lines[1], ...lines.slice(3)].join('\n') + '\n');
    assert.equal((await s.verifyChain()).ok, false);
  });

  it('every append publishes the new head to the anchor, and an anchor exposes a consistent full rewrite', async () => {
    const anchors: { seq: number; hash: string }[] = [];
    const { dir, s } = await store({ anchor: async (h) => void anchors.push({ seq: h.seq, hash: h.hash }) });
    for (let i = 1; i <= 3; i++) await s.append(draft(i));
    assert.deepEqual(
      anchors.map((a) => a.seq),
      [1, 2, 3],
    );
    assert.equal((await s.verifyChain(anchors)).ok, true);
    // without a key, someone with write access can recompute the whole chain; the anchors still catch it
    const forged = await store();
    for (let i = 1; i <= 3; i++) await forged.s.append({ ...draft(i), action: `forged-${i}` });
    await writeFile(join(dir, 'audit.jsonl'), await readFile(join(forged.dir, 'audit.jsonl'), 'utf8'));
    const r = await s.verifyChain(anchors);
    assert.equal(r.ok, false);
    assert.match(r.problem!.reason, /anchor does not match/);
  });

  it('a purge keeps the chain verifiable from where it resumes', async () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const { s } = await store({ clock: () => now });
    for (let i = 1; i <= 4; i++) await s.append(draft(i));
    now = new Date('2026-01-03T00:00:00Z');
    await s.append(draft(5));
    const g = await controller().authorize(principal('service', 'auditor'), 'purge');
    assert.ok(g.ok);
    const p = await s.purge(g.value);
    assert.ok(p.ok && p.value.purged === 4, JSON.stringify(p));
    const v = await s.verifyChain();
    assert.equal(v.ok, true, JSON.stringify(v));
  });
});
