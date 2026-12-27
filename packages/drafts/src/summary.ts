/** ADR 0137 — how a time went, in figures XO works out, or what a document says in its own words. */
import { stems } from '@xo/made-from';
import {
  adds,
  checkView,
  draw,
  readQuestion,
  spanOf,
  timeIn,
  written,
  type Column,
  type Period,
  type Table,
  type View,
} from '@xo/pictures';
import {
  cap,
  dayColumn,
  dayWords,
  docIn,
  kindColumn,
  linesAbout,
  linesOf,
  low,
  newest,
  personly,
  rowFrom,
  stateColumn,
  whoIn,
  type Line,
  type Who,
} from './here.js';
import type { Making } from './making.js';
import { NO_MORE, end } from './making.js';
import { rowOf, type From, type Page } from './page.js';
import { tells } from './steps.js';

export function summary(m: Making): Page | undefined {
  const { a, w } = m;
  const time = timeIn(a.text, w.today);
  // "a report on takings by shop in November": the picture of it, in words
  const q = a.rest
    .replace(/^(?:of|on|about|for|showing|with)\s+/i, '')
    .replace(/\bfor\s+(?:the|our|my)\s+(?:owners?|boss|board|team|manager|bank|accountant|partners?|investors?|staff|landlord)\b/i, ' ')
    .trim();
  // a time alone names nothing: that is asked about every list
  const more = stems(timeIn(q, w.today)?.rest ?? q).filter((s) => s.length > 2);
  const read = more.length === 0 ? undefined : readQuestion(q, w.tables, w.words, w.today);
  // "students by course" is a list, though a document may be called the student handbook
  const doc =
    read?.ok === true && read.view.by !== undefined
      ? undefined
      : (docIn(a.rest, w.docs) ??
        (/\b(?:document|file|pdf|text|notes|minutes|policy)\b/i.test(a.rest) && w.docs.length === 1 ? w.docs[0] : undefined));
  if (doc !== undefined && time === undefined) return digest(m, doc.name, linesOf(doc));
  if (read?.ok === true && (read.view.column !== undefined || read.view.by !== undefined)) {
    const t = w.tables.find((x) => x.id === read.view.table)!;
    const title = cap(q.replace(/\s+/g, ' '));
    const { where, rows, says } = without(m, t, read.view);
    const lines = inWords(m, t, { ...read.view, where: [...read.view.where, ...where] }, true);
    if (lines.length > 0)
      return m.page({
        ...(rows > 0 ? { leftOut: { rows, says } } : {}),
        what: 'summary',
        title: `${cap(a.called)}: ${low(title)}`,
        text: [`# ${title}`, ...lines, sourceLine([t])].join('\n\n'),
      });
  }
  // about somebody: what the records hold on them, list by list
  const who = whoIn(a.text, w.tables)[0];
  if (who !== undefined) return onWho(m, who, time?.period);
  const now = new Date(w.today * 86_400_000);
  const period: Period = time?.period ?? { kind: 'whole', unit: 'month', back: now.getUTCDate() <= 10 ? 1 : 0 };
  const parts: string[] = [];
  const from: Table[] = [];
  const out = { rows: 0, says: '' };
  const said = new Set(stems(a.rest));
  const near = w.tables.filter((t) => t.stems.some((s) => said.has(s)));
  for (const t of (near.length > 0 ? near : w.tables).slice(0, 12)) {
    const day = dayColumn(t);
    if (day === undefined || parts.length >= 5) continue;
    const days = { column: day.name, period };
    const lines: string[] = [];
    const { where, rows: gone, says } = without(m, t, { table: t.id, as: 'number', of: 'count', where: [], days });
    const sums = t.columns
      .filter((c) => adds(c) && c.kind !== 'percent' && !/\b(?:id|no|level|limit|target|rate|age|year)\b/i.test(c.name))
      .sort((x, y) => Number(y.kind === 'money') - Number(x.kind === 'money'))
      .slice(0, 2);
    const sorts = [kindColumn(t), ...t.columns.filter((c) => c.kind === 'words')]
      .filter(
        (c, i, x): c is Column =>
          c !== undefined && x.indexOf(c) === i && !personly(c) && c !== stateColumn(t) && c.says.size >= 2 && c.says.size <= 20,
      )
      .slice(0, 2);
    const perRow = sorts.length > 0 && t.rows / Math.max(1, new Set(day.values).size) < 1.5;
    if (perRow || sums.length === 0)
      lines.push(...inWords(m, t, { table: t.id, as: 'number', of: 'count', where, days, against: 'before' }, false));
    for (const c of sums)
      lines.push(...inWords(m, t, { table: t.id, as: 'number', of: 'sum', column: c.name, where, days, against: 'before' }, false));
    const main = sums[0];
    for (const c of sorts.slice(0, 1))
      lines.push(
        ...inWords(
          m,
          t,
          {
            table: t.id,
            as: 'bars',
            ...(perRow || main === undefined ? { of: 'count' as const } : { of: 'sum' as const, column: main.name }),
            by: { column: c.name },
            where,
            days,
          },
          false,
        ),
      );
    if (lines.length === 0) continue;
    if (gone > 0) {
      out.rows += gone;
      out.says = says;
    }
    parts.push([`## ${cap(t.name)}`, ...lines].join('\n'));
    from.push(t);
  }
  if (parts.length === 0) {
    if (doc !== undefined) return digest(m, doc.name, linesOf(doc));
    const about = linesAbout(a.rest, w.docs, 6);
    return about.length >= 2 ? digest(m, a.rest.replace(/^(?:of|on|about)\s+/i, ''), about) : undefined;
  }
  const s = spanOf(period, w.today);
  m.facts.add('Today', dayWords(w.today), { kind: 'day' });
  const title = m.facts.add('The time it is about', spanTitle(period, s, w.today), { kind: 'day' });
  return m.page({
    what: 'summary',
    title: `${cap(a.called)}: ${title}`,
    text: [`# ${title}`, ...parts, sourceLine(from)].join('\n\n'),
    ...(out.rows > 0 ? { leftOut: out } : {}),
  });
}
function onWho(m: Making, who: Who, period: Period | undefined): Page | undefined {
  const parts: string[] = [];
  const from: Table[] = [];
  for (const r of who.rows.slice(0, 4)) {
    const t = r.table;
    const day = dayColumn(t);
    const span = period === undefined || day === undefined ? undefined : spanOf(period, m.w.today);
    const rows = newest(
      t,
      r.rows.filter(
        (i) => span === undefined || (day!.values[i] !== undefined && day!.values[i]! >= span.from && day!.values[i]! <= span.to),
      ),
    );
    if (rows.length === 0) continue;
    const where: View['where'] = [{ column: r.column.name, is: [who.name.toLowerCase()] }];
    const days = period === undefined || day === undefined ? {} : { days: { column: day.name, period } };
    const sums = t.columns
      .filter((c) => adds(c) && c.kind !== 'percent' && !/\b(?:id|no|level|limit|target|rate|age|year)\b/i.test(c.name))
      .slice(0, 2);
    const cols = [kindColumn(t), day, stateColumn(t), ...sums].filter((c, i, x): c is Column => c !== undefined && x.indexOf(c) === i);
    const lines =
      rows.length > 1
        ? sums.flatMap((c) => inWords(m, t, { table: t.id, as: 'number', of: 'sum', column: c.name, where, ...days }, false))
        : [];
    parts.push([`## ${cap(t.name)}`, ...lines].join('\n'));
    if (cols.length > 1)
      parts.push(
        [
          rowOf(cols.map((c) => c.name.replace(/\s*\([^)]*\)/, ''))),
          ...rows.slice(0, 8).map((i) => rowOf(cols.map((c) => m.value(t, c, i)))),
        ].join('\n'),
      );
    if (rows.length > 8)
      parts.push(
        `The newest are shown, of ${m.facts.add(`${cap(t.name)}`, String(rows.length), { kind: 'figure', source: t.source, view: { table: t.id, as: 'number', of: 'count', where, ...days }, read: 'The rows with this name, counted.' })}.`,
      );
    from.push(t);
  }
  if (parts.length === 0) return undefined;
  const first = who.rows[0]!;
  return m.page({
    what: 'summary',
    title: `${cap(m.a.called)}: ${who.name}`,
    text: [
      `# ${m.facts.add(first.column.name, who.name, rowFrom(first.table, first.column, first.rows[0]!))}`,
      ...parts,
      sourceLine(from),
    ].join('\n\n'),
  });
}
/** Rows that came to nothing are not added up with the rest, unless they are what is asked about; how many there are is said. */
function without(m: Making, t: Table, v: View): { readonly where: View['where']; readonly rows: number; readonly says: string } {
  const state = stateColumn(t);
  const dead = state === undefined ? [] : [...state.says.entries()].filter(([, x]) => NO_MORE.test(x.as));
  if (m.o.all === true || dead.length === 0 || v.where.some((x) => x.column === state!.name) || v.by?.column === state!.name)
    return { where: [], rows: 0, says: '' };
  const is = dead.map(([k]) => k);
  const count: View = {
    table: t.id,
    as: 'number',
    of: 'count',
    where: [...v.where, { column: state!.name, is }],
    ...(v.days !== undefined ? { days: v.days } : {}),
  };
  return { where: [{ column: state!.name, is, not: true }], rows: draw(count, t, m.w.today).from.rows, says: dead[0]![1].as };
}
const sourceLine = (ts: readonly Table[]) => `From ${[...new Set(ts.map((t) => t.source))].join(', ')}.`;
function spanTitle(p: Period, s: { readonly from: number; readonly to: number }, today: number): string {
  const [a, b] = [Number.isFinite(s.from) ? s.from : undefined, Number.isFinite(s.to) ? Math.min(s.to, today) : today];
  const [from, to] = [a === undefined ? undefined : dayWords(a).split(' '), dayWords(b).split(' ')];
  const up = p.kind === 'whole' && p.back === 0 ? ` up to ${dayWords(today)}` : '';
  if (from === undefined) return `Up to ${to.join(' ')}`;
  if (p.kind === 'whole' && p.unit === 'month') return `${from[1]!} ${from[2]!}${up}`;
  if (p.kind === 'whole' && p.unit === 'year') return `${from[2]!}${up}`;
  if (from[0] === '1' && from[1] === to[1] && from[2] === to[2] && dayWords(s.to + 1).startsWith('1 ')) return `${from[1]!} ${from[2]!}`;
  if (a === b) return to.join(' ');
  // "14 to 20 December 2026": what both ends share is said once
  const begin = from[2] !== to[2] ? from : from[1] !== to[1] ? from.slice(0, 2) : from.slice(0, 1);
  return `${begin.join(' ')} to ${to.join(' ')}`;
}
/** "Price" of many rows is the price of all of them. */
const of = (v: View, what: string) => (v.of === 'sum' && /\b(?:price|cost|fee|rate|charge)\b/i.test(what) ? `${what} in all` : what);
/** A picture in words: its figure, how it moved, and which are the highest and the lowest. */
function inWords(m: Making, t: Table, v: View, every: boolean): string[] {
  if (checkView(v, t).length > 0) return [];
  const p = draw(v, t, m.w.today);
  const from: From = { kind: 'figure', source: t.source, view: v, read: p.read };
  const fig = (label: string, n: number) => m.facts.add(label, written(n, p.unit), from);
  const out: string[] = [];
  const what = v.of === 'count' ? cap(t.name) : (v.column ?? p.title).replace(/\s*\([^)]*\)/, '');
  if (p.value !== undefined && p.value !== null && p.from.rows > 0 && (every || v.by === undefined)) {
    let line = `- ${of(v, what)}: ${fig(what, p.value)}`;
    if (p.was !== undefined && p.was !== null && p.was !== 0) {
      const then = p.then === undefined ? 'before' : m.facts.add('The time before', p.then, { kind: 'day' });
      const by = p.value - p.was;
      const pc = Math.round((by / Math.abs(p.was)) * 100);
      const was = fig(`${what}, ${then}`, p.was);
      // of a few, one more or one fewer says more than a percentage
      line +=
        pc === 0
          ? `, about the same as in ${then} (${was})`
          : v.of === 'count' && p.was < 200
            ? `, ${m.facts.add(`${what}: change`, String(Math.abs(by)), from)} ${by > 0 ? 'more' : 'fewer'} than in ${then} (${was})`
            : `, ${pc > 0 ? 'up' : 'down'} ${m.facts.add(`${what}: change`, `${Math.abs(pc)}%`, from)} on ${then} (${was})`;
    }
    out.push(line);
  }
  const pts = (p.points ?? []).filter((x) => x.value !== null && x.rows > 0);
  if (pts.length >= 2) {
    const by = v.by!;
    if (every)
      out.push(
        [
          rowOf([cap(by.step ?? by.column), what]),
          ...pts
            .slice(0, 24)
            .map((x) =>
              rowOf([by.step === undefined ? m.facts.add(by.column, x.label, from) : x.label, fig(`${what}, ${x.label}`, x.value!)]),
            ),
        ].join('\n'),
      );
    const s = [...pts].sort((x, y) => y.value! - x.value!);
    const [hi, lo] = [s[0]!, s.at(-1)!];
    if (hi.value !== lo.value)
      out.push(
        `- Highest: ${m.facts.add(by.column, hi.label, from)}, ${fig(`${what}, ${hi.label}`, hi.value!)}. Lowest: ${m.facts.add(by.column, lo.label, from)}, ${fig(`${what}, ${lo.label}`, lo.value!)}.`,
      );
  }
  return out;
}
/** What a document says, in its own words: for each part of it the lines that ask for something or give a figure. */
function digest(m: Making, name: string, lines: readonly Line[]): Page | undefined {
  if (lines.length === 0) return undefined;
  const parts = new Map<string, Line[]>();
  for (const l of lines) parts.set(l.heading, [...(parts.get(l.heading) ?? []), l]);
  const most = Math.max(1, Math.min(4, Math.floor(16 / parts.size)));
  const weight = (l: Line) =>
    (/\d/.test(l.text) ? 2 : 0) +
    (/\b(?:must|never|always|only|no later|at least|at most|before|within|not)\b/i.test(l.text) ? 2 : 0) +
    (tells(l) ? 1 : 0) -
    (l.text.length > 220 ? 1 : 0);
  const out: string[] = [];
  for (const [h, ls] of [...parts].slice(0, 12)) {
    const best = [...ls].sort((a, b) => weight(b) - weight(a) || ls.indexOf(a) - ls.indexOf(b)).slice(0, most);
    const kept = ls.filter((l) => best.includes(l));
    out.push(
      [
        ...(h !== '' && parts.size > 1 ? [`## ${h}`] : []),
        ...kept.map((l) => `- ${m.facts.add(l.source, end(l.text), { kind: 'text', source: l.source, sentence: l.text })}`),
      ].join('\n'),
    );
  }
  const title = cap(name.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[_-]+/g, ' '));
  return m.page({ what: 'summary', title: `${cap(m.a.called)}: ${title}`, text: [`# ${title}, in short`, ...out].join('\n\n') });
}
