/** ADR 0137 — a page's text as lines to draw and to touch. The text itself stays plain; nothing here adds or guesses a word. */
import type { DraftWire, SpanWire } from '../../platform/wire-pages';

export type LineKind = 'title' | 'part' | 'item' | 'check' | 'row' | 'text' | 'gap';
export interface PageLine {
  readonly n: number;
  readonly kind: LineKind;
  /** What is shown, without its mark. */
  readonly text: string;
  /** Where that begins in the whole text. */
  readonly from: number;
  readonly raw: string;
}
export const cellsOf = (line: string): string[] | undefined =>
  /^\s*\|.*\|\s*$/.test(line)
    ? line
        .trim()
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim())
    : undefined;
const MARK: readonly (readonly [LineKind, RegExp])[] = [
  ['part', /^##\s+/],
  ['title', /^#\s+/],
  ['item', /^-\s+/],
  ['check', /^☐\s+/],
];
export function linesOf(text: string): PageLine[] {
  let at = 0;
  return text.split('\n').map((raw, n) => {
    const from = at;
    at += raw.length + 1;
    if (raw.trim() === '') return { n, kind: 'gap', text: '', from, raw };
    if (cellsOf(raw) !== undefined) return { n, kind: 'row', text: raw, from, raw };
    for (const [kind, re] of MARK) {
      const m = re.exec(raw);
      if (m !== null) return { n, kind, text: raw.slice(m[0].length), from: from + m[0].length, raw };
    }
    return { n, kind: 'text', text: raw, from, raw };
  });
}
export interface Part {
  readonly text: string;
  readonly span?: SpanWire;
}
/** A stretch of the text cut where something is known, open or in doubt. */
export function partsOf(d: Pick<DraftWire, 'text' | 'spans'>, from: number, to: number): Part[] {
  const out: Part[] = [];
  let at = from;
  for (const s of d.spans) {
    if (s.from < from || s.to > to || s.from < at) continue;
    if (s.from > at) out.push({ text: d.text.slice(at, s.from) });
    out.push({ text: d.text.slice(s.from, s.to), span: s });
    at = s.to;
  }
  if (at < to) out.push({ text: d.text.slice(at, to) });
  return out;
}
/** Where each cell of a row stands in the whole text. */
export function cellSpans(line: PageLine): { readonly from: number; readonly to: number }[] {
  const out: { from: number; to: number }[] = [];
  let at = line.raw.indexOf('|') + 1;
  for (const c of line.raw.trim().slice(1, -1).split('|')) {
    const lead = c.length - c.trimStart().length;
    const from = line.from + at + lead;
    out.push({ from, to: from + c.trim().length });
    at += c.length + 1;
  }
  return out;
}
export const openIn = (text: string): string[] => [...new Set([...text.matchAll(/\[([^[\]\n]{1,160})\]/g)].map((m) => m[1]!))];
/** The words alone, to paste somewhere else. */
export const plainOf = (text: string): string =>
  text
    .split('\n')
    .map((l) => {
      const c = cellsOf(l);
      return c !== undefined ? c.filter((x) => x !== '').join('\t') : l.replace(/^#{1,2}\s+/, '');
    })
    .join('\n');
/** A line put in before the words a message ends with, or at the end of the page. */
export function withLine(text: string, line: string, message: boolean): string {
  const lines = text.split('\n');
  const end = message
    ? lines.findIndex((l) =>
        /^(?:kind |best |warm |many )?(?:regards|wishes|thanks)\b.*,?$|^(?:yours\b.*|cheers|speak soon|sincerely|thank you),?$/i.test(
          l.trim(),
        ),
      )
    : -1;
  if (end > 0) return [...lines.slice(0, end), line, '', ...lines.slice(end)].join('\n');
  const last = lines.length > 2 && lines.at(-1)!.length < 60 && lines.at(-2)!.trim() === '' ? lines.length - 1 : lines.length;
  return [...lines.slice(0, last), line, ...(last < lines.length ? [''] : []), ...lines.slice(last)].join('\n');
}
/** A link that opens the person's own email program with the message in it, where it is short enough for one. */
export function mailLink(d: Pick<DraftWire, 'to' | 'subject' | 'title' | 'text'>): string | undefined {
  if (d.to?.email === undefined) return undefined;
  const l = `mailto:${encodeURIComponent(d.to.email).replace(/%40/g, '@')}?subject=${encodeURIComponent(d.subject ?? d.title)}&body=${encodeURIComponent(plainOf(d.text).replace(/\n/g, '\r\n'))}`;
  return l.length <= 7000 ? l : undefined;
}
