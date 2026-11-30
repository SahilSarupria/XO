import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  caseForReply,
  caseViews,
  classifyReply,
  draftChaser,
  ledgerState,
  openCases,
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
});
