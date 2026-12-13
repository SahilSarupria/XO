import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  caseForReply,
  caseViews,
  classifyReply,
  draftChaser,
  draftStillTrue,
  ledgerState,
  letterStillTrue,
  openCases,
  openQueryCases,
  type CaseEvent,
  type FollowUpPolicy,
  type LedgerEvent,
  type LedgerPolicy,
} from '../src/index.js';

const policy: LedgerPolicy = { currency: 'INR' };
const follow: FollowUpPolicy = {
  contacts: { 'Alpha Assurance': ['accounts@alpha.example'] },
  subject: '{party}: {count} amounts outstanding',
  body: 'Dear {party},\n\nThese are outstanding:\n{items}\nTotal {currency} {total}.\n\nPlease quote {case}.',
  rechaseAfterDays: 7,
  escalateAfterChasers: 2,
  escalateTo: 'the accounts manager',
};
const exp = (reference: string, party: string, amount: number, dueDate: string): LedgerEvent => ({
  type: 'expected.recorded',
  at: '2026-10-01T00:00:00Z',
  item: { id: `exp:${reference}`, reference, party, amount, dueDate, evidence: [{ sourceId: 's' }] },
});
const ledger = [
  exp('P-1', 'Alpha Assurance', 750, '2026-11-01'),
  exp('P-2', 'Alpha Assurance', 600, '2026-11-10'),
  exp('Q-1', 'Beta', 90, '2026-11-01'),
];
const dateOf = (s: string) =>
  /(\d{4}-\d{2}-\d{2})/.exec(s)?.[1] ??
  (/(\d{1,2}) December/.exec(s) ? `2026-12-${/(\d{1,2}) December/.exec(s)![1]!.padStart(2, '0')}` : undefined);

describe('cases (Phase 1.4)', () => {
  it('opens one case per party with overdue items; a party with no address needs a person', () => {
    const st = ledgerState(ledger, policy, '2026-11-20');
    const opened = openCases(st, [], follow, '2026-11-20T09:00:00Z');
    assert.equal(opened.length, 2);
    const views = caseViews(opened, st, follow, '2026-11-20');
    const alpha = views.find((v) => v.party === 'Alpha Assurance')!;
    assert.equal(alpha.status, 'needs_chaser');
    assert.equal(alpha.outstanding, 1350);
    assert.equal(views.find((v) => v.party === 'Beta')?.status, 'needs_person');
    assert.deepEqual(openCases(st, opened, follow, '2026-11-20T10:00:00Z'), [], 'nothing opened twice');
  });

  it('drafts a chaser from the templates, sends, links the reply by thread, and reads what it says', () => {
    const st = ledgerState(ledger, policy, '2026-11-20');
    const events: CaseEvent[] = openCases(st, [], follow, '2026-11-20T09:00:00Z');
    const alpha = caseViews(events, st, follow, '2026-11-20').find((v) => v.party === 'Alpha Assurance')!;
    const draft = draftChaser(alpha, st, follow, 'INR', '2026-11-20T09:05:00Z');
    assert.ok('draftId' in draft);
    assert.deepEqual(draft.to, ['accounts@alpha.example']);
    assert.match(draft.subject, new RegExp(`Alpha Assurance: 2 amounts outstanding \\[${alpha.token}\\]`));
    assert.match(draft.body, /- P-1: 750\.00 \(due 2026-11-01\)\n- P-2: 600\.00/);
    events.push(draft);
    assert.equal(caseViews(events, st, follow, '2026-11-20').find((v) => v.caseId === alpha.caseId)?.status, 'awaiting_approval');
    events.push({
      type: 'chaser.sent',
      at: '2026-11-20T10:00:00Z',
      caseId: alpha.caseId,
      draftId: draft.draftId,
      messageId: '<xo.abc@broker.example>',
      by: 'p1',
    });
    assert.equal(caseViews(events, st, follow, '2026-11-25').find((v) => v.caseId === alpha.caseId)?.status, 'awaiting_reply');
    // C6: a bounce of that chaser turns the case to a person; chasing again would not reach them
    const bounced: CaseEvent[] = [
      ...events,
      {
        type: 'chaser.bounced',
        at: '2026-11-20T10:05:00Z',
        caseId: alpha.caseId,
        draftId: draft.draftId,
        messageId: '<xo.abc@broker.example>',
        status: '5.1.1',
        sourceId: 'src_dsn',
      },
    ];
    const b = caseViews(bounced, st, follow, '2026-11-28').find((v) => v.caseId === alpha.caseId)!;
    assert.equal(b.status, 'needs_person');
    assert.match(b.next, /bounced: check the address on record/);
    assert.deepEqual(b.bounced, [draft.draftId]);
    assert.equal(caseViews(events, st, follow, '2026-11-28').find((v) => v.caseId === alpha.caseId)?.status, 'chase_again');

    const views = caseViews(events, st, follow, '2026-11-21');
    assert.deepEqual(caseForReply({ inReplyTo: '<xo.abc@broker.example>', subject: 'Re: hello' }, views), {
      caseId: alpha.caseId,
      linkedBy: 'thread',
    });
    assert.deepEqual(caseForReply({ subject: `RE: outstanding [${alpha.token.toLowerCase()}]` }, views), {
      caseId: alpha.caseId,
      linkedBy: 'case_token',
    });
    assert.equal(caseForReply({ subject: 'Re: something else' }, views), undefined, 'never by the sender alone');

    const reply = classifyReply(
      'Dear Sir,\nWe will release the payment by 5 December.\nRegards\n\nOn Fri, 20 Nov 2026 Aastha wrote:\n> already paid',
      follow,
      dateOf,
    );
    assert.deepEqual(reply, { intent: 'will_pay', quote: 'We will release the payment by 5 December.', promisedDate: '2026-12-05' });
    events.push({
      type: 'reply.linked',
      at: '2026-11-22T08:00:00Z',
      caseId: alpha.caseId,
      sourceId: 'src_r',
      receivedAt: '2026-11-22T08:00:00Z',
      linkedBy: 'thread',
      ...reply,
    });
    assert.equal(caseViews(events, st, follow, '2026-11-30').find((v) => v.caseId === alpha.caseId)?.status, 'promised');
    assert.equal(caseViews(events, st, follow, '2026-12-06').find((v) => v.caseId === alpha.caseId)?.status, 'promise_broken');
  });

  it('a reply that says two things, or nothing known, is unclear; acknowledgement never outweighs a statement', () => {
    assert.equal(classifyReply('We have paid part, and we dispute the rest.', follow).intent, 'unclear');
    assert.equal(classifyReply('Hello, thanks.', follow).intent, 'unclear');
    assert.equal(classifyReply('Noted. Payment has been made today, UTR 1234.', follow).intent, 'paid');
    assert.equal(classifyReply('Kindly share the statement for October.', follow).intent, 'needs_document');
    assert.equal(classifyReply('Saadar, bhugtan kar diya hai.', { phrases: { paid: ['bhugtan kar diya'] } }).intent, 'paid');
  });

  it('a case resolves itself when everything in it is paid', () => {
    const st0 = ledgerState(ledger, policy, '2026-11-20');
    const events = openCases(st0, [], follow, '2026-11-20T09:00:00Z');
    const paid: LedgerEvent[] = [
      ...ledger,
      {
        type: 'received.recorded',
        at: '2026-11-25T00:00:00Z',
        item: { id: 'r', date: '2026-11-25', amount: 90, references: ['Q-1'], evidence: [] },
      },
      {
        type: 'match.made',
        at: '2026-11-25T00:00:00Z',
        matchId: 'm1',
        receivedId: 'r',
        allocations: [{ expectedId: 'exp:Q-1', amount: 90 }],
        by: { kind: 'rule', rule: 'single_reference' },
        explanation: '',
      },
    ];
    const st = ledgerState(paid, policy, '2026-11-26');
    assert.equal(caseViews(events, st, follow, '2026-11-26').find((v) => v.party === 'Beta')?.status, 'resolved');
  });

  it('a chaser never asks for tax the payer was entitled to deduct, and a draft overtaken by a payment is not sent', () => {
    const tds: LedgerPolicy = { currency: 'INR', deductions: [{ id: 'tds', label: 'TDS', rate: 0.1 }] };
    const st0 = ledgerState(ledger, tds, '2026-11-20');
    const events = openCases(st0, [], follow, '2026-11-20T09:00:00Z');
    const alpha = caseViews(events, st0, follow, '2026-11-20').find((v) => v.party === 'Alpha Assurance')!;
    const draft = draftChaser(alpha, st0, follow, 'INR', '2026-11-20T09:05:00Z');
    assert.ok('draftId' in draft);
    assert.deepEqual(draftStillTrue(draft, st0), { ok: true });
    // P-1 is paid less 10% TDS after the draft was written
    const paidNet: LedgerEvent[] = [
      ...ledger,
      {
        type: 'received.recorded',
        at: '2026-11-21T00:00:00Z',
        item: { id: 'r1', date: '2026-11-21', amount: 675, references: ['P-1'], evidence: [] },
      },
      {
        type: 'match.made',
        at: '2026-11-21T00:00:00Z',
        matchId: 'm1',
        receivedId: 'r1',
        allocations: [{ expectedId: 'exp:P-1', amount: 675 }],
        by: { kind: 'rule', rule: 'single_reference' },
        explanation: '',
      },
    ];
    const st = ledgerState(paidNet, tds, '2026-11-22');
    const p1 = st.expected.find((x) => x.reference === 'P-1')!;
    assert.equal(p1.status, 'short_by_deduction');
    assert.equal(p1.outstanding, 0, 'the TDS is credited as tax, not owed');
    assert.equal(p1.deducted, 75);
    const stale = draftStillTrue(draft, st);
    assert.equal(stale.ok, false);
    const again = draftChaser(
      caseViews(events, st, follow, '2026-11-22').find((v) => v.party === 'Alpha Assurance')!,
      st,
      follow,
      'INR',
      '2026-11-22T09:00:00Z',
    );
    assert.ok('draftId' in again);
    assert.doesNotMatch(again.body, /P-1/, 'the redrafted chaser asks only for P-2');
    assert.match(again.body, /- P-2: 600\.00/);
  });

  it('an item paid at a different rate is a query for a person, never chased', () => {
    const rated: LedgerEvent[] = [
      {
        type: 'expected.recorded',
        at: '2026-10-01T00:00:00Z',
        item: {
          id: 'exp:R-1',
          reference: 'R-1',
          party: 'Alpha Assurance',
          amount: 1000,
          base: 10000,
          rate: 10,
          dueDate: '2026-11-01',
          evidence: [],
        },
      },
      {
        type: 'received.recorded',
        at: '2026-11-05T00:00:00Z',
        item: {
          id: 'rr',
          date: '2026-11-05',
          amount: 800,
          references: [],
          lines: [{ reference: 'R-1', amount: 800, rate: 8 }],
          evidence: [],
        },
      },
    ];
    const st0 = ledgerState(rated.slice(0, 1), policy, '2026-11-04');
    const events = openCases(st0, [], follow, '2026-11-04T09:00:00Z');
    const withMatch: LedgerEvent[] = [
      ...rated,
      {
        type: 'match.made',
        at: '2026-11-05T00:00:00Z',
        matchId: 'm',
        receivedId: 'rr',
        allocations: [{ expectedId: 'exp:R-1', amount: 800 }],
        by: { kind: 'rule', rule: 'line_reference' },
        explanation: '',
      },
    ];
    const st = ledgerState(withMatch, policy, '2026-11-06');
    assert.equal(st.expected[0]!.status, 'rate_difference');
    const c = caseViews(events, st, follow, '2026-11-06')[0]!;
    assert.equal(c.status, 'needs_person');
    assert.match(c.next, /query the rate/);
    assert.ok('problem' in draftChaser(c, st, follow, 'INR', '2026-11-06T09:00:00Z'));
  });

  it('a promise to transfer is a promise, not a payment', () => {
    assert.equal(classifyReply('The amount will be transferred by 5 December.', follow, dateOf).intent, 'will_pay');
    assert.equal(classifyReply('Amount transferred today, UTR 9981.', follow).intent, 'paid');
  });

  it('money from the party that is not explained yet holds the chaser (found by the dummy shadow run)', () => {
    const st0 = ledgerState(ledger, policy, '2026-11-20');
    const events = openCases(st0, [], follow, '2026-11-20T09:00:00Z');
    const alpha0 = caseViews(events, st0, follow, '2026-11-20').find((v) => v.party === 'Alpha Assurance')!;
    const draft = draftChaser(alpha0, st0, follow, 'INR', '2026-11-20T09:05:00Z');
    assert.ok('draftId' in draft);
    // an advice arrives: Alpha paid 1350, saying only the bank reference
    const paid: LedgerEvent[] = [
      ...ledger,
      {
        type: 'received.recorded',
        at: '2026-11-21T00:00:00Z',
        item: {
          id: 'rcv:ref:UTR1',
          date: '2026-11-21',
          amount: 1350,
          paymentReference: 'UTR1',
          party: 'Alpha Assurance',
          references: [],
          evidence: [],
        },
      },
    ];
    const st = ledgerState(paid, policy, '2026-11-22');
    const alpha = caseViews(events, st, follow, '2026-11-22').find((v) => v.party === 'Alpha Assurance')!;
    assert.equal(alpha.status, 'needs_person');
    assert.match(alpha.next, /without saying what for/);
    assert.ok('problem' in draftChaser(alpha, st, follow, 'INR', '2026-11-22T09:00:00Z'));
    assert.equal(draftStillTrue(draft, st).ok, false, 'a draft written before the payment is not sent');
  });

  it('a reconciliation opens a query case per party; its letter explains each record; changed lines stop an old letter; no lines resolve it', () => {
    const st = ledgerState([], policy, '2026-11-20');
    const lines = [
      { reference: 'P-9', kind: 'short' as const, expected: 400, stated: 300, short: 100, why: 'Exactly three quarters of the reference.' },
      { reference: 'P-10', kind: 'not_reported' as const, expected: 50, short: 50 },
    ];
    const opened = openQueryCases(
      [],
      st,
      follow,
      [{ party: 'Alpha Assurance', lines, pattern: 'Most are three quarters.' }],
      '2026-11-20T08:00:00Z',
      '2026-11-20T09:00:00Z',
    );
    assert.deepEqual(
      opened.map((e) => e.type),
      ['case.opened', 'case.query_lines'],
    );
    assert.deepEqual(
      openCases(ledgerState(ledger, policy, '2026-11-20'), opened, follow, '2026-11-20T09:00:00Z').filter(
        (e) => e.type === 'case.items_added',
      ),
      [],
      'overdue items never join a query case',
    );
    const c = caseViews(opened, st, follow, '2026-11-20')[0]!;
    assert.equal(c.kind, 'query');
    assert.equal(c.status, 'needs_chaser');
    assert.equal(c.outstanding, 150);
    const letter = draftChaser(c, st, follow, 'INR', '2026-11-20T09:05:00Z');
    assert.ok('draftId' in letter);
    assert.match(
      letter.body,
      /1\. P-9: INR 400\.00 as per our records, INR 300\.00 on your statement \(less by INR 100\.00\)\.\n {3}Exactly three quarters/,
    );
    assert.match(letter.body, /2\. P-10: INR 50\.00 due as per our records; not on your statement\./);
    assert.match(letter.body, /Most are three quarters\./);
    assert.match(letter.body, /INR 150\.00/);
    assert.deepEqual(letterStillTrue(letter, c), { ok: true });
    const events = [...opened, letter];
    const changed = openQueryCases(events, st, follow, [{ party: 'Alpha Assurance', lines: lines.slice(1) }], 'b2', '2026-11-21T09:00:00Z');
    assert.equal(changed.length, 1);
    const after = caseViews([...events, ...changed], st, follow, '2026-11-21')[0]!;
    assert.equal(letterStillTrue(letter, after).ok, false, 'a letter about records that changed is not sent');
    const gone = openQueryCases([...events, ...changed], st, follow, [], 'b3', '2026-11-22T09:00:00Z');
    assert.equal(caseViews([...events, ...changed, ...gone], st, follow, '2026-11-22')[0]!.status, 'resolved');
  });
});
