import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findSuggestions, remeasure, type ActivityFacts, type DocumentFact } from '../src/index.js';

const doc = (
  sourceId: string,
  party: string,
  channel: DocumentFact['channel'],
  arrivedAt: string,
  kind = 'statement',
  connectionId?: string,
): DocumentFact => ({
  sourceId,
  kind,
  party,
  channel,
  arrivedAt,
  ...(connectionId !== undefined ? { connectionId } : {}),
});
const base: ActivityFacts = {
  from: '2026-09-01',
  to: '2026-11-30',
  documents: [],
  exceptions: [],
  personMatches: [],
  cases: [],
  mailboxAddresses: ['accounts@broker.example'],
};

describe('improvement suggestions (Phase 2.3)', () => {
  it('finds, by itself, the documents fetched by hand that others already email, with evidence and a saving', () => {
    const f: ActivityFacts = {
      ...base,
      documents: [
        doc('m1', 'North', 'mailbox', '2026-09-04T10:00:00Z'),
        doc('m2', 'North', 'mailbox', '2026-10-04T10:00:00Z'),
        doc('m3', 'East', 'mailbox', '2026-10-06T10:00:00Z'),
        doc('f1', 'West', 'computer_folder', '2026-09-03T18:00:00Z', 'statement', 'c_pc'),
        doc('f2', 'West', 'computer_folder', '2026-10-05T18:00:00Z', 'statement', 'c_pc'),
        doc('f3', 'West', 'computer_folder', '2026-11-04T18:00:00Z', 'statement', 'c_pc'),
        doc('f4', 'South', 'computer_folder', '2026-11-04T18:00:00Z', 'statement', 'c_pc'),
        doc('x1', 'West', 'upload', '2026-10-10T18:00:00Z', 'invoice'),
      ],
    };
    const s = findSuggestions(f);
    const west = s.find((x) => x.kind === 'manual_intake_could_arrive_by_mail')!;
    assert.equal(west.subject, 'West');
    assert.match(west.action, /accounts@broker\.example/);
    assert.deepEqual(west.sourceIds, ['f1', 'f2', 'f3']);
    assert.match(west.evidence[0]!, /3 statement documents from West were saved by hand into a folder on a computer, in 3 months/);
    assert.match(west.evidence[1]!, /2 other parties \(North, East\)/);
    assert.equal(
      west.saving.minutesPerMonth,
      Math.round((3 / ((Date.parse('2026-11-30') - Date.parse('2026-09-01')) / (30.44 * 86_400_000))) * 6),
    );
    // One stray document (South), and a kind no one emails (invoice), are not a habit.
    assert.ok(!s.some((x) => x.subject === 'South' && x.kind === 'manual_intake_could_arrive_by_mail'));
    assert.ok(!s.some((x) => x.title.includes('invoice')));
    // It is stable: the same id each time, for a person's decision to stick.
    assert.equal(findSuggestions(f).find((x) => x.subject === 'West')?.id, west.id);
  });

  it('says nothing when there is no evidence', () => {
    assert.deepEqual(findSuggestions(base), []);
    assert.deepEqual(
      findSuggestions({
        ...base,
        documents: [doc('m1', 'North', 'mailbox', '2026-09-04T10:00:00Z'), doc('f1', 'West', 'computer_folder', '2026-09-03T18:00:00Z')],
      }),
      [],
    );
  });

  it('a cadence of manual intake, references never quoted, repeated hand matching and unanswered chasers', () => {
    const f: ActivityFacts = {
      ...base,
      documents: [
        doc('a', 'P', 'computer_folder', '2026-09-02T10:00:00Z', 'register', 'c1'),
        doc('b', 'Q', 'computer_folder', '2026-10-03T10:00:00Z', 'register', 'c1'),
        doc('c', 'R', 'computer_folder', '2026-11-04T10:00:00Z', 'register', 'c1'),
      ],
      exceptions: Array.from({ length: 4 }, () => ({ kind: 'no_reference', party: 'Gamma' })),
      personMatches: Array.from({ length: 6 }, (_, i) => ({ party: 'Gamma', at: `2026-10-0${i + 1}T00:00:00Z` })),
      cases: [{ party: 'Zeta', chasersSent: 3, replied: false, status: 'needs_person' }],
    };
    assert.deepEqual(
      findSuggestions(f)
        .map((x) => x.kind)
        .sort(),
      ['manual_intake_on_a_cadence', 'receipts_without_references', 'repeated_manual_matching', 'unanswered_chasers'],
    );
  });

  it('an adopted suggestion is measured again over a later period', () => {
    const before: ActivityFacts = {
      ...base,
      documents: [
        doc('m1', 'North', 'mailbox', '2026-09-04T10:00:00Z'),
        doc('f1', 'West', 'computer_folder', '2026-09-03T18:00:00Z'),
        doc('f2', 'West', 'computer_folder', '2026-10-05T18:00:00Z'),
      ],
    };
    const s = findSuggestions(before).find((x) => x.kind === 'manual_intake_could_arrive_by_mail')!;
    const after: ActivityFacts = {
      ...base,
      from: '2026-12-01',
      to: '2027-01-31',
      documents: [doc('m9', 'West', 'mailbox', '2026-12-04T10:00:00Z'), doc('m10', 'North', 'mailbox', '2026-12-05T10:00:00Z')],
    };
    assert.ok(s.measure.value > 0);
    assert.equal(remeasure(s, after), 0, 'West now emails: the pattern no longer fires');
  });

  it('finds payments held up by a document fetched by hand, measured from the receipts themselves', () => {
    const r = (id: string, mailDay: number, handDay: number, matchedDay?: number) => ({
      id,
      party: 'North',
      documents: [
        {
          sourceId: `${id}-mail`,
          kind: 'payment advice',
          channel: 'mailbox' as const,
          arrivedAt: `2026-10-${String(mailDay).padStart(2, '0')}T09:00:00Z`,
        },
        {
          sourceId: `${id}-hand`,
          kind: 'statement',
          channel: 'computer_folder' as const,
          arrivedAt: `2026-10-${String(handDay).padStart(2, '0')}T18:00:00Z`,
        },
      ],
      ...(matchedDay !== undefined ? { firstMatchedAt: `2026-10-${String(matchedDay).padStart(2, '0')}T19:00:00Z` } : {}),
    });
    const f: ActivityFacts = { ...base, receipts: [r('a', 2, 6, 6), r('b', 3, 6, 6), r('c', 4, 9, 9), r('d', 5, 6, 5)] };
    const s = findSuggestions(f).find((x) => x.kind === 'manual_documents_hold_up_matching')!;
    assert.equal(s.title, 'Fetch each statement when its payment arrives');
    assert.match(s.evidence[0]!, /3 payments could only be matched once a statement fetched by hand arrived, on average 4\.\d days after/);
    assert.deepEqual(s.sourceIds, ['a-hand', 'b-hand', 'c-hand'], 'd was matched before its statement came');
  });
});
