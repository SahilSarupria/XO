/**
 * K1 — the organisation-reading measure: the in-repo set is scored now and as before K1, and a real blind set is read only from
 * outside the repository, reported by hash and counts, its misses never listed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReadingSet, measureReadingSet, organisationReadingSuite } from '../suites/organisation-reading.js';

const SET = fileURLToPath(new URL('../sets/organisation-reading/', import.meta.url));

test('K1: the in-repo set is measured now and as before K1, with the questions asked compared', async () => {
  const r = await organisationReadingSuite.run();
  const v = (id: string) => r.measures.find((m) => m.id === `organisation-reading/${id}`)!.value!;
  assert.ok(v('column-roles') > v('column-roles-before-k1'));
  assert.ok(v('kinds-told') > v('kinds-told-before-k1'));
  assert.ok(v('questions-added') <= 0);
  assert.equal(r.sets[0]!.provenance, 'synthetic');
});

test('K1: a real labelled set is refused inside the repository and read where it lies outside it', async () => {
  const labels = JSON.parse(readFileSync(join(SET, 'labels.json'), 'utf8')) as Record<string, unknown>;
  const inRepo = mkdtempSync(join(fileURLToPath(new URL('../', import.meta.url)), '.tmp-reading-'));
  const outside = mkdtempSync(join(tmpdir(), 'xo-reading-'));
  try {
    for (const dir of [inRepo, outside]) {
      cpSync(SET, dir, { recursive: true });
      writeFileSync(join(dir, 'labels.json'), JSON.stringify({ ...labels, provenance: 'real', labelledWith: 'blind' }));
    }
    assert.throws(() => loadReadingSet(inRepo), /outside the repository/);
    const set = loadReadingSet(outside);
    const m = await measureReadingSet(set);
    assert.equal(m.now.columns, 46);
    const r = await organisationReadingSuite.runExternal!({ externalSets: { 'organisation-reading': outside }, repoRoot: '' });
    assert.equal(r!.suite, 'organisation-reading-external');
    assert.equal(r!.sets[0]!.contentHash, set.hash);
    assert.ok(
      r!.notes.every((n) => !n.startsWith('Miss:')),
      'what a real set holds is never listed',
    );
    // a label that is not a role is refused
    const bad = JSON.parse(readFileSync(join(outside, 'labels.json'), 'utf8')) as { workbooks: { columns: Record<string, unknown> }[] };
    bad.workbooks[0]!.columns['Email'] = 'mailbox';
    writeFileSync(join(outside, 'labels.json'), JSON.stringify(bad));
    assert.throws(() => loadReadingSet(outside), /unknown role "mailbox"/);
  } finally {
    rmSync(inRepo, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
