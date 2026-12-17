/**
 * K14 — Outlook's own message file (.msg, MS-OXMSG): a compound file whose streams are the message's MAPI properties, its
 * recipients and its attachments, an attached message being a message of its own. It is read into the same email every other path
 * reads: `msgToEml` writes it out as an RFC 5322 message (the envelope, the body as text and HTML, every attachment with its name,
 * type and content id, an attached message as a nested message), so parsing, attachment opening, limits and evidence are exactly
 * those of an .eml.
 *
 * The body is the message's plain text when it has one, else its HTML, else the text or HTML its compressed RTF carries.
 * Message text is data, never instructions (trust boundary T2).
 */
import { randomBytes } from 'node:crypto';
import { cfbChild, readCfb, type CfbEntry, type CfbFile, CfbError } from './cfb.js';
import { codepageLabel, decompressRtf, rtfToText } from './rtf.js';

export class MsgError extends Error {}

export const MSG_LIMITS = { maxAttachments: 500, maxRecipients: 5000, maxDepth: 5 } as const;

export interface OutlookAttachment {
  readonly filename?: string;
  readonly contentType?: string;
  readonly contentId?: string;
  readonly hidden: boolean;
  /** The file's bytes; absent for an attached message (see `message`) or an embedded OLE object. */
  readonly data?: Buffer;
  readonly message?: OutlookMessage;
}

export interface OutlookMessage {
  readonly messageClass?: string;
  readonly subject?: string;
  readonly from?: { readonly name?: string; readonly address?: string };
  readonly to: readonly { readonly name?: string; readonly address?: string }[];
  readonly cc: readonly { readonly name?: string; readonly address?: string }[];
  readonly date?: Date;
  readonly messageId?: string;
  readonly body?: string;
  readonly html?: string;
  /** Where the body came from. */
  readonly bodyFrom: 'text' | 'html' | 'rtf' | 'none';
  readonly attachments: readonly OutlookAttachment[];
  /** What could not be read, in words. */
  readonly findings: readonly string[];
}

// property ids (MS-OXPROPS)
const P = {
  MESSAGE_CLASS: 0x001a,
  SUBJECT: 0x0037,
  CLIENT_SUBMIT_TIME: 0x0039,
  SENT_REPRESENTING_NAME: 0x0042,
  SENT_REPRESENTING_EMAIL: 0x0065,
  TRANSPORT_HEADERS: 0x007d,
  RECIPIENT_TYPE: 0x0c15,
  SENDER_NAME: 0x0c1a,
  SENDER_EMAIL: 0x0c1f,
  DISPLAY_CC: 0x0e03,
  DISPLAY_TO: 0x0e04,
  DELIVERY_TIME: 0x0e06,
  BODY: 0x1000,
  RTF_COMPRESSED: 0x1009,
  HTML: 0x1013,
  INTERNET_MESSAGE_ID: 0x1035,
  DISPLAY_NAME: 0x3001,
  EMAIL_ADDRESS: 0x3003,
  ATTACH_DATA: 0x3701,
  ATTACH_FILENAME: 0x3704,
  ATTACH_METHOD: 0x3705,
  ATTACH_LONG_FILENAME: 0x3707,
  ATTACH_MIME_TAG: 0x370e,
  ATTACH_CONTENT_ID: 0x3712,
  SMTP_ADDRESS: 0x39fe,
  INTERNET_CPID: 0x3fde,
  MESSAGE_LOCALE_ID: 0x3ff1,
  MESSAGE_CODEPAGE: 0x3ffd,
  SENDER_SMTP: 0x5d01,
  SENT_REPRESENTING_SMTP: 0x5d02,
  ATTACHMENT_HIDDEN: 0x7ffe,
} as const;
const PT = { LONG: 0x0003, BOOLEAN: 0x000b, OBJECT: 0x000d, STRING8: 0x001e, UNICODE: 0x001f, SYSTIME: 0x0040, BINARY: 0x0102 } as const;

/** One storage's properties: the variable ones as streams, the fixed ones in its property stream. */
class Props {
  private readonly fixed = new Map<number, { type: number; value: Buffer }>();
  constructor(
    private readonly f: CfbFile,
    private readonly storage: CfbEntry,
    headerSize: number,
    private readonly codepage: () => number | undefined,
  ) {
    const ps = cfbChild(storage, '__properties_version1.0');
    if (ps === undefined) return;
    const b = f.read(ps);
    for (let at = headerSize; at + 16 <= b.length; at += 16) {
      const type = b.readUInt16LE(at);
      const id = b.readUInt16LE(at + 2);
      this.fixed.set(id, { type, value: b.subarray(at + 8, at + 16) });
    }
  }
  private stream(id: number, type: number): CfbEntry | undefined {
    const name = `__substg1.0_${id.toString(16).toUpperCase().padStart(4, '0')}${type.toString(16).toUpperCase().padStart(4, '0')}`;
    return cfbChild(this.storage, name);
  }
  string(id: number): string | undefined {
    const u = this.stream(id, PT.UNICODE);
    if (u !== undefined)
      return this.f
        .read(u)
        .toString('utf16le')
        .replace(/\u0000/g, '');
    const a = this.stream(id, PT.STRING8);
    if (a === undefined) return undefined;
    const bytes = this.f.read(a);
    try {
      return new TextDecoder(codepageLabel(this.codepage())).decode(bytes).replace(/\u0000/g, '');
    } catch {
      return new TextDecoder('windows-1252').decode(bytes).replace(/\u0000/g, '');
    }
  }
  binary(id: number): Buffer | undefined {
    const b = this.stream(id, PT.BINARY);
    return b === undefined ? undefined : this.f.read(b);
  }
  object(id: number): CfbEntry | undefined {
    const o = this.stream(id, PT.OBJECT);
    return o?.kind === 'storage' ? o : undefined;
  }
  long(id: number): number | undefined {
    const v = this.fixed.get(id);
    return v !== undefined && (v.type === PT.LONG || v.type === PT.BOOLEAN) ? v.value.readInt32LE(0) : undefined;
  }
  time(id: number): Date | undefined {
    const v = this.fixed.get(id);
    if (v === undefined || v.type !== PT.SYSTIME) return undefined;
    const ticks = v.value.readBigUInt64LE(0);
    if (ticks === 0n) return undefined;
    const ms = Number(ticks / 10_000n) - 11_644_473_600_000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
}

const ANSI_CODEPAGES = new Set([874, 932, 936, 949, 950, 1250, 1251, 1252, 1253, 1254, 1255, 1256, 1257, 1258, 65001]);

/** The Windows (ANSI) code page of a locale id, by its language; undefined for one written in Windows-1252 or unknown. */
export function ansiCodepageOf(lcid: number | undefined): number | undefined {
  if (lcid === undefined || lcid <= 0) return undefined;
  const lang = lcid & 0x3ff;
  if (lang === 0x04) return lcid === 0x0404 || lcid === 0x0c04 || lcid === 0x1404 ? 950 : 936;
  if (lang === 0x1a) return [0x0c1a, 0x1c1a, 0x201a].includes(lcid) ? 1251 : 1250;
  const byLang: Readonly<Record<number, number>> = {
    0x11: 932,
    0x12: 949,
    0x1e: 874,
    0x19: 1251,
    0x22: 1251,
    0x02: 1251,
    0x23: 1251,
    0x2f: 1251,
    0x05: 1250,
    0x15: 1250,
    0x0e: 1250,
    0x1b: 1250,
    0x24: 1250,
    0x18: 1250,
    0x1c: 1250,
    0x08: 1253,
    0x1f: 1254,
    0x2c: 1254,
    0x0d: 1255,
    0x01: 1256,
    0x29: 1256,
    0x20: 1256,
    0x25: 1257,
    0x26: 1257,
    0x27: 1257,
    0x2a: 1258,
  };
  return byLang[lang];
}

/** A storage's children whose names start with a prefix, in their numbered order. */
const numbered = (s: CfbEntry, prefix: string): CfbEntry[] =>
  s.children
    .filter((c) => c.kind === 'storage' && c.name.toUpperCase().startsWith(prefix.toUpperCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

/** An address as written: an SMTP address, never an Exchange distinguished name. */
const smtp = (...candidates: (string | undefined)[]): string | undefined =>
  candidates.map((c) => c?.trim()).find((c) => c !== undefined && /^[^\s@<>]+@[^\s@<>]+$/.test(c));

/** Reads an Outlook message file. */
export function readMsg(bytes: Uint8Array): OutlookMessage {
  let f: CfbFile;
  try {
    f = readCfb(bytes);
  } catch (e) {
    throw new MsgError(e instanceof CfbError ? e.message : (e as Error).message);
  }
  if (cfbChild(f.root, '__properties_version1.0') === undefined)
    throw new MsgError('it is a compound file but not an Outlook message (no message properties)');
  return readMessage(f, f.root, 32, 0);
}

function readMessage(f: CfbFile, storage: CfbEntry, headerSize: number, depth: number): OutlookMessage {
  if (depth > MSG_LIMITS.maxDepth) throw new MsgError(`its attached messages are nested more than ${MSG_LIMITS.maxDepth} deep`);
  const findings: string[] = [];
  let cp: number | undefined;
  const props = new Props(f, storage, headerSize, () => cp);
  // 8-bit strings are in the message's code page: declared, else the Windows code page of its locale, else its internet code page
  // when that is a Windows one (a Japanese message declares ISO-2022-JP for the internet and keeps Shift-JIS inside)
  const internet = props.long(P.INTERNET_CPID);
  cp =
    props.long(P.MESSAGE_CODEPAGE) ??
    ansiCodepageOf(props.long(P.MESSAGE_LOCALE_ID)) ??
    (internet !== undefined && ANSI_CODEPAGES.has(internet) ? internet : undefined);

  // recipients: To and Cc with their SMTP addresses, from the recipient storages; the display lines when there are none
  const to: { name?: string; address?: string }[] = [];
  const cc: { name?: string; address?: string }[] = [];
  const recips = numbered(storage, '__recip_version1.0_');
  if (recips.length > MSG_LIMITS.maxRecipients) throw new MsgError(`it has more than ${MSG_LIMITS.maxRecipients} recipients`);
  for (const r of recips) {
    const rp = new Props(f, r, 8, () => cp);
    const name = rp.string(P.DISPLAY_NAME);
    const address = smtp(rp.string(P.SMTP_ADDRESS), rp.string(P.EMAIL_ADDRESS));
    const who = { ...(name !== undefined ? { name } : {}), ...(address !== undefined ? { address } : {}) };
    const kind = rp.long(P.RECIPIENT_TYPE) ?? 1;
    if (kind === 1) to.push(who);
    else if (kind === 2) cc.push(who);
  }
  if (to.length === 0)
    for (const n of (props.string(P.DISPLAY_TO) ?? '')
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean))
      to.push({ name: n });
  if (cc.length === 0)
    for (const n of (props.string(P.DISPLAY_CC) ?? '')
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean))
      cc.push({ name: n });

  // the transport headers of a received message hold its original Message-ID and Date when the properties do not
  const headers = props.string(P.TRANSPORT_HEADERS);
  const fromHeaders = (name: string) =>
    headers === undefined
      ? undefined
      : new RegExp(`^${name}:[ \\t]*(.*(?:\\r?\\n[ \\t].*)*)`, 'im')
          .exec(headers)?.[1]
          ?.replace(/\r?\n[ \t]+/g, ' ')
          .trim();

  const fromName = props.string(P.SENDER_NAME) ?? props.string(P.SENT_REPRESENTING_NAME);
  const fromAddress = smtp(
    props.string(P.SENDER_SMTP),
    props.string(P.SENT_REPRESENTING_SMTP),
    props.string(P.SENDER_EMAIL),
    props.string(P.SENT_REPRESENTING_EMAIL),
  );
  const subject = props.string(P.SUBJECT);
  const date = props.time(P.CLIENT_SUBMIT_TIME) ?? props.time(P.DELIVERY_TIME) ?? parseDate(fromHeaders('date'));
  const messageId = props.string(P.INTERNET_MESSAGE_ID) ?? fromHeaders('message-id');

  // the body: plain text, else HTML, else what the compressed RTF holds
  let body = props.string(P.BODY);
  const htmlBin = props.binary(P.HTML);
  let html: string | undefined = htmlBin !== undefined ? decodeHtml(htmlBin, cp) : props.string(P.HTML);
  let bodyFrom: OutlookMessage['bodyFrom'] = body !== undefined && body.trim() !== '' ? 'text' : html !== undefined ? 'html' : 'none';
  if (bodyFrom === 'none') {
    const rtf = props.binary(P.RTF_COMPRESSED);
    if (rtf !== undefined)
      try {
        const r = rtfToText(decompressRtf(rtf));
        if (r.html !== undefined) html = r.html;
        else body = r.text;
        bodyFrom = 'rtf';
      } catch (e) {
        findings.push(`its rich-text body could not be read: ${(e as Error).message}`);
      }
  }

  const attachments: OutlookAttachment[] = [];
  const stores = numbered(storage, '__attach_version1.0_');
  if (stores.length > MSG_LIMITS.maxAttachments) throw new MsgError(`it has more than ${MSG_LIMITS.maxAttachments} attachments`);
  for (const a of stores) {
    const ap = new Props(f, a, 8, () => cp);
    const filename = ap.string(P.ATTACH_LONG_FILENAME) ?? ap.string(P.ATTACH_FILENAME) ?? ap.string(P.DISPLAY_NAME);
    const contentType = ap.string(P.ATTACH_MIME_TAG);
    const contentId = ap.string(P.ATTACH_CONTENT_ID);
    const hidden = (ap.long(P.ATTACHMENT_HIDDEN) ?? 0) !== 0;
    const base = {
      ...(filename !== undefined && filename.trim() !== '' ? { filename: filename.trim() } : {}),
      ...(contentType !== undefined && /^[\w.+-]+\/[\w.+-]+$/.test(contentType.trim())
        ? { contentType: contentType.trim().toLowerCase() }
        : {}),
      ...(contentId !== undefined && contentId.trim() !== '' ? { contentId: contentId.trim().replace(/^<|>$/g, '') } : {}),
      hidden,
    };
    const embedded = ap.object(P.ATTACH_DATA);
    const method = ap.long(P.ATTACH_METHOD);
    if (embedded !== undefined && (method === 5 || cfbChild(embedded, '__properties_version1.0') !== undefined) && method !== 6) {
      attachments.push({ ...base, message: readMessage(f, embedded, 24, depth + 1) });
      continue;
    }
    const data = ap.binary(P.ATTACH_DATA);
    if (data === undefined) {
      findings.push(`${base.filename ?? 'an attachment'} is an embedded object, not a file, and was not read`);
      continue;
    }
    attachments.push({ ...base, data });
  }

  const messageClass = props.string(P.MESSAGE_CLASS);
  return {
    ...(messageClass !== undefined ? { messageClass } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(fromName !== undefined || fromAddress !== undefined
      ? { from: { ...(fromName !== undefined ? { name: fromName } : {}), ...(fromAddress !== undefined ? { address: fromAddress } : {}) } }
      : {}),
    to,
    cc,
    ...(date !== undefined ? { date } : {}),
    ...(messageId !== undefined && messageId.trim() !== '' ? { messageId: messageId.trim() } : {}),
    ...(body !== undefined && body.trim() !== '' ? { body } : {}),
    ...(html !== undefined && html.trim() !== '' ? { html } : {}),
    bodyFrom,
    attachments,
    findings,
  };
}

function parseDate(v: string | undefined): Date | undefined {
  if (v === undefined) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** HTML kept as bytes: in the charset its own meta tag declares, else the message's code page. */
function decodeHtml(b: Buffer, cp: number | undefined): string {
  const declared = /<meta[^>]+charset=["']?([\w-]+)/i.exec(b.subarray(0, 4096).toString('latin1'))?.[1];
  for (const label of [declared, codepageLabel(cp), 'utf-8'])
    if (label !== undefined)
      try {
        return new TextDecoder(label).decode(b).replace(/\u0000/g, '');
      } catch {
        // the next label
      }
  return b.toString('utf8');
}

// ------------------------------------------------------------------------------------------------ writing it as RFC 5322

const CRLF = '\r\n';
const encodeWord = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?utf-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const mailbox = (m: { name?: string; address?: string }): string => {
  const name = m.name?.replace(/[\r\n"]/g, ' ').trim();
  if (m.address === undefined) return encodeWord(name ?? '');
  return name !== undefined && name !== '' && name !== m.address
    ? `${/^[\x20-\x7e]*$/.test(name) ? `"${name}"` : encodeWord(name)} <${m.address}>`
    : `<${m.address}>`;
};
const base64Lines = (b: Buffer): string => (b.toString('base64').match(/.{1,76}/g) ?? []).join(CRLF);
const quotedName = (n: string): string => (/^[\x20-\x7e]*$/.test(n) ? `"${n.replace(/["\\]/g, '_')}"` : `"${encodeWord(n)}"`);
const encodedFilename = (n: string): string =>
  /^[\x20-\x7e]*$/.test(n) ? `filename="${n.replace(/["\\]/g, '_')}"` : `filename*=utf-8''${encodeURIComponent(n)}`;

/** An Outlook message as an RFC 5322 message. */
export function messageToEml(m: OutlookMessage): Buffer {
  const boundary = () => `=_xo_${randomBytes(12).toString('hex')}`;
  const head: string[] = [];
  if (m.from !== undefined) head.push(`From: ${mailbox(m.from)}`);
  if (m.to.length > 0) head.push(`To: ${m.to.map(mailbox).join(', ')}`);
  if (m.cc.length > 0) head.push(`Cc: ${m.cc.map(mailbox).join(', ')}`);
  if (m.subject !== undefined) head.push(`Subject: ${encodeWord(m.subject.replace(/[\r\n]+/g, ' '))}`);
  if (m.date !== undefined) head.push(`Date: ${m.date.toUTCString().replace('GMT', '+0000')}`);
  if (m.messageId !== undefined) head.push(`Message-ID: ${m.messageId.startsWith('<') ? m.messageId : `<${m.messageId}>`}`);
  head.push('MIME-Version: 1.0', 'X-XO-Converted-From: Outlook message (.msg)');

  const text = m.body !== undefined ? { type: 'text/plain', body: m.body } : undefined;
  const html = m.html !== undefined ? { type: 'text/html', body: m.html } : undefined;
  const textPart = (t: { type: string; body: string }) =>
    [`Content-Type: ${t.type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', base64Lines(Buffer.from(t.body, 'utf8'))].join(
      CRLF,
    );
  const bodyPart = (): string => {
    if (text !== undefined && html !== undefined) {
      const b = boundary();
      return [
        `Content-Type: multipart/alternative; boundary="${b}"`,
        '',
        `--${b}`,
        textPart(text),
        `--${b}`,
        textPart(html),
        `--${b}--`,
      ].join(CRLF);
    }
    return textPart(text ?? html ?? { type: 'text/plain', body: '' });
  };
  const attachmentPart = (a: OutlookAttachment): string => {
    // an attached message is written as an email, named so it is opened as one
    const name =
      a.message !== undefined
        ? `${(a.filename ?? a.message.subject ?? 'Attached message').replace(/\.(msg|eml)$/i, '').replace(/[\\/:*?"<>|]/g, '_') || 'Attached message'}.eml`
        : a.filename;
    const disposition = a.contentId !== undefined && a.hidden ? 'inline' : 'attachment';
    if (a.message !== undefined)
      return [
        'Content-Type: message/rfc822',
        `Content-Disposition: attachment${name !== undefined ? `; ${encodedFilename(name)}` : ''}`,
        '',
        messageToEml(a.message).toString('latin1'),
      ].join(CRLF);
    const type = a.contentType ?? 'application/octet-stream';
    return [
      `Content-Type: ${type}${name !== undefined ? `; name=${quotedName(name)}` : ''}`,
      `Content-Disposition: ${disposition}${name !== undefined ? `; ${encodedFilename(name)}` : ''}`,
      ...(a.contentId !== undefined ? [`Content-ID: <${a.contentId.replace(/[<>\r\n]/g, '')}>`] : []),
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(a.data ?? Buffer.alloc(0)),
    ].join(CRLF);
  };
  if (m.attachments.length === 0) return Buffer.from([...head, bodyPart()].join(CRLF) + CRLF, 'latin1');
  const b = boundary();
  const parts = [bodyPart(), ...m.attachments.map(attachmentPart)];
  return Buffer.from(
    [...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', ...parts.flatMap((p) => [`--${b}`, p]), `--${b}--`, ''].join(CRLF),
    'latin1',
  );
}

/** An Outlook message file as an RFC 5322 message, with what could not be read. */
export function msgToEml(bytes: Uint8Array): { readonly eml: Buffer; readonly findings: readonly string[] } {
  const m = readMsg(bytes);
  const findings: string[] = [];
  const collect = (x: OutlookMessage) => {
    findings.push(...x.findings);
    for (const a of x.attachments) if (a.message !== undefined) collect(a.message);
  };
  collect(m);
  if (m.messageClass !== undefined && !/^IPM\.Note/i.test(m.messageClass))
    findings.push(`it is an Outlook item of class ${m.messageClass}, read as a message`);
  return { eml: messageToEml(m), findings };
}
