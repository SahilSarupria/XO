/**
 * ADR 0157 — options brought from anywhere: a comparison an assistant wrote, a list with a line for each, blocks with bullets, a sentence that says what two
 * of them cost, or only their names. Which way round a table stands is told from what is in it.
 */
import { aligned, type Aligned, type OfferIn } from './align.js';
import { featureIn, knownAs, nameOf, numberIn, offerOf, plain, signed, type CellIn } from './facts.js';
import { GAIN, GAINED, PAPERWORK, PRICE, TAX } from './lexicon/names.js';
import { LIMITS } from './model.js';
import { measured, moneyIn, readValue, type ReadRules } from './values.js';

export interface Found {
  readonly offers: readonly OfferIn[];
  /** The text without the options: what it is about, what counts, for how many. */
  readonly rest: string;
  readonly how: 'table' | 'blocks' | 'lines' | 'said' | 'names';
  /** A table with an option in each column, as comparisons are written. */
  readonly columns?: true;
  /** Its first heading says that these are options: tool, supplier, venue. */
  readonly named?: true;
}
const bare = (s: string): string =>
  s
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const cellsOf = (line: string): string[] => {
  if (line.includes('|')) {
    const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return t.split(/(?<!\\)\|/).map(bare);
  }
  return line.includes('\t') ? line.split('\t').map(bare) : [];
};
/** Lines of values set apart by commas, all with as many: a table that was saved as text. */
function asGrid(lines: readonly string[]): readonly string[] {
  const semi = lines.filter((l) => l.split(';').length >= 3).length >= 3;
  const re = semi ? /("(?:[^"]|"")*"|[^;]*)(?:;|$)/g : /("(?:[^"]|"")*"|[^,]*)(?:,|$)/g;
  const split = (l: string) => [...l.matchAll(re)].map((m) => m[1]!.replace(/^"|"$/g, '').replace(/""/g, '"')).slice(0, -1);
  const out = [...lines];
  for (let i = 0; i < lines.length; i++) {
    const n = split(lines[i]!).length;
    if (n < 3 || lines[i]!.includes('|') || (!semi && /,\s\S/.test(lines[i]!))) continue;
    let j = i;
    while (j < lines.length && split(lines[j]!).length === n) j++;
    if (j - i >= 3) for (let k = i; k < j; k++) out[k] = split(lines[k]!).join(' | ');
    i = Math.max(i, j - 1);
  }
  return out;
}
const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const ASPECT_HEAD =
  /^(?:|feature|features|criteria|criterion|criterium|aspect|aspects|attribute|factor|factors|category|what|item|spec|specs|specification|detail|details|point|question|consideration|metric|term|terms|area|dimension|property|parameter)$/i;
const OPTION_HEAD =
  /^(?:option|options|name|names|vendor|supplier|provider|product|model|venue|place|company|tool|service|candidate|applicant|plan|package|offer|quote|choice|brand|site|property|location|contractor|bidder|agency|course|school|hotel|caterer|car|van|laptop|phone|machine|app|software|platform|bank)s?$/i;

interface Grid {
  readonly rows: readonly (readonly string[])[];
  readonly from: number;
  readonly to: number;
}
function grids(lines: readonly string[]): Grid[] {
  const out: Grid[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (cellsOf(lines[i]!).length < 2) continue;
    let j = i;
    const rows: string[][] = [];
    while (j < lines.length && cellsOf(lines[j]!).length >= 2) {
      if (!RULE.test(lines[j]!)) rows.push(cellsOf(lines[j]!));
      j++;
    }
    if (rows.length >= 2) out.push({ rows, from: i, to: j });
    i = j;
  }
  return out;
}
/** Whether the options stand in the rows of a table, or in its columns. */
export function inRows(rows: readonly (readonly string[])[], c: ReadRules): boolean {
  const [head = [], ...body] = rows;
  const corner = head[0] ?? '';
  if (OPTION_HEAD.test(corner)) return true;
  if (ASPECT_HEAD.test(corner) && corner !== '') return false;
  // the headings name respects ("price", "seats"), or the first cells of the rows do
  const named = (l: readonly string[]) =>
    l.filter((x) => knownAs(x.replace(/\([^)]*\)/g, '')) !== undefined || PRICE.test(x)).length / Math.max(1, l.length);
  const [across, down] = [named(head.slice(1)), named(body.map((r) => r[0] ?? ''))];
  if (Math.abs(across - down) >= 0.25) return across > down;
  // what stands in one line of a table is of one kind along the respect it speaks of
  const kindOf = (s: string) => {
    const v = readValue(s, c);
    return v === undefined ? undefined : `${v.kind}${v.of ?? ''}`;
  };
  const alike = (lists: readonly (readonly string[])[]) => {
    const all = lists.map((l) => l.flatMap((x) => kindOf(x) ?? [])).filter((l) => l.length > 1);
    return all.length === 0 ? 0 : all.filter((l) => new Set(l).size === 1).length / all.length;
  };
  const columns = head.slice(1).map((_h, i) => body.map((r) => r[i + 1] ?? ''));
  const [byColumn, byRow] = [alike(columns), alike(body.map((r) => r.slice(1)))];
  if (byColumn !== byRow) return byColumn > byRow;
  return corner !== '' && body.length >= head.length - 1;
}
/** A number under "Hire (£)" is pounds, and one under "Walk (min)" is minutes. */
function filled(head: string, cell: string): string {
  if (!/^[~≈<>]?\s*\d[\d.,]*\s*(?:-|–)?\s*[\d.,]*$/.test(cell)) return cell;
  const sign = /[£$€₹]/.exec(head)?.[0];
  if (sign !== undefined) return `${sign}${cell.replace(/^[~≈<>]\s*/, '')}`;
  const unit = /\(([^)]+)\)\s*$/.exec(head)?.[1] ?? /\bin (\p{L}+)$/iu.exec(head)?.[1];
  return unit !== undefined && measured(`${cell} ${unit.trim()}`) !== undefined ? `${cell} ${unit.trim()}` : cell;
}
const VERDICT =
  /^(?:best for|verdict|summary|overall|recommendation|winner|our pick|pick|rank(?:ing)?|score|total score|pros|cons|good for|ideal for|bottom line)$/i;
/** A table read as options with what each says. */
export function fromTable(rows: readonly (readonly string[])[], c: ReadRules): OfferIn[] {
  const across = inRows(rows, c);
  const t = across ? rows : (rows[0] ?? []).map((_x, i) => rows.map((r) => r[i] ?? ''));
  const [head = [], ...body] = t;
  // a count beside the name is no name: "1 | Harbour Hall"
  const at = body.every((r) => /^\d*$/.test(r[0] ?? '')) ? 1 : 0;
  return body
    .filter((r) => bare(r[at] ?? '') !== '' && !/^(?:total|average|sum|weight|importance)$/i.test(bare(r[at] ?? '')))
    .slice(0, LIMITS.options)
    .map((r) => {
      const own: CellIn[][] = [];
      head.forEach((h, i) => {
        if (i <= at || h === '' || VERDICT.test(h)) return;
        own.push([{ text: h }, { text: filled(h, r[i] ?? '') || '—' }]);
      });
      return { name: optionName(r[at]!), offer: offerOf(own, c) };
    });
}
const optionName = (s: string): string =>
  bare(s)
    // "Vendor A (Nimbus)" is Nimbus
    .replace(/^(?:option|quote|offer|choice|supplier|vendor|provider|bidder|company)\s+(?:[A-H]|\d{1,2})\s*\(([^()]{2,40})\)$/i, '$1')
    .replace(/^(?:option|quote|offer|choice|supplier|vendor)\s+(?:[A-H]|\d{1,2})\s*[:.–—-]\s+(?=\S)/i, '')
    .replace(/^(?:[A-H]|\d{1,2})[.):]\s+(?=\p{Lu})/u, '')
    .replace(/[\s:–—-]+$/, '')
    .replace(/^[Tt]he\s+(?=[\p{Ll}\d])/u, '')
    .slice(0, LIMITS.name);
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const BULLET = /^\s*(?:[-*•·▪◦]|\d{1,2}[.)])\s+/;
/** "Harbour Hall: £1,200, 120 seats, parking" is an option; "Price: £1,200" is something said of one. */
function headed(line: string, c: ReadRules): { readonly name: string; readonly says: string } | undefined {
  const t = bare(line.replace(BULLET, '').replace(/^#{1,6}\s*/, ''));
  const m =
    // "Swift Moves want £780", "Van & Co said £650"
    /^(\p{Lu}[^,:;(£$€₹]{1,40}?)\s+(?:wants?|said|says?|asks?(?: for)?|quoted|quotes?|charges?|offers?|costs?|would (?:do it|charge|cost)(?: for)?|came (?:back|in) (?:with|at)|is|are|at)\s+(?:about\s+)?(?=[£$€₹]\s?\d)(\S.*)$/u.exec(
      t,
    ) ??
    /^(.{1,60}?)\s*(?::|–|—|\s-|\s=)\s+(\S.*)$/.exec(t) ??
    // "Sit4 Basic, £119, no armrests"
    /^(\p{Lu}[^,:;(£$€₹]{1,40}?),\s+(?=[£$€₹]\s?\d)(\S.*)$/u.exec(t) ??
    /^(\p{Lu}[^,(£$€₹\d]{1,40}?)\s*(?:,|\()\s*(\S.*?)\)?$/u.exec(t);
  if (m === null) return undefined;
  const name = m[1]!.trim();
  if (
    knownAs(name) !== undefined ||
    PAPERWORK.test(plain(name)) ||
    (PRICE.test(name) && name.split(' ').length <= 3 && !/^\p{Lu}\S*(?:\s+(?:&\s+)?\p{Lu}\S*){2}$/u.test(name)) ||
    /[.!?]/.test(name)
  )
    return undefined;
  // a sentence about what matters names no option
  if (/\b(?:matters?|counts?|important|must|should|needs?|we|i|is|are|budget|prefer|want|please|help|which|what|thanks?)\b/i.test(name))
    return undefined;
  const says = m[2]!;
  const pieces =
    moneyIn(says).length +
    (says.split(/[,;]/).some((x) => numberIn(x, c) !== undefined) ? 1 : 0) +
    (says.split(/[,;]/).filter((x) => featureIn(x) !== undefined).length > 1 ? 1 : 0);
  return pieces === 0 ? undefined : { name: optionName(name), says };
}
const says = (s: string, c: ReadRules) => offerOf([[{ text: s }]], c);

function fromLines(lines: readonly string[], c: ReadRules): { readonly offers: OfferIn[]; readonly used: Set<number> } | undefined {
  const all = lines.map((l, i) => ({ i, h: headed(l, c) })).filter((x) => x.h !== undefined);
  // "Summer camp flyers, 5,000 copies" over a list of offers says what they are for
  const priced = all.filter((x) => moneyIn(x.h!.says).length > 0);
  const hits = priced.length >= 2 && priced[0] !== all[0] ? all.filter((x) => x.i >= priced[0]!.i) : all;
  if (hits.length < 2 || new Set(hits.map((x) => x.h!.name.toLowerCase())).size < hits.length) return undefined;
  return { offers: hits.map((x) => ({ name: x.h!.name, offer: says(x.h!.says, c) })), used: new Set(hits.map((x) => x.i)) };
}
/** A heading and what stands under it, again and again. */
function fromBlocks(lines: readonly string[], c: ReadRules): { readonly offers: OfferIn[]; readonly used: Set<number> } | undefined {
  const isHead = (i: number): string | undefined => {
    const l = lines[i]!;
    if (l.trim() === '') return undefined;
    const t = l.trim();
    // "Model: Inkra 300", and under it a line for each thing it says
    const called = /^([^:]{2,24}):\s+(\S.*)$/.exec(bare(t));
    if (called !== null && OPTION_HEAD.test(called[1]!) && moneyIn(called[2]!).length === 0) return optionName(called[2]!);
    const next = lines.slice(i + 1).find((x) => x.trim() !== '');
    if (next === undefined) return undefined;
    const below = BULLET.test(next) || /^\s{2,}\S/.test(next) || /^[^:]{2,40}:\s+\S/.test(bare(next));
    const strong = /^#{1,6}\s+\S/.test(t) || /^(?:\d{1,2}[.)]\s*)?(?:\*\*|__)[^*]+(?:\*\*|__):?(?:\s*[(–—-].*)?$/.test(t);
    const plainHead =
      !BULLET.test(l) && bare(t).length <= 60 && !/[.!?]$/.test(t) && !/:\s+\S/.test(bare(t)) && lines[i - 1]?.trim() !== undefined
        ? lines[i - 1]!.trim() === ''
        : i === 0;
    const numbered = /^\d{1,2}[.)]\s+\S/.test(t) && !/:\s+\S/.test(bare(t));
    if (!below || !(strong || ((plainHead || numbered || /:$/.test(t)) && bare(t).split(' ').length <= 8))) return undefined;
    return optionName(t.replace(/^#{1,6}\s*/, '').replace(BULLET, ''));
  };
  const heads = lines.flatMap((_l, i) => {
    const h = isHead(i);
    return h === undefined || h === '' || VERDICT.test(h) || ASPECT_HEAD.test(h) ? [] : [{ i, name: h }];
  });
  // what follows the last block after an empty line is about all of them again
  const tail = (from: number): number => {
    const i = lines.findIndex(
      (l, k) => k > from + 1 && l.trim() === '' && lines[k + 1] !== undefined && !BULLET.test(lines[k + 1]!) && lines[k + 1]!.trim() !== '',
    );
    return i < 0 ? lines.length : i;
  };
  const offers: { name: string; offer: OfferIn['offer']; from: number; to: number }[] = [];
  heads.forEach((h, k) => {
    const to = heads[k + 1]?.i ?? tail(h.i);
    const under = lines.slice(h.i + 1, to);
    const rows = under.flatMap((l) => {
      const t = bare(l.replace(BULLET, '• '));
      return t === '' ? [] : [[{ text: BULLET.test(l) ? `• ${bare(l.replace(BULLET, ''))}` : t }]];
    });
    // the name may carry the price: "Harbour Hall (£1,200)"
    const m = /^(.*?)\s*(?:\(|–|—|\s-)\s*([^()]*[£$€₹][^()]*)\)?$/.exec(h.name);
    const offer = offerOf(m === null ? rows : [[{ text: m[2]! }], ...rows], c);
    if (offer.facts.length + offer.parts.length === 0) return;
    offers.push({ name: m === null ? h.name : m[1]!.trim(), offer, from: h.i, to });
  });
  if (offers.length < 2) return undefined;
  const used = new Set(offers.flatMap((o) => Array.from({ length: o.to - o.from }, (_x, i) => o.from + i)));
  return { offers: offers.map(({ name, offer }) => ({ name, offer })), used };
}

/** A name on a line of its own, and under it short lines about it; an empty line between one and the next. */
function fromParagraphs(lines: readonly string[], c: ReadRules): { readonly offers: OfferIn[]; readonly used: Set<number> } | undefined {
  const paras: number[][] = [[]];
  lines.forEach((l, i) => (l.trim() === '' ? paras.push([]) : paras.at(-1)!.push(i)));
  const offers: OfferIn[] = [];
  const used = new Set<number>();
  for (const p of paras) {
    const [head, ...under] = p;
    if (head === undefined || under.length === 0) continue;
    const name = bare(lines[head]!);
    if (name.split(' ').length > 6 || /\d{3}|[£$€₹:?!]|\.$/.test(name) || !/^[\p{Lu}\d]/u.test(name)) continue;
    const body = under.map((i) => bare(lines[i]!));
    if (body.some((b) => b.length > 90) || !body.some((b) => /\d/.test(b))) continue;
    const offer = offerOf(
      body.map((text) => [{ text }]),
      c,
    );
    if (offer.facts.length + offer.parts.length < 2) continue;
    offers.push({ name: optionName(name), offer });
    p.forEach((i) => used.add(i));
  }
  return offers.length < 2 ? undefined : { offers, used };
}

const NAME =
  "(?:the\\s+|a\\s+|an\\s+|our\\s+)?[\\p{L}\\d][\\p{L}\\d'’&.+-]*(?:\\s+(?!(?:or|and|vs|versus|for|with|because|but|which|that|is|are|costs?|at|in|on|to|by|when|if)\\b)[\\p{L}\\d][\\p{L}\\d'’&.+-]*){0,5}";
const list = (s: string): string[] =>
  s
    .split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:or|and|vs\.?|versus|against)\s+/i)
    .map((x) => optionName(x.trim()))
    .filter((x) => x !== '');
/** "between the Old Mill, the gym and Harbour Hall", "lease the van or buy it", "X vs Y". */
export function namesSaid(text: string): { readonly names: readonly string[]; readonly at: number; readonly to: number } | undefined {
  const t = text.replace(/\s+/g, ' ');
  const put = (m: RegExpExecArray | null, raw: string | undefined) => {
    if (m === null || raw === undefined) return undefined;
    const names = list(raw).map(upper);
    if (
      names.length < 2 ||
      names.length > 12 ||
      names.some((n) => n.length > 48 || /^(?:it|them|this|that|one|two|three|both|not|yes|no)$/i.test(n))
    )
      return undefined;
    return { names, at: m.index + m[0].indexOf(raw), to: m.index + m[0].indexOf(raw) + raw.length };
  };
  let m = new RegExp(
    `\\b(?:between|among|from|compare|(?:choose|pick|decide)\\s+between|decide(?:\\s+(?:on|between))?|options\\s+are|either)\\s*:?\\s+((?:${NAME})(?:\\s*,\\s*(?:${NAME}))*\\s*,?\\s+(?:and|or|vs\\.?|versus|with|against)\\s+(?:${NAME}))`,
    'iu',
  ).exec(t);
  let got = put(m, m?.[1]?.replace(/\s+(?:with|against)\s+/i, ' or '));
  if (got !== undefined) return got;
  m = new RegExp(`((?:${NAME})(?:\\s*,\\s*(?:${NAME}))*\\s*,?\\s+(?:vs\\.?|versus)\\s+(?:${NAME}))`, 'iu').exec(t);
  got = put(m, m?.[1]);
  if (got !== undefined) return got;
  m = new RegExp(
    `^(?:should\\s+(?:we|i)|shall\\s+(?:we|i)|do\\s+(?:we|i)|is\\s+it\\s+better\\s+to|better\\s+to|would\\s+you)\\s+(?:take|get|go\\s+(?:with|for)|use|choose|pick|hire|book|have)\\s+((?:${NAME})(?:\\s*,\\s*(?:${NAME}))*\\s*,?\\s+or\\s+(?:${NAME}))`,
    'iu',
  ).exec(t);
  got = put(m, m?.[1]);
  if (got !== undefined) return got;
  // "Coach or train for the club trip?"
  m = new RegExp(
    `^((?:${NAME})(?:\\s*,\\s*(?:${NAME}))*\\s*,?\\s+or\\s+(?:${NAME}))(?:\\s+(?:for|to|at|in|on)\\b[^.?!]{0,60})?\\s*\\?`,
    'iu',
  ).exec(t);
  return put(m, m?.[1]);
}
/** "Lease the van for £320 a month or buy it for £14,500": two things one could do, each with its price. */
function doings(text: string, c: ReadRules): OfferIn[] | undefined {
  // the question behind it names nothing
  const t = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?<=[.!?])\s+[^.!?\d£$€₹]*[.!?]+$/u, '');
  const m =
    /^(?:.*?\b(?:should|shall|do|can|could|would)\s+(?:we|i)\s+(?:rather\s+)?|.*?\b(?:we|i|they|(?:my|our)\s+\p{L}+)\s+(?:could|can|might|may)\s+(?:either\s+)?(?:do\s+)?|.*?\b(?:is it )?(?:better|cheaper|wiser|smarter) to\s+|(?:either\s+)?)(\p{L}+\b.*?)\s*,?\s+or\s+(?:to\s+|rather\s+|just\s+|should\s+(?:we|i)\s+)?(\p{L}+\b.*?)[?.!]*$/isu.exec(
      t,
    );
  if (m === null) return undefined;
  const two = [m[1]!, m[2]!].map((s) => {
    const money = moneyIn(signed(s, c.currency));
    if (money.length === 0) return undefined;
    const name = s
      .slice(0, money[0]!.from)
      .replace(/[\s,(]*(?:\b(?:for|at|costs?|costing|which|that|is|would be|around|about|it's|with)\b[\s,]*)*$/i, '')
      .trim();
    return name === ''
      ? undefined
      : {
          name: upper(name),
          offer: offerOf(
            [
              [
                {
                  text: s
                    .slice(name.length)
                    .replace(/^[\s,(]*(?:for|at|costs?|costing)\s+/i, '')
                    .replace(/[)]$/, ''),
                },
              ],
            ],
            c,
          ),
        };
  });
  return two.every((x) => x !== undefined) ? (two as OfferIn[]) : undefined;
}
/** "A is £24 a head and B is £19 a head but brings no plates": what stands behind each name is said of it. */
function told(text: string, names: readonly string[], c: ReadRules): { readonly offers: OfferIn[]; readonly rest: string } | undefined {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const spots: { name: string; at: number; to: number }[] = [];
  for (const n of names) {
    const all = [...text.matchAll(new RegExp(`(?<![\\p{L}\\d])(?:the\\s+)?${esc(n.replace(/^the\s+/i, ''))}(?![\\p{L}\\d])`, 'giu'))];
    // where something with a number is said of it
    const verb =
      /^(?:['’]s\b)?\s*(?:,|:|\(|is\b|are\b|costs?\b|has\b|would\b|charges?\b|comes\b|wants?\b|asks?\b|quotes?\b|quoted\b|at\b|for\b|with\b|holds?\b|seats?\b|offers?\b|takes?\b|pays?\b|gives?\b|fixed\b|–|—|-|[£$€₹]\s?\d|\d)/i;
    const near = all.filter((m) => verb.test(text.slice(m.index + m[0].length)));
    const hit = near.find((m) => /^[^.?!]{0,60}\d/.test(text.slice(m.index + m[0].length))) ?? near[0];
    if (hit !== undefined) spots.push({ name: n, at: hit.index, to: hit.index + hit[0].length });
  }
  // the same words found twice are one
  spots.sort((a, b) => b.to - b.at - (a.to - a.at));
  for (let i = spots.length - 1; i > 0; i--)
    if (spots.slice(0, i).some((s) => s.at < spots[i]!.to && spots[i]!.at < s.to)) spots.splice(i, 1);
  if (spots.length < 2) return undefined;
  spots.sort((a, b) => a.at - b.at);
  let last = text.length;
  const offers = spots.map((s, i) => {
    let end = spots[i + 1]?.at ?? text.length;
    // what comes after the last full stop behind the last one is about all of them
    if (i === spots.length - 1) {
      const stop = /[.!?]\s+(?=\p{Lu})/u.exec(text.slice(s.to));
      if (stop !== null) end = s.to + stop.index;
      last = end;
    }
    const body = text
      .slice(s.to, end)
      .replace(
        /^(?:['’]s\b)?\s*(?:,|:|\(|–|—|-)?\s*(?:is|are|costs?|has|would be|charges?|comes (?:to|at|with)|wants?|asks?(?: for)?|quotes?|quoted|at|for|offers?|takes?)?\s+/i,
        ' ',
      )
      .replace(/[\s,;)]*(?:\b(?:and|but|while|whereas|then|or)\b)?[\s,;.]*$/i, '');
    // "Mira wants 1,400 for the logo": what is asked for is money
    const asks = /^\s*(?:wants?|asks?(?: for)?|charges?|costs?|quotes?|quoted|is|:)\s+(?=\d)/i.test(text.slice(s.to));
    const paid =
      asks && moneyIn(body).length === 0 && measured(/^\s*[\d.,]+k?\s*\S*/.exec(body)?.[0] ?? '') === undefined
        ? body.replace(/^\s*([\d][\d.,]*k?)(?=[\s,]|$)/, `${c.currency ?? '£'}$1`)
        : body;
    const offer = says(paid, c);
    return { name: upper(s.name.replace(/^the\s+/i, '')), offer: paid === body || c.currency !== undefined ? offer : without(offer) };
  });
  // a number has to be said of one of them: "for the summer party" says nothing of the last one named
  const numbers = spots.some((x, i) => /\d/.test(text.slice(x.to, spots[i + 1]?.at ?? text.length)));
  return numbers && offers.filter((o) => o.offer.facts.length + o.offer.parts.length > 0).length >= 2
    ? { offers, rest: `${text.slice(0, spots[0]!.at)} ${text.slice(last)}`.replace(/\s+/g, ' ').trim() }
    : undefined;
}
/** What a text says of options whose names are known. */
export const saidOf = (text: string, names: readonly string[], c: ReadRules): readonly OfferIn[] => {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return (
    told((lines.length > 1 ? lines.map((l) => l.replace(BULLET, '').replace(/([^.;!?])$/, '$1.')) : lines).join(' '), names, c)?.offers ??
    []
  );
};
/** A sign that was put there says nothing about the currency. */
const without = ({ currency: _c, ...o }: OfferIn['offer']): OfferIn['offer'] => ({
  ...o,
  parts: o.parts.map(({ currency: _d, ...p }) => p),
});
const CAPS =
  /(?<![\p{L}\d.])(?:\p{Lu}[\p{L}\d'’&-]*(?:\s+(?:(?:of|the|and|&)\s+)?\p{Lu}[\p{L}\d'’&-]*){0,3}(?:\s+\d{1,4}\b)?|[A-H])(?=\s*:|\s+(?:is|costs?|charges?|has|wants|quoted|asks|comes|would|pays|gives|offers|at)\b|\s+\d+(?:\.\d+)?%|\s+(?:for\s+|(?:a\s+)?fixed\s+(?:price\s+)?(?:of\s+)?)?[£$€₹]\s?\d)/gu;
/** "The gym near the office is 39 euros a month": what something is called that has no name of its own. */
const SAID =
  /(?:^|[.,;!?]\s+|\b(?:and|but|while|whereas|or)\s+)((?:the|an?|my|our)\s+[^.,;:!?£$€₹\d]{2,45}?)\s+(?:is|are|costs?|would be|comes to|charges?|asks?(?: for)?|wants?|pays?|gives?|offers?|would (?:take|do|give|buy) (?:it|this|that|us)(?: for)?|at|for)\s+(?=(?:about |around |only |just )?(?:[£$€₹]\s?\d|\d[\d.,]*\s?(?:euros?|pounds?|dollars?|rupees?|quid|eur|gbp|usd|inr)\b))/giu;
/** "the wooden benches (£180 each, last 8 years) or the steel ones (£260 each)". */
function bracketed(text: string, c: ReadRules): OfferIn[] | undefined {
  const all = [...text.matchAll(/((?:[\p{L}\d'’&.-]+\s+){1,6})\(([^()]*\d[^()]*)\)/gu)].map((m) => ({
    name: upper(
      optionName(
        m[1]!
          .trim()
          .replace(/^.*\b(?:with|for|between|or|and|vs|versus|on|either|take|get|buy|choose|pick|book|hire|than|are|is)\s+(?=\S)/iu, '')
          .replace(/^(?:the|a|an|our)\s+/i, ''),
      ),
    ),
    offer: says(m[2]!, c),
  }));
  return all.length >= 2 &&
    all.every((o) => o.name !== '' && o.offer.facts.length + o.offer.parts.length > 0) &&
    all.some((o) => o.offer.parts.length > 0)
    ? all
    : undefined;
}

/** The options in a text, if there are two or more. */
export function optionsIn(text: string, c: ReadRules): Found | undefined {
  const f = found(text, c);
  if (f === undefined || !GAINED.test(f.rest)) return f;
  // grants and prizes: the money comes in
  return {
    ...f,
    offers: f.offers.map((o) => ({
      ...o,
      offer: {
        ...o.offer,
        parts: [],
        facts: [
          ...o.offer.parts
            .slice(0, 1)
            .map((p) => ({ label: GAIN, said: p.said ?? '', value: { kind: 'money' as const, v: p.amount, rest: '' } })),
          ...o.offer.facts,
        ],
      },
    })),
  };
}
function found(text: string, c: ReadRules): Found | undefined {
  const lines = asGrid(text.replace(/\r/g, '').split('\n'));
  const without = (used: ReadonlySet<number>) =>
    lines
      .filter((_l, i) => !used.has(i))
      .join('\n')
      .trim();
  const all = grids(lines)
    .map((g) => ({ g, offers: fromTable(g.rows, c) }))
    .filter((x) => x.offers.filter((o) => o.offer.facts.length + o.offer.parts.length > 0).length >= 2)
    .sort((a, b) => b.g.rows.length - a.g.rows.length);
  if (all.length > 0) {
    const { g, offers } = all[0]!;
    return {
      offers,
      how: 'table',
      ...(inRows(g.rows, c) ? {} : { columns: true as const }),
      ...(OPTION_HEAD.test(g.rows[0]?.[0] ?? '') ? { named: true as const } : {}),
      rest: without(new Set(Array.from({ length: g.to - g.from }, (_x, i) => g.from + i))),
    };
  }
  if (lines.length > 1) {
    const blocks = fromBlocks(lines, c);
    const each = fromLines(lines, c);
    const size = (x: { offers: OfferIn[] } | undefined) =>
      x === undefined ? 0 : x.offers.reduce((n, o) => n + o.offer.facts.length + o.offer.parts.length, 0);
    const paras = fromParagraphs(lines, c);
    const stood = size(paras) > size(blocks) ? paras : blocks;
    const best =
      stood !== undefined && size(stood) >= size(each)
        ? { ...stood, how: 'blocks' as const }
        : each !== undefined
          ? { ...each, how: 'lines' as const }
          : undefined;
    if (best !== undefined) return { offers: best.offers, how: best.how, rest: without(best.used) };
  }
  const flat = text.replace(/\s+/g, ' ').trim();
  const inside = bracketed(flat, c);
  if (inside !== undefined) return { offers: inside, how: 'said', rest: flat.replace(/\([^()]*\)/g, ' ') };
  const doing = doings(flat, c);
  if (doing !== undefined) return { offers: doing, how: 'said', rest: '' };
  const named = namesSaid(flat);
  const caps = [...new Set([...flat.matchAll(CAPS)].map((m) => m[0].replace(/^The\s+/, '')))].filter(
    (n) =>
      !TAX.test(n) &&
      !/^(?:I|We|It|They|This|That|The|He|She|One|There|What|Which|Price|Cost|Total|Note|Quotes?|Options?|Compare|Compared|Offers?|Prices?|Hello|Hi|Dear)$/.test(
        n,
      ),
  );
  const said = [...flat.matchAll(SAID)].map((m) => m[1]!.trim());
  const tried = [named?.names, caps, [...new Set([...caps, ...said])], [...new Set(said)]].flatMap((names) => {
    const t = names === undefined || names.length < 2 ? undefined : told(flat, names, c);
    return t === undefined ? [] : [t];
  });
  // the way of telling them apart that finds the most of them; the plainest where two find as many
  const most = tried.reduce<(typeof tried)[number] | undefined>(
    (a, b) => (a === undefined || b.offers.length > a.offers.length ? b : a),
    undefined,
  );
  if (most !== undefined) return { offers: most.offers, how: 'said', rest: most.rest };
  // several in one line, each with its name: "Oak: £300, 5 days; Elm: £280, 9 days"
  const inline = flat.replace(/^[^:]{0,60}:\s+(?=[^,;:]{1,40}:\s)/, '').split(/\s*;\s*|(?<=[\d\p{L})])\.\s+(?=\p{Lu}[^.:]{1,40}:\s)/u);
  // "telco one: 38 euro a month, 24 months. cityfiber: 45 euro a month"
  const low = flat.split(/(?<=[\p{L}\d)])\.\s+(?=[\p{L}\d][^.:]{1,30}:\s)/u);
  if (inline.length < 2 && low.length >= 2 && low.filter((x) => headed(x, c) !== undefined && moneyIn(x).length > 0).length >= 2)
    inline.splice(0, inline.length, ...low);
  if (inline.length >= 2) {
    const each = inline.map((x) => headed(x, c));
    if (each.filter((x) => x !== undefined).length >= 2)
      return {
        offers: each.flatMap((x) => (x === undefined ? [] : [{ name: x.name, offer: says(x.says, c) }])),
        how: 'lines',
        rest: inline
          .slice(
            0,
            each.findIndex((x) => x !== undefined),
          )
          .join('. '),
      };
  }
  if (named !== undefined)
    return {
      offers: named.names.map((name) => ({ name, offer: { facts: [], parts: [], unread: [] } })),
      how: 'names',
      rest: `${flat.slice(0, named.at)} … ${flat.slice(named.to)}`,
    };
  return undefined;
}
export const readOptions = (text: string, c: ReadRules): (Aligned & Pick<Found, 'rest' | 'how'>) | undefined => {
  const f = optionsIn(text, c);
  return f === undefined ? undefined : { ...aligned(f.offers), rest: f.rest, how: f.how };
};
export { nameOf };
