/** ADR 0176 — the text of a paper as paragraphs with their numbers, however it came: typed, pasted, out of a PDF with every line broken. */
import { LIMITS, type Block } from './model.js';

export const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
export const cap = (s: string): string => (s === '' ? s : s.charAt(0).toLocaleUpperCase('en') + s.slice(1));
export const low = (s: string): string =>
  /^(?:I\b|[A-Z]{2}|[A-Z]\p{Ll}+\s+[A-Z]|[A-Z]\.)/u.test(s) ? s : s.charAt(0).toLocaleLowerCase('en') + s.slice(1);

/** "4.2", "4.2.1", "4.", "(a)", "a)", "iv)", "Clause 4:", "§ 3". A bare "14 Mill Lane" is none. */
const NUMBER =
  /^(?:(?:clause|section|article|paragraph|§+)\s*(\d{1,3}(?:\.\d{1,3})*)\s*[.:)–-]*\s+|(\d{1,3}(?:\.\d{1,3}){1,3})\.?\s*[):]?\s+|(\d{1,3})[.)]\s+|\(?((?:[a-z]|[ivx]{1,5}|\d{1,2}))\)\s+)(?=\S)/i;
const BULLET = /^\s*(?:[-–—•*▪◦●○■□☐✓✔➢→·]|\[ ?\])\s+/;
const FOOT = /^\s*(?:page\s+\d+(?:\s+(?:of|\/)\s*\d+)?|\d+\s*\/\s*\d+|-\s*\d+\s*-|\d{1,3})\s*$/i;
const START = /^(?:dear|to whom|hello|hi)\b/i;

interface Row {
  readonly text: string;
  readonly gap: boolean;
}
/** Is a new thought begun here, or does a broken line go on? */
function rowsOf(raw: string): Row[] {
  const all = raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/\u00ad/g, '')
    .replace(/\t/g, '  ')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));
  const often = new Map<string, number>();
  for (const l of all) if (l.trim().length > 6) often.set(l.trim(), (often.get(l.trim()) ?? 0) + 1);
  const out: Row[] = [];
  let gap = true;
  for (const l of all) {
    const t = l.trim();
    // a line at the foot or the head of every page
    if (t === '' || /^[-=_*~\s]{3,}$/.test(t)) {
      gap = true;
      continue;
    }
    if (FOOT.test(t) || ((often.get(t) ?? 0) >= 3 && t.length < 90 && !/[.;:]$/.test(t))) continue;
    out.push({ text: l, gap });
    gap = false;
  }
  return out;
}
const bare = (s: string): string => s.replace(/^#{1,6}\s+/, '').replace(/\*\*|__/g, '').replace(/^\*(\S.*\S)\*$/, '$1'); // prettier-ignore
/** "Termination. Either party may …": a head that runs into its paragraph. */
const RUN_IN =
  /^((?:[A-Z][\p{L}’'/-]*)(?:[ ,&/]+(?:and |of |to |the |for |in |on |or )*[\p{L}’'/-]+){0,5})(?:\.|:|\s[–—-])\s+(?=[A-Z“"(\d])/u;
/** A head has its words in capitals, or is no longer than two of them. */
const LIKE_HEAD =
  /^(?:[A-Z][\p{L}’'/-]*(?:[ ,&]+(?:and|of|to|the|for|in|on|or|by|with|[A-Z][\p{L}’'/-]*)){0,5}|[A-Z][\p{L}’'/-]+ [\p{L}’'/-]+)$/u;
const VERB = /\b(?:shall|must|will|may|can|is|are|was|has|have|agrees?|pays?|please|do|does|should|need)\b/i;
const isHead = (t: string, numbered: boolean): boolean => {
  if (/^(?:what|how|when|where|why|who)\b/i.test(t) && t.length <= 60 && !/[.;,]$/.test(t)) return true;
  if (t.length > 80 || /[.;,!?]$/.test(t) || (/\d{4}$/.test(t) && /[a-z]/.test(t)) || START.test(t)) return false;
  const w = t.replace(/:$/, '').split(/\s+/);
  if (w.length > 10 || VERB.test(t)) return false;
  if (/^[^a-z]*[A-Z][^a-z]*$/.test(t) && /[A-Z]{3}/.test(t)) return true;
  return numbered || /:$/.test(t) === false ? w.length <= 8 && /^[A-Z]/.test(t) && !/\d{3}|@|,/.test(t) && numbered : false;
};
/** Several things in one paragraph: "the Tenant shall: (a) keep …; (b) return …". */
function inline(t: string): readonly string[] {
  const at = [...t.matchAll(/(?:^|\s)\((a|b|c|d|e|f|g|h|i{1,3}|iv|v|1|2|3|4|5|6)\)\s+/g)];
  if (at.length < 2 || !/^(?:a|i|1)$/.test(at[0]![1]!)) return [t];
  const cut = at.map((m) => m.index + (m[0].startsWith('(') ? 0 : 1));
  const out = [t.slice(0, cut[0]!).trim()];
  cut.forEach((c, i) => out.push(t.slice(c, cut[i + 1] ?? t.length).trim()));
  return out.filter((x) => x !== '');
}
const def = (s: string | undefined): string | undefined => (s === '' ? undefined : s);
export function blocksOf(raw: string): Block[] {
  const rows = rowsOf(raw.slice(0, LIMITS.chars));
  const lengths = rows.map((r) => r.text.trim().length).sort((a, b) => a - b);
  // how wide the lines are where they were broken; nothing where each paragraph is one line
  const wide = lengths[Math.floor(lengths.length * 0.9)] ?? 0;
  const broken = wide >= 45 && wide <= 135;
  // 1, 2, 3 without a dot, one after the other
  const bareNo = rows.flatMap((r) => {
    const n = /^\s*(\d{1,2})\s+(?=[A-Z])/.exec(r.text)?.[1];
    return n === undefined ? [] : [Number(n)];
  });
  const counts = bareNo.length >= 3 && bareNo.filter((n, i) => i === 0 ? n === 1 : n === bareNo[i - 1]! + 1).length >= bareNo.length - 1; // prettier-ignore
  const parts: { text: string; no?: string; item?: true; last: number; gap: boolean }[] = [];
  for (const r of rows) {
    const flat = bare(r.text.trim());
    const bullet = BULLET.test(flat);
    const t = bullet ? flat.replace(BULLET, '') : flat;
    const m = bullet ? null : (NUMBER.exec(t) ?? (counts ? /^()()(\d{1,2})\s+(?=[A-Z])/.exec(t) : null));
    const no = m === null ? undefined : (def(m[1]) ?? def(m[2]) ?? (m[3] !== undefined ? `${m[3]}.` : `(${m[4]!.toLowerCase()})`));
    const p = parts.at(-1);
    const goesOn =
      p !== undefined && !r.gap && !bullet && no === undefined && broken &&
      // the line before was full, or this one begins in the middle of a sentence
      ((p.last >= wide * 0.72 && !/[:]$/.test(p.text)) || (/^[a-z(]/.test(t) && p.last >= wide * 0.45 && !/[.:!?]$/.test(p.text))) &&
      !START.test(t) &&
      // "Price: £39", "Set-up fee: £60": a line for each
      !/^\p{Lu}[\p{L}-]*(?: [\p{L}-]+){0,3}:\s+\S/u.test(t); // prettier-ignore
    const over =
      p !== undefined && r.gap && !bullet && no === undefined && /^[a-z]/.test(t) && !/[.:;!?]$/.test(p.text) && !START.test(p.text);
    if (p !== undefined && (goesOn || over)) {
      p.text = /\p{L}-$/u.test(p.text) && /^\p{Ll}/u.test(t) ? p.text.slice(0, -1) + t : `${p.text} ${t}`;
      p.last = r.text.trim().length;
      continue;
    }
    parts.push({
      text: no === undefined ? t : t.slice(m![0].length),
      ...(no !== undefined ? { no } : {}),
      ...(bullet || (no !== undefined && no.startsWith('(')) ? { item: true as const } : {}),
      last: r.text.trim().length,
      gap: r.gap,
    });
  }
  const out: Block[] = [];
  for (const p of parts) {
    const t = squash(p.text);
    if (t === '') continue;
    const many = p.item === true ? [t] : inline(t);
    many.forEach((x, i) => {
      const m = i === 0 ? null : /^\((\w+)\)\s+/.exec(x);
      const text = m === null ? x : x.slice(m[0].length);
      const no = m === null ? (i === 0 ? p.no : undefined) : `(${m[1]!})`;
      const numbered = no !== undefined && /^\d+(?:\.\d+)*\.?$/.test(no);
      const head = p.item !== true && m === null && isHead(text, numbered);
      const run = head || p.item === true || m !== null ? null : RUN_IN.exec(text);
      if (run !== null && run[1]!.length <= 50 && (/:/.test(run[0]) || LIKE_HEAD.test(run[1]!)) && !VERB.test(run[1]!) && !START.test(run[1]!) && !/^(?:mr|mrs|ms|dr|no|st|ltd|inc)$/i.test(run[1]!) && text.length > run[0].length + (numbered ? 20 : 60) && (numbered || /:/.test(run[0]))) {
        out.push({ ...(no !== undefined ? { no } : {}), head: true, text: run[1]! });
        out.push({ text: text.slice(run[0].length) });
        return;
      } // prettier-ignore
      out.push({
        ...(no !== undefined ? { no } : {}),
        ...(head ? { head: true as const } : {}),
        ...(p.item === true || m !== null ? { item: true as const } : {}),
        text: head ? text.replace(/:$/, '') : text,
      });
    });
    if (out.length >= LIMITS.blocks) break;
  }
  // "We need the following documents:" and then 1., 2., 3.: they belong to that line
  for (let i = 0; i < out.length; i++) {
    if (out[i]!.head === true || !/:$/.test(out[i]!.text)) continue;
    for (let k = 1; out[i + k] !== undefined && out[i + k]!.no === `${k}.` && out[i + k]!.head !== true; k++)
      out[i + k] = { ...out[i + k]!, item: true };
  }
  return out.slice(0, LIMITS.blocks);
}
const SHORT_WORD =
  /(?:\b(?:no|nos|rs|inr|ltd|inc|co|corp|mr|mrs|ms|dr|prof|st|rd|ave|e\.g|i\.e|approx|incl|excl|para|cl|art|sec|vs|etc|p\.m|a\.m|tel|ext|fig|min|max|dept|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)|\b[A-Z])\.$/i;
export interface Sentence {
  readonly text: string;
  readonly at: number;
}
/** The sentences of a paragraph, with where each begins. */
export function sentencesOf(t: string): Sentence[] {
  const out: Sentence[] = [];
  let from = 0;
  const push = (to: number): void => {
    const s = t.slice(from, to);
    const lead = s.length - s.trimStart().length;
    if (s.trim() !== '') out.push({ text: s.trim(), at: from + lead });
    from = to;
  };
  for (const m of t.matchAll(/[.!?](?:["”’)])?(?=\s+["“(]?[\p{Lu}\d£$€])|;(?=\s)/gu)) {
    const end = m.index + m[0].length;
    if (m[0].startsWith('.')) {
      const before = t.slice(from, m.index + 1);
      if (SHORT_WORD.test(before) && !/\b(?:p\.m|a\.m|etc|ltd|inc)\.$/i.test(before)) continue;
      if (/\b(?:p\.m|a\.m|ltd|inc|co)\.$/i.test(before) && !/^\s+(?:[\p{Lu}]\p{L}*\s+(?:shall|must|will|may|is|are|has)|The|If|You|We|Please|It|This|A)\b/u.test(t.slice(end))) continue; // prettier-ignore
      if (/^\s+\d/.test(t.slice(end)) && /\d\.$/.test(before)) continue;
    }
    push(end);
  }
  push(t.length);
  return out;
}
