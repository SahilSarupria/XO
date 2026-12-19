/**
 * U10 — the Hindi catalog and the code hold each other: every line Studio asks to translate has Hindi, every Hindi line is one
 * Studio still says, and each Hindi line is Hindi (Devanagari) that keeps every value the English puts in.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HI } from '../../src/i18n/hi';

const SRC = resolve(__dirname, '../../src');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}
const code = files(SRC)
  .filter((f) => !f.endsWith(join('i18n', 'hi.ts')))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const unescape = (s: string) => s.replace(/\\'/g, "'");

describe('Hindi catalog (U10)', () => {
  it('every line given to tr() as written has Hindi', () => {
    const asked = new Set<string>();
    for (const m of code.matchAll(/\btr(?:Around)?\(\s*'((?:[^'\\]|\\.)*)'/g)) asked.add(unescape(m[1]!));
    for (const m of code.matchAll(/\btr(?:Around)?\(\s*[^)]*?\?\s*'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g)) {
      asked.add(unescape(m[1]!));
      asked.add(unescape(m[2]!));
    }
    expect(asked.size).toBeGreaterThan(40);
    expect([...asked].filter((k) => HI[k] === undefined)).toEqual([]);
  });

  it('every Hindi line is one Studio still says (no dead lines)', () => {
    const quoted = (k: string) => code.includes(`'${k.replace(/'/g, "\\'")}'`) || code.includes(`"${k}"`);
    expect(Object.keys(HI).filter((k) => !quoted(k))).toEqual([]);
  });

  it('each Hindi line is written in Devanagari and keeps the values the English puts in', () => {
    const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const bad = Object.entries(HI).filter(([en, hi]) => {
      const onlySlots = en.replace(/\{\w+\}/g, '').replace(/[\s,.:]/g, '') === '';
      return (!onlySlots && !/[\u0900-\u097F]/.test(hi)) || JSON.stringify(slots(en)) !== JSON.stringify(slots(hi));
    });
    expect(bad).toEqual([]);
  });
});
