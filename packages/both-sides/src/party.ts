/** How another company answers, from this business's own requests to it: nothing here comes from anyone else's. */
import { standingOf } from './answer.js';
import type { Reply, Request } from './types.js';

export interface PartyRecord {
  readonly party: string;
  readonly asked: number;
  readonly answered: number;
  /** The middle one of the times to a first answer, in days. */
  readonly usualDays?: number;
  readonly lines: number;
  readonly agreedShare?: number;
  readonly disputed: number;
}

export function partyRecords(
  items: readonly { readonly request: Request; readonly askedAt: string; readonly replies: readonly Reply[] }[],
): PartyRecord[] {
  const by = new Map<string, typeof items>();
  for (const i of items) {
    const k = i.request.to.trim().toUpperCase();
    by.set(k, [...(by.get(k) ?? []), i]);
  }
  return [...by.values()]
    .map((list): PartyRecord => {
      const days: number[] = [];
      let answeredLines = 0;
      let agreed = 0;
      let disputed = 0;
      let lines = 0;
      for (const i of list) {
        const s = standingOf(i.request, i.replies);
        lines += s.of;
        answeredLines += s.answered;
        agreed += s.counts.agree;
        disputed += s.counts.dispute;
        if (s.firstReplyAt !== undefined) days.push(Math.max(0, (Date.parse(s.firstReplyAt) - Date.parse(i.askedAt)) / 86_400_000));
      }
      days.sort((a, b) => a - b);
      const mid =
        days.length === 0
          ? undefined
          : days.length % 2 === 1
            ? days[(days.length - 1) / 2]!
            : (days[days.length / 2 - 1]! + days[days.length / 2]!) / 2;
      return {
        party: list.at(-1)!.request.to,
        asked: list.length,
        answered: days.length,
        ...(mid !== undefined ? { usualDays: Math.round(mid * 10) / 10 } : {}),
        lines,
        ...(answeredLines > 0 ? { agreedShare: Math.round((agreed / answeredLines) * 1000) / 1000 } : {}),
        disputed,
      };
    })
    .sort((a, b) => b.asked - a.asked || a.party.localeCompare(b.party));
}
