/**
 * ADR 0147 — answers go where they belong: into the empty cells of the list they were asked for, written the way the list writes such things.
 * What stands in a cell already is changed only where a person here said so, or where it was the same one's own answer before. The file
 * somebody brought is never touched: the list as it is now takes its place here, as with every list XO works on. Where there is no such file,
 * the answers are a list of their own.
 */
import { headerKey, type PlanWorkspace } from '@xo/understanding';
import { inTheirWay, isGap, PAGE_COLUMN, sameAnswer, stateOf, type Ask, type Person } from '@xo/gather';
import { csv, excel, sheetNames, type List } from '@xo/list-work';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { seriesOf } from '../finished/service.js';
import { listsIn, LIST_FILES } from '../list-jobs/lists.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType, type SourceRecord } from '../sources/source.js';
import type { Where } from '../ways/service.js';
import { print } from '../whole-jobs/rows.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { changeGathering, type Gathering } from './store.js';

const sources = (c: Where) => new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
/** What an answer is in a cell. */
export function cellOf(a: Ask, x: Person['answers'][string], column: readonly string[]): string {
  if (x.files !== undefined) return x.files.map((f) => f.name).join(', ');
  return x.value === undefined ? '' : inTheirWay(a, x.value, column);
}
/** Answers that may stand in the list: given, and with nothing left to look at. */
const settled = (p: Person, piece: string) =>
  p.answers[piece] !== undefined && p.answers[piece]!.cannot === undefined && stateOf(p, piece) === 'in';

interface Filled {
  readonly list: List;
  readonly cells: number;
}
/** The list with every settled answer in it, or nothing where none is missing from it. `heads`: columns it gets in any case. */
export function filledList(g: Gathering, list: List, heads: readonly string[] = []): Filled | undefined {
  const at = (h: string) => list.head.findIndex((x) => headerKey(x) === headerKey(h));
  const key = g.key === undefined ? -1 : at(g.key);
  if (key < 0) return undefined;
  const rows = new Map<string, number[]>();
  list.rows.forEach((r, i) => {
    const v = (r.cells[key] ?? '').trim();
    if (v !== '') rows.set(print(v), [...(rows.get(print(v)) ?? []), i]);
  });
  const head = [...list.head];
  const cells = list.rows.map((r) => [...r.cells]);
  let n = 0;
  const columns = new Map<string, number>();
  for (const a of g.asks) {
    const k = at(a.column ?? a.title);
    if (k >= 0) columns.set(a.id, k);
  }
  for (const p of g.people)
    for (const x of p.pieces) {
      if (!settled(p, x.id)) continue;
      const a = g.asks.find((y) => y.id === x.ask)!;
      const y = p.answers[x.id]!;
      let k = columns.get(a.id);
      if (k === undefined) {
        k = head.push(a.column ?? a.title) - 1;
        columns.set(a.id, k);
      }
      const have = k < list.head.length ? list.rows.map((r) => r.cells[k!] ?? '') : [];
      const cell = cellOf(a, y, have);
      if (cell === '') continue;
      for (const row of x.rows)
        for (const i of rows.get(row) ?? []) {
          const now = (cells[i]![k] ?? '').trim();
          if (now === cell || (now !== '' && sameAnswer(a, now, cell, g.order[a.id]))) continue;
          const own = (y.before ?? []).some((b) => sameAnswer(a, now, b, g.order[a.id]) || now === inTheirWay(a, b, have));
          if (!isGap(now) && y.by === undefined && !own) continue;
          while (cells[i]!.length <= k) cells[i]!.push('');
          cells[i]![k] = cell;
          n++;
        }
    }
  const more = heads.filter((h) => !head.some((x) => headerKey(x) === headerKey(h)));
  head.push(...more);
  if (n === 0 && more.length === 0) return undefined;
  return { list: { ...list, head, rows: list.rows.map((r, i) => ({ ...r, cells: head.map((_h, k) => cells[i]![k] ?? '') })) }, cells: n };
}
const keep = (c: Where, g: Gathering, name: string, ext: string, bytes: Uint8Array, origin: NonNullable<SourceRecord['origin']>) =>
  storeSourceBytes(
    {
      workspace: c.workspace,
      dataConfig: c.dataConfig,
      identityId: g.by,
      audit: async (entry) => {
        await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({ ...entry, actor: { identityId: 'gatherings', kind: 'system' } });
      },
    },
    name,
    ext,
    inferMediaType(ext, undefined),
    bytes,
    origin,
  );
const busy = new Map<string, Promise<unknown>>();
/** One at a time for a gathering: two answers in the same second must not make two lists. */
function alone<T>(id: string, f: () => Promise<T>): Promise<T> {
  const p = (busy.get(id) ?? Promise.resolve()).then(f, f);
  const quiet = p.catch(() => undefined).then(() => (busy.get(id) === mine ? busy.delete(id) : undefined));
  const mine: Promise<unknown> = quiet;
  busy.set(id, mine);
  return p;
}

/** Puts what is settled into the list; answers how many cells were filled. */
export function fillIn(c: Where, g0: Gathering, ws: () => Promise<PlanWorkspace>, now = new Date()): Promise<Gathering> {
  return alone(g0.gatherId, async () => {
    const { getGathering } = await import('./store.js');
    const g = await getGathering(c, g0.gatherId);
    if (g.mode === 'open') return ownList(c, g, now);
    if (!g.fill || !g.people.some((p) => p.pieces.some((x) => settled(p, x.id)))) return g;
    const d = (await ws()).datasets.find((x) => x.id === g.about);
    if (d === undefined) return g;
    let cells = 0;
    let last: string | undefined;
    const files: { rec: SourceRecord; lists: readonly List[] }[] = [];
    for (const doc of d.documents) {
      const rec = await sources(c).get(doc.sourceId);
      if (rec.ok && LIST_FILES.has(rec.value.extension) && !files.some((x) => x.rec.sourceId === doc.sourceId))
        files.push({ rec: rec.value, lists: await listsIn(c, rec.value) });
    }
    // a list in several files gets a new column in all of them, or it would be two lists
    const first = files.flatMap((x) => x.lists.map((l) => ({ l, f: filledList(g, l) })));
    const heads = [...new Set(first.flatMap((x) => x.f?.list.head.filter((h) => !x.l.head.includes(h)) ?? []))];
    for (const { rec: record, lists } of files) {
      const rec = { value: record };
      const mineIs = (l: List) => g.key !== undefined && l.head.some((h) => headerKey(h) === headerKey(g.key!));
      const done = lists.map((l) => filledList(g, l, mineIs(l) ? heads : []));
      if (done.every((x) => x === undefined)) continue;
      const out = lists.map((l, i) => done[i]?.list ?? l);
      const ext = rec.value.extension === '.csv' && out.length === 1 ? '.csv' : '.xlsx';
      const names = sheetNames(out.map((l) => l.name));
      const bytes =
        ext === '.csv'
          ? new TextEncoder().encode(
              csv(
                out[0]!.head,
                out[0]!.rows.map((r) => r.cells),
              ),
            )
          : excel(out.map((l, i) => ({ name: names[i]!, head: l.head, rows: l.rows.map((r) => r.cells) })));
      // the version XO wrote a moment ago makes room for this one; the file somebody brought stays
      const o = rec.value.origin;
      const mine = o?.kind === 'list-work' && o.jobId === g.gatherId;
      const from = mine ? o.sourceId : rec.value.sourceId;
      const name = ext === rec.value.extension ? rec.value.originalFilename : `${rec.value.originalFilename.replace(/\.[^.]*$/, '')}${ext}`;
      const s = await keep(c, g, name, ext, bytes, {
        kind: 'list-work',
        jobId: g.gatherId,
        sourceId: from,
        series: seriesOf(rec.value),
        as: g.about!,
      });
      if (mine) await sources(c).delete(rec.value.sourceId);
      cells += done.reduce((n, x) => n + (x?.cells ?? 0), 0);
      last = s.sourceId;
    }
    if (last === undefined) return g;
    return changeGathering(c, g.gatherId, (x) => ({
      ...x,
      filled: { sourceId: last!, at: now.toISOString(), cells: (x.filled?.cells ?? 0) + cells },
    }));
  });
}

/**
 * The answers as rows: one for each person, or for each row they were asked about. With `pageOf`, each one's own page and address stand there
 * too, for whoever sends the links another way.
 */
export function answersTable(
  g: Gathering,
  pageOf?: (person: string) => string,
): {
  readonly head: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly look: ReadonlySet<string>;
} {
  const named = g.mode === 'open' ? [] : [g.key !== undefined ? 'Name' : 'Who'];
  const several = g.people.some((p) => p.pieces.some((x) => x.of !== undefined));
  const head = [
    ...named,
    ...(several ? ['About'] : []),
    ...g.asks.map((a) => a.title),
    ...(g.mode === 'open' ? ['Given on'] : ['Where it stands']),
    ...(pageOf !== undefined ? ['Email', PAGE_COLUMN] : []),
  ];
  const look = new Set<string>();
  const rows: string[][] = [];
  for (const p of g.people) {
    if (g.mode === 'open' && Object.keys(p.answers).length === 0) continue;
    const parts = several ? [...new Set(p.pieces.map((x) => x.of ?? ''))] : [undefined];
    for (const of of parts) {
      const cells = g.asks.map((a) => {
        const x =
          p.pieces.find((y) => y.ask === a.id && (of === undefined || (y.of ?? '') === of)) ??
          p.pieces.find((y) => y.ask === a.id && y.of === undefined);
        const y = x === undefined ? undefined : p.answers[x.id];
        if (y === undefined) return x === undefined ? 'Had it already' : '';
        if (y.cannot !== undefined) return `Cannot give it${y.cannot !== '' ? `: ${y.cannot}` : ''}`;
        return cellOf(a, y, []);
      });
      g.asks.forEach((a, k) => {
        const x = p.pieces.find((y) => y.ask === a.id);
        if (x !== undefined && stateOf(p, x.id) === 'look') look.add(`${rows.length}:${k + named.length + (several ? 1 : 0)}`);
      });
      const at = Object.values(p.answers)
        .map((y) => y.at)
        .sort()
        .at(-1);
      rows.push([
        ...(named.length > 0 ? [p.label] : []),
        ...(several ? [of ?? ''] : []),
        ...cells.map((x) => (g.mode === 'open' && x === 'Had it already' ? '' : x)),
        g.mode === 'open'
          ? (at ?? '').slice(0, 10)
          : p.off !== undefined
            ? 'Not for them'
            : p.pieces.every((x) => p.answers[x.id] !== undefined)
              ? 'Done'
              : Object.keys(p.answers).length > 0
                ? 'Some of it'
                : 'Nothing yet',
        ...(pageOf !== undefined ? [p.email ?? '', p.off === undefined ? pageOf(p.id) : ''] : []),
      ]);
    }
  }
  return { head, rows, look };
}
const stem = (s: string): string =>
  s
    .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Answers';
export function answersFile(
  g: Gathering,
  pageOf?: (person: string) => string,
): { readonly name: string; readonly type: string; readonly bytes: Buffer } {
  const t = answersTable(g, pageOf);
  return {
    name: `${stem(g.name)}.xlsx`,
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    bytes: excel([{ name: sheetNames([stem(g.name)])[0]!, head: t.head, rows: t.rows, marked: (r, k) => t.look.has(`${r}:${k}`) }]),
  };
}
/** Answers through the page anybody may open: a list of this workspace, which grows. */
async function ownList(c: Where, g: Gathering, now: Date): Promise<Gathering> {
  const t = answersTable(g);
  const n = t.rows.reduce((k, r) => k + r.filter((x) => x !== '').length, 0);
  if (t.rows.length === 0 || g.filled?.cells === n) return g;
  const before = g.filled?.sourceId;
  const s = await keep(c, g, `${stem(g.name)}.csv`, '.csv', new TextEncoder().encode(csv(t.head, t.rows)), {
    kind: 'list-work',
    jobId: g.gatherId,
    sourceId: before ?? g.gatherId,
    series: `g:${g.gatherId}`,
  });
  const next = await changeGathering(c, g.gatherId, (x) => ({ ...x, filled: { sourceId: s.sourceId, at: now.toISOString(), cells: n } }));
  if (before !== undefined) await sources(c).delete(before);
  return next;
}
