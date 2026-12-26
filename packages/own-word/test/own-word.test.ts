import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordOf, stateOf, type OwnWord } from '../src/index.js';

const w = (o: Partial<OwnWord>): OwnWord => ({ what: 'Send the corrected note', by: '2026-12-20', ...o });

test('a word is ahead, soon, late, kept, or kept late', () => {
  const on = (o: Partial<OwnWord>, today: string) => stateOf(w(o), today);
  assert.deepEqual(on({}, '2026-12-10'), { state: 'ahead', days: 10 });
  assert.deepEqual(on({}, '2026-12-17'), { state: 'soon', days: 3 });
  assert.deepEqual(on({}, '2026-12-20'), { state: 'soon', days: 0 });
  assert.deepEqual(on({}, '2026-12-22'), { state: 'late', days: -2 });
  assert.equal(on({ doneAt: '2026-12-20T18:00:00.000Z' }, '2026-12-22').state, 'kept');
  assert.equal(on({ doneAt: '2026-12-21T08:00:00.000Z' }, '2026-12-22').state, 'kept_late');
  assert.equal(on({ dropped: { at: '2026-12-11', why: 'They found it.' } }, '2026-12-30').state, 'dropped');
});

test('moving the day does not make a late thing kept, and what nobody needs is not counted', () => {
  const moved = w({ by: '2026-12-28', first: '2026-12-20', doneAt: '2026-12-27T10:00:00.000Z' });
  assert.equal(stateOf(moved, '2026-12-30').state, 'kept_late');
  assert.deepEqual(
    recordOf(
      [
        moved,
        w({ doneAt: '2026-12-19T10:00:00.000Z' }),
        w({ by: '2027-01-05' }),
        w({ by: '2027-01-09', first: '2026-12-29' }),
        w({ dropped: { at: '2026-12-01', why: 'x' } }),
      ],
      '2026-12-30',
    ),
    { times: 3, kept: 1 },
  );
});
