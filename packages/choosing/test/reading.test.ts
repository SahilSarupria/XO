import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  aligned,
  applied,
  aspectOf,
  bestWords,
  choiceIn,
  costOf,
  keyOf,
  optionOf,
  plain,
  readChanges,
  readChoice,
  type Change,
  type Choice,
} from '../src/index.js';

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8')) as T;
const today = '2026-12-28';

test('options come out of tables, lists, mails and sentences as they were written, and nothing is filled in', () => {
  type Told = { text: string; options: { name: string; costs: string[]; tax?: 'in' | 'out'; says: Record<string, string> }[] };
  const wrong: string[] = [];
  for (const { text, options } of read<Told[]>('./options.json')) {
    const found = choiceIn(text, { today })?.found;
    const at = text.trim().slice(0, 60).replace(/\n/g, ' / ');
    if (found === undefined) {
      wrong.push(`${at}: no options`);
      continue;
    }
    const got = aligned(found.offers);
    if (got.options.length !== options.length) wrong.push(`${at}: ${got.options.map((o) => o.name).join(', ')}`);
    for (const w of options) {
      const o = got.options.find((x) => plain(x.name) === plain(w.name));
      if (o === undefined) {
        wrong.push(`${at}: no “${w.name}”`);
        continue;
      }
      const costs = (o.parts ?? [])
        .filter((p) => p.off !== true)
        .map((p) => `${p.amount}/${p.per}${p.also === undefined ? '' : `/${p.also}`}`)
        .sort();
      if (costs.join() !== [...w.costs].sort().join()) wrong.push(`${at}: ${w.name} costs ${costs.join()}, not ${w.costs.join()}`);
      if (w.tax !== undefined && !(o.parts ?? []).some((p) => p.tax === w.tax)) wrong.push(`${at}: ${w.name}, tax ${w.tax}`);
      for (const [what, value] of Object.entries(w.says)) {
        const a = got.aspects.find((x) => x.name.toLowerCase() === what.toLowerCase() || keyOf(x.name) === keyOf(what));
        const v = a === undefined ? undefined : o.values[a.id]?.v;
        const says = v === true ? 'yes' : v === false || (v === 0 && value === 'no') ? 'no' : v === undefined ? '' : String(v);
        if (says !== value && !(value === '0' && says === 'no')) wrong.push(`${at}: ${w.name}, ${what} is “${says}”, not “${value}”`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('what is said afterwards changes what was meant, and nothing else', () => {
  const words = (c: Choice, y: Change): string[] => {
    const nm = (id: string | undefined) => (id === undefined ? '' : (optionOf(c, id)?.name ?? id));
    const as = (id: string) => aspectOf(c, id)?.name ?? id;
    switch (y.kind) {
      case 'counts':
        return [`counts ${as(y.aspect)} ${y.level}`];
      case 'only':
        return [`only ${y.aspects.map(as).join(',')}`];
      case 'must':
        return [`must ${as(y.aspect)} ${y.must.op} ${String(y.must.value)}`];
      case 'need':
        return Object.entries(y.need).map(([k, v]) => `need ${k} ${String(v)}`);
      case 'value':
        return [`value ${nm(y.option)} ${as(y.aspect)} ${String(y.value?.v ?? y.value?.like)}`];
      case 'price':
        return [`price ${nm(y.option)} ${y.amount}`];
      case 'tax':
        return [`tax ${nm(y.option)} ${y.tax}`];
      case 'add':
        return [`add ${y.name}`];
      case 'aside':
      case 'back':
        return [`${y.kind} ${y.options.map(nm).join(',')}`];
      case 'aspect':
        return [`aspect ${y.name}`];
      case 'rather':
        return [`rather ${nm(y.win)} ${nm(y.lose)}`];
      case 'take':
        return [`take ${nm(y.option)}`];
      case 'look':
        return [`look ${y.on}`];
      case 'between':
        return [`between ${nm(y.a)} ${nm(y.b)}`.trim()];
      case 'best':
        return [`best ${as(y.aspect)} ${y.way}`];
      case 'part':
        return [`part ${nm(y.option)} ${y.off}`];
      case 'order':
        return [`order ${as(y.more)} ${as(y.less)}`];
      case 'why':
      case 'cost':
      case 'write':
        return [`${y.kind} ${nm(y.option)}`.trim()];
      default:
        return [y.kind];
    }
  };
  const wrong: string[] = [];
  let nothing = 0;
  let all = 0;
  for (const { text, said } of read<{ text: string; said: [string, string][] }[]>('./said.json')) {
    const c = readChoice(text, { today })?.choice;
    assert.ok(c, text.slice(0, 60));
    for (const [say, want] of said) {
      all += 1;
      const got = readChanges(say, c, { today }).changes.flatMap((y) => words(c, y));
      if (want.split('|').some((w) => w.split('; ').sort().join() === [...got].sort().join())) continue;
      if (got.length === 0) nothing += 1;
      else wrong.push(`${say}: ${got.join('; ')}, not ${want}`);
    }
  }
  assert.deepEqual(wrong, [], 'nothing is changed that was not meant');
  assert.ok(nothing <= 1, `${nothing} of ${all} not understood, and said so`);
});

test('a choice is seen where one is asked for, and nowhere else', () => {
  const { yes, no } = read<{ yes: string[]; no: string[] }>('./asked.json');
  assert.deepEqual(
    yes.filter((t) => choiceIn(t, { today }) === undefined),
    [],
  );
  assert.deepEqual(
    no.filter((t) => choiceIn(t, { today }) !== undefined),
    [],
  );
});

test('a price in percent needs the money it is a percentage of, and a number a month is counted for every month', () => {
  const text = [
    'Which one is cheaper for us? We take about £5,000 a month in 250 payments.',
    'Payly: 1.4% + 20p per payment, no monthly fee, paid out next day',
    'Cashwise: 1.1% + 10p per payment, £15 a month, paid out after 3 days',
  ].join('\n');
  const c = readChoice(text, { today })!.choice;
  const sums = Object.fromEntries(c.options.map((o) => [o.name, costOf(c, o)?.low]));
  assert.deepEqual(sums, { Payly: 12 * (5000 * 0.014 + 250 * 0.2), Cashwise: 12 * (5000 * 0.011 + 250 * 0.1 + 15) });
  const { sum: _sum, ...need } = c.need;
  const open = { ...c, need };
  assert.ok(
    c.options.every((o) => {
      const cost = costOf(open, o);
      return Number.isNaN(cost?.low) && cost?.lacks.some((l) => l.kind === 'need' && l.need === 'sum') === true;
    }),
    'without the money there is no sum, and it is asked for',
  );
});

test('whatever a table says is a line, a price or a name: no column is lost to one that sounds alike', () => {
  const heads: [string, string[]][] = [
    ['Design', ['good', 'poor']],
    ['Comfort', ['excellent', 'fair']],
    ['Reliability', ['high', 'medium']],
    ['Noise', ['quiet', 'loud']],
    ['Maintenance', ['low', 'high']],
    ['Download speed', ['100 Mbps', '200 Mbps']],
    ['Upload speed', ['20 Mbps', '50 Mbps']],
    ['Contract', ['12 months', '24 months']],
    ['Minimum stay', ['6 months', '3 months']],
    ['Delivery time', ['5 days', '9 days']],
    ['Setup time', ['2 days', '1 day']],
    ['Warranty', ['2 years', '3 years']],
    ['Product guarantee', ['5 years', '10 years']],
    ['Customer rating', ['4.5', '3.9']],
    ['Reviews', ['4.1', '4.8']],
    ['Capacity', ['80', '120']],
    ['Places', ['60', '90']],
    ['Size', ['40 m²', '55 m²']],
    ['Parking', ['yes', 'no']],
    ['Phone support', ['yes', 'no']],
    ['Helpline', ['no', 'yes']],
  ];
  let k = 7;
  const chance = () => (k = (k * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 400; n += 1) {
    const cols = [...heads].sort(() => chance() - 0.5).slice(0, 2 + Math.floor(chance() * 6));
    const text = [
      'Which one should we take?',
      `| Option | Price | ${cols.map(([h]) => h).join(' | ')} |`,
      `|${'---|'.repeat(cols.length + 2)}`,
      `| Alta | £300 | ${cols.map(([, v]) => v[0]).join(' | ')} |`,
      `| Bora | £260 | ${cols.map(([, v]) => v[1]).join(' | ')} |`,
    ].join('\n');
    const c = readChoice(text, { today })?.choice;
    assert.ok(c, text);
    const lines = c.aspects.filter((a) => a.id !== 'cost');
    assert.equal(lines.length, cols.length, `${text}\n${lines.map((a) => a.name).join(', ')}`);
    cols.forEach(([h, v], i) => {
      const says = c.options.map((o) => o.values[lines[i]!.id]?.said);
      assert.deepEqual(says, v, `${h}: ${lines[i]!.name}`);
    });
  }
});

test('asked for the longest, the cheapest or the nearest, each is named with its own number, and of people none comes first', () => {
  const c = readChoice(
    'Which coffee machine should we buy?\n| Machine | Price | Guarantee | Noise |\n|---|---|---|---|\n| Bellini | £1,240 | 2 years | quiet |\n| Kafmatic | £890 | 1 year | loud |\n| Orso | £1,650 | | quiet |',
    { today },
  )!.choice;
  const ask = (t: string) => {
    const x = readChanges(t, c, { today }).changes[0];
    return x?.kind === 'best' ? bestWords(c, x.aspect, x.way) : undefined;
  };
  assert.deepEqual(ask('which one has the longest guarantee?'), {
    said: 'Bellini: 2 years. Then Kafmatic, 1 year. Not said for Orso.',
    option: 'o1',
  });
  assert.deepEqual(ask('Which is the cheapest?'), { said: 'Kafmatic: £890. Then Bellini, £1,240; Orso, £1,650.', option: 'o2' });
  assert.deepEqual(ask('which is the quietest?'), { said: 'Bellini and Orso: quiet. Then Kafmatic, loud.' });
  const people = readChoice(
    'Which candidate should we hire?\n| Candidate | Experience | Notice |\n|---|---|---|\n| Mira Falk | 4 years | 1 month |\n| Jon Berg | 9 years | 3 months |',
    { today },
  )!.choice;
  const x = readChanges('who has the most experience?', people, { today }).changes[0];
  assert.ok(x?.kind === 'best');
  assert.equal(bestWords(people, x.aspect, x.way)?.said, 'Mira Falk: 4 years; Jon Berg: 9 years.');
});

test('so much a year beside so many a month is one sum', () => {
  const text = 'Which one is cheaper?\nPayly: 1.4% + 20p per payment\nCashwise: 1.1% + 10p per payment, £15 a month';
  const c = readChoice(text, { today })!.choice;
  const low = (x: Choice) => x.options.map((o) => costOf(x, o)?.low);
  const after = (...said: string[]) =>
    said.reduce((x, t) => readChanges(t, x, { today }).changes.reduce<Choice>((y, z) => applied(y, z), x), c);
  const want = [12 * 120, 12 * 95];
  assert.deepEqual(low(after('for a year', '250 payments a month', 'we take £60,000 a year')), want);
  assert.deepEqual(low(after('for a year', 'we take £5,000 a month in 250 payments')), want);
});
