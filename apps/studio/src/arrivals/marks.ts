/**
 * ADR 0125 — marks. A line a person left out of a download is remembered by a mark of it, made here, so that XO never sees the line; and a
 * copy XO gave an assistant is known again by the mark it carries. SHA-256 written out, because a browser offers its own only on pages
 * served over https, and many run XO on an address of their own network.
 */
const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  let n = 0;
  for (let c = 2; n < 64; c++) {
    let prime = true;
    for (let i = 2; i * i <= c; i++) if (c % i === 0) prime = false;
    if (!prime) continue;
    if (n < 8) H0[n] = (c ** 0.5 % 1) * 2 ** 32;
    K[n++] = (Math.cbrt(c) % 1) * 2 ** 32;
  }
}
export function sha256(text: string): string {
  const m = new TextEncoder().encode(text);
  const len = ((m.length + 8) >> 6) + 1;
  const b = new Uint8Array(len * 64);
  b.set(m);
  b[m.length] = 0x80;
  const v = new DataView(b.buffer);
  v.setUint32(b.length - 8, Math.floor((m.length * 8) / 2 ** 32));
  v.setUint32(b.length - 4, (m.length * 8) >>> 0);
  const h = Uint32Array.from(H0);
  const w = new Uint32Array(64);
  const r = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < b.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const [x, y] = [w[i - 15]!, w[i - 2]!];
      w[i] = w[i - 16]! + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + w[i - 7]! + (r(y, 17) ^ r(y, 19) ^ (y >>> 10));
    }
    let [A, B, C, D, E, F, G, H] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t = (H + (r(E, 6) ^ r(E, 11) ^ r(E, 25)) + ((E & F) ^ (~E & G)) + K[i]! + w[i]!) | 0;
      const u = ((r(A, 2) ^ r(A, 13) ^ r(A, 22)) + ((A & B) ^ (A & C) ^ (B & C))) | 0;
      [H, G, F, E, D, C, B, A] = [G, F, E, (D + t) | 0, C, B, A, (t + u) | 0];
    }
    [A, B, C, D, E, F, G, H].forEach((x, i) => (h[i] = h[i]! + x));
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}
const words = (s: string) =>
  (
    s
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+(?:[.:/-][\p{L}\p{N}]+)*/gu) ?? []
  ).join(' ');
/** The same line in another case or with other punctuation has the same mark; with another salt it has another. */
export const markOfLine = (salt: string, text: string): string => sha256(`${salt}\n${words(text)}`).slice(0, 8);
/** The same two sentences, but for case and punctuation: what the team remembers already. */
export const sameWords = (a: string, b: string): boolean => words(a) === words(b);
export const newSalt = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** As the server makes it (`team-memory/file.ts`): the same words, the same mark. */
export const markOfHowTo = (when: string, body: string): string =>
  sha256(`${when.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1024).trim()}\n${body.replace(/\r\n?/g, '\n').trim()}`).slice(
    0,
    12,
  );
