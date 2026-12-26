/** Made-up work of eight different kinds, written the ways people and assistants write it, with known differences put in. */
import type { Grid } from '../src/index.js';

export function dice(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Kind = 'name' | 'ref' | 'money' | 'count' | 'day' | 'yes' | 'state' | 'percent';
interface Work {
  readonly what: string;
  readonly columns: readonly {
    readonly ours: string;
    readonly theirs: readonly string[];
    readonly kind: Kind;
    readonly of?: readonly string[];
  }[];
}
const FIRST =
  'Asha Bilal Chen Divya Elena Farhan Grace Hiro Imran Joana Kavya Liam Meera Nikhil Olga Pedro Qadir Rosa Sanjay Tara Uma Viktor Wendy Xiu Yusuf Zoya Arjun Bianca Carlos Deepa'.split(
    ' ',
  );
const LAST =
  'Anand Baker Costa Dutta Evans Fernandes Gupta Haddad Iyer Jain Khan Lopez Mehta Nair Okafor Patel Quinn Rao Silva Thomas Usman Verma Wilson Yadav Zhang'.split(
    ' ',
  );
const THING =
  'Blue Harbor Maple River Silver Sunrise Green Valley North Star Golden Lotus Crystal Spring Pine Ridge Amber Field Coral Ocean Royal Summit'.split(
    ' ',
  );
const SORT = 'Bakery Studio Traders Clinic Academy Motors Kitchen Library Garden Tailors Labs Foods'.split(' ');
export const WORK: readonly Work[] = [
  {
    what: 'people and their leave',
    columns: [
      { ours: 'Employee', theirs: ['Name', 'Employee', 'Staff member'], kind: 'name' },
      { ours: 'Days left', theirs: ['Remaining days', 'Days left', 'Balance'], kind: 'count' },
      { ours: 'Last leave', theirs: ['Last taken', 'Last leave on'], kind: 'day' },
      { ours: 'Team', theirs: ['Team', 'Department'], kind: 'state', of: ['Design', 'Support', 'Field', 'Office'] },
    ],
  },
  {
    what: 'students and marks',
    columns: [
      { ours: 'Roll no', theirs: ['Roll number', 'Roll no.', 'ID'], kind: 'ref' },
      { ours: 'Student', theirs: ['Student name', 'Name'], kind: 'name' },
      { ours: 'Marks', theirs: ['Score', 'Marks'], kind: 'count' },
      { ours: 'Passed', theirs: ['Pass?', 'Passed'], kind: 'yes' },
    ],
  },
  {
    what: 'stock',
    columns: [
      { ours: 'Item code', theirs: ['Code', 'SKU', 'Item code'], kind: 'ref' },
      { ours: 'On hand', theirs: ['Qty', 'In stock', 'On hand'], kind: 'count' },
      { ours: 'Reorder', theirs: ['Reorder?', 'Order again'], kind: 'yes' },
    ],
  },
  {
    what: 'guests',
    columns: [
      { ours: 'Guest', theirs: ['Guest', 'Name'], kind: 'name' },
      { ours: 'Seats', theirs: ['Seats', 'No. of seats', 'Party size'], kind: 'count' },
      { ours: 'Meal', theirs: ['Meal', 'Food choice'], kind: 'state', of: ['Vegetarian', 'Fish', 'Vegan', 'Any'] },
    ],
  },
  {
    what: 'tasks',
    columns: [
      { ours: 'Task id', theirs: ['ID', 'Task', 'Task #'], kind: 'ref' },
      { ours: 'Owner', theirs: ['Assigned to', 'Owner'], kind: 'name' },
      { ours: 'Due on', theirs: ['Due date', 'Due', 'Deadline'], kind: 'day' },
      { ours: 'Status', theirs: ['State', 'Status'], kind: 'state', of: ['Open', 'Done', 'Blocked', 'In review'] },
    ],
  },
  {
    what: 'rooms and rent',
    columns: [
      { ours: 'Tenant', theirs: ['Tenant', 'Tenant name'], kind: 'name' },
      { ours: 'Rent', theirs: ['Monthly rent', 'Rent (₹)'], kind: 'money' },
      { ours: 'Lease ends', theirs: ['Lease end', 'Ends on', 'Expiry'], kind: 'day' },
    ],
  },
  {
    what: 'donations',
    columns: [
      { ours: 'Donor', theirs: ['Donor', 'From'], kind: 'name' },
      { ours: 'Amount', theirs: ['Amount', 'Amt', 'Donation'], kind: 'money' },
      { ours: 'Received on', theirs: ['Date', 'Received'], kind: 'day' },
      { ours: 'Receipt sent', theirs: ['Receipt?', 'Receipt sent'], kind: 'yes' },
    ],
  },
  {
    what: 'campaign results',
    columns: [
      { ours: 'Campaign', theirs: ['Campaign', 'Campaign name'], kind: 'name' },
      { ours: 'Opened', theirs: ['Open rate', 'Opened (%)'], kind: 'percent' },
      { ours: 'Clicks', theirs: ['Clicks', 'Total clicks'], kind: 'count' },
      { ours: 'Started', theirs: ['Start date', 'Sent on'], kind: 'day' },
    ],
  },
];
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const LONG = 'January February March April May June July August September October November December'.split(' ');
const indian = (n: number) => {
  const [i, d] = n.toFixed(Number.isInteger(n) ? 0 : 2).split('.');
  const last = i!.slice(-3);
  const rest = i!.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest !== '' ? `${rest},` : ''}${last}${d !== undefined ? `.${d}` : ''}`;
};
export interface Made {
  readonly ours: Grid;
  readonly text: string;
  /** What was changed on purpose: `row|column` for a cell, `row|` for a row only one of them has. */
  readonly put: ReadonlySet<string>;
  readonly shape: string;
  readonly work: string;
}
export const SHAPES = ['markdown', 'copied from a sheet', 'csv', 'numbered list', 'list with lines under it'] as const;
export function make(seed: number): Made {
  const r = dice(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const w = WORK[seed % WORK.length]!;
  const shape = SHAPES[Math.floor(seed / WORK.length) % SHAPES.length]!;
  const n = 5 + Math.floor(r() * 40);
  const names = new Set<string>();
  while (names.size < n + 3) names.add(r() < 0.6 ? `${pick(FIRST)} ${pick(LAST)}` : `${pick(THING)} ${pick(THING)} ${pick(SORT)}`);
  const all = [...names];
  const refs = Array.from({ length: n + 3 }, (_, i) => `${pick(['A', 'KT', 'R'])}-${1000 + i * 7 + Math.floor(r() * 6)}`);
  const value = (k: Kind, i: number, of?: readonly string[]): string | number | boolean =>
    k === 'name'
      ? all[i]!
      : k === 'ref'
        ? refs[i]!
        : k === 'money'
          ? Math.round(r() * 2_000_000) / (r() < 0.3 ? 100 : 1)
          : k === 'count'
            ? Math.floor(r() * 400)
            : k === 'percent'
              ? Math.round(r() * 1000) / 10
              : k === 'yes'
                ? r() < 0.5
                : k === 'day'
                  ? new Date(Date.UTC(2026, Math.floor(r() * 12), 1 + Math.floor(r() * 28))).toISOString().slice(0, 10)
                  : pick(of!);
  const rows = Array.from({ length: n + 3 }, (_, i) => w.columns.map((c) => value(c.kind, i, c.of)));
  const plain = (k: Kind, v: string | number | boolean): string =>
    k === 'yes' ? (v === true ? 'Yes' : 'No') : k === 'percent' ? `${v}%` : `${v}`;
  const ours: Grid = {
    headers: w.columns.map((c) => c.ours),
    rows: rows.slice(0, n).map((x) => x.map((v, i) => plain(w.columns[i]!.kind, v))),
  };

  // the other result: the same rows in another order, some of them changed, missing or added
  const put = new Set<string>();
  const theirs = rows.slice(0, n).map((x) => [...x]);
  const called = (i: number) => `${rows[i]![0]}`;
  for (let i = 0; i < n; i++)
    for (let c = 1; c < w.columns.length; c++)
      if (r() < 0.04) {
        const k = w.columns[c]!.kind;
        const old = theirs[i]![c]!;
        const next =
          k === 'money'
            ? Math.round((old as number) * 0.9 + 500)
            : k === 'count'
              ? (old as number) + 1 + Math.floor(r() * 9)
              : k === 'percent'
                ? Math.round(((old as number) + 3) * 10) / 10
                : k === 'yes'
                  ? !(old as boolean)
                  : k === 'day'
                    ? new Date(Date.parse(old as string) + 9 * 86_400_000).toISOString().slice(0, 10)
                    : k === 'name'
                      ? `${pick(FIRST)} ${pick(LAST)}`
                      : pick(w.columns[c]!.of!);
        if (next === old) continue;
        theirs[i]![c] = next;
        put.add(`${called(i)}|${w.columns[c]!.ours}`);
      }
  let live = theirs.map((x, i) => ({ x, i }));
  if (r() < 0.4 && n > 6) {
    const gone = Math.floor(r() * n);
    live = live.filter((q) => q.i !== gone);
    for (const c of w.columns) put.delete(`${called(gone)}|${c.ours}`);
    put.add(`${called(gone)}|`);
  }
  if (r() < 0.4) {
    live.push({ x: [...rows[n]!], i: n });
    put.add(`${called(n)}|`);
  }
  live.sort(() => r() - 0.5);

  const us = r() < 0.2;
  const how = Math.floor(r() * 4);
  const written = (k: Kind, v: string | number | boolean): string => {
    if (k === 'money')
      return how === 0
        ? `₹${indian(v as number)}`
        : how === 1
          ? `${(v as number).toLocaleString('en-US')}`
          : how === 2
            ? `Rs. ${indian(v as number)}`
            : `${(v as number).toFixed(2)}`;
    if (k === 'yes') return how < 2 ? (v === true ? 'Yes' : 'No') : how === 2 ? (v === true ? '✓' : '✗') : v === true ? 'yes' : 'no';
    if (k === 'percent') return how < 3 ? `${v}%` : `${v} %`;
    if (k === 'day') {
      const [y, m, d] = (v as string).split('-').map(Number) as [number, number, number];
      const two = (q: number) => `${q}`.padStart(2, '0');
      if (us && !shape.includes('list')) return `${two(m)}/${two(d)}/${y}`;
      return how === 0
        ? `${d} ${MON[m - 1]} ${y}`
        : how === 1
          ? `${v}`
          : how === 2
            ? `${LONG[m - 1]} ${d}, ${y}`
            : `${two(d)}/${two(m)}/${y}`;
    }
    return `${v}`;
  };
  // columns in another order, and sometimes one of them left out
  const cols = w.columns.map((c, i) => ({ c, i, head: pick(c.theirs) }));
  const order = [cols[0]!, ...cols.slice(1).sort(() => r() - 0.5)];
  const used = order.length > 2 && r() < 0.3 ? order.slice(0, -1) : order;
  for (const c of order.slice(used.length)) for (const p of [...put]) if (p.endsWith(`|${c.c.ours}`)) put.delete(p);
  const longer = (s: string) => (w.columns[0]!.kind === 'name' && r() < 0.06 ? `${s} ${pick(['Pvt Ltd', '(new)', 'Jr'])}` : s);
  const cells = live.map(({ x }) => used.map(({ c, i }, at) => (at === 0 ? longer(written(c.kind, x[i]!)) : written(c.kind, x[i]!))));
  const strong = r() < 0.5 ? (s: string) => `**${s}**` : (s: string) => s;
  const text =
    shape === 'markdown'
      ? [
          `Here is what I found:`,
          '',
          `| ${used.map((u) => u.head).join(' | ')} |`,
          `|${used.map(() => '---').join('|')}|`,
          ...cells.map((x) => `| ${strong(x[0]!)} | ${x.slice(1).join(' | ')} |`),
          '',
          'Would you like this as a file?',
        ].join('\n')
      : shape === 'copied from a sheet'
        ? [used.map((u) => u.head).join('\t'), ...cells.map((x) => x.join('\t'))].join('\n')
        : shape === 'csv'
          ? [used.map((u) => u.head), ...cells].map((x) => x.map((c) => (/[",]/.test(c) ? `"${c}"` : c)).join(',')).join('\r\n')
          : shape === 'numbered list'
            ? ['The list:', '', ...cells.map((x, i) => `${i + 1}. ${strong(x[0]!)} – ${x.slice(1).join(' – ')}`)].join('\n')
            : [
                'The list:',
                '',
                ...cells.map((x) => [`- ${strong(x[0]!)}`, ...x.slice(1).map((c, i) => `  - ${used[i + 1]!.head}: ${c}`)].join('\n')),
              ].join('\n');
  return { ours, text, put, shape, work: w.what };
}
