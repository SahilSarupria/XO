/** Papers for tests, made line by line: a PDF whose text is where it was put, and the same page as a picture, as a scanner gives it. */
import { encodeGrayPng, renderPageGray } from '@xo/compiler';

/** x and y in points from the top left of an A4 page. */
export type Put = readonly [x: number, y: number, text: string, size?: number];

const esc = (s: string) =>
  Buffer.from(
    s.replace(/[\\()]/g, (c) => `\\${c}`),
    'latin1',
  );
export function pdfOf(pages: readonly (readonly Put[])[]): Buffer {
  const parts: Buffer[] = [];
  const at: number[] = [];
  let n = 0;
  const add = (b: Buffer | string) => {
    const x = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    parts.push(x);
    n += x.length;
  };
  const obj = (k: number, body: string, stream?: Buffer) => {
    at[k] = n;
    add(`${k} 0 obj\n${body}\n`);
    if (stream !== undefined) add(Buffer.concat([Buffer.from('stream\n'), stream, Buffer.from('\nendstream\n')]));
    add('endobj\n');
  };
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  add('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  pages.forEach((puts, i) => {
    const s = Buffer.concat(
      puts.map(([x, y, text, size = 10]) =>
        Buffer.concat([Buffer.from(`BT /F ${size} Tf ${x} ${842 - y} Td (`), esc(text), Buffer.from(') Tj ET\n')]),
      ),
    );
    obj(
      4 + i * 2,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
    );
    obj(5 + i * 2, `<< /Length ${s.length} >>`, s);
  });
  const count = 4 + pages.length * 2;
  const start = n;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let k = 1; k < count; k++) add(`${String(at[k]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}
/** The first page as a scanner gives it: grey, with a little noise. */
export async function scanOf(pdf: Buffer): Promise<Buffer> {
  const g = await renderPageGray(new Uint8Array(pdf), 1, { dpi: 170 });
  if (g === undefined) throw new Error('no page engine');
  let seed = 7;
  const data = g.data.map((v) => {
    seed = (seed * 48271) % 2147483647;
    return Math.max(0, Math.min(255, v - 6 + (seed % 13) - 6));
  });
  return encodeGrayPng(g.width, g.height, data);
}

export const billPuts = (o: {
  readonly no: string;
  readonly day: string;
  readonly due: string;
  readonly total: string;
  readonly from?: string;
  readonly job?: string;
}): Put[] => [
  [40, 60, o.from ?? 'Harbour & Finch Ltd', 22],
  [40, 78, '12 Quay Street, Leith', 8],
  [40, 120, 'Bill to'],
  [40, 134, 'Kiln Street Studio'],
  [380, 120, 'Invoice number'],
  [490, 120, o.no],
  [380, 136, 'Invoice date'],
  [490, 136, o.day],
  [380, 152, 'Due date'],
  [490, 152, o.due],
  // a job number with nothing beside it that says so
  ...(o.job !== undefined ? ([[490, 176, o.job]] as Put[]) : []),
  [40, 210, 'Description'],
  [330, 210, 'Qty'],
  [490, 210, 'Amount'],
  [40, 228, 'Oak shelf'],
  [330, 228, '2'],
  [490, 228, '£40.00'],
  [40, 244, 'Brass hinge pair'],
  [330, 244, '3'],
  [490, 244, '£30.00'],
  [380, 290, 'Total due', 12],
  [490, 290, o.total, 12],
];
export const certificatePuts = (name: string, no: string): Put[] => [
  [200, 80, 'BRIGHTWATER TRAINING'],
  [140, 130, 'Certificate of Achievement', 24],
  [230, 170, 'This is to certify that'],
  [210, 200, name, 20],
  [220, 226, 'has successfully completed'],
  [190, 250, 'Emergency First Aid at Work', 14],
  [210, 290, 'Date of award: 3 October 2026'],
  [210, 308, 'Valid until 3 October 2029'],
  [210, 340, `Certificate no. ${no}`],
];
