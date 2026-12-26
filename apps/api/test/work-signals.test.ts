/**
 * K2 — from a team's mail and calendar for a test month, XO proposes the recurring work, the parties, the deadlines and the
 * commitments a person would list, each with the words it came from, and acts on none: a scan changes nothing, and a proposal is
 * only recorded as the organisation's knowledge when a person accepts it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs, icsToText, rruleInWords } from '../src/work-signals/ics.js';
import {
  addresses,
  dateIn,
  sentencesOf,
  subjectPattern,
  workSignals,
  type CalendarItem,
  type MailMessage,
} from '../src/work-signals/signals.js';
import { mergeScan } from '../src/work-signals/store.js';
import { eventToIcs, graphRecurrenceToRrule } from '@xo/connect';
import { TestServer, withTempDir } from './test-helpers.js';

const US = 'accounts@acme-trading.example';

const eml = (o: { from: string; to: string; date: string; subject: string; body: string; cc?: string }) =>
  [
    `From: ${o.from}`,
    `To: ${o.to}`,
    ...(o.cc !== undefined ? [`Cc: ${o.cc}`] : []),
    `Date: ${o.date}`,
    `Subject: ${o.subject}`,
    `Message-ID: <${Math.random().toString(36).slice(2)}@mail.example>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    o.body,
    '',
  ].join('\r\n');

const ics = (o: {
  uid: string;
  summary: string;
  start: string;
  rrule?: string;
  organizer: string;
  attendees: string[];
  description?: string;
}) =>
  new TextDecoder().decode(
    eventToIcs({
      id: o.uid,
      calendar: 'main',
      summary: o.summary,
      start: o.start,
      allDay: false,
      ...(o.rrule !== undefined ? { rrule: o.rrule } : {}),
      organizer: { email: o.organizer },
      attendees: o.attendees.map((email) => ({ email })),
      ...(o.description !== undefined ? { description: o.description } : {}),
      updatedAt: '2026-11-20T10:00:00.000Z',
      cancelled: false,
    }),
  );

/** The test month: what a person on the team would list from it is in the assertions below. */
const MAIL = [
  ...[
    'Mon, 7 Dec 2026 09:00:00 +0530',
    'Mon, 14 Dec 2026 09:05:00 +0530',
    'Mon, 21 Dec 2026 08:58:00 +0530',
    'Mon, 28 Dec 2026 09:01:00 +0530',
  ].map((date, k) =>
    eml({
      from: 'Depot Desk <stock@depot-logistics.example>',
      to: US,
      date,
      subject: `Weekly stock report – week ${50 + k}`,
      body: 'Attached is this week’s stock report.',
    }),
  ),
  eml({
    from: 'Priya Menon <priya@brightlabs.example>',
    to: US,
    cc: 'Arun Das <arun@brightlabs.example>',
    date: 'Tue, 1 Dec 2026 11:00:00 +0530',
    subject: 'Agreement for the new year',
    body: 'Hello,\n\nPlease send the signed agreement by 15 December 2026. Our finance team closes the books then.\n\nThanks,\nPriya',
  }),
  eml({
    from: `Acme Accounts <${US}>`,
    to: 'Priya Menon <priya@brightlabs.example>',
    date: 'Wed, 9 Dec 2026 16:20:00 +0530',
    subject: 'Re: Agreement for the new year',
    body: 'Hi Priya,\n\nWe will send the revised quote by Friday. Could you confirm the delivery address?\n\nRegards,\nAcme Accounts\n\nOn Tue, 1 Dec 2026 Priya wrote:\n> We will pay by 1 January.\n',
  }),
  eml({
    from: 'Ravi Kumar <ravi.k@gmail.com>',
    to: US,
    date: 'Thu, 3 Dec 2026 10:00:00 +0530',
    subject: 'Invoice copy',
    body: 'Can you share a copy of last month’s bill?',
  }),
  eml({
    from: 'Ravi Kumar <ravi.k@gmail.com>',
    to: US,
    date: 'Fri, 18 Dec 2026 10:00:00 +0530',
    subject: 'Payment',
    body: 'The payment is due on 20/12/2026, as agreed.',
  }),
];
const EVENTS = [
  ics({
    uid: 'evt-close',
    summary: 'Month-end close review',
    start: '2026-11-03T05:30:00.000Z',
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=3',
    organizer: US,
    attendees: ['cfo@acme-trading.example', US],
  }),
  ics({
    uid: 'evt-sales',
    summary: 'Sales call with Brightlabs',
    start: '2026-12-02T06:00:00.000Z',
    rrule: 'FREQ=WEEKLY;BYDAY=WE',
    organizer: US,
    attendees: ['priya@brightlabs.example'],
    description: 'Agenda: pricing for next year. The rate card must be agreed before 18 December.',
  }),
  ics({ uid: 'evt-once', summary: 'Office party', start: '2026-12-19T12:00:00.000Z', organizer: US, attendees: [US] }),
];

test('dates are read against the day they were written; sentences leave out quoted replies and signatures', () => {
  const w = '2026-12-09T10:50:00.000Z'; // a Wednesday
  assert.deepEqual(dateIn('by 15 December 2026', w)?.date, '2026-12-15');
  assert.equal(dateIn('due on 20/12/2026', w)?.date, '2026-12-20');
  assert.equal(dateIn('send it by 03/04/2027', w)?.date, '2027-04-03', 'day first');
  assert.equal(dateIn('send it by 12/25/2026', w)?.date, '2026-12-25', 'cannot be day first: month first');
  assert.equal(dateIn('by Friday', w)?.date, '2026-12-11');
  assert.equal(dateIn('by next Monday', w)?.date, '2026-12-21');
  assert.equal(dateIn('before 18 December', w)?.date, '2026-12-18');
  assert.equal(dateIn('by 5 Jan', w)?.date, '2027-01-05', 'a day with no year is the next one');
  assert.equal(dateIn('by month-end', w)?.date, '2026-12-31');
  assert.equal(dateIn('within 3 days', w)?.date, '2026-12-12');
  assert.equal(dateIn('send it before the 25th', w)?.date, '2026-12-25', 'the next 25th');
  assert.equal(dateIn('by the 5th', w)?.date, '2027-01-05');
  assert.equal(dateIn('by the 31st', '2027-02-10T00:00:00Z')?.date, '2027-03-31', 'a month that has one');
  assert.equal(dateIn('by 31 February', w), undefined, 'not a date');
  assert.equal(dateIn('as soon as you can', w), undefined);
  assert.deepEqual(sentencesOf('First one here. Second one?\n\n--\nSig line\n'), ['First one here.', 'Second one?']);
  assert.deepEqual(sentencesOf('We will call.\n\nOn Monday X wrote:\n> We will pay by 1 May.'), ['We will call.']);
  assert.equal(subjectPattern('RE: Weekly stock report – week 52'), subjectPattern('Weekly stock report – week 50'));
  assert.equal(subjectPattern('Statement for November 2026'), subjectPattern('Statement for December 2026'));
  assert.deepEqual(addresses('"Menon, Priya" <Priya@Brightlabs.example>, arun@brightlabs.example'), [
    { name: 'Menon, Priya', email: 'priya@brightlabs.example' },
    { email: 'arun@brightlabs.example' },
  ]);
});

test('calendar events: Graph recurrence as RRULE, written and read back as iCalendar, said in words', () => {
  assert.equal(
    graphRecurrenceToRrule({
      pattern: { type: 'relativeMonthly', interval: 1, daysOfWeek: ['friday'], index: 'last' },
      range: { type: 'noEnd' },
    }),
    'FREQ=MONTHLY;BYDAY=-1FR',
  );
  assert.equal(
    graphRecurrenceToRrule({
      pattern: { type: 'weekly', interval: 2, daysOfWeek: ['tuesday', 'thursday'] },
      range: { type: 'endDate', endDate: '2027-06-30' },
    }),
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20270630',
  );
  assert.equal(
    rruleInWords('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20270630'),
    'every 2 weeks on Tuesday and Thursday, until 2027-06-30',
  );
  assert.equal(rruleInWords('FREQ=MONTHLY;BYDAY=-1FR'), 'every month on the last Friday');
  const long = ics({
    uid: 'x',
    summary: 'Review, budget; and plan — ' + 'very long title '.repeat(8),
    start: '2026-12-02T06:00:00.000Z',
    rrule: 'FREQ=DAILY',
    organizer: US,
    attendees: [],
  });
  assert.ok(
    long.split('\r\n').every((l) => Buffer.byteLength(l) <= 75),
    'lines folded at 75 octets',
  );
  const [e] = parseIcs(long);
  assert.equal(e!.summary.startsWith('Review, budget; and plan'), true, 'escaped and unfolded back');
  assert.equal(e!.rrule, 'FREQ=DAILY');
  assert.match(
    icsToText(EVENTS[1]!),
    /Event: Sales call with Brightlabs\.\nWhen: 2026-12-02 06:00 UTC\.\nRepeats: every week on Wednesday\./,
  );
});

test('a test month: the recurring work, parties, deadlines and commitments a person would list, each quoted', () => {
  const messages: MailMessage[] = MAIL.map((raw, k) => {
    const h = (n: string) => new RegExp(`^${n}: (.*)$`, 'm').exec(raw)?.[1];
    return {
      sourceId: `src_m${k}`,
      filename: `m${k}.eml`,
      from: addresses(h('From'))[0]!,
      to: addresses(h('To')),
      cc: addresses(h('Cc')),
      date: new Date(h('Date')!).toISOString(),
      subject: h('Subject')!,
      body: raw.split('\r\n\r\n').slice(1).join('\r\n\r\n'),
    };
  });
  const events: CalendarItem[] = EVENTS.map((raw, k) => ({
    sourceId: `src_e${k}`,
    filename: `e${k}.ics`,
    event: parseIcs(raw)[0]!,
    raw,
    at: '2026-11-20T10:00:00.000Z',
  }));
  const s = workSignals({ messages, events, ownDomains: ['acme-trading.example'], ownAddresses: [US] });
  const of = (k: string) => s.filter((x) => x.kind === k);

  assert.deepEqual(
    of('recurring').map((x) => [x.details['what'], x.details['every']]),
    [
      ['Month-end close review', 'every month on day 3'],
      ['Sales call with Brightlabs', 'every week on Wednesday'],
      ['Weekly stock report – week 53', 'week'],
    ],
  );
  assert.deepEqual(
    of('deadline').map((x) => x.details['due']),
    ['2026-12-15', '2026-12-18', '2026-12-20'],
  );
  assert.match(of('deadline')[0]!.evidence[0]!.quote, /^Please send the signed agreement by 15 December 2026\.$/);
  assert.match(of('deadline')[1]!.evidence[0]!.quote, /rate card must be agreed before 18 December/);
  assert.deepEqual(
    of('commitment').map((x) => [x.details['by'], x.details['due'], x.evidence[0]!.quote]),
    [['Acme Accounts <accounts@acme-trading.example>', '2026-12-11', 'We will send the revised quote by Friday.']],
    'the team’s own promise, not the question beside it, and not the line quoted from the other side',
  );
  assert.deepEqual(
    of('party')
      .map((x) => x.details['party'])
      .sort(),
    ['brightlabs.example', 'depot-logistics.example', 'ravi.k@gmail.com'],
  );
  const bright = of('party').find((x) => x.details['party'] === 'brightlabs.example')!;
  assert.equal(bright.details['meetings'], 1);
  assert.ok((bright.details['people'] as string[]).some((p) => p.includes('arun@brightlabs.example')));
  for (const x of s) {
    assert.ok(x.evidence.length > 0 && x.evidence.every((e) => e.quote.length > 0 && e.sourceId.startsWith('src_')), `${x.kind}: quoted`);
  }
  // the same messages give the same proposals
  assert.deepEqual(
    workSignals({ messages, events, ownDomains: ['acme-trading.example'], ownAddresses: [US] }).map((x) => x.signalId),
    s.map((x) => x.signalId),
  );
});

test('a rescan keeps decisions: accepted stays accepted (even when no longer found); a dismissed one does not come back', () => {
  const sig = (id: string) => ({
    signalId: id,
    kind: 'party' as const,
    statement: id,
    details: {},
    evidence: [{ sourceId: 's', filename: 'f', quote: 'q' }],
  });
  const prev = [
    { ...sig('a'), status: 'accepted' as const, firstSeen: 't0', decidedBy: 'u', decidedAt: 't1' },
    { ...sig('b'), status: 'dismissed' as const, firstSeen: 't0', decidedBy: 'u', decidedAt: 't1' },
    { ...sig('c'), status: 'proposed' as const, firstSeen: 't0' },
  ];
  const merged = mergeScan(prev, [sig('b'), sig('d')], 't2');
  assert.deepEqual(
    merged.map((x) => [x.signalId, x.status, x.firstSeen]),
    [
      ['b', 'dismissed', 't0'],
      ['d', 'proposed', 't2'],
      ['a', 'accepted', 't0'],
    ],
  );
});

test('routes: mail and calendar files as sources, a scan that acts on nothing, decisions by a person, roles and audit', async () => {
  await withTempDir('xo-work-signals-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      for (const [k, raw] of MAIL.entries())
        assert.equal((await server.request('POST', `${base}/sources?filename=mail-${k}.eml`, Buffer.from(raw))).status, 201);
      let icsSource = '';
      for (const [k, raw] of EVENTS.entries()) {
        const up = await server.request('POST', `${base}/sources?filename=event-${k}.ics`, Buffer.from(raw));
        assert.equal(up.status, 201, up.bodyText);
        if (k === 1) icsSource = up.json<{ sourceId: string }>().sourceId;
      }
      // a calendar file is read like any document: the event in words
      const compiled = await server.request('POST', `${base}/sources/${icsSource}/compile`);
      assert.equal(compiled.status, 201, compiled.bodyText);

      const auditBefore = (await server.request('GET', `${base}/audit/events`)).bodyText;
      const scan = await server.request('POST', `${base}/work-signals/scan`, { from: '2026-12-01', to: '2026-12-31', ownAddresses: [US] });
      assert.equal(scan.status, 200, scan.bodyText);
      const r = scan.json<{
        read: { messages: number; events: number };
        signals: { signalId: string; kind: string; status: string; details: Record<string, unknown> }[];
      }>();
      assert.deepEqual([r.read.messages, r.read.events], [MAIL.length, 3]);
      assert.ok(
        r.signals.every((s) => s.status === 'proposed'),
        'a scan decides nothing',
      );
      assert.deepEqual(
        ['recurring', 'deadline', 'commitment', 'party'].map((k) => r.signals.filter((s) => s.kind === k).length),
        [3, 3, 1, 3],
      );
      // a scan acts on nothing: no workflow, no message sent, no knowledge changed
      assert.equal((await server.request('GET', `${base}/workflow-entities`)).json<{ workflows: unknown[] }>().workflows.length, 0);
      assert.equal((await server.request('GET', `${base}/knowledge/change-sets`)).json<{ changeSets: unknown[] }>().changeSets.length, 0);
      const auditAfter = (await server.request('GET', `${base}/audit/events`)).bodyText;
      assert.ok(auditAfter.includes('work_signals.scanned') && !auditBefore.includes('work_signals.scanned'));

      const commitment = r.signals.find((s) => s.kind === 'commitment')!;
      const party = r.signals.find((s) => s.kind === 'party')!;
      const ok = await server.request('POST', `${base}/work-signals/${commitment.signalId}/decision`, {
        decision: 'accept',
        note: 'yes, Priya is waiting',
      });
      assert.equal(ok.status, 200, ok.bodyText);
      assert.equal(ok.json<{ signal: { status: string; note: string } }>().signal.status, 'accepted');
      assert.equal((await server.request('POST', `${base}/work-signals/${party.signalId}/decision`, { decision: 'dismiss' })).status, 200);
      assert.equal((await server.request('POST', `${base}/work-signals/sig_nope/decision`, { decision: 'accept' })).status, 404);
      assert.equal((await server.request('POST', `${base}/work-signals/${party.signalId}/decision`, { decision: 'maybe' })).status, 400);

      const again = (
        await server.request('POST', `${base}/work-signals/scan`, { from: '2026-12-01', to: '2026-12-31', ownAddresses: [US] })
      ).json<{
        signals: { signalId: string; status: string }[];
      }>();
      assert.equal(again.signals.find((s) => s.signalId === commitment.signalId)!.status, 'accepted');
      assert.equal(again.signals.find((s) => s.signalId === party.signalId)!.status, 'dismissed');
      const accepted = (await server.request('GET', `${base}/work-signals?status=accepted`)).json<{ signals: unknown[] }>().signals;
      assert.equal(accepted.length, 1);

      assert.equal((await server.request('POST', `${base}/work-signals/scan`, { from: '2026-12-31', to: '2026-12-01' })).status, 400);
      assert.equal((await server.request('POST', `${base}/work-signals/scan`, { ownAddresses: ['not an address'] })).status, 400);

      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'viewer-1', role: 'viewer' })).status, 201);
      const viewer = TestServer.authHeader((await server.issueAdditionalIdentity('viewer-1')).apiKey);
      assert.equal((await server.request('GET', `${base}/work-signals`, undefined, viewer)).status, 200);
      assert.equal((await server.request('POST', `${base}/work-signals/scan`, {}, viewer)).status, 403);
      assert.equal(
        (await server.request('POST', `${base}/work-signals/${commitment.signalId}/decision`, { decision: 'dismiss' }, viewer)).status,
        403,
      );
    } finally {
      await server.stop();
    }
  });
});
