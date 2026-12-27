/** ADR 0137 — lines and a total: a price for something, everything somebody had, one record. XO adds up; a price that varies is chosen by a person. */
import { stems } from '@xo/made-from';
import { spanOf, timeIn, type Column, type Table } from '@xo/pictures';
import {
  columnsIn,
  cap,
  cell,
  dayColumn,
  dayWords,
  idColumn,
  isMail,
  kindColumn,
  low,
  moneyColumn,
  namedIn,
  newest,
  personly,
  recordIn,
  rowFrom,
  shown,
  stateColumn,
  whoIn,
  type Who,
  type World,
} from './here.js';
import type { Making } from './making.js';
import { NO_MORE, rowsFor, pickOf, pickIf, someone } from './making.js';
import { EACH, HOW_MANY, rowOf, type Page, type Say } from './page.js';

const UNIT = /\b(?:unit|per|measure|currency|size)\b/i;
const COUNTS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
/** What it was before, for a person to choose from: the last time, the usual, and what this one paid. */
function prices(m: Making, t: Table, as: string, rows: readonly number[], price: Column, who: Who | undefined): string {
  const left = stateColumn(t);
  const live = newest(t, rows).filter((i) => price.values[i] !== undefined && (left === undefined || !NO_MORE.test(cell(t, left, i))));
  if (live.length === 0) return m.blank(`Price of ${low(as)}`);
  const of = new Map<number, number[]>();
  for (const i of live) of.set(price.values[i]!, [...(of.get(price.values[i]!) ?? []), i]);
  if (of.size === 1) return m.value(t, price, live[0]!);
  const day = dayColumn(t);
  const when = (i: number) => (day !== undefined && day.values[i] !== undefined ? `, ${dayWords(day.values[i]!)}` : '');
  const says: Say[] = [];
  const add = (i: number, why: string) => {
    const s = shown(t, price, i);
    if (!says.some((x) => x.say === s)) says.push({ say: s, why, from: rowFrom(t, price, i) });
  };
  const own = who === undefined ? undefined : live.find((i) => who.rows.some((r) => r.table === t && r.rows.includes(i)));
  if (own !== undefined) add(own, `${who!.name} paid this last time${when(own)}`);
  add(live[0]!, `the last one${when(live[0]!)}`);
  const usual = [...of.entries()].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0]!;
  if (usual[1].length > 1) add(usual[1][0]!, `the most often, ${usual[1].length} of ${live.length} times`);
  const sorted = [...of.keys()].sort((a, b) => a - b);
  add(of.get(sorted.at(-1)!)![0]!, 'the highest so far');
  add(of.get(sorted[0]!)![0]!, 'the lowest so far');
  return m.blank(`Price of ${low(as)}`, says);
}
const priced = (w: World) => w.tables.filter((t) => moneyColumn(t) !== undefined && kindColumn(t) !== undefined);
const totalRow = (n: number) => rowOf(['Total', ...Array.from({ length: n - 2 }, () => ''), '[Total]']);

export function paper(m: Making): Page | undefined {
  const { a, w, o } = m;
  const who = whoIn(o.who ?? a.text, w.tables)[0];
  const today = m.facts.add('Today', dayWords(w.today), { kind: 'day' });
  const foot = w.business !== undefined ? m.facts.add('The business', w.business, { kind: 'name' }) : m.blank('Your name');
  const Called = cap(a.called);
  // ---- what each thing costs
  if (/^(?:price\s+list|list\s+of\s+prices)$/.test(a.called)) {
    const said = new Set(stems(a.text));
    const near = (x: Table) => x.stems.filter((s) => said.has(s)).length;
    const t = priced(w).sort((x, y) => near(y) - near(x))[0];
    if (t === undefined) return undefined;
    const [item, price] = [kindColumn(t)!, moneyColumn(t)!];
    const things = [...item.says.values()].sort((x, y) => y.rows.length - x.rows.length).slice(0, 25);
    return m.page({
      what: 'paper',
      title: `Prices${w.business !== undefined ? `, ${w.business}` : ''}`,
      text: [
        `# Prices`,
        today,
        [
          rowOf([item.name, price.name.replace(/\s*\([^)]*\)/, '')]),
          ...things.map((v) =>
            rowOf([m.facts.add(item.name, v.as, rowFrom(t, item, v.rows[0]!)), prices(m, t, v.as, v.rows, price, undefined)]),
          ),
        ].join('\n'),
        foot,
      ].join('\n\n'),
    });
  }
  const record = o.row !== undefined ? undefined : recordIn(a.text, w.tables);
  // ---- everything somebody had
  const period = timeIn(a.text, w.today);
  if (who !== undefined && record === undefined && (/^(?:statement|bill)$/.test(a.called) || /\b(?:everything|all)\b/i.test(a.text))) {
    const mine = rowsFor(m, who)!;
    const t = mine.table;
    const day = dayColumn(t);
    const span = period === undefined || day === undefined ? undefined : spanOf(period.period, w.today);
    const inTime = [...who.rows.find((r) => r.table === t)!.rows].filter(
      (i) => span === undefined || (day!.values[i] !== undefined && day!.values[i]! >= span.from && day!.values[i]! <= span.to),
    );
    const state = stateColumn(t);
    const dead = state === undefined ? [] : inTime.filter((i) => NO_MORE.test(cell(t, state, i)));
    const rows = newest(t, o.all === true ? inTime : inTime.filter((i) => !dead.includes(i)))
      .reverse()
      .slice(-60);
    if (rows.length === 0) return undefined;
    const price = moneyColumn(t);
    const cols = [day, idColumn(t), kindColumn(t), ...(o.all === true && dead.length > 0 ? [state] : []), price].filter(
      (c): c is Column => c !== undefined,
    );
    if (cols.length < 2) return undefined;
    const [from, to] = [day?.values[rows[0]!], day?.values[rows.at(-1)!]];
    return m.page({
      what: 'paper',
      title: `${Called} for ${who.name}`,
      ...(who.email !== undefined
        ? { to: { name: who.name, email: who.email, ...(who.emailAt !== undefined ? { row: who.emailAt } : {}) } }
        : {}),
      subject: `${Called}${w.business !== undefined ? ` from ${w.business}` : ''}`,
      text: [
        `# ${Called} for ${m.facts.add(who.rows[0]!.column.name, who.name, rowFrom(t, who.rows.find((r) => r.table === t)!.column, rows[0]!))}`,
        from !== undefined && to !== undefined ? `${dayWords(from)} to ${dayWords(to)}` : today,
        [
          rowOf(cols.map((c) => c.name.replace(/\s*\([^)]*\)/, ''))),
          ...rows.map((i) => rowOf(cols.map((c) => m.value(t, c, i)))),
          ...(price !== undefined ? [totalRow(cols.length)] : []),
        ].join('\n'),
        foot,
      ].join('\n\n'),
      ...(dead.length > 0 && o.all !== true ? { leftOut: { rows: dead.length, says: cell(t, state!, dead[0]!) } } : {}),
    });
  }
  // ---- one record, by its number or the one chosen
  // ---- things that are named with a price here
  const items = priced(w)
    .map((t) => ({
      t,
      own: namedIn(
        a.text,
        t,
        t.columns.filter(
          (c) =>
            (c.kind === 'words' || c.kind === 'name') &&
            !personly(c) &&
            !isMail(c) &&
            c !== stateColumn(t) &&
            c !== idColumn(t) &&
            !UNIT.test(c.name),
        ),
      ),
    }))
    .sort((x, y) => y.own.length - x.own.length)[0];
  // "the December rent": what it is for is a heading of money, or a time
  const namesMoney = w.tables.some((t) => columnsIn(a.text, t).some((c) => c === moneyColumn(t)));
  // "an … for Pinecrest School" with nothing else said is for the newest they have, and any other can be chosen
  const mineRow =
    who !== undefined &&
    (o.row !== undefined || ((items?.own.length ?? 0) === 0 && (a.loose === true || period !== undefined || namesMoney)))
      ? rowsFor(m, who, (t) => moneyColumn(t) !== undefined)
      : undefined;
  const inTime = (t: Table, rows: readonly number[]): number[] => {
    const day = dayColumn(t);
    const span = period === undefined || day === undefined ? undefined : spanOf(period.period, w.today);
    return span === undefined
      ? [...rows]
      : rows.filter((i) => day!.values[i] !== undefined && day!.values[i]! >= span.from && day!.values[i]! <= span.to);
  };
  const one =
    record ??
    (mineRow !== undefined
      ? { table: mineRow.table, row: o.row ?? inTime(mineRow.table, mineRow.rows)[0] ?? mineRow.rows[0]!, column: undefined }
      : undefined);
  if (one !== undefined) {
    const { table: t, row } = one;
    const [kind, price, person, id, day] = [kindColumn(t), moneyColumn(t), t.columns.find(personly), idColumn(t), dayColumn(t)];
    if (price === undefined) return undefined;
    const name = mineRow !== undefined ? who!.name : person === undefined ? undefined : m.value(t, person, row);
    const mail = t.columns.find(isMail);
    return m.page({
      what: 'paper',
      title: `${Called}${name !== undefined && name !== '' ? ` for ${name}` : ''}`,
      subject: `${Called}${w.business !== undefined ? ` from ${w.business}` : ''}`,
      ...(name !== undefined && name !== '' && mail !== undefined && cell(t, mail, row) !== ''
        ? { to: { name, email: cell(t, mail, row), row: rowFrom(t, mail, row) } }
        : {}),
      text: [
        `# ${Called}${name !== undefined && name !== '' ? ` for ${name}` : ''}`,
        [
          today,
          ...(id !== undefined ? [`${id.name}: ${m.value(t, id, row)}`] : []),
          ...(day !== undefined && cell(t, day, row) !== '' ? [`${day.name}: ${m.value(t, day, row)}`] : []),
        ].join('\n'),
        [
          rowOf(['What', 'Price']),
          rowOf([kind !== undefined ? m.value(t, kind, row) : m.blank('What it is for'), m.value(t, price, row) || m.blank('Price')]),
          totalRow(2),
        ].join('\n'),
        ...(a.called === 'receipt' ? [] : [`To be paid by ${m.day()}.`]),
        foot,
      ].join('\n\n'),
      // a time was named and none of theirs is in it: the newest is shown, and that is said
      ...(mineRow !== undefined && o.row === undefined && day !== undefined && period !== undefined && inTime(t, [row]).length === 0
        ? { against: { column: day.name, says: shown(t, day, row) } }
        : {}),
      ...(mineRow !== undefined ? pickIf(pickOf(t, [...new Set([row, ...mineRow.rows])], row)) : {}),
    });
  }
  if (a.loose === true && who === undefined) return undefined;
  // ---- things, and what each comes to
  if (a.loose === true && (items === undefined || items.own.length === 0)) return undefined;
  const lines = (items?.own ?? []).map((n) => {
    // "two extra revisions", "a three day workshop": how many is said before it, with its unit or not
    const q =
      /(\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]+(?:x\s+|new\s+)?(?:(?:hours?|days?|nights?|weeks?|months?|metres?|meters?|kg|kilos?|boxes|packs?|pairs?|sets?)[\s-]+(?:of\s+)?)?$/i.exec(
        a.text.slice(0, n.at),
      )?.[1];
    return { n, many: q === undefined ? 1 : /^\d/.test(q) ? Number(q) : COUNTS.indexOf(q.toLowerCase()) + 1 };
  });
  const many = lines.some((l) => l.many > 1);
  const t = items?.t;
  const price = t === undefined ? undefined : moneyColumn(t);
  const top = t === undefined ? undefined : kindColumn(t);
  const usual: Say[] =
    top === undefined
      ? []
      : [...top.says.values()]
          .sort((x, y) => y.rows.length - x.rows.length)
          .slice(0, 8)
          .map((v) => ({ say: v.as, why: `for ${v.as}` }));
  const body = lines.map(({ n, many: q }) => {
    const as = m.facts.add(n.column.name, n.as, rowFrom(t!, n.column, n.rows[0]!));
    const each = prices(m, t!, n.as, n.rows, price!, who);
    return many ? rowOf([as, String(q), each, '[Amount]']) : rowOf([as, each]);
  });
  const name = who?.name ?? /\b(?:for|to)\s+(\p{Lu}[\p{L}'’&-]+(?:\s+\p{Lu}[\p{L}'’&-]+){0,3})\s*$/u.exec(a.text)?.[1];
  if (body.length === 0) body.push(rowOf([m.blank('What it is for', usual), m.blank('Price')]));
  return m.page({
    what: 'paper',
    title: `${Called}${name !== undefined ? ` for ${name}` : ''}`,
    subject: `${Called}${w.business !== undefined ? ` from ${w.business}` : ''}`,
    ...(who?.email !== undefined
      ? { to: { name: who.name, email: who.email, ...(who.emailAt !== undefined ? { row: who.emailAt } : {}) } }
      : {}),
    text: [
      `# ${Called} for ${who !== undefined ? m.facts.add(who.rows[0]!.column.name, who.name, rowFrom(who.rows[0]!.table, who.rows[0]!.column, who.rows[0]!.rows[0]!)) : (name ?? m.blank('Name', someone(w)))}`,
      today,
      [rowOf(many ? ['What', HOW_MANY, EACH, 'Amount'] : ['What', 'Price']), ...body, totalRow(many ? 4 : 2)].join('\n'),
      `This price holds until ${m.day('the last day')}.`,
      foot,
    ].join('\n\n'),
  });
}
