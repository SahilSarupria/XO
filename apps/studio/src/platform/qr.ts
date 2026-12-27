/**
 * ADR 0147 — a link as a square to be scanned: put on a door, a table or a poster. Bytes, error correction M, versions 1 to 20, drawn here and
 * sent nowhere. (ISO/IEC 18004; every table below is from there.)
 */
/** For each version: codewords of correction in a block, blocks of the first kind, data in each, blocks of the second, data in each. */
const M: readonly (readonly [number, number, number, number, number])[] = [
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
  [30, 1, 50, 4, 51],
  [22, 6, 36, 2, 37],
  [22, 8, 37, 1, 38],
  [24, 4, 40, 5, 41],
  [24, 5, 41, 5, 42],
  [28, 7, 45, 3, 46],
  [28, 10, 46, 1, 47],
  [26, 9, 43, 4, 44],
  [26, 3, 44, 11, 45],
  [26, 3, 41, 13, 42],
];
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1;
}
const mul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function correction(data: readonly number[], n: number): number[] {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    g.forEach((c, k) => {
      next[k]! ^= c;
      next[k + 1]! ^= mul(c, EXP[i]!);
    });
    g = next;
  }
  const rest = [...data, ...new Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rest[i]!;
    if (f !== 0) for (let k = 0; k < g.length; k++) rest[i + k]! ^= mul(g[k]!, f);
  }
  return rest.slice(data.length);
}
const centres = (v: number): number[] => {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const last = v * 4 + 10;
  const step = v === 32 ? 26 : Math.ceil((last - 6) / (n - 1) / 2) * 2;
  return [6, ...Array.from({ length: n - 1 }, (_, i) => last - step * (n - 2 - i))];
};
/** Fifteen bits that say which correction and which mask, with their own correction. */
function formatBits(mask: number): number {
  const d = (0b00 << 3) | mask;
  let r = d << 10;
  for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
  return ((d << 10) | r) ^ 0x5412;
}
function versionBits(v: number): number {
  let r = v << 12;
  for (let i = 17; i >= 12; i--) if ((r >> i) & 1) r ^= 0x1f25 << (i - 12);
  return (v << 12) | r;
}
const MASKS: readonly ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];
function penalty(m: readonly (readonly boolean[])[]): number {
  const n = m.length;
  let p = 0;
  const at = (r: number, c: number, turned: boolean) => (turned ? m[c]![r]! : m[r]![c]!);
  for (const turned of [false, true])
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c <= n; c++) {
        if (c < n && at(r, c, turned) === at(r, c - 1, turned)) run++;
        else {
          if (run >= 5) p += run - 2;
          run = 1;
        }
      }
      for (let c = 0; c + 11 <= n; c++) {
        const s = Array.from({ length: 11 }, (_, k) => (at(r, c + k, turned) ? '1' : '0')).join('');
        if (s === '10111010000' || s === '00001011101') p += 40;
      }
    }
  let dark = 0;
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (m[r]![c]!) dark++;
      if (r + 1 < n && c + 1 < n && m[r]![c] === m[r]![c + 1] && m[r]![c] === m[r + 1]![c] && m[r]![c] === m[r + 1]![c + 1]) p += 3;
    }
  return p + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
}

/** The squares, row by row; nothing where the text is too long for one. */
export function qrOf(text: string): readonly (readonly boolean[])[] | undefined {
  const bytes = [...new TextEncoder().encode(text)];
  const room = (v: number) => {
    const [, a, b, c, d] = M[v - 1]!;
    return a * b + c * d;
  };
  let v = 1;
  while (v <= M.length && room(v) * 8 < 4 + (v < 10 ? 8 : 16) + bytes.length * 8) v++;
  if (v > M.length) return undefined;
  const bits: number[] = [];
  const put = (x: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  const total = room(v) * 8;
  put(0, Math.min(4, total - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((x, y) => (x << 1) | y, 0));
  for (let i = 0; data.length < room(v); i++) data.push(i % 2 === 0 ? 0xec : 0x11);
  const [ec, a, b, c, d] = M[v - 1]!;
  const blocks: { data: number[]; ec: number[] }[] = [];
  let from = 0;
  for (let i = 0; i < a + c; i++) {
    const n = i < a ? b : d;
    const part = data.slice(from, from + n);
    from += n;
    blocks.push({ data: part, ec: correction(part, ec) });
  }
  const words: number[] = [];
  for (let i = 0; i < Math.max(b, d); i++) for (const x of blocks) if (i < x.data.length) words.push(x.data[i]!);
  for (let i = 0; i < ec; i++) for (const x of blocks) words.push(x.ec[i]!);

  const n = v * 4 + 17;
  const m: (boolean | undefined)[][] = Array.from({ length: n }, () => new Array<boolean | undefined>(n).fill(undefined));
  const set = (r: number, k: number, on: boolean) => {
    if (r >= 0 && k >= 0 && r < n && k < n) m[r]![k] = on;
  };
  for (const [r0, c0] of [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ] as const)
    for (let r = -1; r <= 7; r++)
      for (let k = -1; k <= 7; k++) {
        const edge = Math.max(Math.abs(r - 3), Math.abs(k - 3));
        set(r0 + r, c0 + k, edge !== 4 && edge !== 2);
      }
  const mid = centres(v);
  for (const r of mid)
    for (const k of mid) {
      if ((r === 6 && (k === 6 || k === n - 7)) || (r === n - 7 && k === 6)) continue;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(r + y, k + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
    }
  for (let i = 8; i < n - 8; i++) {
    if (m[6]![i] === undefined) m[6]![i] = i % 2 === 0;
    if (m[i]![6] === undefined) m[i]![6] = i % 2 === 0;
  }
  m[n - 8]![8] = true;
  if (v >= 7) {
    const vb = versionBits(v);
    for (let i = 0; i < 18; i++) {
      const on = ((vb >> i) & 1) === 1;
      m[Math.floor(i / 3)]![(i % 3) + n - 11] = on;
      m[(i % 3) + n - 11]![Math.floor(i / 3)] = on;
    }
  }
  /** Where the format goes: written once the mask is chosen, and never by the data. */
  const format = (mask: number, on: (r: number, k: number, x: boolean) => void) => {
    const f = formatBits(mask);
    for (let i = 0; i < 15; i++) {
      const x = ((f >> i) & 1) === 1;
      if (i < 6) on(i, 8, x);
      else if (i < 8) on(i + 1, 8, x);
      else on(n - 15 + i, 8, x);
      if (i < 8) on(8, n - 1 - i, x);
      else if (i < 9) on(8, 7, x);
      else on(8, 14 - i, x);
    }
  };
  format(0, (r, k) => set(r, k, false));
  m[n - 8]![8] = true;
  const free = m.map((row) => row.map((x) => x === undefined));
  const stream = words.flatMap((w) => Array.from({ length: 8 }, (_, i) => (w >> (7 - i)) & 1));
  let at = 0;
  let up = true;
  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const k of [right, right - 1]) if (free[r]![k]) m[r]![k] = stream[at++] === 1;
    }
    up = !up;
  }
  let best: { p: number; m: boolean[][] } | undefined;
  MASKS.forEach((f, mask) => {
    const x = m.map((row, r) => row.map((on, k) => (free[r]![k] && f(r, k) ? !on : on === true)));
    format(mask, (r, k, on) => {
      x[r]![k] = on;
    });
    x[n - 8]![8] = true;
    const p = penalty(x);
    if (best === undefined || p < best.p) best = { p, m: x };
  });
  return best!.m;
}
