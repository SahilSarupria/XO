/**
 * ADR 0172 to 0174 — a tracker is made, a line comes, gets somewhere, is asked about. What is said is done at once and can be taken back; what is not understood is
 * said back; where two lines fit alike a person points. No line changes by itself, and nothing about it leaves.
 */
import {
  answerOf,
  cap,
  dueField,
  isOpen,
  LIMITS,
  lineTitle,
  lineWords,
  linesFor,
  many,
  nextStage,
  reshaped,
  shownValue,
  squash,
  stageAfter,
  stagesOf,
  standOf,
  stateOf,
  valueFor,
  type Brought,
  type Found,
  type Line,
  type LineRead,
  type Mark,
  type Said,
  type Stage,
  type TrackAsk,
  type TrackShape,
  type Turn,
} from '@xo/tracks';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { nameHere } from '../routines/service.js';
import type { Where } from '../ways/service.js';
import { recordTrack } from './audit.js';
import { allTracks, changeTrack, getTrack, inUse, keepTrack, newLineId, newSecret, newTrackId, TRACKS, type KeptLine, type KeptTrack, type Past, type Photo } from './store.js'; // prettier-ignore
import { dayOf, trackLine, trackShown, wordOf, type TrackLine, type TrackShown } from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
/** What the card shows: a stage, what is late, one line, how it is made up, the link. */
export interface Look {
  readonly line?: string;
  readonly lit?: readonly string[];
  readonly show?: 'link' | 'shape' | 'file';
  /** Which one is meant: a tap does to it what was said. */
  readonly which?: { readonly lines: readonly string[]; readonly turn: Turn };
  /** Where it has got to: no stage here is called so. */
  readonly where?: { readonly line: string; readonly said: string };
  /** Only these are wanted. */
  readonly only?: readonly string[];
}
export interface Changed extends Look {
  readonly track: KeptTrack;
  readonly said: string;
  /** Nothing was changed. */
  readonly quiet?: true;
}
export const showTrack = (r: KeptTrack, now = new Date()): TrackShown => trackShown(r, dayOf(r, now));
export async function listTracks(c: Where, now = new Date()): Promise<readonly TrackLine[]> {
  const all = (await allTracks(c)).filter((x) => x.ended === undefined && (x.kept !== undefined || x.handed !== undefined)).slice(0, 40);
  const rank = (x: TrackLine): number => (x.fresh > 0 ? 0 : x.late > 0 ? 1 : x.today > 0 ? 2 : !x.kept ? 3 : 4);
  return all.map((r) => trackLine(r, dayOf(r, now))).sort((a, b) => rank(a) - rank(b));
}

// ---- it comes in -----------------------------------------------------------------------------------------------------------------------------

export async function startTrack(
  c: Where,
  by: string,
  found: Found,
  o: { readonly timezone: string; readonly handed?: string; readonly brought?: Brought & { readonly from: string }; readonly now?: Date },
): Promise<KeptTrack> {
  const now = (o.now ?? new Date()).toISOString();
  const { ideas, left, guessed, door, ...track } = found;
  const name = o.brought === undefined || o.brought.lines.length === 0 ? '' : await nameHere(c, by);
  const lines = (o.brought?.lines ?? []).slice(0, TRACKS.lines).map((l, i): KeptLine => ({
    id: newLineId(),
    no: i + 1,
    at: now,
    since: now,
    touched: now,
    values: l.values,
    ...(l.stage !== undefined ? { stage: l.stage } : {}),
    marks: [{ at: now, by: name, kind: 'made', text: 'brought', ...(l.stage !== undefined ? { to: l.stage } : {}) }],
  }));
  return keepTrack(c, {
    schema: 'xo.track.v1',
    trackId: newTrackId(),
    at: now,
    by,
    changed: now,
    timezone: o.timezone,
    track,
    ...(guessed === true ? { guessed: true as const } : {}),
    ideas: ideas.map((f, i) => ({ id: `i${i + 1}`, ...f })),
    left: left.slice(0, 20).map((l) => l.slice(0, LIMITS.note)),
    ...(o.handed !== undefined ? { handed: o.handed.slice(0, 60) } : {}),
    ...(o.brought !== undefined ? { brought: { from: o.brought.from.slice(0, 80), lines: lines.length, odd: o.brought.odd } } : {}),
    ...(door === true ? { wantsDoor: true as const } : {}),
    secret: newSecret(),
    lines,
    next: lines.length + 1,
    past: [],
  });
}
export async function useTrack(c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptTrack> {
  const names = new Set((await allTracks(c)).filter((x) => x.trackId !== id && inUse(x)).map((x) => x.track.name.toLowerCase()));
  return changeTrack(c, id, (r) => {
    if (!yes) {
      const { kept: _k, ...rest } = r;
      return { ...rest, changed: now.toISOString() };
    }
    if (r.kept !== undefined && r.ended === undefined) return r;
    // two of one name could not be told apart when they are spoken of
    let name = r.track.name;
    for (let k = 2; names.has(name.toLowerCase()); k++) name = `${r.track.name} ${k}`;
    // one that was ended is used again as it was
    const { guessed: _g, wantsDoor, ideas, ended: _e, ...rest } = r;
    return {
      ...rest,
      track: { ...r.track, name },
      ideas,
      kept: { at: now.toISOString(), by },
      // it was asked for so that others can add to it: whoever uses it has seen that
      ...(wantsDoor === true && r.door === undefined ? { door: { at: now.toISOString(), by } } : {}),
      changed: now.toISOString(),
    };
  });
}
export const endTrack = (c: Where, id: string, by: string, now = new Date()): Promise<KeptTrack> =>
  changeTrack(c, id, (r) => ({ ...r, ended: { at: now.toISOString(), by }, changed: now.toISOString() }));
export const openDoor = (c: Where, id: string, by: string, on: boolean, now = new Date()): Promise<KeptTrack> =>
  changeTrack(c, id, (r) => {
    const { door: _d, wantsDoor: _w, ...rest } = r;
    return on ? { ...rest, door: { at: now.toISOString(), by } } : rest;
  });
/** New links; the old ones open nothing any more. */
export const newLinks = (c: Where, id: string): Promise<KeptTrack> => changeTrack(c, id, (r) => ({ ...r, secret: newSecret() }));

// ---- lines come and get somewhere ------------------------------------------------------------------------------------------------------------

const past = (r: KeptTrack, x: Omit<Past, 'at'>, at: string): readonly Past[] => [...r.past, { at, ...x }].slice(-TRACKS.past);
const usable = (r: KeptTrack): void => {
  if (r.ended !== undefined) refuse(`“${r.track.name}” is over.`, 'over');
};
const lineOf = (r: KeptTrack, id: string): KeptLine => {
  const l = r.lines.find((x) => x.id === id);
  if (l === undefined) throw new NotFoundError('there is no such line');
  return l;
};
const marked = (l: KeptLine, m: readonly Mark[]): readonly Mark[] => [...l.marks, ...m].slice(-LIMITS.marks);
export interface Hand {
  readonly by: string;
  /** What they are called here. */
  readonly name: string;
  readonly via?: string;
}
export async function addLines(c: Where, id: string, h: Hand, l: readonly LineRead[], now = new Date()): Promise<Changed> {
  const at = now.toISOString();
  const made: string[] = [];
  const track = await changeTrack(c, id, (r) => {
    usable(r);
    if (r.lines.length + l.length > TRACKS.lines)
      return refuse(`“${r.track.name}” is full: up to ${TRACKS.lines.toLocaleString('en-GB')} lines.`, 'full');
    made.length = 0;
    const lines = l.map((x, i): KeptLine => {
      const lineId = newLineId();
      made.push(lineId);
      const stage = x.stage ?? r.track.stages[0]?.id;
      const who = { ...(h.name !== '' ? { by: h.name } : {}), ...(h.via !== undefined ? { via: h.via } : {}) };
      return {
        id: lineId,
        no: r.next + i,
        at,
        since: at,
        touched: at,
        values: x.values,
        ...(stage !== undefined ? { stage } : {}),
        marks: [{ at, ...who, kind: 'made', ...(stage !== undefined ? { to: stage } : {}) }, ...(x.note !== undefined ? [{ at, ...who, kind: 'note' as const, text: x.note }] : [])], // prettier-ignore
      };
    });
    return { ...r, lines: [...r.lines, ...lines], next: r.next + l.length, past: past(r, { by: h.by, was: [], made }, at), changed: at };
  });
  const one = track.lines.find((x) => x.id === made[0])!;
  const again = twice(track, one, dayOf(track, now));
  return { track, said: made.length === 1 ? `${lineWords(track.track, one)} is on the list.${again}` : `${cap(many(made.length, track.track.one))} on the list.`, ...(made.length === 1 ? { line: one.id } : { lit: made }) }; // prettier-ignore
}
/** The same thing is out with somebody else, as far as anybody said. */
function twice(r: KeptTrack, l: KeptLine, today: string): string {
  const t = r.track;
  const what = t.fields.find((f) => f.kind === 'text');
  if (what === undefined || l.stage === undefined || stateOf(t.stages.find((s) => s.id === l.stage)?.name ?? '') !== 'out') return '';
  const v = (l.values[what.id] ?? '').toLowerCase();
  const other = r.lines.find(
    (x) => x.id !== l.id && x.stage === l.stage && isOpen(t, x) && v !== '' && (x.values[what.id] ?? '').toLowerCase() === v,
  );
  const who = t.fields.find((f) => f.kind === 'person');
  return other === undefined || who === undefined || standOf(t, other, today) === 'over'
    ? ''
    : ` One is still noted as with ${other.values[who.id] ?? 'somebody'}.`;
}
export async function turnLine(c: Where, id: string, h: Hand, lineId: string, x: Turn, now = new Date()): Promise<Changed> {
  const at = now.toISOString();
  let says = '';
  const track = await changeTrack(c, id, (r) => {
    usable(r);
    const l = lineOf(r, lineId);
    const t = r.track;
    const who = { ...(h.name !== '' ? { by: h.name } : {}), ...(h.via !== undefined ? { via: h.via } : {}) };
    const marks: Mark[] = [];
    let next: KeptLine = l;
    const parts: string[] = [];
    if (x.stage !== undefined && x.stage !== l.stage) {
      const s = t.stages.find((y) => y.id === x.stage) ?? refuse('There is no such stage.', 'stage');
      marks.push({ at, ...who, kind: 'stage', ...(l.stage !== undefined ? { from: l.stage } : {}), to: s.id });
      next = { ...next, stage: s.id, since: at };
      parts.push(`${lineWords(t, l)} is now in “${s.name}”.`);
    }
    for (const [k, raw] of Object.entries(x.values ?? {})) {
      const f = t.fields.find((y) => y.id === k) ?? refuse('There is no such column.', 'field');
      const v = valueFor(f, raw, dayOf(r, now));
      if ('problem' in v) return refuse(`${v.problem}.`, 'value');
      const was = next.values[f.id] ?? '';
      if (was === v.value) continue;
      const { [f.id]: _w, ...others } = next.values;
      next = { ...next, values: v.value === '' ? others : { ...next.values, [f.id]: v.value } };
      marks.push({
        at,
        ...who,
        kind: 'field',
        field: f.id,
        ...(was !== '' ? { from: was } : {}),
        ...(v.value !== '' ? { to: v.value } : {}),
      });
      parts.push(`${lineWords(t, l)}: ${f.name.toLowerCase()} ${v.value === '' ? 'taken out' : shownValue(f, v.value)}.`);
    }
    if (x.note !== undefined && x.note.trim() !== '') {
      marks.push({ at, ...who, kind: 'note', text: squash(x.note).slice(0, LIMITS.note) });
      if (parts.length === 0) parts.push(`Noted for ${lineWords(t, l)}.`);
    }
    if (x.still === true) {
      marks.push({ at, ...who, kind: 'still' });
      parts.push(`${lineWords(t, l)} is still as it was.`);
    }
    if (x.off !== undefined) {
      marks.push({ at, ...who, kind: 'off' });
      next = { ...next, off: true };
      parts.push(`${lineWords(t, l)} is off the list.`);
    }
    says = parts.join(' ');
    if (marks.length === 0) return r;
    next = { ...next, touched: at, marks: marked(l, marks) };
    return { ...r, lines: r.lines.map((y) => (y.id === lineId ? next : y)), past: past(r, { by: h.by, was: [l], made: [] }, at), changed: at }; // prettier-ignore
  });
  const l = track.lines.find((y) => y.id === lineId)!;
  return { track, said: says === '' ? `${lineWords(track.track, l)} is there already.` : says, ...(says === '' ? { quiet: true as const } : {}), ...(l.off === true ? {} : { line: lineId }) }; // prettier-ignore
}
/** Something for whoever the line is for: it stands on their page. */
export async function tellLine(c: Where, id: string, h: Hand, lineId: string, text: string, now = new Date()): Promise<Changed> {
  const at = now.toISOString();
  const track = await changeTrack(c, id, (r) => {
    usable(r);
    const l = lineOf(r, lineId);
    const next: KeptLine = {
      ...l,
      touched: at,
      marks: marked(l, [{ at, by: h.name, kind: 'told', text: squash(text).slice(0, LIMITS.note) }]),
    };
    return {
      ...r,
      lines: r.lines.map((y) => (y.id === lineId ? next : y)),
      past: past(r, { by: h.by, was: [l], made: [] }, at),
      changed: at,
    };
  });
  return { track, said: 'It stands on their page now.', line: lineId };
}
export async function undo(c: Where, id: string): Promise<Changed> {
  let done = false;
  const track = await changeTrack(c, id, (r) => {
    const p = r.past.at(-1);
    if (p === undefined) return r;
    done = true;
    const was = new Map(p.was.map((l) => [l.id, l]));
    return {
      ...r,
      ...(p.track !== undefined ? { track: p.track } : {}),
      // what somebody outside wrote since then stays
      lines: r.lines
        .filter((l) => !p.made.includes(l.id))
        .map((l) => {
          const w = was.get(l.id);
          return w === undefined ? l : { ...w, marks: [...w.marks, ...l.marks.filter((m) => m.kind === 'word' && m.at > p.at)] };
        }),
      past: r.past.slice(0, -1),
      changed: new Date().toISOString(),
    };
  });
  return { track, said: done ? 'Taken back.' : 'There is nothing to take back.', ...(done ? {} : { quiet: true as const }) };
}

// ---- the tracker itself ----------------------------------------------------------------------------------------------------------------------

export async function shapeTrack(
  c: Where,
  id: string,
  by: string,
  x: TrackShape | { readonly kind: 'ideas'; readonly ids: readonly string[] },
  now = new Date(),
): Promise<Changed> {
  const at = now.toISOString();
  let said = '';
  const track = await changeTrack(c, id, (r) => {
    usable(r);
    const picked = x.kind === 'ideas' ? r.ideas.filter((i) => x.ids.includes(i.id)) : [];
    const s: TrackShape = x.kind === 'ideas' ? { kind: 'field', fields: picked.map(({ id: _i, ...f }) => f) } : x;
    const track = reshaped(r.track, s);
    said = shapeWords(r, s, track.stages);
    // a stage that is gone: its lines go to the one that says as much
    const gone = r.lines.filter((l) => stageAfter(r.track.stages, track.stages, l.stage) !== l.stage);
    const lines =
      gone.length === 0
        ? r.lines
        : r.lines.map((l) => {
            const to = stageAfter(r.track.stages, track.stages, l.stage);
            if (to === l.stage) return l;
            const { stage: _s, ...rest } = l;
            const was = r.track.stages.find((y) => y.id === l.stage)?.name;
            return { ...rest, ...(to !== undefined ? { stage: to } : {}), marks: marked(l, [{ at, kind: 'stage', ...(was !== undefined ? { from: was } : {}), ...(to !== undefined ? { to } : {}) }]) }; // prettier-ignore
          });
    const { guessed, ...rest } = r;
    const touchesStages = s.kind === 'stage' || s.kind === 'no_stage' || s.kind === 'stage_name' || s.kind === 'stages';
    return {
      ...rest,
      ...(guessed === true && !touchesStages ? { guessed: true as const } : {}),
      track,
      lines,
      ideas: r.ideas.filter((i) => !track.fields.some((f) => f.name.toLowerCase() === i.name.toLowerCase())),
      past: past(r, { by, was: gone, made: [], track: r.track }, at),
      changed: at,
    };
  });
  return { track, said };
}
function shapeWords(r: KeptTrack, x: TrackShape, now: readonly Stage[]): string {
  const name = (id: string): string => r.track.stages.find((s) => s.id === id)?.name ?? r.track.fields.find((f) => f.id === id)?.name ?? '';
  switch (x.kind) {
    case 'field':
      return `${x.fields.map((f) => `“${f.name}”`).join(' and ')} ${x.fields.length === 1 ? 'is' : 'are'} noted as well.`;
    case 'no_field':
      return `“${name(x.field)}” is not asked for any more.`;
    case 'field_name':
      return `“${name(x.field)}” is called “${x.name}” now.`;
    case 'stage':
      return `“${x.name}” is there now, ${x.after !== undefined ? `after “${name(x.after)}”` : x.before !== undefined ? `before “${name(x.before)}”` : `at place ${now.findIndex((s) => s.name === x.name) + 1}`}.`;
    case 'no_stage':
      return `“${name(x.stage)}” is gone.`;
    case 'stage_name':
      return `“${name(x.stage)}” is called “${x.name}” now.`;
    case 'stages':
      return x.stages.length === 0 ? 'A plain list, without stages.' : `Now it goes ${x.stages.map((s) => s.name).join(' → ')}.`;
    default:
      return `It is called “${x.name}” now.`;
  }
}
/** What people here say for a stage, kept with a tap: "sorted" is Done. */
export const learn = (c: Where, id: string, said: string, stage: string): Promise<KeptTrack> =>
  changeTrack(c, id, (r) => {
    const w = squash(said).toLowerCase().slice(0, 40);
    if (w.length < 3 || !r.track.stages.some((s) => s.id === stage)) return r;
    const means = Object.fromEntries([...Object.entries(r.track.means ?? {}).filter(([k]) => k !== w), [w, stage]].slice(-40));
    return { ...r, track: { ...r.track, means } };
  });

// ---- said ------------------------------------------------------------------------------------------------------------------------------------

/** What was said, done. */
export async function doSaid(c: Where, id: string, h: Hand, x: Said, now = new Date()): Promise<Changed> {
  const r = await getTrack(c, id);
  switch (x.kind) {
    case 'undo':
      return undo(c, id);
    case 'link':
      return { track: r, said: r.kept === undefined ? 'Use it first, and the link is there.' : '', quiet: true, show: 'link' };
    case 'file':
      return { track: r, said: '', quiet: true, show: 'file' };
    case 'end':
      return { track: await endTrack(c, id, h.by, now), said: `“${r.track.name}” is over. Its lines stay.` };
    case 'ask':
      return answered(r, x.ask, now);
    case 'shape':
      return shapeTrack(c, id, h.by, x.shape, now);
    case 'add':
      return addLines(c, id, h, x.lines, now);
    case 'turn':
      return turnLine(c, id, h, x.line, x.turn, now);
    case 'where':
      return {
        track: r,
        said: `Where is ${lineWords(r.track, lineOf(r, x.line))} now?`,
        quiet: true,
        where: { line: x.line, said: x.said },
        line: x.line,
      };
    case 'which':
      return { track: r, said: 'Which one do you mean?', quiet: true, which: { lines: x.lines, turn: x.turn } };
  }
}
export function answered(r: KeptTrack, a: TrackAsk, now = new Date()): Changed {
  const today = dayOf(r, now);
  const l = linesFor(a, r.track, r.lines, today);
  const only = l.slice(0, 60).map((x) => x.id);
  return { track: r, said: answerOf(a, r.track, r.lines, today), quiet: true, ...(a.kind === 'all' ? {} : a.kind === 'line' && l.length === 1 ? { line: l[0]!.id } : { only }) }; // prettier-ignore
}

// ---- through the open page -------------------------------------------------------------------------------------------------------------------

/** One more, from somebody outside: what they wrote is shown to them again on a page of their own. */
export async function addOutside(
  c: Where,
  id: string,
  x: { readonly values: Readonly<Record<string, string>>; readonly from?: string; readonly photos?: readonly Photo[] },
  now = new Date(),
): Promise<{ readonly track: KeptTrack; readonly line: KeptLine }> {
  const at = now.toISOString();
  const lineId = newLineId();
  const track = await changeTrack(c, id, (r) => {
    usable(r);
    if (r.lines.length >= TRACKS.lines) return refuse('This list is full.', 'full');
    const stage = r.track.stages[0]?.id;
    const line: KeptLine = {
      id: lineId,
      no: r.next,
      at,
      since: at,
      touched: at,
      values: x.values,
      own: x.values,
      ...(x.from !== undefined ? { from: x.from } : {}),
      ...(x.photos !== undefined && x.photos.length > 0 ? { photos: x.photos } : {}),
      ...(stage !== undefined ? { stage } : {}),
      marks: [{ at, kind: 'made', ...(stage !== undefined ? { to: stage } : {}) }],
    };
    return { ...r, lines: [...r.lines, line], next: r.next + 1, changed: at };
  });
  await recordTrack(c, undefined, 'track.added', id, { how: 'page', lines: 1 });
  return { track, line: lineOf(track, lineId) };
}
/** A word from whoever a line is for. */
export async function wordFrom(c: Where, id: string, lineId: string, text: string, now = new Date()): Promise<KeptTrack> {
  const at = now.toISOString();
  return changeTrack(c, id, (r) => {
    const l = lineOf(r, lineId);
    const open = l.marks.filter((m) => m.kind === 'word' && now.getTime() - Date.parse(m.at) < 86_400_000).length;
    if (open >= 10) return r;
    const next: KeptLine = { ...l, touched: at, marks: marked(l, [{ at, kind: 'word', text: squash(text).slice(0, LIMITS.note) }]) };
    return { ...r, lines: r.lines.map((y) => (y.id === lineId ? next : y)), changed: at };
  });
}
export { dueField, lineTitle, nextStage, stagesOf, wordOf, type Line };
