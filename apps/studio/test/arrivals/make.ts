/** Downloads as the makers build them, for tests: a .zip with an entry for each file. */
import { deflateRawSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
export function zip(files: Readonly<Record<string, string | Buffer>>): Buffer {
  const [parts, dir]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const [n, raw] = [Buffer.from(name), Buffer.from(content as string)];
    const packed = deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc(raw), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc(raw), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(at, 42);
    parts.push(local, n, packed);
    dir.push(central, n);
    at += 30 + n.length + packed.length;
  }
  const d = Buffer.concat(dir);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(d.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}
export const fileOf = (name: string, content: string | Buffer): File => new File([new Uint8Array(Buffer.from(content as string))], name);

export const claudeChat = (
  at: string,
  text: string,
  files: readonly string[] = [],
  more: readonly { at: string; text: string }[] = [],
) => ({
  uuid: `c-${at}-${text.length}`,
  name: text.slice(0, 20),
  created_at: at,
  updated_at: at,
  account: { uuid: 'a-1' },
  chat_messages: [{ at, text, files }, ...more.map((m) => ({ ...m, files: [] as string[] }))].flatMap((m, i) => [
    {
      uuid: `m${i}`,
      sender: 'human',
      text: m.text,
      content: [{ type: 'text', text: m.text }],
      created_at: m.at,
      attachments: m.files.map((f) => ({ file_name: f, file_type: 'text/csv', file_size: 10 })),
      files: [],
    },
    {
      uuid: `r${i}`,
      sender: 'assistant',
      text: 'Here it is.',
      content: [{ type: 'text', text: 'Here it is.' }],
      created_at: m.at,
      attachments: [],
      files: [],
    },
  ]),
});
