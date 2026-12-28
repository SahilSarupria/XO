/** ADR 0165 — meetings that follow each other, and what is said of one later. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agendaOf,
  apartAgain,
  asksAgreed,
  asText,
  carried,
  countWords,
  follows,
  join,
  readAgreed,
  readMeetingChange,
  settled,
  sinceWords,
  standOf,
  whenIn,
  type Item,
  type Session,
} from '../src/index.js';

const FIRST = `Team meeting 5 January
Attendees: Anna, Ben, Carla
Decisions
- Open on Sundays from 1 February
- No price change on filter coffee
Action items
- Ben: order the grinder by Friday
- Carla: ask the landlord about the sign
- Anna: draft the Sunday rota by 12 January
Open questions
- Do we need a permit for the sign?
- Who covers the first two Sundays?`;
const SECOND = `Team meeting 12 January
Done
- Grinder ordered
Decisions
- Open on Saturdays instead of Sundays from 1 February
Action items
- Anna: draft the Sunday rota by 19 January
- Carla: ask the landlord about the sign
- Dev: print new opening hours`;
const [d1, d2] = ['2027-01-05', '2027-01-12'];
const one = readAgreed(FIRST, { today: d1 });
const two = readAgreed(SECOND, { today: d2 });
const start = join([], one, 1, d1).items;
const both = join(start, two, 2, d2);
const session = (no: number, day: string, people: readonly string[]): Session => ({ no, day, people, left: [] });
const sessions = [session(1, d1, one.people), session(2, d2, two.people)];
const of = (l: readonly Item[], w: string): Item => l.find((x) => x.text.toLowerCase().includes(w))!;

test('the next notes are laid against what was open: done, moved, decided differently, still open', () => {
  assert.ok(follows({ name: one.name!, people: one.people, items: start }, two) >= 1.6);
  const other = readAgreed('Book club\nDecisions\n- We read Middlemarch\nActions\n- Ivo: buy the books', { today: d2 });
  assert.ok(follows({ name: one.name!, people: one.people, items: start }, other) < 1);
  assert.equal(of(both.items, 'grinder').done, d2);
  assert.deepEqual([of(both.items, 'rota').by, of(both.items, 'rota').was], ['2027-01-19', ['2027-01-12']]);
  assert.equal(of(both.items, 'open on sundays').now, of(both.items, 'saturdays').id);
  assert.equal(of(both.items, 'price change').now, undefined);
  assert.equal(of(both.items, 'opening hours').who[0], 'Dev');
  assert.deepEqual(both.matches.map((m) => m.what).sort(), ['again', 'done', 'instead', 'moved']);
  assert.equal(
    sinceWords(both.matches, both.items, sessions),
    'Since last time: 1 thing done, 1 moved to another day, 1 thing decided differently and 2 still open.',
  );
  assert.equal(carried(of(both.items, 'landlord'), sessions), 2);
});
test('a match that was none is taken apart again', () => {
  const m = both.matches.find((x) => x.what === 'moved')!;
  const back = apartAgain(
    both.items,
    m,
    two.items.find((x) => /rota/.test(x.text)),
    2,
  );
  const rota = back.filter((x) => /rota/.test(x.text));
  assert.deepEqual(
    rota.map((x) => [x.by, x.was]),
    [
      ['2027-01-12', undefined],
      ['2027-01-19', undefined],
    ],
  );
  const inst = both.matches.find((x) => x.what === 'instead')!;
  assert.equal(of(apartAgain(both.items, inst, undefined, 2), 'open on sundays').now, undefined);
});
test('a line that counts after a yes answers a question or takes the place of what was decided', () => {
  const x: Item = {
    id: 'i90',
    kind: 'decision',
    text: 'The sign needs a permit',
    who: [],
    line: 'the sign needs a permit',
    from: 2,
  };
  assert.deepEqual(settled([...start, x], 'i90'), { what: 'answer', item: of(start, 'permit').id, by: 'i90' });
});
test('the next meeting begins with what is open, what was carried along and what is due by then', () => {
  const a = agendaOf(both.items, sessions, '2027-01-18', '2027-01-26');
  assert.deepEqual(a.questions, [of(both.items, 'permit').id, of(both.items, 'covers').id]);
  assert.deepEqual([...a.waiting].sort(), ['rota', 'landlord', 'opening hours'].map((w) => of(both.items, w).id).sort());
  assert.deepEqual([a.due, a.later], [[], []]);
  // what has a day only after the next meeting is counted, not hidden
  const b = agendaOf(start, [sessions[0]!], d1, '2027-01-09');
  assert.deepEqual(b.later, [of(start, 'rota').id]);
  assert.deepEqual(b.due, [of(start, 'grinder').id]);
  assert.deepEqual(b.waiting, [of(start, 'landlord').id], 'somebody has it, and no day was said');
  assert.equal(countWords(both.items), '2 decided, 3 to do, 1 done and 2 open');
  const t = asText('Team meeting', d2, both.items, '2027-01-26');
  assert.match(t, /- Order the grinder: Ben, by Fri 8 Jan \(done\)/);
  assert.equal(t.includes('Open on Sundays from'), false);
  assert.match(t, /Next meeting: Tue 26 Jan/);
});
test('how something stands', () => {
  const x = (o: Partial<Item>): Item => ({ id: 'i1', kind: 'task', text: 't', who: [], line: 't', from: 1, ...o });
  assert.deepEqual(
    [{ by: '2027-01-11' }, { by: d2 }, { by: '2027-01-14' }, { by: '2027-02-14' }, {}, { by: '2027-01-11', done: d2 }, { stuck: 'x' }].map(
      (o) => standOf(x(o), d2),
    ),
    ['late', 'today', 'soon', 'ahead', 'none', 'done', 'stuck'],
  );
});
test('days in the words people use', () => {
  const o = { today: d1 };
  for (const [t, by] of [
    ['by Friday', '2027-01-08'],
    ['until the 14th', '2027-01-14'],
    ['tomorrow', '2027-01-06'],
    ['end of the month', '2027-01-31'],
    ['before March 1', '2027-02-28'],
    ['by next Monday', '2027-01-11'],
    ['12.02.', '2027-02-12'],
  ] as const)
    assert.equal(whenIn(t, o)?.by, by, t);
  assert.equal(whenIn('11 Feb', { today: d1 })?.by, '2027-02-11');
});
test('what is said of a meeting later', () => {
  const o = { today: '2027-01-13', people: ['Anna', 'Ben', 'Carla', 'Dev'] };
  const id = (w: string): string => of(both.items, w).id;
  const cases: [string, unknown][] = [
    ['Carla asked the landlord', { kind: 'done', items: [id('landlord')] }],
    ['the rota is done', { kind: 'done', items: [id('rota')] }],
    ['Anna needs another week for the rota', { kind: 'by', item: id('rota'), by: '2027-01-26' }],
    ['move the rota to 25 January', { kind: 'by', item: id('rota'), by: '2027-01-25' }],
    ['Ben does the opening hours', { kind: 'who', items: [id('opening hours')], who: ['Ben'] }],
    ['drop the opening hours', { kind: 'drop', items: [id('opening hours')] }],
    ['Do we need a permit for the sign: yes, 80 euros', { kind: 'answer', item: id('permit'), text: 'yes, 80 euros' }],
    ['the next meeting is on 26 January', { kind: 'meet', day: '2027-01-26' }],
    ['send everyone their tasks', { kind: 'tell' }],
    ['prepare the agenda for the next meeting', { kind: 'agenda' }],
    ['undo', { kind: 'undo' }],
  ];
  for (const [t, want] of cases) assert.deepEqual(readMeetingChange(t, both.items, o).changes, [want], t);
  const added = readMeetingChange('also: Ben calls the printer by Friday', both.items, o).changes[0]!;
  assert.ok(added.kind === 'add' && added.found.who[0] === 'Ben' && added.found.by === '2027-01-15');
  assert.deepEqual(
    readMeetingChange('the opening hours are printed and the rota is ready', both.items, o).changes.flatMap((x) =>
      x.kind === 'done' ? x.items : [],
    ),
    [id('opening hours'), id('rota')],
  );
  for (const t of ['what is the weather?', 'write an email to Ben', 'thanks'])
    assert.deepEqual(readMeetingChange(t, both.items, o).changes, [], t);
});
test('questions about what was agreed, in the words people use, and questions about something else', () => {
  for (const [t, want] of [
    ['What did we decide about the prices?', { kind: 'decided', about: 'prices' }],
    ['what have we agreed on in the last meeting?', { kind: 'decided' }],
    ["What's still open?", { kind: 'open' }],
    ['What does Carla have to do?', { kind: 'has', who: 'Carla' }],
    ['What do I have to do?', { kind: 'has', who: 'me' }],
    ['who does what?', { kind: 'has', who: '' }],
    ['what is late?', { kind: 'late' }],
  ] as const)
    assert.deepEqual(asksAgreed(t), want, t);
  for (const t of ['What is the price of a coffee?', 'Send the decision to Ben', 'How many orders came in?'])
    assert.equal(asksAgreed(t), undefined, t);
});
