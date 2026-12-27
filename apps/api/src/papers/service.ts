/**
 * ADR 0144 — papers dropped into the chat become a table: a row for each paper, or for each line on them, and every value with its place on
 * the paper it came from. ADR 0145 — what somebody settles holds, and what they show once is known on the next paper of that make; the next
 * paper adds its own row.
 *
 * The papers are never changed, no value is made up, and no paper leaves this server unless this workspace chose a model that may read it.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { columnsOf, csv, excel, isGroup, type SheetOut } from '@xo/list-work';
import {
  ENDING,
  columnKey,
  doubles,
  foundIn,
  framePrints,
  groupsOf,
  knowPile,
  listAll,
  norm,
  placeOf,
  plain,
  pointedAt,
  readAsk,
  readKnown,
  sameMake,
  sameSender,
  spotOf,
  suggest,
  titleOf,
  wantOf,
  type Asked,
  type Known,
  type LineCell,
  type Read,
  type Spot,
  type Want,
} from '@xo/papers';
import type { AuditActor } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { currentSources } from '../finished/service.js';
import { LIST_FILES, listsIn } from '../list-jobs/lists.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType, type SourceRecord } from '../sources/source.js';
import { readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import {
  allTables,
  getTable,
  isPaper,
  keepPlace,
  newTableId,
  PAPER_LIMITS,
  placesHere,
  sourcesOf,
  state,
  tableKey,
  tablesOf,
  wordsOf,
  type CellKept,
  type PaperKept,
  type PaperTable,
  type RowKept,
} from './store.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

// ---- reading ----------------------------------------------------------------------------------------------------------------------------

/** Names on this business's own lists: a paper's heading is written the way they are, and a name a picture blurs is held against them. */
async function namesHere(c: Where): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  let lists = 0;
  for (const x of (await currentSources(c)).values()) {
    if (!LIST_FILES.has(x.record.extension) || lists >= 12) continue;
    for (const l of await listsIn(c, x.record).catch(() => [])) {
      lists++;
      for (const col of columnsOf(l)) {
        if (col.is !== 'person' && !isGroup(col.name)) continue;
        for (const r of l.rows.slice(0, 5000)) {
          const v = (r.cells[col.k] ?? '').trim();
          if (v.length < 4 || v.length > 60 || /\d{3}/.test(v) || out.size >= 20_000) continue;
          const p = plain(v);
          // the same name written as a heading somewhere does not take the place of the one written plainly
          if (!out.has(p) || out.get(p) === out.get(p)!.toUpperCase()) out.set(p, v);
          if (p.replace(ENDING, '').length >= 5 && !out.has(p.replace(ENDING, ''))) out.set(p.replace(ENDING, ''), v);
        }
      }
    }
  }
  return out;
}

const keptOf = (r: Read | LineCell | undefined): CellKept | null => {
  if (r === undefined) return null;
  if (!('score' in r))
    return { value: r.value, text: r.text, kind: r.kind, spot: r.spot, ...(r.blurred === true ? { doubt: 'blurred' as const } : {}) };
  return {
    value: r.value,
    text: r.text,
    kind: r.kind,
    spot: r.spot,
    ...(r.label !== '' ? { label: r.label.slice(0, 60) } : {}),
    ...(r.currency !== undefined ? { currency: r.currency } : {}),
    ...(r.doubt !== undefined ? { doubt: r.doubt } : {}),
    ...(r.others.length > 0 ? { others: r.others.slice(0, 3) } : {}),
  };
};
export const cellKey = (paper: string, column: { readonly title: string; readonly want?: Want }, line?: number): string =>
  `${paper}${line !== undefined ? `#${line}` : ''}|${column.want !== undefined ? columnKey(column.want) : norm(column.title)}`;

/** Every paper that is read, known by its words; one that is gone or cannot be read any more is left out. */
async function knownOf(c: Where, t: PaperTable): Promise<{ readonly known: Known[]; readonly sure: ReadonlySet<string> }> {
  const papers: { id: string; paper: NonNullable<Awaited<ReturnType<typeof wordsOf>>> }[] = [];
  const todo = t.papers.filter((p) => p.state === 'read' && p.twice === undefined);
  const got = new Map<string, Awaited<ReturnType<typeof wordsOf>>>();
  const queue = [...todo];
  await Promise.all(
    [0, 1].map(async () => {
      for (let p = queue.shift(); p !== undefined; p = queue.shift()) got.set(p.sourceId, await wordsOf(c, p));
    }),
  );
  for (const p of todo) {
    const w = got.get(p.sourceId);
    if (w !== undefined) papers.push({ id: p.sourceId, paper: w });
  }
  return knowPile(papers);
}

/** The table as the papers and what was settled make it, worked out anew. */
export async function build(c: Where, t: PaperTable): Promise<PaperTable> {
  const { known, sure } = await knownOf(c, t);
  if (known.length === 0)
    return {
      ...t,
      columns: t.columns.length > 0 ? t.columns : (t.wants ?? []).map((w) => ({ title: w.title, kind: w.kind, want: w })),
      rows: [],
    };
  const taught = await placesHere(c, t.by);
  const o = { taught, sure, names: await namesHere(c) };
  let columns: PaperTable['columns'];
  let rows: RowKept[];
  if (t.lines) {
    const all = listAll(known, t.wants ?? [], (w) => readKnown(known, w, o));
    columns = all.columns;
    rows = all.rows.slice(0, PAPER_LIMITS.rows).map((r) => ({ paper: r.id, line: r.line, cells: r.cells.map(keptOf) }));
  } else {
    const wants = t.wants ?? suggest(groupsOf(known));
    columns = wants.map((w) => ({ title: w.title, kind: w.kind, want: w }));
    rows = readKnown(known, wants, o).map((r) => ({ paper: r.id, cells: r.values.map(keptOf) }));
  }
  // a paper that writes its sign on one amount means it for the others
  const signs = new Map(
    known.map((k) => {
      const all = new Set(k.laid.cells.flatMap((x) => foundIn(x.text).flatMap((f) => (f.currency !== undefined ? [f.currency] : []))));
      return [k.id, all.size === 1 ? [...all][0] : undefined] as const;
    }),
  );
  rows = rows.map((r) => {
    const cells = r.cells.map((x, i) => {
      const k = cellKey(r.paper, columns[i]!, r.line);
      if (k in t.settled) return t.settled[k]!;
      return (x === null || x.doubt === 'guess') && t.helped?.[k] !== undefined ? t.helped[k]! : x;
    });
    const sign = signs.get(r.paper);
    return {
      ...r,
      cells:
        sign === undefined ? cells : cells.map((x) => (x?.kind === 'money' && x.currency === undefined ? { ...x, currency: sign } : x)),
    };
  });
  const papers = t.lines ? t.papers : twiceIn(t, rows, columns);
  const gone = new Set(papers.filter((p) => p.twice !== undefined).map((p) => p.sourceId));
  return { ...t, columns, rows: rows.filter((r) => !gone.has(r.paper)), papers };
}
/** The same paper once more: the same number from the same sender, or nothing that differs. It is shown, and not counted. */
function twiceIn(t: PaperTable, rows: readonly RowKept[], columns: PaperTable['columns']): readonly PaperKept[] {
  const wants = columns.flatMap((x) => (x.want !== undefined ? [x.want] : []));
  if (wants.length !== columns.length) return t.papers;
  const same = doubles(
    rows.map((r) => ({ id: r.paper, values: r.cells.map((x) => (x === null ? undefined : ({ value: x.value } as Read))) })),
    wants,
  );
  return same.size === 0 ? t.papers : t.papers.map((p) => (same.has(p.sourceId) ? { ...p, twice: same.get(p.sourceId)! } : p));
}

const change = async (c: Where, id: string, f: (t: PaperTable) => PaperTable | Promise<PaperTable>): Promise<PaperTable> => {
  const t = await updateDoc<PaperTable>(state(c), c.workspace.workspaceId, tableKey(id), async (now) =>
    now === undefined ? undefined : f(now),
  );
  if (t === undefined) throw new NotFoundError('no such table of papers');
  return t;
};

/** Papers that wait are read two at a time, in this process; a table whose reading was cut off goes on when it is looked at. */
const reading = new Map<string, Promise<void>>();
export const settled = async (id: string): Promise<void> => reading.get(id) ?? undefined;
export type Helper = (c: Where, t: PaperTable) => Promise<PaperTable>;
export function goOnReading(c: Where, id: string, help?: Helper): Promise<void> {
  const have = reading.get(id);
  if (have !== undefined) return have;
  const p = (async () => {
    const t = await readDoc<PaperTable>(state(c), tableKey(id));
    if (t === undefined) return;
    const queue = t.papers.filter((x) => x.state === 'waiting');
    let shown = 0;
    await Promise.all(
      [0, 1].map(async () => {
        for (let x = queue.shift(); x !== undefined; x = queue.shift()) {
          const paper = x;
          const w = await wordsOf(c, paper);
          const enough = w !== undefined && w.read.some((p) => p.words.length > 0);
          const next: PaperKept = enough
            ? {
                ...paper,
                state: 'read',
                pages: w.pages,
                ...(w.cut === true ? { cut: true as const } : {}),
                from: w.read.some((p) => p.from === 'picture') ? 'picture' : 'text',
                make: framePrints(knowPile([{ id: paper.sourceId, paper: w }]).known[0]!).slice(0, 140),
              }
            : { ...paper, state: 'unread', why: w === undefined ? 'file' : 'nothing' };
          // the rows are worked out as papers come in, but not for every single one of a large pile
          const last = queue.length === 0;
          const due = last || Date.now() - shown > 900;
          if (due) shown = Date.now();
          await change(c, id, async (now) => {
            const papers = now.papers.map((q) => (q.sourceId === paper.sourceId ? next : q));
            return due ? build(c, { ...now, papers }) : { ...now, papers };
          });
        }
      }),
    );
    let done = await change(c, id, (now) => build(c, now));
    if (done.wants === undefined && !done.lines) done = await intoPiles(c, done);
    if (help !== undefined) for (const one of [done.tableId, ...(done.also ?? [])]) await helped(c, one, help);
    await refreshKept(c, id);
  })()
    .catch(() => undefined)
    .finally(() => reading.delete(id));
  reading.set(id, p);
  return p;
}
async function helped(c: Where, id: string, help: Helper) {
  const t = await readDoc<PaperTable>(state(c), tableKey(id));
  if (t === undefined) return;
  const after = await help(c, t).catch(() => t);
  if (after === t) return;
  const found = after.rows.flatMap((r) =>
    r.cells.flatMap((x, i) => (x?.by === 'model' ? [[cellKey(r.paper, after.columns[i]!, r.line), x] as const] : [])),
  );
  // kept beside the table, so that it is still there when the papers are read again
  await change(c, id, (now) =>
    build(c, {
      ...now,
      ...(found.length > 0 ? { helped: { ...now.helped, ...Object.fromEntries(found) } } : {}),
      ...(after.tried !== undefined ? { tried: after.tried } : {}),
    }),
  );
}

/** What a name for a table is made of: what the papers are, and who sent them where that is one. */
function nameFor(known: readonly Known[], rows: readonly RowKept[], columns: PaperTable['columns']): string {
  const titles = new Map<string, number>();
  for (const k of known) titles.set(titleOf(k), (titles.get(titleOf(k)) ?? 0) + 1);
  const [title, n] = [...titles].sort((a, b) => b[1] - a[1])[0] ?? ['Papers', 0];
  const what = n >= known.length * 0.6 ? title : 'Papers';
  const i = columns.findIndex((x) => x.want?.concept === 'sender');
  const from = new Set(i < 0 ? [] : rows.map((r) => String(r.cells[i]?.value ?? '')));
  const one = [...from][0];
  return from.size === 1 && one !== undefined && one !== '' && known.length > 1 ? `${what} from ${one}`.slice(0, 80) : what;
}

/** A mixed drop is sorted: papers that ask for quite other columns go into a table of their own. */
async function intoPiles(c: Where, t: PaperTable): Promise<PaperTable> {
  const { known } = await knownOf(c, t);
  // what XO suggested holds from here on: another paper or a value put right does not change the columns under somebody's hands
  const name = (x: PaperTable, k: readonly Known[]): PaperTable => ({
    ...x,
    name: x.name === 'Papers' ? nameFor(k, x.rows, x.columns) : x.name,
    wants: x.columns.flatMap((y) => (y.want !== undefined ? [y.want] : [])),
  });
  if (known.length < 2) return change(c, t.tableId, (now) => name(now, known));
  const by = new Map<string, Known[]>();
  for (const k of known) by.set(titleOf(k), [...(by.get(titleOf(k)) ?? []), k]);
  const piles: { of: Known[]; asks: Set<string> }[] = [];
  for (const of of [...by.values()].sort((a, b) => b.length - a.length)) {
    const asks = new Set(suggest(groupsOf(of)).map((w) => w.concept ?? w.own.join('+')));
    const at = piles.find((p) => {
      const both = [...asks].filter((x) => p.asks.has(x));
      return both.includes('total') || both.length >= Math.max(2, Math.min(asks.size, p.asks.size) * 0.6);
    });
    if (at !== undefined) at.of.push(...of);
    else piles.push({ of, asks });
  }
  if (piles.length < 2 || piles.length > 6) return change(c, t.tableId, (now) => name(now, known));
  const others: string[] = [];
  for (const p of piles.slice(1)) {
    const ids = new Set(p.of.map((k) => k.id));
    const own: PaperTable = await build(c, {
      ...t,
      tableId: newTableId(),
      papers: t.papers.filter((x) => ids.has(x.sourceId)),
      columns: [],
      rows: [],
      settled: {},
    });
    const { also: _a, ...one } = name(own, p.of);
    await updateDoc<PaperTable>(state(c), c.workspace.workspaceId, tableKey(one.tableId), () => one);
    others.push(one.tableId);
  }
  const rest = new Set(piles.slice(1).flatMap((p) => p.of.map((k) => k.id)));
  return change(c, t.tableId, async (now) =>
    name({ ...(await build(c, { ...now, papers: now.papers.filter((x) => !rest.has(x.sourceId)) })), also: others }, piles[0]!.of),
  );
}

// ---- asking -----------------------------------------------------------------------------------------------------------------------------

/** Something to be said about the papers, not taken off them: that is a conversation, and goes to the model where there is one. */
const TALK =
  /\b(?:why|explain|summar\w*|compare|translat\w*|rewrite|reply|answer (?:this|them|it)|draft|write (?:a|an|back)|what does (?:it|this|that|the) (?:say|mean)|mean(?:s|ing)?|clause|section|paragraph|opinion|think|should|legal|allowed|difference between|proofread|review)\b/i;
const TABLE =
  /\b(?:tables?|lists?|spread ?sheets?|sheets?|excel|csv|columns?|rows?|extract|itemi[sz]e|digiti[sz]e|type (?:it |this |these |them )?(?:up|out|in)|pull out|scan (?:it |this |these |them )?in|log|register|data)\b/i;

const QUESTION = /^(?:which|who|is|are|does|do|has|have|did|was|were|can|could|should)\b.*\?\s*$/i;
const TAKE =
  /^(?:(?:please|can you|could you|i need(?: you)? to|help me)\s+)*(?:get|pull|take|find|collect|copy|note|grab|pick out|list|read out)\s+(?:me\s+)?(?:out\s+)?the\s.*\b(?:from|on|off|in)\s+(?:each|every|all|these|this|them|the)\b/i;

/** Whether what was said with these papers asks for what stands on them. */
export function asksForTable(text: string, papers: number): Asked | undefined {
  const t = text.trim();
  const a = readAsk(t);
  if (t === '') return a;
  if (TALK.test(t) || t.length > 600) return undefined;
  // more than can be talked about at once: they become a table, and what was asked of them is said to be still open
  if (papers > 3 && QUESTION.test(t) && !a.wants.some((w) => w.concept !== undefined) && !a.sum && !a.lines)
    return { ...a, wants: [], left: [t.slice(0, 80)] };
  if (TABLE.test(t) || a.lines || a.sum || a.into !== undefined || papers > 3) return a;
  // "get the address and rent from each lease"
  if (TAKE.test(t) && a.wants.length > 0 && a.left.length === 0 && a.wants.every((w) => w.own.length <= 2)) return a;
  // "what is the total on this?", "supplier, date and amount"
  const sure = a.wants.length > 0 && a.left.length === 0 && a.wants.every((w) => w.concept !== undefined || w.own.length <= 2);
  if (sure && a.wants.some((w) => w.concept !== undefined) && !/^(?:is|are|does|do|can|did|has|have|was|were)\b/i.test(t)) return a;
  return a.wants.length === 0 && a.left.length === 0 && t.length < 60 ? a : undefined;
}

const paperOf = (r: SourceRecord, now: Date, fresh = false): PaperKept => ({
  sourceId: r.sourceId,
  name: r.originalFilename,
  digest: r.digestSha256,
  state: 'waiting',
  at: now.toISOString(),
  ...(fresh ? { fresh: true as const } : {}),
});

export async function startTable(
  c: Where,
  by: string,
  o: {
    readonly text: string;
    readonly asked: Asked;
    readonly records: readonly SourceRecord[];
    readonly help?: Helper;
    readonly now?: Date;
    readonly waitMs?: number;
  },
): Promise<PaperTable> {
  const now = o.now ?? new Date();
  const mine = await tablesOf(c, by);
  const seen = new Set<string>();
  const papers = o.records.filter((r) => !seen.has(r.digestSha256) && seen.add(r.digestSha256)).map((r) => paperOf(r, now));
  // "add these to my bills"
  if (o.asked.into !== undefined) {
    const into = byName(mine, o.asked.into);
    if (into !== undefined)
      return addPapers(c, into, o.records, {
        now,
        fresh: true,
        ...(o.help !== undefined ? { help: o.help } : {}),
        ...(o.waitMs !== undefined ? { waitMs: o.waitMs } : {}),
      });
  }
  if (mine.length >= PAPER_LIMITS.tables) {
    const old = mine.filter((t) => t.every === undefined && t.kept === undefined).at(-1);
    if (old !== undefined) await state(c).delete(tableKey(old.tableId));
  }
  const wants = o.asked.wants.length > 0 ? o.asked.wants : undefined;
  const t: PaperTable = {
    schema: 'xo.papers.v1',
    tableId: newTableId(),
    name: o.asked.into !== undefined ? o.asked.into.replace(/^./, (x) => x.toUpperCase()).slice(0, 80) : 'Papers',
    asked: o.text.slice(0, 600),
    by,
    at: now.toISOString(),
    lines: o.asked.lines,
    sum: o.asked.sum,
    ...(wants !== undefined ? { wants } : {}),
    ...(o.asked.left.length > 0 ? { left: o.asked.left.slice(0, 5) } : {}),
    columns: (wants ?? []).map((w) => ({ title: w.title, kind: w.kind, want: w })),
    papers,
    rows: [],
    settled: {},
  };
  await updateDoc<PaperTable>(state(c), c.workspace.workspaceId, tableKey(t.tableId), () => t);
  await waitFor(goOnReading(c, t.tableId, o.help), o.waitMs ?? 3500);
  let out = await getTable(c, t.tableId, by);
  if (reading.get(t.tableId) === undefined) out = await named(c, out, mine);
  // dropped without a word, and one of theirs goes on with papers like these: that is where they belong
  const on = mine.find((x) => x.tableId === out.like && x.every !== undefined);
  if (o.text.trim() === '' && on !== undefined && out.also === undefined) return mergeInto(c, out, on);
  return out;
}
const waitFor = (p: Promise<unknown>, ms: number): Promise<unknown> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise((r) => (timer = setTimeout(r, ms)))]).finally(() => clearTimeout(timer));
};
const byName = (tables: readonly PaperTable[], said: string): PaperTable | undefined => {
  const n = norm(said);
  return (
    tables.find((t) => norm(t.name) === n) ??
    tables.find(
      (t) =>
        (t.kept !== undefined || t.every !== undefined) &&
        norm(t.name)
          .split(' ')
          .some((w) => n.split(' ').includes(w)),
    )
  );
};
/** The name a table gets once it is read, and the one it looks like. */
async function named(c: Where, t: PaperTable, mine: readonly PaperTable[]): Promise<PaperTable> {
  const like = mine.find(
    (x) =>
      (x.kept !== undefined || x.every !== undefined) &&
      x.lines === t.lines &&
      t.papers.filter((p) => p.make !== undefined).length > 0 &&
      t.papers.every((p) => p.make === undefined || x.papers.some((q) => sameMake(p.make!, q.make ?? []) >= 0.5)),
  );
  const { known } = t.name === 'Papers' ? await knownOf(c, t) : { known: [] };
  if (like === undefined && known.length === 0) return t;
  return change(c, t.tableId, (now) => ({
    ...now,
    ...(now.name === 'Papers' && known.length > 0 ? { name: nameFor(known, now.rows, now.columns) } : {}),
    ...(like !== undefined ? { like: like.tableId } : {}),
  }));
}

// ---- changing it ------------------------------------------------------------------------------------------------------------------------

/** More papers for the same table: each is read like the others. */
export async function addPapers(
  c: Where,
  t: PaperTable,
  records: readonly SourceRecord[],
  o: { readonly now?: Date; readonly fresh?: boolean; readonly help?: Helper; readonly waitMs?: number } = {},
): Promise<PaperTable> {
  const now = o.now ?? new Date();
  if (t.papers.length + records.length > PAPER_LIMITS.papers) return refuse(`a table takes up to ${PAPER_LIMITS.papers} papers`, 'full');
  await change(c, t.tableId, (x) => {
    const have = new Set(x.papers.map((p) => p.digest));
    return {
      ...x,
      papers: [
        ...x.papers,
        ...records.filter((r) => !have.has(r.digestSha256) && have.add(r.digestSha256)).map((r) => paperOf(r, now, o.fresh === true)),
      ],
    };
  });
  await waitFor(goOnReading(c, t.tableId, o.help), o.waitMs ?? 3500);
  return getTable(c, t.tableId, t.by);
}
export async function dropPaper(c: Where, t: PaperTable, sourceId: string): Promise<PaperTable> {
  if (!t.papers.some((p) => p.sourceId === sourceId)) throw new NotFoundError('that paper is not in this table');
  const out = await change(c, t.tableId, (now) =>
    build(c, {
      ...now,
      papers: now.papers
        .filter((p) => p.sourceId !== sourceId)
        .map(({ twice, ...p }) => (twice === sourceId || twice === undefined ? p : { ...p, twice })),
    }),
  );
  await refreshKept(c, t.tableId);
  return out;
}
/** The two are two after all: counted again. */
export async function countPaper(c: Where, t: PaperTable, sourceId: string): Promise<PaperTable> {
  const out = await change(c, t.tableId, async (now) => {
    const b = await build(c, { ...now, papers: now.papers.map(({ twice: _t, ...p }) => p) });
    // looked at and said to be another one: the others stay as they were found
    return b.papers.some((p) => p.sourceId === sourceId && p.twice !== undefined)
      ? {
          ...b,
          papers: b.papers.map((p) => (p.sourceId === sourceId ? (({ twice: _x, ...q }) => q)(p) : p)),
          rows: (await rowsWith(c, b, sourceId)).rows,
        }
      : b;
  });
  await refreshKept(c, t.tableId);
  return out;
}
async function rowsWith(c: Where, t: PaperTable, sourceId: string): Promise<{ readonly rows: readonly RowKept[] }> {
  const one = await build(c, {
    ...t,
    papers: t.papers.filter((p) => p.sourceId === sourceId).map(({ twice: _t, ...p }) => p),
    wants: t.columns.flatMap((x) => (x.want !== undefined ? [x.want] : [])),
  });
  return { rows: [...t.rows.filter((r) => r.paper !== sourceId), ...one.rows] };
}

/** Columns as somebody wants them: what stays, in its order, and new ones in their words. */
export async function setColumns(c: Where, t: PaperTable, titles: readonly string[], lines = t.lines, help?: Helper): Promise<PaperTable> {
  const have = new Map(t.columns.map((x) => [x.title.toLowerCase(), x]));
  const wants: Want[] = [];
  for (const s of titles) {
    const w = have.get(s.trim().toLowerCase())?.want ?? wantOf(s);
    if (w === undefined || (w.concept === undefined && w.own.length === 0)) return bad(`XO cannot tell what “${s.slice(0, 40)}” would be`);
    if (!wants.some((x) => x.title.toLowerCase() === w.title.toLowerCase())) wants.push(w);
  }
  if (wants.length === 0 && !lines) return bad('a table needs a column');
  await change(c, t.tableId, (now) => {
    const { wants: _x, ...x } = now;
    return build(c, { ...x, lines, ...(wants.length > 0 ? { wants } : {}) });
  });
  if (help !== undefined) await waitFor(helped(c, t.tableId, help), 8000);
  await refreshKept(c, t.tableId);
  return getTable(c, t.tableId, t.by);
}

/** What somebody typed, as the column takes it: a day, an amount, or their words. */
export function typed(
  s: string,
  kind: string,
): { readonly value: string | number; readonly kind: CellKept['kind']; readonly currency?: string } {
  const t = s.trim().slice(0, 300);
  const f = foundIn(t).find(
    (x) =>
      x.kind === kind || (kind === 'money' && x.kind === 'number') || (kind === 'number' && (x.kind === 'money' || x.kind === 'percent')),
  );
  if (f !== undefined && (kind === 'date' || kind === 'money' || kind === 'number' || kind === 'percent'))
    return { value: f.value, kind: kind as CellKept['kind'], ...(f.currency !== undefined ? { currency: f.currency } : {}) };
  if (kind === 'date' || kind === 'money' || kind === 'number')
    return bad(kind === 'date' ? 'that is not a day XO knows, like 14 Nov 2026' : 'that is not a number');
  return { value: t, kind: kind === 'any' ? 'text' : (kind as CellKept['kind']) };
}

export type Fix =
  | { readonly is: 'right' }
  | { readonly is: 'other'; readonly n: number }
  | { readonly is: 'value'; readonly value: string }
  | { readonly is: 'spot'; readonly spot: Spot }
  | { readonly is: 'nothing' };
/** One value settled by a person; what it shows about papers of that make is kept, and the others are read again by it. */
export async function settle(
  c: Where,
  t: PaperTable,
  paper: string,
  column: number,
  line: number | undefined,
  fix: Fix,
  /** May they say it for everybody here? */
  forAll = false,
): Promise<{ readonly table: PaperTable; readonly also: number }> {
  const col = t.columns[column];
  const row = t.rows.find((r) => r.paper === paper && r.line === line);
  const kept = t.papers.find((p) => p.sourceId === paper);
  if (col === undefined || row === undefined || kept === undefined) throw new NotFoundError('there is no such value in this table');
  const was = row.cells[column] ?? null;
  let next: CellKept | null;
  let show: { readonly spot: Spot } | undefined;
  if (fix.is === 'nothing') next = null;
  else if (fix.is === 'right') {
    if (was === null) return bad('there is no value here to be right');
    const { doubt: _d, others: _o, ...x } = was;
    next = { ...x, by: 'person' };
  } else if (fix.is === 'other') {
    const o = was?.others?.[fix.n];
    if (was === null || o === undefined) return bad('there is no such other value');
    next = {
      value: o.value,
      text: o.text,
      kind: was.kind,
      spot: o.spot,
      ...(o.label !== '' ? { label: o.label } : {}),
      ...(was.currency !== undefined ? { currency: was.currency } : {}),
      by: 'person',
    };
    // a name that is known here in another spelling stands in the same place: nothing to learn from
    if (JSON.stringify(o.spot) !== JSON.stringify(was.spot)) show = { spot: o.spot };
  } else {
    const w = await wordsOf(c, kept);
    const k = w === undefined ? undefined : knowPile([{ id: paper, paper: w }]).known[0]!;
    if (fix.is === 'spot') {
      const want = col.want ?? { title: col.title, own: [], kind: col.kind };
      const p = k === undefined ? undefined : pointedAt(k, want, fix.spot);
      if (p === undefined) return refuse('there is nothing XO can read at that place; type it instead', 'nothing_there');
      next = { ...keptOf(p.read)!, by: 'person' };
      show = { spot: p.read.spot };
    } else {
      const v = typed(fix.value, col.kind);
      const at = k === undefined ? undefined : placeOf(k, v.value);
      const spot = at !== undefined ? spotOf(at.words, at.page) : undefined;
      next = {
        ...v,
        text: fix.value.trim().slice(0, 300),
        ...(spot !== undefined ? { spot } : was?.spot !== undefined ? { spot: was.spot } : {}),
        by: 'person',
      };
      // it stands somewhere else on the paper than XO looked: worth knowing for the next one
      if (
        spot !== undefined &&
        (was?.spot === undefined || Math.abs(was.spot.y0 - spot.y0) + Math.abs(was.spot.x0 - spot.x0) > 0.01 || was.spot.page !== spot.page)
      )
        show = { spot };
    }
  }
  if (show !== undefined && col.want !== undefined && line === undefined) {
    const w = await wordsOf(c, kept);
    const k = w === undefined ? undefined : knowPile([{ id: paper, paper: w }]).known[0]!;
    const p = k === undefined ? undefined : pointedAt(k, col.want, show.spot);
    if (p !== undefined && p.taught.frame.length >= 3)
      await keepPlace(c, p.taught, t.by, forAll, (a, b) => sameMake(a, b) >= 0.5 && sameSender(a, b) !== false);
  }
  const before = new Map(t.rows.map((r) => [`${r.paper}#${r.line ?? ''}`, r.cells[column]?.value ?? null]));
  const out = await change(c, t.tableId, (now) => build(c, { ...now, settled: { ...now.settled, [cellKey(paper, col, line)]: next } }));
  const at = out.columns.findIndex((x) => x.title === col.title);
  const also = out.rows.filter(
    (r) =>
      r.paper !== paper &&
      before.has(`${r.paper}#${r.line ?? ''}`) &&
      before.get(`${r.paper}#${r.line ?? ''}`) !== (r.cells[at]?.value ?? null),
  ).length;
  await refreshKept(c, t.tableId);
  return { table: out, also };
}
/** All that XO was unsure of, right as it stands. */
export async function allRight(c: Where, t: PaperTable): Promise<PaperTable> {
  const out = await change(c, t.tableId, (now) => {
    const more: Record<string, CellKept | null> = {};
    for (const r of now.rows)
      r.cells.forEach((x, i) => {
        if (x?.doubt === undefined) return;
        const { doubt: _d, others: _o, ...y } = x;
        more[cellKey(r.paper, now.columns[i]!, r.line)] = { ...y, by: 'person' };
      });
    return build(c, { ...now, settled: { ...now.settled, ...more } });
  });
  await refreshKept(c, t.tableId);
  return out;
}
export const rename = (c: Where, t: PaperTable, name: string): Promise<PaperTable> =>
  name.trim() === '' ? bad('a name is needed') : change(c, t.tableId, (now) => ({ ...now, name: name.trim().slice(0, 80) }));

/** The papers of one table go into another, with what was settled about them. */
export async function mergeInto(c: Where, t: PaperTable, into: PaperTable): Promise<PaperTable> {
  if (into.tableId === t.tableId) return bad('a table cannot go into itself');
  if (into.papers.length + t.papers.length > PAPER_LIMITS.papers)
    return refuse(`a table takes up to ${PAPER_LIMITS.papers} papers`, 'full');
  const out = await change(c, into.tableId, (now) => {
    const have = new Set(now.papers.map((p) => p.digest));
    return build(c, {
      ...now,
      papers: [
        ...now.papers,
        ...t.papers.filter((p) => !have.has(p.digest)).map(({ twice: _t, ...p }) => ({ ...p, fresh: true as const })),
      ],
      settled: { ...t.settled, ...now.settled },
      ...(t.helped !== undefined || now.helped !== undefined ? { helped: { ...t.helped, ...now.helped } } : {}),
    });
  });
  await state(c).delete(tableKey(t.tableId));
  await refreshKept(c, into.tableId);
  return out;
}
export async function forget(c: Where, t: PaperTable): Promise<void> {
  await state(c).delete(tableKey(t.tableId));
}

// ---- taking it --------------------------------------------------------------------------------------------------------------------------

const plainCell = (x: CellKept | null): string => (x === null ? '' : typeof x.value === 'number' ? String(x.value) : x.value);
/** What a cell looks like in a file: an amount with its sign, a day a workbook knows as one. */
const shown = (x: CellKept | null): string =>
  x === null
    ? ''
    : x.kind === 'money' && typeof x.value === 'number'
      ? `${x.currency !== undefined && x.currency.length === 1 ? x.currency : ''}${x.value.toFixed(2)}`
      : x.kind === 'percent'
        ? `${x.value}%`
        : plainCell(x);
const heads = (t: PaperTable): string[] => {
  const seen = new Set<string>();
  return [...t.columns.map((x) => x.title), 'Paper'].map((h) => {
    let out = h;
    for (let i = 2; seen.has(out.toLowerCase()); i++) out = `${h} ${i}`;
    seen.add(out.toLowerCase());
    return out;
  });
};
export function fileOf(
  t: PaperTable,
  as: 'xlsx' | 'csv',
  /** Amounts with their sign, for a list that is kept here: it says which column is money, and of which kind. */
  signed = false,
): { readonly name: string; readonly type: string; readonly bytes: Buffer } {
  const names = new Map(t.papers.map((p) => [p.sourceId, p.name]));
  const stem =
    t.name
      .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Papers';
  const head = heads(t);
  if (as === 'csv')
    return {
      name: `${stem}.csv`,
      type: 'text/csv; charset=utf-8',
      bytes: Buffer.from(
        csv(
          head,
          t.rows.map((r) => [...r.cells.map(signed ? shown : plainCell), names.get(r.paper) ?? '']),
        ),
        'utf8',
      ),
    };
  const sheets: SheetOut[] = [
    {
      name: stem,
      head,
      rows: t.rows.map((r) => [...r.cells.map(shown), names.get(r.paper) ?? '']),
      marked: (row, k) => t.rows[row]?.cells[k]?.doubt !== undefined,
    },
  ];
  const open = t.rows.flatMap((r) =>
    r.cells.flatMap((x, i) =>
      x === null
        ? [[t.columns[i]!.title, '', 'Not found on the paper', names.get(r.paper) ?? '']]
        : x.doubt !== undefined
          ? [[t.columns[i]!.title, shown(x), 'To be looked at', names.get(r.paper) ?? '']]
          : [],
    ),
  );
  if (open.length > 0) sheets.push({ name: 'To look at', head: ['Column', 'Value', 'Why', 'Paper'], rows: open });
  return { name: `${stem}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: excel(sheets) };
}
export const markUsed = (c: Where, t: PaperTable, how: 'file' | 'here'): Promise<PaperTable> =>
  change(c, t.tableId, (now) => (now.used !== undefined ? now : { ...now, used: { at: new Date().toISOString(), how } }));

const actorOf = (by: string): AuditActor => ({ identityId: by, kind: 'user' });
/** The table as a list of this workspace, which pictures, watches, ways and whole jobs read like any other; each change takes its place. */
export async function keepHere(c: Where, t: PaperTable, actor: AuditActor = actorOf(t.by)): Promise<PaperTable> {
  if (t.rows.length === 0) return refuse('there is nothing in this table yet', 'empty');
  const f = fileOf(t, 'csv', true);
  const source = await storeSourceBytes(
    {
      workspace: c.workspace,
      dataConfig: c.dataConfig,
      identityId: t.by,
      audit: async (entry) => {
        await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({ ...entry, actor });
      },
    },
    f.name,
    '.csv',
    inferMediaType('.csv', undefined),
    f.bytes,
    { kind: 'list-work', jobId: t.tableId, sourceId: t.papers[0]!.sourceId, series: `p:${t.tableId}` },
  );
  const before = t.kept?.sourceId;
  const out = await change(c, t.tableId, (now) => ({
    ...now,
    kept: { sourceId: source.sourceId, at: new Date().toISOString() },
    used: now.used ?? { at: new Date().toISOString(), how: 'here' },
  }));
  // the one before was the same list, a value earlier: only the newest is kept
  if (before !== undefined && before !== source.sourceId) await sourcesOf(c).delete(before);
  return out;
}
/** A list that is kept here says what the table says. */
async function refreshKept(c: Where, id: string): Promise<void> {
  const t = await readDoc<PaperTable>(state(c), tableKey(id));
  if (t?.kept === undefined || t.rows.length === 0) return;
  await keepHere(c, t);
}

// ---- the next paper ---------------------------------------------------------------------------------------------------------------------

export async function keepGoing(c: Where, t: PaperTable, on: boolean, now = new Date()): Promise<PaperTable> {
  if (!on)
    return change(c, t.tableId, (x) => {
      const { every: _e, ...rest } = x;
      return rest;
    });
  const here = [...(await currentSources(c)).values()].filter((x) => isPaper(x.record)).map((x) => x.record.sourceId);
  // columns that were suggested are the ones that hold from now on
  return change(c, t.tableId, (x) => ({
    ...x,
    ...(x.wants === undefined && !x.lines ? { wants: x.columns.flatMap((y) => (y.want !== undefined ? [y.want] : [])) } : {}),
    every: { at: now.toISOString(), seen: here },
  }));
}
/** Papers that came since: one that looks like those of a table goes into it; the others are none of its business. */
export async function papersDue(
  c: Where,
  tables: readonly PaperTable[],
  help?: Helper,
  now = new Date(),
): Promise<readonly { readonly table: PaperTable; readonly added: number }[]> {
  const going = tables.filter((t) => t.every !== undefined);
  if (going.length === 0) return [];
  // what somebody outside was asked for came for that, and for no table (ADR 0147)
  const all = [...(await currentSources(c)).values()].map((x) => x.record).filter((r) => isPaper(r) && r.origin?.kind !== 'gathered');
  const out: { table: PaperTable; added: number }[] = [];
  const taken = new Set<string>();
  for (const t of going) {
    const seen = new Set([...t.every!.seen, ...t.papers.map((p) => p.sourceId)]);
    const fresh = all.filter((r) => !seen.has(r.sourceId) && !taken.has(r.sourceId)).slice(0, 60);
    if (fresh.length === 0) continue;
    const add: SourceRecord[] = [];
    for (const r of fresh) if (await belongs(c, t, r)) add.push(r);
    add.forEach((r) => taken.add(r.sourceId));
    await change(c, t.tableId, (x) =>
      x.every === undefined ? x : { ...x, every: { ...x.every, seen: [...x.every.seen, ...fresh.map((r) => r.sourceId)].slice(-3000) } },
    );
    if (add.length === 0) continue;
    const have = new Set(t.papers.map((p) => p.digest));
    const really = add.filter((r) => !have.has(r.digestSha256));
    if (really.length === 0) continue;
    const table = await addPapers(c, t, really, { now, fresh: true, waitMs: 120_000, ...(help !== undefined ? { help } : {}) });
    out.push({ table, added: really.length });
  }
  return out;
}
async function belongs(c: Where, t: PaperTable, r: SourceRecord): Promise<boolean> {
  const w = await wordsOf(c, { sourceId: r.sourceId, name: r.originalFilename, digest: r.digestSha256 });
  if (w === undefined || !w.read.some((p) => p.words.length > 0)) return false;
  const k = knowPile([{ id: r.sourceId, paper: w }]).known[0]!;
  const make = framePrints(k);
  if (t.papers.some((p) => sameMake(make, p.make ?? []) >= 0.5)) return true;
  // another sender's paper of the same kind: it is called the same, and says what the columns ask, plainly
  if (t.lines || titleOf(k) === 'Papers') return false;
  const wants = t.columns.flatMap((x) => (x.want !== undefined ? [x.want] : []));
  const words = await Promise.all(
    t.papers
      .filter((p) => p.state === 'read')
      .slice(0, 40)
      .map((p) => wordsOf(c, p)),
  );
  const titles = new Set(words.flatMap((x, i) => (x === undefined ? [] : [titleOf(knowPile([{ id: String(i), paper: x }]).known[0]!)])));
  if (!titles.has(titleOf(k))) return false;
  const found = readKnown([k], wants)[0]!.values.filter((v) => v !== undefined && v.score >= 0.7).length;
  return found >= Math.max(2, wants.length * 0.7);
}
/** They have looked: what came by itself is no news any more. */
export const looked = (c: Where, t: PaperTable): Promise<PaperTable> =>
  t.papers.some((p) => p.fresh === true)
    ? change(c, t.tableId, (now) => ({ ...now, papers: now.papers.map(({ fresh: _f, ...p }) => p) }))
    : Promise.resolve(t);

// ---- showing it -------------------------------------------------------------------------------------------------------------------------

export interface TableShown {
  readonly tableId: string;
  readonly name: string;
  readonly at: string;
  readonly state: 'reading' | 'ready';
  readonly read: number;
  readonly of: number;
  readonly lines: boolean;
  readonly sum: boolean;
  readonly left: readonly string[];
  readonly columns: readonly { readonly title: string; readonly kind: string; readonly sum?: number; readonly currency?: string }[];
  readonly rows: readonly RowKept[];
  /** `who`: whose paper it is, as the table says it. */
  readonly papers: readonly (Omit<PaperKept, 'make' | 'digest'> & { readonly who?: string })[];
  /** How many values XO wants looked at, and how many no paper gives. */
  readonly asks: number;
  readonly empty: number;
  readonly every: boolean;
  readonly kept?: { readonly sourceId: string; readonly name: string };
  readonly also: readonly { readonly tableId: string; readonly name: string; readonly papers: number }[];
  readonly like?: { readonly tableId: string; readonly name: string; readonly papers: number };
  /** Makes of papers where somebody here showed XO the place of a value. */
  readonly shown: number;
}
export async function showTable(c: Where, t: PaperTable): Promise<TableShown> {
  if (t.papers.some((p) => p.state === 'waiting') && !reading.has(t.tableId)) void goOnReading(c, t.tableId);
  const other = async (id: string) => {
    const x = await readDoc<PaperTable>(state(c), tableKey(id)).catch(() => undefined);
    return x === undefined || x.by !== t.by ? [] : [{ tableId: x.tableId, name: x.name, papers: x.papers.length }];
  };
  const also = (await Promise.all((t.also ?? []).map(other))).flat();
  const like = t.like === undefined ? undefined : (await other(t.like))[0];
  const places = await placesHere(c, t.by);
  const makes = t.papers.flatMap((p) => (p.make !== undefined ? [p.make] : []));
  const by = t.columns.findIndex((x) => x.want?.concept === 'sender');
  const who = by >= 0 ? by : t.columns.findIndex((x) => x.kind === 'name');
  return {
    tableId: t.tableId,
    name: t.name,
    at: t.at,
    state: t.papers.some((p) => p.state === 'waiting') || reading.has(t.tableId) ? 'reading' : 'ready',
    read: t.papers.filter((p) => p.state !== 'waiting').length,
    of: t.papers.length,
    lines: t.lines,
    sum: t.sum,
    left: t.left ?? [],
    columns: t.columns.map((x, i) => {
      const cells = t.rows.flatMap((r) => (r.cells[i] === null || r.cells[i] === undefined ? [] : [r.cells[i]!]));
      const signs = new Set(cells.map((y) => y.currency ?? ''));
      // amounts of one currency are added up; anything else is not a sum
      const money =
        cells.length > 1 &&
        cells.every((y) => y.kind === 'money' && typeof y.value === 'number') &&
        [...signs].filter((s) => s !== '').length <= 1;
      const sign = [...signs].find((s) => s !== '');
      return {
        title: x.title,
        kind: x.kind === 'any' ? (cells[0]?.kind ?? 'text') : x.kind,
        ...(money && !/\b(?:price|rate|each|unit)\b/i.test(x.title)
          ? {
              sum: Math.round(cells.reduce((a, y) => a + (y.value as number), 0) * 100) / 100,
              // some with a sign and some without: the sum does not claim one
              ...(sign !== undefined && !signs.has('') ? { currency: sign } : {}),
            }
          : {}),
      };
    }),
    rows: t.rows,
    papers: t.papers.map(({ make: _m, digest: _d, ...p }) => {
      const x = who < 0 ? undefined : t.rows.find((r) => r.paper === (p.twice ?? p.sourceId))?.cells[who];
      return { ...p, ...(x !== null && x !== undefined ? { who: plainCell(x) } : {}) };
    }),
    asks: t.rows.reduce((n, r) => n + r.cells.filter((x) => x?.doubt !== undefined).length, 0),
    empty: t.rows.reduce((n, r) => n + r.cells.filter((x) => x === null).length, 0),
    every: t.every !== undefined,
    ...(t.kept !== undefined ? { kept: { sourceId: t.kept.sourceId, name: t.name } } : {}),
    also,
    ...(like !== undefined ? { like } : {}),
    shown: new Set(places.filter((p) => makes.some((m) => sameMake(m, p.frame) >= 0.5)).map((p) => p.column)).size,
  };
}
/** Papers that count as work done: each once, in the month its table was taken or kept. */
export const usedPapers = async (c: Where): Promise<{ readonly at: string }[]> =>
  (await allTables(c)).flatMap((t) =>
    t.used === undefined
      ? []
      : t.papers.filter((p) => p.state === 'read' && p.twice === undefined).map((p) => ({ at: p.at > t.used!.at ? p.at : t.used!.at })),
  );
/** What a person's tables have for them: papers that came by themselves. */
export const newsFor = async (
  c: Where,
  by: string,
): Promise<{ readonly tableId: string; readonly name: string; readonly added: number; readonly asks: number }[]> =>
  (await tablesOf(c, by)).flatMap((t) => {
    const added = t.papers.filter((p) => p.fresh === true);
    if (added.length === 0) return [];
    const ids = new Set(added.map((p) => p.sourceId));
    return [
      {
        tableId: t.tableId,
        name: t.name,
        added: added.length,
        asks: t.rows.filter((r) => ids.has(r.paper)).reduce((n, r) => n + r.cells.filter((x) => x?.doubt !== undefined).length, 0),
      },
    ];
  });
