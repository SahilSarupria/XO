/**
 * G2j — the goal-kinds measure and the release record it writes: the in-repo set is synthetic and releases nothing; a real blind set
 * is read only from outside the repository, and releases a kind only with 30 or more of its goals passing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGoalReleases } from '@xo/understanding';
import { goalKindsSuite, goalReleases, loadGoalSet, releasesFrom, runGoalSet } from '../suites/goal-kinds.js';

const SET = fileURLToPath(new URL('../sets/goal-kinds/', import.meta.url));

test('G2j: the in-repo set is measured kind by kind and releases nothing', async () => {
  const r = await goalKindsSuite.run();
  assert.ok(r.measures.some((m) => m.id === 'goal-kinds/message'));
  const releases = await goalReleases({}, [], { at: '2026-12-19' });
  assert.ok(Object.values(releases.kinds).every((k) => k?.released === false));
  assert.match(releases.kinds.message!.why, /synthetic/);
  // the committed release record is the one this set writes: it releases nothing either
  const shipped = readGoalReleases(
    JSON.parse(readFileSync(fileURLToPath(new URL('../../../apps/api/goal-releases.json', import.meta.url)), 'utf8')),
  );
  assert.deepEqual(shipped.problems, []);
  assert.ok(Object.values(shipped.releases.kinds).every((k) => k?.released === false));
});

test('G2j: a real blind set releases a kind only with 30 goals of it passing, and is refused inside the repository', async () => {
  const labels = JSON.parse(readFileSync(join(SET, 'labels.json'), 'utf8')) as { goals: { id: string; goal: string; kinds?: string[] }[] };
  const inRepo = mkdtempSync(join(fileURLToPath(new URL('../', import.meta.url)), '.tmp-goals-'));
  const outside = mkdtempSync(join(tmpdir(), 'xo-goals-'));
  try {
    // thirty "list" goals that pass, as a blind labeller might write them, and the rest of the set as it is
    const lists = Array.from({ length: 30 }, (_, i) => ({
      id: `extra${i}`,
      goal: 'List the members in Pune',
      kinds: ['list'],
      list: 'members.csv',
    }));
    for (const dir of [inRepo, outside]) {
      cpSync(SET, dir, { recursive: true });
      writeFileSync(
        join(dir, 'labels.json'),
        JSON.stringify({ ...labels, provenance: 'real', labelledWith: 'blind', goals: [...labels.goals, ...lists] }),
      );
    }
    assert.throws(() => loadGoalSet(inRepo), /outside the repository/);
    const set = loadGoalSet(outside);
    const releases = releasesFrom(set, await runGoalSet(set), [], { at: '2026-12-19' });
    assert.equal(releases.kinds.list!.released, true);
    assert.equal(releases.kinds.list!.goals, 35);
    assert.match(releases.kinds.message!.why, /only 7 of its goals are in the set; 30 are needed/);
    assert.deepEqual(readGoalReleases(releases).problems, [], 'what it writes is a record the instance honours');
    const ext = await goalKindsSuite.runExternal!({ externalSets: { 'goal-kinds': outside }, repoRoot: '' });
    assert.equal(ext!.suite, 'goal-kinds-external');
    assert.ok(
      ext!.notes.every((n) => !n.startsWith('Miss')),
      'what a real set holds is never listed',
    );
  } finally {
    rmSync(inRepo, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
