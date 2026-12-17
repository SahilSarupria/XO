/**
 * K14 — the rich text Outlook keeps a message's body in, when it keeps no other: the compressed RTF of a .msg or a winmail.dat
 * (MS-OXRTFCP), and the text inside it. An RTF body that carries an HTML message (MS-OXRTFEX, `\fromhtml1`) gives back that HTML;
 * any other gives its plain text. Dependency-free and bounded: the declared size is checked against a limit before anything is
 * written, and a stream that ends early or points outside what was written is refused.
 */

export class RtfError extends Error {}

export const RTF_LIMITS = { maxBytes: 32 * 1024 * 1024, maxDepth: 200 } as const;

// the dictionary every compressed RTF stream starts from (MS-OXRTFCP 2.1.3.1.1)
const PREBUF =
  '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';
const LZFU = 0x75465a4c;
const MELA = 0x414c454d;

/** The RTF in a compressed RTF stream (PR_RTF_COMPRESSED). */
export function decompressRtf(stream: Uint8Array, limits: typeof RTF_LIMITS = RTF_LIMITS): Buffer {
  const buf = Buffer.from(stream.buffer, stream.byteOffset, stream.byteLength);
  if (buf.length < 16) throw new RtfError('the compressed RTF is shorter than its header');
  const compSize = buf.readUInt32LE(0);
  const rawSize = buf.readUInt32LE(4);
  const type = buf.readUInt32LE(8);
  if (rawSize > limits.maxBytes) throw new RtfError(`the RTF is larger than ${limits.maxBytes} bytes`);
  const end = Math.min(buf.length, 4 + compSize);
  if (type === MELA) return Buffer.from(buf.subarray(16, Math.min(end, 16 + rawSize)));
  if (type !== LZFU) throw new RtfError('the compressed RTF has an unknown compression type');
  const dict = Buffer.alloc(4096);
  dict.write(PREBUF, 0, 'latin1');
  let write = PREBUF.length;
  const out = Buffer.alloc(rawSize);
  let n = 0;
  let at = 16;
  while (at < end) {
    const control = buf[at++]!;
    for (let bit = 0; bit < 8; bit++) {
      if (at >= end) break;
      if ((control & (1 << bit)) === 0) {
        if (n >= rawSize) return out;
        const b = buf[at++]!;
        out[n++] = b;
        dict[write] = b;
        write = (write + 1) % 4096;
        continue;
      }
      if (at + 1 >= end) throw new RtfError('the compressed RTF ends inside a reference');
      const ref = buf.readUInt16BE(at);
      at += 2;
      const offset = ref >> 4;
      const length = (ref & 0xf) + 2;
      if (offset === write) return out.subarray(0, n);
      for (let i = 0; i < length; i++) {
        if (n >= rawSize) return out;
        const b = dict[(offset + i) % 4096]!;
        out[n++] = b;
        dict[write] = b;
        write = (write + 1) % 4096;
      }
    }
  }
  return out.subarray(0, n);
}

/** The Windows code pages an RTF or a message may declare, as the platform's decoder names them. */
export function codepageLabel(cp: number | undefined): string {
  switch (cp) {
    case undefined:
      return 'windows-1252';
    case 65001:
      return 'utf-8';
    case 1200:
      return 'utf-16le';
    case 20127:
      return 'us-ascii';
    case 28591:
      return 'iso-8859-1';
    case 932:
      return 'shift_jis';
    case 936:
      return 'gbk';
    case 949:
      return 'euc-kr';
    case 950:
      return 'big5';
    case 874:
      return 'windows-874';
    case 51932:
      return 'euc-jp';
    case 50220:
    case 50221:
    case 50222:
      return 'iso-2022-jp';
    default:
      return cp >= 1250 && cp <= 1258 ? `windows-${cp}` : cp >= 28592 && cp <= 28606 ? `iso-8859-${cp - 28590}` : 'windows-1252';
  }
}

function decoderFor(cp: number | undefined): { decode(input: Uint8Array): string } {
  try {
    return new TextDecoder(codepageLabel(cp));
  } catch {
    return new TextDecoder('windows-1252');
  }
}

// destinations whose text is not the document's text
const SKIP = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'footer',
  'headerl',
  'headerr',
  'headerf',
  'footerl',
  'footerr',
  'footerf',
  'listtable',
  'listoverridetable',
  'rsidtbl',
  'generator',
  'themedata',
  'colorschememapping',
  'datastore',
  'latentstyles',
  'xmlnstbl',
  'filetbl',
  'revtbl',
  'pgdsctbl',
  'fldinst',
  'bkmkstart',
  'bkmkend',
]);
const SYMBOLS: Readonly<Record<string, string>> = {
  emdash: '\u2014',
  endash: '\u2013',
  bullet: '\u2022',
  lquote: '\u2018',
  rquote: '\u2019',
  ldblquote: '\u201c',
  rdblquote: '\u201d',
  emspace: '\u2003',
  enspace: '\u2002',
};

/**
 * The text of an RTF document. When it carries an HTML message (`\fromhtml1`), `html` is that HTML (and `text` is empty): the
 * caller reduces it to text the way it reduces any HTML body.
 */
export function rtfToText(rtf: Uint8Array, limits: typeof RTF_LIMITS = RTF_LIMITS): { readonly text: string; readonly html?: string } {
  const src = Buffer.from(rtf.buffer, rtf.byteOffset, rtf.byteLength);
  if (src.length > limits.maxBytes) throw new RtfError(`the RTF is larger than ${limits.maxBytes} bytes`);
  const s = src.toString('latin1');
  if (!s.startsWith('{\\rtf')) throw new RtfError('it is not RTF (no {\\rtf header)');
  const fromHtml = /\\fromhtml1/.test(s.slice(0, 4096));
  const declared = /\\ansicpg(\d+)/.exec(s.slice(0, 4096))?.[1];
  let decoder = decoderFor(declared !== undefined ? Number(declared) : undefined);
  interface State {
    skip: boolean;
    htmltag: boolean;
    htmlrtf: boolean;
    uc: number;
  }
  const stack: State[] = [];
  let st: State = { skip: false, htmltag: false, htmlrtf: false, uc: 1 };
  let out = '';
  let pending: number[] = [];
  let skipChars = 0;
  // a group's first control word decides whether it is a destination to skip
  let groupStart = false;
  let starred = false;
  const flush = () => {
    if (pending.length > 0) {
      out += decoder.decode(Buffer.from(pending));
      pending = [];
    }
  };
  // text is kept when it is the document's: in an HTML-carrying RTF, only what is inside \*\htmltag or outside \htmlrtf runs
  const keeping = () => !st.skip && (!fromHtml || st.htmltag || !st.htmlrtf);
  const emit = (t: string) => {
    if (!keeping()) return;
    flush();
    out += t;
  };
  const emitByte = (b: number) => {
    if (!keeping()) return;
    pending.push(b);
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === '{') {
      if (stack.length >= limits.maxDepth) throw new RtfError(`its groups are nested more than ${limits.maxDepth} deep`);
      stack.push(st);
      st = { ...st, htmltag: st.htmltag };
      groupStart = true;
      starred = false;
      i++;
      continue;
    }
    if (c === '}') {
      flush();
      st = stack.pop() ?? st;
      groupStart = false;
      i++;
      continue;
    }
    if (c === '\\') {
      const next = s[i + 1];
      if (next === undefined) break;
      if (next === "'") {
        const hex = s.slice(i + 2, i + 4);
        i += 4;
        if (skipChars > 0) {
          skipChars--;
          continue;
        }
        if (/^[0-9a-fA-F]{2}$/.test(hex)) emitByte(parseInt(hex, 16));
        continue;
      }
      if (next === '*') {
        starred = true;
        i += 2;
        continue;
      }
      if (!/[a-zA-Z]/.test(next)) {
        i += 2;
        if (next === '\\' || next === '{' || next === '}') emit(next);
        else if (next === '~') emit('\u00a0');
        else if (next === '_') emit('-');
        else if (next === '\n' || next === '\r') emit('\n');
        groupStart = false;
        continue;
      }
      const m = /^\\([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(s.slice(i, i + 48));
      if (m === null) {
        i++;
        continue;
      }
      i += m[0].length;
      const word = m[1]!;
      const arg = m[2] !== undefined ? Number(m[2]) : undefined;
      const first = groupStart;
      groupStart = false;
      if (first && (SKIP.has(word) || (starred && !(fromHtml && word === 'htmltag')))) {
        st.skip = true;
        continue;
      }
      if (word === 'htmltag' && fromHtml) {
        st.htmltag = true;
        continue;
      }
      switch (word) {
        case 'par':
        case 'line':
          if (!fromHtml || st.htmltag || !st.htmlrtf) emit(fromHtml ? '\r\n' : '\n');
          break;
        case 'tab':
          emit('\t');
          break;
        case 'htmlrtf':
          st.htmlrtf = arg !== 0;
          break;
        case 'uc':
          st.uc = Math.max(0, arg ?? 1);
          break;
        case 'u': {
          let code = arg ?? 0;
          if (code < 0) code += 65536;
          emit(String.fromCharCode(code));
          skipChars = st.uc;
          break;
        }
        case 'ansicpg':
          flush();
          decoder = decoderFor(arg);
          break;
        default:
          if (SYMBOLS[word] !== undefined) emit(SYMBOLS[word]!);
      }
      continue;
    }
    if (c === '\r' || c === '\n') {
      i++;
      continue;
    }
    groupStart = false;
    if (skipChars > 0) {
      skipChars--;
      i++;
      continue;
    }
    emitByte(c.charCodeAt(0));
    i++;
  }
  flush();
  out = out.replace(/\u0000/g, '');
  if (fromHtml) return { text: '', html: out };
  return {
    text: out
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  };
}
