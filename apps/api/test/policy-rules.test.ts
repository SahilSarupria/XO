/** V10 — rules that forbid or ask for a person, applied in their order (a prohibition final), and where two of them overlap. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPolicy, policyStops, type Policy } from '../src/organisation/policies.js';
import { conditionsMeet, policyOverlaps } from '../src/organisation/policy-overlaps.js';

const rule = (p: Partial<Policy> & { name: string; when: string }): Policy => ({
  effect: 'prohibit',
  applies: { kind: 'any' },
  because: 'because',
  policyId: `pol_${p.name}`,
  statedAt: '2026-12-01T00:00:00.000Z',
  basis: 'stated',
  ...p,
});
const target = { capability: 'records.record.create', family: 'records' };

test('V10: the first prohibition in the order stops it; a review sends it to a person; forbidding outranks an earlier review', () => {
  const review = rule({ name: 'Check claims', effect: 'review', order: 1, when: 'claims > 0' });
  const forbid = rule({ name: 'Board', order: 3, when: 'claims > 5' });
  assert.equal(policyStops([review, forbid], target, { claims: 1 })?.outcome, 'review');
  assert.match(policyStops([review, forbid], target, { claims: 1 })!.why, /asks a person to check it first/);
  const both = policyStops([review, forbid], target, { claims: 9 });
  assert.equal(both?.outcome, 'prohibited', 'a prohibition is final, even later in the order');
  assert.equal(both?.policy.name, 'Board');
  assert.equal(policyStops([review, forbid], target, { claims: 0 }), undefined);
  // between two prohibitions the earlier gives the reason
  const early = rule({ name: 'Zeta first', order: 1, when: 'claims > 5' });
  assert.equal(policyStops([forbid, early], target, { claims: 9 })?.policy.name, 'Zeta first');
  // a review that cannot be checked asks a person; a prohibition that cannot be checked stops
  assert.equal(policyStops([review], target, {})?.outcome, 'review');
  assert.match(policyStops([review], target, {})!.why, /could not be checked/);
  assert.equal(policyStops([forbid], target, {})?.outcome, 'undetermined');
  // out of force, or about something else: nothing
  assert.equal(policyStops([rule({ name: 'Old', when: 'true', until: '2020-01-01' })], target, {}, '2026-12-19'), undefined);
  assert.equal(policyStops([rule({ name: 'Other', when: 'true', applies: { kind: 'family', id: 'mail' } })], target, {}), undefined);
});

test('V10: a rule is stated with an effect and an order, both checked', () => {
  assert.equal(checkPolicy({ name: 'A', when: 'true', because: 'b' }).effect, 'prohibit');
  assert.deepEqual(
    [checkPolicy({ name: 'A', effect: 'review', order: 4, when: 'x > 1', because: 'b' })].map((p) => [p.effect, p.order]),
    [['review', 4]],
  );
  for (const bad of [{ effect: 'allow' }, { order: 0 }, { order: 1000 }, { order: 1.5 }])
    assert.throws(() => checkPolicy({ name: 'A', when: 'true', because: 'b', ...bad }));
});

test('V10: conditions are compared exactly where they can be', () => {
  assert.equal(conditionsMeet('claims > 3', 'claims  >  3'), 'same');
  assert.equal(conditionsMeet('claims > 20', 'claims >= 1 && claims < 10'), 'apart');
  assert.equal(conditionsMeet('claims >= 10', 'claims < 10'), 'apart');
  assert.equal(conditionsMeet('claims >= 10', 'claims <= 10'), 'may', 'they meet at 10');
  assert.equal(conditionsMeet('10 < claims', 'claims < 5'), 'apart', 'a number first reads the same');
  assert.equal(conditionsMeet("state == 'MH'", "state == 'KA'"), 'apart');
  assert.equal(conditionsMeet("state == 'MH'", "state != 'MH'"), 'apart');
  assert.equal(conditionsMeet('renewed', '!renewed'), 'apart');
  assert.equal(conditionsMeet('renewed && claims > 2', 'claims > 5'), 'may');
  assert.equal(conditionsMeet('claims > 2 || late', 'claims < 1'), 'may', 'an or is not compared');
  assert.equal(conditionsMeet('abs(claims) > 2', 'claims < 1'), 'may');
});

test('V10: overlaps need shared days, shared work and conditions one row can meet; each says which rule decides', () => {
  const familyOf = (c: string) => (c.startsWith('records.') ? 'records' : undefined);
  const a = rule({
    name: 'Review claims',
    effect: 'review',
    order: 1,
    when: 'claims > 0',
    applies: { kind: 'capability', id: 'records.record.create' },
  });
  const b = rule({ name: 'Board', order: 2, when: 'claims > 5', applies: { kind: 'family', id: 'records' }, from: '2027-01-01' });
  const c = rule({ name: 'Mail only', when: 'claims > 0', applies: { kind: 'family', id: 'mail' } });
  const d = rule({ name: 'Past', when: 'claims > 0', until: '2026-06-30' });
  const e = rule({ name: 'Later', when: 'claims > 0', from: '2026-07-01' });
  const o = policyOverlaps([b, a, c, d, e], familyOf);
  const pairs = o.map((x) => x.names.join(' + '));
  assert.ok(pairs.includes('Review claims + Board'), pairs.join('; '));
  assert.ok(!pairs.some((p) => p.includes('Mail only') && p.includes('Review claims')), 'mail is not records');
  assert.ok(!pairs.includes('Past + Later') && !pairs.includes('Later + Past'), 'never in force on the same day');
  const ab = o.find((x) => x.names.join(' + ') === 'Review claims + Board')!;
  assert.equal(ab.decidedBy, b.policyId, 'the prohibition decides');
  assert.equal(ab.from, '2027-01-01');
  assert.match(
    ab.inWords,
    /both apply when XO would use “records\.record\.create”, from 2027-01-01, and one row can meet both conditions\. Where both hold, “Board” forbids it/,
  );
});
