/**
 * ADR 0128 — how much of a download is not here: counted in the browser, so XO can say what would go with the account. Only the counts are
 * sent, never what they count.
 */
import { sortOut, type Known } from './again';
import type { MadeDoc } from './made';
import type { Arrival, Doc } from './read';
import { sameWork } from './repeats';

export interface Leftover {
  readonly where: 'claude' | 'chatgpt';
  readonly newest: string;
  readonly links: number;
  readonly documents: number;
  readonly lines: number;
  readonly howTos: number;
  readonly asked: readonly { readonly pieceId: string; readonly last: string }[];
}
/** Under what name a project's document comes over. */
export function sourceNameOf(d: Pick<Doc, 'name' | 'project'>): string {
  const name = /\.(?:md|txt|csv|html?|json)$/i.test(d.name) ? d.name : `${d.name.replace(/\.[a-z0-9]{1,5}$/i, '')}.md`;
  return d.project !== undefined ? `${d.project} - ${name}` : name;
}
export function whatIsLeft(
  a: Arrival,
  known: Known,
  chosen: ReadonlySet<string>,
  here: { readonly sources: readonly string[]; readonly pieces: readonly { readonly pieceId: string; readonly words: string }[] },
): Leftover | undefined {
  if ((a.origin !== 'claude' && a.origin !== 'chatgpt') || a.stays.newest === undefined) return undefined;
  // what was passed over before is still over there: it counts as well
  const all = sortOut(a, { ...known, left: [], newest: undefined }).of;
  const names = new Set(here.sources.map((s) => s.toLowerCase()));
  const not = <T extends { readonly id: string }>(xs: readonly T[]) => xs.filter((x) => !chosen.has(x.id));
  const pieces = here.pieces.map((p) => ({ pieceId: p.pieceId, name: '', goal: p.words }));
  const asked = new Map<string, string>();
  for (const r of a.repeats) {
    const p = sameWork(r.text, pieces);
    if (p !== undefined && r.last > (asked.get(p.pieceId) ?? '')) asked.set(p.pieceId, r.last);
  }
  return {
    where: a.origin,
    newest: a.stays.newest.slice(0, 10),
    links: all.made.filter((d) => d.text === '').length,
    documents:
      not(all.made).filter((d) => d.text !== '').length + not(all.docs).filter((d) => !names.has(sourceNameOf(d).toLowerCase())).length,
    // what is about the person is theirs, and no loss to the business
    lines: not(all.lines).filter((l) => !l.personal).length,
    howTos: not(all.howTos).length,
    asked: [...asked].map(([pieceId, last]) => ({ pieceId, last })),
  };
}
const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/, '')
    .replace(/\s*\(\d+\)$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** The document a saved file is, by its name: the browser writes the title into it, with other marks and sometimes a number behind it. */
export const docOfFile = (file: string, docs: readonly MadeDoc[]): MadeDoc | undefined => {
  const n = plain(file);
  return docs.find((d) => plain(d.title) === n) ?? docs.find((d) => n.length >= 8 && plain(d.title).startsWith(n));
};
