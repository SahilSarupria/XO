/** ADR 0164 — is this what was said and agreed in a meeting? Notes, minutes and conversations are; a plan, a letter to be written and an article are not. */
import { roadIn } from '@xo/roads';
import { partIn, type Part } from './lexicon/words.js';
import type { Agreed } from './model.js';
import { readAgreed, type ReadRules } from './read.js';
import { rowsOf } from './rows.js';
import { isTalk } from './said.js';

const CALLED =
  /\b(?:meeting|mtg|(?:meeting|board|committee|team|the|short|draft|our) minutes|(?<!\d\s)minutes (?:of|from|for|[-–—:])|^\W*minutes\b|notes|(?:discussion|conversation|call|talk|lunch) (?:with|w\/?|about|of|on)|(?:summary|points|outcomes?|recap) (?:of|from) (?:the|our|my|today)|things we|outcomes?|post-?mortem|raid log|actions from|recap|stand-?up|huddle|retro(?:spective)?|debrief|kick-?off|action (?:items?|points?|log)|transcript|what (?:we|was) (?:agreed|decided|said)|(?:we|was) agreed|follow-?up (?:from|to|tasks)|1:1|one[- ]on[- ]one|besprechung|sync|weekly|call (?:w\/|with)|next steps)\b/i;
/** Something else is wanted of the words below. */
const ELSE =
  /^\W*(?:(?:please|can you|could you|help me|i need you to|i want you to)\s+)*(?:write|draft|reply|answer|translate|summari[sz]e|proofread|correct|shorten|rephrase|improve|explain|compare|calculate|create (?:a )?(?:presentation|slide)|make (?:a|me a) (?:plan|time\s?line|road\s?map|presentation|spreadsheet|chart))\b/i;
const KEEP =
  /\b(?:keep|save|sort|note|remember|track|follow up|turn .{0,40}into (?:a |an |my |our )?(?:to-?do|task|action|list)|what (?:did we|was|were) (?:agree|decide)d?|who does what|extract|pull out|find) ?\b/i;
export interface Notes {
  readonly read: Agreed;
  /** The words themselves say that it is a meeting. */
  readonly sure: boolean;
}
export function notesIn(text: string, o: ReadRules): Notes | undefined {
  const t = text.trim();
  if (t.length < 40) return undefined;
  const rows = rowsOf(t);
  const first = t.split('\n').slice(0, 3).join(' ').slice(0, 260);
  // "Kick-off meeting" as the first of many steps does not say that this is one
  const over = rows
    .slice(0, 3)
    .filter((r) => !r.bullet && r.cells === undefined && !/\t|\S,\S.*\S,\S/.test(r.raw))
    .map((r) => r.text)
    .join(' ')
    .slice(0, 260);
  // "write a follow-up to these notes" is a letter
  if (ELSE.test(first) && !KEEP.test(first.slice(0, 160))) return undefined;
  const parts = new Set(
    rows
      .filter((r) => r.head === true)
      .map((r) => partIn(r.text))
      .filter((p): p is Part => p === 'task' || p === 'decision' || p === 'open'),
  );
  const people = rows.some((r) => /^\W*(?:attendees|participants|present|in attendance)\W*(?:[:：]|$)/i.test(r.text));
  const called = CALLED.test(over) || people;
  const talk = isTalk(t);
  if (rows.length < 2 && t.split(/[.!?]\s/).length < 3) return undefined;
  const read = readAgreed(t, o);
  // steps with people and days that lead to a day are a plan (ADR 0153), unless something was plainly decided beside them
  const road = parts.size < 2 && !people && !talk ? roadIn(t, o) : undefined;
  const plan = road !== undefined;
  const settled = read.items.some((x) => x.kind !== 'task' && x.ask === undefined);
  // each step waits for another, or has a day it begins: whatever the talk was called, this is the plan that came out of it
  if (
    plan &&
    !settled &&
    (road.read.steps.filter((s) => s.after.some((l) => l.guess !== true)).length >= (/\bfirst\b[^]*\bthen\b/i.test(t) ? 1 : 2) ||
      /(?:^|[|,;\t])\s*(?:start(?:s| date)?|finish|predecessors?|depends(?: on)?|duration|% complete)\s*(?:[|,;\t]|$)/im.test(t))
  )
    return undefined;
  if (!called && !talk && parts.size < 2) {
    // nobody calls it a meeting: several lines that say who does what, beside something decided or open
    const own = read.items.filter((x) => x.kind === 'task' && x.who.length > 0 && x.ask !== 'maybe').length;
    // somebody has something to do, and beside it something is plainly decided or open, or a second one has something too
    const two =
      new Set(read.items.filter((x) => x.ask !== 'maybe').map((x) => x.kind)).size >= 2 &&
      (own >= 2 || read.items.some((x) => x.kind !== 'task' && x.ask === undefined));
    if (plan && !(read.how === 'listed' && read.items.some((x) => x.kind === 'decision' && x.ask === undefined))) return undefined;
    return rows.length >= 3 &&
      read.items.length >= 3 &&
      own >= 1 &&
      two &&
      !/^(?:what|how|can|could|which|who|when|where|why|do|does|is|are|should)\b/i.test(t)
      ? { read, sure: false }
      : undefined;
  }
  const n = read.items.filter((x) => x.ask === undefined || x.ask === 'kind').length;
  if (n === 0 || read.items.length < 2) return undefined;
  if (talk && !called && (read.items.length < 2 || read.people.length < 2)) return undefined;
  return { read, sure: called || parts.size >= 2 };
}
