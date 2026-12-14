/**
 * G15 — a schedule slot missed while XO was down, for plans built from goals, by the instance's stated policy:
 *   - `run_latest` (default): the most recent missed slot runs on restart if it ended within 24 hours, recorded as late, and the
 *     slots before it are recorded as skipped; older than that, nothing runs and the trigger says why.
 *   - `skip`: none runs, and the trigger says so.
 *   - A slot from before XO first watched the plan is never run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotsSince, localInstant } from '@xo/understanding';
import { TestServer, withTempDir } from './test-helpers.js';
import { runDuePlans, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';

type Triggers = {
  lastOutcome?: string;
  missed?: { slots: number; ran?: string; skipped: string[] };
  missedSlotPolicy: string;
};

test('G15: the slots a schedule passed, in its own time zone', () => {
  const daily = { every: 'day' as const, at: '07:00', timezone: 'Asia/Kolkata' };
  // 2026-07-04 06:00 IST: the slots after 07-01 are 07-02 and 07-03
  const now = localInstant(2026, 7, 4, 6, 0, 'Asia/Kolkata');
  assert.equal(now.toISOString(), '2026-07-04T00:30:00.000Z');
  const s = slotsSince(daily, now, '2026-07-01T07:00');
  assert.deepEqual(
    s.map((x) => x.key),
    ['2026-07-03T07:00', '2026-07-02T07:00'],
  );
  assert.equal(s[0]!.at.toISOString(), '2026-07-03T01:30:00.000Z');
  const weekly = { every: 'week' as const, at: '09:00', weekday: 5, timezone: 'UTC' };
  assert.deepEqual(
    slotsSince(weekly, new Date('2026-07-13T10:00:00Z'), '2026-06-26T09:00').map((x) => x.key),
    ['2026-07-10T09:00', '2026-07-03T09:00'],
  );
  const hourly = { every: 'hour' as const, timezone: 'UTC' };
  assert.deepEqual(
    slotsSince(hourly, new Date('2026-07-01T10:20:00Z'), '2026-07-01T07').map((x) => x.key),
    ['2026-07-01T10', '2026-07-01T09', '2026-07-01T08'],
  );
  // New York's daylight change: 09:00 local is 13:00 UTC in summer, 14:00 in winter
  assert.equal(localInstant(2026, 7, 1, 9, 0, 'America/New_York').toISOString(), '2026-07-01T13:00:00.000Z');
  assert.equal(localInstant(2026, 12, 1, 9, 0, 'America/New_York').toISOString(), '2026-12-01T14:00:00.000Z');
});

async function scheduled(
  goal: string,
  env: Record<string, string>,
  f: (h: {
    tick: (iso: string) => Promise<number>;
    triggers: () => Promise<Triggers>;
    runs: () => Promise<{ trigger: string }[]>;
  }) => Promise<void>,
) {
  await withTempDir('xo-g15-', async (dataDir) => {
    await withTempDir('xo-g15-ws-', async (workspacesDir) => {
      const server = await TestServer.start({ workspaceDataDir: dataDir, workspacesDir, env }, 'owner@bakery.example');
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        await server.request(
          'POST',
          `${base}/sources?filename=orders.csv`,
          Buffer.from('Order No,Customer,Order Value\nB-1,Corner Cafe,1200\nB-2,Hill Deli,800\n'),
        );
        const made = await server.request('POST', `${base}/workflow-designs`, { goal, timezone: 'UTC' });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{ designs: { designId: string; digest: string }[] }>().designs[0]!;
        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const deps = {
          ...schedulerDepsFrom(workspacesDir, dataDir, {
            permissionManager: undefined as never,
            audit: { tryRecord: async () => true } as never,
            packageTrustPolicy: undefined as never,
          }),
          missedSlots: (env['XO_SCHEDULE_MISSED_SLOTS'] === 'skip' ? 'skip' : 'run_latest') as 'skip' | 'run_latest',
        };
        await f({
          tick: (iso) => runDuePlans(deps, new Date(iso)),
          triggers: async () =>
            (await server.request('GET', `${base}/constructed-workflows/${wf}/triggers`)).json<{ triggers: Triggers }>().triggers,
          runs: async () =>
            (await server.request('GET', `${base}/constructed-workflows/${wf}/runs`)).json<{ runs: { trigger: string }[] }>().runs,
        });
      } finally {
        await server.stop();
      }
    });
  });
}

test('G15 run_latest: the latest missed slot runs on restart and is recorded late; the ones before it are recorded skipped', async () => {
  await scheduled('Every day at 7am, tell me the total order value per customer', {}, async (h) => {
    assert.equal(await h.tick('2026-07-01T07:30:00Z'), 0, 'the first look: the slot before XO watched the plan never runs');
    // XO is down from 07-01 evening to 07-04 06:00: the slots of 07-02 and 07-03 passed
    assert.equal(await h.tick('2026-07-04T06:00:00Z'), 1, 'the 07-03 slot, which ended within 24 hours, runs now');
    const t = await h.triggers();
    assert.equal(t.missedSlotPolicy, 'run_latest');
    assert.deepEqual([t.missed?.slots, t.missed?.ran, t.missed?.skipped], [2, '2026-07-03T07:00', ['2026-07-02T07:00']]);
    assert.match(t.lastOutcome ?? '', /^late, for the slot missed at 2026-07-03T07:00/);
    assert.equal(await h.tick('2026-07-04T06:30:00Z'), 0, 'once');
    assert.equal(await h.tick('2026-07-04T07:01:00Z'), 1, 'then the day goes on as scheduled');
    assert.match((await h.triggers()).lastOutcome ?? '', /^on schedule/);
    assert.equal((await h.runs()).length, 2);
  });
});

test('G15 run_latest: a missed slot older than 24 hours does not run, and the trigger says why', async () => {
  await scheduled('Every Friday at 9am, tell me the total order value per customer', {}, async (h) => {
    assert.equal(await h.tick('2026-07-06T10:00:00Z'), 0);
    // down over Friday 07-10 09:00, back Monday 07-13
    assert.equal(await h.tick('2026-07-13T10:00:00Z'), 0);
    const t = await h.triggers();
    assert.match(t.lastOutcome ?? '', /skipped: missed 1 slot while XO was not running \(the latest ended more than 24 hours ago\)/);
    assert.deepEqual(t.missed?.skipped, ['2026-07-10T09:00']);
    assert.equal(await h.tick('2026-07-17T09:05:00Z'), 1, 'the next Friday runs');
  });
});

test('G15 skip: no missed slot runs, and the trigger says so', async () => {
  await scheduled('Every day at 7am, tell me the total order value per customer', { XO_SCHEDULE_MISSED_SLOTS: 'skip' }, async (h) => {
    assert.equal(await h.tick('2026-07-01T07:30:00Z'), 0);
    assert.equal(await h.tick('2026-07-03T06:00:00Z'), 0);
    const t = await h.triggers();
    assert.equal(t.missedSlotPolicy, 'skip');
    assert.match(t.lastOutcome ?? '', /missed slots are not run here/);
    assert.equal((await h.runs()).length, 0);
  });
});
