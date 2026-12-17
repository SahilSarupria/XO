/**
 * K14 — Outlook's Transport Neutral Encapsulation Format (MS-OXTNEF): the `winmail.dat` (application/ms-tnef) part some Outlook
 * and Exchange senders put in an email instead of its attachments and rich body. It is read into the same message an Outlook .msg
 * is read into (`OutlookMessage`): its attachments with their long names, an attached message as a message, and its body (plain,
 * HTML, or the text its compressed RTF carries). Dependency-free and bounded; a stream that is not TNEF, runs past its end, or whose
 * attribute fails its checksum is refused with the reason.
 */
import { codepageLabel, decompressRtf, rtfToText } from './rtf.js';
import type { OutlookAttachment, OutlookMessage } from './msg.js';

export class TnefError extends Error {}

export const TNEF_SIGNATURE = 0x223e9f78;
export const TNEF_LIMITS = { maxAttributes: 20_000, maxAttachments: 500, maxProps: 20_000, maxDepth: 5 } as const;

const ATT = {
  SUBJECT: 0x8004,
  DATE_SENT: 0x8005,
  MESSAGE_ID: 0x8009,
  BODY: 0x800c,
  ATTACH_DATA: 0x800f,
  ATTACH_TITLE: 0x8010,
  ATTACH_REND_DATA: 0x9002,
  MSG_PROPS: 0x9003,
  ATTACHMENT: 0x9005,
  OEM_CODEPAGE: 0x9007,
} as const;

const PROP = {
  SUBJECT: 0x0037,
  BODY: 0x1000,
  RTF_COMPRESSED: 0x1009,
  HTML: 0x1013,
  INTERNET_MESSAGE_ID: 0x1035,
  ATTACH_DATA: 0x3701,
  ATTACH_FILENAME: 0x3704,
  ATTACH_METHOD: 0x3705,
  ATTACH_LONG_FILENAME: 0x3707,
  ATTACH_MIME_TAG: 0x370e,
  ATTACH_CONTENT_ID: 0x3712,
  DISPLAY_NAME: 0x3001,
  ATTACHMENT_HIDDEN: 0x7ffe,
} as const;

type PropValue = Buffer | number | bigint | string;

/** Whether the bytes begin as a TNEF stream. */
export function isTnef(bytes: Uint8Array): boolean {
  return bytes.length >= 6 && Buffer.from(bytes.buffer, bytes.byteOffset, 4).readUInt32LE(0) === TNEF_SIGNATURE;
}

const FIXED: Readonly<Record<number, number>> = {
  0x0002: 2, // short
  0x0003: 4, // long
  0x0004: 4, // float
  0x0005: 8, // double
  0x0006: 8, // currency
  0x0007: 8, // application time
  0x000a: 4, // error
  0x000b: 2, // boolean
  0x0014: 8, // 64-bit integer
  0x0040: 8, // time
  0x0048: 16, // GUID
};
const VARIABLE = new Set([0x001e, 0x001f, 0x0102, 0x000d]);
const pad4 = (n: number) => (n + 3) & ~3;

/** A MAPI property list as TNEF encodes it (attMsgProps, attAttachment): by property id, the first value of each. */
function readProps(d: Buffer, codepage: number | undefined): Map<number, PropValue> {
  const out = new Map<number, PropValue>();
  if (d.length < 4) return out;
  const count = d.readUInt32LE(0);
  if (count > TNEF_LIMITS.maxProps) throw new TnefError(`a property list has more than ${TNEF_LIMITS.maxProps} properties`);
  let at = 4;
  const need = (n: number) => {
    if (at + n > d.length) throw new TnefError('a property list runs past its attribute');
  };
  for (let i = 0; i < count; i++) {
    need(4);
    const type = d.readUInt16LE(at);
    const id = d.readUInt16LE(at + 2);
    at += 4;
    if (id >= 0x8000) {
      // a named property: its GUID, then a numeric id or a name
      need(20);
      const kind = d.readUInt32LE(at + 16);
      at += 20;
      if (kind === 0) {
        need(4);
        at += 4;
      } else {
        need(4);
        const len = d.readUInt32LE(at);
        at += 4;
        need(pad4(len));
        at += pad4(len);
      }
    }
    const multi = (type & 0x1000) !== 0;
    const base = type & 0x0fff;
    let values = 1;
    if (multi || VARIABLE.has(base)) {
      need(4);
      values = d.readUInt32LE(at);
      at += 4;
      if (values > TNEF_LIMITS.maxProps) throw new TnefError('a property has too many values');
    }
    let first: PropValue | undefined;
    for (let v = 0; v < values; v++) {
      if (VARIABLE.has(base)) {
        need(4);
        const len = d.readUInt32LE(at);
        at += 4;
        need(len);
        const raw = d.subarray(at, at + len);
        at += pad4(len);
        if (at > d.length) at = d.length;
        if (first === undefined)
          first =
            base === 0x001f ? raw.toString('utf16le').replace(/\u0000/g, '') : base === 0x001e ? decode(raw, codepage) : Buffer.from(raw);
        continue;
      }
      const size = FIXED[base];
      if (size === undefined) throw new TnefError(`a property has an unknown type (0x${base.toString(16)})`);
      need(size);
      if (first === undefined)
        first =
          size === 8 && base === 0x0040
            ? d.readBigUInt64LE(at)
            : size >= 4 && base !== 0x0048
              ? d.readInt32LE(at)
              : size === 2
                ? d.readInt16LE(at)
                : Buffer.from(d.subarray(at, at + size));
      at += pad4(size);
    }
    if (first !== undefined && !out.has(id)) out.set(id, first);
  }
  return out;
}

function decode(b: Buffer, codepage: number | undefined): string {
  try {
    return new TextDecoder(codepageLabel(codepage)).decode(b).replace(/\u0000/g, '');
  } catch {
    return new TextDecoder('windows-1252').decode(b).replace(/\u0000/g, '');
  }
}

/** The OLE IID a TNEF object property's data starts with, for an attached message. */
const IID_IMESSAGE = Buffer.from('0703020000000000c000000000000046', 'hex');

/** Reads a TNEF stream into a message: its subject, body and attachments. */
export function readTnef(bytes: Uint8Array, depth = 0): OutlookMessage {
  if (depth > TNEF_LIMITS.maxDepth) throw new TnefError(`its attached messages are nested more than ${TNEF_LIMITS.maxDepth} deep`);
  const d = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!isTnef(d)) throw new TnefError('it is not a TNEF stream (no TNEF signature)');
  const findings: string[] = [];
  let codepage: number | undefined;
  let subject: string | undefined;
  let messageId: string | undefined;
  let body: string | undefined;
  let html: string | undefined;
  let rtf: Buffer | undefined;
  interface Pending {
    title?: string;
    data?: Buffer;
    props?: Map<number, PropValue>;
  }
  const pending: Pending[] = [];
  let at = 6;
  let n = 0;
  while (at < d.length) {
    if (++n > TNEF_LIMITS.maxAttributes) throw new TnefError(`it has more than ${TNEF_LIMITS.maxAttributes} attributes`);
    if (at + 9 > d.length) {
      findings.push('it ends with bytes that are not an attribute; they were ignored');
      break;
    }
    const level = d[at]!;
    const idType = d.readUInt32LE(at + 1);
    const len = d.readUInt32LE(at + 5);
    const start = at + 9;
    if (level !== 1 && level !== 2) {
      findings.push('it ends with bytes that are not an attribute; they were ignored');
      break;
    }
    if (start + len + 2 > d.length) throw new TnefError('an attribute runs past the end of the stream');
    const data = d.subarray(start, start + len);
    const checksum = d.readUInt16LE(start + len);
    let sum = 0;
    for (const b of data) sum = (sum + b) & 0xffff;
    at = start + len + 2;
    const id = idType & 0xffff;
    if (sum !== checksum) {
      findings.push(`attribute 0x${id.toString(16)} fails its checksum and was not used`);
      continue;
    }
    if (level === 1) {
      switch (id) {
        case ATT.OEM_CODEPAGE:
          if (data.length >= 4) codepage = data.readUInt32LE(0);
          break;
        case ATT.SUBJECT:
          subject = decode(data, codepage);
          break;
        case ATT.MESSAGE_ID:
          messageId = decode(data, codepage);
          break;
        case ATT.BODY:
          body = decode(data, codepage);
          break;
        case ATT.MSG_PROPS: {
          const props = readProps(data, codepage);
          const s = props.get(PROP.SUBJECT);
          if (typeof s === 'string' && s.trim() !== '') subject = s;
          const b = props.get(PROP.BODY);
          if (typeof b === 'string' && b.trim() !== '') body = b;
          const h = props.get(PROP.HTML);
          if (h !== undefined) html = typeof h === 'string' ? h : decode(h as Buffer, 65001);
          const r = props.get(PROP.RTF_COMPRESSED);
          if (Buffer.isBuffer(r)) rtf = r;
          const mid = props.get(PROP.INTERNET_MESSAGE_ID);
          if (typeof mid === 'string') messageId = mid;
          break;
        }
        default:
      }
      continue;
    }
    // attachment attributes: attAttachRendData opens a new one; the others describe the latest
    if (id === ATT.ATTACH_REND_DATA || pending.length === 0) {
      if (pending.length >= TNEF_LIMITS.maxAttachments) throw new TnefError(`it has more than ${TNEF_LIMITS.maxAttachments} attachments`);
      pending.push({});
      if (id === ATT.ATTACH_REND_DATA) continue;
    }
    const cur = pending[pending.length - 1]!;
    if (id === ATT.ATTACH_TITLE) cur.title = decode(data, codepage);
    else if (id === ATT.ATTACH_DATA) cur.data = Buffer.from(data);
    else if (id === ATT.ATTACHMENT) cur.props = readProps(data, codepage);
  }

  const attachments: OutlookAttachment[] = [];
  for (const p of pending) {
    const str = (k: number) => {
      const v = p.props?.get(k);
      return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
    };
    const filename = str(PROP.ATTACH_LONG_FILENAME) ?? str(PROP.ATTACH_FILENAME) ?? p.title?.trim() ?? str(PROP.DISPLAY_NAME);
    const contentType = str(PROP.ATTACH_MIME_TAG);
    const contentId = str(PROP.ATTACH_CONTENT_ID);
    const hidden = (p.props?.get(PROP.ATTACHMENT_HIDDEN) ?? 0) !== 0;
    const base = {
      ...(filename !== undefined && filename !== '' ? { filename } : {}),
      ...(contentType !== undefined && /^[\w.+-]+\/[\w.+-]+$/.test(contentType) ? { contentType: contentType.toLowerCase() } : {}),
      ...(contentId !== undefined ? { contentId: contentId.replace(/^<|>$/g, '') } : {}),
      hidden,
    };
    const object = p.props?.get(PROP.ATTACH_DATA);
    if (Buffer.isBuffer(object) && object.length > 16 && object.subarray(0, 16).equals(IID_IMESSAGE)) {
      // an attached message, itself a TNEF stream
      try {
        attachments.push({ ...base, message: readTnef(object.subarray(16), depth + 1) });
      } catch (e) {
        findings.push(`${filename ?? 'an attached message'} could not be read: ${(e as Error).message}`);
      }
      continue;
    }
    const data = p.data ?? (Buffer.isBuffer(object) && object.length > 16 ? object.subarray(16) : undefined);
    if (data === undefined) {
      if (filename !== undefined || p.props !== undefined) findings.push(`${filename ?? 'an attachment'} has no content and was not read`);
      continue;
    }
    attachments.push({ ...base, data });
  }

  let bodyFrom: OutlookMessage['bodyFrom'] = body !== undefined && body.trim() !== '' ? 'text' : html !== undefined ? 'html' : 'none';
  if (bodyFrom === 'none' && rtf !== undefined)
    try {
      const r = rtfToText(decompressRtf(rtf));
      if (r.html !== undefined) html = r.html;
      else body = r.text;
      bodyFrom = 'rtf';
    } catch (e) {
      findings.push(`its rich-text body could not be read: ${(e as Error).message}`);
    }
  return {
    ...(subject !== undefined && subject.trim() !== '' ? { subject: subject.trim() } : {}),
    to: [],
    cc: [],
    ...(messageId !== undefined && messageId.trim() !== '' ? { messageId: messageId.trim() } : {}),
    ...(body !== undefined && body.trim() !== '' ? { body } : {}),
    ...(html !== undefined && html.trim() !== '' ? { html } : {}),
    bodyFrom,
    attachments,
    findings,
  };
}
