// ADR 0103 and 0104: what somebody promised to pay is counted and waited for; two ways of following up are compared by chance, the
// result is shown only at the end, and the way that won is used only when a person says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { settleTests } from '../src/fair-tests/service.js';
import { ledgerStore } from '../src/routes/ledger-routes.js';
import type { WorkspaceDataConfig } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';

const DAY = 86_400_000;
/** The workspace as the scheduler reaches it. */
const here = (dir: string, ws: string) => ({
  workspace: { workspaceId: ws, identityId: 'owner' } as WorkspaceRecord,
  dataConfig: { dataRootDir: dir } as WorkspaceDataConfig,
});
const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString();
const day = (offset: number) => iso(offset).slice(0, 10);

async function withLedger(
  run: (x: {
    server: TestServer;
    dir: string;
    ws: string;
    L: string;
    ledgerId: string;
    ok: <T = Record<string, any>>(method: string, path: string, body?: unknown, status?: number[]) => Promise<T>;
    event: (e: unknown) => Promise<void>;
    caseEvent: (e: unknown) => Promise<void>;
  }) => Promise<void>,
) {
  await withTempDir('xo-promises-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ok = async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
        const r = await server.request(method as 'GET', path, body as never);
        assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
        return r.json<T>();
      };
      const ws = (await ok<{ workspaceId: string }>('POST', '/workspaces', { name: 'Northside' })).workspaceId;
      const { ledger } = await ok<{ ledger: { ledgerId: string } }>('POST', `/workspaces/${ws}/ledgers`, {
        name: 'Sales',
        policy: { currency: 'INR' },
        intake: {},
      });
      const at = join(dir, ws, 'ledgers', ledger.ledgerId);
      await run({
        server,
        dir,
        ws,
        ledgerId: ledger.ledgerId,
        L: `/workspaces/${ws}/ledgers/${ledger.ledgerId}`,
        ok,
        event: (e) => appendFile(join(at, 'events.jsonl'), `${JSON.stringify(e)}\n`),
        caseEvent: (e) => appendFile(join(at, 'cases.jsonl'), `${JSON.stringify(e)}\n`),
      });
    } finally {
      await server.stop();
    }
  });
}
const owed = (reference: string, party: string, amount: number, due: number, recorded = -80) => ({
  type: 'expected.recorded',
  at: iso(recorded),
  item: { id: `exp:${reference}`, reference, party, amount, dueDate: day(due), evidence: [{ sourceId: 's' }] },
});
const paid = (reference: string, amount: number, on: number) => [
  {
    type: 'received.recorded',
    at: iso(on),
    item: { id: `rcv:${reference}`, date: day(on), amount, references: [reference], evidence: [{ sourceId: 'b' }] },
  },
  {
    type: 'match.made',
    at: iso(on),
    matchId: `m_${reference}`,
    receivedId: `rcv:${reference}`,
    allocations: [{ expectedId: `exp:${reference}`, amount }],
    by: { kind: 'rule', rule: 'single_reference' },
    explanation: 'quoted',
  },
];
const FOLLOW_UP = {
  contacts: { Alder: ['pay@alder.example'] },
  subject: '{party}: {count} overdue',
  body: '{items}\n{case}',
};

test('a promise is counted from every place it was made, waited for, and a company’s word is worth what it kept', async () => {
  await withLedger(async ({ L, ws, server, ok, event, caseEvent }) => {
    await event(owed('A-1', 'Alder', 1000, -60));
    await event(owed('A-2', 'Alder', 500, -40));
    await event(owed('A-3', 'Alder', 700, -20));
    await event(owed('A-4', 'Alder', 900, -10));
    await event(owed('B-1', 'Birch', 400, -5));
    // three promises long finished: kept, late by six days, and never kept
    await event({ type: 'expected.promised', at: iso(-55), expectedId: 'exp:A-1', payBy: day(-50), via: 'person', by: 'x' });
    for (const e of paid('A-1', 1000, -49)) await event(e);
    await event({ type: 'expected.promised', at: iso(-38), expectedId: 'exp:A-2', payBy: day(-30), via: 'person', by: 'x' });
    for (const e of paid('A-2', 500, -24)) await event(e);
    await caseEvent({
      type: 'case.opened',
      at: iso(-18),
      caseId: 'case_a',
      party: 'Alder',
      expectedIds: ['exp:A-3'],
      reason: '1 item overdue',
    });
    await caseEvent({
      type: 'reply.linked',
      at: iso(-16),
      caseId: 'case_a',
      sourceId: 'src',
      receivedAt: iso(-16),
      linkedBy: 'thread',
      intent: 'will_pay',
      quote: 'We will pay on Friday',
      promisedDate: day(-12),
    });
    const before = await ok('GET', `${L}/promises`);
    assert.deepEqual(
      before['promises'].map((p: any) => [p.promised, p.state, p.daysLate ?? null]),
      [
        [1000, 'kept', null],
        [500, 'late', 6],
        [700, 'broken', null],
      ],
      'paid the day after counts as kept: a transfer takes a day to show',
    );
    assert.deepEqual(
      [before['companies'][0].standing, before['companies'][0].inWords],
      ['often_late', 'kept 1 of 3 promises, and when late, usually by 6 days'],
    );

    // told on the phone: recorded, and nothing is chased until the day has passed
    await ok('PUT', `${L}/follow-up`, { followUp: FOLLOW_UP });
    await ok('POST', `${L}/cases/open`, {});
    const open = async () => (await ok('GET', `${L}/cases`))['cases'].find((c: any) => c.party === 'Alder');
    assert.equal((await open()).status, 'promise_broken');
    const told = await ok('POST', `${L}/promises`, { party: 'alder', payBy: day(4), who: 'Ravi', note: 'on the phone' });
    assert.equal(told['lines'], 2);
    assert.deepEqual(told['ahead'], { total: 1600, keeps: 0, oftenLate: 1600, tooNew: 0 });
    assert.deepEqual([(await open()).status, (await open()).next], ['promised', `wait until ${day(4)}`]);
    const refusedDraft = await server.request('POST', `${L}/cases/case_a/chasers`, {});
    assert.equal(refusedDraft.status, 412, refusedDraft.bodyText);
    await ok('POST', `${L}/promises`, { party: 'Alder', payBy: day(-1) }, [400]);
    await ok('POST', `${L}/promises`, { party: 'Cedar', payBy: day(3) }, [412]);
    await ok('POST', `${L}/promises`, { party: 'Alder', payBy: day(3), references: ['A-1'] }, [412]);

    // on the other company's own page: "we agree, and will pay by"
    const asked = await ok('POST', `/workspaces/${ws}/both-sides`, { ledgerId: L.split('/').at(-1), party: 'Birch' });
    const form = (by: string) =>
      fetch(`${server.baseUrl}${asked['link'].path}`, {
        method: 'POST',
        body: new URLSearchParams({ name: 'Asha', send: 'answers', says_l1: 'agree', by_l1: by }),
        redirect: 'manual',
      });
    const past = await form(day(-3));
    assert.equal(past.status, 400);
    assert.match(await past.text(), /B-1: the day you will pay is still to come/);
    assert.ok((await form(day(9))).status < 400);
    assert.equal(
      (await ok('GET', `${L}/promises`))['companies'].some((c: any) => c.party === 'Birch'),
      false,
      'nothing moves until a person takes it in',
    );
    const taken = await ok('POST', `/workspaces/${ws}/both-sides/${asked['request'].requestId}/take`, {});
    assert.deepEqual([taken['taken'], taken['promised'], taken['markedDisputed']], [1, 1, 0]);

    // the goal says what is promised, and how far that word goes
    const goal = await ok('POST', `/workspaces/${ws}/kept-goals`, {
      title: 'Overdue under 100',
      measure: { kind: 'ledger', ledgerId: L.split('/').at(-1), what: 'overdue' },
      direction: 'down_to',
      target: 100,
    });
    const held = Object.fromEntries(goal['holdingBack'].map((h: any) => [h.what, [h.why, h.next.say, h.next.action]]));
    assert.match(held['Alder'][0], /^promised by .+; kept 1 of 3 promises, and when late, usually by 6 days$/);
    assert.deepEqual(held['Alder'].slice(1), ['Ask them to confirm the day: it has not held often enough to wait for.', 'promised']);
    assert.match(held['Birch'][0], /; no promise of theirs has come due yet$/);
    assert.equal(held['Birch'][1], 'Wait until then. XO follows up if it has not come.');
  });
});

test('a fair test: chance picks the way, drafts obey it, the result waits for the end, and the winner is used when a person says so', async () => {
  await withLedger(async ({ server, dir, ws, L, ledgerId, ok, event }) => {
    const parties = Array.from({ length: 14 }, (_, i) => `Company ${String.fromCharCode(65 + i)}`);
    for (const [i, p] of parties.entries()) await event(owed(`S-${i}`, p, 1000 + i, -5));
    await ok('GET', `/workspaces/${ws}/fair-tests/outlook?ledgerId=${ledgerId}`, undefined, [412]);
    const contacts = Object.fromEntries(parties.map((p, i) => [p, [`pay@c${i}.example`]]));
    await ok('PUT', `${L}/follow-up`, { followUp: { ...FOLLOW_UP, contacts, test: { testId: 'ft_forged' } } });
    assert.equal((await ok('GET', `${L}/cases`))['followUp'].test, undefined, 'a caller cannot put a test in');
    await ok('POST', `${L}/cases/open`, {});
    const look = await ok('GET', `/workspaces/${ws}/fair-tests/outlook?ledgerId=${ledgerId}`);
    assert.equal(look['ready'], 14);
    assert.deepEqual(look['sizes'][0], { pairs: 6, canSpot: 1, monthsToFill: 0 });

    const T = `/workspaces/${ws}/fair-tests`;
    const now = { name: 'As now' };
    await ok('POST', T, { ledgerId, pairs: 6, windowDays: 14, a: now, b: { name: 'Same' } }, [400]);
    await ok('POST', T, { ledgerId, pairs: 5, windowDays: 14, a: now, b: { name: 'Later', firstAfterDays: 7 } }, [400]);
    const t = await ok('POST', T, {
      ledgerId,
      pairs: 6,
      windowDays: 14,
      a: { name: 'Wait a week', firstAfterDays: 7, subject: 'A gentle note for {party}' },
      b: now,
    });
    assert.deepEqual(
      [t['status'], t['progress'].joined, t['progress'].measured, t['progress'].lastDay, t['result']],
      ['running', 12, 0, day(14), undefined],
    );
    await ok('POST', T, { ledgerId, pairs: 6, windowDays: 14, a: now, b: { name: 'Later', firstAfterDays: 7 } }, [412]);

    // half wait, half do not; the two smallest are not in it
    const cases = (await ok('GET', `${L}/cases`))['cases'] as any[];
    const held = cases.filter((c) => c.status === 'held');
    assert.equal(held.length, 6);
    assert.equal(cases.filter((c) => c.way === undefined).length, 2);
    assert.match(held[0].next, /^wait until \d{4}-\d{2}-\d{2}: a fair test is comparing two ways \(“Wait a week”\)$/);
    const pairs = [...cases].filter((c) => c.way !== undefined).sort((x, y) => y.outstanding - x.outstanding);
    for (let i = 0; i < 12; i += 2) assert.notEqual(pairs[i].way.arm, pairs[i + 1].way.arm, 'one of each pair to each way, alike in size');
    const no = await server.request('POST', `${L}/cases/${held[0].caseId}/chasers`, {});
    assert.equal(no.status, 412);
    assert.match(no.bodyText, /a fair test is comparing two ways/);
    const go = cases.find((c) => c.way?.arm === 'b');
    assert.equal((await ok('POST', `${L}/cases/${go.caseId}/chasers`, {}))['draft'].subject.startsWith(`${go.party}: 1 overdue`), true);

    // what the ways differ in stays as it was; who is written to may change
    const changed = await server.request('PUT', `${L}/follow-up`, {
      followUp: { ...FOLLOW_UP, contacts, subject: 'Another subject' },
    } as never);
    assert.equal(changed.status, 412, changed.bodyText);
    await ok('PUT', `${L}/follow-up`, { followUp: { ...FOLLOW_UP, contacts: { ...contacts, Extra: ['x@extra.example'] } } });
    assert.equal((await ok('GET', `${L}/cases`))['followUp'].test.testId, t['testId']);

    // everyone reminded at once pays on the third day; one who waited pays on the tenth, and one after it is no longer measured
    const arms = new Map(cases.flatMap((c) => (c.way !== undefined ? [[c.party, c.way.arm] as const] : [])));
    let late = 0;
    for (const [i, p] of parties.entries()) {
      if (arms.get(p) === 'b') for (const e of paid(`S-${i}`, 1000 + i, 3)) await event(e);
      if (arms.get(p) === 'a' && late++ < 2) for (const e of paid(`S-${i}`, 1000 + i, late === 1 ? 10 : 15)) await event(e);
    }
    const c = here(dir, ws);
    assert.deepEqual(await settleTests(c, new Date(Date.now() + 16 * DAY)), [], 'two days are left for the last payments to show');
    const [ended] = await settleTests(c, new Date(Date.now() + 18 * DAY));
    assert.equal(ended!.status, 'finished');
    const shown = await ok('GET', `${T}/${t['testId']}`);
    const { comparison, inWords } = shown['result'];
    assert.deepEqual(
      [comparison.verdict, comparison.b.mean, comparison.a.mean],
      ['cannot_tell', 1, 0.1667],
      'five pairs of six is not enough to be sure',
    );
    assert.match(inWords, /^It cannot tell the two apart: /);
    await ok('POST', `${T}/${t['testId']}/adopt`, {}, [412]);
    assert.equal((await ok('GET', `${L}/cases`))['followUp'].test, undefined, 'the ledger is back to its usual way');
  });
});

test('a fair test that finds a better way: it is put to use on every case, once, by a person', async () => {
  await withLedger(async ({ dir, ws, L, ledgerId, ok, event }) => {
    const parties = Array.from({ length: 16 }, (_, i) => `Company ${String.fromCharCode(65 + i)}`);
    for (const [i, p] of parties.entries()) await event(owed(`S-${i}`, p, 10_000, -5));
    await ok('PUT', `${L}/follow-up`, {
      followUp: { ...FOLLOW_UP, contacts: Object.fromEntries(parties.map((p, i) => [p, [`pay@c${i}.example`]])), rechaseAfterDays: 10 },
    });
    await ok('POST', `${L}/cases/open`, {});
    const T = `/workspaces/${ws}/fair-tests`;
    const start = (b: object) => ok('POST', T, { ledgerId, pairs: 8, windowDays: 10, a: { name: 'Nothing sent', nothing: true }, b });
    const early = await start({ name: 'Remind again after 4 days', rechaseAfterDays: 4 });
    const stopped = await ok('POST', `${T}/${early['testId']}/stop`, { why: 'changed our minds' });
    assert.deepEqual([stopped['status'], stopped['stoppedWhy'], stopped['result']], ['stopped', 'changed our minds', undefined]);
    const t = await start({ name: 'Remind again after 4 days', rechaseAfterDays: 4 });
    const cases = (await ok('GET', `${L}/cases`))['cases'] as any[];
    assert.equal(cases.filter((c) => c.status === 'held').length, 8, 'half are left alone while they are measured');
    const arms = new Map(cases.map((c) => [c.party, c.way.arm]));
    let n = 0;
    for (const [i, p] of parties.entries()) if (arms.get(p) === 'b' && n++ < 7) for (const e of paid(`S-${i}`, 10_000, 6)) await event(e);
    const c = here(dir, ws);
    await settleTests(c, new Date(Date.now() + 14 * DAY));
    const done = await ok('GET', `${T}/${t['testId']}`);
    const { comparison } = done['result'];
    assert.equal(comparison.verdict, 'b');
    assert.deepEqual(
      [comparison.a.got, comparison.b.got, comparison.extra.amount],
      [0, 70_000, 70_000],
      'what following up brought in beyond leaving them alone',
    );
    assert.ok(comparison.extra.low > 0 && comparison.extra.low < 70_000);
    const used = await ok('POST', `${T}/${t['testId']}/adopt`, {});
    assert.equal(used['adopted'].arm, 'b');
    assert.equal((await ledgerStore(c.workspace, c.dataConfig).get(ledgerId))!.followUp!.rechaseAfterDays, 4);
    await ok('POST', `${T}/${t['testId']}/adopt`, {}, [412]);
    const log = await ok('GET', `/workspaces/${ws}/audit/events?limit=100`);
    const events = log['events'].map((e: any) => e.event);
    for (const e of ['fair_test.started', 'fair_test.stopped', 'fair_test.adopted']) assert.ok(events.includes(e), e);
  });
});
