/**
 * ADR 0125 — a download gone through a second time: only what is new since the last one, copies XO gave out and what became of them there,
 * and work people still ask an assistant for although XO does it. Worked out in the browser, like everything about a download.
 */
import { markOfHowTo, markOfLine, sameWords } from './marks';
import type { Arrival, Doc, HowTo, Line } from './read';
import type { MadeDoc } from './made';
import { sameWork, type Repeat } from './repeats';

export interface Known {
  readonly salt: string;
  readonly left: readonly string[];
  /** The time of the newest chat the last time, if there was one. */
  readonly newest?: string | undefined;
  readonly lines: readonly { readonly text: string }[];
  readonly howTos: readonly { readonly howToId: string; readonly title: string; readonly mark: string }[];
  readonly flows: readonly { readonly workflowId: string; readonly name: string; readonly goal: string; readonly approvedAt: string }[];
  /** ADR 0127: documents that are kept here already, by name and by where their maker keeps them. */
  readonly finished?: readonly { readonly title: string; readonly link: string | null }[];
}
export interface ChangedThere {
  /** Under the title it has here. */
  readonly it: HowTo;
  /** It was changed here as well since the copy was taken. */
  readonly both: boolean;
}
export interface StillAsked {
  readonly it: Repeat;
  readonly workflowId: string;
  readonly name: string;
  /** Days it was asked elsewhere since XO can do it. */
  readonly since: number;
}
export interface Sorted {
  readonly of: Arrival;
  /** In the team's memory already, word for word. */
  readonly here: number;
  /** Passed over the last time. */
  readonly left: number;
  readonly changedThere: readonly ChangedThere[];
  /** Copies there that are not what is here any more. */
  readonly old: readonly string[];
  readonly still: readonly StillAsked[];
  /** Asked again and again, but not since the last time. */
  readonly before: readonly Repeat[];
}
const lineMark = (salt: string, l: Pick<Line, 'text'>) => markOfLine(salt, l.text);
const howToMark = (salt: string, h: Pick<HowTo, 'title' | 'body'>) => markOfLine(salt, `how: ${h.title} ${h.body}`);
const madeMark = (salt: string, d: Pick<MadeDoc, 'title' | 'text' | 'link'>) =>
  markOfLine(salt, `made: ${d.title} ${d.link ?? ''} ${d.text.length}`);
const docMark = (salt: string, d: Pick<Doc, 'name' | 'project' | 'text'>) =>
  markOfLine(salt, `doc: ${d.project ?? ''} ${d.name} ${d.text.length}`);

export function sortOut(a: Arrival, k: Known): Sorted {
  const seen = new Set(k.left);
  let [here, left] = [0, 0];
  const known = new Set(k.lines.map((l) => markOfLine('', l.text)));
  const lines = a.lines.filter((l) => {
    if (known.has(markOfLine('', l.text)) && k.lines.some((x) => sameWords(x.text, l.text))) here++;
    else if (seen.has(lineMark(k.salt, l))) left++;
    else return true;
    return false;
  });
  const changedThere: ChangedThere[] = [];
  const old: string[] = [];
  const howTos = a.howTos.filter((h) => {
    const mark = markOfHowTo(h.when, h.body);
    const now = k.howTos.find((x) =>
      h.copyOf !== undefined ? x.howToId === h.copyOf.id : x.title.trim().toLowerCase() === h.title.trim().toLowerCase(),
    );
    if (now?.mark === mark) {
      here++;
      return false;
    }
    if (h.copyOf !== undefined && h.copyOf.mark === mark) {
      // as XO gave it, and XO has another one now, or none
      if (now !== undefined) old.push(now.title);
      return false;
    }
    if (seen.has(howToMark(k.salt, h))) {
      left++;
      return false;
    }
    if (h.copyOf === undefined || now === undefined) return true;
    changedThere.push({ it: { ...h, title: now.title }, both: now.mark !== h.copyOf.mark });
    return false;
  });
  const docs = a.docs.filter((d) => {
    if (!seen.has(docMark(k.salt, d))) return true;
    left++;
    return false;
  });
  const kept = (d: MadeDoc) =>
    (k.finished ?? []).some((f) => (f.link !== null && f.link === d.link) || f.title.trim().toLowerCase() === d.title.trim().toLowerCase());
  const made = a.made.filter((d) => {
    if (kept(d)) here++;
    else if (seen.has(madeMark(k.salt, d))) left++;
    else return true;
    return false;
  });
  const still: StillAsked[] = [];
  const before: Repeat[] = [];
  const since = k.newest?.slice(0, 10);
  const repeats = a.repeats.filter((r) => {
    const flow = sameWork(r.text, k.flows);
    if (flow !== undefined) {
      const n = r.days.filter((d) => d > flow.approvedAt.slice(0, 10)).length;
      if (n > 0) still.push({ it: r, workflowId: flow.workflowId, name: flow.name, since: n });
      return false;
    }
    if (since === undefined || r.last > since) return true;
    before.push(r);
    return false;
  });
  return { of: { ...a, lines, howTos, docs, made, repeats }, here, left, changedThere, old, still, before };
}
/** What is not offered again: everything shown and not chosen, and documents, which are under Sources once they came over. */
export function marksOfLeft(s: Sorted, chosen: ReadonlySet<string>, salt: string): string[] {
  return [
    ...s.of.lines.filter((l) => !chosen.has(l.id)).map((l) => lineMark(salt, l)),
    ...s.of.howTos.filter((h) => !chosen.has(h.id)).map((h) => howToMark(salt, h)),
    ...s.of.docs.map((d) => docMark(salt, d)),
    // one that is only linked to is offered until it is kept: it is lost with the account
    ...s.of.made.filter((d) => !chosen.has(d.id) && d.text !== '').map((d) => madeMark(salt, d)),
  ];
}
export const markOfKept = (salt: string, h: Pick<HowTo, 'title' | 'body'>): string => howToMark(salt, h);
