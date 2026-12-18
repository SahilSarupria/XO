/**
 * G2j end to end: every design says which kinds of goal it is and whether each is released here; with the gate enforced, a design of
 * a kind not released is refused at approval (and audited); a release record that rests on a passing blind set of 30 real goals
 * lets it through; a record that claims a release without one is not honoured, and says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';

type Design = {
  designId: string;
  digest: string;
  trace: { release: { gate: string; released: boolean; approvable: boolean; kinds: { kind: string; released: boolean; why: string }[] } };
};
const LIST = 'Member,Email,City\nAsha Rao,asha@a.example,Pune\nRavi Shah,ravi@a.example,Mumbai\nChen Wei,chen@a.example,Pune\n';
const GOAL = 'Email each member in Pune about the new timetable';

const record = (message: Record<string, unknown>) => ({ format: 'xo-goal-releases/1', kinds: { message } });
const blind = {
  set: { id: 'blind-goals', version: '1', contentHash: 'a'.repeat(64), provenance: 'real', labelledWith: 'blind' },
  goals: 32,
  passed: 30,
  threshold: 0.9,
  at: '2026-12-19',
};

async function design(server: TestServer): Promise<{ base: string; d: Design }> {
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(LIST))).status, 201);
  const made = await server.request('POST', `${base}/workflow-designs`, { goal: GOAL });
  assert.equal(made.status, 201, made.bodyText);
  return { base, d: made.json<{ designs: Design[] }>().designs[0]! };
}
const approve = (server: TestServer, base: string, d: Design) =>
  server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true });

test('G2j: by default a design says its kind is not yet released, and may still be approved', async () => {
  await withTempDir('xo-g2j-warn-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const { base, d } = await design(server);
      assert.equal(d.trace.release.gate, 'warn');
      assert.deepEqual(
        d.trace.release.kinds.map((k) => [k.kind, k.released]),
        [['message', false]],
      );
      assert.match(d.trace.release.kinds[0]!.why, /synthetic/);
      assert.equal(d.trace.release.approvable, true);
      assert.equal((await approve(server, base, d)).status, 201);
      const g = await server.request('GET', '/instance/goal-releases');
      assert.equal(g.status, 200);
      const body = g.json<{ gate: string; source: string; minGoals: number; kinds: { kind: string; released: boolean }[] }>();
      assert.equal(body.source, 'shipped');
      assert.equal(body.minGoals, 30);
      assert.ok(
        body.kinds.every((k) => !k.released),
        'this build releases no kind',
      );
    } finally {
      await server.stop();
    }
  });
});

test('G2j: enforced, a kind not released is refused at approval; a passing blind set releases it; a claim without one does not', async () => {
  await withTempDir('xo-g2j-enforce-', async (dir) => {
    const releases = join(dir, 'releases.json');
    await writeFile(releases, JSON.stringify(record({ ...blind, released: false, why: 'not yet run' })));
    const env = { ...process.env, XO_GOAL_RELEASE_GATE: 'enforce', XO_GOAL_RELEASES: releases };
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), env });
    try {
      const { base, d } = await design(server);
      assert.equal(d.trace.release.approvable, false);
      const refused = await approve(server, base, d);
      assert.equal(refused.status, 412, refused.bodyText);
      assert.match(refused.bodyText, /writing to each record has not/);
      const audit = await server.request('GET', `${base}/audit/events`);
      assert.ok(audit.bodyText.includes('workflow_design.release_refused'), audit.bodyText.slice(0, 300));

      // a record claiming a release from a synthetic set is not honoured
      await writeFile(
        releases,
        JSON.stringify(record({ ...blind, set: { ...blind.set, provenance: 'synthetic' }, released: true, why: 'trust me' })),
      );
      assert.equal((await approve(server, base, d)).status, 412);
      const g = (await server.request('GET', '/instance/goal-releases')).json<{ source: string; problems: string[] }>();
      assert.equal(g.source, 'operator');
      assert.match(g.problems.join(' '), /does not rest on a passing blind set of 30 real goals/);

      // the passing blind set releases the kind: read at approval time, the same design is now approved
      await writeFile(releases, JSON.stringify(record({ ...blind, released: true, why: '30 of 32 blind goals passed' })));
      const ok = await approve(server, base, d);
      assert.equal(ok.status, 201, ok.bodyText);
    } finally {
      await server.stop();
    }
  });
});
