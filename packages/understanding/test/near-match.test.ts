/** G16 — keys that nearly agree are offered for review as likely the same record, never matched by themselves. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearKey, reconcile, type CompareRow } from '../src/reconcile.js';

const row = (key: string, amount: number, sourceId: string, n: number): CompareRow => ({ key, amount, ref: { sourceId, row: n } });

test('G16: typos, look-alike characters, swaps and prefixes are near; short or distant keys are not', () => {
  assert.equal(nearKey('POL-10234', 'POL-1O234'), 'look-alike characters');
  assert.equal(nearKey('POL-10234', 'POL-10284'), 'one character differs');
  assert.equal(nearKey('POL-10234', 'POL-1234'), 'one character differs');
  assert.equal(nearKey('POL-10234', 'POL-01234'), 'two characters swapped');
  assert.equal(nearKey('INV-55120', '55120'), 'same number, another prefix');
  assert.equal(nearKey('A12', 'A13'), undefined, 'too short to say');
  assert.equal(nearKey('POL-10234', 'POL-99999'), undefined);
});

test('G16: near pairs go to review with their reason and amounts; nothing is accepted; an unclear pair is not offered', () => {
  const reference = [
    row('POL-10234', 120000, 'reg', 1),
    row('POL-20001', 50000, 'reg', 2),
    row('POL-30001', 7000, 'reg', 3),
    row('POL-40000', 9000, 'reg', 4),
    row('POL-50001', 1000, 'reg', 5),
    row('POL-50003', 1000, 'reg', 6),
  ];
  const reported = [
    row('POL-1O234', 120000, 'stmt', 1), // look-alike O for 0, same amount
    row('POL-20001', 50000, 'stmt', 2), // exact
    row('POL-30011', 6500, 'stmt', 3), // one character, different amount
    row('POL-50002', 1000, 'stmt', 4), // near both POL-50001 and POL-50003: not offered
  ];
  const r = reconcile(reference, reported, { scopeAllReference: true });
  assert.equal(r.counts.matched, 1, 'only the exact key matches');
  assert.equal(r.counts.missing_from_reported, 5);
  assert.equal(r.counts.unexpected_in_reported, 3);
  assert.deepEqual(
    (r.nearMatches ?? []).map((n) => [n.referenceKey, n.reportedKey, n.why, n.sameAmount]),
    [
      ['POL-10234', 'POL-1O234', 'look-alike characters', true],
      ['POL-30001', 'POL-30011', 'one character differs', false],
    ],
  );
  const first = r.nearMatches![0]!;
  assert.deepEqual([first.reference[0]!.sourceId, first.reportedRows[0]!.sourceId], ['reg', 'stmt']);
});
