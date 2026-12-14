import { createHash } from 'node:crypto';
import { ConnectorError } from '../types.js';

/**
 * UW-10 (ADR 0041) — the provider-independent parts of `message.send`: the deterministic Message-ID, the recipient policy, the
 * attachment check (bytes must still be the bytes that were approved) and the MIME builder. No network here.
 */
const ADDR = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;
const CTL = /[\r\n\u0000]/;

/** `<xo.{first 32 hex of sha256(key)}@{sender's domain}>`. The same key always gives the same Message-ID, in every tier. */
export function messageIdFor(idempotencyKey: string, sender: string): string {
  if (!ADDR.test(sender)) throw new ConnectorError('DENIED', 'invalid sender address', 'none');
  const domain = sender.slice(sender.lastIndexOf('@') + 1).toLowerCase();
  return `<xo.${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}@${domain}>`;
}

/**
 * Who may be written to. Default deny. A recipient must come from a confirmed source record (a confirmed `contact_list` role, or a
 * UW-5 `Resolved` result: the caller passes those addresses in `confirmed`) or match an explicit workspace rule set by the manage
 * role. It is never taken from model output: the model has no way to add to either list.
 */
export interface RecipientPolicy {
  readonly confirmed: ReadonlySet<string>;
  readonly rules: { readonly addresses: readonly string[]; readonly domains: readonly string[] };
  /** S3: SHA-256 (hex) of lower-cased addresses that must never be sent to (people who asked to be erased); checked first. */
  readonly suppressed?: ReadonlySet<string>;
}

export function checkMailRecipients(to: unknown, policy: RecipientPolicy, maxRecipients = 5): string[] {
  const list = typeof to === 'string' ? addressList(to) : Array.isArray(to) ? to : [];
  if (list.length === 0 || list.length > maxRecipients) throw new ConnectorError('DENIED', 'recipient count is out of range', 'none');
  return list.map((r) => {
    if (typeof r !== 'string' || CTL.test(r) || !ADDR.test(r)) throw new ConnectorError('DENIED', 'invalid recipient address', 'none');
    const a = r.toLowerCase();
    if (policy.suppressed !== undefined && policy.suppressed.has(createHash('sha256').update(a).digest('hex')))
      throw new ConnectorError('DENIED', 'this person asked for their data to be erased: XO does not contact them', 'none');
    const domain = a.slice(a.lastIndexOf('@') + 1);
    const ok =
      policy.confirmed.has(a) ||
      policy.rules.addresses.some((x) => x.toLowerCase() === a) ||
      policy.rules.domains.some((d) => d.toLowerCase() === domain);
    if (!ok) throw new ConnectorError('DENIED', 'recipient is not from a confirmed source record or a workspace recipient rule', 'none');
    return r;
  });
}

/**
 * G8: every addressed recipient of one send (to, cc and bcc), each checked against the policy and counted against the limit
 * together, and each address once (a person named twice receives one copy: `to` wins over `cc`, `cc` over `bcc`).
 */
export interface CheckedRecipients {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  /** Everyone the message is delivered to (the SMTP envelope). */
  readonly all: readonly string[];
}

export function checkSendRecipients(a: MessageSendArgs, policy: RecipientPolicy, maxRecipients = 5): CheckedRecipients {
  const all = checkMailRecipients([...a.to, ...a.cc, ...a.bcc], policy, maxRecipients);
  if (a.to.length === 0) throw new ConnectorError('DENIED', 'a send needs at least one To recipient', 'none');
  const to = all.slice(0, a.to.length);
  const cc = all.slice(a.to.length, a.to.length + a.cc.length);
  const bcc = all.slice(a.to.length + a.cc.length);
  return { to, cc, bcc, all };
}

/**
 * G8: a recipient value as a list. Run inputs are scalars or bounded JSON, so a list arrives as an array, a JSON array in a
 * string, or a string separated by commas, semicolons or line breaks (as a spreadsheet cell holds it). `Name <addr>` keeps the
 * address. Never more than 100 entries are read.
 */
export function addressList(v: unknown): string[] {
  let items: unknown[];
  if (Array.isArray(v)) items = v;
  else if (typeof v === 'string') {
    const t = v.trim();
    if (t.startsWith('[')) {
      try {
        const parsed = JSON.parse(t) as unknown;
        items = Array.isArray(parsed) ? parsed : [t];
      } catch {
        items = [t];
      }
    } else items = t.split(/[,;\r\n]+/);
  } else return [];
  const out: string[] = [];
  for (const x of items.slice(0, 100)) {
    if (Array.isArray(x)) {
      out.push(...addressList(x));
      continue;
    }
    if (typeof x !== 'string') {
      out.push(x as string); // left for the policy check to refuse with a clear reason
      continue;
    }
    const angle = /<([^<>\s]+)>\s*$/.exec(x);
    const a = (angle !== null ? angle[1]! : x).trim();
    if (a !== '') out.push(a);
  }
  return out;
}

function dedupe(lists: readonly (readonly string[])[]): string[][] {
  const seen = new Set<string>();
  return lists.map((l) =>
    l.filter((r) => {
      const k = typeof r === 'string' ? r.toLowerCase() : String(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }),
  );
}

export interface AttachmentRef {
  readonly filename: string;
  readonly contentType: string;
  /** Hex sha256 of the bytes, bound when the send was approved. */
  readonly sha256: string;
}
export interface AttachmentStore {
  read(sha256: string): Promise<Uint8Array | undefined>;
}
export interface LoadedAttachment extends AttachmentRef {
  readonly bytes: Uint8Array;
}

/** Re-verifies every attachment at send time. A missing file or different bytes refuses the send before anything leaves (no effect). */
export async function loadAttachments(
  refs: readonly AttachmentRef[],
  store: AttachmentStore,
  maxTotalBytes: number,
): Promise<LoadedAttachment[]> {
  const out: LoadedAttachment[] = [];
  let total = 0;
  for (const r of refs) {
    if (!/^[0-9a-f]{64}$/.test(r.sha256)) throw new ConnectorError('DENIED', 'attachment hash is malformed', 'none');
    if (!/^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/.test(r.contentType))
      throw new ConnectorError('DENIED', 'attachment content type is invalid', 'none');
    const bytes = await store.read(r.sha256);
    if (bytes === undefined) throw new ConnectorError('DENIED', 'an approved attachment is no longer available', 'none');
    if (createHash('sha256').update(bytes).digest('hex') !== r.sha256)
      throw new ConnectorError('DENIED', 'an attachment no longer matches the content that was approved', 'none');
    total += bytes.byteLength;
    if (total > maxTotalBytes) throw new ConnectorError('DENIED', 'attachments exceed the size limit', 'none');
    out.push({ ...r, bytes });
  }
  return out;
}

const b64 = (b: Uint8Array | string): string => Buffer.from(b as Uint8Array).toString('base64');
const wrap = (s: string): string => s.replace(/(.{76})/g, '$1\r\n');
const encodeWord = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(Buffer.from(s, 'utf8'))}?=`);
const safeFile = (n: string): string => encodeWord(n.replace(/[\\/\r\n\u0000"]/g, '_').slice(0, 120));

export interface BuildInput {
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  /** Written as a header only for providers that deliver to it and strip it (Gmail, Graph); SMTP uses the envelope instead. */
  readonly bcc?: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly messageId: string;
  readonly date: Date;
  readonly attachments: readonly LoadedAttachment[];
  /** RT11: the Message-ID this message answers (a reminder in the thread of the first email): `In-Reply-To` and `References`. */
  readonly inReplyTo?: string;
}

/** RT11: one Message-ID, angle brackets included, with nothing that could end a header. */
export const MESSAGE_ID = /^<[^<>\s@]{1,200}@[^<>\s]{1,200}>$/;

/** A complete RFC 5322 message: text body plus attachments (multipart/mixed). Header values are checked for line breaks. */
export function buildMessage(m: BuildInput): string {
  for (const v of [m.from, m.subject, m.messageId, ...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])])
    if (CTL.test(v)) throw new ConnectorError('DENIED', 'a header value contains a line break', 'none');
  const boundary = `xo-${createHash('sha256').update(m.messageId).digest('hex').slice(0, 24)}`;
  const head = [
    `From: ${m.from}`,
    `To: ${m.to.join(', ')}`,
    ...(m.cc !== undefined && m.cc.length > 0 ? [`Cc: ${m.cc.join(', ')}`] : []),
    ...(m.bcc !== undefined && m.bcc.length > 0 ? [`Bcc: ${m.bcc.join(', ')}`] : []),
    `Subject: ${encodeWord(m.subject)}`,
    `Date: ${m.date.toUTCString()}`,
    `Message-ID: ${m.messageId}`,
    ...(m.inReplyTo !== undefined && MESSAGE_ID.test(m.inReplyTo) ? [`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`] : []),
    'MIME-Version: 1.0',
  ];
  const text = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(b64(Buffer.from(m.body, 'utf8')))];
  if (m.attachments.length === 0) return [...head, ...text, ''].join('\r\n');
  const parts = [`--${boundary}`, ...text];
  for (const a of m.attachments) {
    const name = safeFile(a.filename);
    parts.push(
      `--${boundary}`,
      `Content-Type: ${a.contentType}; name="${name}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${name}"`,
      '',
      wrap(b64(a.bytes)),
    );
  }
  parts.push(`--${boundary}--`, '');
  return [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', ...parts].join('\r\n');
}

/** The `message.send` arguments every tier accepts (the contract; ADR 0041). Validated here, never trusted. */
export interface MessageSendArgs {
  readonly to: readonly string[];
  /** G8: copies, and blind copies (never shown to the other recipients). */
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly attachments: readonly AttachmentRef[];
  /** RT11: the Message-ID of the email this one answers (the reminder's thread). */
  readonly inReplyTo?: string;
}

const MAX_ATTACHMENTS = 10;

/** G8: a list from a run input: an array, a JSON array in a string, or (for digests) a comma-separated string. */
function listOf(v: unknown, separated: boolean): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || v === '') return [];
  const t = v.trim();
  if (t.startsWith('[')) {
    try {
      const p = JSON.parse(t) as unknown;
      if (Array.isArray(p)) return p;
    } catch {
      /* a plain string */
    }
  }
  return separated ? t.split(/\s*,\s*/).filter((x) => x !== '') : [t];
}

function attachmentsOf(args: Readonly<Record<string, unknown>>): unknown[] {
  const listed = args['attachments'];
  if (listed !== undefined && listed !== null && listed !== '') {
    const l = typeof listed === 'string' ? listOf(listed, false) : listed;
    if (!Array.isArray(l)) throw new ConnectorError('DENIED', 'invalid attachments', 'none');
    return l;
  }
  // The flat form: `attachmentSha256` (one digest, a list, or digests separated by commas) with names and types alongside, one
  // per digest or one for all. A name list must match the digests one to one; a single name is numbered.
  const digests = listOf(args['attachmentSha256'], true);
  if (digests.length === 0) return [];
  const names = listOf(args['attachmentFilename'], false);
  const types = listOf(args['attachmentContentType'], true);
  if (names.length > 1 && names.length !== digests.length)
    throw new ConnectorError('DENIED', 'give one attachment name per attachment, or one name for all', 'none');
  if (types.length > 1 && types.length !== digests.length)
    throw new ConnectorError('DENIED', 'give one content type per attachment, or one for all', 'none');
  return digests.map((sha256, i) => {
    const one = names.length === 1 ? names[0] : undefined;
    const name =
      names.length > 1
        ? names[i]
        : typeof one === 'string' && digests.length > 1
          ? one.replace(/(\.[A-Za-z0-9]{1,8})?$/, (ext) => `-${i + 1}${ext}`)
          : (one ?? 'attachment');
    return { filename: name, contentType: (types.length > 1 ? types[i] : types[0]) ?? 'application/octet-stream', sha256 };
  });
}

export function parseSendArgs(args: Readonly<Record<string, unknown>>): MessageSendArgs {
  const subject = args['subject'];
  const body = args['body'];
  if (typeof subject !== 'string' || subject.length === 0 || subject.length > 200 || CTL.test(subject))
    throw new ConnectorError('DENIED', 'invalid subject', 'none');
  if (typeof body !== 'string') throw new ConnectorError('DENIED', 'invalid body', 'none');
  const att = attachmentsOf(args);
  if (att.length > MAX_ATTACHMENTS) throw new ConnectorError('DENIED', 'invalid attachments', 'none');
  const seen = new Set<string>();
  const attachments: AttachmentRef[] = [];
  for (const a of att) {
    const o = a as Record<string, unknown>;
    if (typeof o?.['filename'] !== 'string' || typeof o['contentType'] !== 'string' || typeof o['sha256'] !== 'string')
      throw new ConnectorError('DENIED', 'each attachment needs filename, contentType and sha256', 'none');
    // the same file named twice is attached once
    const k = `${o['sha256'].toLowerCase()}\u0000${o['filename']}`;
    if (seen.has(k)) continue;
    seen.add(k);
    attachments.push({ filename: o['filename'], contentType: o['contentType'], sha256: o['sha256'] });
  }
  const [to, cc, bcc] = dedupe([addressList(args['to']), addressList(args['cc']), addressList(args['bcc'])]) as [
    string[],
    string[],
    string[],
  ];
  const inReplyTo = args['inReplyTo'];
  if (inReplyTo !== undefined && (typeof inReplyTo !== 'string' || !MESSAGE_ID.test(inReplyTo)))
    throw new ConnectorError('DENIED', 'inReplyTo must be one Message-ID in angle brackets', 'none');
  return { to, cc, bcc, subject, body, attachments, ...(typeof inReplyTo === 'string' ? { inReplyTo } : {}) };
}
