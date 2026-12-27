/** ADR 0148 — who goes where: a rule is never broken to fill a place, nothing is left empty that could be filled, and a second program looks. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  build,
  changesOf,
  checkPlan,
  couldTake,
  dice,
  isoOf,
  dayNo,
  letterOf,
  mostFilled,
  newsWords,
  differs,
  nextSpan,
  offersFor,
  partOf,
  placeWords,
  readPlan,
  ruleWords,
  solve,
  solveInTurns,
  wordsOf,
  type Place,
  type Placed,
  type PlanSpec,
  type Problem,
  type Rule,
  type Unit,
} from '../src/index.js';
import { cafe, TODAY } from './worlds.js';

const iso = (d: number) => isoOf(dayNo('2027-01-04') + d);
const empty = (p: Problem, x: Placed) => checkPlan(p, x).gaps.reduce((a, g) => a + g.missing, 0);
const broken = (p: Problem, x: Placed) => checkPlan(p, x).faults.filter((f) => f.must);

/** The fewest empty places there can be, by trying every plan: only for very small ones. */
function fewest(p: Problem, got: number): number | undefined {
  let best = got;
  let nodes = 0;
  const placed: Record<string, string[]> = Object.fromEntries(p.places.map((x) => [x.id, []]));
  const floor = p.places.reduce((a, x) => a + x.min, 0) - mostFilled(p);
  const slots = p.places.flatMap((x) => Array.from({ length: x.min }, () => x));
  const go = (i: number, gaps: number, after: number): boolean => {
    if (gaps >= best) return false;
    if (++nodes > 15_000) throw new Error('too many');
    if (i === slots.length) {
      best = gaps;
      return best === floor;
    }
    const x = slots[i]!;
    const from = i > 0 && slots[i - 1] === x ? after : -1;
    for (let u = from + 1; u < p.units.length; u++) {
      placed[x.id]!.push(p.units[u]!.id);
      if (broken(p, placed).length === 0 && go(i + 1, gaps, u)) return true;
      placed[x.id]!.pop();
    }
    return go(i + 1, gaps + 1, p.units.length);
  };
  try {
    go(0, 0, -1);
    return best;
  } catch {
    return undefined;
  }
}
test('against every possible plan, on small ones made up by chance: never a broken rule, never a place left empty that could be filled', () => {
  const r = dice(29);
  const n = (a: number) => Math.floor(r() * a);
  let decided = 0;
  let proved = 0;
  let gapped = 0;
  for (let k = 0; k < 90; k++) {
    const units: Unit[] = Array.from({ length: 3 + n(4) }, (_x, i) => ({
      id: `u${i}`,
      label: `U${i}`,
      values: {},
      ...(r() < 0.6 ? { free: { days: [0, 1, 2, 3, 4, 5, 6].filter(() => r() < 0.6) } } : {}),
      ...(r() < 0.2 ? { most: 1 + n(3) } : {}),
    }));
    const two = r() < 0.6;
    const places: Place[] = Array.from({ length: 3 + n(4) }, (_x, d) =>
      (two ? ['early', 'late'] : [undefined]).map((row, j) => ({
        id: `${d}${row ?? ''}`,
        col: iso(d),
        ...(row !== undefined ? { row } : {}),
        day: iso(d),
        from: j > 0 ? 900 : 480,
        to: j > 0 ? 1380 : 900,
        min: 1 + n(2),
        max: 3,
      })),
    ).flat();
    const rules: Rule[] = [{ id: 'even', kind: 'even' }];
    if (r() < 0.8) rules.push({ id: 'most', kind: 'most', n: 2 + n(3), per: 'week' });
    if (two && r() < 0.7) rules.push({ id: 'rest', kind: 'rest', hours: 11 });
    if (r() < 0.4) rules.push({ id: 'row', kind: 'row', n: 1 + n(3) });
    if (r() < 0.4) rules.push({ id: 'apart', kind: 'apart', by: { ids: ['u0', 'u1'] } });
    const p: Problem = { units, places, each: 'often', oneADay: true, rules };
    const got = solve(p);
    assert.deepEqual(broken(p, got), []);
    const gaps = empty(p, got);
    const need = places.reduce((a, x) => a + x.min, 0);
    assert.ok(need - gaps <= mostFilled(p), 'the bound is never below what was filled');
    if (gaps > 0) gapped++;
    if (gaps > 0 && need - gaps === mostFilled(p)) proved++;
    const best = need - gaps === mostFilled(p) ? gaps : fewest(p, gaps);
    if (best === undefined) continue;
    decided++;
    assert.equal(gaps, best, JSON.stringify(rules));
  }
  assert.ok(decided >= 85, String(decided));
  // most of what stays empty is known to stay empty in any plan
  assert.ok(proved >= gapped * 0.6, `${proved} of ${gapped}`);
});

const spec = (say: string): PlanSpec => readPlan(say, cafe, { today: TODAY })!.spec;
const rows = () => {
  const d = cafe.datasets[0]!;
  const col = (h: string) => d.values[d.profile.columns.find((c) => c.header === h)!.key]!.map((v) => v.value);
  const heads = d.profile.columns.map((c) => c.header);
  const names = col('Name');
  return names.map((label, i) => ({
    id: label,
    label,
    values: Object.fromEntries(heads.map((h) => [h, col(h)[i]!])),
    mail: col('Email')[i]!,
  }));
};
test('a rota from its words: two on each, the days the list gives, one of them from the kitchen, and nobody early after a late', async () => {
  const s = spec(
    "Make next week's rota for the team, Monday to Saturday, early 7 to 3 and late 3 to 11, two on each shift, at least one from the kitchen on every shift, no early after a late, Asha not on Monday",
  );
  const b = build(s, { rows: rows(), today: TODAY });
  assert.equal(b.problem.places.length, 12);
  assert.deepEqual([b.problem.places[0]!.from, b.problem.places[1]!.to], [420, 1380]);
  const placed = await solveInTurns(b.problem);
  assert.deepEqual(broken(b.problem, placed), []);
  assert.equal(empty(b.problem, placed), b.problem.places.reduce((a, x) => a + x.min, 0) - mostFilled(b.problem));
  assert.ok(!Object.entries(placed).some(([x, us]) => x.startsWith('2027-01-04') && us.includes('Asha Ward')));
  assert.ok(
    ruleWords(
      s.rules.find((r) => r.kind === 'next')!,
      [],
      s,
    ).short === 'No early after a late',
  );
  assert.equal(placeWords(b.problem.places[1]!, s), 'Mon 4 Jan, late (15:00–23:00)');
});
test('the same words give the same plan, and a plan that stands is mended with as little change as can be', async () => {
  const s = spec("Make next week's rota for the team, early and late, two people on each shift");
  const { problem } = build(s, { rows: rows(), today: TODAY });
  const one = await solveInTurns(problem);
  assert.deepEqual(await solveInTurns(problem), one);
  const [place, us] = Object.entries(one).find(([, x]) => x.length === 2)!;
  const day = problem.places.find((x) => x.id === place)!.day!;
  const ill: Problem = {
    ...problem,
    rules: [...problem.rules, { id: 'ill', kind: 'not', who: { ids: [us[0]!] }, where: { dates: [day] } }],
  };
  const two = await solveInTurns(ill, { was: one });
  assert.deepEqual(broken(ill, two), []);
  assert.ok(!two[place]!.includes(us[0]!));
  assert.ok(changesOf(one, two).length <= 3, JSON.stringify(changesOf(one, two)));
  // who could go for them is known by name, and what stops the others
  const could = couldTake(ill, two, place, [us[0]!]);
  assert.ok(could.every((c) => c.unit !== us[0]! || c.stops.includes('ill')));
});
test('the second look is another program: it sees every rule that is broken by hand', () => {
  const units: Unit[] = ['a', 'b', 'c'].map(
    (id) => ({ id, label: id, values: { Side: id === 'c' ? 'East' : 'West' }, free: id === 'a' ? { days: [1, 2, 3] } : undefined }) as Unit,
  );
  const place = (d: number, row: string, from: number, to: number): Place => ({
    id: `${d}${row}`,
    col: iso(d),
    row,
    day: iso(d),
    from,
    to,
    min: 1,
    max: 2,
  });
  const places = [0, 1, 2, 3, 7].flatMap((d) => [place(d, 'Early', 420, 900), place(d, 'Late', 900, 1380)]);
  const look = (rule: Rule | undefined, placed: Placed) =>
    checkPlan({ units, places, each: 'often', oneADay: true, rules: rule === undefined ? [] : [rule] }, placed)
      .faults.filter((f) => f.must)
      .map((f) => f.rule);
  assert.deepEqual(look({ id: 'r', kind: 'most', n: 1, per: 'week' }, { '0Early': ['b'], '1Early': ['b'], '7Early': ['b'] }), ['r']);
  assert.deepEqual(look({ id: 'r', kind: 'rest', hours: 11 }, { '0Late': ['b'], '1Early': ['b'] }), ['r']);
  assert.deepEqual(look({ id: 'r', kind: 'next', first: 'Late', then: 'Early' }, { '0Late': ['b'], '1Early': ['b'] }), ['r']);
  assert.deepEqual(look({ id: 'r', kind: 'row', n: 2 }, { '0Late': ['b'], '1Late': ['b'], '2Late': ['b'] }), ['r']);
  assert.deepEqual(look({ id: 'r', kind: 'row', n: 1, of: 'week' }, { '0Late': ['b'], '7Late': ['b'] }), ['r']);
  assert.deepEqual(look({ id: 'r', kind: 'apart', by: { column: 'Side', values: ['West'] } }, { '0Late': ['a', 'b'] }), ['r']);
  assert.deepEqual(look({ id: 'r', kind: 'not', who: { ids: ['b'] }, where: { rows: ['Late'] } }, { '0Late': ['b'] }), ['r']);
  assert.deepEqual(look({ id: 'r', kind: 'only', who: { ids: ['b'] }, where: { rows: ['Late'] } }, { '0Early': ['b'] }), ['r']);
  assert.deepEqual(look(undefined, { '3Early': ['a'] }), ['free']);
  assert.deepEqual(look(undefined, { '0Early': ['b'], '0Late': ['b'] }), ['twice']);
});
test('seats, times, turns and things shared out come from the same engine', async () => {
  const people = (k: number) =>
    Array.from({ length: k }, (_x, i) => ({
      id: `p${i}`,
      label: `P${i}`,
      values: { Family: `F${Math.floor(i / 3)}`, Skill: i % 2 ? 'Tax' : 'Pay', Hours: String(1 + (i % 5)) },
    }));
  const base = { who: { where: [] }, free: [] } as const;
  // families whole, at tables of eight
  const seats: PlanSpec = {
    ...base,
    kind: 'groups',
    name: 'Seating',
    word: 'Table',
    size: 8,
    rules: [{ id: 'f', kind: 'together', by: { column: 'Family' } }],
  };
  const a = build(seats, { rows: people(24), today: TODAY }).problem;
  const at = await solveInTurns(a);
  assert.deepEqual([checkPlan(a, at).left.length, a.places.length], [0, 3]);
  const parted = checkPlan(a, at).faults.length;
  assert.ok(parted <= 2, `three tables of eight cannot hold families of three whole: ${parted} parted`);
  // one after another, in the order of the list
  const slots: PlanSpec = {
    ...base,
    kind: 'slots',
    name: 'Calls',
    from: '2027-01-14',
    to: '2027-01-14',
    start: 540,
    end: 660,
    minutes: 20,
    rules: [],
  };
  const b = build(slots, { rows: people(6), today: TODAY }).problem;
  assert.deepEqual(
    Object.values(await solveInTurns(b)).map((x) => x[0]),
    ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'],
  );
  // each in turn, whoever had it longest ago first
  const turns: PlanSpec = {
    ...base,
    kind: 'turns',
    name: 'Bins',
    from: '2027-01-04',
    to: '2027-12-31',
    every: 'week',
    times: 6,
    parts: [{ need: 1 }],
    rules: [
      { id: 'e', kind: 'even' },
      { id: 's', kind: 'spaced' },
    ],
  };
  const c = build(turns, {
    rows: people(3),
    today: TODAY,
    before: {
      p0: { n: 2, sorts: {}, last: '2026-12-28' },
      p1: { n: 2, sorts: {}, last: '2026-12-14' },
      p2: { n: 2, sorts: {}, last: '2026-12-21' },
    },
  }).problem;
  assert.deepEqual(
    Object.values(await solveInTurns(c)).map((x) => x[0]),
    ['p1', 'p2', 'p0', 'p1', 'p2', 'p0'],
  );
  // by skill: a tax case only to somebody whose skill is tax
  const share: PlanSpec = {
    ...base,
    kind: 'share',
    name: 'Cases',
    places: { where: [] },
    rules: [{ id: 'm', kind: 'match', column: 'Skill', with: 'Good at' }],
  };
  const to = [
    { id: 'x', label: 'Xenia', values: { 'Good at': 'tax, audit' } },
    { id: 'y', label: 'Yusuf', values: { 'Good at': 'Pay' } },
  ];
  const d = build(share, { rows: people(8), places: to, today: TODAY }).problem;
  const shared = await solveInTurns(d);
  assert.deepEqual([...shared['x']!].sort(), ['p1', 'p3', 'p5', 'p7']);
  assert.equal(ruleWords(share.rules[0]!, [], share).short, 'Skill goes by good at');
});
test('nobody sits again with those they sat with the last time, as far as can be', async () => {
  const people = Array.from({ length: 16 }, (_x, i) => ({ id: `p${i}`, label: `P${i}`, values: {} }));
  const s: PlanSpec = { kind: 'groups', name: 'Groups', word: 'Group', size: 4, who: { where: [] }, free: [], rules: [] };
  const { problem } = build(s, { rows: people, today: TODAY });
  const first = await solveInTurns(problem);
  const met = Object.values(first).flatMap((h) => h.flatMap((a, i) => h.slice(i + 1).map((b) => [a, b] as const)));
  const next = await solveInTurns({ ...problem, met });
  const again = Object.values(next).reduce(
    (n, h) =>
      n +
      h.reduce((k, a, i) => k + h.slice(i + 1).filter((b) => met.some(([x, y]) => (x === a && y === b) || (x === b && y === a))).length, 0),
    0,
  );
  assert.equal(again, 0);
});
test('everybody is told their own part, and after a change only what is new for them', () => {
  const s = spec("Make next week's rota for the team, early and late, two people on each shift");
  const { problem } = build(s, { rows: rows(), today: TODAY });
  const people = new Map(rows().map((r) => [r.id, r]));
  const id = problem.places[0]!.id;
  const was: Placed = { [id]: ['Asha Ward', 'Ben Rao'] };
  const now: Placed = { [id]: ['Ben Rao', 'Cleo Dahl'] };
  const part = partOf('Ben Rao', s, problem.places, was, people);
  assert.match(part.join('\n'), /Mon 4 Jan|Monday 4 Jan/);
  assert.match(part.join('\n'), /Asha/);
  const news = (u: string) => newsWords(differs(wordsOf(u, s, problem.places, was, people), wordsOf(u, s, problem.places, now, people)));
  assert.match(news('Cleo Dahl'), /^New/);
  assert.match(news('Asha Ward'), /^No longer/);
  assert.equal(news('Ben Rao'), '');
  assert.match(letterOf(s, { sender: 'Harbour Café', changed: false }).body, /\{Their part\}/);
  assert.deepEqual(nextSpan(s), { from: '2027-01-11', to: '2027-01-17' });
});
test('rules that would make sense of the list are offered, and none is put in alone', () => {
  const s = spec("Make next week's rota for the team, early and late, two people on each shift");
  const { problem } = build(s, { rows: rows(), today: TODAY });
  const offers = offersFor(s, problem.units, problem.places, cafe.datasets[0]!);
  assert.deepEqual(
    offers.map((o) => o.short),
    ['No early after a late', 'At most 5 days in a row', '1 First aid on every shift'],
  );
  assert.ok(!s.rules.some((r) => r.kind === 'next' || r.kind === 'row'));
});
