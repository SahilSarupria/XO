import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftToDo, merge, restingOn, standings, type HandoverItem, type Settled } from '../src/index.js';

const today = '2026-12-26';
const did = (id: string, by: string, n: number, month = '2026-11'): Settled[] =>
  Array.from({ length: n }, (_, i) => ({
    subject: { kind: 'company', id, label: id },
    by,
    at: `${month}-${String(i + 1).padStart(2, '0')}T10:00:00.000Z`,
  }));

test('it says what rests on one person, what rests on nobody still here, and what is shared', () => {
  const s = standings(
    [
      ...did('alone', 'asha', 4),
      ...did('shared', 'asha', 3),
      ...did('shared', 'ravi', 1),
      ...did('left', 'meera', 5),
      ...did('rare', 'asha', 2),
    ],
    new Set(['asha', 'ravi']),
    [],
    today,
  );
  assert.deepEqual(
    s.map((x) => [x.subject.id, x.restsOn, x.atRisk]),
    [
      ['left', 'nobody_here', true],
      ['alone', 'one_person', true],
      ['shared', 'shared', false],
    ],
    'the worst first; something settled twice in a year says nothing',
  );
  assert.deepEqual(
    restingOn(s, 'asha').map((x) => x.subject.id),
    ['alone'],
  );
  assert.deepEqual(restingOn(s, 'ravi'), []);
});

test('a note takes a subject off the list; one older than a year is asked about again; old work does not count', () => {
  const note = (at: string) => [{ subjectId: 'alone', text: 'Ring Priya, never the front desk.', by: 'asha', at }];
  const once = standings(did('alone', 'asha', 4), new Set(['asha']), note('2026-12-01T00:00:00.000Z'), today)[0]!;
  assert.deepEqual([once.atRisk, once.noteIsOld, once.restsOn], [false, false, 'one_person']);
  assert.equal(standings(did('alone', 'asha', 4), new Set(['asha']), note('2025-06-01T00:00:00.000Z'), today)[0]!.noteIsOld, true);
  assert.deepEqual(standings(did('alone', 'asha', 9, '2025-06'), new Set(['asha']), [], today), []);
});

test('a handover list written again keeps what was done and taken, and drops what no longer applies', () => {
  const item = (id: string, o: Partial<HandoverItem> = {}): HandoverItem => ({ id, kind: 'know_how', label: id, why: 'w', ...o });
  const done = { at: 'x', by: 'ravi', how: 'note' } as const;
  const next = merge(
    [item('a', { done }), item('b', { takenBy: 'ravi' }), item('c'), item('d', { done })],
    [item('a'), item('b'), item('e')],
  );
  assert.deepEqual(
    next.map((x) => [x.id, x.done !== undefined, x.takenBy]),
    [
      ['a', true, undefined],
      ['b', false, 'ravi'],
      ['e', false, undefined],
      ['d', true, undefined],
    ],
  );
  assert.equal(leftToDo(next), 2);
});
