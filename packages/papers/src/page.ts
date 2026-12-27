/**
 * ADR 0144 — a page as a person sees it: words into lines, lines into cells. Everything is measured in thousandths of the page's width, down
 * as well as across, and a page that lies a little askew (a scan, a photo) is straightened for reading; each word keeps the place it has on
 * the paper, which is what is shown.
 */
export interface Word {
  readonly text: string;
  /** Parts of the page, 0 to 1, from its top left. */
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly sure: number;
}
export interface Page {
  readonly page: number;
  readonly width: number;
  readonly height: number;
  readonly from: 'text' | 'picture';
  readonly words: readonly Word[];
}
export interface Paper {
  readonly pages: number;
  readonly read: readonly Page[];
}
/** Where something stands on the paper: parts of the page, 0 to 1. */
export interface Spot {
  readonly page: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A word straightened: where it is for reading, and its place on the paper. */
export interface Placed {
  readonly text: string;
  readonly l: number;
  readonly r: number;
  readonly t: number;
  readonly b: number;
  /** How large it is written; not known for a mark by itself. */
  readonly em?: number | undefined;
  readonly sure: number;
  readonly at: Word;
  /** Something was read into it that the picture does not plainly show. */
  readonly mended?: true;
}
/** Words that stand together, with a wide gap or the edge on either side. */
export interface Cell {
  readonly words: readonly Placed[];
  readonly text: string;
  readonly l: number;
  readonly r: number;
  readonly t: number;
  readonly b: number;
  /** How tall its letters are. */
  readonly tall: number;
  readonly page: number;
  readonly line: number;
}
export interface Line {
  readonly page: number;
  readonly cells: readonly Cell[];
  readonly text: string;
  readonly t: number;
  readonly b: number;
}
export interface Laid {
  readonly lines: readonly Line[];
  readonly cells: readonly Cell[];
  /** The usual height of a letter on this paper. */
  readonly tall: number;
  /** Down to where each page reaches, in the same measure. */
  readonly depth: readonly number[];
  readonly from: 'text' | 'picture';
}

const middle = (v: readonly number[]): number => {
  if (v.length === 0) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/** How much a line of the page falls from left to right, as it changes from the top to the bottom: a scan is turned, a photo leans. */
function slope(words: readonly Placed[], tall: number): { readonly a: number; readonly b: number } {
  const pairs: { y: number; m: number }[] = [];
  for (const w of words) {
    let next: Placed | undefined;
    for (const v of words)
      if (v !== w && v.l >= w.r - tall * 0.2 && v.l - w.r < tall * 2.5 && Math.abs((v.b + v.t - w.b - w.t) / 2) < tall * 0.6)
        if (next === undefined || v.l < next.l) next = v;
    if (next === undefined || next.r - w.l < tall * 3) continue;
    // letters that hang below the line move its foot, so the middle of the two feet and heads is taken
    const m = (next.t + next.b - w.t - w.b) / 2 / ((next.l + next.r - w.l - w.r) / 2);
    if (Math.abs(m) < 0.12) pairs.push({ y: (w.t + w.b) / 2, m });
  }
  if (pairs.length < 6) return { a: 0, b: 0 };
  const m0 = middle(pairs.map((p) => p.m));
  const good = pairs.filter((p) => Math.abs(p.m - m0) < 0.04);
  const half = [...good].sort((p, q) => p.y - q.y);
  const k = Math.floor(half.length / 3);
  if (k < 6) return { a: middle(good.map((p) => p.m)), b: 0 };
  const [top, low] = [half.slice(0, k), half.slice(-k)];
  const [y1, y2, m1, m2] = [
    middle(top.map((p) => p.y)),
    middle(low.map((p) => p.y)),
    middle(top.map((p) => p.m)),
    middle(low.map((p) => p.m)),
  ];
  const b = y2 - y1 > tall * 8 ? (m2 - m1) / (y2 - y1) : 0;
  return { a: m1 - b * y1, b };
}

const UP = /[\p{Lu}\dbdfhklit£$€₹()[\]{}/|&%@#!?ßåäöüéèêáàíìóòúù]/u;
const DOWN = /[gjpqyQçÇ()[\]{}/|,;@]/u;
/**
 * A word's own height depends on its letters: "you" hangs low and "Thank" stands high on the same line. Its letters say where the line runs
 * and how large it is written, which is what lines and headings go by.
 */
function level(text: string, t: number, b: number): { readonly t: number; readonly b: number; readonly em: number } | undefined {
  if (!/[\p{L}\p{N}]/u.test(text)) return undefined;
  const [up, down] = [UP.test(text), DOWN.test(text)];
  const em = (b - t) / ((up ? 0.72 : 0.5) + (down ? 0.2 : 0));
  const base = b - (down ? 0.2 * em : 0);
  return { t: base - 0.74 * em, b: base + 0.2 * em, em };
}

/** Marks a machine sees where a rule, a box or a fold is, and nothing a person would read. */
const SPECK = /^[|\\/_~=—–\-.,:;'"`‘’“”«»•·°*^¦\[\](){}<>]+$/;

export function lay(paper: Paper): Laid {
  const lines: Line[] = [];
  const depth: number[] = [];
  const heights: number[] = [];
  let from: 'text' | 'picture' = 'text';
  for (const p of paper.read) {
    const k = p.height / p.width;
    depth.push(1000 * k);
    if (p.from === 'picture') from = 'picture';
    const first = p.words
      .filter((w) => p.from === 'text' || (w.sure > 0.12 && !(SPECK.test(w.text) && !/^[-–—:]$/.test(w.text))))
      .map((w): Placed => {
        const [t, b] = [w.y0 * 1000 * k, w.y1 * 1000 * k];
        const e = level(w.text, t, b);
        return { text: w.text, l: w.x0 * 1000, r: w.x1 * 1000, t: e?.t ?? t, b: e?.b ?? b, em: e?.em, sure: w.sure, at: w };
      });
    if (first.length === 0) continue;
    const tall = middle(first.flatMap((w) => (w.em === undefined ? [] : [w.em]))) || 12;
    const s = slope(first, tall);
    const words = first.map((w): Placed => {
      const y = (w.t + w.b) / 2;
      const down = (s.a + s.b * y) * ((w.l + w.r) / 2 - 500);
      return { ...w, t: w.t - down, b: w.b - down };
    });
    heights.push(...words.flatMap((w) => (w.em === undefined ? [] : [w.em])));
    // a word belongs to the line it overlaps most
    const rows: { words: Placed[]; t: number; b: number }[] = [];
    for (const w of [...words].sort((a, b) => a.t + a.b - b.t - b.b)) {
      // a dash or a dot by itself is as tall as the line it stands on
      const [t, b] = w.em === undefined ? [(w.t + w.b) / 2 - tall * 0.3, (w.t + w.b) / 2 + tall * 0.3] : [w.t, w.b];
      const h = Math.max(b - t, 1);
      let best: (typeof rows)[number] | undefined;
      let most = 0;
      for (const row of rows.slice(-8)) {
        const o = (Math.min(row.b, b) - Math.max(row.t, t)) / Math.min(h, row.b - row.t);
        if (o > most) [best, most] = [row, o];
      }
      if (best !== undefined && most > 0.5) {
        best.words.push(w);
        // the line keeps its own height: one tall word does not join two lines
        const n = best.words.length;
        best.t += (t - best.t) / n;
        best.b += (b - best.b) / n;
      } else rows.push({ words: [w], t, b });
    }
    rows.sort((a, b) => a.t + a.b - b.t - b.b);
    for (const row of rows) {
      const ws = joined(
        row.words.sort((a, b) => a.l - b.l),
        tall,
        p.from === 'picture',
      );
      const cells: Cell[] = [];
      let now: Placed[] = [];
      const n = lines.length;
      const end = () => {
        if (now.length > 0) cells.push(cell(now, p.page, n));
        now = [];
      };
      for (const w of ws) {
        const before = now.at(-1);
        if (
          before !== undefined &&
          w.l - before.r > 0.95 * Math.max(Math.min(before.em ?? w.em ?? tall, w.em ?? before.em ?? tall), tall * 0.8)
        )
          end();
        now.push(w);
      }
      end();
      if (cells.length === 0) continue;
      lines.push({ page: p.page, cells, text: cells.map((c) => c.text).join('   '), t: row.t, b: row.b });
    }
  }
  return { lines, cells: lines.flatMap((l) => l.cells), tall: middle(heights) || 10, depth, from };
}
/** "£78 .79" and "£78 79": an amount the engine took apart at its point. */
function joined(ws: readonly Placed[], tall: number, picture: boolean): readonly Placed[] {
  if (!picture) return ws;
  const out: Placed[] = [];
  for (const w of ws) {
    const a = out.at(-1);
    const near = a !== undefined && w.l - a.r < 0.9 * Math.max(a.em ?? tall, tall * 0.8);
    const whole = a !== undefined && /^[£$€₹]?\d[\d,]*$/.test(a.text);
    if (near && whole && (/^[.,]\d{1,2}$/.test(w.text) || (/^\d{2}$/.test(w.text) && /^[£$€₹]/.test(a.text)))) {
      const point = /^[.,]/.test(w.text);
      out[out.length - 1] = {
        ...a,
        text: `${a.text}${point ? '' : '.'}${w.text}`,
        r: w.r,
        t: Math.min(a.t, w.t),
        b: Math.max(a.b, w.b),
        sure: Math.min(a.sure, w.sure),
        at: { ...a.at, x1: w.at.x1, y0: Math.min(a.at.y0, w.at.y0), y1: Math.max(a.at.y1, w.at.y1) },
        ...(point ? {} : { mended: true as const }),
      };
    } else out.push(w);
  }
  return out;
}
export function cell(words: readonly Placed[], page: number, line: number): Cell {
  return {
    words,
    text: words.map((w) => w.text).join(' '),
    l: Math.min(...words.map((w) => w.l)),
    r: Math.max(...words.map((w) => w.r)),
    t: Math.min(...words.map((w) => w.t)),
    b: Math.max(...words.map((w) => w.b)),
    tall: middle(words.flatMap((w) => (w.em === undefined ? [] : [w.em]))) || middle(words.map((w) => w.b - w.t)),
    page,
    line,
  };
}
/** The place of some words on the paper itself, as it lies. */
export function spotOf(words: readonly Placed[], page: number): Spot {
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return {
    page,
    x0: r(Math.min(...words.map((w) => w.at.x0))),
    y0: r(Math.min(...words.map((w) => w.at.y0))),
    x1: r(Math.max(...words.map((w) => w.at.x1))),
    y1: r(Math.max(...words.map((w) => w.at.y1))),
  };
}
/** The words of a cell that stand between two places in its text. */
export function between(c: Cell, from: number, to: number): readonly Placed[] {
  const out: Placed[] = [];
  let at = 0;
  for (const w of c.words) {
    const end = at + w.text.length;
    if (end > from && at < to) out.push(w);
    at = end + 1;
  }
  return out;
}
