/** ADR 0180 — a pile as it comes: lines, paragraphs, copied reviews with their stars, or the rows of a table. The words of each stay as they were written. */
import { readDay } from '@xo/list-work';
import type { Voice } from './model.js';
import { LIMITS } from './model.js';
import { squash, wordsOf } from './text.js';
import { surelyPile, wantsVoices } from './wanted.js';

const iso = (n: number): string => new Date(n * 86_400_000).toISOString().slice(0, 10);
const NOW = (today: string): number => Math.round(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
const UNIT: Readonly<Record<string, number>> = { day: 1, week: 7, month: 30, year: 365 };
/** "12 Oct 2026", "2 weeks ago", "yesterday". */
export function dayFrom(s: string, today: string): string | undefined {
  const t = squash(s).replace(/^(?:on|date|posted|reviewed|submitted)[: ]+/i, '');
  if (/^today$/i.test(t)) return today;
  if (/^yesterday$/i.test(t)) return iso(NOW(today) - 1);
  const m = /^(?:edited )?(an?|\d+) (day|week|month|year)s? ago$/i.exec(t);
  if (m !== null) return iso(NOW(today) - (/^an?$/i.test(m[1]!) ? 1 : Number(m[1])) * UNIT[m[2]!.toLowerCase()]!);
  if (!/\d/.test(t) || /^\d{1,4}$/.test(t)) return undefined;
  // "3 Nov", "Oct 12"
  const full = /^(?:\d{1,2}(?:st|nd|rd|th|\.)? \p{L}{3,9}\.?|\p{L}{3,9}\.? \d{1,2}(?:st|nd|rd|th)?)$/u.test(t) ? `${t.replace(/(?<=\d)(?:st|nd|rd|th)\b/, '')} ${today.slice(0, 4)}` : t; // prettier-ignore
  const d = readDay(full, 'dmy') ?? readDay(full, 'mdy');
  if (d === undefined) return undefined;
  const day = iso(d.n);
  // no year was said, and the next one of that name is still to come: the last one is meant
  if (!/\b(?:19|20)\d\d\b|\d[/.]\d+[/.]\d/.test(t) && day > today) return `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
  return /^(?:19|20)\d\d/.test(day) && day <= iso(NOW(today) + 1) ? day : undefined;
}
/** "★★★★☆", "4/5", "4 stars", "Rating: 4.5". */
export function markFrom(s: string): Voice['mark'] | undefined {
  const t = squash(s);
  const stars = /^([★⭐✭✮]+)([☆✩]*)\s*$/u.exec(t.replace(/\uFE0F/g, ''));
  if (stars !== null) return { value: [...stars[1]!].length, of: Math.max(5, [...stars[1]!].length + [...stars[2]!].length) };
  let m = /^(?:rat(?:ed|ing)|score|stars?|mark)?\s*:?\s*(\d{1,2}(?:[.,]\d)?)\s*(?:\/|out of|of|von)\s*(5|10|100)(?:\s*stars?)?$/i.exec(t);
  if (m !== null && Number(m[1]!.replace(',', '.')) <= Number(m[2])) return { value: Number(m[1]!.replace(',', '.')), of: Number(m[2]) };
  m = /^(?:rat(?:ed|ing)|score|stars?|mark)?\s*:?\s*([0-5](?:[.,]\d)?)\s*(?:-?\s*stars?|★|⭐)$/iu.exec(t);
  return m === null ? undefined : { value: Number(m[1]!.replace(',', '.')), of: 5 };
}
const BULLET = /^\s*(?:[-*•‣◦–—]|\(?\d{1,3}[.)]|["“])\s+(?=\S)|^\s*[•‣◦]\s*/;
const QUOTED = /^["“”'‘]+|["“”'’]+$/g;
/** A day behind the words, where they have come to an end before it: "we came on 3/5/2026" keeps its day. */
const LAST_DAY =
  /(?<=[★⭐☆✩\uFE0F.!?"”)]|\d\/(?:5|10))\s+(\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\.? \p{L}{3,9}\.? \d{4}|\p{L}{3,9}\.? \d{1,2},? \d{4})$/u;
interface Raw {
  text: string;
  day?: string;
  mark?: NonNullable<Voice['mark']>;
  who?: string;
}
/** Stars, a day and a name that stand before or behind the words of one line. */
function oneOf(line: string, today: string): Raw {
  let t = line.replace(BULLET, '').trim();
  const out: Raw = { text: '' };
  const take = (s: string): boolean => {
    const x = s.trim().replace(/^[([]|[)\]]$/g, '');
    const m = markFrom(x);
    if (m !== undefined && out.mark === undefined) return ((out.mark = m), true);
    const d = x.length <= 24 ? dayFrom(x, today) : undefined;
    if (d !== undefined && out.day === undefined) return ((out.day = d), true);
    return false;
  };
  for (let k = 0; k < 4; k++) {
    const m =
      /^([★⭐☆✩\uFE0F]+)\s*/u.exec(t) ??
      /^(.{1,24}?)\s*(?:[|\t]|[:,;–—]\s|\s-\s)\s*(?=\S)/.exec(t) ??
      /^([([][^)\]]{1,24}[)\]])\s*/.exec(t);
    if (m === null || !take(m[1]!)) break;
    t = t.slice(m[0].length).trim();
  }
  for (let k = 0; k < 4; k++) {
    const m =
      /\s*([★⭐☆✩\uFE0F]+)$/u.exec(t) ??
      LAST_DAY.exec(t) ??
      /\s+(\d(?:[.,]\d)?\s?\/\s?(?:5|10))$/.exec(t) ??
      /\s+(?:[|\t]|[–—-])\s*([^|\t–—]{1,30})$/.exec(t) ??
      /\s*([([][^)\]]{1,24}[)\]])$/.exec(t);
    if (m === null) break;
    const x = m[1]!.trim();
    if (!take(x)) {
      const name = /^\s*[–—-]\s*/.test(m[0]) || /\s[–—-]\s*/.test(m[0].slice(0, 3));
      if (!name || out.who !== undefined || !/^\p{Lu}[\p{L}.'’-]*(?:\s+\p{Lu}[\p{L}.'’-]*){0,3}(?:,\s*[\p{L} ]+)?$/u.test(x)) break;
      out.who = x;
    }
    t = t.slice(0, m.index).trim();
  }
  // "Anna: the soup was cold"
  const n = /^(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’.-]*){0,2})\s*:\s+(?=\S)/u.exec(t);
  if (n !== null && out.who === undefined && wordsOf(t.slice(n[0].length)).length >= 3) {
    out.who = n[1]!;
    t = t.slice(n[0].length);
  }
  return { ...out, text: t.replace(QUOTED, '').trim() };
}
const NOISE =
  /^(?:read more|see more|show more|helpful|like|reply|share|report|translated by google|\(translated.*\)|local guide.*|\d+ (?:reviews?|photos?|comments?|likes?)(?: ?· ?\d+ (?:reviews?|photos?))*|verified (?:purchase|buyer|review)|response from the owner.*|new|edited)$/i;
/** The lines of a pasted text as what each of them said. Blocks with a blank line between them are one voice each, if they hold more than a line. */
export function voicesOf(text: string, today: string): Raw[] {
  const t = text.replace(/\r/g, '').trim();
  const blocks = t.split(/\n\s*\n+/).map((b) => b.split('\n').map((l) => l.trim()).filter((l) => l !== '')); // prettier-ignore
  const inBlocks = blocks.length >= 4 && blocks.filter((b) => b.length > 1).length >= blocks.length * 0.4 && !blocks.some((b) => b.length > 12);
  if (!inBlocks) return t.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !NOISE.test(l) && !/^[-=_*]{3,}$/.test(l)).map((l) => oneOf(l, today)); // prettier-ignore
  return blocks.map((b) => {
    const out: Raw = { text: '' };
    const lines: string[] = [];
    b.forEach((l, i) => {
      if (NOISE.test(l)) return;
      const [m, d] = [markFrom(l), l.length <= 30 ? dayFrom(l, today) : undefined];
      if (m !== undefined && out.mark === undefined) out.mark = m;
      else if (d !== undefined && out.day === undefined) out.day = d;
      else if (i === 0 && b.length > 1 && l.length <= 40 && /^\p{Lu}[\p{L}.'’-]*(?:\s+\p{Lu}[\p{L}.'’-]*){0,3}$/u.test(l)) out.who = l;
      else {
        const o = oneOf(l, today);
        if (out.mark === undefined && o.mark !== undefined) out.mark = o.mark;
        if (out.day === undefined && o.day !== undefined) out.day = o.day;
        if (out.who === undefined && o.who !== undefined) out.who = o.who;
        const late = o.text.length <= 30 ? dayFrom(o.text, today) : undefined;
        if (late !== undefined && out.day === undefined) out.day = late;
        else if (o.text !== '') lines.push(o.text);
      }
    });
    return { ...out, text: lines.join('\n') };
  });
} // prettier-ignore
const voice = (r: Raw, i: number): Voice => ({
  id: `v${i + 1}`,
  text: r.text.slice(0, LIMITS.chars),
  ...(r.day !== undefined ? { day: r.day } : {}),
  ...(r.mark !== undefined ? { mark: r.mark } : {}),
  ...(r.who !== undefined ? { who: r.who.slice(0, 80) } : {}),
});
export interface Pasted {
  /** What was asked beside it; empty where nothing was said. */
  readonly ask: string;
  readonly voices: readonly Voice[];
  readonly sure: boolean;
}
const SAYS =
  /[:?]\s*$|^(?:here (?:is|are)|these are|this is|below|attached|please|can you|could you|what|how|sum|summari|analy|group|sort)\b/i;
/** Rows copied out of a sheet or a table of a document: every line with as many cells, the first of them the headings. */
function cellsOf(body: string): { readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] } | undefined {
  const lines = body.split('\n').map((l) => l.replace(/^\s*\|\s?|\s?\|\s*$/g, '')).filter((l) => l.trim() !== '' && !/^[\s|:-]+$/.test(l)); // prettier-ignore
  for (const by of ['\t', ' | ']) {
    const rows = lines.map((l) => l.split(by).map((c) => c.trim()));
    const n = rows[0]?.length ?? 0;
    if (n >= 2 && rows.length >= 4 && rows.filter((r) => r.length === n).length >= rows.length * 0.9) return { head: rows[0]!, rows: rows.slice(1).map((r) => [...r, ...Array.from({ length: Math.max(0, n - r.length) }, () => '')].slice(0, n)) }; // prettier-ignore
  }
  return undefined;
}
export function pastedPile(text: string, today: string): Pasted | undefined {
  const lines = text.replace(/\r/g, '').split('\n');
  const full = lines.map((l, i) => ({ l: l.trim(), i })).filter((x) => x.l !== '');
  if (full.length < 5) return undefined;
  const head: string[] = [];
  let [a, b] = [0, full.length - 1];
  // what is asked stands before or behind the pile, in a line or two that are not like the others
  while (a < 3 && a < b && !BULLET.test(full[a]!.l) && (wantsVoices(full[a]!.l) || (SAYS.test(full[a]!.l) && full[a]!.l.length <= 200 && /:\s*$|\b(?:feed ?back|comments?|reviews?|answers?|said|wrote|say|survey|responses?|messages?)\b/i.test(full[a]!.l)))) head.push(full[a++]!.l); // prettier-ignore
  if (b > a + 3 && !BULLET.test(full[b]!.l) && wantsVoices(full[b]!.l) && full[b]!.l.length <= 200) head.push(full[b--]!.l);
  const body = lines.slice(full[a]!.i, full[b]!.i + 1).join('\n');
  const table = cellsOf(body);
  const t = table === undefined ? undefined : voicesFromTable(table.head, table.rows, today);
  if (t !== undefined && t.voices.length >= 4) return { ask: head.join(' '), voices: t.voices, sure: t.sure };
  const raw = voicesOf(body, today).filter((r) => wordsOf(r.text).length > 0);
  if (raw.length < 4) return undefined;
  const voices = raw.slice(0, LIMITS.voices).map(voice);
  const ask = head.join(' ');
  return { ask, voices, sure: surelyPile(voices) };
}

// ---- a table ---------------------------------------------------------------------------------------------------------------------------------

const SAID =
  /\b(?:comments?|feed ?back|reviews?|answers?|responses?|remarks?|suggestions?|messages?|text|opinion|notes?|reasons?|why|what|how|improve\w*|like[ds]?|dislike[ds]?|change|describe|tell us|anything|thoughts?|experience|complaints?|wish(?:es)?|description|body|testimonial)\b/i;
const MARK = /\b(?:stars?|ratings?|rated|scores?|marks?|nps|satisfaction|points|recommend)\b/i;
const DAY = /\b(?:dates?|days?|when|time(?:stamp)?|submitted|created|posted|received|on)\b/i;
const WHOSE = /\b(?:names?|customers?|guests?|members?|clients?|author|reviewer|user|from|who|respondent|sender)\b/i;
const LIKED = /\b(?:like[ds]?(?! to)|good|best|enjoy\w*|love[ds]?|well|positive|strengths?|favou?rite)\b/i;
const MISSED =
  /\b(?:improve\w*|better|dislike[ds]?|not like|change|differently|missing|miss(?:ed)?|wish\w*|bad|worst|negative|weakness\w*|suggest\w*|complain\w*|less|more of)\b/i;
export interface FromTable {
  readonly voices: readonly Voice[];
  /** The columns the words came from. */
  readonly columns: readonly string[];
  readonly sure: boolean;
}
export function voicesFromTable(head: readonly string[], rows: readonly (readonly string[])[], today: string): FromTable | undefined {
  const live = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (live.length < 3) return undefined;
  const col = head.map((name, k) => {
    const cells = live.map((r) => (r[k] ?? '').trim()).filter((c) => c !== '');
    const words = cells.length === 0 ? 0 : cells.reduce((n, c) => n + wordsOf(c).length, 0) / cells.length;
    const days = cells.filter((c) => dayFrom(c, today) !== undefined).length / Math.max(1, cells.length);
    const nums = cells.filter((c) => markFrom(c) !== undefined || /^\d{1,3}(?:[.,]\d)?$/.test(c)).length / Math.max(1, cells.length);
    return { k, name, cells, words, days, nums, own: new Set(cells.map((c) => c.toLowerCase())).size / Math.max(1, cells.length) };
  });
  const free = col.filter((c) => c.days < 0.5 && c.nums < 0.5 && !/@/.test(c.cells[0] ?? '') && c.cells.length >= 3 && c.own > 0.5 && ((SAID.test(c.name) && c.words >= 1.5) || c.words >= 5) && !(WHOSE.test(c.name) && c.words < 4)); // prettier-ignore
  if (free.length === 0) return undefined;
  const best = Math.max(...free.map((c) => c.words));
  const text = free.filter((c) => SAID.test(c.name) || c.words >= best * 0.6);
  const day = col.find((c) => DAY.test(c.name) && c.days > 0.6) ?? col.find((c) => c.days > 0.8);
  const mark =
    col.find((c) => MARK.test(c.name) && c.nums > 0.6) ??
    col.find((c) => c.cells.length > 0 && c.cells.every((x) => markFrom(x) !== undefined));
  const who = col.find((c) => WHOSE.test(c.name) && !text.includes(c) && c !== day && c !== mark && c.words <= 4);
  const top = mark === undefined ? 0 : Math.max(...mark.cells.map((c) => markFrom(c)?.value ?? Number(c.replace(',', '.'))));
  const rest = col.filter(
    (c) =>
      ![...text, day, mark, who].includes(c) && c.cells.length > 0 && new Set(c.cells).size <= Math.max(2, Math.min(30, live.length / 2)),
  );
  const voices = live.flatMap((r, i): Voice[] => {
    const leans: { from: number; to: number; tone: 'good' | 'wish' }[] = [];
    let t = '';
    for (const c of text) {
      const x = (r[c.k] ?? '').trim();
      if (x === '') continue;
      const from = t === '' ? 0 : t.length + 1;
      t = t === '' ? x : `${t}\n${x}`;
      const lean = MISSED.test(c.name) ? 'wish' : LIKED.test(c.name) ? 'good' : undefined;
      if (lean !== undefined && text.length > 1) leans.push({ from, to: t.length, tone: lean });
    }
    if (t === '') return [];
    const m = mark === undefined ? undefined : (r[mark.k] ?? '').trim();
    const v = m === undefined || m === '' ? undefined : (markFrom(m) ?? (/^\d{1,3}(?:[.,]\d)?$/.test(m) ? { value: Number(m.replace(',', '.')), of: top <= 5 ? 5 : top <= 10 ? 10 : 100 } : undefined)); // prettier-ignore
    const d = day === undefined ? undefined : dayFrom((r[day.k] ?? '').trim(), today);
    const extra = Object.fromEntries(rest.flatMap((c) => ((r[c.k] ?? '').trim() === '' ? [] : [[c.name, (r[c.k] ?? '').trim().slice(0, 80)]])));
    const mail = r.find((c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.trim()))?.trim();
    return [{
      id: `v${i + 1}`, text: t.slice(0, LIMITS.chars),
      ...(d !== undefined ? { day: d } : {}), ...(v !== undefined ? { mark: v } : {}),
      ...(who !== undefined && (r[who.k] ?? '').trim() !== '' ? { who: (r[who.k] ?? '').trim().slice(0, 80) } : {}),
      ...(leans.length > 0 ? { leans } : {}),
      ...(mail !== undefined ? { mail } : {}),
      ...(Object.keys(extra).length > 0 ? { rest: extra } : {}),
    }];
  }); // prettier-ignore
  if (voices.length < 3) return undefined;
  return { voices: voices.slice(0, LIMITS.voices), columns: text.map((c) => c.name), sure: (text.some((c) => /\b(?:feed ?back|reviews?|comments?|like[ds]?|improve|suggestions?|complaints?|testimonials?)\b/i.test(c.name)) || mark !== undefined) && surelyPile(voices) }; // prettier-ignore
}
