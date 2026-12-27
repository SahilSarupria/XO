/**
 * ADR 0134 — tell me when. A person points at rows or at a figure, and XO looks for them: when the files change and once a day besides,
 * without a model. It says a thing once, and again only after it went away and came back; and when it cannot look any more it says that.
 *
 *   watches/<wt_…>.json    what is looked for, for whom, what was there the last time (as fingerprints), and what was said
 */
import { createHash, randomBytes } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { checkView, draw, titleOf, written, type Table, type View } from '@xo/pictures';
import { slotsSince, type PlanWorkspace, type Schedule } from '@xo/understanding';
import { checkWant, condWords, rowsOfWant, type Want } from '@xo/ways';
import { beginning, tryPage, writeDraft } from '../drafts/service.js';
import { currentSources } from '../finished/service.js';
import { tablesHere, todayOf } from '../pictures/service.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { rowKeys, worldOf, type Where } from '../ways/service.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';

export type WatchOn =
  /** Another row like these. */
  | { readonly kind: 'rows'; readonly want: Want; /** At a time of day or week, whoever is on it then. */ readonly schedule?: Schedule }
  /** A figure past a number: the total, any of its bars, or the latest day, week or month that is over. */
  | { readonly kind: 'figure'; readonly view: View; readonly than: 'over' | 'under'; readonly n: number }
  /** A figure at a time of day or week, whatever it is. */
  | { readonly kind: 'regular'; readonly view: View; readonly schedule: Schedule }
  /** ADR 0138: a page written afresh at a time of day or week, for the person to look at. */
  | { readonly kind: 'page'; readonly ask: string; readonly schedule: Schedule };
export interface Told {
  readonly at: string;
  readonly line: string;
  readonly count: number;
  /** XO cannot look any more, and says why. */
  readonly blind?: true;
  readonly seen?: string;
  /** The page that was written then. */
  readonly draftId?: string;
}
export interface Watch {
  readonly schema: 'xo.watch.v1';
  readonly watchId: string;
  readonly name: string;
  readonly on: WatchOn;
  readonly by: string;
  readonly at: string;
  /** By email as well as in XO, where the instance can send any. */
  readonly mail: boolean;
  /** Fingerprints of what was there the last time XO looked. */
  readonly there: readonly string[];
  /** How many rows, or the figure, the last time. */
  readonly now?: string;
  readonly looked?: string;
  /** What the files were then: nothing is worked out again while they are the same and the day is. */
  readonly mark?: string;
  readonly lastSlot?: string;
  readonly blind?: string;
  readonly told: readonly Told[];
  readonly ended?: string;
}
export const WATCH_LIMITS = { watches: 60, there: 20_000, told: 40 } as const;
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const keyOf = (id: string) => {
  if (!/^wt_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('no such watch');
  return `watches/${id}.json`;
};
const print = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;

export const allWatches = async (c: Where): Promise<Watch[]> =>
  (await listDocs<Watch>(store(c), 'watches')).filter((w) => w.ended === undefined).sort((a, b) => b.at.localeCompare(a.at));
export const watchesOf = async (c: Where, by: string): Promise<Watch[]> => (await allWatches(c)).filter((w) => w.by === by);
export async function getWatch(c: Where, id: string, by: string): Promise<Watch> {
  const w = await readDoc<Watch>(store(c), keyOf(id));
  if (w === undefined || w.ended !== undefined || w.by !== by) throw new NotFoundError('no such watch');
  return w;
}
const change = async (c: Where, id: string, f: (w: Watch) => Watch): Promise<Watch> =>
  (await updateDoc<Watch>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such watch');
    return f(cur);
  }))!;

interface Look {
  /** What is there now, each with its fingerprint. */
  readonly there: readonly { readonly key: string; readonly label: string }[];
  readonly now: string;
}
class Blind extends Error {}
/** What a watch sees now. Throws `Blind`, with the reason in words, when it cannot be looked at. */
async function look(
  c: Where,
  on: WatchOn,
  ws: () => Promise<PlanWorkspace>,
  tables: () => Promise<readonly Table[]>,
  now: Date,
): Promise<Look> {
  if (on.kind === 'rows') {
    const world = await ws();
    const wrong = checkWant(on.want, world);
    if (wrong !== undefined) throw new Blind(wrong);
    const b = await rowsOfWant(on.want, world, now.toISOString().slice(0, 10));
    if (b === undefined) throw new Blind('the rows cannot be read any more');
    const d = world.datasets.find((x) => x.id === on.want.about)!;
    return { there: rowKeys(d, b.items).map((x) => ({ key: print(x.key), label: x.label })), now: n(b.items.length, 'row') };
  }
  if (on.kind === 'page') {
    const p = await tryPage(c, on.ask, now);
    if (p === undefined) throw new Blind('there is nothing here to write it from');
    return { there: [], now: `${p.title}. ${beginning(p)}`.slice(0, 300) };
  }
  const all = await tables();
  const t = all.find((x) => x.id === on.view.table);
  const wrong = checkView(on.view, t);
  if (wrong.length > 0 || t === undefined) throw new Blind(wrong[0] ?? 'the rows are not here any more');
  const p = draw(on.view, t, todayOf(now));
  const value = p.value ?? null;
  if (on.kind === 'regular') return { there: [], now: `${written(value, p.unit)}${p.says !== undefined ? `. ${p.says}` : ''}` };
  const past = (v: number | null) => v !== null && (on.than === 'over' ? v > on.n : v < on.n);
  const limit = `${on.than} ${written(on.n, p.unit)}`;
  // a day that is still going on is not a low one
  const done = (p.points ?? []).filter((x) => x.open !== true && x.value !== null);
  if (on.view.by?.step !== undefined && on.view.by.step !== 'weekday') {
    const last = done.at(-1);
    return {
      there:
        last !== undefined && past(last.value)
          ? [{ key: print(last.key), label: `${last.label}: ${written(last.value, p.unit)}, ${limit}` }]
          : [],
      now: last === undefined ? 'nothing yet' : `${last.label}: ${written(last.value, p.unit)}`,
    };
  }
  if (on.view.by !== undefined)
    return {
      there: done
        .filter((x) => past(x.value))
        .map((x) => ({ key: print(x.key), label: `${x.label}: ${written(x.value, p.unit)}, ${limit}` })),
      now: written(value, p.unit),
    };
  return {
    there: past(value) ? [{ key: 'all', label: `${written(value, p.unit)}, ${limit}` }] : [],
    now: written(value, p.unit),
  };
}

/** What the files are now, so that nothing is worked out twice. */
async function markOf(c: Where, now: Date): Promise<string> {
  const s = [...(await currentSources(c)).values()];
  return print(
    `${now.toISOString().slice(0, 10)}|${s
      .map((x) => `${x.key}:${x.record.digestSha256}`)
      .sort()
      .join('|')}`,
  );
}

export async function keepWatch(
  c: Where,
  i: { readonly on: WatchOn; readonly name?: string; readonly mail?: boolean },
  by: string,
  now = new Date(),
): Promise<Watch> {
  const mine = await watchesOf(c, by);
  const same = mine.find((w) => JSON.stringify(w.on) === JSON.stringify(i.on));
  if (same !== undefined) return same;
  if (mine.length >= WATCH_LIMITS.watches) throw new XoError(ErrorCode.INVALID_ARGUMENT, `up to ${WATCH_LIMITS.watches} watches`);
  const world = memo(() => worldOf(c, by));
  const tables = memo(() => tablesHere(c, now));
  const seen = await look(c, i.on, world, tables, now).catch((e: unknown) => {
    if (e instanceof Blind) throw new XoError(ErrorCode.PRECONDITION_FAILED, `XO cannot look at that: ${e.message}.`);
    throw e;
  });
  const w: Watch = {
    schema: 'xo.watch.v1',
    watchId: `wt_${randomBytes(10).toString('hex')}`,
    name: (i.name ?? (await nameOf(i.on, world, tables, now))).slice(0, 200),
    on: i.on,
    by,
    at: now.toISOString(),
    mail: i.mail === true,
    // what is there already was seen when it was asked for: it is not news
    there: seen.there.map((x) => x.key).slice(0, WATCH_LIMITS.there),
    now: seen.now,
    looked: now.toISOString(),
    mark: await markOf(c, now),
    ...(timeOf(i.on) !== undefined ? { lastSlot: slotOf(timeOf(i.on)!, now) ?? '' } : {}),
    told: [],
  };
  await updateDoc<Watch>(store(c), c.workspace.workspaceId, keyOf(w.watchId), () => w);
  return w;
}
const memo = <T>(f: () => Promise<T>): (() => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= f());
};
async function nameOf(on: WatchOn, ws: () => Promise<PlanWorkspace>, tables: () => Promise<readonly Table[]>, now: Date): Promise<string> {
  if (on.kind === 'rows') {
    const d = (await ws()).datasets.find((x) => x.id === on.want.about)!;
    return `${d.label}${on.want.where.length > 0 ? `: ${on.want.where.map(condWords).join(', ')}` : ''}`;
  }
  if (on.kind === 'page') return `${on.ask.charAt(0).toUpperCase()}${on.ask.slice(1)}`;
  const t = (await tables()).find((x) => x.id === on.view.table)!;
  const title = titleOf(on.view, t, todayOf(now));
  if (on.kind === 'regular') return title;
  const p = draw(on.view, t, todayOf(now));
  return `${title}: ${on.than} ${written(on.n, p.unit)}`;
}
export const endWatch = (c: Where, w: Watch, now = new Date()) => change(c, w.watchId, (x) => ({ ...x, ended: now.toISOString() }));
export const seenWatch = (c: Where, w: Watch, now = new Date()) =>
  change(c, w.watchId, (x) => ({ ...x, told: x.told.map((t) => (t.seen === undefined ? { ...t, seen: now.toISOString() } : t)) }));
export const mailWatch = (c: Where, w: Watch, mail: boolean) => change(c, w.watchId, (x) => ({ ...x, mail }));

/** The latest time it was due: one that passed while XO was not running is said when it runs again. */
const slotOf = (s: Schedule, now: Date): string | undefined => slotsSince(s, now, undefined)[0]?.key;
const timeOf = (on: WatchOn): Schedule | undefined => (on.kind === 'figure' ? undefined : on.schedule);
const some = (xs: readonly string[]) => `${xs.slice(0, 3).join('; ')}${xs.length > 3 ? `; and ${xs.length - 3} more` : ''}`.slice(0, 400);
/** A ledger changes without a file changing. */
const ofLedger = (on: WatchOn): boolean => on.kind === 'figure' && on.view.table.startsWith('ledger:');

/** Looks once at every watch of a workspace whose files or whose day changed. Returns what is news, for whom. */
export async function lookAgain(c: Where, now = new Date()): Promise<{ readonly watch: Watch; readonly told: Told }[]> {
  const all = await allWatches(c);
  if (all.length === 0) return [];
  const mark = await markOf(c, now);
  const tables = memo(() => tablesHere(c, now));
  const world = memo(() => worldOf(c, c.workspace.identityId));
  const out: { watch: Watch; told: Told }[] = [];
  for (const w of all) {
    const time = timeOf(w.on);
    const slot = time !== undefined ? slotOf(time, now) : undefined;
    if (time !== undefined ? slot === undefined || slot === w.lastSlot : w.mark === mark && !ofLedger(w.on)) continue;
    let seen: Look | undefined;
    let blind: string | undefined;
    try {
      seen = await look(c, w.on, world, tables, now);
    } catch (e) {
      if (!(e instanceof Blind)) throw e;
      blind = e.message;
    }
    let told: Told | undefined;
    if (blind !== undefined) {
      // said once, when it begins
      if (w.blind === undefined) told = { at: now.toISOString(), line: `XO cannot look any more: ${blind}`, count: 0, blind: true };
    } else if (time !== undefined)
      told = {
        at: now.toISOString(),
        line: seen!.there.length > 0 ? `${seen!.now}: ${some(seen!.there.map((x) => x.label))}` : seen!.now,
        count: 1,
      };
    else {
      const was = new Set(w.there);
      const fresh = seen!.there.filter((x) => !was.has(x.key));
      const labels = [...new Set(fresh.map((x) => x.label))];
      if (fresh.length > 0)
        told = {
          at: now.toISOString(),
          line: some(labels),
          count: fresh.length,
        };
    }
    if (told !== undefined && told.blind !== true && w.on.kind === 'page') {
      const d = await writeDraft(c, w.by, { asked: w.on.ask, now });
      if (d !== undefined) told = { ...told, draftId: d.draftId };
    }
    const next = await change(c, w.watchId, (x) => {
      const { blind: _b, ...rest } = x;
      return {
        ...rest,
        looked: now.toISOString(),
        mark,
        ...(slot !== undefined ? { lastSlot: slot } : {}),
        ...(seen !== undefined ? { there: seen.there.map((y) => y.key).slice(0, WATCH_LIMITS.there), now: seen.now } : {}),
        ...(blind !== undefined ? { blind } : {}),
        told: told !== undefined ? [...x.told, told].slice(-WATCH_LIMITS.told) : x.told,
      };
    });
    if (told !== undefined) out.push({ watch: next, told });
  }
  return out;
}

/** What was said to somebody and not looked at yet, the newest first. */
export async function newsFor(c: Where, by: string): Promise<{ readonly watchId: string; readonly name: string; readonly told: Told }[]> {
  return (await watchesOf(c, by))
    .flatMap((w) => w.told.filter((t) => t.seen === undefined).map((told) => ({ watchId: w.watchId, name: w.name, told })))
    .sort((a, b) => b.told.at.localeCompare(a.told.at));
}
export type { Where };
export { n as counted };
