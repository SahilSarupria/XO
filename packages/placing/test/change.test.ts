/** ADR 0150 — what is said about a plan that stands, in the words people use for it. A day of the week is the one in the plan. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readChange, readPlan, seeList, type PlanChange, type PlanSpec } from '../src/index.js';
import { cafe, event, TODAY } from './worlds.js';
import said from './changes.json' with { type: 'json' };

const about = (say: string, ws = cafe) => {
  const spec = readPlan(say, ws, { today: TODAY })!.spec;
  const list = seeList(ws.datasets[0]!, TODAY);
  return (t: string) => readChange(t, spec, { today: TODAY, units: list.names, facts: list.facts }, TODAY);
};
const rota = about("Make next week's rota for the team, early and late, two people on each shift");
const seats = about('Seat the guests at tables of 8, families together', event);
const kinds = (say: (t: string) => ReturnType<typeof readChange>, all: Record<string, string>) => {
  for (const [t, kind] of Object.entries(all)) assert.equal(say(t)?.change.kind ?? '-', kind, t);
};
const only = <K extends PlanChange['kind']>(r: ReturnType<typeof readChange>, kind: K): Extract<PlanChange, { kind: K }> => {
  assert.equal(r?.change.kind, kind);
  return r!.change as Extract<PlanChange, { kind: K }>;
};

test('what people say of a rota is one of a few things', () =>
  kinds(rota, {
    'Ben is ill on Thursday': 'rules',
    "Cleo has the flu, she won't be in on Wednesday": 'rules',
    "Dev's holiday is from 6 to 8 January": 'rules',
    'Swap Asha and Cleo on Friday': 'move',
    'what if Ben and Cleo switch their Mondays': 'move',
    'Could Ines cover for Hugo on Friday?': 'move',
    'Put Dev on Friday instead of Asha': 'move',
    'take Elin off Saturday': 'move',
    'three on Saturday': 'rules',
    'we need an extra pair of hands on Friday evening': 'more',
    'Give Asha one shift less': 'share',
    'Take Finn out of the plan': 'people',
    'closed on Wednesday': 'rules',
    "Who's free on Saturday early?": 'who',
    "who could take Ben's shift?": 'who',
    'Who is on on Friday late?': 'on',
    'how many shifts does Dev have?': 'about',
    'Is everybody getting the same number?': 'fair',
    'Shorten the early shift to 2pm': 'hours',
    'start on Tuesday instead': 'span',
    'make it two weeks': 'span',
    'get a different version': 'another',
    'fill the gap on Tuesday': 'mend',
    'do it again for the week of 18 January': 'again',
    'The same again for the week after': 'again',
    'send it to everyone': 'send',
    'email the new version to those affected': 'send',
    'ask them when they can work': 'ask',
    undo: 'undo',
  }));
test('and of a seating', () =>
  kinds(seats, {
    'one more table please': 'groups',
    'use 7 tables': 'groups',
    "Asha Ward isn't coming": 'people',
    'Move Asha to Table 3': 'move',
    'vegetarians at table 2': 'rules',
    'mix the companies': 'rules',
    '10 per table': 'rules',
    'swap Cleo and Dev': 'move',
  }));
test('it is read to the end: who, when, and how many', () => {
  const ill = only(rota('Ben is ill on Thursday'), 'rules');
  assert.deepEqual([ill.away, ill.rules[0]!.kind === 'not' ? ill.rules[0]!.where : undefined], [['Ben Rao'], { dates: ['2027-01-07'] }]);
  // "never" is every week; "on Thursday" is the one in the plan
  const never = only(rota('Gita never works evenings'), 'rules');
  assert.deepEqual(never.rules[0]!.kind === 'not' ? never.rules[0]!.where : undefined, { rows: ['Late'] });
  assert.deepEqual(only(rota('Put Dev on Friday instead of Asha'), 'move').move, {
    in: 'Dev Shah',
    out: 'Asha Ward',
    where: { dates: ['2027-01-08'] },
  });
  assert.deepEqual(only(rota('we need an extra pair of hands on Friday evening'), 'more'), {
    kind: 'more',
    n: 1,
    where: { rows: ['Late'], dates: ['2027-01-08'] },
  });
  assert.deepEqual(only(rota('Shorten the early shift to 2pm'), 'hours'), { kind: 'hours', part: 'Early', to: 840 });
  assert.deepEqual(only(rota('do it again for the week of 18 January'), 'again'), { kind: 'again', from: '2027-01-18', to: '2027-01-24' });
  assert.deepEqual(only(rota('make it three people on the late shift'), 'rules').needs, [{ n: 3, part: 'Late' }]);
  assert.deepEqual(only(seats('one more table please'), 'groups'), { kind: 'groups', by: 1 });
  assert.equal(only(seats('10 per table'), 'rules').size, 10);
});
test('somebody who is not on the list is said back, and what is no change is none', () => {
  const zara = rota("Zara can't do Monday")!;
  assert.deepEqual([[...zara.unknown], only(zara, 'rules').rules.length], [['Zara'], 0]);
  for (const t of [
    'one more thing',
    'what about the kitchen',
    'thanks',
    'What did we sell last week?',
    "don't put Elin on two lates in a row",
    'write an email to the supplier about the delay',
  ])
    assert.equal(rota(t), undefined, t);
});
test('a plan that shares things out: a number is how many somebody gets', () => {
  const s: PlanSpec = {
    kind: 'share',
    name: 'Who does what',
    who: { where: [] },
    places: { where: [], names: ['Asha', 'Ben'] },
    free: [],
    rules: [],
  };
  const c = {
    today: TODAY,
    units: [{ id: 'j1', label: 'J-101' }],
    facts: [],
    places: [
      { id: 'na', label: 'Asha' },
      { id: 'nb', label: 'Ben' },
    ],
  };
  assert.equal(only(readChange('nobody more than 8', s, c, TODAY), 'rules').size, 8);
  assert.deepEqual(only(readChange('Ben is away', s, c, TODAY), 'people').out, ['nb']);
  assert.deepEqual(only(readChange('give J-101 to Ben', s, c, TODAY), 'move').move, { in: 'j1', where: { cols: ['Ben'] } });
});

test('every sentence people were heard to say of a plan is still read as it was', () => {
  const sat = about("Make next week's rota for the team, early and late, two people on each shift, Monday to Saturday");
  for (const { of, say, read } of said) {
    const r = (of === 'seating' ? seats : sat)(say);
    let got = '-';
    if (r !== undefined) {
      const { kind, ...rest } = r.change as Record<string, unknown> & { kind: string };
      const c = Object.fromEntries(
        Object.entries(rest)
          .map(([k, v]) => [k, k === 'rules' ? (v as { id: string }[]).map(({ id: _id, ...x }) => x) : v] as const)
          .filter(([, v]) => !Array.isArray(v) || v.length > 0),
      );
      got = `${kind} ${JSON.stringify(c)}${r.unknown.length > 0 ? ` unknown ${r.unknown}` : ''}${r.doubts.length > 0 ? ` not used ${r.doubts}` : ''}`;
    }
    assert.equal(got, read, say);
  }
  assert.ok(said.filter((x) => x.read === '-').length <= 26, 'little is left alone');
});
test('a word that turns the meaning round is not read over', () => {
  // each of these was once taken for its opposite, or for something of the whole week
  for (const t of ['nobody should have both shifts on the same day', 'late finishes at 10 on Friday']) assert.equal(rota(t), undefined, t);
  assert.equal(only(rota('Asha prefers Saturday off'), 'rules').rules[0]!.kind, 'not');
  assert.deepEqual(only(rota('no more than 2 on Friday'), 'rules').rules, [], 'said of Friday, not of everybody’s week');
  assert.equal(only(rota('the same again next week'), 'again').from, undefined, 'next week is the plan that stands');
});
