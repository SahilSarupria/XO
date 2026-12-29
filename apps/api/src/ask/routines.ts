/**
 * ADR 0168 to 0170 — the part of the Ask box that takes the way something is done, wherever it was written, and what is said and asked about it later: "the fridge
 * below 4", "start one for Mia", "did anyone check the fridge yesterday?", "how do we close?".
 */
import { asksRoutine, calledFor, fitOf, readRoutineChange, routineIn, whenWords, type Asked } from '@xo/routines';
import { XoError } from '@xo/errors';
import type { GovernedDeps } from '../chat/governed.js';
import { recordRoutine } from '../routines/audit.js';
import { ideasByModel } from '../routines/model.js';
import { clockOf, doAll, doTo, showRoutine, startRoutine, type Changed } from '../routines/service.js';
import { allRoutines, getRoutine, type KeptRoutine } from '../routines/store.js';
import type { Where } from '../ways/service.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { asksWhatGoes, asksWhatWasDone } from './ways.js';

export interface RoutineAskOptions {
  readonly timezone: string;
  /** The routine the last answer was. */
  readonly last?: string | undefined;
  /** The last answer was something else that is spoken of on: only plain lists and plain questions are taken here. */
  readonly beside?: boolean;
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: () => void;
  readonly now?: Date;
}
export async function routineAnswer(
  c: Where,
  r: KeptRoutine,
  more: Partial<Omit<Changed, 'routine'>> = {},
  now = new Date(),
): Promise<AskAnswer> {
  return {
    kind: 'routine',
    routineId: r.routineId,
    name: r.name,
    ...(more.said !== undefined && more.said !== '' ? { said: more.said } : {}),
    ...(more.quiet === true ? { quiet: true as const } : {}),
    ...(more.step !== undefined ? { step: more.step } : {}),
    ...(more.run !== undefined ? { run: more.run } : {}),
    ...(more.show !== undefined ? { open: more.show } : {}),
    ...(more.lit !== undefined ? { lit: more.lit } : {}),
    routine: await showRoutine(c, r, now),
  };
}
/** What was read is kept as it was read; where nobody named a step, a model may name ideas, and they wait to be tapped. */
export async function keepAsked(
  c: Where,
  me: string,
  a: Asked,
  asked: string,
  o: RoutineAskOptions & { readonly handed?: string },
): Promise<KeptRoutine> {
  const now = o.now ?? new Date();
  let ideas: Awaited<ReturnType<typeof ideasByModel>> = [];
  if (a.empty === true && o.model !== undefined) {
    const model = await o.model();
    if (model !== undefined) {
      o.onModel?.();
      ideas = await ideasByModel(model, {
        name: a.read.name ?? '',
        when: a.read.when === undefined ? '' : whenWords(a.read.when),
        asked: asked.slice(0, 400),
        steps: a.read.steps,
      });
    }
  }
  const name = calledFor(a.read, asked);
  const r = await startRoutine(c, me, name === undefined ? a.read : { ...a.read, name }, {
    timezone: o.timezone,
    now,
    ideas,
    wanted: a.empty === true,
    ...(o.handed !== undefined ? { handed: o.handed } : {}),
  });
  await recordRoutine(c, me, 'routine.made', r.routineId, {
    how: o.handed !== undefined ? 'handed' : a.empty === true ? 'asked' : 'read',
    steps: r.steps.length,
    left: r.left.length,
  });
  return r;
}
const FILE =
  /\b(?:check-?list|routine|procedure|sop|steps?|instructions?|tick|every (?:day|week|month|time)|keep|use|go through|how we)\b/i;
/** One's own instructions, dropped as a file. */
export async function routineFromFile(
  c: Where,
  me: string,
  text: string,
  body: string,
  o: RoutineAskOptions,
): Promise<AskAnswer | undefined> {
  if (text.length > 300 || (text !== '' && !FILE.test(text))) return undefined;
  const a = routineIn(body);
  if (a === undefined || a.empty === true || (!a.sure && text === '')) return undefined;
  return routineAnswer(c, await keepAsked(c, me, a, text, o), {}, o.now);
}
const inUse = async (c: Where): Promise<readonly KeptRoutine[]> =>
  (await allRoutines(c)).filter((r) => r.kept !== undefined && r.ended === undefined);
const LISTS = /\b(?:check-?lists?|lists?|routines?|rounds?)\b/i;
/** Which one is meant: by its name and its steps; "the checklist", where there is one. */
export function routineNamed(about: string, all: readonly KeptRoutine[]): KeptRoutine | undefined {
  const hits = all.map((r) => ({ r, v: fitOf(about, r) })).sort((a, b) => b.v - a.v);
  if (hits[0] !== undefined && hits[0].v >= 0.5 && hits[0].v > (hits[1]?.v ?? 0)) return hits[0].r;
  // two that fit alike: the one whose name is said
  const named = hits.filter((x) => x.v >= 0.5).find((x) => fitOf(about, { name: x.r.name, steps: [] }) >= 0.5);
  if (named !== undefined) return named.r;
  return all.length === 1 && LISTS.test(about) ? all[0] : undefined;
}
/** All that fit it best, where more than one does. */
export function routinesAlike(about: string, all: readonly KeptRoutine[]): readonly KeptRoutine[] {
  const fits = all.map((r) => ({ r, v: fitOf(about, r) })).filter((x) => x.v >= 0.5);
  const best = Math.max(0, ...fits.map((x) => x.v));
  const l = fits.filter((x) => x.v === best).map((x) => x.r);
  return l.length > 1 ? l : [];
}
/** Several fit alike, as where the fridge is looked at when opening and when closing: which one is asked, and an answer is the same words with its name in front. */
function whichOne(text: string, l: readonly KeptRoutine[]): AskAnswer | undefined {
  if (l.length < 2 || l.length > 5) return undefined;
  const t = text.trim();
  return { kind: 'clarify', question: 'Which list do you mean?', choices: l.map((r) => `${r.name}: ${t[0]!.toLowerCase()}${t.slice(1)}`) };
}
/** "Closing: did anyone check the fridge?" */
function ledBy(text: string, all: readonly KeptRoutine[]): { readonly r: KeptRoutine; readonly text: string } | undefined {
  const t = text.trim();
  if (t.includes('\n')) return undefined;
  const r = all.find((x) => t.length > x.name.length + 5 && t.toLowerCase().startsWith(`${x.name.toLowerCase()}: `));
  return r === undefined ? undefined : { r, text: t.slice(r.name.length + 2).trim() };
}
/** "Which checklists do we have?" */
const OURS =
  /^\W*(?:(?:what|which)\s+(?:(?:check-?lists|routines)\b|lists\s+(?:do|does|are|have)\b.{0,40}\b(?:go through|gone through|use|in use)\b)|(?:show|list)\s+(?:me\s+)?(?:(?:all|our|my|the|of)\s+)*(?:check-?lists|routines)\W*$)/i;
export async function askForRoutine(c: Where, me: string, text: string, o: RoutineAskOptions): Promise<AskAnswer | undefined> {
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined) return undefined;
  const now = o.now ?? new Date();
  if (text.length <= 300 && text.includes(': ')) {
    const led = ledBy(text, await inUse(c));
    if (led !== undefined) {
      const found = await asked(c, me, led.text, now, [led.r]);
      if (found !== undefined) return found;
    }
  }
  const last = o.last === undefined ? undefined : await getRoutine(c, o.last).catch(() => undefined);
  const short = text.length <= 900 && !text.trim().includes('\n');
  // what is said right after a list is about that list, unless another one is plainly asked for
  if (last !== undefined && short) {
    const x = readRoutineChange(text, { name: last.name, steps: last.steps, when: last.when, today: clockOf(last, now).day });
    const other = routineIn(text);
    if (x.changes.length > 0 && !(other?.sure === true && x.changes.every((y) => y.kind === 'add' || y.kind === 'when')))
      return changed(c, me, last, x.changes, x.missed, now);
  }
  const a = routineIn(text);
  if (a?.sure === true && (o.beside !== true || !short || a.empty === true))
    return routineAnswer(c, await keepAsked(c, me, a, text, o), {}, now);
  if (text.length > 700) return undefined;
  const found = await asked(c, me, text, now);
  if (found !== undefined) return found;
  if (last !== undefined && short && speaksOf(text, last))
    return routineAnswer(
      c,
      last,
      {
        said: 'XO did not see what to change. Say it with the step, like “the fridge below 4” or “windows only on Fridays”, or tap it.',
        quiet: true,
      },
      now,
    );
  return undefined;
}
/** A question about how something is done here, or whether it was, in any conversation: only where a list that is in use has something to say to it. */
async function asked(c: Where, me: string, text: string, now: Date, only?: readonly KeptRoutine[]): Promise<AskAnswer | undefined> {
  if (text.length > 200) return undefined;
  const all = only ?? (await inUse(c));
  if (all.length === 0) return undefined;
  if (OURS.test(text)) return { kind: 'going' };
  // "start one for Mia", "begin the onboarding for Tom", said anywhere: where one list is for each new one
  const m =
    /^(?:please\s+)?(?:start|begin|open)\s+(?:one|(?:an?|the|our)\s+(?:new\s+)?(.{2,40}?))\s+for\s+(\p{L}[^,;:?!]{0,58}?)[.!\s]*$/iu.exec(
      text.trim(),
    );
  if (m !== null) {
    const each = all.filter((r) => r.when.kind === 'each');
    const one =
      m[1] === undefined || /^(?:check-?)?list$/i.test(m[1]) ? (each.length === 1 ? each[0] : undefined) : routineNamed(m[1], each);
    if (one !== undefined) return changed(c, me, one, [{ kind: 'begin', for: m[2]! }], [], now);
  }
  const q = asksRoutine(text, clockOf(all[0]!, now).day);
  if (q === undefined) {
    // "the fridge is 4.2", said anywhere: a reading of the one list that has it
    const hits = all.flatMap((r) => {
      const x = readRoutineChange(text, { name: r.name, steps: r.steps, when: r.when, today: clockOf(r, now).day });
      const d = x.changes[0];
      return x.changes.length === 1 &&
        d?.kind === 'did' &&
        d.answers.length > 0 &&
        d.answers.every((y) => r.steps.find((s) => s.id === y.step)?.kind === 'number' && fitsStep(text, r, y.step))
        ? [{ r, x }]
        : [];
    });
    if (hits.length === 1) return changed(c, me, hits[0]!.r, hits[0]!.x.changes, [], now);
    return whichOne(
      text,
      hits.map((h) => h.r),
    );
  }
  // "left out last week" without a name is asked of the only one there is
  const r =
    only?.[0] ??
    routineNamed(`${q.about} ${LISTS.test(text) ? 'checklist' : ''}`, all) ??
    (all.length === 1 && (q.kind === 'skipped' || q.kind === 'left') && q.about.split(/\s+/).length <= 3 ? all[0] : undefined);
  if (r === undefined) {
    return whichOne(text, routinesAlike(q.about, all));
  }
  const x = readRoutineChange(text, { name: r.name, steps: r.steps, when: r.when, today: clockOf(r, now).day });
  return x.changes[0]?.kind === 'ask' ? changed(c, me, r, x.changes, [], now) : undefined;
}
const fitsStep = (text: string, r: KeptRoutine, step: string): boolean =>
  fitOf(text.replace(/-?\d[\d.,]*/g, ' '), { name: r.steps.find((s) => s.id === step)?.text ?? '', steps: [] }) >= 0.5;
/** What may be one, where nothing else knew what to do with it: "every Monday someone has to check the first aid box". */
export async function looseRoutine(c: Where, me: string, text: string, o: RoutineAskOptions): Promise<AskAnswer | undefined> {
  const a = routineIn(text);
  return a === undefined ? undefined : routineAnswer(c, await keepAsked(c, me, a, text, o), {}, o.now);
}
const speaksOf = (text: string, r: KeptRoutine): boolean =>
  text.length <= 200 && (LISTS.test(text) || /\bsteps?\b/i.test(text) || fitOf(text, r) >= 0.5) && !/\?\s*$/.test(text);
async function changed(
  c: Where,
  me: string,
  r: KeptRoutine,
  l: Parameters<typeof doAll>[3],
  missed: readonly string[],
  now: Date,
): Promise<AskAnswer> {
  try {
    const x =
      l.length === 1 && missed.length === 0 ? await doTo(c, me, r.routineId, l[0]!, now) : await doAll(c, me, r.routineId, l, missed, now);
    if (x.quiet !== true)
      await recordRoutine(c, me, l.some((y) => y.kind === 'stop') ? 'routine.ended' : 'routine.changed', r.routineId, {
        how: 'said',
        steps: x.routine.steps.length,
      });
    return routineAnswer(c, x.routine, x, now);
  } catch (e) {
    if (!(e instanceof XoError)) throw e;
    return routineAnswer(c, await getRoutine(c, r.routineId), { said: e.message, quiet: true }, now);
  }
}
