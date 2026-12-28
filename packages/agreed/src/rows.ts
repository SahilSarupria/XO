/** ADR 0164 — notes as lines: what is a heading, what hangs below what, what is a box, a table or a word before a colon. */
import { partIn, partOf, type Part } from './lexicon/words.js';

export interface Row {
  readonly no: number;
  readonly raw: string;
  readonly text: string;
  readonly depth: number;
  readonly bullet: boolean;
  readonly box?: 'x' | ' ';
  readonly head?: true;
  /** Headings below a heading: "### Ben" under "## Action items". */
  readonly level?: number;
  readonly cells?: readonly string[];
}
export const bare = (s: string): string =>
  s
    .replace(/\*\*|__|`|~~/g, '')
    .replace(/(?<![\p{L}\d])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\d])/gu, '')
    .replace(/\[([^\]]+)\]\((?:https?:|mailto:)[^)]+\)/g, '$1')
    .replace(/<[^>\n]{1,80}>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const BULLET = /^(\s*)(?:\((?:\d{1,2}|[a-z])\)|([-*•●◦▪‣–—○·])|(\d{1,2}(?:\.\d{1,2})*|[a-z])[.)]|(\d{1,2}(?:\.\d{1,2})+))\s+(?=\S)/;
const BOX = /^(\s*)(?:[-*•]\s*)?(?:\[([ xX✓✔]?)\]|([☐☑☒✅✔✓⬜⬛▢□◻])\uFE0F?)\s*(?=\S)/u;
/** A picture in front of a line is a bullet; some of them say more. */
const ICON = /^(\s*)(?:[-*•]\s*)?(\p{Extended_Pictographic})\uFE0F?\s*(?=\S)/u;
export function rowsOf(text: string): Row[] {
  const lines = text
    .replace(/\r/g, '')
    .replace(/[​﻿]/g, '')
    .replace(/\u00a0/g, ' ')
    .normalize('NFKC')
    .split('\n');
  const out: Row[] = [];
  let fence = false;
  // a tick is "done" where others are still empty, and only a bullet where all are ticked
  const empty = /[☐⬜□◻]|\[ ?\]/u.test(text);
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) {
      fence = !fence;
      return;
    }
    const raw = l.replace(/^\s*>\s?/, '').replace(/\s+$/, '');
    if (raw.trim() === '' || /^\s*(?:[-*_=]\s*){3,}$/.test(raw)) return;
    const no = i + 1;
    // a table
    if (/^\s*\|.*\|/.test(raw) || (raw.split('\t').length > 2 && raw.trim().length > 4)) {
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
    const box = BOX.exec(raw);
    if (box !== null && !(box[3] === '✅' && !empty)) {
      const on = /[xX✓✔☑✅]/u.test(box[2] ?? box[3] ?? '');
      out.push({ no, raw, text: bare(raw.slice(box[0].length)), depth: depth(box[1]!), bullet: true, box: on ? 'x' : ' ' });
      return;
    }
    const icon = ICON.exec(raw);
    if (icon !== null) {
      const say = /[💡🤔💭]/u.test(icon[2]!) ? 'Idea: ' : /[❓❔]/u.test(icon[2]!) ? 'Open: ' : '';
      const t = bare(raw.slice(icon[0].length));
      if (partOf(t) !== undefined && !/[.!?]$/.test(t))
        out.push({ no, raw, text: t.replace(/\s*[:：]$/, ''), depth: 0, bullet: false, head: true, level: 6 });
      else out.push({ no, raw, text: `${say}${t}`, depth: depth(icon[1]!) + 1, bullet: true });
      return;
    }
    const h = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/.exec(raw);
    if (h !== null) {
      out.push({ no, raw, text: bare(h[2]!).replace(/\s*[:：]$/, ''), depth: 0, bullet: false, head: true, level: h[1]!.length });
      return;
    }
    const b = BULLET.exec(raw);
    const body = b === null ? raw.trim() : raw.slice(b[0].length);
    const numbered = b !== null && b[2] === undefined;
    const bold = /^(?:\*\*|__)([^*_]{2,80})(?:\*\*|__)\s*[:：]?$/.exec(body.trim());
    if (bold !== null && (b === null || numbered)) {
      out.push({
        no,
        raw,
        text: bare(bold[1]!).replace(/\s*[:：]$/, ''),
        depth: depth(/^\s*/.exec(raw)![0]),
        bullet: false,
        head: true,
        level: 7,
      });
      return;
    }
    const t = bare(body);
    if (t === '') return;
    // "Topic: Delivery times", "Agenda item 2: Bicycle room"
    const about = /^(?:(?:agenda\s+)?(?:topic|item|point)(?:\s*\d+)?|subject)\s*[:：.]\s*(\S.{1,70})$/i.exec(t);
    if (about !== null && (b === null || numbered) && !/[.!?]\s+\S/.test(about[1]!)) {
      out.push({ no, raw, text: about[1]!.replace(/\s*[:：.]$/, ''), depth: 0, bullet: false, head: true, level: 5 });
      return;
    }
    if ((b === null || numbered) && partOf(t) !== undefined && !/[.!?]$/.test(t)) {
      out.push({
        no,
        raw,
        text: t.replace(/\s*[:：]$/, ''),
        depth: depth(/^\s*/.exec(raw)![0]),
        bullet: false,
        head: true,
        level: numbered ? 8 : 6,
      });
      return;
    }
    out.push({
      no,
      raw,
      text: t.replace(/^(?:agenda\s+)?(?:item|topic|point)\s+\d+\s*[:.]\s*(?=\S)/i, ''),
      depth: depth(b === null ? /^\s*/.exec(raw)![0] : b[1]!) + (b === null ? 0 : 1),
      bullet: b !== null,
    });
  });
  // a short line with nothing before it, and things below it, says what they are about
  return out.map((r, i): Row => {
    // "ACTIONS FROM TODAY" over plain lines
    if (
      i === 0 &&
      r.head !== true &&
      !r.bullet &&
      r.box === undefined &&
      r.cells === undefined &&
      out.length > 1 &&
      !/[.!?,;]$/.test(r.text) &&
      r.text.split(/\s+/).length <= 7 &&
      partIn(r.text) !== undefined &&
      !/[:：]\s+\S/.test(r.text) &&
      !/[.!?]\s+\S/.test(out[1]!.text)
    )
      return { ...r, text: r.text.replace(/\s*[:：]$/, ''), head: true, level: 9 };
    if (r.head === true || r.cells !== undefined || r.box !== undefined) return r;
    const next = out[i + 1];
    const colon = /[:：]$/.test(r.text) && r.text.length <= 70;
    const below =
      next !== undefined && next.head !== true && next.cells === undefined && (next.depth > r.depth || (next.bullet && !r.bullet));
    const short = !/[.!?,;]$/.test(r.text) && r.text.split(/\s+/).length <= 6 && r.text.length <= 60;
    if (colon && !r.bullet) return { ...r, text: r.text.replace(/\s*[:：]$/, ''), head: true, level: 9 };
    if (below && (colon || short) && (r.bullet ? next.depth > r.depth : true))
      return { ...r, text: r.text.replace(/\s*[:：]$/, ''), head: true, level: 10 + r.depth };
    return r;
  });
}
const depth = (s: string): number => {
  const n = s.replace(/\t/g, '    ').length;
  return n === 0 ? 0 : n <= 4 ? 1 : n <= 8 ? 2 : 3;
};
/** "Decisions: we go with …": the heading and its first line in one. */
export function headed(text: string): { readonly part: Part; readonly rest: string } | undefined {
  const m = /^(.{2,40}?)\s*[:：]\s+(\S.*)$/.exec(text);
  if (m === null) return undefined;
  const part = partOf(m[1]!);
  return part === undefined ? undefined : { part, rest: m[2]! };
}
