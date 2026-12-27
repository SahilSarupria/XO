/** ADR 0149 — a text that is read bit by bit: what was used is taken out, and what is left at the end was said and used for nothing. */
import { stem, stemsOf, GLUE, sorts } from '@xo/ways';
import type { ColumnFact } from '@xo/understanding';
import type { Pick } from './model.js';

export const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
export class Said {
  constructor(public text: string) {}
  /** The first time it is said, taken out; a clause ends where it stood. */
  take(re: RegExp | string, ok: (m: RegExpExecArray) => boolean = () => true): RegExpExecArray | undefined {
    const r = new RegExp(typeof re === 'string' ? re : re.source, 'giu');
    for (let m = r.exec(this.text); m !== null; m = r.exec(this.text)) {
      if (m[0].trim() !== '' && ok(m)) {
        this.text = `${this.text.slice(0, m.index)} , ${this.text.slice(m.index + m[0].length)}`;
        return m;
      }
      r.lastIndex = m.index + 1;
    }
    return undefined;
  }
  all(re: RegExp | string, f: (m: RegExpExecArray) => boolean): void {
    for (let i = 0; i < 40; i++) if (this.take(re, f) === undefined) return;
  }
}

/** Names that are words of their own as well: only with a capital, and not where the word is meant. */
const COMMON = new Set(
  'will may mark grace art jan sun bill rob sue pat rose hope joy faith summer april june august dawn iris ivy frank drew chase max guy miles van the a an and or of to in on at mon tue wed thu fri sat don ray penny jack jewel ruby amber olive robin jay lane reed dean earl king page case chance young long short small best west north south day week early late'.split(
    ' ',
  ),
);
export interface Named {
  readonly id: string;
  readonly label: string;
}
/** Finds people, or whatever the list holds, by the whole of their name or by a first name that only one of them has. */
export class Names {
  private readonly of = new Map<string, string[]>();
  readonly re: string;
  constructor(all: readonly Named[]) {
    const add = (k: string, id: string) => this.of.set(k, [...new Set([...(this.of.get(k) ?? []), id])]);
    for (const x of all) {
      const l = x.label.trim().toLowerCase().replace(/\s+/g, ' ');
      if (l === '') continue;
      add(l, x.id);
      const w = l.split(' ');
      if (w.length > 1 && /^\p{L}{2,}$/u.test(w[0]!)) add(w[0]!, x.id);
    }
    const keys = [...this.of].filter(([k, ids]) => ids.length === 1 || all.some((x) => x.label.trim().toLowerCase() === k)).map(([k]) => k);
    this.re =
      keys.length === 0
        ? '(?!)'
        : `(?<![\\p{L}\\p{N}])(?:${keys
            .sort((a, b) => b.length - a.length)
            .map(esc)
            .join('|')})(?![\\p{L}\\p{N}])`;
  }
  /** First names that more than one of them has, said here without the rest. */
  twice(text: string): string[] {
    const many = [...this.of].filter(([k, ids]) => ids.length > 1 && !COMMON.has(k)).map(([k]) => k);
    if (many.length === 0) return [];
    return [
      ...new Set(
        [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:${many.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'giu'))].map((m) => m[0]),
      ),
    ];
  }
  /** Those said here, each once; none where a word only looks like a name. */
  ids(text: string): string[] {
    const out: string[] = [];
    for (const m of text.matchAll(new RegExp(this.re, 'giu'))) {
      const k = m[0].toLowerCase().replace(/\s+/g, ' ');
      if (COMMON.has(k) && (!/^\p{Lu}/u.test(m[0]) || /^\s*(?:\d|you\b|we\b|xo\b|i\b)/i.test(text.slice(m.index + m[0].length)))) continue;
      for (const id of this.of.get(k) ?? []) if (!out.includes(id)) out.push(id);
    }
    return out;
  }
}
const BETWEEN = '(?:\\s*(?:,|&|\\+|\\band\\b|\\bor\\b|\\bnor\\b)+\\s*(?:and\\s+|or\\s+)?)';
export const listOf = (one: string): string => `(?:${one}(?:${BETWEEN}${one})*)`;
export const several = (one: string): string => `(?:${one}(?:${BETWEEN}${one})+)`;

/** The columns of a list by the words people use for them, in one or in many. */
export class Columns {
  readonly re: string;
  private readonly of = new Map<string, string>();
  constructor(all: readonly ColumnFact[]) {
    // a column with next to nothing in it sorts nobody
    const facts = [...all.filter((f) => f.filled >= 0.2), ...all.filter((f) => f.filled < 0.2 && f.filled > 0)];
    const forms = (h: string): string[] => {
      const w = h
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
      const many = /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : /(?:s|x|ch|sh)$/.test(w) ? `${w}es` : `${w}s`;
      const one = /ies$/.test(w) ? `${w.slice(0, -3)}y` : w.replace(/([^s])s$/, '$1');
      return [w, many, one];
    };
    for (const f of facts) {
      const add = (k: string) => {
        if (k.length > 2 && !this.of.has(k)) this.of.set(k, f.header);
      };
      forms(f.header).forEach(add);
    }
    for (const f of facts) {
      const parts = f.header
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .filter((w) => w.length > 3 && !GLUE.has(w) && !/^(?:name|number|code|type|date|email)$/.test(w));
      for (const w of parts) for (const k of forms(w)) if (!this.of.has(k)) this.of.set(k, f.header);
    }
    const keys = [...this.of.keys()].sort((a, b) => b.length - a.length);
    this.re = keys.length === 0 ? '(?!)' : `(?<![\\p{L}\\p{N}])(?:${keys.map(esc).join('|')})(?![\\p{L}\\p{N}])`;
  }
  header(said: string): string | undefined {
    return this.of.get(said.toLowerCase().replace(/\s+/g, ' ').trim());
  }
}
const YES = /^(?:yes|y|true|x|1|✓|✔|ja|oui|sí|si)$/i;
/** Values that sort the rows, and columns that say yes or no, by the words people use: "a first aider", "somebody from the kitchen". */
export class Sorts {
  readonly re: string;
  private readonly of = new Map<string, Pick>();
  private readonly facts: readonly ColumnFact[];
  constructor(facts: readonly ColumnFact[]) {
    this.facts = facts;
    for (const f of facts) {
      const values = f.values ?? [];
      if (values.some((v) => YES.test(v.trim())) && values.every((v) => /^(?:yes|y|no|n|true|false|x|1|0|-|—|✓|✔|)$/i.test(v.trim())))
        continue;
      if (!sorts(f) || f.date >= 0.6 || f.number >= 0.6) continue;
      for (const v of values) {
        const k = v.trim().toLowerCase().replace(/\s+/g, ' ');
        if ((k.length < 3 && !/\p{L}\d|\d\p{L}/u.test(k)) || !/\p{L}/u.test(k) || GLUE.has(k)) continue;
        for (const w of [
          k,
          /[^aeiou]y$/.test(k) ? `${k.slice(0, -1)}ies` : /(?:s|x|ch|sh)$/.test(k) ? `${k}es` : `${k}s`,
          k.replace(/([^s])s$/, '$1'),
        ])
          if (!this.of.has(w)) this.of.set(w, { column: f.header, values: [v] });
      }
    }
    const keys = [...this.of.keys()].sort((a, b) => b.length - a.length);
    this.re = keys.length === 0 ? '(?!)' : `(?<![\\p{L}\\p{N}])(?:${keys.map(esc).join('|')})(?![\\p{L}\\p{N}])`;
  }
  /** One phrase as some of the rows, or nothing where the list knows no such thing. */
  pick(phrase: string): Pick | undefined {
    const t = phrase.toLowerCase().replace(/\s+/g, ' ').trim();
    const hits = [...t.matchAll(new RegExp(this.re, 'giu'))].map((m) => this.of.get(m[0].replace(/\s+/g, ' '))!);
    const first = hits[0];
    if (first !== undefined && 'column' in first) {
      const same = hits.filter((h) => 'column' in h && h.column === first.column) as { column: string; values: readonly string[] }[];
      return { column: first.column, values: [...new Set(same.flatMap((h) => h.values))] };
    }
    const said = stemsOf(t).filter((w) => !GLUE.has(w));
    if (said.length === 0) return undefined;
    // "a first aider" of "First aid", "a driver" of "Can drive": the same word with another ending
    const like = (a: string, b: string) =>
      a === b || (Math.min(a.length, b.length) > 2 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 3);
    for (const f of this.facts) {
      const yes = (f.values ?? []).filter((v) => YES.test(v.trim()));
      if (yes.length === 0) continue;
      const own = stemsOf(f.header).filter((w) => !GLUE.has(w) && w !== stem('certified'));
      if (own.length > 0 && own.every((w) => said.some((x) => like(x, w)))) return { column: f.header, values: yes };
    }
    // "someone who speaks Hindi": one of several things in a cell is not told apart here
    return undefined;
  }
}
