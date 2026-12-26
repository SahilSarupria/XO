/**
 * ADR 0129 — what a message to XO's address is: who sent it and whether that is proven, whether a person wrote it at all, what they
 * wrote above what they quote or forward, and what they want. Read by shape; no model decides who somebody is or what is started.
 */
import type { MimeHeader } from '@xo/compiler';

const values = (h: readonly MimeHeader[], name: string): string[] => h.filter((x) => x.name === name).map((x) => x.value);
export const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1).toLowerCase();
/** The one address it says it is from; undefined when there is none, or more than one. */
export function fromOf(h: readonly MimeHeader[]): string | undefined {
  const from = values(h, 'from');
  if (from.length !== 1) return undefined;
  const found = [...from[0]!.replace(/"(?:[^"\\]|\\.)*"/g, ' ').matchAll(/[^\s<>,;:"()]+@[^\s<>,;:"()]+/g)].map((m) => m[0].toLowerCase());
  return found.length === 1 ? found[0] : undefined;
}
export const addressed = (h: readonly MimeHeader[], address: string): boolean =>
  ['to', 'cc', 'delivered-to', 'x-original-to', 'x-forwarded-to', 'envelope-to'].some((n) =>
    values(h, n).some((v) => [...v.toLowerCase().matchAll(/[^\s<>,;:"()]+@[^\s<>,;:"()]+/g)].some((m) => m[0] === address.toLowerCase())),
  );

/**
 * What the business's own mail provider found out about the sender (RFC 8601). Only the first such header is looked at: it is the one
 * the provider added last, on top of whatever came with the message. `by`: who says so; Microsoft's leaves it out.
 */
export interface Checked {
  readonly by: string;
  readonly passes: (domain: string) => boolean;
}
export function checkedBy(h: readonly MimeHeader[]): Checked | undefined {
  const raw = values(h, 'authentication-results')[0];
  if (raw === undefined) return undefined;
  const parts = raw
    .replace(/\((?:[^()]|\([^()]*\))*\)/g, ' ')
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p !== '');
  const named = parts[0] !== undefined && !/^[\w-]+\s*=/.test(parts[0]);
  const by = named ? parts[0]!.split(/\s+/)[0]!.toLowerCase() : '';
  const results = (named ? parts.slice(1) : parts).map((p) => {
    const [method = '', ...props] = p.split(/\s+/);
    const m = /^([\w-]+)=(\w+)$/.exec(method);
    return {
      method: m?.[1]?.toLowerCase() ?? '',
      result: m?.[2]?.toLowerCase() ?? '',
      props: new Map(
        props.flatMap((x) => {
          const i = x.indexOf('=');
          return i > 0
            ? [
                [
                  x.slice(0, i).toLowerCase(),
                  x
                    .slice(i + 1)
                    .replace(/^"|"$/g, '')
                    .toLowerCase(),
                ] as const,
              ]
            : [];
        }),
      ),
    };
  });
  const says = (method: string, keys: readonly string[], domain: string) =>
    results.some(
      (r) =>
        r.method === method &&
        r.result === 'pass' &&
        keys.some((k) => domainOf(`@${(r.props.get(k) ?? '').replace(/^.*@/, '')}`) === domain),
    );
  return {
    by,
    passes: (domain) =>
      says('dmarc', ['header.from'], domain) ||
      says('dkim', ['header.d', 'header.i'], domain) ||
      says('spf', ['smtp.mailfrom', 'smtp.from'], domain),
  };
}
/** Sent inside one Microsoft 365 organisation: Exchange says so in a header it takes off everything that comes from outside. */
export const insideExchange = (h: readonly MimeHeader[]): boolean =>
  values(h, 'x-ms-exchange-organization-authas').some((v) => v.trim().toLowerCase() === 'internal');

/** Written by a program: answered by nobody, or two programs would write to each other for ever. */
export function automatic(h: readonly MimeHeader[]): boolean {
  const has = (n: string, re: RegExp) => values(h, n).some((v) => re.test(v));
  return (
    has('auto-submitted', /^(?!no\b)/i) ||
    has('precedence', /^(?:bulk|list|junk|auto_reply)/i) ||
    values(h, 'list-id').length > 0 ||
    values(h, 'x-autoreply').length + values(h, 'x-autorespond').length > 0 ||
    has('content-type', /^multipart\/report/i) ||
    has('from', /\b(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster)@/i) ||
    has('message-id', /^<xo\./i)
  );
}

export interface Written {
  /** What the person wrote, above what they quote or forward, without their signature. */
  readonly note: string;
  /** The message they forward, if they do. */
  readonly forwarded: string;
}
const FORWARD = /^(?:-{2,}\s*Forwarded message\s*-{2,}|Begin forwarded message:|-{2,}\s*Forwarded by .*)$/im;
const QUOTE = /^(?:On .{4,200}\bwrote:|-{2,}\s*Original Message\s*-{2,}|_{10,}|From: .+\n(?:.*\n){0,2}(?:Sent|Date): .+)$/im;
export function writtenIn(body: string): Written {
  // "On … wrote:" is often broken over two lines
  const text = body.replace(/\r\n?/g, '\n').replace(/^(On .{4,120})\n(.{0,120}wrote:)$/gm, '$1 $2');
  const f = FORWARD.exec(text);
  const q = QUOTE.exec(text);
  const cut = f !== null && (q === null || f.index <= q.index) ? f.index : (q?.index ?? text.length);
  const note = text
    .slice(0, cut)
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n')
    .split(/^(?:--\s?|__+)$/m)[0]!
    .replace(/^(?:Sent from my .{2,40}|Get Outlook for .{2,40})$/gim, '')
    .trim();
  return { note, forwarded: f !== null ? text.slice(f.index + f[0].length).trim() : '' };
}

export type Wish =
  | { readonly kind: 'help' | 'needs_me' | 'work' | 'compare' | 'keep' | 'files' }
  | { readonly kind: 'start' | 'status'; readonly name: string }
  | { readonly kind: 'remember'; readonly fact: string }
  | { readonly kind: 'question'; readonly text: string };
/** `files`: something came with it, attached or forwarded. */
export function wishOf(subject: string, note: string, files: boolean): Wish {
  const title = subject.replace(/^(?:\s*(?:re|fwd?|aw|wg)\s*:)+/i, '').trim();
  const forwarded = /^\s*fwd?\s*:/i.test(subject);
  const said = note !== '' ? note : forwarded ? '' : title;
  const line = said.replace(/\s+/g, ' ').trim();
  // a greeting before it and thanks after it are neither here nor there
  const bare = line
    .replace(/^(?:hi|hello|hey|dear)(?:\s+(?:xo|there|team))?\s*[,!.:-]*\s*/i, '')
    .replace(/^(?:please|could you|can you|would you)\s+/i, '')
    .replace(/[\s,.!]*(?:thanks|thank you|many thanks|please|regards|best)[\s,.!]*\S{0,30}$/i, '')
    .trim();
  if (bare === '' && !files) return { kind: 'help' };
  if (/^help[?.!]*$/i.test(bare)) return { kind: 'help' };
  if (/^(?:what(?:'s|’s| is)? (?:needs me|waiting(?: for me)?|waits for me|on my plate)|what needs me|anything for me)[?.!]*$/i.test(bare))
    return { kind: 'needs_me' };
  if (/^(?:list (?:the |our )?(?:work|workflows)|what (?:work|workflows) (?:do you|does xo) (?:do|run))[?.!]*$/i.test(bare))
    return { kind: 'work' };
  const remember = /^(?:remember|note|make a note)(?:\s+that)?\s*[:,]?\s+(\S[\s\S]*)$/i.exec(bare);
  if (remember !== null && bare.length <= 1000 && !bare.endsWith('?')) return { kind: 'remember', fact: remember[1]! };
  const start = /^(?:start|run)\s+(?:the\s+)?["“'‘]?(.{2,160}?)["”'’]?(?:\s+(?:workflow|now|again))*[.!]*$/i.exec(bare);
  if (start !== null && !bare.endsWith('?')) return { kind: 'start', name: start[1]! };
  const status =
    /^(?:how(?:'s|’s| is| are)|status of|where are we with)\s+(?:the\s+)?["“'‘]?(.{2,160}?)["”'’]?(?:\s+(?:doing|going|workflow))*[?.!]*$/i.exec(
      bare,
    );
  if (status !== null && bare.length <= 160) return { kind: 'status', name: status[1]! };
  if (/^(?:compare|hold)\b/i.test(bare) && bare.length <= 300) return { kind: 'compare' };
  if (files && /^(?:keep|save)\b/i.test(bare) && !bare.endsWith('?')) return { kind: 'keep' };
  // "FYI", "see attached": the files are what was sent
  if (files && (bare === '' || (!bare.includes('?') && bare.split(' ').length <= 12))) return { kind: 'files' };
  return { kind: 'question', text: bare.slice(0, 500) };
}
