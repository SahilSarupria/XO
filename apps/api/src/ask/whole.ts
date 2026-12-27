/** ADR 0142 — the part of the Ask box that takes several steps said in one go, and jobs that were given a name. */
import { partsOf, stemsOf } from '@xo/whole-job';
import type { GovernedDeps } from '../chat/governed.js';
import { asksWhatGoes, asksWhatWasDone, asksWhy, plannedInFull } from './ways.js';
import { asksForMenu } from './pictures.js';
import type { Where } from '../ways/service.js';
import { planOf, showPlan, showWhole } from '../whole-jobs/look.js';
import { planByModel } from '../whole-jobs/model.js';
import { allWhole, worldWith, type WholeJob } from '../whole-jobs/service.js';
import type { AskAnswer } from './ask-types.js';

const SMALL = new Set('the a an our my all of for to with and or in on it is are this that job please now again today'.split(' '));
const DO_IT =
  /^\s*(?:(?:please|can\s+you|could\s+you|now|ok(?:ay)?|xo)[\s,]+)*(?:do|run|start|begin|redo|repeat|go\s+(?:on\s+)?with|carry\s+on\s+with)\s+(.+?)\s*[.!?]*\s*$/i;
const HOW_IS =
  /^\s*(?:how\s+(?:is|are|did)|how(?:'s|\s+far\s+(?:is|are))|show(?:\s+me)?|open|where\s+(?:is|are|do\s+we\s+stand\s+with))\s+(.+?)(?:\s+(?:going|doing|go|coming\s+along|getting\s+on))?\s*[.!?]*\s*$/i;

/** A job that was kept, by the name it has: every word said is in the name, and the name is not half guessed. */
export function jobNamed(text: string, jobs: readonly WholeJob[]): { readonly job: WholeJob; readonly again: boolean } | undefined {
  if (jobs.length === 0) return undefined;
  const go = DO_IT.exec(text);
  const said = go?.[1] ?? HOW_IS.exec(text)?.[1] ?? (text.length <= 80 ? text : undefined);
  if (said === undefined) return undefined;
  const words = stemsOf(said).filter((w) => !SMALL.has(w));
  if (words.length === 0) return undefined;
  const fits = jobs
    .map((job) => {
      const name = stemsOf(job.name).filter((w) => !SMALL.has(w));
      return { job, name, n: words.filter((w) => name.includes(w)).length };
    })
    // alone, with no "do" or "how is" before it, only the whole name will do
    .filter((x) => x.n === words.length && (go !== null || HOW_IS.test(text) ? x.n * 2 >= x.name.length : x.n === x.name.length))
    .sort((a, b) => a.name.length - b.name.length);
  const [first, second] = fits;
  // two that fit as well are not one that was named
  if (first === undefined || (second !== undefined && second.name.length === first.name.length && second.job.name !== first.job.name))
    return undefined;
  return { job: first.job, again: go !== null };
}

export async function askForWhole(
  c: Where,
  me: string,
  text: string,
  o: { readonly timezone: string; readonly model: () => Promise<GovernedDeps | undefined>; readonly onModel?: () => void },
): Promise<{ readonly answer: AskAnswer; readonly byModel: boolean } | undefined> {
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined || asksWhy(text)) return undefined;
  const named = jobNamed(text, await allWhole(c));
  if (named !== undefined) {
    const { job } = named;
    return {
      answer: {
        kind: 'whole_job',
        jobId: job.jobId,
        name: job.name,
        ...(named.again ? { again: true as const } : {}),
        job: await showWhole(c, job, me, await worldWith(c, me)),
      },
      byModel: false,
    };
  }
  if (plannedInFull(text) || text.length > 1200) return undefined;
  // most of what is typed is one thing, and is known to be before any list is read
  const several =
    partsOf(text).length > 1 || /\b(?:every|until|till|once|when|whenever|before|after|if|days?|weeks?|months?|remind)\b/i.test(text);
  if (!several) return undefined;
  const ws = await worldWith(c, me);
  const r = planOf(text, ws, { timezone: o.timezone });
  const settled = r !== undefined && r.unused.length === 0 && r.unknown.length === 0 && r.lists === undefined;
  if (!settled && (r !== undefined || partsOf(text).length > 1)) {
    const model = await o.model();
    if (model !== undefined) {
      o.onModel?.();
      const m = await planByModel(model, text, ws, o.timezone);
      // what the words gave stands where the model left out a step of it
      const better =
        m !== undefined &&
        (r === undefined ? m.plan.stops.length > 1 && Object.keys(m.doubts).length === 0 : m.plan.stops.length >= r.plan.stops.length);
      if (m !== undefined && better)
        return {
          answer: {
            kind: 'whole',
            ...(await showPlan(c, me, ws, m.plan, {
              asked: text,
              timezone: o.timezone,
              doubts: m.doubts,
              unknown: m.unknown,
              byModel: true,
            })),
          },
          byModel: true,
        };
    }
  }
  return r === undefined
    ? undefined
    : {
        answer: {
          kind: 'whole',
          ...(await showPlan(c, me, ws, r.plan, {
            asked: text,
            timezone: o.timezone,
            doubts: r.doubts,
            unknown: r.unknown,
            ...(r.lists !== undefined ? { lists: r.lists } : {}),
          })),
        },
        byModel: false,
      };
}
