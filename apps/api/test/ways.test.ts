/**
 * ADR 0133 to 0135 — from a sentence to the ways, the chosen one set up, approved and run, what it learned, what is watched for, an aim
 * counted from rows, and what XO finished. In a sandbox, so nothing leaves; no model is connected anywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { LocalFsBlobStore } from '@xo/storage';
import { lookAgain } from '../src/watches/service.js';
import { watchesDue } from '../src/watches/daily.js';
import { wantFrom } from '../src/ways/model.js';
import { comesTo } from '../src/work-done/service.js';
import { validatePlans } from '../src/plans/plans.js';
import { planWorkspace } from '../src/goals/workspace-view.js';
import type { WaysShown } from '../src/ways/service.js';

const DAY = 86_400_000;
const day = (n: number, from = Date.now()) => new Date(from - n * DAY).toISOString().slice(0, 10);
const NAMES = ['Isla', 'Callum', 'Priya', 'Ewan', 'Sofia', 'Tom'];
const repairs = (n: number, ready: number) =>
  [
    'Job no,Received,Shop,Customer,Email,Price,Status',
    ...Array.from({ length: n }, (_, i) =>
      [
        `R-${2000 + i}`,
        day(n - i),
        ['Leith', 'Cowgate'][i % 2],
        NAMES[i % 6],
        i % 6 === 5 ? '' : `${NAMES[i % 6]!.toLowerCase()}@mail.example`,
        20 + i,
        i >= n - ready ? 'Ready' : 'Collected',
      ].join(','),
    ),
  ].join('\n');

type Shown = WaysShown & { kind: string };
async function shop(server: TestServer, dir: string) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour' })).json<{ orgId: string }>().orgId;
  const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>().workspace
    .workspaceId;
  const base = `/workspaces/${ws}`;
  const put = async (csv: string) => {
    const r = await server.request('POST', `${base}/sources?filename=repairs.csv`, Buffer.from(csv));
    assert.ok(r.status === 201 || r.status === 200, r.bodyText);
  };
  await put(repairs(40, 5));
  const c = async () => {
    const w = await new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)).get(ws);
    assert.ok(w.ok);
    return { workspace: w.value, dataConfig: { dataRootDir: dir } as never, env: {} };
  };
  const ask = async (text: string) => {
    const r = await server.request('POST', `${base}/ask`, { text, context: { place: 'home' }, timezone: 'Europe/London' });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: Shown }>().answer;
  };
  return { org, ws, base, put, c, ask };
}
const withShop = (f: (s: Awaited<ReturnType<typeof shop>>, server: TestServer, dir: string) => Promise<void>) =>
  withTempDir('xo-ways-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      await f(await shop(server, dir), server, dir);
    } finally {
      await server.stop();
    }
  });

test('said in the chat, shown with its ways, set up with one choice, approved, sent, and counted the next time', async () => {
  await withShop(async ({ base, ask, org }, server) => {
    const a = await ask('email every customer whose repair is ready');
    assert.equal(a.kind, 'ways');
    assert.deepEqual([a.list?.name, a.words.where, a.rows?.count, a.rows?.of], ['Repairs', ['status is Ready'], 5, 40]);
    const best = a.ways[0]!;
    assert.deepEqual([best.act, best.best, best.reaches, best.left[0]?.count], ['reach', true, 4, 1]);
    assert.ok(a.columns.some((c) => c.header === 'Status' && c.values?.includes('Ready')));
    assert.match(a.message!.body, /\{Customer/);
    // the wording is shown on somebody who gets one, not on whoever has no address
    assert.ok(best.first!.row.some((v) => /@mail\.example$/.test(v)));

    // changed part by part: another condition, tried again
    const want = { ...a.want!, where: [...a.want!.where, { column: 'Shop', test: 'equals', value: 'Leith' }] };
    const again = await server.request('POST', `${base}/ways`, { want });
    assert.equal(again.status, 200, again.bodyText);
    const two = again.json<{ ways: Shown }>().ways;
    assert.ok(two.rows!.count > 0 && two.rows!.count < 5);
    assert.deepEqual(two.words.where, ['status is Ready', 'shop is Leith']);
    // the rows themselves, to look at
    const rows = (await server.request('POST', `${base}/ways/rows`, { want })).json<{
      count: number;
      headers: string[];
      rows: string[][];
    }>();
    assert.deepEqual([rows.count, rows.rows.length, rows.headers.includes('Job no')], [two.rows!.count, two.rows!.count, true]);

    // set up as every workflow is: designed, read by a person, approved, run, and approved again before anything goes
    const message = { subject: 'Ready to collect', body: 'Hello {Customer},\n\n{#each}- {Job no}\n{/each}\nHarbour' };
    const made = await server.request('POST', `${base}/workflow-designs`, { way: { want: a.want, message } });
    assert.equal(made.status, 201, made.bodyText);
    const d = made.json<{ designs: { designId: string; digest: string; trace: { origin: string; preview: { subject: string }[] } }[] }>()
      .designs[0]!;
    assert.equal(d.trace.origin, 'person');
    assert.equal(d.trace.preview[0]!.subject, 'Ready to collect');
    const ap = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
      digest: d.digest,
      acknowledgeWarnings: true,
    });
    assert.equal(ap.status, 201, ap.bodyText);
    const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
    const W = `${base}/constructed-workflows/${wf}`;
    const run = (await server.request('POST', `${W}/runs`, {})).json<{
      run: { waitingFor: { runId: string; approvalId: string; digest: string }[] };
    }>().run;
    const box = async () => (await server.request('GET', `${base}/sandbox`)).json<{ captured: { to: string[] }[] }>().captured.length;
    assert.equal(await box(), 0, 'nothing goes before a yes');
    const w = run.waitingFor[0]!;
    await server.request('POST', `${W}/runs/${w.runId}/approvals/${w.approvalId}`, { action: 'approve', digest: w.digest });
    assert.equal(await box(), 4);

    // the next time: what was chosen, and how it went
    const next = (await server.request('POST', `${base}/ways`, { text: 'which repairs are ready?' })).json<{ ways: Shown }>().ways;
    const mail = next.ways.find((x) => x.act === 'reach')!;
    assert.ok(
      mail.because.some((b) => /You chose this before/.test(b)),
      JSON.stringify(mail.because),
    );
    assert.ok(
      mail.because.some((b) => /Reached 4 of 5 here so far/.test(b)),
      JSON.stringify(mail.because),
    );

    // what XO finished: four emails, not five rows and not one run
    const done = (await server.request('GET', `${base}/work-done`)).json<{
      total: number;
      by: unknown[];
      from: { count: number }[];
      minutes: number;
    }>();
    assert.deepEqual([done.total, done.by, done.from[0]!.count, done.minutes], [4, [{ kind: 'email', count: 4 }], 4, 12]);
    const said = await ask('what did XO do for us this month?');
    assert.equal(said.kind, 'did');
    const usage = (await server.request('GET', `/organizations/${org}/usage`)).json<{ workDone: { pieces: number; comesTo?: number } }>();
    assert.equal(usage.workDone.pieces, 4);
    assert.equal(usage.workDone.comesTo, undefined, 'no price is set by XO');
  });
});

test('what cannot be done as said is not passed over', async () => {
  await withShop(async ({ ask, base }, server) => {
    const lost = await ask('email the customers that are not happy');
    assert.equal(lost.kind, 'ways');
    assert.equal(lost.lost, true);
    assert.notEqual(lost.ways[0]!.act, 'reach', 'nobody is written to on a “not” that was not understood');
    const gap = await ask('refund the repairs that are ready');
    assert.deepEqual([gap.kind, gap.gap, gap.rows?.count], ['ways', 'refund', 5]);
    const text = await ask('text the customers whose repair is ready');
    assert.equal(text.channel, 'text');
    // a part that is not here, or not of its kind
    const want = { about: 'nowhere', where: [], act: 'list' };
    assert.equal((await server.request('POST', `${base}/ways`, { want })).status, 412);
    assert.equal((await server.request('POST', `${base}/ways`, { text: '' })).status, 400);
    assert.equal((await server.request('POST', `${base}/ways`, { text: 'x', more: 1 })).status, 400);
  });
});

test('told once about each new row, never about what was there, and told when XO cannot look any more', async () => {
  await withShop(async ({ ask, base, put, c, ws }, server, dir) => {
    const a = await ask('let me know when a repair is ready');
    assert.equal(a.ways[0]!.act, 'watch');
    const kept = await server.request('POST', `${base}/watches`, { on: { kind: 'rows', want: a.want } });
    assert.equal(kept.status, 201, kept.bodyText);
    const id = kept.json<{ watch: { watchId: string } }>().watch.watchId;
    const watch = async () =>
      (await server.request('GET', `${base}/watches`)).json<{
        watches: { now: string; blind: string | null; told: { line: string; count: number; seen: boolean; blind: boolean }[] }[];
      }>().watches[0]!;
    assert.deepEqual([(await watch()).now, (await watch()).told], ['5 rows', []]);
    assert.equal((await lookAgain(await c())).length, 0, 'the same files on the same day are not worked out again');

    // the same again is the same watch
    assert.equal(
      (await server.request('POST', `${base}/watches`, { on: { kind: 'rows', want: a.want } })).json<{ watch: { watchId: string } }>().watch
        .watchId,
      id,
    );

    await put(`${repairs(40, 5)}\nR-3000,${day(0)},Leith,Aileen,aileen@mail.example,30,Ready`);
    // the file brought again is the list as it is now, not more of it
    const now = (await server.request('POST', `${base}/ways`, { want: a.want })).json<{ ways: Shown }>().ways.rows!;
    assert.deepEqual([now.of, now.count], [41, 6]);
    const [news] = await lookAgain(await c());
    assert.equal(news!.told.count, 1);
    assert.match(news!.told.line, /Aileen|R-3000/);
    assert.equal((await lookAgain(await c())).length, 0, 'said once');
    assert.equal(
      await watchesDue(
        { workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)), dataConfig: { dataRootDir: dir } as never },
        new Date(),
        true,
      ),
      0,
    );

    // it waits for the person like everything else that does
    const waiting = await ask('what needs my attention?');
    const card = (waiting as unknown as { items: { kind: string; watchId?: string }[] }).items.find((x) => x.kind === 'news');
    assert.equal(card?.watchId, id);
    await server.request('POST', `${base}/watches/${id}/seen`, {});
    assert.equal((await watch()).told[0]!.seen, true);

    // the column it looks at is gone: silence would read as "nothing new"
    await put(repairs(40, 5).replace('Status', 'Stage'));
    const blind = await lookAgain(await c());
    assert.equal(blind[0]?.told.blind, true, ws);
    assert.match(blind[0]!.told.line, /cannot look any more/);
    assert.equal((await lookAgain(await c(), new Date(Date.now() + DAY))).length, 0, 'said when it begins, not every day');
    assert.ok((await watch()).blind !== null);

    await server.request('POST', `${base}/watches/${id}/end`, {});
    assert.equal((await server.request('GET', `${base}/watches`)).json<{ watches: unknown[] }>().watches.length, 0);
    assert.equal((await server.request('POST', `${base}/watches/${id}/seen`, {})).status, 404);
  });
});

test('a figure is asked for in words and watched: past a number, or every Monday', async () => {
  await withShop(async ({ ask, base, put, c }, server) => {
    const a = (await ask('let me know when the price goes over 2000')) as unknown as {
      kind: string;
      tell: { kind: string; than: string; n: number };
      view: unknown;
    };
    assert.deepEqual([a.kind, a.tell], ['show', { kind: 'figure', than: 'over', n: 2000 }]);
    const kept = await server.request('POST', `${base}/watches`, { on: { ...a.tell, view: a.view } });
    assert.equal(kept.status, 201, kept.bodyText);
    assert.equal((await lookAgain(await c(), new Date(Date.now() + DAY))).length, 0);
    await put(repairs(60, 5));
    const [news] = await lookAgain(await c(), new Date(Date.now() + DAY));
    assert.match(news!.told.line, /over 2,000/);

    const m = (await ask('tell me every Monday the price by shop')) as unknown as {
      kind: string;
      tell: { kind: string; schedule: unknown; words: string };
      view: unknown;
    };
    assert.deepEqual([m.kind, m.tell.kind, m.tell.words], ['show', 'regular', 'every Monday at 09:00 (Europe/London)']);
    const r = await server.request('POST', `${base}/watches`, { on: { kind: 'regular', view: m.view, schedule: m.tell.schedule } });
    assert.equal(r.status, 201, r.bodyText);
    const said = await lookAgain(await c(), new Date(Date.now() + 8 * DAY));
    assert.ok(
      said.some((x) => x.watch.on.kind === 'regular' && /Leith|Cowgate/.test(x.told.line)),
      JSON.stringify(said.map((x) => x.told)),
    );
  });
});

test('an aim is a number XO counts from the rows, and it counts as chosen', async () => {
  await withShop(async ({ ask, base }, server) => {
    const a = await ask('I want fewer repairs sitting uncollected');
    assert.deepEqual([a.kind, a.ways[0]!.act, a.ways[1]!.act], ['ways', 'aim', 'reach']);
    const set = await server.request('POST', `${base}/kept-goals`, {
      title: 'Fewer repairs sitting uncollected',
      measure: { kind: 'rows', want: a.want },
      direction: 'down_to',
      target: 1,
    });
    assert.equal(set.status, 201, set.bodyText);
    const g = set.json<{ goal: { unit: { kind: string; noun: string }; readings: { value: number }[] } }>().goal;
    assert.equal(g.readings.at(-1)!.value, 5);
    assert.equal(g.unit.kind, 'count');
    const next = (await server.request('POST', `${base}/ways`, { text: 'which repairs are ready?' })).json<{ ways: Shown }>().ways;
    assert.ok(next.ways.find((w) => w.act === 'aim')!.because.some((b) => /chose this before/.test(b)));
  });
});

test('who may look may ask to be told; setting work up needs more', async () => {
  await withTempDir('xo-ways-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      const base = `/workspaces/${(await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId}`;
      await server.request('POST', `${base}/sources?filename=repairs.csv`, Buffer.from(repairs(20, 3)));
      assert.ok((await server.request('POST', `${base}/members`, { identityId: 'vera', role: 'viewer' })).status < 300);
      const vera = TestServer.authHeader((await server.issueAdditionalIdentity('vera')).apiKey);
      const text = 'email every customer whose repair is ready';
      const { ways } = (await server.request('POST', `${base}/ways`, { text })).json<{ ways: Shown }>();
      assert.equal((await server.request('POST', `${base}/ways`, { text }, vera)).status, 403);
      assert.notEqual(
        (await server.request('POST', `${base}/ask`, { text, context: { place: 'home' } }, vera)).json<{ answer: Shown }>().answer.kind,
        'ways',
      );
      const kept = await server.request('POST', `${base}/watches`, { on: { kind: 'rows', want: ways.want } }, vera);
      assert.equal(kept.status, 201, kept.bodyText);
      // each person has their own
      assert.equal((await server.request('GET', `${base}/watches`)).json<{ watches: unknown[] }>().watches.length, 0);
      const id = kept.json<{ watch: { watchId: string } }>().watch.watchId;
      assert.equal((await server.request('POST', `${base}/watches/${id}/end`, {})).status, 404);
    } finally {
      await server.stop();
    }
  });
});

test('a model that reads a request names parts; what does not fit the list is dropped and said', async () => {
  await withShop(async ({ c }) => {
    const w = await c();
    const ws = { ...(await planWorkspace(w.workspace, w.dataConfig)), members: [] };
    const r = wantFrom(
      {
        list: String(ws.datasets.findIndex((x) => x.label === 'Repairs') + 1),
        act: 'reach',
        only: [
          { column: 'Status', test: 'is', value: 'ready' },
          { column: 'Colour', test: 'is', value: 'Red' },
          { column: 'Shop', test: 'is', value: 'Paris' },
        ],
      },
      ws,
      'UTC',
    );
    assert.deepEqual(r?.want.where, [{ column: 'Status', test: 'equals', value: 'Ready' }]);
    assert.deepEqual(r!.dropped, ['Colour is Red', 'Shop is Paris']);
    assert.equal(wantFrom({ list: '99', act: 'reach' }, ws, 'UTC'), undefined);
  });
});

test('a plan may charge by finished pieces: those past the ones included, never past the cap', () => {
  const t = { included: 100, each: 0.05, capAMonth: 20, currency: 'EUR' };
  assert.deepEqual([comesTo(80, t), comesTo(140, t), comesTo(9000, t)], [0, 2, 20]);
  const plan = (work: unknown) => ({
    schema: 'xo.plans.v1',
    default: 'one',
    plans: {
      one: {
        name: 'One',
        price: null,
        limits: { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: null, connectedSources: null, members: null },
        work,
      },
    },
  });
  assert.throws(() => validatePlans(plan({ included: 10, each: 0, capAMonth: 5, currency: 'EUR' })), /work must be/);
});
