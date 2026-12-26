/** ADR 0125 — a .zip made in the browser, its files as they are: what assistants ask a skill to be handed over in. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (b: Uint8Array): number => {
  let c = 0xffffffff;
  for (const x of b) c = TABLE[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
export function makeZip(files: readonly { readonly path: string; readonly text: string }[], at = new Date()): Uint8Array {
  const [day, time] = [
    ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
    (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
  ];
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const [name, data] = [new TextEncoder().encode(f.path), new TextEncoder().encode(f.text)];
    const sum = crc(data);
    // what both the entry and its line in the index say; names are UTF-8, nothing is packed
    const about = (v: DataView, o: number) => {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x0800, true);
      v.setUint16(o + 4, 0, true);
      v.setUint16(o + 6, time, true);
      v.setUint16(o + 8, day, true);
      v.setUint32(o + 10, sum, true);
      v.setUint32(o + 14, data.length, true);
      v.setUint32(o + 18, data.length, true);
      v.setUint16(o + 22, name.length, true);
    };
    const head = new Uint8Array(30 + name.length);
    const h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true);
    about(h, 4);
    head.set(name, 30);
    const line = new Uint8Array(46 + name.length);
    const l = new DataView(line.buffer);
    l.setUint32(0, 0x02014b50, true);
    l.setUint16(4, 20, true);
    about(l, 6);
    l.setUint32(42, offset, true);
    line.set(name, 46);
    parts.push(head, data);
    index.push(line);
    offset += head.length + data.length;
  }
  const size = index.reduce((n, x) => n + x.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, size, true);
  e.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let o = 0;
  for (const p of [...parts, ...index, end]) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
