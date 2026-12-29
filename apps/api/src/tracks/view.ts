/** ADR 0175 — a tracker as it is shown: how many are where, what needs somebody, and each line with what it takes to know it. */
import {
  countsOf,
  dueField,
  dueOf,
  dueWords,
  inOrder,
  isOpen,
  isStill,
  lineTitle,
  nextStage,
  plural,
  shownValue,
  sinceWords,
  standOf,
  stateOf,
  sumWords,
  titleField,
  usualDays,
  type Field,
  type Line,
  type Mark,
  type Stage,
  type Stand,
  type Track,
} from '@xo/tracks';
import { clockAt } from '../routines/view.js';
import { TRACKS, type KeptLine, type KeptTrack, type Photo } from './store.js';

export interface FactShown {
  readonly field: string;
  readonly name: string;
  readonly shown: string;
  readonly value: string;
}
export interface MarkShown {
  readonly kind: Mark['kind'];
  readonly at: string;
  /** "Tue 29 Dec", "today". */
  readonly day: string;
  readonly by?: string;
  readonly via?: string;
  readonly from?: string;
  readonly to?: string;
  readonly field?: string;
  readonly text?: string;
}
export interface LineShown {
  readonly id: string;
  readonly no: number;
  readonly title: string;
  /** Whoever or whatever tells it from the others. */
  readonly sub?: string;
  readonly facts: readonly FactShown[];
  readonly stage?: string;
  readonly stand: Stand;
  readonly due?: { readonly day: string; readonly words: string };
  /** "3 days", in the stage where it is. */
  readonly since: string;
  /** Longer in its stage than such lines usually are. */
  readonly long?: { readonly days: number; readonly usual: number };
  /** Nobody has said anything about it for three weeks or more. */
  readonly still?: { readonly days: number };
  /** Whoever it is for wrote something, and nobody has answered. */
  readonly word?: { readonly text: string; readonly who?: string; readonly day: string };
  /** It came through the open page and nobody has touched it. */
  readonly fresh?: true;
  readonly from?: string;
  readonly photos?: readonly Photo[];
}
export interface StageShown {
  readonly id: string;
  readonly name: string;
  readonly end?: true;
  /** An ending where it came to nothing: lost, cancelled, turned down. */
  readonly fell?: true;
  readonly count: number;
  readonly late?: number;
}
export interface TrackShown {
  readonly trackId: string;
  readonly name: string;
  readonly one: string;
  readonly many: string;
  readonly today: string;
  readonly kept: boolean;
  readonly ended: boolean;
  readonly guessed?: true;
  readonly door: boolean;
  readonly wantsDoor?: true;
  readonly handed?: string;
  readonly brought?: { readonly from: string; readonly lines: number; readonly odd: number };
  readonly fields: readonly Field[];
  readonly stages: readonly StageShown[];
  readonly ideas: readonly { readonly id: string; readonly name: string; readonly kind: Field['kind'] }[];
  readonly left: readonly string[];
  /** Those that are open, what needs somebody first, and the last that were done with. */
  readonly lines: readonly LineShown[];
  readonly counts: { readonly open: number; readonly late: number; readonly today: number; readonly still: number; readonly over: number };
  readonly sum: string;
  readonly undo: boolean;
  readonly photo: boolean;
}
/** One tracker in a few words, for Home and "What is running?". */
export interface TrackLine {
  readonly trackId: string;
  readonly name: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly sum: string;
  readonly open: number;
  readonly late: number;
  readonly today: number;
  /** New ones from outside, and words nobody has answered. */
  readonly fresh: number;
  readonly stages: readonly {
    readonly name: string;
    readonly count: number;
    readonly late?: number;
    readonly end?: true;
    readonly fell?: true;
  }[];
}
export const dayOf = (r: Pick<KeptTrack, 'timezone'>, now = new Date()): string => clockAt(r.timezone, now).day;
const dayNoOf = (iso: string): number => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000);
const daysIn = (n: number): string => (n <= 0 ? 'since today' : n === 1 ? '1 day' : n < 14 ? `${n} days` : n < 70 ? `${Math.round(n / 7)} weeks` : `${Math.round(n / 30)} months`); // prettier-ignore
/** The last thing whoever it is for wrote, where nobody here has said anything since. */
export function wordOf(l: Line): Mark | undefined {
  for (let i = l.marks.length - 1; i >= 0; i--) {
    const m = l.marks[i]!;
    if (m.kind === 'word') return m;
    if (m.kind === 'told' || m.kind === 'stage') return undefined;
  }
  return undefined;
}
export function lineShown(t: Track, l: KeptLine, today: string, usual: (stage: string) => number | undefined = () => undefined): LineShown {
  const title = titleField(t);
  const due = dueField(t);
  const name = lineTitle(t, l);
  const facts = t.fields.flatMap((f): FactShown[] => {
    const v = l.values[f.id] ?? '';
    return v === '' || (f.id === title?.id && v === name) || f.id === due?.id ? [] : [{ field: f.id, name: f.name, value: v, shown: shownValue(f, v) }]; // prettier-ignore
  });
  const who = t.fields.find((f) => (f.kind === 'person' || f.kind === 'text') && f.id !== title?.id && (l.values[f.id] ?? '') !== '');
  const d = dueOf(t, l);
  const stand = standOf(t, l, today);
  const days = dayNoOf(today) - dayNoOf(l.since);
  const most = l.stage === undefined || stand === 'over' ? undefined : usual(l.stage);
  const word = wordOf(l);
  return {
    id: l.id,
    no: l.no,
    title: name,
    ...(who !== undefined && l.values[who.id] !== name ? { sub: l.values[who.id]! } : {}),
    facts,
    ...(l.stage !== undefined ? { stage: l.stage } : {}),
    stand,
    ...(d !== undefined ? { due: { day: d, words: dueWords(d, today, stand === 'late') } } : {}),
    since: daysIn(days),
    ...(most !== undefined && days > Math.max(2, most * 2) ? { long: { days, usual: most } } : {}),
    ...(isStill(t, l, today) ? { still: { days: dayNoOf(today) - dayNoOf(l.touched) } } : {}),
    ...(word !== undefined ? { word: { text: word.text ?? '', ...(l.from !== undefined ? { who: l.from } : {}), day: sinceWords(word.at, today) } } : {}), // prettier-ignore
    ...(l.own !== undefined && l.marks.length === 1 ? { fresh: true as const } : {}),
    ...(l.from !== undefined ? { from: l.from } : {}),
    ...(l.photos !== undefined && l.photos.length > 0 ? { photos: l.photos } : {}),
  };
}
export function trackShown(r: KeptTrack, today: string): TrackShown {
  const t = r.track;
  const live = r.lines.filter((l) => l.off !== true);
  const usual = new Map(t.stages.map((s) => [s.id, usualDays(live, s.id)] as const));
  const sorted = inOrder(t, live, today) as KeptLine[];
  const open = sorted.filter((l) => t.stages.length === 0 || isOpen(t, l));
  // where nothing is gone through the newest stand first
  const first = t.stages.length === 0 ? [...open].sort((a, b) => b.no - a.no) : open;
  const over = t.stages.length === 0 ? [] : sorted.filter((l) => !isOpen(t, l)).slice(0, 40);
  return {
    trackId: r.trackId,
    name: t.name,
    one: t.one,
    many: plural(t.one),
    today,
    kept: r.kept !== undefined,
    ended: r.ended !== undefined,
    ...(r.guessed === true ? { guessed: true as const } : {}),
    door: r.door !== undefined,
    ...(r.wantsDoor === true ? { wantsDoor: true as const } : {}),
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    ...(r.brought !== undefined ? { brought: r.brought } : {}),
    fields: t.fields,
    stages: t.stages.map((s) => ({ ...s, ...fellOf(s), ...countIn(t, live, s.id, today) })),
    ideas: r.ideas.map((i) => ({ id: i.id, name: i.name, kind: i.kind })),
    left: r.left,
    lines: [...first.slice(0, TRACKS.shown), ...over].map((l) => lineShown(t, l, today, (s) => usual.get(s))),
    counts: countsOf(t, live, today),
    sum: sumWords(t, live, today),
    undo: r.past.length > 0,
    photo: t.photo === true,
  };
}
/** Lost, cancelled, turned down: over, and nothing to be glad about. */
export const fellOf = (s: Stage): { readonly fell?: true } => (s.end === true && stateOf(s.name) === 'no' ? { fell: true } : {});
function countIn(t: Track, live: readonly KeptLine[], id: string, today: string): { readonly count: number; readonly late?: number } {
  const l = live.filter((x) => x.stage === id);
  const late = l.filter((x) => standOf(t, x, today) === 'late').length;
  return { count: l.length, ...(late > 0 ? { late } : {}) };
}
export function trackLine(r: KeptTrack, today: string): TrackLine {
  const live = r.lines.filter((l) => l.off !== true);
  const c = countsOf(r.track, live, today);
  return {
    trackId: r.trackId,
    name: r.track.name,
    kept: r.kept !== undefined,
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    sum: sumWords(r.track, live, today),
    open: c.open,
    late: c.late,
    today: c.today,
    fresh: live.filter((l) => (l.own !== undefined && l.marks.length === 1) || wordOf(l) !== undefined).length,
    stages: r.track.stages.map((s) => ({ name: s.name, ...countIn(r.track, live, s.id, today), ...(s.end === true ? { end: true as const } : {}), ...fellOf(s) })), // prettier-ignore
  };
}
export function marksShown(t: Track, l: KeptLine, today: string): readonly MarkShown[] {
  const stage = (id: string | undefined): string | undefined =>
    t.stages.find((s) => s.id === id)?.name ?? (id === undefined || /^g\d+$/.test(id) ? undefined : id);
  return [...l.marks].reverse().map((m) => {
    const f = m.field === undefined ? undefined : t.fields.find((x) => x.id === m.field);
    const v = (x: string | undefined): string | undefined => (x === undefined ? undefined : f === undefined ? stage(x) : shownValue(f, x));
    const [from, to] = [v(m.from), v(m.to)];
    return {
      kind: m.kind,
      at: m.at,
      day: sinceWords(m.at, today).replace(/ \(\d+ days\)$/, ''),
      ...(m.by !== undefined ? { by: m.by } : {}),
      ...(m.via !== undefined ? { via: m.via } : {}),
      ...(from !== undefined && from !== '' ? { from } : {}),
      ...(to !== undefined && to !== '' ? { to } : {}),
      ...(f !== undefined ? { field: f.name } : {}),
      ...(m.text !== undefined ? { text: m.text } : {}),
    };
  });
}
export { nextStage };
