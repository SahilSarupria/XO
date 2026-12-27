/** ADR 0146, 0147: what is asked, of whom, and by when is read by its words; an answer is held against what makes sense; everybody is counted once. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupDatasets, type PlanWorkspace } from '@xo/understanding';
import {
  byWhen,
  checkAnswer,
  checkAsks,
  countOf,
  gapsOf,
  leftWords,
  letterTo,
  nextPiece,
  peopleOf,
  readGather,
  remindIn,
  restsOn,
  standing,
  stateOf,
  tallyOf,
  toLook,
  twiceIn,
  type Answer,
  type Ask,
  type Person,
  type RowHere,
} from '../src/index.js';

const TODAY = '2026-12-27'; // a Sunday
const of = <T>(a: readonly T[], i: number): T => a[i % a.length]!;
const list = (filename: string, head: string[], n: number, f: (i: number) => (string | number)[]) => ({
  sourceId: filename,
  filename,
  rows: [head, ...Array.from({ length: n }, (_, i) => f(i).map(String))],
});
const who = (i: number) => `${of(['Asha', 'Ben', 'Cleo', 'Dev', 'Elin'], i)} ${of(['Ward', 'Rao', 'Dahl', 'Shah'], i)} ${i}`;
const ws: PlanWorkspace = {
  datasets: groupDatasets([
    list('volunteers.csv', ['Name', 'Email', 'Team', 'Phone', 'T-shirt', 'Emergency contact', 'First aid until'], 30, (i) => [
      who(i),
      `v${i}@mail.example`,
      of(['Gate', 'Kitchen', 'Stage'], i),
      i % 3 ? `07700900${100 + i}` : '',
      i % 4 ? '' : of(['S', 'M', 'L'], i),
      '',
      i % 2 ? '2028-05-01' : '',
    ]),
    list('suppliers.csv', ['Supplier', 'What for', 'Contact email'], 9, (i) => [
      `${of(['North', 'Bright', 'Canal'], i)} ${of(['Foods', 'Tents', 'Lights'], i + 1)} ${i}`,
      of(['Food', 'Tents', 'Light'], i),
      `s${i}@trade.example`,
    ]),
  ]),
  files: [],
};
const read = (t: string) => readGather(t, ws, { today: TODAY });
const nameOfList = (id: string | undefined) => ws.datasets.find((d) => d.id === id)?.label;
const shape = (t: string) => {
  const r = read(t);
  return r === undefined
    ? undefined
    : { list: nameOfList(r.about), asks: r.asks.map((a) => [a.title, a.kind, a.column ?? '']), until: r.until, where: r.where.length };
};

test('said once: what is wanted, from whom, by when, held against the columns the list has', () => {
  assert.deepEqual(shape("get everyone's t-shirt size and a photo of their first aid certificate by Friday"), {
    list: 'Volunteers',
    asks: [
      ['T-shirt', 'choice', 'T-shirt'],
      ['First aid certificate', 'file', ''],
    ],
    until: '2027-01-01',
    where: 0,
  });
  assert.deepEqual(shape('get the phone numbers of the volunteers who have none, by 10 January'), {
    list: 'Volunteers',
    asks: [['Phone', 'phone', 'Phone']],
    until: '2027-01-10',
    where: 0,
  });
  assert.equal(shape('ask the gate team whether they can come on Saturday and what time they can arrive')!.where, 1);
  const q = read('ask the volunteers whether mornings or evenings suit them better')!.asks[0]!;
  assert.deepEqual([q.question, q.kind, q.choices], ['Which suits you better?', 'choice', ['Mornings', 'Evenings']]);
  assert.equal(read('ask suppliers when somebody can come to the site')!.asks[0]!.question, 'When can somebody come to the site?');
  assert.deepEqual(read('ask volunteers how the day went, from 1 to 5')!.asks[0]!.choices, ['1', '2', '3', '4', '5']);
  assert.equal(read("I'm missing emergency contacts for a lot of volunteers, can you get them")!.asks[0]!.column, 'Emergency contact');
  assert.equal(read('could the suppliers send in their price lists by the end of January please')!.until, '2027-01-31');
});

test('one link for anybody: a sign-up asks for a name whatever was said, and a kind of form has its own questions', () => {
  const r = read('make a sign-up form for the open day with email and number of guests')!;
  assert.equal(r.mode, 'open');
  assert.deepEqual(
    r.asks.map((a) => [a.title, a.kind]),
    [
      ['Name', 'text'],
      ['Email', 'email'],
      ['Number of guests', 'number'],
    ],
  );
  assert.equal(read('create a feedback form for the workshop')!.asks[0]!.kind, 'choice');
  assert.deepEqual(read('make a feedback form for the workshop, rate it from 1 to 5')!.asks[0]!.choices, ['1', '2', '3', '4', '5']);
});

test('what asks nobody for anything is left to the rest of XO, and what could hurt somebody is refused by name', () => {
  for (const t of [
    'who has no phone number?',
    'get me a list of all volunteers in the kitchen team',
    'get the t-shirt sizes of all volunteers in a table',
    'remind the suppliers to pay their fee',
    'tell the volunteers that the gate opens at 9',
    'ask the volunteers to come at 8',
    'clean up this file',
    'we collect documents from branches',
  ])
    assert.equal(
      read(t)
        ?.asks.map((a) => a.title)
        .join() ?? 'none',
      'none',
      t,
    );
  const r = read('ask the suppliers for their bank details and a price list')!;
  assert.deepEqual([r.refused, r.asks.map((a) => a.title)], [['Bank details'], ['Price list']]);
  for (const x of ['their passwords', 'a copy of their passport', 'their card number', 'their national insurance number'])
    assert.equal(read(`ask all volunteers for ${x}`)!.asks.length, 0, x);
});

test('days and reminders as people say them', () => {
  const by = (t: string) => byWhen(t, TODAY)?.day;
  assert.deepEqual(
    ['by Friday', 'by the end of the month', 'before 15 January', 'within two weeks', 'by tomorrow', 'by the 3rd'].map((x) =>
      by(`get it ${x}`),
    ),
    ['2027-01-01', '2026-12-31', '2027-01-15', '2027-01-10', '2026-12-28', '2027-01-03'],
  );
  assert.equal(by('get a photo from the guests arriving by Friday from the list'), undefined, 'that says who');
  assert.equal(by('get the size from everyone who has none, by Friday'), '2027-01-01', 'that says when');
  assert.equal(remindIn('get their size, remind them every three days')?.days, 3);
});

const ask = (a: Partial<Ask> & Pick<Ask, 'kind'>): Ask => ({ id: 'a1', title: 'It', question: 'Your it', ...a });
test('an answer that cannot be is said, one that is odd is asked about once, and then taken with the reason', () => {
  const say = (a: Ask, raw: string, o: Partial<Parameters<typeof checkAnswer>[2]> = {}) => {
    const x = checkAnswer(a, raw, { today: TODAY, ...o });
    return x.ok ? (x.look !== undefined ? `look ${x.value}` : `ok ${x.value}`) : 'sure' in x ? 'sure' : 'no';
  };
  const ends = ask({ kind: 'date', day: 'ends' });
  assert.deepEqual(
    [say(ends, '2028-03-14'), say(ends, '2026-03-14'), say(ends, '2026-03-14', { sure: true }), say(ends, 'soon'), say(ends, '31/02/2027')],
    ['ok 2028-03-14', 'sure', 'look 2026-03-14', 'no', 'no'],
  );
  assert.deepEqual(
    [say(ask({ kind: 'date', day: 'born' }), '1994-05-02'), say(ask({ kind: 'date', day: 'born' }), '2027-05-02')],
    ['ok 1994-05-02', 'no'],
  );
  assert.deepEqual([say(ask({ kind: 'email' }), 'a@b.example'), say(ask({ kind: 'email' }), 'a@b')], ['ok a@b.example', 'no']);
  assert.equal(say(ask({ kind: 'phone' }), '12'), 'no');
  assert.deepEqual([say(ask({ kind: 'number' }), '12'), say(ask({ kind: 'number' }), 'a dozen or so')], ['ok 12', 'no']);
  const size = ask({ kind: 'choice', choices: ['S', 'M', 'L'] });
  assert.deepEqual([say(size, 'M'), say(size, 'XS'), say({ ...size, other: true }, 'XS')], ['ok M', 'no', 'ok XS']);
  assert.equal(say(ask({ kind: 'long', none: true }), 'no'), 'ok None');
  assert.equal(say(ask({ kind: 'text' }), '   '), 'no');
});

const CERT: readonly Ask[] = [
  { id: 'a1', title: 'Size', question: 'Your size', kind: 'choice', choices: ['S', 'M', 'L'], column: 'Size' },
  { id: 'a2', title: 'Certificate', question: 'A photo of your certificate', kind: 'file', column: 'Certificate' },
  { id: 'a3', title: 'Until', question: 'When does your certificate run out?', kind: 'date', day: 'ends', on: 'a2', column: 'Until' },
];
const row = (r: string, label: string, v: Partial<Record<'Email' | 'Size' | 'Certificate' | 'Until', string>>): RowHere =>
  ({ row: r, label, values: { Email: '', Size: '', Certificate: '', Until: '', ...v } }) as unknown as RowHere;
const people = (rows: readonly RowHere[]) => peopleOf(rows, CERT, { today: TODAY, email: 'Email', idOf: (r) => `p_${r[0]!}` });

test('each is asked only for what is missing, and a paper that has run out is missing too', () => {
  const p = people([
    row('1', 'Asha', { Email: 'a@x.example', Size: 'M', Certificate: 'Yes', Until: '2029-01-01' }),
    row('2', 'Ben', { Email: 'b@x.example', Size: 'M' }),
    row('3', 'Cleo', { Email: 'c@x.example', Size: 'S', Certificate: 'Yes', Until: '2026-11-01' }),
    row('4', 'Dev', { Certificate: 'Yes', Until: '2029-01-01' }),
  ]);
  assert.deepEqual(
    p.map((x) => [x.label, x.email, x.pieces.map((y) => y.ask).join()]),
    [
      ['Ben', 'b@x.example', 'a2,a3'],
      ['Cleo', 'c@x.example', 'a2,a3'],
      ['Dev', undefined, 'a1'],
    ],
  );
  assert.equal(leftWords(p[0]!, CERT), 'give us a photo of your certificate', 'the last day is read off the photo');
  const sent: Person = { ...p[0]!, answers: { a2: { at: '', files: [{ sourceId: 's', name: 'x.pdf' }] } } };
  assert.equal(leftWords(sent, CERT), 'give us the day your certificate runs out');
  assert.equal(nextPiece(sent)!.id, 'a3');
});

test('a letter names what is missing and the way to their page, and the reminder says that the rest is kept', () => {
  const first = letterTo({ asks: CERT, sender: 'Riverside Fair', hello: 'Hello {Name},', until: '2027-01-01', purpose: 'the summer fair' });
  assert.match(
    first.body,
    /^Hello \{Name\},\n\nCould you \{Still missing\} for the summer fair\? We need it by 1 January\.\n\n\{Their page\}/,
  );
  assert.match(first.body, /You need no account/);
  assert.match(
    letterTo({ asks: CERT, sender: 'X', again: true }).body,
    /could you still \{Still missing\}\?[\s\S]*What you gave us already is kept/,
  );
});

test('something given and something told are asked for in words that fit both', () => {
  const said = (questions: readonly [string, Ask['kind']][]) => {
    const asks = questions.map(([question, kind], i): Ask => ({ id: `a${i + 1}`, title: `T${i}`, question, kind }));
    const p: Person = { id: 'p', label: 'P', rows: [], pieces: asks.map((a) => ({ id: a.id, ask: a.id, rows: [] })), answers: {} };
    return leftWords(p, asks);
  };
  assert.equal(
    said([
      ['Your shoe size', 'number'],
      ['Can you come on Saturday?', 'yes_no'],
      ['Which evening suits you?', 'choice'],
    ]),
    'give us your shoe size, and tell us whether you can come on Saturday and which evening suits you',
  );
  assert.equal(said([['What do you want for lunch?', 'text']]), 'tell us what you want for lunch');
  assert.equal(said([['How many people are you bringing?', 'number']]), 'tell us how many people you are bringing');
  assert.equal(said([['How did you hear about us?', 'long']]), 'give us your answer to “How did you hear about us”');
});

test('what cannot be given takes with it what stands on it, and is one thing to look at', () => {
  const [ben] = people([row('2', 'Ben', { Size: 'M' })]);
  const p: Person = {
    ...ben!,
    answers: { a2: { at: '', cannot: 'The course is in March' }, a3: { at: '', cannot: 'The course is in March' } },
  };
  assert.deepEqual(
    restsOn(p, 'a2', CERT).map((x) => x.id),
    ['a3'],
  );
  assert.deepEqual([toLook(p, 'a2', CERT), toLook(p, 'a3', CERT), standing(p), countOf([p], CERT).look], [true, false, 'done', 1]);
  const seen: Person = { ...p, answers: { ...p.answers, a2: { ...p.answers['a2']!, by: 'me' } } };
  assert.equal(countOf([seen], CERT).look, 0);
});

test('on 2,000 made-up askings everybody stands in one place, the parts add up, and nobody is asked for what they gave', () => {
  let seed = 20261227;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 2000; k++) {
    const rows = Array.from({ length: 1 + Math.floor(rnd() * 9) }, (_x, i) =>
      row(`${i}`, `P${Math.floor(rnd() * 6)}`, {
        ...(rnd() < 0.8 ? { Email: `m${Math.floor(rnd() * 6)}@x.example` } : {}),
        ...(rnd() < 0.4 ? { Size: 'M' } : {}),
        ...(rnd() < 0.4 ? { Certificate: 'Yes' } : {}),
        ...(rnd() < 0.4 ? { Until: rnd() < 0.5 ? '2029-01-01' : '2026-01-01' } : {}),
      }),
    );
    const ps = people(rows).map((p): Person => {
      const answers: Record<string, Answer> = {};
      for (const x of p.pieces)
        if (rnd() < 0.5) {
          const r = rnd();
          answers[x.id] = {
            at: '',
            ...(r < 0.15 ? { cannot: '' } : { value: 'v' }),
            ...(r > 0.85 ? { look: 'odd' } : {}),
            ...(rnd() < 0.2 ? { by: 'me' } : {}),
          };
        }
      return { ...p, answers, ...(rnd() < 0.1 ? { off: { at: '' } } : {}), ...(rnd() < 0.3 ? { opened: 'x' } : {}) };
    });
    // every row that lacks something is somebody's, once for each thing
    const pieces = ps.flatMap((p) => p.pieces.flatMap((x) => x.rows.map((r) => `${x.ask}/${r}`)));
    assert.equal(new Set(pieces).size, pieces.length, 'nothing is asked for twice');
    for (const r of rows) {
      const v = r.values as unknown as Record<string, string>;
      assert.equal(pieces.includes(`a1/${r.row}`), v['Size'] === '', 'the size is asked for where it is missing, and only there');
      if (v['Certificate'] === '') assert.ok(pieces.includes(`a2/${r.row}`));
    }
    const c = countOf(ps, CERT);
    assert.equal(c.done + c.some + c.opened + c.waiting + c.off, c.people);
    assert.equal(c.people, ps.length);
    for (const a of c.asks) assert.ok(a.in + a.look + a.cannot <= a.of);
    for (const p of ps) {
      const n = nextPiece(p);
      if (n !== undefined) assert.equal(stateOf(p, n.id), 'missing');
      else assert.ok(p.pieces.every((x) => p.answers[x.id] !== undefined));
      const left = leftWords(p, CERT);
      if (p.pieces.filter((x) => x.ask === 'a1').every((x) => p.answers[x.id] !== undefined)) assert.ok(!left.includes('size'), left);
      if (p.pieces.every((x) => p.answers[x.id] !== undefined)) assert.equal(left, '');
    }
  }
});

test('asks that come from outside are held against the rules, and the gaps of a list are found', () => {
  assert.equal(checkAsks(CERT), undefined);
  assert.match(checkAsks([])!, /at least one/);
  assert.match(checkAsks([ask({ kind: 'choice', choices: ['A', 'a'] })])!, /different choices/);
  assert.match(checkAsks([{ ...CERT[2]! }])!, /the file/);
  assert.match(checkAsks([ask({ kind: 'text' }), { ...ask({ kind: 'text' }), id: 'a2' }])!, /same name/);
  assert.deepEqual(
    gapsOf(ws.datasets.find((d) => d.label === 'Volunteers')!).map((f) => f.header),
    ['Phone', 'T-shirt', 'Emergency contact', 'First aid until'],
  );
});

test('taken together: sums, how many of each, and nothing that somebody has yet to look at', () => {
  const asks: readonly Ask[] = [
    { id: 'a1', title: 'Coming', question: 'How many are coming?', kind: 'number' },
    { id: 'a2', title: 'Size', question: 'Your size', kind: 'choice', choices: ['S', 'M', 'L'], other: true },
    { id: 'a3', title: 'Email', question: 'Your email', kind: 'email' },
    { id: 'a4', title: 'Food', question: 'Any allergies?', kind: 'text', none: true },
    { id: 'a5', title: 'Marks', question: 'How was it?', kind: 'choice', choices: ['1', '2', '3', '4', '5'] },
  ];
  const say = (i: number, v: readonly (string | undefined)[], look?: string): Person => ({
    id: `p${i}`,
    label: `P${i}`,
    rows: [],
    pieces: asks.map((a) => ({ id: a.id, ask: a.id, rows: [] })),
    answers: Object.fromEntries(
      asks.flatMap((a, k) =>
        v[k] === undefined ? [] : [[a.id, { at: '', value: v[k]!, ...(k === 0 && look !== undefined ? { look } : {}) }]],
      ),
    ),
  });
  const ps = [
    say(1, ['2', 'M', 'a@x.example', 'None', '5']),
    say(2, ['3', 'M', 'b@x.example', 'nuts', '4']),
    say(3, ['400', 'XXL', 'A@x.example', 'Nuts', '4'], 'Far from the others'),
    say(4, ['1', 'S', 'd@x.example', 'None', undefined]),
  ];
  const t = tallyOf(ps, asks);
  assert.deepEqual(t[0], { ask: 'a1', n: 3, look: 1, sum: 6, mean: 2 });
  assert.deepEqual(t[1]!.bars, [
    { label: 'S', count: 1 },
    { label: 'M', count: 2 },
    { label: 'L', count: 0 },
    { label: 'XXL', count: 1 },
  ]);
  assert.deepEqual(t[2]!.bars, [
    { label: 'None', count: 2 },
    { label: 'nuts', count: 2 },
  ]);
  assert.deepEqual([t[3]!.ask, t[3]!.mean, t[3]!.n], ['a5', 4.333333, 3]);
  assert.equal(t.length, 4, 'addresses are nobody’s picture');
  assert.equal(twiceIn(ps, asks), 1);
});

test('several of the choices: in the order they were asked in, none is an answer, and nothing else counts (ADR 0151)', () => {
  const days = ask({ kind: 'choice', choices: ['Mon', 'Tue', 'Wed', 'Thu'], many: true, none: true });
  const say = (v: string) => checkAnswer(days, v, { today: '2026-12-28' });
  assert.deepEqual(say('Wed, mon'), { ok: true, value: 'Mon, Wed' });
  assert.deepEqual(say('none'), { ok: true, value: 'None' });
  assert.deepEqual(say(''), { ok: false, problem: 'Tap one or more, or “None of these”' });
  assert.equal(say('Mon, Someday').ok, false);
  assert.equal(checkAsks([days]), undefined);
  const said = (i: number, value: string): Person => ({
    id: `p${i}`,
    label: `P${i}`,
    rows: [],
    pieces: [{ id: days.id, ask: days.id, rows: [] }],
    answers: { [days.id]: { at: '', value } },
  });
  const t = tallyOf([said(1, 'Mon, Wed'), said(2, 'Wed'), said(3, 'None')], [days]);
  assert.deepEqual(
    t[0]!.bars!.filter((b) => b.count > 0),
    [
      { label: 'Mon', count: 1 },
      { label: 'Wed', count: 2 },
      { label: 'None', count: 1 },
    ],
  );
});
