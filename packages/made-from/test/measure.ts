import { check, figuresIn, readFinished, says, Shelf, trace } from '../src/index.js';
import { makeOne } from './make.js';
export function measure(from: number, n: number, show = 0) {
  const out = {
    documents: n,
    figures: 0,
    fromData: 0,
    found: 0,
    asked: 0,
    changed: 0,
    caught: 0,
    caughtWrongValue: 0,
    unchanged: 0,
    falseAlarm: 0,
    noise: 0,
    noiseTraced: 0,
    noiseAlarm: 0,
    gone: 0,
  };
  const why: Record<string, number> = {};
  for (let seed = from; seed < from + n; seed++) {
    const m = makeOne(seed);
    const doc = readFinished('.md', new TextEncoder().encode(m.text));
    const read = doc.pieces.flatMap((p) => figuresIn(p.text).map((f) => ({ p, f })));
    // "Class 10" is a name: its 10 was not written as a figure
    let next = 0;
    const all = read.filter(({ f }) => next < m.told.length && f.raw === m.told[next]!.raw && ++next > 0);
    if (all.length !== m.told.length)
      throw new Error(`seed ${seed}: ${read.map((x) => x.f.raw).join(' ')} / ${m.told.map((x) => x.raw).join(' ')}`);
    const { rests } = trace(doc, new Shelf(m.before));
    const after = new Shelf(m.after);
    all.forEach(({ p, f }, i) => {
      out.figures++;
      const t = m.told[i]!;
      const r = rests.find((x) => x.piece === p.id && x.from === f.from);
      const now = r === undefined ? undefined : check(r, after);
      if (t.of === undefined) {
        out.noise++;
        if (r !== undefined) out.noiseTraced++;
        if (now?.is === 'wrong' || now?.is === 'gone') {
          out.noiseAlarm++;
          if (show-- > 0) console.log('NOISE', seed, p.text, JSON.stringify(r!.place));
        }
        return;
      }
      out.fromData++;
      const should = t.of(m.rowsAfter);
      const still = should !== undefined && says(f, should);
      if (r !== undefined) out.found++;
      if (now?.is === 'gone') out.gone++;
      if (still) {
        out.unchanged++;
        if (now?.is === 'wrong') {
          out.falseAlarm++;
          if (show-- > 0) console.log('FALSE', seed, p.text, f.raw, JSON.stringify(r!.place), now.n);
        }
        return;
      }
      out.changed++;
      if (now?.is === 'wrong') {
        const like = (n: number) => should !== undefined && Math.abs(n - should) <= f.step / 2 + 1e-6 * Math.abs(should);
        if (now.or !== undefined) out.asked++;
        if (like(now.n) || (now.or ?? []).some(like)) out.caught++;
        else {
          out.caughtWrongValue++;
          if (show-- > 0) console.log('VALUE', seed, p.text, f.raw, JSON.stringify(r!.place), now.n, should);
        }
      } else {
        const w = p.text.replace(/[\d,.]+/g, '#').slice(0, 60);
        why[w] = (why[w] ?? 0) + 1;
      }
    });
  }
  return {
    out,
    why: Object.entries(why)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 25),
  };
}
