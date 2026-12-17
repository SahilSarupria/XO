/**
 * K17 — matching records to files through an index gives exactly what trying every value against every file gave: the same file
 * for the same record, the same ties left to nobody. The reference below is the matcher as it was before the index, kept here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compact, matchFiles, stripExt, tokens, type PlanFile } from '../src/goal-plan.js';

interface View {
  readonly file: PlanFile;
  readonly tokens: ReadonlySet<string>;
  readonly compact: string;
}
const view = (f: PlanFile): View => {
  const hay = `${f.folder ?? ''} ${stripExt(f.name)}`;
  return { file: f, tokens: new Set(tokens(hay)), compact: compact(hay) };
};
function nameScore(value: string, f: View): number {
  const id = /\d/.test(value);
  const vt = tokens(value).filter((t) => id || t.length >= 2);
  const c = compact(value);
  if (c.length < (id ? 2 : 3)) return 0;
  if (vt.length > 0 && vt.every((t) => f.tokens.has(t))) return vt.join('').length;
  if (c.length >= 5 && f.compact.includes(c)) return c.length;
  return 0;
}
function reverseScore(value: string, f: View, common: ReadonlySet<string>): number {
  const own = [...f.tokens].filter((t) => !common.has(t) && (t.length >= 2 || /\d/.test(t)));
  if (own.length < 2) return 0;
  const vt = new Set(tokens(value));
  return own.every((t) => vt.has(t)) ? own.join('').length / 2 : 0;
}
function commonWords(files: readonly View[]): Set<string> {
  const df = new Map<string, number>();
  for (const f of files) for (const t of f.tokens) df.set(t, (df.get(t) ?? 0) + 1);
  const limit = Math.max(3, files.length / 5);
  return new Set([...df].filter(([, k]) => k >= limit).map(([t]) => t));
}
/** The matcher before K17: every value of every record against every file. */
function reference(records: readonly Record<string, string>[], columns: readonly string[], files: readonly PlanFile[]) {
  const views = files.map(view);
  const common = commonWords(views);
  const taken = new Set<string>();
  const perRecord = new Map<number, string[]>();
  const ambiguous = new Set<string>();
  for (const col of columns) {
    const values = records.map((r, i) => (perRecord.has(i) ? [] : [r[col] ?? '']));
    for (const f of views) {
      if (taken.has(f.file.sourceId)) continue;
      let best = 0;
      let who: number[] = [];
      values.forEach((vs, i) => {
        const s = Math.max(0, ...vs.map((v) => (v === '' ? 0 : nameScore(v, f) || reverseScore(v, f, common))));
        if (s === 0) return;
        if (s > best) [best, who] = [s, [i]];
        else if (s === best) who.push(i);
      });
      if (who.length === 1) {
        perRecord.set(who[0]!, [...(perRecord.get(who[0]!) ?? []), f.file.sourceId]);
        taken.add(f.file.sourceId);
      } else if (who.length > 1) ambiguous.add(f.file.sourceId);
    }
  }
  return { perRecord, ambiguous };
}

/** A small seeded generator, so a failure can be replayed. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

const FIRST = ['Asha', 'Ben', 'Chen', 'Dina', 'Eli', 'Fay', 'Raj', 'Kumar', 'Shah', 'Lea', 'Mo', 'Ng', 'O', 'Al'];
const KINDS = ['contract', 'statement', 'letter', 'scan', 'id', 'proof'];

test('K17: the indexed matcher gives exactly what trying everything gave, on 300 seeded workspaces', async () => {
  for (let seed = 1; seed <= 300; seed++) {
    const r = rng(seed);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
    const n = 3 + Math.floor(r() * 25);
    const records = Array.from({ length: n }, (_, i) => ({
      id: r() < 0.1 ? '' : r() < 0.5 ? `M-${1000 + Math.floor(r() * 40)}` : `${pick(['A', 'B', 'X'])}${Math.floor(r() * 30)}`,
      name: `${pick(FIRST)} ${pick(FIRST)}${r() < 0.3 ? ` ${pick(FIRST)}` : ''}`,
      code: r() < 0.5 ? `REF${i}${Math.floor(r() * 9)}` : `${pick(FIRST).toUpperCase()}${i}`,
    }));
    const files: PlanFile[] = Array.from({ length: 5 + Math.floor(r() * 40) }, (_, j) => {
      const rec = records[Math.floor(r() * records.length)]!;
      const part =
        r() < 0.4 ? rec.id : r() < 0.7 ? rec.name.split(' ').reverse().join(' ') : r() < 0.85 ? rec.code.toLowerCase() : pick(FIRST);
      const name = `${part}${r() < 0.5 ? ` ${pick(KINDS)}` : ''}${r() < 0.2 ? ` 2026` : ''}.pdf`;
      return {
        sourceId: `f${j}`,
        name,
        ...(r() < 0.5 ? { folder: pick(['Papers', 'Members', `${pick(FIRST)} files`]) } : {}),
        extension: '.pdf',
        sha256: `s${j}`,
        size: 1,
        mediaType: 'application/pdf',
      };
    });
    const columns = r() < 0.5 ? ['id', 'name'] : r() < 0.5 ? ['name', 'code'] : ['code', 'id', 'name'];
    const want = reference(records, columns, files);
    const got = await matchFiles(records, columns, files);
    const asIds = (m: ReadonlyMap<number, readonly { sourceId: string }[] | readonly string[]>) =>
      [...m].map(([i, fs]) => `${i}:${fs.map((f) => (typeof f === 'string' ? f : f.sourceId)).join(',')}`).sort();
    assert.deepEqual(asIds(got.perRecord), asIds(want.perRecord), `seed ${seed}: files per record`);
    assert.deepEqual(
      got.ambiguous.map((f) => f.sourceId).sort(),
      [...want.ambiguous].sort(),
      `seed ${seed}: files two records fit equally`,
    );
  }
});
