// ADR 0109 to 0111: what was agreed is held against every line and a person asks for what is short; what rests on one person is
// written down and handed over; and what XO brought in is counted only where it can be shown, and only once a person accepts it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkSeal } from '@xo/sealed-files';
import { closeMonth, month, monthToAccept, results, sayAbout } from '../src/results/service.js';
import { loadPlans } from '../src/plans/plans.js';
import type { WorkspaceDataConfig } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';

const DAY = 86_400_000;
const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString();
const day = (offset: number) => iso(offset).slice(0, 10);

interface World {
  server: TestServer;
  dir: string;
  ws: string;
  base: string;
  ledgerId: string;
  ok: <T = Record<string, any>>(method: string, path: string, body?: unknown, as?: Record<string, string>, status?: number[]) => Promise<T>;
  event: (...e: unknown[]) => Promise<void>;
  caseEvent: (...e: unknown[]) => Promise<void>;
}
async function world(run: (x: World) => Promise<void>, deps: Record<string, unknown> = {}) {
  await withTempDir('xo-agreed-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, ...deps });
    try {
      const ok = async <T>(
        method: string,
        path: string,
        body?: unknown,
        as: Record<string, string> = {},
        status = [200, 201],
      ): Promise<T> => {
        const r = await server.request(method, path, body as never, as);
        assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
        return r.json<T>();
      };
      const ws = (await ok<{ workspaceId: string }>('POST', '/workspaces', { name: 'Northside' })).workspaceId;
      const base = `/workspaces/${ws}`;
      const { ledger } = await ok<{ ledger: { ledgerId: string } }>('POST', `${base}/ledgers`, {
        name: 'Commission',
        policy: { currency: 'INR' },
        intake: {},
      });
      const log =
        (file: string) =>
        async (...es: unknown[]) => {
          for (const e of es) await appendFile(join(dir, ws, 'ledgers', ledger.ledgerId, file), `${JSON.stringify(e)}\n`);
        };
      await run({ server, dir, ws, base, ledgerId: ledger.ledgerId, ok, event: log('events.jsonl'), caseEvent: log('cases.jsonl') });
    } finally {
      await server.stop();
    }
  });
}
const line = (reference: string, party: string, base: number, amount: number, period: string) => ({
  type: 'expected.recorded',
  at: iso(-200),
  item: {
    id: `exp:${reference}`,
    reference,
    party,
    amount,
    base,
    rate: (amount / base) * 100,
    period,
    dueDate: `${period}-28`,
    evidence: [{ sourceId: 's' }],
  },
});
const paid = (id: string, reference: string, amount: number, on: string, by: unknown = { kind: 'rule', rule: 'single_reference' }) => [
  {
    type: 'received.recorded',
    at: `${on}T10:00:00.000Z`,
    item: { id: `rcv:${id}`, date: on, amount, references: [reference], evidence: [{ sourceId: 'b' }] },
  },
  {
    type: 'match.made',
    at: `${on}T10:00:00.000Z`,
    matchId: `m_${id}`,
    receivedId: `rcv:${id}`,
    allocations: [{ expectedId: `exp:${reference}`, amount }],
    by,
    explanation: 'quoted',
  },
];
const FOLLOW_UP = {
  contacts: { Alder: ['pay@alder.example'] },
  subject: '{party}: {count} overdue',
  body: '{items}\n{case}',
  signature: 'Asha, Accounts',
};

test('a rate agreed is held against every line; the letter asks only for what is short and is kept true', async () => {
  await world(async ({ server, base, ledgerId, ok, event }) => {
    const get = () => ok('GET', `${base}/agreements`);
    for (let i = 1; i <= 6; i++) await event(line(`A-${i}`, 'Alder', 100_000, 12_500, '2026-04'));
    await event(line('A-7', 'Alder', 100_000, 15_000, '2026-04'), ...paid('a7', 'A-7', 12_500, '2026-05-20'));
    await event(...paid('a1', 'A-1', 12_500, '2026-05-20'));
    await event(line('B-1', 'Birch', 50_000, 5_000, '2026-04'));

    const none = await get();
    assert.equal(none['ledgers'][0].missing, 0, 'nothing is short of a rate nobody has given');
    assert.deepEqual(
      none['suggestions'].map((s: any) => [s.party, s.rate, s.lines, s.of]),
      [['Alder', 12.5, 6, 7]],
      'what has been usual is offered as a question, not taken as what was agreed',
    );

    // a document says it: the words must be there and say the rate
    const up = await ok(
      'POST',
      `${base}/sources?filename=terms.txt`,
      Buffer.from('Schedule 2. Alder shall pay 15% of net premium on every policy.'),
    );
    const sourceId = (up['source'] ?? up)['sourceId'] as string;
    const found = await ok('GET', `${base}/agreements/rates-in?sourceId=${sourceId}`);
    assert.deepEqual(
      found['rates'].map((x: any) => x.rate),
      [15],
    );
    const term = {
      party: 'ALDER',
      rate: 15,
      from: '2026-04-01',
      basis: { kind: 'document', sourceId, quote: 'Alder shall pay 15% of net premium' },
    };
    for (const [bad, say] of [
      [{ ...term, basis: { ...term.basis, quote: 'Alder shall pay 18% of net premium' } }, /not in the document/],
      [{ ...term, rate: 18 }, /do not say 18/],
      [{ ...term, rate: 0 }, /above 0/],
    ] as const) {
      const r = await server.request('POST', `${base}/agreements/terms`, { terms: [bad] });
      assert.equal(r.status, 400);
      assert.match(r.bodyText, say);
    }
    const kept = await ok('POST', `${base}/agreements/terms`, { terms: [term] });
    assert.equal(kept['terms'][0].document, 'terms.txt');
    const alder = kept['ledgers'][0].parties.find((p: any) => p.party === 'Alder');
    assert.deepEqual([alder.missing, alder.missingLines, alder.canWrite], [17_500, 7, false]);
    assert.equal(alder.held[0].why, 'asked for at 12.5%; 15% was agreed');
    assert.deepEqual(kept['suggestions'], []);
    assert.equal(
      (await server.request('POST', `${base}/agreements/terms`, { terms: [{ ...term, rate: 15 }] })).status,
      412,
      'one rate from one day',
    );

    // nobody can be written to before somebody says who
    const early = await server.request('POST', `${base}/agreements/ask`, { ledgerId, party: 'Alder' });
    assert.equal(early.status, 412);
    assert.match(early.bodyText, /no address is set for Alder/);
    await ok('PUT', `${base}/ledgers/${ledgerId}/follow-up`, { followUp: { ...FOLLOW_UP, contacts: {} } });
    assert.equal((await server.request('POST', `${base}/agreements/ask`, { ledgerId, party: 'Alder', to: 'nobody' })).status, 400);
    // an address given with the question is kept as theirs
    await ok('POST', `${base}/agreements/ask`, { ledgerId, party: 'Alder', to: 'pay@alder.example' });
    const asked = await ok('POST', `${base}/agreements/ask`, { ledgerId, party: 'Alder' });
    assert.deepEqual([asked['asked'].lines, asked['asked'].amount], [7, 17_500]);
    const letter = asked['ledgers'][0].parties.find((p: any) => p.party === 'Alder').asked;
    assert.equal(letter.status, 'awaiting_approval', 'it waits for a person');
    assert.deepEqual(letter.letter.to, ['pay@alder.example']);
    assert.match(
      letter.letter.body,
      /1\. A-1: INR 15,000\.00 by our agreement, INR 2,500\.00 short \(asked for at 12\.5%; 15% was agreed\)/,
    );
    assert.match(letter.letter.body, /INR 17,500\.00 is due in all/);
    assert.match(letter.letter.body, /Asha, Accounts/);
    // asking again gives the same letter, not a second one
    assert.equal((await ok('POST', `${base}/agreements/ask`, { ledgerId, party: 'Alder' }))['asked'].draftId, asked['asked'].draftId);

    // a goal can be about it, and says whom to ask
    const g = await ok('POST', `${base}/kept-goals`, {
      title: 'Get what we agreed',
      measure: { kind: 'agreed_short', ledgerId },
      direction: 'down_to',
      target: 0,
    });
    assert.equal(g['goal'].readings[0].value, 17_500);
    assert.deepEqual([g['holdingBack'][0].what, g['holdingBack'][0].next.action], ['Alder', 'ask_agreed']);
  });
});

test('what came after a rate was asked about counts; what was coming anyway does not; a month is closed once and stays', async () => {
  // a clock that stays in one month: the 20th of last month and the ones before it
  const now = new Date();
  const m = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
  await withTempDir('xo-plans-', async (plansDir) => {
    const plansFile = join(plansDir, 'plans.json');
    const limits = { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: null, connectedSources: null, members: null };
    await writeFile(
      plansFile,
      JSON.stringify({
        schema: 'xo.plans.v1',
        default: 'p',
        plans: { p: { name: 'P', price: null, limits, results: { sharePercent: 10, capAMonth: 300, currency: 'INR' } } },
      }),
    );
    await assert.rejects(async () => {
      await writeFile(
        join(plansDir, 'bad.json'),
        JSON.stringify({
          schema: 'xo.plans.v1',
          default: 'p',
          plans: { p: { name: 'P', price: null, limits, results: { sharePercent: 90, capAMonth: 1, currency: 'INR' } } },
        }),
      );
      await loadPlans({ plansFile: join(plansDir, 'bad.json') });
    }, /sharePercent \(above 0, at most 50\)/);
    await world(async ({ server, dir, ws, base, ledgerId, ok, event }) => {
      await event(line('A-1', 'Alder', 100_000, 12_500, m(4)), line('A-2', 'Alder', 100_000, 12_500, m(4)));
      await ok('PUT', `${base}/ledgers/${ledgerId}/follow-up`, { followUp: FOLLOW_UP });
      await ok('POST', `${base}/agreements/terms`, { terms: [{ party: 'Alder', rate: 15, from: `${m(6)}-01` }] });
      // a person asked themselves, two months ago
      await ok('POST', `${base}/agreements/ask`, { ledgerId, party: 'Alder', how: 'told' });
      const cases = join(dir, ws, 'ledgers', ledgerId, 'cases.jsonl');
      await writeFile(cases, (await readFile(cases, 'utf8')).replaceAll(now.toISOString().slice(0, 10), `${m(3)}-10`));
      await event(
        ...paid('one', 'A-1', 12_500, `${m(2)}-05`),
        ...paid('two', 'A-1', 2_500, `${m(2)}-20`),
        ...paid('three', 'A-2', 14_000, `${m(1)}-09`),
      );

      const record = JSON.parse(
        await readFile(join(dir, 'workspaces', `${ws}.json`), 'utf8').catch(() => 'null'),
      ) as WorkspaceRecord | null;
      const orgId = record?.orgId ?? (await ok('GET', base))['orgId'];
      const c = {
        workspace: { workspaceId: ws, identityId: 'test-identity', ...(orgId !== undefined ? { orgId } : {}) } as WorkspaceRecord,
        dataConfig: { dataRootDir: dir, plansFile } as WorkspaceDataConfig,
        env: {},
      };
      const all = await results(c);
      assert.deepEqual(all.waiting, [{ currency: 'INR', amount: 1_000, lines: 1 }], 'the rest of A-2 is still to come');
      const two = all.months.find((x) => x.month === m(2))!;
      assert.deepEqual(
        [two.state, two.lines.length, two.lines[0]!.amount],
        ['to_accept', 1, 2_500],
        'the 12,500 asked for all along is no result',
      );
      assert.match(two.lines[0]!.how, /1 line below the agreed rate, first asked about on .*, then paid: A-1/);
      assert.equal(all.months.find((x) => x.month === m(1))!.lines[0]!.amount, 1_500);
      assert.deepEqual([two.fee!.amount, two.totals[0]!.accepted], [0, 0], 'nothing is owed for what nobody accepted');

      // a key cannot accept, and a month still running or with something undecided cannot be closed
      const byKey = await server.request('POST', `${base}/results/${m(2)}/say`, { say: 'accepted' });
      assert.deepEqual([byKey.status, /person who signed in/.test(byKey.bodyText)], [412, true]);
      await assert.rejects(closeMonth(c, m(2), 'asha'), /accept or strike out every line/);
      await sayAbout(c, m(1), { say: { say: 'accepted' } }, 'asha');
      await assert.rejects(closeMonth(c, m(1), 'asha'), /close the months before it first/);
      await assert.rejects(closeMonth(c, m(0), 'asha'), /not over yet/);

      await sayAbout(c, m(2), { lineId: two.lines[0]!.id, say: { say: 'accepted' } }, 'asha');
      const closed = await closeMonth(c, m(2), 'asha');
      assert.deepEqual([closed.state, closed.fee!.amount, closed.fee!.capped], ['closed', 250, false]);
      const file = await ok('GET', `${base}/results/${m(2)}/file`);
      assert.equal(checkSeal(file).ok, true);
      assert.equal(checkSeal({ ...file, body: { ...file['body'], totals: [] } }).ok, false);
      await assert.rejects(sayAbout(c, m(2), { say: { say: 'accepted' } }, 'asha'), /this month is closed/);

      // the payment bounced since: the closed month stays, the next one takes it back
      await event({ type: 'match.undone', at: iso(0), matchId: 'm_two', by: 'asha', reason: 'bounced' });
      assert.equal((await month(c, m(2))).totals[0]!.accepted, 2_500);
      const next = await month(c, m(1));
      assert.deepEqual(
        next.lines.map((l) => [l.kind, l.amount, l.said?.say ?? null]),
        [
          ['found', 1_500, 'accepted'],
          ['given_back', -2_500, null],
        ],
      );
      await sayAbout(c, m(1), { say: { say: 'accepted' } }, 'asha');
      const second = await closeMonth(c, m(1), 'asha');
      assert.deepEqual(
        [second.fee!.amount, second.fee!.carry],
        [0, -1_000],
        'what went back beyond the month is carried, and nothing is charged',
      );

      assert.equal(await monthToAccept(c), undefined, 'last month is closed already');
      assert.equal((await results(c)).fee?.sharePercent, 10);
    });
  });
});

test('what rests on one person is seen, written down and handed over, and the note stays when they leave', async () => {
  await world(async ({ server, base, ok, event }) => {
    const people: Record<string, Record<string, string>> = {};
    for (const [id, role] of [
      ['asha', 'publisher'],
      ['ravi', 'publisher'],
    ] as const) {
      people[id] = TestServer.authHeader((await server.issueAdditionalIdentity(id)).apiKey);
      await ok('POST', `${base}/members`, { identityId: id, role, displayName: id === 'asha' ? 'Asha Rao' : 'Ravi Iyer' });
    }
    const by = (id: string) => ({ kind: 'person', id });
    for (let i = 1; i <= 4; i++)
      await event(line(`A-${i}`, 'Alder', 1_000, 100, '2026-10'), ...paid(`a${i}`, `A-${i}`, 100, day(-i), by('asha')));
    for (let i = 1; i <= 4; i++)
      await event(line(`B-${i}`, 'Birch', 1_000, 100, '2026-10'), ...paid(`b${i}`, `B-${i}`, 100, day(-i), by(i === 1 ? 'ravi' : 'asha')));

    const seen = await ok('GET', `${base}/know-how`);
    assert.deepEqual(
      seen['subjects'].map((s: any) => [s.label, s.restsOn, s.atRisk, s.who.map((w: any) => w.name).sort()]),
      [
        ['Alder', 'one_person', true, ['Asha Rao']],
        ['Birch', 'shared', false, ['Asha Rao', 'Ravi Iyer']],
      ],
    );
    // who does not manage the workspace learns that it rests on one person, not who
    const ravis = await ok('GET', `${base}/know-how`, undefined, people['ravi']);
    assert.deepEqual([ravis['manages'], ravis['members'], ravis['subjects'][0].who, ravis['subjects'][0].onMe], [false, [], [], false]);
    assert.equal(JSON.stringify(ravis).includes('Asha'), false);
    assert.equal((await ok('GET', `${base}/know-how`, undefined, people['asha']))['subjects'][0].onMe, true);

    // Asha is leaving; a colleague cannot start that for her, she can, and the owner sees it
    assert.equal((await server.request('POST', `${base}/know-how/handovers`, { person: 'asha' }, people['ravi'])).status, 403);
    const mine = await ok(
      'POST',
      `${base}/kept-goals`,
      {
        title: 'Ring every client once',
        measure: { kind: 'person', unit: { kind: 'count', noun: 'clients' } },
        direction: 'up_to',
        target: 30,
        startsAt: 2,
      },
      people['asha'],
    );
    const started = (await ok('POST', `${base}/know-how/handovers`, { lastDay: day(14) }, people['asha']))['handover'];
    assert.deepEqual(
      started.items.map((x: any) => [x.kind, x.label]),
      [
        ['know_how', 'Alder'],
        ['goal', 'Ring every client once'],
      ],
    );
    const H = `${base}/know-how/handovers/${started.handoverId}`;
    assert.equal((await ok('GET', `${base}/know-how/handovers`, undefined, people['ravi']))['handovers'].length, 0);
    assert.equal(
      (await server.request('POST', `${H}/items/${mine['goal'].goalId}`, { act: 'take' }, people['asha'])).status,
      412,
      'she cannot take it over from herself',
    );
    await ok('POST', `${H}/items/${mine['goal'].goalId}`, { act: 'take' }, people['ravi']);
    // the note does the rest, wherever it is written
    await ok(
      'POST',
      `${base}/know-how/notes`,
      { company: 'ALDER', text: 'Ring Priya before the 5th. The front desk cannot release money.' },
      people['asha'],
    );
    const after = (await ok('GET', `${base}/know-how/handovers`))['handovers'][0];
    assert.deepEqual([after.left, after.items.map((x: any) => x.done.how)], [0, ['note', 'taken']]);
    const note = await ok('GET', `${base}/know-how/note?company=alder`, undefined, people['ravi']);
    assert.match(note['note'].text, /Ring Priya/);
    assert.deepEqual([note['note'].by.me, note['note'].by.name], [false, undefined]);

    // she has left: nobody here knows Alder now, and what she wrote is still theirs
    await ok('DELETE', `${base}/members/asha`);
    const left = await ok('GET', `${base}/know-how`);
    assert.deepEqual(
      left['subjects'].map((x: any) => [x.label, x.restsOn, x.atRisk]),
      [
        ['Birch', 'one_person', true],
        ['Alder', 'nobody_here', false],
      ],
      'the note on Alder stays with the business; Birch rests on Ravi alone now',
    );
    await ok('POST', `${H}/close`);

    // the file a business leaves with has both
    const inside = await ok('GET', `${base}/takeout`);
    assert.ok(inside['tables'].some((t: any) => t.name === 'What to know' && t.rows === 1));
  });
});

test('a finished fair test counts at the low end of its range, its money is not counted twice, and coincidence is shown beside it', async () => {
  await world(async ({ dir, ws, base, ledgerId, ok, event, caseEvent }) => {
    const now = new Date();
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    await event(line('A-1', 'Alder', 100_000, 12_500, last), line('A-2', 'Alder', 10_000, 1_250, last));
    await ok('PUT', `${base}/ledgers/${ledgerId}/follow-up`, { followUp: FOLLOW_UP });
    await ok('POST', `${base}/agreements/terms`, { terms: [{ party: 'Alder', rate: 15, from: '2020-01-01' }] });
    const at = `${last}-02T08:00:00.000Z`;
    const opened = (caseId: string, expectedIds: string[], extra = {}) => ({
      type: 'case.opened',
      at,
      caseId,
      party: 'Alder',
      expectedIds,
      reason: 'r',
      ...extra,
    });
    const q = (reference: string, expected: number, short: number) => ({
      reference,
      kind: 'short',
      expected,
      stated: expected - short,
      short,
      itemId: `exp:${reference}`,
      got: 0,
    });
    await caseEvent(
      opened('case_t', ['exp:A-1']),
      {
        type: 'chaser.drafted',
        at,
        caseId: 'case_t',
        draftId: 'd1',
        to: ['x'],
        subject: 's',
        body: 'b',
        items: [{ expectedId: 'exp:A-1', amount: 12_500 }],
      },
      { type: 'chaser.sent', at, caseId: 'case_t', draftId: 'd1', messageId: 'm', by: 'asha' },
      // and a letter about the rate on both lines, which went
      opened('case_q', [], { kind: 'query', about: 'agreed' }),
      {
        type: 'chaser.drafted',
        at,
        caseId: 'case_q',
        draftId: 'd2',
        to: ['x'],
        subject: 's',
        body: 'b',
        lines: [q('A-1', 15_000, 2_500), q('A-2', 1_500, 250)],
      },
      { type: 'chaser.sent', at, caseId: 'case_q', draftId: 'd2', messageId: 'm2', by: 'asha' },
    );
    await event(...paid('x', 'A-1', 15_000, `${last}-10`), ...paid('y', 'A-2', 1_500, `${last}-10`));
    await mkdir(join(dir, ws, 'state', 'fair-tests'), { recursive: true });
    const testDoc = (id: string, o: Record<string, unknown>) =>
      writeFile(
        join(dir, ws, 'state', 'fair-tests', `${id}.json`),
        JSON.stringify({
          schema: 'xo.fair-test.v1',
          testId: id,
          ledgerId,
          ledgerName: 'Commission',
          currency: 'INR',
          test: { startedAt: at, a: { name: 'Nothing', nothing: true }, b: { name: 'Reminders' } },
          status: 'finished',
          endedAt: `${last}-25T00:00:00.000Z`,
          ...o,
        }),
      );
    const extra = { amount: 40_000, low: 22_000, high: 61_000 };
    const result = (verdict: string) => ({
      result: {
        comparison: { pairs: 12, verdict, extra },
        inWords: 'w',
        offPlan: 0,
        cases: [{ caseId: 'case_t', arm: 'b', asked: 1, got: 1 }],
      },
    });
    await testDoc('ft_00000000000000000001', result('b'));
    await testDoc('ft_00000000000000000002', result('cannot_tell'));
    // sending nothing did better: nothing XO brought in
    await testDoc('ft_00000000000000000003', result('a'));
    const v = await ok('GET', `${base}/results`);
    const one = v['months'].find((x: any) => x.month === last);
    assert.deepEqual(
      one.lines.map((l: any) => [l.kind, l.amount]),
      [
        ['caused', 22_000],
        ['found', 250],
      ],
      'the test counts A-1 already: only A-2 is counted as found',
    );
    assert.match(one.lines[0].how, /on 24 cases shared out by chance, between 22,000 and 61,000 more came in; the lower figure is counted/);
    assert.deepEqual([one.notCounted[0].amount, one.fee, one.state], [15_000, null, 'to_accept']);
  });
});
