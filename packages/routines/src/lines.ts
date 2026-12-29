/** ADR 0168 — a list of steps as lines: what is a heading, a bullet, a box, a table or a label in front of a colon. */
export interface Line {
  readonly no: number;
  readonly raw: string;
  readonly text: string;
  readonly depth: number;
  readonly bullet: boolean;
  readonly head?: true;
  readonly level?: number;
  readonly cells?: readonly string[];
  /** The bold words it begins with: "**Lights:** run the full check". */
  readonly label?: string;
  readonly quote?: true;
}
export const bare = (s: string): string =>
  s
    .replace(/\*\*|__(?=\p{L})|(?<=\p{L})__|`|~~/gu, '')
    .replace(/(?<![\p{L}\d_])[*_](?=\p{L})|(?<=\p{L}|[.!?])[*_](?![\p{L}\d_])/gu, '')
    .replace(/\[([^\]]{2,})\]\((?:https?:|mailto:)[^)]+\)/g, '$1')
    .replace(/<[^>\n]{1,80}>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const MARK =
  /^(\s*)(?:(?:(?:[-*•]\s*)?(?:\[[ xX✓✔]?\]|[☐☑☒✅✔✓⬜⬛▢□◻]\uFE0F?)|\((?:\d{1,2}|[a-z])\)|(?:step|schritt|punkt)\s*\d{1,2}\s*[:.)–-]|\d{1,2}(?:\.\d{1,2})*[.):](?!\d)|\d{1,2}(?:\.\d{1,2})+(?=\s)|[a-z]\))\s*|(?:[-*●◦‣–—○·+]\s+|[•▪]\s*))(?=\S)/iu;
const ICON = /^(\s*)(?:[-*•]\s*)?(\p{Extended_Pictographic})\uFE0F?\s*(?=\S)/u;
const depthOf = (s: string): number => Math.min(3, Math.ceil(s.replace(/\t/g, '    ').length / 4));
export function linesOf(text: string): Line[] {
  const out: Line[] = [];
  // "1 open it", "2 look at it": numbers without a point, one after the other
  const nos = text.split('\n').flatMap((l) => (/^\s*(\d{1,2})\s+\p{L}/u.test(l) ? [Number(l.trim().split(/\s/)[0])] : []));
  const counted = nos.length >= 3 && nos.every((x, i) => x === i + 1);
  (counted ? text.replace(/^(\s*\d{1,2})(?=\s+\p{L})/gmu, '$1.') : text)
    .replace(/\r/g, '')
    .replace(/[​﻿]/g, '')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .forEach((l, i, all) => {
      if (/^\s*```/.test(l)) return;
      const quote = /^\s*>/.test(l) ? { quote: true as const } : {};
      const raw = l.replace(/^\s*>\s?/, '').replace(/\s+$/, '');
      if (raw.trim() === '' || /^\s*(?:[-*_=]\s*){3,}$/.test(raw)) return;
      const no = i + 1;
      const bars = (x: string | undefined): number => (x === undefined ? 0 : x.split(/\s\|\s/).length);
      const beside = bars(raw) >= 2 && (bars(all[i - 1]) === bars(raw) || bars(all[i + 1]) === bars(raw));
      if (/^\s*\|.*\|/.test(raw) || raw.split('\t').length > 2 || beside) {
        const cells = (
          raw.includes('|')
            ? raw
                .trim()
                .replace(/^\||\|$/g, '')
                .split('|')
            : raw.split('\t')
        ).map(bare);
        if (cells.every((c) => /^:?-{2,}:?$|^$/.test(c))) return;
        out.push({ no, raw, text: cells.join(' | '), depth: 0, bullet: false, cells });
        return;
      }
      const h = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/.exec(raw);
      if (h !== null) {
        const t = bare(h[2]!.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '')).replace(/\s*[:：]$/, '');
        out.push({ no, raw, text: t, depth: 0, bullet: false, head: true, level: h[1]!.length });
        return;
      }
      const b = MARK.exec(raw) ?? ICON.exec(raw);
      const body = b === null ? raw.trim() : raw.slice(b[0].length);
      const whole = /^(?:\*\*|__)([^*]{2,100}?)(?:\*\*|__)\s*(\([^)]{1,60}\))?\s*[:：]?$/.exec(body.trim());
      if (whole !== null && b === null) {
        const t = bare(`${whole[1]!.replace(/\s*[:：]$/, '')}${whole[2] !== undefined ? ` ${whole[2]}` : ''}`);
        out.push({ no, raw, text: t, depth: 0, bullet: false, head: true, level: 7, ...quote });
        return;
      }
      const lab = /^(?:\*\*|__)([^*]{2,60}?)\s*(?:[:：]\s*(?:\*\*|__)|(?:\*\*|__)\s*(?:[:：]|[-–—]\s))\s*(?=\S)/.exec(body);
      const t = bare(lab === null ? body : body.slice(lab[0].length));
      if (t === '') return;
      out.push({
        no,
        raw,
        text: t,
        depth: b === null ? depthOf(/^\s*/.exec(raw)![0]) : depthOf(b[1]!) + 1,
        bullet: b !== null,
        ...(lab !== null ? { label: bare(lab[1]!) } : {}),
        ...quote,
      });
    });
  // "Kitchen:" over lines, "BEFORE YOU LEAVE" over bullets
  return out.map((r, i): Line => {
    if (r.head === true || r.cells !== undefined || r.label !== undefined) return r;
    const next = out[i + 1];
    if (next === undefined || next.cells !== undefined)
      return next?.cells !== undefined && !r.bullet && /[:：]$/.test(r.text)
        ? { ...r, text: r.text.replace(/\s*[:：]$/, ''), head: true, level: 9 }
        : r;
    const colon = /[:：]$/.test(r.text) && r.text.length <= 90;
    const below = next.head !== true && (next.depth > r.depth || (next.bullet && !r.bullet));
    const few = r.text.split(/\s+/).length <= 9 && !/[.!?,;]$/.test(r.text);
    if ((colon && (!r.bullet || next.depth > r.depth)) || (below && few && !r.bullet))
      return { ...r, text: r.text.replace(/\s*[:：]$/, ''), head: true, level: 9 + r.depth };
    return r;
  });
}
/** Sentences, without breaking "approx. 5", "e.g. gloves" or "3.5 bar". */
export const sentences = (t: string): string[] =>
  // whoever writes everything small begins a sentence small as well
  (/^\p{Ll}/u.test(t.trim()) && !/[.!?]\s+\p{Lu}/u.test(t)
    ? t.replace(/(\p{L}{3}[.!?])\s+(\p{Ll})/gu, (_m, a: string, b: string) => `${a} ${b.toUpperCase()}`)
    : t
  )
    .split(/(?<=[.!?…])(?<!\b(?:e\.g|i\.e|approx|incl|max|min|no|nr|ca|etc|temp|tel|mr|mrs|dr|st)\.)\s+(?=[\p{Lu}\d"“(])/iu)
    .map((x) => x.trim())
    .filter((x) => x !== '');
