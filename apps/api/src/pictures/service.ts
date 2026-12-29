/**
 * ADR 0131 — ask and see: a question about the rows this workspace has is answered with a picture XO works out itself; the business's own
 * words, learned once; and the pictures people keep, drawn afresh from what the files say now.
 *
 *   our-words/<ow_…>.json    a word, what it means in which file, who said so
 *   board/<bd_…>.json        a picture somebody keeps: how it is made, never its numbers
 *
 * No model does a sum here. One may say which columns a question is about; what it says is checked against the columns that are there.
 */
import { randomBytes } from 'node:crypto';
import {
  behind,
  changeView,
  checkView,
  draw,
  readQuestion,
  stemsOf,
  suggestViews,
  tablesIn,
  titleOf,
  type Means,
  type OurWord,
  type Picture,
  type Read,
  type Table,
  type View,
} from '@xo/pictures';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { currentSources, readSource } from '../finished/service.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { listsUpToDate } from '../tracks/list.js';
import { pileListsUpToDate } from '../voices/list.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export const PICTURE_LIMITS = { files: 60, words: 300, board: 40, title: 120, word: 60 } as const;
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
/** The day it is where the server's clock says, as the pictures count days. */
export const todayOf = (now: Date): number => Math.floor(now.getTime() / 86_400_000);

// ---- the rows there are --------------------------------------------------------------------------------------------------------------

/** By what the bytes are: a file is laid out once in this process, however often it is asked about. */
const laid = new Map<string, readonly Table[]>();
/** Every table of the files here now, and what XO's own ledgers say. */
export async function tablesHere(c: Where, now = new Date()): Promise<Table[]> {
  await listsUpToDate(c);
  await pileListsUpToDate(c);
  const files = [...(await currentSources(c)).values()]
    .filter((x) => /^\.(?:csv|xlsx|xlsb|docx|html?|md)$/.test(x.record.extension))
    .sort((a, b) => b.record.createdAt.localeCompare(a.record.createdAt))
    .slice(0, PICTURE_LIMITS.files);
  const out: Table[] = [];
  for (const x of files) {
    const k = `${x.key}/${x.record.digestSha256}/${x.record.createdAt}`;
    let t = laid.get(k);
    if (t === undefined) {
      const s = await readSource(c, x);
      t = tablesIn({ key: x.key, name: s.name, asOf: x.record.createdAt, tables: s.tables });
      laid.set(k, t);
      if (laid.size > 300) laid.delete(laid.keys().next().value!);
    }
    out.push(...t);
  }
  return [...out, ...(await ledgersHere(c, now))];
}
async function ledgersHere(c: Where, now: Date): Promise<Table[]> {
  const asOf = now.toISOString().slice(0, 10);
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const out: Table[] = [];
  for (const d of (await ledgers.list()).slice(0, 10)) {
    const st = await ledgers.stateAt(d.ledgerId, d.policy, asOf);
    const cell = (v: string | number | undefined) => (v === undefined ? '' : String(v));
    const cur = d.policy.currency;
    out.push(
      ...tablesIn({
        key: `ledger:${d.ledgerId}`,
        name: d.name,
        asOf: now.toISOString(),
        tables: [
          {
            name: `${d.name}: owed`,
            rows: [
              ['Company', 'Reference', `Amount (${cur})`, 'Due', `Received (${cur})`, `Still open (${cur})`, 'Status'],
              ...st.expected.map((x) => [
                x.party,
                x.reference,
                cell(x.amount),
                cell(x.dueDate),
                cell(x.received),
                cell(x.outstanding),
                x.status.replace(/_/g, ' '),
              ]),
            ],
          },
          {
            name: `${d.name}: received`,
            rows: [['Date', `Amount received (${cur})`, 'From'], ...st.received.map((r) => [r.date, cell(r.amount), cell(r.party)])],
          },
        ],
      }),
    );
  }
  return out;
}

// ---- the business's own words --------------------------------------------------------------------------------------------------------

export interface KeptWord extends OurWord {
  readonly wordId: string;
  readonly by: string;
  readonly at: string;
  readonly ended?: string;
}
export const listWords = async (c: Where): Promise<KeptWord[]> =>
  (await listDocs<KeptWord>(store(c), 'our-words'))
    .filter((w) => w.ended === undefined)
    .sort((a, b) => a.word.localeCompare(b.word) || b.at.localeCompare(a.at));
const text = (v: unknown, what: string, max: number): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.length > max) return bad(`${what} is up to ${max} characters`);
  return v.replace(/\s+/g, ' ').trim();
};
/** What a word is said to mean, held against what is there. */
export function readMeans(raw: unknown, tables: readonly Table[]): Means {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const source = text(o['source'], 'the file', 300);
  const here = tables.filter((t) => t.source === source);
  if (here.length === 0) return bad('no such file with rows is here');
  if (o['kind'] === 'nothing') return { kind: 'nothing', source };
  if (o['kind'] === 'column') {
    const column = text(o['column'], 'the column', 300);
    if (!here.some((t) => t.columns.some((x) => x.name === column))) return bad(`“${source}” has no column “${column}”`);
    return { kind: 'column', source, column };
  }
  if (o['kind'] === 'rows') {
    const test = readTest(o['test']);
    if (!here.some((t) => checkView({ table: t.id, as: 'table', of: 'count', where: [test] }, t).length === 0))
      return bad(`“${source}” has no such rows`);
    return { kind: 'rows', source, test };
  }
  return bad('a word means a column, rows of a kind, or nothing');
}
export async function keepWord(c: Where, word: string, means: Means, by: string, now = new Date()): Promise<KeptWord> {
  const w = word === '' ? '' : text(word, 'the word', PICTURE_LIMITS.word);
  if (w !== '' && stemsOf(w).length === 0) return bad('that is no word');
  const all = await listWords(c);
  const key = stemsOf(w).join(' ');
  // a word means one thing in a file: what is said last holds
  const same = all.filter((x) => x.means.source === means.source && stemsOf(x.word).join(' ') === key);
  if (same.length === 0 && all.length >= PICTURE_LIMITS.words) return bad(`a workspace keeps up to ${PICTURE_LIMITS.words} words`);
  for (const x of same) await endWord(c, x.wordId, now);
  const kept: KeptWord = { wordId: `ow_${randomBytes(10).toString('hex')}`, word: w, means, by, at: now.toISOString() };
  await updateDoc<KeptWord>(store(c), c.workspace.workspaceId, `our-words/${kept.wordId}.json`, () => kept);
  return kept;
}
export async function endWord(c: Where, id: string, now = new Date()): Promise<KeptWord> {
  if (!/^ow_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('no such word');
  const key = `our-words/${id}.json`;
  const cur = await readDoc<KeptWord>(store(c), key);
  if (cur === undefined || cur.ended !== undefined) throw new NotFoundError('no such word');
  return (await updateDoc<KeptWord>(store(c), c.workspace.workspaceId, key, (x) => ({ ...(x ?? cur), ended: now.toISOString() })))!;
}

// ---- asking --------------------------------------------------------------------------------------------------------------------------

export interface Drawn {
  readonly view: View;
  readonly picture: Picture;
}
export interface Asked {
  readonly drawn?: Drawn;
  /** What XO has to ask before it can draw it. */
  readonly unsure?: Extract<Read, { ok: false }>;
}
export function askTables(q: string, tables: readonly Table[], words: readonly OurWord[], today: number, before?: View): Asked {
  if (before !== undefined) {
    const t = tables.find((x) => x.id === before.table);
    const next = t === undefined ? undefined : changeView(q, before, t, words, today);
    if (t !== undefined && next !== undefined) return { drawn: { view: next, picture: draw(next, t, today) } };
  }
  const on = before === undefined ? undefined : tables.find((x) => x.id === before.table);
  // "which day is busiest", with a picture on the screen, is about the file it was drawn from
  const r = readQuestion(q, tables, words, today) ?? (on !== undefined ? readQuestion(q, [on], words, today) : undefined);
  if (r === undefined) return {};
  if (!r.ok) return { unsure: r };
  return {
    drawn: {
      view: r.view,
      picture: draw(
        r.view,
        tables.find((t) => t.id === r.view.table)!,
        today,
      ),
    },
  };
}

const UNITS = ['day', 'week', 'month', 'quarter', 'year'];
const own = (o: Record<string, unknown>, allowed: readonly string[], what: string) => {
  const extra = Object.keys(o).filter((k) => !allowed.includes(k));
  if (extra.length > 0) bad(`${what}: unknown field(s) ${extra.join(', ')}`);
};
const obj = (v: unknown, what: string): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : bad(`${what} is an object`);
const num = (v: unknown, what: string, max = 1e15): number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : bad(`${what} is a number`);
const one = <T extends string>(v: unknown, of: readonly T[], what: string): T =>
  (of as readonly unknown[]).includes(v) ? (v as T) : bad(`${what} is one of ${of.join(', ')}`);
function readTest(raw: unknown): View['where'][number] {
  const o = obj(raw, 'a condition');
  const column = text(o['column'], 'the column', 300);
  if (o['is'] !== undefined) {
    own(o, ['column', 'is', 'not'], 'a condition');
    const is =
      Array.isArray(o['is']) && o['is'].length > 0 && o['is'].length <= 50
        ? o['is'].map((x) => text(x, 'a value', 200).toLowerCase())
        : bad('a condition names 1 to 50 values');
    return { column, is, ...(o['not'] === true ? { not: true as const } : {}) };
  }
  if (o['empty'] !== undefined) {
    own(o, ['column', 'empty'], 'a condition');
    return { column, empty: o['empty'] === true };
  }
  own(o, ['column', 'than', 'n'], 'a condition');
  return { column, than: one(o['than'], ['over', 'under', 'least', 'most', 'exactly'] as const, 'than'), n: num(o['n'], 'n') };
}
function readPeriod(raw: unknown): NonNullable<View['days']>['period'] {
  const o = obj(raw, 'a time');
  const isDay = (v: unknown): string =>
    typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad('a day is written 2026-11-30');
  switch (o['kind']) {
    case 'span':
      own(o, ['kind', 'from', 'to'], 'a time');
      return {
        kind: 'span',
        ...(o['from'] !== undefined ? { from: isDay(o['from']) } : {}),
        ...(o['to'] !== undefined ? { to: isDay(o['to']) } : {}),
      };
    case 'whole':
      own(o, ['kind', 'unit', 'back'], 'a time');
      return { kind: 'whole', unit: one(o['unit'], UNITS, 'unit') as 'day', back: Math.max(0, Math.trunc(num(o['back'], 'back', 400))) };
    case 'past':
      own(o, ['kind', 'unit', 'n'], 'a time');
      return { kind: 'past', unit: one(o['unit'], UNITS, 'unit') as 'day', n: Math.max(1, Math.trunc(num(o['n'], 'n', 4000))) };
    case 'named':
      own(o, ['kind', 'month'], 'a time');
      return { kind: 'named', month: Math.min(11, Math.max(0, Math.trunc(num(o['month'], 'month', 11)))) };
    default:
      return bad('a time is a span, a whole one, the past ones or a month');
  }
}
/** A view as it comes from outside: every part read by its own rule, and what it names held against the table. */
export function readView(raw: unknown, tables: readonly Table[]): { readonly view: View; readonly table: Table } {
  const o = obj(raw, 'a view');
  own(
    o,
    ['table', 'as', 'of', 'column', 'by', 'where', 'days', 'against', 'top', 'order', 'mean', 'mark', 'having', 'share', 'columns'],
    'a view',
  );
  const id = text(o['table'], 'the table', 600);
  const t = tables.find((x) => x.id === id);
  if (t === undefined) throw new NotFoundError('the rows it was drawn from are not here any more');
  const by = o['by'] === undefined ? undefined : obj(o['by'], 'by');
  if (by !== undefined) own(by, ['column', 'step'], 'by');
  const having = o['having'] === undefined ? undefined : obj(o['having'], 'having');
  const days = o['days'] === undefined ? undefined : obj(o['days'], 'days');
  const list = (v: unknown, what: string, max: number) =>
    Array.isArray(v) && v.length <= max ? v.map((x) => text(x, what, 300)) : bad(`${what}: a list of up to ${max}`);
  const view: View = {
    table: id,
    as: one(o['as'], ['number', 'bars', 'line', 'table'] as const, 'as'),
    of: one(o['of'], ['sum', 'average', 'highest', 'lowest', 'count', 'kinds'] as const, 'of'),
    ...(o['column'] !== undefined ? { column: text(o['column'], 'the column', 300) } : {}),
    ...(by !== undefined
      ? {
          by: {
            column: text(by['column'], 'by', 300),
            ...(by['step'] !== undefined ? { step: one(by['step'], [...UNITS, 'weekday'], 'step') as 'day' } : {}),
          },
        }
      : {}),
    where:
      o['where'] === undefined
        ? []
        : Array.isArray(o['where']) && o['where'].length <= 12
          ? o['where'].map(readTest)
          : bad('up to 12 conditions'),
    ...(days !== undefined ? { days: { column: text(days['column'], 'the days', 300), period: readPeriod(days['period']) } } : {}),
    ...(o['against'] !== undefined
      ? { against: o['against'] === 'before' || o['against'] === 'year_before' ? o['against'] : readPeriod(o['against']) }
      : {}),
    ...(o['top'] !== undefined ? { top: Math.min(50, Math.max(1, Math.trunc(num(o['top'], 'top', 1000)))) } : {}),
    ...(o['order'] !== undefined ? { order: one(o['order'], ['most', 'least', 'change'] as const, 'order') } : {}),
    ...(o['mean'] === true ? { mean: true as const } : {}),
    ...(o['share'] === true ? { share: true as const } : {}),
    ...(o['mark'] !== undefined ? { mark: list(o['mark'], 'mark', 50) } : {}),
    ...(having !== undefined
      ? { having: { than: one(having['than'], ['over', 'under'] as const, 'than'), n: num(having['n'], 'n') } }
      : {}),
    ...(o['columns'] !== undefined ? { columns: list(o['columns'], 'columns', 12) } : {}),
  };
  const wrong = checkView(view, t);
  if (wrong.length > 0)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `${wrong[0]!.charAt(0).toUpperCase()}${wrong[0]!.slice(1)}.`, {
      context: { reason: 'not_drawn' },
    });
  return { view, table: t };
}
export { behind, draw };

// ---- the board -----------------------------------------------------------------------------------------------------------------------

export interface Pin {
  readonly pinId: string;
  readonly view: View;
  readonly title?: string;
  readonly by: string;
  readonly at: string;
  /** Seen by everybody here, not only by the one who keeps it. */
  readonly shared: boolean;
  readonly place: number;
  readonly ended?: string;
}
export interface PinShown {
  readonly pin: Pin;
  readonly title: string;
  readonly picture?: Picture;
  /** Why it cannot be drawn: said on the board, never left out of it. */
  readonly problem?: string;
}
const pinKey = (id: string) => {
  if (!/^bd_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('no such picture');
  return `board/${id}.json`;
};
export const listPins = async (c: Where, me: string): Promise<Pin[]> =>
  (await listDocs<Pin>(store(c), 'board'))
    .filter((p) => p.ended === undefined && (p.shared || p.by === me))
    .sort((a, b) => a.place - b.place || a.at.localeCompare(b.at));
export function showPin(p: Pin, tables: readonly Table[], today: number): PinShown {
  const t = tables.find((x) => x.id === p.view.table);
  const wrong = checkView(p.view, t);
  if (wrong.length > 0 || t === undefined)
    return { pin: p, title: p.title ?? 'A picture', problem: `${wrong[0]!.charAt(0).toUpperCase()}${wrong[0]!.slice(1)}.` };
  const picture = draw(p.view, t, today);
  return { pin: p, title: p.title ?? titleOf(p.view, t, today), picture };
}
export async function keepPin(
  c: Where,
  view: View,
  title: string | undefined,
  shared: boolean,
  by: string,
  now = new Date(),
): Promise<Pin> {
  const all = await listPins(c, by);
  const same = all.find((p) => p.by === by && JSON.stringify(p.view) === JSON.stringify(view));
  if (same !== undefined) return same;
  if (all.length >= PICTURE_LIMITS.board) return bad(`a board holds up to ${PICTURE_LIMITS.board} pictures`);
  const pin: Pin = {
    pinId: `bd_${randomBytes(10).toString('hex')}`,
    view,
    ...(title !== undefined ? { title: text(title, 'the title', PICTURE_LIMITS.title) } : {}),
    by,
    at: now.toISOString(),
    shared,
    place: Math.max(0, ...all.map((p) => p.place)) + 1,
  };
  await updateDoc<Pin>(store(c), c.workspace.workspaceId, pinKey(pin.pinId), () => pin);
  return pin;
}
export async function getPin(c: Where, id: string, me: string): Promise<Pin> {
  const cur = await readDoc<Pin>(store(c), pinKey(id));
  if (cur === undefined || cur.ended !== undefined || (!cur.shared && cur.by !== me)) throw new NotFoundError('no such picture');
  return cur;
}
export const changePin = async (c: Where, cur: Pin, f: (p: Pin) => Pin): Promise<Pin> =>
  (await updateDoc<Pin>(store(c), c.workspace.workspaceId, pinKey(cur.pinId), (x) => f(x ?? cur)))!;

// ---- a first look --------------------------------------------------------------------------------------------------------------------

/** A few pictures of what is here, for somebody who has not asked anything yet: one or two of each file, the newest first. */
export function firstLook(all: readonly Table[], today: number, most = 6): Drawn[] {
  // what is kept track of has a board of its own; it is drawn here only where there is nothing else to look at
  const others = all.filter((t) => !t.id.startsWith('t:'));
  const tables = others.some((t) => suggestViews(t).length > 0) ? others : all;
  const each = tables.slice(0, 8).map((t) => suggestViews(t).map((view): Drawn => ({ view, picture: draw(view, t, today) })));
  const out: Drawn[] = [];
  for (let k = 0; k < 4 && out.length < most; k++) for (const e of each) if (e[k] !== undefined && out.length < most) out.push(e[k]!);
  return out;
}
