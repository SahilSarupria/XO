/**
 * The pre-start check's findings in a person's words. The platform states each finding for its own record
 * (`unparsed-sentences: 2 open item(s) — uncovered-sentence: "…"`); Studio shows the same fact without the codes. A finding this
 * does not recognise is shown as the platform wrote it, never dropped.
 */

const DIMENSION_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  'unparsed-sentences': ['sentence XO could not read as a rule', 'sentences XO could not read as rules'],
  'source-coverage': ['part of a document not read yet', 'parts of the documents not read yet'],
  'review-items': ['item waiting for review', 'items waiting for review'],
  conflicts: ['disagreement between documents', 'disagreements between documents'],
};

/** An open item's own code, before its detail (`uncovered-sentence: "…"`). */
const ITEM_CODE = /(^|;\s*)[a-z]+(?:-[a-z]+)+:\s*/g;

const PHRASES: readonly (readonly [RegExp, string])[] = [
  [/\bnot approved for its current contract\b/, 'not approved yet for what it does now'],
  [/\bassign the role that performs this human task\b/, 'say who does this step'],
  [/\bis not in the capability inventory\b/, 'is not something XO can do here'],
  [/^stale ruling \S+:\s*/, 'An earlier decision no longer fits: '],
  [/^unresolved knowledge conflict (\S+)$/, 'Two things XO knows disagree'],
];

export function itemWords(detail: string): string {
  return detail.replace(ITEM_CODE, '$1').trim();
}

export function findingWords(text: string): string {
  const open = /^([a-z]+(?:-[a-z]+)+): (\d+) open item\(s\)(?: — (.*))?$/.exec(text);
  if (open !== null) {
    const n = Number(open[2]);
    const words = DIMENSION_WORDS[open[1]!];
    const what = words !== undefined ? words[n === 1 ? 0 : 1] : open[1]!.replace(/-/g, ' ');
    const rest = open[3] !== undefined ? `: ${itemWords(open[3]).replace(/;\s*/g, '; ')}` : '';
    return `${n} ${what} still open${rest}`;
  }
  let t = text;
  for (const [from, to] of PHRASES) t = t.replace(from, to);
  return t.charAt(0).toUpperCase() + t.slice(1);
}
