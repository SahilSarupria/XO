/**
 * ADR 0144 — how a paper writes its amounts, for one that was read off a picture. A machine takes a sign it does not know (₹) for a digit and
 * loses a point. Where all the others are written another way, or only the mended figures add up, it is put right; what the sums do not prove
 * stays for a person to see.
 */
import type { Laid, Placed } from './page.js';
import { amountOf } from './values.js';

const CENTS = /^([^\d\s]{0,2})(\d[\d,. ]*[.,]\d{2})([^\d\s]{0,2})$/;
const round = (n: number) => Math.round(n * 100);

/** Whether one of the figures is two others together, or the sum of a run of them: what a net, a tax and a total are. */
export function addsUp(all: readonly number[]): Set<number> {
  const v = [...new Set(all.map(round))].filter((x) => x > 0);
  const has = new Set(v);
  const out = new Set<number>();
  for (let i = 0; i < v.length; i++)
    for (let j = i + 1; j < v.length; j++) if (has.has(v[i]! + v[j]!)) for (const x of [v[i]!, v[j]!, v[i]! + v[j]!]) out.add(x);
  // the lines of a list and what stands under them
  const run = all.map(round);
  for (let i = 0; i < run.length; i++) {
    let s = 0;
    for (let j = i; j < Math.min(run.length, i + 60); j++) {
      s += run[j]!;
      if (j - i >= 2 && run.slice(j + 1, j + 4).includes(s)) for (const x of [...run.slice(i, j + 1), s]) out.add(x);
    }
  }
  return new Set([...out].map((x) => x / 100));
}

export function mendAmounts(laid: Laid): Laid {
  if (laid.from !== 'picture') return laid;
  const words = laid.lines.flatMap((l) => l.cells.flatMap((c) => c.words));
  const cents = words.flatMap((w) => {
    const m = CENTS.exec(w.text);
    const n = m === null ? undefined : amountOf(m[2]!);
    return m === null || n === undefined ? [] : [{ w, sign: m[1]! + m[3]!, text: m[2]!, n }];
  });
  const alone = new Set(laid.lines.flatMap((l) => l.cells.flatMap((c) => (c.words.length === 1 ? c.words : []))));
  const change = new Map<Placed, Placed>();
  // "1:2" is no time and no day
  for (const w of words) if (/^\d{1,3}:\d$/.test(w.text)) change.set(w, { ...w, text: w.text.replace(':', '.'), mended: true });
  const bare = cents.filter((x) => x.sign === '');
  if (bare.length >= 3 && bare.length >= cents.length * 0.7) {
    const starts = new Map<string, number>();
    for (const x of bare) starts.set(x.text[0]!, (starts.get(x.text[0]!) ?? 0) + 1);
    const first = [...starts].sort((a, b) => b[1] - a[1])[0]![0];
    const same = bare.filter((x) => x.text.startsWith(first) && x.text.replace(/\D/g, '').length > 3);
    if (same.length >= bare.length * 0.6) {
      const cut = (x: (typeof bare)[number]) => ({
        ...x,
        text: x.text.slice(1).replace(/^[,. ]/, ''),
        n: amountOf(x.text.slice(1).replace(/^[,. ]/, '')) ?? 0,
      });
      const less = same.map(cut);
      const [as, cutUp] = [addsUp(bare.map((x) => x.n)).size, addsUp(bare.map((x) => (same.includes(x) ? cut(x).n : x.n)))];
      if (as === 0 && (cutUp.size > 0 || (bare.length >= 5 && same.length === bare.length)))
        for (const x of less) change.set(x.w, { ...x.w, text: x.text, ...(cutUp.has(x.n) ? {} : { mended: true as const }) });
    }
  }
  if (cents.length >= 2)
    for (const w of words) {
      const m = /^([£$€₹]?)(\d[\d,]*)$/.exec(w.text);
      if (m === null) continue;
      // without a sign it is an amount only where it stands under or over the others
      if (m[1] === '' && (!alone.has(w) || m[2]!.length < 3 || cents.filter((x) => Math.abs(x.w.r - w.r) < laid.tall * 0.8).length < 2))
        continue;
      const d = m[2]!.replace(/\D/g, '');
      // all the others have pence: these lost their point, or their pence
      const whole = d.length >= 4 && !/,\d{3}$/.test(m[2]!) ? `${m[1]}${d.slice(0, -2)}.${d.slice(-2)}` : w.text;
      const n = amountOf(whole.replace(/^[£$€₹]/, '')) ?? 0;
      const sure = whole !== w.text && addsUp([...cents.map((x) => x.n), n]).has(n);
      change.set(w, { ...w, text: whole, ...(sure ? {} : { mended: true as const }) });
    }
  if (change.size === 0) return laid;
  const lines = laid.lines.map((l) => {
    if (!l.cells.some((c) => c.words.some((w) => change.has(w)))) return l;
    const cells = l.cells.map((c) => {
      const ws = c.words.map((w) => change.get(w) ?? w);
      return { ...c, words: ws, text: ws.map((w) => w.text).join(' ') };
    });
    return { ...l, cells, text: cells.map((c) => c.text).join('   ') };
  });
  return { ...laid, lines, cells: lines.flatMap((l) => l.cells) };
}
