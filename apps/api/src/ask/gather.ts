/** ADR 0146 — the part of the Ask box that takes "get everyone's size by Friday", and asks how that is going. */
import { readGather } from '@xo/gather';
import { stemsOf } from '@xo/whole-job';
import { listGatherings, lookAt, showGathering } from '../gather/service.js';
import { allGatherings, type Gathering } from '../gather/store.js';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith } from '../whole-jobs/service.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { asksWhatGoes, asksWhatWasDone, asksWhy } from './ways.js';

const SMALL = new Set(
  'the a an our my all of for to with and or in on it is are this that please now again today still yet everyone everybody'.split(' '),
);
const HOW_IS =
  /^\s*(?:how\s+(?:is|are|did)|how(?:'s|\s+far\s+(?:is|are|with))|show(?:\s+me)?|open|where\s+(?:is|are|do\s+we\s+stand\s+with))\s+(.+?)(?:\s+(?:going|doing|go|coming\s+(?:along|in)|getting\s+on))?\s*[.!?]*\s*$/i;
const WHO_LEFT =
  /^\s*(?:who\s+(?:is|are)\s+(?:still\s+)?(?:left|missing|outstanding)|who\s+(?:still\s+)?(?:has|have)(?:n['’]t|\s+not)\s+(?:answered|replied|responded|given|sent)(?:\s+(?:it|them|us|me|theirs|in|yet|anything|back))*|who\s+(?:has|have)\s+(?:answered|replied|responded))\s*[.!?]*\s*$/i;
/** Words a request to get something from people begins or goes on with; most of what is typed has none. */
const MAYBE =
  /\b(?:ask|asking|get|collect|gather|obtain|request|chase|round\s+up|need|needs|missing|find\s+out|fill|complete|check|confirm|verify|update|refresh|sign-?\s?ups?|sign\s+up|register|registration|rsvp|surveys?|polls?|questionnaires?|forms?|form|link|have|let|invite|send|owes?)\b/i;

/** One that goes, by the name it has. */
export function gatheringNamed(text: string, all: readonly Gathering[]): Gathering | undefined {
  const going = all.filter((g) => g.ended === undefined);
  if (going.length === 0) return undefined;
  if (WHO_LEFT.test(text)) return going.length === 1 ? going[0] : undefined;
  const said = HOW_IS.exec(text)?.[1];
  if (said === undefined) return undefined;
  const words = stemsOf(said).filter((w) => !SMALL.has(w));
  if (words.length === 0) return undefined;
  const nameOf = (g: Gathering) => [...stemsOf(g.name), ...g.asks.flatMap((a) => stemsOf(a.title))];
  const fits = going.filter((g) => words.every((w) => nameOf(g).includes(w)));
  if (fits.length > 0) return fits.length === 1 ? fits[0] : undefined;
  // "the open day sign-up": by a part of its name, and by how it was asked for
  const loose = going.filter((g) => {
    const name = nameOf(g);
    return words.some((w) => name.includes(w)) && words.every((w) => name.includes(w) || stemsOf(g.asked).includes(w));
  });
  return loose.length === 1 ? loose[0] : undefined;
}

export async function askForGather(
  c: Where,
  me: string,
  text: string,
  o: { readonly timezone: string; readonly links: boolean },
): Promise<AskAnswer | undefined> {
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined || asksWhy(text)) return undefined;
  const named = gatheringNamed(text, await allGatherings(c));
  if (named !== undefined)
    return {
      kind: 'gathering',
      gatherId: named.gatherId,
      name: named.name,
      gathering: await showGathering(c, named, me, { links: o.links }),
    };
  if (text.length > 800 || !MAYBE.test(text)) return undefined;
  const ws = await worldWith(c, me);
  const r = readGather(text, ws, { today: nowIn(o.timezone, new Date()).day, timezone: o.timezone });
  if (r === undefined) return undefined;
  const plan = {
    mode: r.mode,
    name: r.name,
    ...(r.about !== undefined ? { about: r.about } : {}),
    where: r.where,
    ...(r.top !== undefined ? { top: r.top } : {}),
    asks: r.asks,
    ...(r.until !== undefined ? { until: r.until } : {}),
    ...(r.again !== undefined ? { again: r.again } : {}),
    ...(r.purpose !== undefined ? { purpose: r.purpose } : {}),
    ...(r.check === true ? { check: true as const } : {}),
  };
  const lists = r.lists !== undefined ? { lists: r.lists } : {};
  return {
    kind: 'gather',
    asked: text,
    plan,
    refused: r.refused,
    doubts: r.doubts,
    ...lists,
    draft: await lookAt(c, me, ws, plan, { asked: text, timezone: o.timezone, refused: r.refused, doubts: r.doubts, ...lists }),
  };
}
export { listGatherings };
