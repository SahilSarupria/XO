/** ADR 0148, 0150 — the part of the Ask box that takes "make next week's rota", and what is said about a plan that stands. */
import { XoError } from '@xo/errors';
import { kindIn, mayPlan, readChange, readPlan, type ReadPlan } from '@xo/placing';
import { stemsOf } from '@xo/whole-job';
import type { GovernedDeps } from '../chat/governed.js';
import { recordPlacing } from '../placings/audit.js';
import { changeByModel, readByModel } from '../placings/model.js';
import { againFrom, sayTo, showPlacing, startPlacing } from '../placings/service.js';
import { allPlacings, type Placing } from '../placings/store.js';
import { wordsFor } from '../placings/words.js';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith } from '../whole-jobs/service.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { asksWhatGoes, asksWhatWasDone, asksWhy } from './ways.js';

const SHOW =
  /^\s*(?:(?:please|can\s+you|could\s+you)\s+)*(?:show(?:\s+me)?|open|see|view|bring\s+up|where\s+is|how\s+(?:is|does)|what(?:'s|\s+is)\s+(?:on\s+)?)\s*(.+?)(?:\s+(?:look(?:ing|s)?|now|again))?\s*[?.!]*\s*$/i;
const SMALL = new Set('the a an our my this next week for of in on current last latest please me us who is it look'.split(' '));
/** A plan that stands, by its name: "show me the rota". */
export function placingNamed(text: string, all: readonly Placing[]): Placing | undefined {
  const said = SHOW.exec(text)?.[1];
  if (said === undefined) return undefined;
  const words = stemsOf(said).filter((w) => !SMALL.has(w));
  if (words.length === 0) return undefined;
  const fits = all.filter((p) => {
    const name = stemsOf(p.spec.name);
    return (
      words.every((w) => name.includes(w)) || (words.length === 1 && p.spec.kind === 'shifts' && /^(?:rota|roster|shift)$/.test(words[0]!))
    );
  });
  return fits.find((p) => p.used !== undefined) ?? fits[0];
}
/** Asked of the plan that stands, however much it sounds like the beginning of one. */
const ASKED: ReadonlySet<string> = new Set(['who', 'on', 'about', 'fair', 'undo', 'another', 'mend']);
/** A plan of its own is asked for, and no change of the one above. */
const ANOTHER =
  /\b(?:an?|another|new|separate|second)\s+(?:\p{L}+\s+){0,3}(?:rotas?|rosters?|schedules?|timetables?|seating|plans?|turns)\b|^\W*(?:(?:please|now|and|then|ok(?:ay)?|can\s+you|could\s+you|i\s+(?:need|want)|we\s+(?:need|want)|let's|to)\s+)*(?:make|create|plan|draw|build|set\s+up|prepare|organi[sz]e|schedule|arrange|seat|pair|split|divide|assign|distribute|share|rotate|book|give\s+(?:every|each|all))\b(?!\s+(?:it|this|that|them|the\s+(?:early|late|rota|roster|plan|tables?|groups?|teams?)|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b)/iu;
/** Answered, and nothing changed. */
const ONLY_ASKED: ReadonlySet<string> = new Set(['who', 'on', 'about', 'fair']);
const OTHER = /^\W*(?:write|draft|make\s+(?:me\s+)?an?|create|show|list|find|e-?mail|send|remind|chart|count)\b/i;
/** Somebody cannot come: said of the plan they are in, wherever the conversation was. */
const CANNOT = /\b(?:ill|sick|off|away|unwell|poorly|can(?:'t|’t|not)|cannot|unavailable|holiday|leave|not\s+coming|called\s+in)\b/i;

export async function askForPlacing(
  c: Where,
  me: string,
  text: string,
  o: {
    readonly timezone: string;
    readonly last?: string | undefined;
    readonly now?: Date;
    readonly model?: () => Promise<GovernedDeps | undefined>;
    readonly onModel?: () => void;
  },
): Promise<AskAnswer | undefined> {
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined || asksWhy(text)) return undefined;
  const now = o.now ?? new Date();
  const fresh = text.length <= 800 && kindIn(text) !== undefined;
  const maybe = o.last !== undefined || CANNOT.test(text) || SHOW.test(text);
  // words of a plan, said in a way the program does not know: the workspace's model may say them again, where it has one
  const model = !fresh && (o.last !== undefined || !mayPlan(text)) ? undefined : await o.model?.();
  if (!fresh && !maybe && model === undefined) return undefined;
  const all = maybe ? await allPlacings(c) : [];
  const today = nowIn(o.timezone, now).day;
  const shown = async (
    p: Placing,
    more: { said?: string; quiet?: boolean; place?: string; who?: string; open?: 'letters' | 'ask' } = {},
  ): Promise<AskAnswer> => ({
    kind: 'placing',
    placingId: p.placingId,
    name: p.spec.name,
    ...(more.said !== undefined && more.said !== '' ? { said: more.said } : {}),
    ...(more.quiet === true ? { quiet: true as const } : {}),
    ...(more.place !== undefined ? { place: more.place } : {}),
    ...(more.who !== undefined ? { who: more.who } : {}),
    ...(more.open !== undefined ? { open: more.open } : {}),
    placing: await showPlacing(c, p, me, { now }),
  });
  if (!fresh) {
    const named = placingNamed(text, all);
    if (named !== undefined) return shown(named);
  }
  const last = all.find((p) => p.placingId === o.last);
  const ws = await worldWith(c, me);
  // what is said right after a plan is about it, unless it asks for another one in full
  const standing =
    last ??
    (CANNOT.test(text)
      ? all.find((p) => p.used !== undefined && (p.spec.to ?? p.spec.from ?? '9999') >= today && says(text, p, ws, today))
      : undefined);
  if (standing !== undefined && !(fresh && last === undefined)) {
    let r = readChange(text, standing.spec, wordsFor(standing, ws, today), today);
    let again = '';
    // of this plan, in words the program does not know, or knows only in part: the workspace's model may say it again
    if (!fresh && text.length <= 200 && (r === undefined ? near(text, standing, ws, today) : r.doubts.length > 0)) {
      const helper = await o.model?.();
      if (helper !== undefined) o.onModel?.();
      const m = helper === undefined ? undefined : await changeByModel(helper, text, standing, wordsFor(standing, ws, today), today);
      if (m !== undefined) [r, again] = [m.read, `Read as “${m.say}”. `];
    }
    // a request that is whole by itself makes a plan of its own, unless it says "the same" or speaks of the one above
    const ofThis =
      !fresh ||
      (r !== undefined &&
        ((r.change.kind === 'again' && text.length < 80) ||
          ASKED.has(r.change.kind) ||
          (text.length <= 160 && kindIn(text) === standing.spec.kind && !ANOTHER.test(text))));
    if (r !== undefined && ofThis) {
      const x = r.change;
      if (x.kind === 'send' || x.kind === 'ask') return shown(standing, { open: x.kind === 'send' ? 'letters' : 'ask' });
      try {
        if (x.kind === 'again') {
          const p = await againFrom(c, me, standing.placingId, x, now);
          await recordPlacing(c, me, 'placing.made', p, { again: true });
          return await shown(p, { said: `${again}The same again, for the time after it.` });
        }
        const nothing =
          x.kind === 'rules' &&
          x.rules.length + x.needs.length + x.closed.length + x.shut.length === 0 &&
          x.need === undefined &&
          x.size === undefined;
        if (nothing)
          return r.unknown.length > 0 || r.twice !== undefined
            ? await shown(standing, {
                said:
                  r.twice !== undefined
                    ? `More than one is called ${r.twice.join(' and ')}: say the whole name.`
                    : `${r.unknown.join(' and ')} ${r.unknown.length === 1 ? 'is' : 'are'} not in this plan.`,
                quiet: true,
              })
            : undefined;
        const did = await sayTo(c, me, standing.placingId, x, now);
        if (x.kind !== 'who') await recordPlacing(c, me, 'placing.changed', did.placing, { how: 'said' });
        const odd = r.unknown.length > 0 ? ` ${r.unknown.join(' and ')} ${r.unknown.length === 1 ? 'is' : 'are'} not in this plan.` : '';
        const left = r.doubts.length > 0 ? ` Not used: ${r.doubts.map((d) => `“${d}”`).join(', ')}.` : '';
        return await shown(did.placing, {
          said: `${again}${did.said}${odd}${left}`.trim(),
          quiet: ONLY_ASKED.has(x.kind),
          ...(did.place !== undefined ? { place: did.place } : {}),
          ...(did.who !== undefined ? { who: did.who } : {}),
        });
      } catch (e) {
        // it was plainly meant for this plan, and cannot be done: that is the answer
        if (e instanceof XoError) return shown(standing, { said: e.message, quiet: true });
        throw e;
      }
    }
  }
  // it speaks of this plan, and XO does not see what is meant: better said than taken for something else
  if (!fresh && last !== undefined && text.length <= 160 && aboutIt(text, last, ws, today))
    return shown(last, {
      said: 'XO did not see what to change. Say it with a name and a day, like “Ben is off on Thursday”, or tap a place.',
      quiet: true,
    });
  if (!fresh && (model === undefined || !mayPlan(text))) return undefined;
  const own = fresh ? readPlan(text, ws, { today }) : undefined;
  let r = own;
  let byModel = false;
  if (model !== undefined && (own === undefined || unsure(own))) {
    o.onModel?.();
    const m = await readByModel(model, text, ws, { today });
    if (m !== undefined && (own === undefined || m.doubts.length + m.unknown.length < own.doubts.length + own.unknown.length))
      [r, byModel] = [m, true];
  }
  if (r === undefined) return undefined;
  const p = await startPlacing(c, me, r, { asked: text, timezone: o.timezone, now, ws, byModel });
  await recordPlacing(c, me, 'placing.made', p, {});
  return shown(p);
}
/** It speaks of the plan it was said under: somebody in it, or a day, a time or a place, and it asks for nothing else. */
const near = (text: string, p: Placing, ws: Awaited<ReturnType<typeof worldWith>>, today: string): boolean =>
  aboutIt(text, p, ws, today) ||
  (!OTHER.test(text) &&
    /\b(?:shifts?|rota|roster|tables?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|early|late|earl(?:y|ies)|lates|mornings?|afternoons?|evenings?|nights?|weekends?|gaps?)\b/i.test(
      text,
    ));
/** Somebody in the plan is named, and something of a plan with them; and it asks for nothing else. */
function aboutIt(text: string, p: Placing, ws: Awaited<ReturnType<typeof worldWith>>, today: string): boolean {
  if (OTHER.test(text)) return false;
  const w = wordsFor(p, ws, today);
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const named = [...w.units, ...(w.places ?? [])].some((u) => words.includes(u.label.toLowerCase().split(/\s+/)[0]!));
  return (
    named &&
    /\b(?:shifts?|rota|roster|plan|tables?|teams?|groups?|turns?|slots?|off|on|with|mon|tue|wed|thu|fri|sat|sun|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|early|late|mornings?|evenings?|nights?|weekends?)\b/i.test(
      text,
    )
  );
}
/** A number that was used for nothing, or several words of it: something was asked for that the program did not read. */
const unsure = (r: ReadPlan): boolean =>
  r.doubts.some((x) => /^(?:\d|two|three|four|five|six|seven|eight|nine|ten|twelve|twice)\b/i.test(x)) ||
  r.doubts.length + r.unknown.length >= 2;
function says(text: string, p: Placing, ws: Awaited<ReturnType<typeof worldWith>>, today: string): boolean {
  const r = readChange(text, p.spec, wordsFor(p, ws, today), today);
  if (r === undefined || r.change.kind !== 'rules') return false;
  const { away } = r.change;
  const ids = new Set(Object.values(p.placed).flat());
  return (
    away.length > 0 &&
    away.some((x) => ids.has(x) || Object.entries(p.names).some(([id, n]) => n.toLowerCase() === x.toLowerCase() && ids.has(id)))
  );
}
