/**
 * The approval of changes in other systems is set out as lists a person can read: what will be done, to which rows; what an XO
 * said needs a person; what was left out and why (the demo's own approval, ADR 0095 §WS1 defect D7).
 */
import { describe, expect, it } from 'vitest';
import { splitApprovalSummary } from '../../src/ui/PlanDesigns';

const SUMMARY =
  'Do these? Create a record in another system through PolicyDesk, where “Eligible” is yes: 2 rows: Anika Rao (reference: HB-1001, name: Anika Rao, email: anika.rao@example.test); Ben Okafor (reference: HB-1002, name: Ben Okafor, email: ben.okafor@example.test). Left out: Elena Petrova (not decided: claims last year missing); Isha Kapoor (the organisation’s rule “Landlord renewals go to a person” does not allow it: landlord cover is renewed by the commercial team, never automatically). For a person: Hugo Weber (needs a person, says renewal_specialist 1.0.0: the policy has lapsed).';

describe('the approval summary, as lists', () => {
  it('splits the change, its rows, what was left out and what is for a person', () => {
    const s = splitApprovalSummary(SUMMARY);
    expect(s.changes).toHaveLength(1);
    expect(s.changes[0]!.head).toBe('Create a record in another system through PolicyDesk, where “Eligible” is yes: 2 rows');
    expect(s.changes[0]!.rows).toEqual([
      'Anika Rao (reference: HB-1001, name: Anika Rao, email: anika.rao@example.test)',
      'Ben Okafor (reference: HB-1002, name: Ben Okafor, email: ben.okafor@example.test)',
    ]);
    expect(s.leftOut).toHaveLength(2);
    expect(s.leftOut[1]).toMatch(/^Isha Kapoor \(the organisation’s rule/);
    expect(s.forPerson).toEqual(['Hugo Weber (needs a person, says renewal_specialist 1.0.0: the policy has lapsed)']);
  });
  it('a change with no rows says nothing will be done', () => {
    const s = splitApprovalSummary(
      'Do these? Create a record in another system through PolicyDesk: nothing. Left out: A (done before (or in doubt), so not done again).',
    );
    expect(s.changes[0]).toEqual({ head: 'Create a record in another system through PolicyDesk: nothing', rows: [] });
    expect(s.leftOut).toEqual(['A (done before (or in doubt), so not done again)']);
  });
});
