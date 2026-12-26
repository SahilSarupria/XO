// ADR 0112 to 0114: work that comes back is kept, with what shows it; a firm offers one way of working to the clients that let it in
// and sees only what they were told it would see; and a lesson travels between clients without anything of the client it came from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { caseId, questionId, ruleId, stepId, type JudgedCase, type JudgmentStep } from '@xo/judgments';
import { composeBrief } from '../src/notifications/daily-brief.js';
import { briefFor } from '../src/notifications/daily-brief-service.js';
import type { WorkspaceDataConfig } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';

const DAY = 86_400_000;
const now = new Date();
const today = now.toISOString().slice(0, 10);
const day = (n: number) => new Date(now.getTime() + n * DAY).toISOString().slice(0, 10);
/** The month `back` months ago, and the period a monthly duty has then. */
const month = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);

type Ok = <T = Record<string, any>>(method: string, path: string, body?: unknown, as?: Record<string, string>) => Promise<T>;
async function world(run: (x: { server: TestServer; dir: string; ok: Ok }) => Promise<void>) {
  await withTempDir('xo-practice-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ok: Ok = async <T>(method: string, path: string, body?: unknown, as: Record<string, string> = {}): Promise<T> => {
        const r = await server.request(method, path, body as never, as);
        assert.ok(r.status === 200 || r.status === 201, `${method} ${path} → ${r.status}: ${r.bodyText}`);
        return r.json<T>();
      };
      await run({ server, dir, ok });
    } finally {
      await server.stop();
    }
  });
}

test('a due date is shown done by the document that says so, late work stays late, and a goal and the brief can be about it', async () => {
  await world(async ({ server, dir, ok }) => {
    const ws = (await ok('POST', '/workspaces', { name: 'Northside' }))['workspaceId'] as string;
    const base = `/workspaces/${ws}`;
    for (const [bad, say] of [
      [{ title: 'x', every: 'month' }, /by which day/],
      [{ title: 'x', every: 'weekly', due: { day: 1, monthsAfter: 0 } }, /is one of month, quarter/],
      [{ title: 'x', every: 'once' }, /is a day, YYYY-MM-DD/],
    ] as const) {
      const r = await server.request('POST', `${base}/duties`, bad);
      assert.deepEqual([r.status, say.test(r.bodyText)], [400, true], r.bodyText);
    }
    // due on the 1st of the month after: the last three periods are over whatever day this runs on
    const { duty } = await ok('POST', `${base}/duties`, {
      title: 'File the monthly return',
      every: 'month',
      due: { day: 1, monthsAfter: 1 },
      from: `${month(3)}-01`,
      words: ['acknowledgement number'],
    });
    const at = `${base}/duties/${duty.dutyId}`;
    assert.deepEqual(
      duty.occurrences.slice(0, 3).map((o: any) => [o.period, o.state]),
      [3, 2, 1].map((b) => [month(b), b > 1 || today > `${month(0)}-01` ? 'late' : 'due_soon']),
    );

    // what shows it was done must say so
    const file = async (name: string, text: string) => {
      const up = await ok('POST', `${base}/sources?filename=${name}`, Buffer.from(text));
      return ((up['source'] ?? up)['sourceId'] as string) ?? '';
    };
    const [wrong, right] = [
      await file('draft.txt', 'Return, not sent yet'),
      await file('receipt.txt', 'ACKNOWLEDGEMENT\nNumber 7 for the return'),
    ];
    const word = await server.request('POST', `${at}/done`, { period: month(3) });
    assert.deepEqual([word.status, /shown by a document/.test(word.bodyText)], [412, true]);
    const no = await server.request('POST', `${at}/done`, { period: month(3), sourceId: wrong });
    assert.deepEqual([no.status, /does not say “acknowledgement number”/.test(no.bodyText)], [412, true]);
    const onTime = await ok('POST', `${at}/done`, { period: month(3), sourceId: right, on: `${month(3)}-28` });
    assert.deepEqual([onTime['duty'].occurrences[0].state, onTime['duty'].occurrences[0].done.document], ['done', 'receipt.txt']);
    const late = await ok('POST', `${at}/done`, { period: month(2), sourceId: right });
    assert.equal(late['duty'].occurrences[1].state, 'done_late', 'the day it was done counts, not that it was done');
    assert.equal((await server.request('POST', `${at}/done`, { period: month(2), sourceId: right, on: day(1) })).status, 400);
    assert.equal((await server.request('POST', `${at}/done`, { period: '2001-01', sourceId: right })).status, 404);

    // the day is changed: what was kept stays kept; one moved by an authority is the day it was moved to
    const changed = await ok('PUT', at, {
      title: 'File the monthly return',
      every: 'month',
      due: { day: 28, monthsAfter: 3 },
      words: ['acknowledgement number'],
    });
    assert.deepEqual(
      changed['duty'].occurrences.slice(0, 2).map((o: any) => o.state),
      ['done', 'done_late'],
    );
    const moved = await ok('POST', `${at}/move`, { period: month(1), to: day(2), why: 'extended for everyone' });
    const o = moved['duty'].occurrences.find((x: any) => x.period === month(1));
    assert.deepEqual([o.state, o.due, o.moved.why], ['due_soon', day(2), 'extended for everyone']);

    const who = {
      workspace: { workspaceId: ws, identityId: 'test-identity' } as WorkspaceRecord,
      deps: { dataConfig: { dataRootDir: dir } as WorkspaceDataConfig, env: {} },
    };
    const { brief } = await briefFor(who.deps, who.workspace, 'test-identity', now);
    assert.ok(
      brief.needsYou.some((x) => x.includes('Due in the next three days') && x.includes('File the monthly return')),
      JSON.stringify(brief),
    );

    // it concerns whoever keeps it; whoever manages the workspace hears of a colleague's only once it is late
    const mira = TestServer.authHeader((await server.issueAdditionalIdentity('mira')).apiKey);
    await ok('POST', `${base}/members`, { identityId: 'mira', role: 'publisher', displayName: 'Mira Nair' });
    const mine = (as?: Record<string, string>) => ok('GET', `${base}/duties/mine`, undefined, as);
    assert.deepEqual([(await mine())['soon'].length, (await mine(mira))['soon'].length], [1, 0]);
    await ok('POST', `${at}/keep`, {}, mira);
    assert.deepEqual([(await mine())['soon'].length, (await mine(mira))['soon'].length], [0, 1]);
    const other = (await ok('POST', `${base}/duties`, { title: 'Count the stock', every: 'once', on: day(-3), keptBy: 'mira' }))['duty']
      .dutyId;
    assert.deepEqual(
      (await mine())['late'].map((x: any) => [x.title, x.days, x.with]),
      [['Count the stock', -3, { name: 'Mira Nair', here: true }]],
    );
    assert.equal((await mine(mira))['late'][0].with, null);
    await ok('POST', `${base}/duties/${other}/end`);
    await ok('POST', `${at}/keep`);

    const g = await ok('POST', `${base}/kept-goals`, {
      title: 'Nothing late',
      measure: { kind: 'duties', what: 'on_time_share' },
      direction: 'up_to',
      target: 95,
    });
    assert.equal(g['goal'].readings[0].value, 50, 'one on time of the two that are over');
    // it goes over to somebody else in a handover, and out in the takeout
    const h = await ok('POST', `${base}/know-how/handovers`, {});
    assert.ok(h['handover'].items.some((x: any) => x.kind === 'due_date' && x.label === 'File the monthly return'));
    assert.ok((await ok('GET', `${base}/takeout`))['tables'].some((t: any) => t.name === 'Due dates'));
    await ok('POST', `${at}/end`);
    assert.equal((await server.request('POST', `${at}/done`, { period: month(1), sourceId: right })).status, 412);
  });
});

const step: JudgmentStep = {
  task: 'classify',
  instruction: 'Which head does each bill go to?',
  into: ['Head'],
  labels: ['Travel', 'Office'],
};
const sid = stepId(step);
/** Puts settled answers and a rule approved here into a workspace, as runs and approvals leave them. */
async function settle(
  dir: string,
  ws: string,
  rows: readonly [string, string, string][],
  rules: readonly { column: string; op: 'is' | 'says'; value: string; then: string }[],
) {
  const runId = 'run_aaaaaaaa';
  const cases: JudgedCase[] = rows.map(([text, from, head], row) => ({
    id: caseId(runId, sid, row),
    step: sid,
    question: questionId(sid, { fields: { Description: text, From: from } }),
    row,
    fields: { Description: text, From: from },
    answer: { Head: head },
    state: 'checked',
    settledAt: `2026-10-${String(row + 1).padStart(2, '0')}T00:00:00.000Z`,
    settledBy: 'x',
  }));
  const state = join(dir, ws, 'state', 'judgments');
  await mkdir(join(state, 'runs'), { recursive: true });
  await writeFile(
    join(state, 'runs', `${runId}.json`),
    JSON.stringify({ schema: 'xo.judged-run.v1', runId, workflowId: 'w', at: '2026-10-01T00:00:00.000Z', steps: { [sid]: step }, cases }),
  );
  const kept = rules.map((r) => {
    const rule = { step: sid, when: { column: r.column, op: r.op, value: r.value }, column: 'Head', then: r.then };
    return { id: ruleId(rule), ...rule, state: 'approved', covers: 6, checkedOn: 3, decidedAt: '2026-11-01T00:00:00.000Z', decidedBy: 'x' };
  });
  await writeFile(join(state, 'rules.json'), JSON.stringify({ schema: 'xo.judgment-rules.v1', rules: kept }));
  return kept.map((r) => r.id);
}

test('a firm offers one method to clients that let it in; it sees what they were told and no more; a lesson travels without its data', async () => {
  await world(async ({ server, dir, ok }) => {
    const as = async (id: string) => TestServer.authHeader((await server.issueAdditionalIdentity(id)).apiKey);
    const [alder, birch] = [await as('alder-owner'), await as('birch-owner')];
    const F = `/workspaces/${(await ok('POST', '/workspaces', { name: 'Mehta and Shah' }))['workspaceId']}`;
    const [wa, wb] = [
      (await ok('POST', '/workspaces', { name: 'Alder Traders' }, alder))['workspaceId'] as string,
      (await ok('POST', '/workspaces', { name: 'Birch Foods' }, birch))['workspaceId'] as string,
    ];
    const [A, B] = [`/workspaces/${wa}`, `/workspaces/${wb}`];
    assert.equal((await ok('GET', `${F}/practice`))['practice'], null);
    assert.equal((await server.request('POST', `${F}/practice/clients`, { name: 'Alder' })).status, 412, 'a firm says it is one first');
    await ok('PUT', `${F}/practice`, { name: 'Mehta & Shah' });
    await ok('POST', `${F}/practice/duties`, {
      title: 'File the return',
      every: 'month',
      due: { day: 1, monthsAfter: 1 },
      from: `${month(2)}-01`,
    });

    // a code opens nothing by itself: the client sees whose it is and what they would see, then decides
    const invited = await ok('POST', `${F}/practice/clients`, { name: 'Alder' });
    const code = invited['code'] as string;
    assert.equal(
      JSON.stringify((await ok('GET', `${F}/practice`))['practice']).includes(code.split('.')[2]!),
      false,
      'the code is shown once',
    );
    assert.equal((await server.request('POST', `${A}/advisers/look`, { code: `${code}x` }, alder)).status, 400);
    const look = await ok('POST', `${A}/advisers/look`, { code }, alder);
    assert.deepEqual([look['firm'], look['dueDates'], look['sees'].length], ['Mehta & Shah', 1, 3]);
    assert.equal((await ok('GET', `${F}/practice`))['practice'].clients[0].state, 'invited');
    await ok('POST', `${A}/advisers`, { code }, alder);
    assert.equal((await server.request('POST', `${B}/advisers`, { code }, birch)).status, 412, 'one code lets one client in');
    const forB = (await ok('POST', `${F}/practice/clients`, { name: 'Birch' }))['code'];
    await ok('POST', `${B}/advisers`, { code: forB }, birch);

    // Alder takes the due date; a due date of its own is no business of the firm's
    const offer = (await ok('GET', `${A}/advisers`, undefined, alder))['offers'][0];
    assert.equal(offer.duty.title, 'File the return');
    await ok('POST', `${A}/advisers/${offer.linkId}/offers/${offer.itemId}`, { act: 'take' }, alder);
    await ok(
      'POST',
      `${A}/duties`,
      { title: 'Pay the family trust', every: 'month', due: { day: 1, monthsAfter: 1 }, from: `${month(2)}-01` },
      alder,
    );
    const seen = (await ok('GET', `${F}/practice`))['practice'];
    const a = seen.clients.find((x: any) => x.name === 'Alder');
    assert.ok(a.late.length >= 1 && a.late.every((d: any) => d.title === 'File the return'));
    assert.deepEqual(
      [a.workspaceId, JSON.stringify(seen).includes('family trust'), JSON.stringify(seen).includes(wa)],
      [null, false, false],
    );
    assert.equal((await server.request('GET', `${A}/duties`)).status, 404, 'being let in opens no workspace');
    const { linkId: _l, name: _n, state: _s, workspaceId: _w, ...toFirm } = a;
    assert.deepEqual((await ok('GET', `${A}/advisers`, undefined, alder))['advisers'][0].seesNow, toFirm, 'the client is shown the same');
    assert.deepEqual(seen.items[0].clients, { taken: 1, left: 0, waiting: 1, stopped: 0 });

    // the firm changes it: whoever took it is asked again, and nothing changes there until they say so
    await ok('PUT', `${F}/practice/duties/${offer.itemId}`, {
      title: 'File the return',
      every: 'month',
      due: { day: 11, monthsAfter: 1 },
      from: `${month(2)}-01`,
    });
    const again = (await ok('GET', `${A}/advisers`, undefined, alder))['offers'][0];
    assert.deepEqual([again.changed, again.duty.due.day], [true, 11]);
    const mine = (await ok('GET', `${A}/duties`, undefined, alder))['duties'].find((d: any) => d.from === 'Mehta & Shah');
    assert.equal(mine.terms.due.day, 1);
    await ok('POST', `${A}/advisers/${offer.linkId}/offers/${offer.itemId}`, { act: 'take' }, alder);
    const after = (await ok('GET', `${A}/duties`, undefined, alder))['duties'].filter((d: any) => d.from === 'Mehta & Shah');
    assert.deepEqual([after.length, after[0].terms.due.day], [1, 11]);

    // what Alder writes over it is Alder's: the firm goes on seeing its own words
    await ok(
      'PUT',
      `${A}/duties/${after[0].dutyId}`,
      { title: 'Return, ask cousin Meera', every: 'month', due: { day: 1, monthsAfter: 1 } },
      alder,
    );
    const own = (await ok('GET', `${F}/practice`))['practice'];
    assert.equal(JSON.stringify(own).includes('Meera'), false);
    assert.ok(own.clients.find((x: any) => x.name === 'Alder').late.length >= 1);

    // a rule learned at Alder: one says nothing about Alder, one names a customer of theirs, one a number
    const rowsA: [string, string, string][] = [
      ['Airfare to Pune', 'Kettle & Co', 'Travel'],
      ['Paper and pens', 'Kettle & Co', 'Office'],
      ['Airfare, return', 'Rajesh Kumar', 'Travel'],
    ];
    const [good, named, numbered] = await settle(dir, wa, rowsA, [
      { column: 'Description', op: 'says', value: 'airfare', then: 'Travel' },
      { column: 'From', op: 'is', value: 'rajesh kumar', then: 'Travel' },
      { column: 'Description', op: 'says', value: 'ac-20417', then: 'Office' },
    ]);
    const could = (await ok('GET', `${A}/advisers`, undefined, alder))['couldSend'];
    const of = (id: string) => could.find((x: any) => x.ruleId === id);
    assert.deepEqual(of(good!).keeps, []);
    assert.deepEqual(of(good!).texts.includes('airfare') && of(good!).texts.includes(step.instruction), true);
    assert.match(of(named!).keeps[0], /“rajesh kumar” may be the name of somebody you deal with/);
    assert.match(of(numbered!).keeps[0], /“ac-20417” is a number of yours/);
    const send = (id: string) => server.request('POST', `${A}/advisers/${offer.linkId}/lessons`, { ruleId: id }, alder);
    assert.equal((await send(named!)).status, 412);
    assert.equal((await send(good!)).status, 201);
    assert.equal((await send(good!)).status, 412, 'once');

    // the firm looks at it before any other client does
    const sent = (await ok('GET', `${F}/practice`))['practice'].sent[0];
    assert.deepEqual([sent.from, sent.inWords.toLowerCase().includes('airfare')], ['Alder', true]);
    assert.equal((await ok('GET', `${B}/advisers`, undefined, birch))['offers'].length, 1);
    await ok('POST', `${F}/practice/sent/${sent.lessonId}`, { act: 'add' });
    assert.equal((await ok('GET', `${A}/advisers`, undefined, alder))['offers'].length, 0, 'Alder has it already');

    // at Birch it is tried on Birch's own answers
    await settle(
      dir,
      wb,
      [
        ['Airfare to Delhi', 'x', 'Travel'],
        ['Airfare, group', 'x', 'Travel'],
        ['Tape', 'x', 'Office'],
      ],
      [],
    );
    const lesson = async () => (await ok('GET', `${B}/advisers`, undefined, birch))['offers'].find((x: any) => x.kind === 'lesson');
    assert.deepEqual((await lesson()).trial, { verdict: 'holds', inWords: 'right on all 2 settled here that it speaks about' });
    await settle(
      dir,
      wb,
      [
        ['Airfare to Delhi', 'x', 'Travel'],
        ['Airfare for a customer', 'x', 'Office'],
      ],
      [],
    );
    const l = await lesson();
    assert.equal(l.trial.verdict, 'does_not_hold');
    const refused = await server.request('POST', `${B}/advisers/${l.linkId}/offers/${l.itemId}`, { act: 'take' }, birch);
    assert.deepEqual([refused.status, /wrong on 1 of the 2/.test(refused.bodyText)], [412, true]);
    await settle(dir, wb, [['Airfare to Delhi', 'x', 'Travel']], []);
    await ok('POST', `${B}/advisers/${l.linkId}/offers/${l.itemId}`, { act: 'take' }, birch);
    const rules = (await ok('GET', `${B}/judgments`, undefined, birch))['rules'];
    assert.deepEqual([rules.length, rules[0].state, rules[0].from.firm], [1, 'approved', 'Mehta & Shah']);

    // the firm's own brief says what is late across its clients
    const counts = composeBrief({
      now,
      since: now,
      tasks: [],
      plans: [],
      audit: [],
      setAside: { total: 0, groups: [] },
      stops: { instance: false, workspacePaused: false, named: 0 },
      limits: [],
      due: { late: [], soon: [], clients: { late: 2, soon: 1, clients: 1 } },
    });
    assert.ok(counts.atRisk.includes('2 due dates are late at 1 client: open Clients.'));

    // Alder ends it: the firm sees nothing from that moment, and Alder keeps what it took
    await ok('POST', `${A}/advisers/${offer.linkId}/end`, {}, alder);
    const gone = (await ok('GET', `${F}/practice`))['practice'].clients.find((x: any) => x.name === 'Alder');
    assert.deepEqual([gone.state, gone.late, gone.kept.times], ['ended', [], 0]);
    assert.equal((await ok('GET', `${A}/duties`, undefined, alder))['duties'].length, 2);
    // and the firm can end the other
    const linkB = (await ok('GET', `${F}/practice`))['practice'].clients.find((x: any) => x.name === 'Birch').linkId;
    await ok('POST', `${F}/practice/clients/${linkB}/end`);
    const there = (await ok('GET', `${B}/advisers`, undefined, birch))['advisers'][0];
    assert.deepEqual([there.endedAt === null, there.seesNow], [false, null]);
  });
});
