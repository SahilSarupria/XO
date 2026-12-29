/**
 * ADR 0172 to 0174 — the part of the Ask box for what is kept track of: "a tracker for repairs", "Tom brought the projector back", "who still has something of ours?",
 * a table or a page somebody has already. What is said of a line is taken in any conversation where the thing itself is named; everything else only where a tracker
 * was spoken of last.
 */
import {
  bareAsk,
  bringIn,
  cap,
  isCode,
  LIMITS,
  linesFor,
  listInCode,
  low,
  readSaid,
  rootsOf,
  squash,
  tableIn,
  trackIn,
  type Rows,
  type Said,
  type Wanted,
} from '@xo/tracks';
import { XoError } from '@xo/errors';
import type { GovernedDeps } from '../chat/governed.js';
import { currentSources } from '../goals/workspace-view.js';
import { listsIn, LIST_FILES } from '../list-jobs/lists.js';
import { nameHere } from '../routines/service.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { recordTrack } from '../tracks/audit.js';
import { lineByModel, trackByModel } from '../tracks/model.js';
import { doSaid, showTrack, startTrack, type Changed, type Hand } from '../tracks/service.js';
import { allTracks, getTrack, inUse, pathFor, type KeptTrack } from '../tracks/store.js';
import { dayOf, marksShown } from '../tracks/view.js';
import { publicApi } from '../gather/store.js';
import type { Where } from '../ways/service.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { asksWhatGoes, asksWhatWasDone } from './ways.js';

export interface TrackAskOptions {
  readonly timezone: string;
  /** The tracker the last answer was, and the line it was about. */
  readonly last?: { readonly trackId: string; readonly line?: string } | undefined;
  /** The last answer was something else that is spoken of on. */
  readonly beside?: boolean;
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: () => void;
  readonly now?: Date;
}
/** One line with everything that was said of it, and the link to the page of whoever it is for. */
export function lineNow(c: Where, r: KeptTrack, id: string, now = new Date()) {
  const l = r.lines.find((x) => x.id === id);
  if (l === undefined) return undefined;
  return { id, marks: marksShown(r.track, l, dayOf(r, now)), ...(inUse(r) && l.off !== true ? { url: `${publicApi(c.env) ?? ''}${pathFor(c, r, id)}` } : {}) }; // prettier-ignore
}
export function trackAnswer(c: Where, x: Changed, now = new Date()): AskAnswer {
  const r = x.track;
  const line = x.line === undefined ? undefined : lineNow(c, r, x.line, now);
  return {
    kind: 'track',
    trackId: r.trackId,
    name: r.track.name,
    ...(x.said !== '' ? { said: x.said } : {}),
    ...(x.quiet === true ? { quiet: true as const } : {}),
    ...(x.line !== undefined ? { line: x.line } : {}),
    ...(x.show !== undefined ? { open: x.show } : {}),
    ...(x.lit !== undefined ? { lit: x.lit } : {}),
    ...(x.only !== undefined ? { only: x.only } : {}),
    ...(x.which !== undefined ? { which: x.which } : {}),
    ...(x.where !== undefined ? { where: x.where } : {}),
    ...(line !== undefined ? { opened: line } : {}),
    track: showTrack(r, now),
  };
}
const show = (c: Where, track: KeptTrack, said = '', now = new Date()): AskAnswer => trackAnswer(c, { track, said, quiet: true }, now);
/** Work for other parts of XO, said while a tracker stands there. */
const ELSE =
  /^(?:(?:please|now|ok|can you|could you)[,\s]+)*(?:write|send|e-?mail|draft|reply|remind|turn (?:this|it|that)|make|create|build|plan|compare|calculate|work out|explain|summari[sz]e|translate|draw|chart|plot|find|search|every|each|when(?:ever)?|if|tell me when|let me know|notify|upload|connect|open|go to|show me (?:the )?(?:sales|numbers|revenue)|help|what can you)\b/i;
/** Figures out of the lines are drawn by the pictures, which work on the same list. */
const FIGURES =
  /\b(?:charts?|graphs?|plot|diagram|bars?|pie|average|mean|median|sum of|total (?:amount|value|price|cost|of)|how much|trend|over time|per (?:month|week|day|year|stage|person|area|\p{L}+)|by (?:month|week|year|stage|status|person|area|day|size|amount|type|kind))\b/iu;
const audited = async (c: Where, me: string, x: Changed, s: Said, how: string): Promise<void> => {
  if (x.quiet === true) return;
  const event = s.kind === 'add' ? 'track.added' : s.kind === 'turn' ? 'track.moved' : s.kind === 'end' ? 'track.ended' : 'track.changed';
  await recordTrack(c, me, event, x.track.trackId, { how, lines: s.kind === 'add' ? s.lines.length : 1 });
};
async function done(c: Where, me: string, r: KeptTrack, s: Said, now: Date): Promise<AskAnswer> {
  try {
    const h: Hand = { by: me, name: await nameHere(c, me) };
    const x = await doSaid(c, r.trackId, h, s, now);
    await audited(c, me, x, s, 'said');
    return trackAnswer(c, x, now);
  } catch (e) {
    if (!(e instanceof XoError)) throw e;
    return show(c, await getTrack(c, r.trackId), e.message, now);
  }
}
/** A line that was said in many words is read once more by the workspace's model, where there is one; what it says has to stand there. */
async function betterRead(r: KeptTrack, s: Said, text: string, o: TrackAskOptions, now: Date): Promise<Said> {
  if (s.kind !== 'add' || s.lines.length !== 1 || o.model === undefined) return s;
  const one = s.lines[0]!;
  const n = Object.keys(one.values).length;
  if (one.note === undefined && (n >= 3 || rootsOf(text).length <= n * 3)) return s;
  const model = await o.model();
  if (model === undefined) return s;
  o.onModel?.();
  const got = await lineByModel(model, r.track, text, dayOf(r, now));
  if (got === undefined || Object.keys(got.values).length <= n) return s;
  return { ...s, lines: [{ ...one, ...got, values: { ...one.values, ...got.values } }] };
}
const isSure = (x: Said | undefined): x is Said =>
  x !== undefined && (x.kind === 'ask' || x.kind === 'add' || x.kind === 'turn' ? x.sure : true);
const led = (text: string, all: readonly KeptTrack[]): { readonly r: KeptTrack; readonly text: string } | undefined => {
  const t = text.trim();
  const r = [...all]
    .sort((a, b) => b.track.name.length - a.track.name.length)
    .find((x) => t.length > x.track.name.length + 3 && t.toLowerCase().startsWith(`${x.track.name.toLowerCase()}: `));
  return r === undefined ? undefined : { r, text: t.slice(r.track.name.length + 2).trim() };
};
/** Another list whose whole name was said, when that is more than what was said of the last one's name. */
function calledIn(text: string, all: readonly KeptTrack[], last: KeptTrack): KeptTrack | undefined {
  const said = new Set(rootsOf(text));
  const n = (r: KeptTrack): number => {
    const w = rootsOf(r.track.name);
    return w.length > 0 && w.every((x) => said.has(x)) ? w.length : 0;
  };
  const best = all.filter((r) => r.trackId !== last.trackId && n(r) > Math.max(1, n(last))).sort((a, b) => n(b) - n(a));
  return best[0];
}
/** "Which trackers do we have?" */
const OURS =
  /^\W*(?:(?:what|which)\s+(?:trackers|boards|lists)\b.{0,40}|(?:show|list)\s+(?:me\s+)?(?:(?:all|our|my|the|of)\s+)*(?:trackers|boards)\W*)$/i;

export async function askForTrack(c: Where, me: string, text: string, o: TrackAskOptions): Promise<AskAnswer | undefined> {
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined) return undefined;
  const now = o.now ?? new Date();
  const before = o.last === undefined ? undefined : await getTrack(c, o.last.trackId).catch(() => undefined);
  const wanted = trackIn(text);
  const all = (await allTracks(c)).filter(inUse);
  // "show me the bike repairs", said while the repairs are spoken of: the one whose longer name was said
  const other = before === undefined ? undefined : calledIn(text, all, before);
  const last = other ?? before;
  if (all.length > 0 && OURS.test(text)) return { kind: 'going' };
  // "Repairs: Mrs Kay's lamp is ready", also the answer to which one was meant
  const own = led(text, all);
  if (own !== undefined) {
    const s = readSaid(own.text, own.r.track, own.r.lines, { today: dayOf(own.r, now), own: true });
    if (s !== undefined) return done(c, me, own.r, await betterRead(own.r, s, own.text, o, now), now);
  }
  if (last !== undefined && last.ended === undefined && wanted?.sure !== true) {
    const s = readSaid(text, last.track, last.lines, {
      today: dayOf(last, now),
      own: true,
      ...(o.last?.line !== undefined && other === undefined ? { last: o.last.line } : {}),
    });
    if (
      isSure(s) &&
      !(s.kind === 'ask' && FIGURES.test(text)) &&
      !(s.kind === 'add' && ELSE.test(text)) &&
      !(s.kind === 'turn' && s.turn.note !== undefined && s.turn.stage === undefined && ELSE.test(text))
    )
      return done(c, me, last, await betterRead(last, s, text, o, now), now);
  }
  if (wanted?.sure === true) return begin(c, me, wanted, text, o, all, now);
  const t = tableAsked(text);
  if (t !== undefined) return bring(c, me, t.rows, t.name, 'what was pasted', o, now);
  if (text.length > 400 || ELSE.test(text) || FIGURES.test(text)) return undefined;
  return elsewhere(c, me, text, all, o, now);
}
/** Said in another conversation: only where a list that is in use has the thing it is about. */
async function elsewhere(
  c: Where,
  me: string,
  text: string,
  all: readonly KeptTrack[],
  o: TrackAskOptions,
  now: Date,
): Promise<AskAnswer | undefined> {
  const hits = all.flatMap((r) => {
    const s = readSaid(text, r.track, r.lines, { today: dayOf(r, now) });
    // while something else is spoken of, only a question that names the list is one for it
    return isSure(s) && (o.beside !== true || (s.kind === 'ask' && s.ask.kind !== 'line')) ? [{ r, s }] : [];
  });
  // a line that is there counts for more than a list it could go on
  const strong = hits.filter((h) => h.s.kind === 'turn' || (h.s.kind === 'ask' && h.s.ask.kind === 'line'));
  const some = strong.length > 0 ? strong : hits;
  // "the bike repairs" are not the repairs: the one whose whole name was said, and more of it than of any other
  const said = new Set(rootsOf(text));
  const named = some
    .map((h) => ({ h, n: rootsOf(h.r.track.name) }))
    .filter((x) => x.n.every((w) => said.has(w)))
    .sort((a, b) => b.n.length - a.n.length);
  // a new line for "repairs" may still be one for the bike repairs: that is asked
  const first = named[0];
  const clear =
    first !== undefined &&
    first.n.length > (named[1]?.n.length ?? 0) &&
    (named.length > 1 || first.n.length > 1 || first.h.s.kind === 'ask');
  const l = clear ? [first!.h] : some;
  if (l.length === 0) return undefined;
  if (l.length === 1) return done(c, me, l[0]!.r, await betterRead(l[0]!.r, l[0]!.s, text, o, now), now);
  const t = text.trim();
  return { kind: 'clarify', question: 'Which list do you mean?', choices: l.slice(0, 5).map((h) => `${h.r.track.name}: ${low(t)}`) };
}
/**
 * "What is ready?", "what is late?", "is the lamp done?": no list is named, and nothing else that is spoken of took it. The lists that are in use know such words by
 * their stages and their lines.
 */
export async function askOfTracks(c: Where, me: string, text: string, o: TrackAskOptions): Promise<AskAnswer | undefined> {
  if (o.beside === true || FIGURES.test(text)) return undefined;
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined) return undefined;
  const now = o.now ?? new Date();
  const hits = (await allTracks(c)).filter(inUse).flatMap((r) => {
    const ask = bareAsk(text, r.track, r.lines, dayOf(r, now));
    return ask === undefined ? [] : [{ r, s: { kind: 'ask' as const, ask, sure: true } }];
  });
  const some = hits.filter((h) => linesFor(h.s.ask, h.r.track, h.r.lines, dayOf(h.r, now)).length > 0);
  const l = some.length > 0 ? some : hits;
  if (l.length === 0) return undefined;
  if (l.length === 1) return done(c, me, l[0]!.r, l[0]!.s, now);
  return {
    kind: 'clarify',
    question: 'Which list do you mean?',
    choices: l.slice(0, 5).map((h) => `${h.r.track.name}: ${low(text.trim())}`),
  };
}
/** Words of somebody who wants something to be kept track of, whatever way they put it. */
const HINTS = /\b(?:track\w*|keep\w*|lists?|boards?|log(?:s|ged|ging)?|overview|register|follow\w*|monitor\w*|manage\w*|who has|los(?:e|es|ing|t)|forget\w*|forgot\w*|place (?:to|where|for)|on top of|record\w*|note down|status)\b/i; // prettier-ignore
/** A question asks what is, unless it asks for a way to do it: "what is the status of the move?" is no wish for a list. */
const WAY = /\b(?:how (?:can|do|could|should|would) (?:i|we)|best way|(?:can|could|would) (?:you|xo)|is there (?:a|any) (?:good )?way|where (?:can|could|should) (?:i|we)|help)\b/i; // prettier-ignore
const wishes = (text: string): boolean => HINTS.test(text) && (!/\?\s*$/.test(text) || WAY.test(text));
/** What is said right after a tracker and was nothing else: a line for it. What may be a tracker, where nothing else knew what to do with it. */
export async function looseTrack(c: Where, me: string, text: string, o: TrackAskOptions): Promise<AskAnswer | undefined> {
  const now = o.now ?? new Date();
  if (o.last !== undefined && text.length <= 600 && !ELSE.test(text) && !/\?\s*$/.test(text)) {
    const r = await getTrack(c, o.last.trackId).catch(() => undefined);
    const s =
      r === undefined || !inUse(r)
        ? undefined
        : readSaid(text, r.track, r.lines, {
            today: dayOf(r, now),
            own: true,
            ...(o.last.line !== undefined ? { last: o.last.line } : {}),
          });
    if (r !== undefined && s !== undefined && s.kind !== 'ask') return done(c, me, r, await betterRead(r, s, text, o, now), now);
  }
  const w = trackIn(text);
  // what the words alone do not settle is read by the workspace's model, where it has one
  const model = w?.sure !== true && text.length <= 1_000 && wishes(text) ? await o.model?.() : undefined;
  if (model !== undefined) o.onModel?.();
  const read = model === undefined ? undefined : await trackByModel(model, text);
  const best = read === undefined ? w : { read, sure: true };
  return best === undefined ? undefined : begin(c, me, best, text, o, (await allTracks(c)).filter(inUse), now);
}
async function begin(
  c: Where,
  me: string,
  w: Wanted,
  text: string,
  o: TrackAskOptions,
  all: readonly KeptTrack[],
  now: Date,
): Promise<AskAnswer | undefined> {
  if (w.no === true)
    return {
      kind: 'cannot',
      reason: 'Passwords, codes and card numbers are kept on no list in XO: everybody who may see the list could use them.',
      whatWouldHelp: 'A password manager is made for them. XO can keep track of who has access to what, without the passwords.',
    };
  // a table under the words is what it is to hold
  const table = text.includes('\n') ? tableAsked(text, true) : undefined;
  if (table !== undefined) return bring(c, me, table.rows, w.read.name, 'what was pasted', o, now);
  // words that found no place are looked at once more
  if (w.sure && w.read.left.length > 0 && o.model !== undefined) {
    const model = await o.model();
    if (model !== undefined) {
      o.onModel?.();
      const read = await trackByModel(model, text);
      if (read !== undefined) return begin(c, me, { read, sure: true }, text, { ...o, model: () => Promise.resolve(undefined) }, all, now);
    }
  }
  const plain = w.read.guessed === true && !/[:(]|\bwith\b/i.test(text);
  const there = all.find((r) => r.track.name.toLowerCase() === w.read.name.toLowerCase());
  if (plain && there !== undefined) return show(c, there, `“${there.track.name}” is kept already.`, now);
  // "make a board of the Jobs list": a list that is there
  const from = await listNamed(c, text);
  if (from !== undefined) return bring(c, me, from.rows, from.name, from.file, o, now);
  const r = await startTrack(c, me, w.read, { timezone: o.timezone, now });
  await recordTrack(c, me, 'track.made', r.trackId, { how: 'said', fields: r.track.fields.length, stages: r.track.stages.length });
  return show(c, r, '', now);
}
async function bring(
  c: Where,
  me: string,
  rows: Rows,
  name: string | undefined,
  from: string,
  o: TrackAskOptions,
  now: Date,
): Promise<AskAnswer | undefined> {
  const today = dayOf({ timezone: o.timezone }, now);
  const b = bringIn(rows, today, name);
  if (b === undefined) return undefined;
  const r = await startTrack(c, me, b.read, { timezone: o.timezone, brought: { ...b, from }, now });
  await recordTrack(c, me, 'track.made', r.trackId, {
    how: 'brought',
    fields: r.track.fields.length,
    stages: r.track.stages.length,
    lines: r.lines.length,
  });
  return show(c, r, '', now);
}
const AS_TRACK = /\b(?:track(?:er|ing)?|keep track|board|kanban|pipeline|crm|keep (?:this|these|it|them) (?:up to date|here|going)|log)\b/i;
/** A table or a page's code in what was pasted, where it is to be kept track of. */
function tableAsked(text: string, any = false): { readonly rows: Rows; readonly name?: string } | undefined {
  if (!text.includes('\n') || text.length > LIMITS.chars) return undefined;
  if (isCode(text)) {
    const code = listInCode(text);
    if (code !== undefined && code.rows.length > 0) return { rows: code, ...(code.name !== undefined ? { name: code.name } : {}) };
  }
  const t = tableIn(text);
  if (t === undefined || t.rows.length === 0 || (!any && !AS_TRACK.test(t.before))) return undefined;
  const w = trackIn(t.before.split('\n').at(-1) ?? '');
  const name = w !== undefined && w.read.name !== 'List' ? w.read.name : t.name;
  return { rows: t, ...(name !== undefined ? { name } : {}) };
}
/** "Make a board of Jobs.csv", "track the volunteers list": a list of this workspace, by its name. */
async function listNamed(
  c: Where,
  text: string,
): Promise<{ readonly rows: Rows; readonly name: string; readonly file: string } | undefined> {
  const m =
    /\b(?:of|from|out of|with|on|using)\s+(?:the\s+|our\s+|my\s+)?(?:list\s+|file\s+|table\s+)?["“]?([\p{L}\d][\p{L}\d ._-]{1,60}?)["”]?(?:\s+(?:list|file|table|sheet|spreadsheet))?\s*(?:\bby\b.*)?[.!]*$/iu.exec(
      text,
    );
  if (m === null || !/\b(?:list|file|table|sheet|spreadsheet)\b|\.(?:csv|xlsx)\b/i.test(text)) return undefined;
  const want = rootsOf(m[1]!.replace(/\.(?:csv|xlsx|xlsb)$/i, '')).join(' ');
  const all = await currentSources(c.workspace, c.dataConfig);
  const rec = [...all]
    .reverse()
    .find(
      (r) => LIST_FILES.has(r.extension) && rootsOf(r.originalFilename.replace(/\.[a-z]+$/i, '').replace(/[_-]+/g, ' ')).join(' ') === want,
    );
  return rec === undefined ? undefined : fromList(c, rec.sourceId);
}
async function fromList(c: Where, id: string): Promise<{ readonly rows: Rows; readonly name: string; readonly file: string } | undefined> {
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const rec = await store.get(id);
  if (!rec.ok || !LIST_FILES.has(rec.value.extension)) return undefined;
  const l = (await listsIn(c, rec.value)).filter((x) => x.rows.length > 0).sort((a, b) => b.rows.length - a.rows.length)[0];
  if (l === undefined) return undefined;
  const name = cap(squash(rec.value.originalFilename.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ')));
  return { rows: { head: l.head, rows: l.rows.map((r) => r.cells) }, name, file: rec.value.originalFilename };
}
const FILE =
  /\b(?:track(?:er|ing)?|keep track|board|kanban|pipeline|crm|keep (?:this|these|it|them) (?:up to date|here|going)|where each (?:one )?(?:is|stands))\b/i;
/** A list, or a page an assistant made, dropped to be kept track of. */
export async function trackFromFile(
  c: Where,
  me: string,
  text: string,
  ids: readonly string[],
  o: TrackAskOptions,
): Promise<AskAnswer | undefined> {
  if (ids.length !== 1 || text.length > 300 || (text !== '' && !FILE.test(text))) return undefined;
  const now = o.now ?? new Date();
  const w = text === '' ? undefined : trackIn(text);
  const said = w !== undefined && !/^(?:list|this|it|these)$/i.test(w.read.name) ? w.read.name : undefined;
  const list = text === '' ? undefined : await fromList(c, ids[0]!);
  if (list !== undefined) return bring(c, me, list.rows, said ?? list.name, list.file, o, now);
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const [rec, bytes] = [await store.get(ids[0]!), await store.getContent(ids[0]!)];
  if (!rec.ok || !bytes.ok || !/^\.(?:html?|json|txt|md)$/.test(rec.value.extension) || rec.value.byteSize > 2 * 1024 * 1024)
    return undefined;
  const raw = new TextDecoder().decode(bytes.value);
  const table = tableIn(raw);
  const rows = isCode(raw) ? listInCode(raw) : text !== '' && table !== undefined && table.rows.length > 0 ? table : undefined;
  if (rows === undefined || rows.rows.length === 0) return undefined;
  // a page that came without a word has to look like something that is kept track of
  const code = /\.(?:jsx|tsx|js|mjs|ts|vue|svelte|py)\b/i.test(rec.value.originalFilename);
  if (text === '' && !/\.html?$/.test(rec.value.extension) && !code) return undefined;
  // a table on a page may be an order or a letter: it is a tracker where it says how far each line is, or calls itself one
  if (text === '' && rows.markup === true && !/\b(?:track\w*|board|log|kanban|pipeline|to-?do)\b/i.test(`${/<title>([^<]*)/i.exec(raw)?.[1] ?? ''} ${rec.value.originalFilename}`) && (bringIn(rows, dayOf({ timezone: o.timezone }, now))?.read.stages.length ?? 0) === 0) return undefined; // prettier-ignore
  return bring(c, me, rows, said ?? rows.name ?? cap(squash(rec.value.originalFilename.replace(/(?:\.[a-z0-9]+)+$/i, '').replace(/[_-]+/g, ' '))), rec.value.originalFilename.replace(/(\.(?:jsx|tsx|js|mjs|ts|vue|svelte|py))\.txt$/i, '$1'), o, now); // prettier-ignore
}
