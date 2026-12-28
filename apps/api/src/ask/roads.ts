/** ADR 0152 to 0154 — the part of the Ask box that takes a plan somebody brings, or asks for one, and what is said while it is under way. */
import { XoError } from '@xo/errors';
import { Calendar, Finder, nameOf, readRoad, readRoadChanges, roadIn, rootsOf, stepsOf, type RoadChange, type RoadRead } from '@xo/roads';
import { stemsOf } from '@xo/whole-job';
import type { GovernedDeps } from '../chat/governed.js';
import { listsOf } from '../list-jobs/service.js';
import { recordRoad } from '../roads/audit.js';
import { changeByModel, suggestSteps, tableByModel } from '../roads/model.js';
import { peopleHere } from '../roads/people.js';
import { doAll, putSteps, showRoad, startRoad } from '../roads/service.js';
import { allRoads, type KeptRoad } from '../roads/store.js';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith } from '../whole-jobs/service.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { asksWhatGoes, asksWhatWasDone, asksWhy } from './ways.js';

const SHOW =
  /^\s*(?:(?:please|can\s+you|could\s+you)\s+)*(?:show(?:\s+me)?|open|see|view|bring\s+up|where\s+is|where\s+are\s+we\s+(?:with|on)|how\s+(?:is|are\s+we\s+doing\s+with|far\s+(?:is|are\s+we\s+with))|what(?:'s|\s+is)\s+(?:open|late|left|next)\s+(?:for|on|with|in))\s*(.+?)(?:\s+(?:look(?:ing|s)?|now|again|going|coming\s+along|doing))?\s*[?.!]*\s*$/i;
const SMALL = new Set(
  'the a an our my for of in on current last latest please me us is it look plan timeline roadmap project countdown'.split(' '),
);
/** A plan that stands, by its name: "show me the plan for the summer fair". */
export function roadNamed(text: string, all: readonly KeptRoad[]): KeptRoad | undefined {
  const said = SHOW.exec(text)?.[1];
  if (said === undefined) return undefined;
  const words = stemsOf(said).filter((w) => !SMALL.has(w));
  if (words.length === 0) {
    const used = all.filter((r) => r.used !== undefined && r.ended === undefined);
    return /\b(?:plan|timeline|roadmap|countdown)\b/i.test(said) && used.length === 1 ? used[0] : undefined;
  }
  const fits = all.filter((r) => {
    const name = stemsOf(r.name);
    return words.every((w) => name.includes(w));
  });
  return fits.find((r) => r.used !== undefined) ?? fits[0];
}
/** A plan of its own is asked for, and no change of the one above. */
const ANOTHER = /\b(?:an?|another|new|separate|second)\s+(?:\p{L}+\s+){0,3}(?:plan|time\s?line|road\s?map|countdown|schedule)\b/iu;
/** Something else is wanted, and no word on how far a plan is. */
const OTHER =
  /^\W*(?:(?:please|can\s+you|could\s+you)\s+)*(?:write|draft|make\s+(?:me\s+)?an?\s+(?!step)|create|list\b|find|e-?mail|remind|chart|plot|count|sort|merge|compare|translate|summari[sz]e)\b/i;
/** How far something is, said wherever the conversation was. */
const NEWS: ReadonlySet<RoadChange['kind']> = new Set(['done', 'begun', 'later', 'stuck']);
const PLANLIKE = /\b(?:plan|time\s?line|road\s?map|milestones?|deadlines?|by\s+then|first|then|after\s+that|before\s+that|finally|once)\b/i;

/** Days are written month first where that is how it is done. */
export const monthFirst = (timezone: string): boolean =>
  /^(?:US\/|America\/(?:New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Nome|Adak|Menominee|Indiana\/|Kentucky\/|North_Dakota\/)|Pacific\/Honolulu)/.test(
    timezone,
  );
export interface RoadAskOptions {
  readonly timezone: string;
  readonly last?: string | undefined;
  readonly now?: Date;
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: (doing: 'steps' | 'words') => void;
}
type More = {
  said?: string;
  quiet?: boolean;
  step?: string;
  who?: string;
  open?: 'letters' | 'ways' | 'next' | 'tight' | 'people';
  ask?: readonly string[];
};
export async function roadAnswer(c: Where, me: string, r: KeptRoad, more: More = {}, now = new Date()): Promise<AskAnswer> {
  return {
    kind: 'road',
    roadId: r.roadId,
    name: r.name,
    ...(more.said !== undefined && more.said !== '' ? { said: more.said } : {}),
    ...(more.quiet === true ? { quiet: true as const } : {}),
    ...(more.step !== undefined ? { step: more.step } : {}),
    ...(more.who !== undefined ? { who: more.who } : {}),
    ...(more.open !== undefined ? { open: more.open } : {}),
    ...(more.ask !== undefined ? { ask: more.ask } : {}),
    road: await showRoad(c, r, me, { now }),
  };
}
/** A plan is begun: where nobody gave steps, the workspace's model may name some to begin with. */
async function begin(
  c: Where,
  me: string,
  text: string,
  read: RoadRead,
  how: 'brought' | 'said',
  o: RoadAskOptions,
  byModel = false,
): Promise<AskAnswer> {
  const now = o.now ?? new Date();
  let r = await startRoad(c, me, read, { asked: text, timezone: o.timezone, how, now, ...(byModel ? { byModel: true } : {}) });
  await recordRoad(c, me, 'road.made', r.roadId, { how, steps: r.steps.length });
  if (r.steps.length === 0) {
    const model = await o.model?.();
    if (model !== undefined) {
      o.onModel?.('steps');
      const today = nowIn(o.timezone, now).day;
      const left = r.day === undefined ? undefined : new Calendar(r).between(today, r.day);
      const steps = await suggestSteps(model, {
        name: r.name,
        ...(r.day !== undefined ? { day: r.day } : {}),
        today,
        ...(left !== undefined ? { left } : {}),
        asked: text,
      });
      if (steps !== undefined) r = (await putSteps(c, r.roadId, steps, { byModel: true, now })).road;
    }
  }
  return roadAnswer(c, me, r, {}, now);
}
/** Steps said for a plan that has none yet: one on each line, or in one row. */
export function stepsIn(
  text: string,
  o: { readonly today: string; readonly people?: readonly string[]; readonly monthFirst?: boolean },
): RoadRead | undefined {
  const t = text.trim();
  if (t.includes('\n')) {
    const as = readRoad(t, o);
    const lines = t.split('\n').filter((l) => l.trim() !== '');
    // plain lines are steps here, whatever they would be in a letter, and are done as they stand
    const each = lines.some((l) => /^\s*(?:[-*•|#]|\d+[.)])/.test(l))
      ? undefined
      : readRoad(lines.map((l, i) => `${i + 1}. ${l.trim()}`).join('\n'), o);
    return (each?.steps.length ?? 0) > (as?.steps.length ?? 0) ? each : as;
  }
  const parts = t
    .replace(/^\s*(?:we\s+(?:need|have)\s+to|first|the\s+steps\s+are|steps?)\s*:?\s+/i, '')
    .split(/\s*[;,]\s*(?:and\s+|then\s+)*|\s+and\s+then\s+|\s*,?\s+then\s+/i)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  return parts.length < 2 ? undefined : readRoad(parts.map((p, i) => `${i + 1}. ${p.charAt(0).toUpperCase()}${p.slice(1)}`).join('\n'), o);
}

export async function askForRoad(c: Where, me: string, text: string, o: RoadAskOptions): Promise<AskAnswer | undefined> {
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined || asksWhy(text)) return undefined;
  const now = o.now ?? new Date();
  const today = nowIn(o.timezone, now).day;
  const usual = { today, monthFirst: monthFirst(o.timezone) };
  const first = roadIn(text, usual);
  const said = text.length <= 400 && !text.includes('\n');
  const show = said && SHOW.test(text) && !ANOTHER.test(text);
  const maybe =
    o.last !== undefined ||
    (said &&
      (show ||
        /\b(?:done|finished|ready|late|delayed|longer|stuck|later|started|begun|\p{L}{2,}ed|built|made|found|bought|paid|sent|written|chosen|is\s+in|are\s+in|came\s+(?:in|through))\b/iu.test(
          text,
        )));
  if (first === undefined && !maybe && !(text.length > 300 && PLANLIKE.test(text))) return undefined;
  const all = maybe ? await allRoads(c) : [];
  if (first === undefined && maybe && all.length === 0) return undefined;
  if (show || (first === undefined && said)) {
    const named = roadNamed(text, all);
    if (named !== undefined) return roadAnswer(c, me, named, {}, now);
  }
  const people = peopleHere(await worldWith(c, me), today);
  const opts = { ...usual, people };
  const last = all.find((r) => r.roadId === o.last);
  // a plan without steps waits for them
  if (last !== undefined && last.steps.length === 0 && last.ended === undefined && !ANOTHER.test(text) && !OTHER.test(text)) {
    const got = stepsIn(text, opts);
    if (got !== undefined && got.steps.length >= 2) {
      const did = await putSteps(c, last.roadId, got.steps, { now });
      await recordRoad(c, me, 'road.changed', last.roadId, { how: 'steps' });
      return roadAnswer(c, me, did.road, { said: did.said }, now);
    }
  }
  const another = first !== undefined && (first.how === 'brought' || ANOTHER.test(text) || (last === undefined && first.how === 'said'));
  if (last !== undefined && !another && said) {
    let { changes, missed } = readRoadChanges(text, last, opts);
    let again = '';
    if (changes.length === 0 && first === undefined && text.length <= 220 && !OTHER.test(text) && near(text, last)) {
      const model = await o.model?.();
      if (model !== undefined) o.onModel?.('words');
      const m = model === undefined ? undefined : await changeByModel(model, text, last, opts);
      if (m !== undefined) [changes, missed, again] = [m.changes, m.missed, `Read as “${m.say}”. `];
    }
    if (changes.length > 0) return changed(c, me, last, changes, missed, again, now);
    // it speaks of this plan, and XO does not see what is meant: better said than taken for something else
    if (first === undefined && !OTHER.test(text) && near(text, last) && text.length <= 200)
      return roadAnswer(
        c,
        me,
        last,
        {
          said: 'XO did not see what to change. Say it with the step, like “the permit is done” or “the paint needs two more days”, or tap the step.',
          quiet: true,
        },
        now,
      );
  }
  // how far something is, said in another conversation: only where one plan plainly has that step
  if (last === undefined && first === undefined && said) {
    const hits = all
      .filter((r) => r.used !== undefined && r.ended === undefined)
      .flatMap((r) => {
        const { changes: x, missed } = readRoadChanges(text, r, opts);
        const ids = x.flatMap(stepsOf);
        // several things of one plan speak for that plan, also where one of them alone would not
        return x.length > 0 &&
          x.every((y) => NEWS.has(y.kind)) &&
          ids.length > 0 &&
          (ids.length === 1 ? plainly(text, r, ids[0]!) : ids.filter((i) => plainly(text, r, i)).length >= 2)
          ? [{ r, x, missed }]
          : [];
      });
    if (hits.length === 1) return changed(c, me, hits[0]!.r, hits[0]!.x, hits[0]!.missed, '', now);
  }
  if (first !== undefined) {
    // read again with the people here: "Ana" is somebody, and "Paint" is not
    const read = roadIn(text, opts)?.read ?? first.read;
    if (first.how === 'said' && read.steps.length === 0 && text.length > 260) {
      const m = await tabled(text, opts, o);
      if (m !== undefined) return begin(c, me, text, m, 'brought', o, true);
    }
    return begin(c, me, text, read, first.how, o);
  }
  // a plan that stands in long sentences: a model may write it as a table, and the program reads that
  if (
    text.length > 300 &&
    PLANLIKE.test(text) &&
    last === undefined &&
    /\bplan\b|\btime\s?line\b|\broad\s?map\b/i.test(`${text.slice(0, 160)} ${text.slice(-160)}`)
  ) {
    const m = await tabled(text, opts, o);
    if (m !== undefined && (m.day !== undefined || m.steps.length >= 3)) return begin(c, me, text, m, 'brought', o, true);
  }
  return undefined;
}
async function tabled(
  text: string,
  opts: { today: string; people: readonly string[]; monthFirst: boolean },
  o: RoadAskOptions,
): Promise<RoadRead | undefined> {
  const model = await o.model?.();
  if (model === undefined) return undefined;
  o.onModel?.('words');
  return tableByModel(model, text, opts);
}
async function changed(
  c: Where,
  me: string,
  r: KeptRoad,
  all: readonly RoadChange[],
  missed: readonly string[],
  again: string,
  now: Date,
): Promise<AskAnswer> {
  try {
    const did = await doAll(c, me, r.roadId, all, missed, now);
    if (did.quiet !== true)
      for (const x of all) await recordRoad(c, me, x.kind === 'again' ? 'road.made' : 'road.changed', did.road.roadId, { how: x.kind });
    return await roadAnswer(
      c,
      me,
      did.road,
      {
        said: `${again}${did.said}`.trim(),
        ...(did.quiet === true ? { quiet: true } : {}),
        ...(did.step !== undefined ? { step: did.step } : {}),
        ...(did.who !== undefined ? { who: did.who } : {}),
        ...(did.show !== undefined ? { open: did.show } : {}),
        ...(did.ask !== undefined ? { ask: did.ask } : {}),
      },
      now,
    );
  } catch (e) {
    // it was plainly meant for this plan, and cannot be done: that is the answer
    if (e instanceof XoError) return roadAnswer(c, me, r, { said: e.message, quiet: true }, now);
    throw e;
  }
}
/** It speaks of this plan: one of its steps or people is named, or the day itself. */
function near(text: string, r: KeptRoad): boolean {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return (
    new Finder(r.steps).in(text).length > 0 ||
    r.steps.some((s) => s.who.some((w) => words.includes(w.toLowerCase().split(/\s+/)[0]!))) ||
    /\b(?:the\s+(?:plan|day|deadline|step|steps|timeline)|in\s+time|on\s+track|behind|ahead)\b/i.test(text)
  );
}
/** Nearly all the words of the step's title were said, and more than one: this step, and not one that shares a word with it. */
function plainly(text: string, r: KeptRoad, id: string): boolean {
  const own = [...new Set(rootsOf(r.steps.find((s) => s.id === id)?.title ?? ''))];
  const said = new Set(rootsOf(text));
  const got = own.filter((w) => said.has(w)).length;
  return got >= 2 && got >= own.length * 0.6;
}

/** A file whose rows are steps with days or people: dropped without a word, or with "make this a plan". */
const STEP_HEAD =
  /^(?:tasks?|steps?|activit(?:y|ies)|milestones?|deliverables?|actions?|to-?dos?|what(?:\s+to\s+do)?|item|work\s*(?:item|package)|task\s*name|title|name)$/i;
const DAY_HEAD = /\b(?:start|begins?|end|ends|finish|due|deadline|by\s+when|until|target\s+date|duration|days|weeks?)\b/i;
const WANTS_PLAN =
  /\b(?:plan|time\s?line|road\s?map|countdown|critical\s+path|gantt|keep\s+(?:this|it|track)|what\s+(?:is|are)\s+(?:late|critical)|in\s+time)\b/i;
export async function roadFromFile(
  c: Where,
  me: string,
  text: string,
  ids: readonly string[],
  o: RoadAskOptions,
): Promise<AskAnswer | undefined> {
  if (ids.length !== 1 || text.length > 300 || (text !== '' && !WANTS_PLAN.test(text))) return undefined;
  const [f] = await listsOf(c, ids);
  if (f === undefined || f.list.rows.length < 2 || f.list.rows.length > 300) return undefined;
  const { head, rows, above } = f.list;
  const task = head.some((h) => STEP_HEAD.test(h.trim()));
  const sure = head.some((h) => /^(?:tasks?|steps?|activit(?:y|ies)|milestones?|deliverables?|task\s*name)$/i.test(h.trim()));
  if (!task || !head.some((h) => DAY_HEAD.test(h)) || (text === '' && !sure)) return undefined;
  const now = o.now ?? new Date();
  const today = nowIn(o.timezone, now).day;
  const opts = { today, monthFirst: monthFirst(o.timezone), people: peopleHere(await worldWith(c, me), today) };
  const cell = (s: string) => s.replace(/[\t\n\r]+/g, ' ').trim();
  const name = above.map(cell).find((l) => l.length > 3) ?? f.file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ');
  // a line over the table says what it is
  const over = above.map(cell).find((l) => l.length > 3);
  const titled = over === undefined ? undefined : nameOf('', over.replace(/\s+(?:tasks?|task\s+list|to-?dos?|steps)$/i, ''));
  const read = readRoad(
    [
      text !== '' ? text : '',
      name,
      '',
      head.map(cell).join('\t'),
      ...rows.filter((r) => r.no === undefined).map((r) => head.map((_h, i) => cell(r.cells[i] ?? '')).join('\t')),
    ]
      .filter((l, i) => i > 0 || l !== '')
      .join('\n'),
    opts,
  );
  if (read === undefined || read.steps.length < 2) return undefined;
  return begin(
    c,
    me,
    `${text !== '' ? `${text}\n` : ''}${f.file.name}`,
    { ...read, name: titled ?? (read.name === '' || read.name === 'Plan' ? name.slice(0, 60) : read.name) },
    'brought',
    o,
  );
}
