/**
 * ADR 0105 — trust that is earned. Every time a person approves something XO prepared and it turns out right, that is evidence; every
 * mistake is evidence too. When enough of one kind have been right in a row, XO may ask to do that kind by itself, never beyond what
 * was approved before: the same companies, no larger amounts, no more in a day. It still shows a person one in so many, the
 * permission ends on its day, and one mistake ends it at once. After a mistake the count starts again from nothing.
 */
import { createHash } from 'node:crypto';

export interface Done {
  readonly id: string;
  /** ISO time it was done. */
  readonly at: string;
  /** Who it was about. */
  readonly party: string;
  readonly amount: number;
  /** Approved by a person each time, or done under a permission. */
  readonly how: 'approved' | 'trusted';
  /** What went wrong, in a few words, and when that was known. */
  readonly mistake?: { readonly at: string; readonly why: string };
}

export interface TrustPolicy {
  /** Right in a row before XO asks. */
  readonly inARow: number;
  /** At most this many days before a permission is given again. */
  readonly maxDays: number;
  /** A person sees at least one in this many. */
  readonly oneIn: number;
}
export const DEFAULT_TRUST_POLICY: TrustPolicy = { inARow: 20, maxDays: 90, oneIn: 10 };

export interface Terms {
  readonly parties: readonly string[];
  readonly maxAmount: number;
  readonly maxADay: number;
  /** One in this many goes to a person first, chosen by chance. */
  readonly oneIn: number;
  /** YYYY-MM-DD, the last day it holds. */
  readonly until: string;
}

export interface TrustRecord {
  readonly done: number;
  readonly mistakes: number;
  /** Right in a row, up to now. */
  readonly inARow: number;
  readonly since?: string;
  readonly lastMistake?: { readonly at: string; readonly why: string };
  /** How many more in a row before XO may ask. */
  readonly toGo: number;
  /** The widest terms the record supports; absent until there is enough of one. */
  readonly offer?: Omit<Terms, 'until'>;
}

const partyKey = (p: string) => p.trim().toUpperCase();

export function recordOf(all: readonly Done[], policy: TrustPolicy = DEFAULT_TRUST_POLICY): TrustRecord {
  const done = [...all].sort((a, b) => a.at.localeCompare(b.at));
  const wrong = done.flatMap((d) => (d.mistake !== undefined ? [d.mistake] : [])).sort((a, b) => a.at.localeCompare(b.at));
  const last = wrong.at(-1);
  // what was done before a mistake came to light does not count towards the next stretch, whatever became of it
  const run = done.filter((d) => d.mistake === undefined && (last === undefined || d.at > last.at));
  const approved = run.filter((d) => d.how === 'approved');
  const base = {
    done: done.length,
    mistakes: wrong.length,
    inARow: run.length,
    ...(run[0] !== undefined ? { since: run[0].at } : {}),
    ...(last !== undefined ? { lastMistake: last } : {}),
    toGo: Math.max(0, policy.inARow - run.length),
  };
  // the limits come from what people approved, never from what XO did under an earlier permission: trust cannot widen itself
  if (run.length < policy.inARow || approved.length === 0) return base;
  const perDay = new Map<string, number>();
  for (const d of approved) perDay.set(d.at.slice(0, 10), (perDay.get(d.at.slice(0, 10)) ?? 0) + 1);
  const parties = [...new Map(approved.map((d) => [partyKey(d.party), d.party])).values()].sort((a, b) => a.localeCompare(b));
  return {
    ...base,
    offer: {
      parties,
      maxAmount: Math.max(...approved.map((d) => d.amount)),
      maxADay: Math.max(...perDay.values()),
      oneIn: policy.oneIn,
    },
  };
}

/** Why terms a person asks for go beyond what the record supports; undefined when they do not. */
export function beyond(
  asked: Terms,
  offer: Omit<Terms, 'until'>,
  today: string,
  policy: TrustPolicy = DEFAULT_TRUST_POLICY,
): string | undefined {
  const known = new Set(offer.parties.map(partyKey));
  const stranger = asked.parties.find((p) => !known.has(partyKey(p)));
  if (asked.parties.length === 0) return 'name at least one company';
  if (stranger !== undefined) return `nobody has approved one to ${stranger} yet`;
  if (!(asked.maxAmount > 0) || asked.maxAmount > offer.maxAmount) return `the largest a person approved is ${offer.maxAmount}`;
  if (!(asked.maxADay >= 1) || asked.maxADay > offer.maxADay) return `the most a person approved in a day is ${offer.maxADay}`;
  if (!(asked.oneIn >= 2) || asked.oneIn > policy.oneIn) return `a person sees at least one in ${policy.oneIn}`;
  if (asked.until < today) return 'the last day has passed';
  if (Date.parse(asked.until) - Date.parse(today) > policy.maxDays * 86_400_000)
    return `it is given for at most ${policy.maxDays} days at a time`;
  return undefined;
}

export type Decided = { readonly go: true } | { readonly go: false; readonly why: string; readonly kind: 'outside' | 'look' | 'today' };

/** Whether one more may go without a person. `doneToday` counts what already went under the permission that day. */
export function mayGo(
  t: Terms,
  x: { readonly id: string; readonly party: string; readonly amount: number },
  doneToday: number,
  today: string,
): Decided {
  const out = (why: string): Decided => ({ go: false, why, kind: 'outside' });
  if (today > t.until) return out(`the permission ended on ${t.until}`);
  if (!t.parties.some((p) => partyKey(p) === partyKey(x.party))) return out(`${x.party} is not one of the companies it covers`);
  if (x.amount > t.maxAmount) return out(`${x.amount} is more than the ${t.maxAmount} it covers`);
  // the same item is always picked, or never: asking again does not change it
  const drawn = createHash('sha256').update(`look|${x.id}`).digest().readUInt32BE(0) % t.oneIn === 0;
  if (drawn) return { go: false, kind: 'look', why: `one in ${t.oneIn} is shown to a person, and this is one` };
  if (doneToday >= t.maxADay) return { go: false, kind: 'today', why: `${t.maxADay} went today already` };
  return { go: true };
}
