/**
 * C6 — delivery status notifications (RFC 3464): a mail server's report that a message could not be delivered (a bounce), is
 * delayed, or was delivered. XO reads them from the sending mailbox as it syncs, and marks the message they name.
 *
 * Read: a `multipart/report; report-type=delivery-status` message, its `message/delivery-status` part (per recipient:
 * Final-Recipient, Action, Status, Diagnostic-Code) and the original message's headers (`message/rfc822` or
 * `text/rfc822-headers`) for its Message-ID. Also the common non-standard bounce (an `X-Failed-Recipients` header with the original
 * message quoted in the body). Nothing else is guessed: a message that is not a report is not a bounce.
 *
 * What comes back is ids, statuses and addresses for matching; a caller keeps counts and statuses, not the diagnostic text.
 */

export type DsnAction = 'failed' | 'delayed' | 'delivered' | 'relayed' | 'expanded';

export interface DsnRecipient {
  readonly address: string;
  readonly action: DsnAction;
  /** The enhanced status code (`5.1.1`); a 5.x.x is permanent, 4.x.x temporary. */
  readonly status?: string;
  readonly diagnostic?: string;
}

export interface DeliveryReport {
  /** `bounce`: at least one recipient failed permanently; `delay`: only delays; `delivered`: success reports only. */
  readonly kind: 'bounce' | 'delay' | 'delivered';
  /** The Message-ID of the message the report is about (with angle brackets), when the report carries it. */
  readonly originalMessageId?: string;
  readonly recipients: readonly DsnRecipient[];
}

interface Part {
  readonly headers: Map<string, string>;
  readonly body: string;
}

function split(raw: string): Part {
  const m = /\r?\n\r?\n/.exec(raw);
  const head = m === null ? raw : raw.slice(0, m.index);
  const body = m === null ? '' : raw.slice(m.index + m[0].length);
  const headers = new Map<string, string>();
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const h = /^([!-9;-~]+):[ \t]*(.*)$/.exec(line);
    if (h !== null && !headers.has(h[1]!.toLowerCase())) headers.set(h[1]!.toLowerCase(), h[2]!.trim());
  }
  return { headers, body };
}

const param = (v: string | undefined, name: string): string | undefined => {
  const m = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(v ?? '');
  return m === null ? undefined : (m[1] ?? m[2]);
};

function children(p: Part, depth = 0): Part[] {
  if (depth > 6) return [];
  const type = (p.headers.get('content-type') ?? '').toLowerCase();
  if (!type.startsWith('multipart/')) return [p];
  const boundary = param(p.headers.get('content-type'), 'boundary');
  if (boundary === undefined) return [p];
  const out: Part[] = [p];
  const pieces = p.body.split(new RegExp(`\\r?\\n?--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*\\r?\\n?`));
  for (const piece of pieces.slice(1, 200)) {
    if (piece.trim() === '') continue;
    out.push(...children(split(piece), depth + 1));
  }
  return out;
}

const decode = (p: Part): string => {
  const enc = (p.headers.get('content-transfer-encoding') ?? '').toLowerCase();
  if (enc === 'base64') return Buffer.from(p.body.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (enc === 'quoted-printable')
    return p.body.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_a, h: string) => String.fromCharCode(parseInt(h, 16)));
  return p.body;
};

const ACTIONS: ReadonlySet<string> = new Set(['failed', 'delayed', 'delivered', 'relayed', 'expanded']);
const address = (v: string): string => (v.includes(';') ? v.slice(v.indexOf(';') + 1) : v).trim().replace(/^<|>$/g, '');

function recipientsOf(statusText: string): DsnRecipient[] {
  // per-message fields first, then one block per recipient, separated by blank lines
  const blocks = statusText.split(/\r?\n\s*\r?\n/).map((b) => split(`${b}\n\n`).headers);
  const out: DsnRecipient[] = [];
  for (const h of blocks) {
    const action = (h.get('action') ?? '').toLowerCase().trim();
    const rcpt = h.get('final-recipient') ?? h.get('original-recipient');
    if (rcpt === undefined || !ACTIONS.has(action)) continue;
    const status = /\d\.\d{1,3}\.\d{1,3}/.exec(h.get('status') ?? '')?.[0];
    const diag = h.get('diagnostic-code');
    out.push({
      address: address(rcpt),
      action: action as DsnAction,
      ...(status !== undefined ? { status } : {}),
      ...(diag !== undefined ? { diagnostic: address(diag).slice(0, 300) } : {}),
    });
  }
  return out;
}

const MESSAGE_ID = /^message-id:[ \t]*(<[^<>\s]+>)/im;

/** The delivery report a message is, or undefined when it is not one. */
export function parseDeliveryReport(raw: Uint8Array | string): DeliveryReport | undefined {
  const text = typeof raw === 'string' ? raw : Buffer.from(raw).toString('latin1');
  if (text.length > 25 * 1024 * 1024) return undefined;
  const top = split(text);
  const type = (top.headers.get('content-type') ?? '').toLowerCase();
  let recipients: DsnRecipient[] = [];
  let originalMessageId: string | undefined;
  if (
    type.startsWith('multipart/report') &&
    (param(top.headers.get('content-type'), 'report-type') ?? '').toLowerCase() === 'delivery-status'
  ) {
    for (const p of children(top)) {
      const t = (p.headers.get('content-type') ?? '').toLowerCase();
      if (t.startsWith('message/delivery-status') || t.startsWith('message/global-delivery-status')) recipients = recipientsOf(decode(p));
      else if (t.startsWith('message/rfc822') || t.startsWith('text/rfc822-headers') || t.startsWith('message/global-headers'))
        originalMessageId ??= MESSAGE_ID.exec(decode(p))?.[1];
    }
  } else {
    // a common non-standard bounce: the failed addresses in a header, the original quoted below
    const failed = top.headers.get('x-failed-recipients');
    if (failed === undefined) return undefined;
    recipients = failed
      .split(',')
      .map((a) => a.trim())
      .filter((a) => a.includes('@'))
      .map((a) => ({ address: a, action: 'failed' as const }));
    originalMessageId = [...decode(top).matchAll(new RegExp(MESSAGE_ID.source, 'gim'))].map((m) => m[1]!).pop();
  }
  if (recipients.length === 0) return undefined;
  const failedPermanently = recipients.some((r) => r.action === 'failed' && (r.status === undefined || r.status.startsWith('5')));
  const kind =
    failedPermanently || recipients.some((r) => r.action === 'failed')
      ? 'bounce'
      : recipients.some((r) => r.action === 'delayed')
        ? 'delay'
        : 'delivered';
  return { kind, ...(originalMessageId !== undefined ? { originalMessageId } : {}), recipients };
}
