/**
 * ADR 0144 — a photo or scan made fit to read: the light evened out and the ruled lines of tables and boxes taken away, which the engine
 * otherwise takes for pictures and leaves out with all that stands between them. Letters are not touched.
 */
import type { GrayImage } from './adapters/png.js';

/** The paper's own brightness, part by part; everything is then held against it, so that a shadow is not ink. */
function even(img: GrayImage): Uint8Array {
  const { width: W, height: H, data } = img;
  const B = Math.max(16, Math.round(Math.max(W, H) / 64));
  const cw = Math.ceil(W / B);
  const ch = Math.ceil(H / B);
  const light = new Float32Array(cw * ch);
  const hist = new Uint32Array(256);
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      hist.fill(0);
      let n = 0;
      for (let y = cy * B; y < Math.min(H, (cy + 1) * B); y += 2)
        for (let x = cx * B; x < Math.min(W, (cx + 1) * B); x += 2) {
          hist[data[y * W + x]!]!++;
          n++;
        }
      // the bright part of a block is paper, unless the block is all ink
      let k = 0;
      let v = 255;
      while (v > 0 && (k += hist[v]!) < n * 0.2) v--;
      light[cy * cw + cx] = v;
    }
  // a block of dark ground (a band of colour) keeps its own light; between blocks it changes gently
  const smooth = new Float32Array(light.length);
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [x, y] = [cx + dx, cy + dy];
          if (x < 0 || y < 0 || x >= cw || y >= ch) continue;
          s += light[y * cw + x]!;
          n++;
        }
      smooth[cy * cw + cx] = Math.max(light[cy * cw + cx]! * 0.6, s / n);
    }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, Math.min(ch - 1.001, y / B - 0.5));
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const y1 = Math.min(ch - 1, y0 + 1);
    for (let x = 0; x < W; x++) {
      const fx = Math.max(0, Math.min(cw - 1.001, x / B - 0.5));
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const x1 = Math.min(cw - 1, x0 + 1);
      const l =
        (smooth[y0 * cw + x0]! * (1 - tx) + smooth[y0 * cw + x1]! * tx) * (1 - ty) +
        (smooth[y1 * cw + x0]! * (1 - tx) + smooth[y1 * cw + x1]! * tx) * ty;
      const v = (data[y * W + x]! * 245) / Math.max(l, 40);
      out[y * W + x] = v > 255 ? 255 : v;
    }
  }
  return out;
}

/**
 * Long thin strokes across and down, followed step by step, so that one that lies a little askew is still one. A letter's own strokes are
 * far shorter, however large it is written, and a filled block is not thin.
 */
function unruled(d: Uint8Array, W: number, H: number): Uint8Array {
  const out = Uint8Array.from(d);
  const thick = Math.max(6, Math.round(Math.max(W, H) / 300));
  const strokes = (n: number, m: number, at: (along: number, across: number) => number, least: number) => {
    const dark = (a: number, c: number) => c >= 0 && c < m && a >= 0 && a < n && d[at(a, c)]! < 175;
    const seen = new Uint8Array(n * m);
    for (let c = 0; c < m; c++)
      for (let a = 0; a < n; a++) {
        if (seen[c * n + a] === 1 || !dark(a, c) || dark(a - 1, c)) continue;
        const path: number[] = [];
        let k = c;
        let e = a;
        while (e < n) {
          const next = dark(e, k) ? k : dark(e, k - 1) ? k - 1 : dark(e, k + 1) ? k + 1 : dark(e + 1, k) ? k : -1;
          if (next < 0 || Math.abs(next - c) > 6 + (e - a) * 0.06) break;
          k = next;
          path.push(k);
          seen[k * n + e] = 1;
          e++;
        }
        if (path.length < least) continue;
        const spans = path.map((q, i) => {
          let up = q;
          while (q - up <= thick && dark(a + i, up - 1)) up--;
          let down = q;
          while (down - q <= thick && dark(a + i, down + 1)) down++;
          return [up, down] as const;
        });
        const thin = spans.filter(([up, down]) => down - up < thick).length;
        if (thin < spans.length * 0.7) continue;
        spans.forEach(([up, down], i) => {
          if (down - up >= thick) return;
          for (let q = Math.max(0, up - 1); q <= Math.min(m - 1, down + 1); q++) out[at(a + i, q)] = 255;
        });
      }
  };
  strokes(W, H, (a, c) => c * W + a, Math.max(80, Math.round(W / 20)));
  strokes(H, W, (a, c) => a * W + c, Math.max(80, Math.round(W / 20)));
  return out;
}

export function cleanPicture(img: GrayImage): GrayImage {
  const lit = even(img);
  return { width: img.width, height: img.height, data: unruled(lit, img.width, img.height) };
}

/**
 * A JPEG as a PDF of one page, turned as the photo says it should be seen, so that the engine that draws pages gives its pixels too: no other
 * decoder is needed for it.
 */
export function jpegAsPdf(jpeg: Uint8Array, width: number, height: number, turn: number, colours: 1 | 3 | 4): Uint8Array {
  const rotate = { 3: 180, 6: 90, 8: 270 }[turn] ?? 0;
  const parts: Buffer[] = [];
  const at: number[] = [];
  let n = 0;
  const add = (b: Buffer | string) => {
    const x = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    parts.push(x);
    n += x.length;
  };
  const obj = (k: number, body: string, stream?: Uint8Array) => {
    at[k] = n;
    add(`${k} 0 obj\n${body}\n`);
    if (stream !== undefined) {
      add('stream\n');
      add(Buffer.from(stream.buffer, stream.byteOffset, stream.byteLength));
      add('\nendstream\n');
    }
    add('endobj\n');
  };
  const draw = Buffer.from(`q ${width} 0 0 ${height} 0 0 cm /I Do Q`, 'latin1');
  add('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotate} /Resources << /XObject << /I 5 0 R >> >> /Contents 4 0 R >>`,
  );
  obj(4, `<< /Length ${draw.length} >>`, draw);
  obj(
    5,
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${colours === 1 ? 'DeviceGray' : colours === 4 ? 'DeviceCMYK' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
    jpeg,
  );
  const start = n;
  add(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((k) => `${String(at[k]).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}
/** How many colours a JPEG has, from its frame header. */
export function jpegColours(b: Uint8Array): 1 | 3 | 4 {
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b[i + 9] === 1 ? 1 : b[i + 9] === 4 ? 4 : 3;
    i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
  }
  return 3;
}
