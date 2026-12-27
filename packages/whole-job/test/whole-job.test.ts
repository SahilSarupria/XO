/** ADR 0142, 0143: requests with several steps read without a model, and everybody walked along the line with a truth to hold it against. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupDatasets, type PlanWorkspace } from '@xo/understanding';
import {
  accountOf,
  addDays,
  begin,
  bringBack,
  checkPlan,
  comingOf,
  freeAgain,
  letterFor,
  offersFor,
  openWords,
  outOfDate,
  passed,
  readPlan,
  takeOff,
  titleOf,
  waitAt,
  walk,
  whenWordsOf,
  type Now,
  type Plan,
  type Round,
  type RowNow,
  type Stop,
} from '../src/index.js';

const TODAY = '2026-12-27';
const day = (n: number) => new Date(Date.parse(TODAY) - n * 86_400_000).toISOString().slice(0, 10);
const of = <T>(a: readonly T[], i: number): T => a[i % a.length]!;
const list = (filename: string, head: string[], n: number, f: (i: number) => (string | number)[]) => ({
  sourceId: filename,
  filename,
  rows: [head, ...Array.from({ length: n }, (_, i) => f(i).map(String))],
});
const ws: PlanWorkspace = {
  datasets: groupDatasets([
    list('members.csv', ['Member no', 'Name', 'Email', 'Phone', 'Plan', 'Joined', 'Renews', 'Paid'], 60, (i) => [
      `K-${100 + i}`,
      `${of(['Asha', 'Ben', 'Cleo', 'Dev', 'Elin'], i)} ${of(['Ward', 'Rao', 'Dahl', 'Shah'], i)} ${i}`,
      i % 13 === 0 ? '' : `m${i}@mail.example`,
      `07700900${100 + i}`,
      of(['Monthly', 'Yearly'], i),
      day(30 + i * 5),
      day(-(i % 45) + 5),
      i % 4 === 0 ? 'No' : 'Yes',
    ]),
    list('stock.csv', ['Item', 'Supplier', 'Supplier email', 'In stock', 'Reorder level'], 12, (i) => [
      `Glaze ${i}`,
      of(['Potters', 'Clayhouse'], i),
      of(['hello@potters.example', 'orders@clayhouse.example'], i),
      (i * 7) % 15,
      6,
    ]),
    list('sales.csv', ['Day', 'Shop', 'Item', 'Takings (£)'], 90, (i) => [
      day(Math.floor(i / 3)),
      of(['Studio', 'Market'], i),
      of(['Mugs', 'Bowls', 'Vases'], i),
      20 + ((i * 37) % 180),
    ]),
  ]),
  files: [],
  members: [
    { id: 'me', email: 'me@x.example', name: 'Sam Kaur', me: true },
    { id: 'theo', email: 'theo@x.example', name: 'Theo Lang' },
  ],
};
const said = (text: string) => {
  const r = readPlan(text, ws, { today: TODAY });
  assert.ok(r !== undefined, `"${text}" is read as a whole job`);
  assert.equal(checkPlan(r.plan, ws), undefined, `"${text}" is a plan that holds`);
  return r;
};
/** "write all", "tell open +7": what is done, for whom, and when. */
const line = (p: Plan) =>
  p.stops.map((s) => {
    const w = s.when;
    const when =
      w.kind === 'then'
        ? ''
        : w.kind === 'after'
          ? ` +${w.days}`
          : w.kind === 'on'
            ? ` on ${w.weekday}`
            : w.kind === 'day'
              ? ` ${w.column} ${w.days}`
              : ` ${w.kind}`;
    return `${s.do}${s.do === 'write' ? `:${s.letter}` : ''} ${s.who}${when}${s.do === 'write' && s.again !== undefined ? ` every ${s.again.days}` : ''}`;
  });

const SAID: readonly (readonly [string, readonly string[]])[] = [
  ["email everyone who hasn't paid, and tell me on Friday who still hasn't", ['write:first all', 'tell open on 5']],
  [
    "email the members who haven't paid. If they still haven't after 10 days, remind them, and if they still haven't a week later give me a list to ring",
    ['write:first all', 'write:remind open +10', 'call open +7'],
  ],
  ['chase everyone who has not paid every week until they have', ['write:remind all every 7']],
  ['put the unpaid members in an Excel file and send it to Theo', ['file all', 'tell all']],
  ['remind members a week before they renew, and thank them when they have paid', ['write:remind all Renews -7', 'write:thank done done']],
  [
    "send a welcome to every new member the day they join and ask them after a month how it's going",
    ['write:welcome all Joined 0', 'write:first all +30'],
  ],
  [
    "order whatever is running low from its supplier and let me know when it's back above the reorder level",
    ['write:order all', 'tell done done'],
  ],
  ["every Monday, add up last week's takings by shop and email it to me", ['figure all', 'tell all']],
  ['clean up the member list, take out the doubles and then email the ones who haven’t paid', ['tidy all', 'write:first all']],
  [
    'write to the yearly members about the new prices and to the monthly members about the summer offer',
    ['write:first all', 'write:first all'],
  ],
  [
    'send all unpaid members a reminder today, another one in 5 days, and a last one a week after that',
    ['write:remind all', 'write:remind open +5', 'write:remind open +7'],
  ],
  ['Members with no email: make me a list and remind me to call them on Tuesday', ['file all', 'tell all on 2']],
];
test('a request with several steps is read as one line', () => {
  for (const [text, want] of SAID) assert.deepEqual(line(said(text).plan), want, text);
});

test('who, when and until are held against the list', () => {
  const a = said("email everyone who hasn't paid, and tell me on Friday who still hasn't").plan;
  assert.deepEqual(a.where, [{ column: 'Paid', test: 'equals', value: 'No' }]);
  assert.deepEqual(a.open, a.where);
  assert.equal(openWords(a), 'not paid yet');
  const two = said('write to the yearly members about the new prices and to the monthly members about the summer offer').plan;
  assert.deepEqual(
    two.stops.map((s) => s.only?.[0]?.value),
    ['Yearly', 'Monthly'],
  );
  const every = said("every Monday, add up last week's takings by shop and email it to me").plan;
  assert.equal(every.start.kind, 'every');
  assert.equal(every.about, undefined);
  const each = said('remind members a week before they renew, and thank them when they have paid').plan;
  assert.equal(each.start.kind, 'each');
  assert.equal(whenWordsOf(each.stops[0]!.when, each), '1 week before: renews');
});

test('what no list shows waits for a person, and what was not understood is said beside its step', () => {
  const r = said("tell the yearly members that the kiln is off on Tuesday, then let them know when it's back");
  assert.equal(r.plan.stops[1]!.when.kind, 'asked');
  // it is on the step already, and is no riddle
  assert.equal(whenWordsOf(r.plan.stops[1]!.when, r.plan), "When it's back (you say so)");
  assert.deepEqual(r.doubts, {});
  assert.deepEqual(said('email the yearly members with a gold badge, and tell me on Friday').doubts['s1'], ['gold', 'badge']);
  const p = said('email everyone who has not paid, and tell Ruth about it');
  assert.deepEqual(p.unknown, ['Ruth']);
  // one step is read by what already reads those
  for (const x of [
    'email every member who has not paid',
    'which members have not paid?',
    'what is our refund policy',
    'takings by shop this month',
  ])
    assert.equal(readPlan(x, ws, { today: TODAY }), undefined, x);
});

test('a letter for each kind of step, and the step that is missing is offered', () => {
  const p = said("email everyone who hasn't paid, and tell me on Friday who still hasn't").plan;
  const remind = { ...p.stops[0]!, letter: 'remind' } as Stop;
  assert.match(letterFor(p, remind, ws, 'Kiln Street')!.body, /^Hello \{Name\|there\},\n\nA friendly reminder/);
  const d = ws.datasets.find((x) => x.id === p.about);
  const offers = offersFor(p, d, { me: 'me', noAddress: 2 });
  assert.deepEqual(
    offers.map((o) => o.id),
    ['remind', 'call', 'thank'],
  );
  for (const o of offers) assert.equal(checkPlan(o.plan, ws), undefined, o.title);
  assert.equal(titleOf(offers[0]!.plan.stops[1]!, p), 'Remind who is left');
  // what this business added before comes first
  assert.equal(offersFor(p, d, { me: 'me', noAddress: 2, before: { thank: 2 } })[0]!.id, 'thank');
});

// ---- the walk ---------------------------------------------------------------------------------------------------------------------------

let seed = 20261227;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
interface Person {
  /** The day it is settled, if ever; the day it leaves the list, if ever; the day it comes on it. */
  readonly settled?: string;
  readonly leaves?: string;
  readonly comes: string;
  readonly address: boolean;
  readonly date: string;
}
function plan(): Plan {
  const each = rnd() < 0.3;
  const clock = each && rnd() < 0.5;
  const n = 1 + Math.floor(rnd() * 4);
  const stops: Stop[] = [];
  for (let i = 0; i < n; i++) {
    const when =
      i === 0
        ? clock
          ? { kind: 'day' as const, column: 'Date', days: pick([-7, -2, 0, 3]) }
          : { kind: 'then' as const }
        : pick([
            { kind: 'then' as const },
            { kind: 'after' as const, days: 1 + Math.floor(rnd() * 9) },
            { kind: 'on' as const, weekday: Math.floor(rnd() * 7) },
          ]);
    const who = i === 0 ? ('all' as const) : pick(['open', 'open', 'all'] as const);
    if (i === 0 || rnd() < 0.6)
      stops.push({
        id: `s${i}`,
        when,
        who,
        do: 'write',
        letter: i === 0 ? 'first' : 'remind',
        ...(rnd() < 0.25 ? { again: { days: 2 + Math.floor(rnd() * 5), most: 3 } } : {}),
      });
    else stops.push({ id: `s${i}`, when, who, do: 'tell', to: ['me'] });
  }
  if (rnd() < 0.5) stops.push({ id: 'thanks', when: { kind: 'done' }, who: 'done', do: 'write', letter: 'thank' });
  return {
    name: 'x',
    about: 'd',
    where: [],
    start: { kind: each ? 'each' : 'now' },
    open: [{ column: 'Paid', test: 'equals', value: 'No' }],
    stops,
  };
}

test('on 1,500 made-up jobs nobody is written to after they are done, nobody twice, and everybody is accounted for', () => {
  let letters = 0;
  let ends = 0;
  let lingered = 0;
  for (let k = 0; k < 1500; k++) {
    const p = plan();
    const people = new Map<string, Person>(
      Array.from({ length: 1 + Math.floor(rnd() * 12) }, (_, i) => [
        `p${i}`,
        {
          comes: rnd() < 0.7 ? day(400) : addDays(TODAY, Math.floor(rnd() * 30)),
          address: rnd() < 0.9,
          date: addDays(TODAY, Math.floor(rnd() * 50) - 5),
          ...(rnd() < 0.5 ? { settled: addDays(TODAY, Math.floor(rnd() * 40)) } : {}),
          ...(rnd() < 0.1 ? { leaves: addDays(TODAY, 1 + Math.floor(rnd() * 30)) } : {}),
        } as Person,
      ]),
    );
    const rowsOn = (d: string): Map<string, RowNow> =>
      new Map(
        [...people]
          .filter(([, x]) => x.comes <= d && (x.leaves === undefined || d < x.leaves))
          .map(([row, x]) => {
            const open = x.settled === undefined || d < x.settled;
            return [row, { row, fits: open, open, not: [], days: { Date: x.date } }];
          }),
      );
    let now: Now = { day: TODAY, hour: 10 };
    let r: Round = begin(p, 'r', rowsOn(TODAY), now);
    const sent = new Map<string, number>();
    const waiting: { stop: string; keys: readonly string[]; until: string }[] = [];
    for (let i = 0; i < 260 && r.ended === undefined; i++) {
      now = { day: addDays(TODAY, i), hour: pick([6, 10, 22]) };
      // some days the list cannot be read: nobody moves
      const rows = rnd() < 0.04 ? undefined : rowsOn(now.day);
      if (rows !== undefined) {
        const stale = new Set(outOfDate(p, r, rows));
        for (const w of [...waiting])
          if (w.keys.some((x) => stale.has(x))) {
            r = freeAgain(r, w.keys);
            waiting.splice(waiting.indexOf(w), 1);
          }
      }
      for (const w of [...waiting]) {
        if (now.day < w.until) continue;
        waiting.splice(waiting.indexOf(w), 1);
        const s = p.stops.find((x) => x.id === w.stop)!;
        for (const key of w.keys) {
          const row = r.walkers.find((x) => x.key === key)!.row;
          const x = people.get(row)!;
          const settled = x.settled !== undefined && x.settled <= now.day;
          if (rows !== undefined && (s.who === 'open' || s.id === 's0')) assert.ok(!settled, 'nobody who is done is written to');
          if (s.who === 'done') assert.ok(rows === undefined || settled, 'nobody is thanked before');
          if (x.address) {
            letters++;
            const id = `${key} ${w.stop}`;
            sent.set(id, (sent.get(id) ?? 0) + 1);
            assert.ok(sent.get(id)! <= (s.do === 'write' && s.again !== undefined ? s.again.most : 1), 'nobody gets the same letter twice');
          }
          r = passed(p, r, w.stop, [key], now.day, x.address ? undefined : 'no_address');
        }
      }
      for (let turn = 0; turn < 12; turn++) {
        const step = walk(p, r, rows, now);
        r = step.round;
        if (step.due.length === 0) break;
        for (const d of step.due) {
          const s = p.stops.find((x) => x.id === d.stop)!;
          if (s.do === 'write') {
            r = waitAt(r, d.stop, d.keys);
            waiting.push({ stop: d.stop, keys: d.keys, until: addDays(now.day, Math.floor(rnd() * 4)) });
          } else r = passed(p, r, d.stop, d.keys, now.day);
        }
      }
      if (rows !== undefined) {
        // what is said of anybody is so: none stands with those who are done who is not, whichever step they are at
        const still = r.walkers.filter((w) => w.end === undefined);
        const isDone = (w: (typeof still)[number]) => rows.get(w.row)?.open === false;
        const thanked = still.filter((w) => comingOf(p, w, rows.get(w.row))?.stop === 'thanks');
        assert.ok(thanked.every(isDone), 'only who is done is on the way to a thank-you');
        assert.equal(accountOf(p, r).at['thanks'] ?? 0, thanked.length);
        const behind = still.filter((w) => comingOf(p, w, rows.get(w.row)) === undefined);
        assert.ok(!behind.some(isDone), 'who has all steps behind them and is still here needs it still');
        assert.equal(accountOf(p, r).at['end'] ?? 0, behind.length);
        lingered += behind.length;
      }
      const a = accountOf(p, r);
      assert.equal(
        a.done + a.left + a.through + a.gone + Object.values(a.at).reduce((x, y) => x + y, 0),
        a.all,
        'everybody is in one place',
      );
    }
    if (p.start.kind !== 'each') {
      assert.ok(r.ended !== undefined, 'a line that began once comes to its end');
      ends++;
      const a = accountOf(p, r);
      assert.equal(a.done + a.left + a.gone, a.all);
    }
  }
  assert.ok(letters > 5000 && ends > 900 && lingered > 5000, `${letters} letters, ${ends} jobs that ended, ${lingered} still looked at`);
});

test('a person can take somebody off, and those who come later join by themselves', () => {
  const p: Plan = {
    name: 'x',
    about: 'd',
    where: [],
    start: { kind: 'each' },
    open: [{ column: 'Paid', test: 'equals', value: 'No' }],
    stops: [
      { id: 'a', when: { kind: 'then' }, who: 'all', do: 'write', letter: 'first' },
      { id: 'b', when: { kind: 'after', days: 7 }, who: 'open', do: 'write', letter: 'remind' },
    ],
  };
  const row = (r: string): [string, RowNow] => [r, { row: r, fits: true, open: true, not: [], days: {} }];
  let r = begin(p, 'r', new Map([row('old')]), { day: TODAY, hour: 9 });
  assert.equal(walk(p, r, new Map([row('old')]), { day: TODAY, hour: 9 }).due.length, 0);
  let step = walk(p, r, new Map([row('old'), row('new')]), { day: addDays(TODAY, 1), hour: 9 });
  assert.deepEqual(step.due, [{ stop: 'a', keys: ['new'] }]);
  r = passed(p, step.round, 'a', ['new'], addDays(TODAY, 1));
  // not before the morning of the day
  assert.equal(walk(p, r, new Map([row('old'), row('new')]), { day: addDays(TODAY, 8), hour: 5 }).due.length, 0);
  assert.equal(walk(p, r, new Map([row('old'), row('new')]), { day: addDays(TODAY, 8), hour: 9 }).due.length, 1);
  step = walk(p, takeOff(r, ['new']), new Map([row('old'), row('new')]), { day: addDays(TODAY, 8), hour: 9 });
  assert.equal(step.due.length, 0);
  assert.equal(step.round.walkers[0]!.end, 'done');
});

test('said in other words by other businesses: each part is on the line, or said to be left out', () => {
  const inn: PlanWorkspace = {
    datasets: groupDatasets([
      list(
        'stays.csv',
        ['Ref', 'Guest', 'Email', 'Arrives', 'Leaves', 'Room', 'Guests', 'Balance due', 'Breakfast', 'Review left'],
        60,
        (i) => [
          `ST${i}`,
          `Guest ${i}`,
          `g${i}@mail.example`,
          day(25 - i),
          day(23 - i),
          of(['Garden', 'Loft', 'Snug'], i),
          1 + (i % 4),
          i % 3 ? 0 : 120,
          i % 2 ? 'Yes' : 'No',
          i < 20 ? (i % 4 ? 'No' : 'Yes') : '',
        ],
      ),
      list('berths.csv', ['Berth', 'Boat', 'Owner', 'Owner email', 'Length m', 'Mooring fee', 'Fee paid'], 66, (i) => [
        `B${i + 1}`,
        `Boat ${i}`,
        `Owner ${i}`,
        `o${i}@mail.example`,
        6 + (i % 9),
        900 + (i % 6) * 150,
        i % 5 === 0 ? 'No' : 'Yes',
      ]),
      list('parts.csv', ['Part', 'Supplier', 'Supplier email', 'On hand', 'Min'], 26, (i) => [
        `Part ${i}`,
        of(['BoatBits', 'Harbour'], i),
        of(['a@bits.example', 'b@harbour.example'], i),
        (i * 5) % 19,
        7,
      ]),
      list('cars.csv', ['Reg', 'Car', 'MOT due'], 9, (i) => [`AB${i} XYZ`, `Polo ${i}`, day(-(i * 30) + 15)]),
    ]),
    members: [
      { id: 'me', name: 'Rae Orr', email: 'rae@inn.example', me: true },
      { id: 'mina', name: 'Mina Falk', email: 'mina@inn.example' },
    ],
  };
  const read = (t: string) => {
    const r = readPlan(t, inn, { today: TODAY });
    assert.ok(r !== undefined, t);
    assert.equal(checkPlan(r.plan, inn), undefined, t);
    return { ...r, line: r.plan.stops.map((s) => `${whenWordsOf(s.when, r.plan)}: ${titleOf(s, r.plan, (x) => x)}`) };
  };
  // written to again are those who still have not paid, though nobody said so
  const fee = read(
    "write to every owner whose mooring fee isn't paid, give them ten days, then write again, and after that let me have a list of who to phone",
  );
  assert.deepEqual(
    fee.plan.stops.map((s) => [s.do, s.who]),
    [
      ['write', 'all'],
      ['write', 'open'],
      ['call', 'open'],
    ],
  );
  // a day after they leave: "leave" is no thing to do here
  const stay = read('email guests three days before they arrive, and the day after they leave ask for a review');
  assert.deepEqual(
    stay.plan.stops.map((s) => s.when),
    [
      { kind: 'day', column: 'Arrives', days: -3 },
      { kind: 'day', column: 'Leaves', days: 1 },
    ],
  );
  assert.deepEqual(stay.plan.start, { kind: 'each' });
  // "her" is whoever was told before, and a car is written to by nobody
  const car = read("a month before a car's MOT is due tell Mina, and remind her again a week before");
  assert.deepEqual(
    car.plan.stops.map((s) => (s.do === 'tell' ? s.to : [])),
    [['mina'], ['mina']],
  );
  // more than twelve metres, and the others
  const boats = read('email the owners of boats longer than 12 m about the new crane, and the others about the winter storage');
  assert.deepEqual(
    boats.plan.stops.map((s) => s.only),
    [[{ column: 'Length m', test: 'above', value: 12 }], [{ column: 'Length m', test: 'at_most', value: 12 }]],
  );
  assert.deepEqual(read("order the parts that are under the minimum and tell me when it's done").plan.where, [
    { column: 'On hand', test: 'below', than: 'Min' },
  ]);
  const kept = read('email the loft guests about the spring fair, and send a reminder three days before the 14th of March');
  assert.deepEqual(kept.plan.stops[1]!.when, { kind: 'date', day: '2027-03-11' });
  // what the list cannot show waits for a person, and what XO cannot do is said, never passed over
  const gate = read("tell all guests that the gate is closed, then tell them again when it's open");
  assert.equal(gate.plan.stops[1]!.when.kind, 'asked');
  const lost = read('email guests with a balance due, remind them after 2 days, and take it off the list');
  assert.ok(
    Object.values(lost.doubts)
      .flat()
      .some((d) => /take it off the list/.test(d)),
  );
});

/** Asking people for something: written to, then reminded until everything is there; the answers settle it, and no column. */
const asking = (stops: readonly Partial<Stop>[]): Plan =>
  ({
    name: 'Shirt sizes',
    about: 'd',
    gather: 'ga_1',
    where: [],
    start: { kind: 'now' },
    stops: stops.map((s, i) => ({ id: `s${i + 1}`, who: 'open', do: 'write', when: { kind: 'then' }, ...s })),
  }) as unknown as Plan;
test('somebody who asked to be reminded on a day is, and whoever is asked once more comes back to the last letter', () => {
  const p = asking([{}, { when: { kind: 'after', days: 4 }, again: { days: 4, most: 1 } }]);
  const rows = (o: Record<string, Partial<RowNow>>): Map<string, RowNow> =>
    new Map(['a', 'b', 'c'].map((r) => [r, { row: r, label: r, fits: true, open: true, not: [], days: {}, ...o[r] } as unknown as RowNow]));
  const at = (n: number): Now => ({ day: addDays(TODAY, n), hour: 10 });
  let r: Round = begin(p, 'r1', rows({}), at(0));
  let w = walk(p, r, rows({}), at(0));
  assert.deepEqual(w.due, [{ stop: 's1', keys: ['a', 'b', 'c'] }]);
  r = passed(p, w.round, 's1', ['a', 'b', 'c'], TODAY);
  // a wants to hear on the third day, before the line's own; b has given everything; c does nothing
  const third = rows({ a: { later: addDays(TODAY, 3) }, b: { open: false } });
  w = walk(p, r, third, at(2));
  assert.deepEqual(w.due, []);
  assert.equal(comingOf(p, w.round.walkers[0]!, third.get('a'))!.day, addDays(TODAY, 3));
  w = walk(p, w.round, third, at(3));
  assert.deepEqual(w.due, [{ stop: 's2', keys: ['a'] }]);
  r = passed(p, w.round, 's2', ['a'], addDays(TODAY, 3));
  // all are done, and the round is over
  const all = rows({ a: { open: false }, b: { open: false }, c: { open: false } });
  w = walk(p, r, all, at(4));
  assert.equal(w.round.ended, addDays(TODAY, 4));
  assert.equal(accountOf(p, w.round).done, 3);
  // b is asked for something once more: the round goes on for b alone, the next day
  r = bringBack(p, w.round, ['b']);
  assert.equal(r.ended, undefined);
  const more = rows({ a: { open: false }, b: { later: addDays(TODAY, 6) }, c: { open: false } });
  assert.deepEqual(walk(p, r, more, at(5)).due, []);
  w = walk(p, r, more, at(6));
  assert.deepEqual(w.due, [{ stop: 's2', keys: ['b'] }]);
  r = passed(p, w.round, 's2', ['b'], addDays(TODAY, 6));
  w = walk(p, r, all, at(7));
  assert.deepEqual([w.round.ended, accountOf(p, w.round).done], [addDays(TODAY, 7), 3]);
  assert.equal(bringBack(p, r, ['nobody']), r, 'nobody else moves');
});
