/** Made-up businesses: data, a document written from it, and the same data a month later, with what each figure should say then. */
import type { Source } from '../src/index.js';

export function dice(seed: number) {
  let k = (seed * 2654435761) % 2147483647 || 7;
  const r = () => (k = (k * 48271) % 2147483647) / 2147483647;
  return {
    r,
    int: (a: number, b: number) => a + Math.floor(r() * (b - a + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!,
  };
}
type Dice = ReturnType<typeof dice>;
type Row = Record<string, string | number>;
interface Kind {
  readonly file: string;
  readonly sheet: string;
  /** Column of names, of groups, of money or a measure, of days. */
  readonly name: string;
  readonly names: readonly string[];
  readonly group: string;
  readonly groups: readonly string[];
  readonly measure: string;
  readonly money: boolean;
  /** What a person calls the measure, which is not always the heading. */
  readonly called: readonly string[];
  readonly day: string;
  readonly things: string;
  readonly high: number;
}
const N = (p: string, n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `${p} ${['Asha', 'Birla', 'Chitra', 'Dev', 'Esha', 'Farid', 'Gita', 'Hari', 'Ila', 'Jay', 'Kiran', 'Leela', 'Mohan', 'Nila', 'Om', 'Priya', 'Qadir', 'Rhea', 'Sahil', 'Tara', 'Uma', 'Vikram', 'Wren', 'Xena', 'Yash', 'Zoya'][i % 26]}${i >= 26 ? ` ${Math.floor(i / 26) + 1}` : ''}`,
  );
export const KINDS: readonly Kind[] = [
  {
    file: 'sales.xlsx',
    sheet: 'Sales',
    name: 'Customer',
    names: N('Customer', 40),
    group: 'Region',
    groups: ['North', 'South', 'East', 'West'],
    measure: 'Amount',
    money: true,
    called: ['amount', 'sales'],
    day: 'Date',
    things: 'sales',
    high: 90_000,
  },
  {
    file: 'donations.csv',
    sheet: '',
    name: 'Donor',
    names: N('Donor', 60),
    group: 'Programme',
    groups: ['School meals', 'Clean water', 'Scholarships'],
    measure: 'Gift',
    money: true,
    called: ['gifts', 'gift total'],
    day: 'Received',
    things: 'donations',
    high: 25_000,
  },
  {
    file: 'patients seen.xlsx',
    sheet: 'Visits',
    name: 'Doctor',
    names: N('Dr', 12),
    group: 'Clinic',
    groups: ['Andheri', 'Bandra', 'Thane'],
    measure: 'Patients',
    money: false,
    called: ['patients'],
    day: 'Day',
    things: 'visits',
    high: 45,
  },
  {
    file: 'site hours.xlsx',
    sheet: 'Hours',
    name: 'Worker',
    names: N('Worker', 30),
    group: 'Site',
    groups: ['Harbour road', 'Mill lane', 'Station yard', 'Old depot'],
    measure: 'Hours',
    money: false,
    called: ['hours', 'hours worked'],
    day: 'Date',
    things: 'shifts',
    high: 12,
  },
  {
    file: 'class marks.xlsx',
    sheet: 'Marks',
    name: 'Student',
    names: N('Student', 50),
    group: 'Class',
    groups: ['Class 8', 'Class 9', 'Class 10'],
    measure: 'Score',
    money: false,
    called: ['score', 'marks'],
    day: 'Test date',
    things: 'marks',
    high: 100,
  },
  {
    file: 'stock.csv',
    sheet: '',
    name: 'Item',
    names: N('Item', 80),
    group: 'Warehouse',
    groups: ['Pune', 'Nagpur', 'Surat'],
    measure: 'Units',
    money: false,
    called: ['units', 'units in stock'],
    day: 'Counted',
    things: 'items',
    high: 4000,
  },
  {
    file: 'event costs.xlsx',
    sheet: 'Costs',
    name: 'Supplier',
    names: N('Supplier', 25),
    group: 'Event',
    groups: ['Kapoor wedding', 'Mehta wedding', 'Annual day'],
    measure: 'Cost',
    money: true,
    called: ['cost', 'costs', 'spend'],
    day: 'Paid on',
    things: 'costs',
    high: 60_000,
  },
  {
    file: 'tickets.xlsx',
    sheet: 'Tickets',
    name: 'Agent',
    names: N('Agent', 15),
    group: 'Status',
    groups: ['Open', 'Waiting', 'Solved'],
    measure: 'Minutes',
    money: false,
    called: ['minutes', 'minutes spent'],
    day: 'Opened',
    things: 'tickets',
    high: 240,
  },
];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const isoDay = (d: Dice, months: readonly number[]) =>
  `2026-${String(d.pick(months)).padStart(2, '0')}-${String(d.int(1, 28)).padStart(2, '0')}`;
const rowOf = (k: Kind, d: Dice, months: readonly number[]): Row => ({
  [k.name]: d.pick(k.names),
  [k.group]: d.pick(k.groups),
  [k.day]: isoDay(d, months),
  [k.measure]: k.money ? d.int(400, k.high * 100) / 100 : d.int(1, k.high),
});
export const asSource = (k: Kind, rows: readonly Row[], order?: readonly string[]): Source => {
  const heads = order ?? [k.name, k.group, k.day, k.measure];
  return {
    key: k.file,
    name: k.file,
    tables: [{ ...(k.sheet !== '' ? { name: k.sheet } : {}), rows: [heads, ...rows.map((r) => heads.map((h) => String(r[h])))] }],
  };
};
export type How = 'indian' | 'western';
const written = (n: number, money: boolean, how: How, decimals: number, d: Dice): { raw: string; v: number } => {
  const lakh = how === 'indian' && money && n >= 1e5 && d.r() < 0.15;
  const v = lakh ? Math.round(n / 1e4) * 1e4 : Number(n.toFixed(decimals));
  const body = lakh
    ? `${(v / 1e5).toFixed(1)} lakh`
    : v.toLocaleString(how === 'indian' ? 'en-IN' : 'en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return { raw: money ? (how === 'indian' ? (d.r() < 0.5 ? `₹${body}` : `Rs. ${body}`) : `$${body}`) : body, v };
};
export interface Told {
  /** What the document says there. */
  readonly raw: string;
  /** What it should say for a version of the data; undefined for a figure that came from nowhere in the data. */
  readonly of?: (rows: readonly Row[]) => number | undefined;
}
export interface Made {
  readonly text: string;
  readonly told: readonly Told[];
  readonly before: readonly Source[];
  readonly after: readonly Source[];
  readonly rowsAfter: readonly Row[];
}
/** One document. `told` holds its figures in the order they stand in the text. */
export function makeOne(seed: number): Made {
  const d = dice(seed);
  const k = KINDS[seed % KINDS.length]!;
  const how: How = d.r() < 0.6 ? 'indian' : 'western';
  const rows = Array.from({ length: d.int(20, 300) }, () => rowOf(k, d, [9, 10, 11]));
  const num = (r: Row) => Number(r[k.measure]);
  const sum = (rs: readonly Row[], f: (r: Row) => boolean = () => true) => rs.filter(f).reduce((n, r) => n + num(r), 0);
  const some = (rs: readonly Row[], f: (r: Row) => boolean) => rs.some(f);
  const told: Told[] = [];
  const decimals = k.money ? d.pick([0, 0, 2]) : 0;
  const fig = (n: number, of: Told['of'], dec = decimals, money = k.money) => {
    const w = written(n, money, how, dec, d);
    told.push({ raw: w.raw, ...(of !== undefined ? { of } : {}) });
    return w.raw;
  };
  const pct = (n: number, of: Told['of']) => {
    const raw = `${n.toFixed(d.pick([0, 1]))}%`;
    told.push({ raw, ...(of !== undefined ? { of } : {}) });
    return raw;
  };
  const called = () => d.pick(k.called);
  const lines: string[] = [`# ${k.things.charAt(0).toUpperCase() + k.things.slice(1)} report`, ''];
  const say: (() => string)[] = [
    () => `Total ${called()} came to ${fig(sum(rows), (r) => sum(r))}.`,
    () => {
      const g = d.pick(k.groups);
      return d.pick([
        () =>
          `${g} accounts for ${fig(
            sum(rows, (r) => r[k.group] === g),
            (x) => sum(x, (r) => r[k.group] === g),
          )} of ${called()}.`,
        () =>
          `In ${g} the ${called()} added up to ${fig(
            sum(rows, (r) => r[k.group] === g),
            (x) => sum(x, (r) => r[k.group] === g),
          )}.`,
        () =>
          `${g}: ${fig(
            sum(rows, (r) => r[k.group] === g),
            (x) => sum(x, (r) => r[k.group] === g),
          )} (${called()}).`,
      ])();
    },
    () => {
      const m = d.pick([9, 10, 11]);
      const f = (r: Row) => String(r[k.day]).startsWith(`2026-${String(m).padStart(2, '0')}`);
      return `In ${MONTH[m - 1]} the ${called()} came to ${fig(sum(rows, f), (x) => sum(x, f))}.`;
    },
    () => {
      const g = d.pick(k.groups);
      const m = d.pick([9, 10, 11]);
      const f = (r: Row) => r[k.group] === g && String(r[k.day]).startsWith(`2026-${String(m).padStart(2, '0')}`);
      return some(rows, f) ? `${g} reached ${fig(sum(rows, f), (x) => sum(x, f))} in ${MONTH[m - 1]} (${called()}).` : '';
    },
    () => {
      const g = d.pick(k.groups);
      return `${g} makes up ${pct((sum(rows, (r) => r[k.group] === g) / sum(rows)) * 100, (x) => (sum(x, (r) => r[k.group] === g) / sum(x)) * 100)} of all ${called()}.`;
    },
    () => `The list holds ${fig(rows.length, (x) => x.length, 0, false)} ${k.things}.`,
    () => {
      const g = d.pick(k.groups);
      const f = (r: Row) => r[k.group] === g;
      return some(rows, f)
        ? `${rows.filter(f).length > 0 ? fig(rows.filter(f).length, (x) => x.filter(f).length, 0, false) : ''} ${k.things} were in ${g}.`
        : '';
    },
    () => {
      const best = rows.reduce((a, b) => (num(b) > num(a) ? b : a));
      return `The highest ${called()} was ${fig(num(best), (x) => Math.max(...x.map(num)), k.money ? 2 : 0)}, from ${best[k.name]}.`;
    },
    () => `On average each came to ${fig(sum(rows) / rows.length, (x) => sum(x) / x.length, k.money ? 2 : 1)} (${called()}).`,
    // came from nowhere in the data
    () => `We expect about ${fig(d.int(20, 900) * 100, undefined, 0)} next quarter.`,
    () => `The team of ${told.push({ raw: String(d.int(3, 40)) }) > 0 ? told.at(-1)!.raw : ''} people meets on Mondays.`,
    () => `Our office at ${told.push({ raw: String(d.int(11, 499)) }) > 0 ? told.at(-1)!.raw : ''} Park Street stays open.`,
    () => `Prices rose by ${pct(d.int(2, 30), undefined)} last year.`,
    () => `The hall costs ${fig(d.int(10, 200) * 500, undefined, 0, true)} a day.`,
  ];
  for (let i = 0; i < d.int(5, 11); i++) {
    const s = d.pick(say)();
    if (s !== '') lines.push(s, '');
  }
  if (d.r() < 0.6) {
    lines.push(`## By ${k.group.toLowerCase()}`, '', `| ${k.group} | ${k.measure} |`, '| --- | --- |');
    for (const g of k.groups)
      lines.push(
        `| ${g} | ${fig(
          sum(rows, (r) => r[k.group] === g),
          (x) => sum(x, (r) => r[k.group] === g),
        )} |`,
      );
    lines.push(`| Total | ${fig(sum(rows), (r) => sum(r))} |`, '');
  }
  // a month later: some rows corrected, some added, some gone; now and then the columns stand in another order
  const later = rows.map((r) => (d.r() < 0.06 ? { ...r, ...rowOf(k, d, [9, 10, 11]) } : r)).filter(() => d.r() > 0.02);
  const more = [...later, ...Array.from({ length: d.int(0, 12) }, () => rowOf(k, d, [10, 11, 12]))];
  const same = d.r() < 0.25;
  const rowsAfter = same ? rows : more;
  const other = KINDS.filter((x) => x !== k).slice(0, 3);
  const others = other.map((x) =>
    asSource(
      x,
      Array.from({ length: 80 }, () => rowOf(x, d, [9, 10, 11])),
    ),
  );
  const heads = d.r() < 0.3 ? [k.day, k.measure, k.group, k.name] : undefined;
  return {
    text: lines.join('\n'),
    told,
    before: [asSource(k, rows), ...others],
    after: [asSource(k, rowsAfter, heads), ...others],
    rowsAfter,
  };
}
