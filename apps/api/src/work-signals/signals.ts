/**
 * K2 — what a team's mail and calendar say about how its work runs, as proposals a person confirms: recurring work (a meeting that
 * repeats, a message that arrives on a cadence), the parties it is done with, deadlines, and commitments the team has made. Every
 * proposal quotes the words it came from and names the message or event; nothing here acts, sends or changes anything.
 *
 * Read-only and deterministic: the same messages and events give the same proposals. English cues only (a mail in another language
 * yields recurring work and parties from its headers and dates, not deadlines or commitments from its words).
 */
import { createHash } from 'node:crypto';
import { rruleInWords, type IcsEvent } from './ics.js';

export type SignalKind = 'recurring' | 'party' | 'deadline' | 'commitment';

export interface Evidence {
  readonly sourceId: string;
  readonly filename: string;
  /** The words, as the message or event has them. */
  readonly quote: string;
  /** When the message was sent or the event changed. */
  readonly at?: string;
}

export interface WorkSignal {
  /** Stable: the same finding has the same id on every scan. */
  readonly signalId: string;
  readonly kind: SignalKind;
  /** The proposal in plain words. */
  readonly statement: string;
  /** The facts behind it, for a person to check or a workflow to use. */
  readonly details: Readonly<Record<string, string | number | readonly string[]>>;
  readonly evidence: readonly Evidence[];
}

export interface Address {
  readonly name?: string;
  readonly email: string;
}

export interface MailMessage {
  readonly sourceId: string;
  readonly filename: string;
  readonly from?: Address;
  readonly to: readonly Address[];
  readonly cc: readonly Address[];
  /** ISO date-time the message was sent. */
  readonly date?: string;
  readonly subject: string;
  readonly body: string;
}

export interface CalendarItem {
  readonly sourceId: string;
  readonly filename: string;
  readonly event: IcsEvent;
  /** The file's text, so a quote is the file's own words. */
  readonly raw: string;
  readonly at?: string;
}

export interface SignalInputs {
  readonly messages: readonly MailMessage[];
  readonly events: readonly CalendarItem[];
  /** The team's own mail domains (from its connected mailboxes and calendars): who "we" are. */
  readonly ownDomains: readonly string[];
  readonly ownAddresses: readonly string[];
}

const id = (...parts: string[]) => `sig_${createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 24)}`;
const day = 86_400_000;
const dateOnly = (iso: string) => iso.slice(0, 10);
const domainOf = (email: string) => (email.split('@')[1] ?? '').toLowerCase();
/** Mail services where an address is one person, not an organisation. */
const PERSONAL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yahoo.co.in',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'rediffmail.com',
  'zoho.com',
]);
const AUTOMATED = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|bounce)/i;

/** "Name <a@b.c>, d@e.f" as addresses. */
export function addresses(header: string | undefined): Address[] {
  if (header === undefined) return [];
  const out: Address[] = [];
  for (const part of header.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
    const m = /^\s*"?([^"<]*?)"?\s*<([^>\s]+@[^>\s]+)>\s*$/.exec(part) ?? /^\s*()([^\s<>]+@[^\s<>]+)\s*$/.exec(part);
    if (m === null) continue;
    const name = m[1]!.trim();
    out.push({ ...(name !== '' ? { name } : {}), email: m[2]!.toLowerCase() });
  }
  return out;
}

// --------------------------------------------------------------------------------------------------------------------- dates

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const monthIndex = (w: string) => MONTHS.findIndex((m) => m.startsWith(w.toLowerCase().slice(0, 3)));
const iso = (y: number, m: number, d: number): string | undefined => {
  const t = Date.UTC(y, m, d);
  const x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === m && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : undefined;
};

/**
 * The first date a sentence names, read against the day it was written: an ISO date, a day and month in words, a numeric date
 * (day first, as written in India and most of the world; one that cannot be day first is month first), a weekday ("by Friday": the
 * next one), today, tomorrow, the end of the week or month, or "within N days".
 */
export function dateIn(sentence: string, written: string): { date: string; words: string } | undefined {
  const base = new Date(`${dateOnly(written)}T00:00:00Z`);
  const y0 = base.getUTCFullYear();
  const s = sentence.toLowerCase();
  let m: RegExpExecArray | null;
  if ((m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s)) !== null) {
    const d = iso(+m[1]!, +m[2]! - 1, +m[3]!);
    if (d !== undefined) return { date: d, words: m[0] };
  }
  const yearAfter = (mo: number, dd: number, y?: number) => {
    if (y !== undefined) return iso(y < 100 ? 2000 + y : y, mo, dd);
    const d = iso(y0, mo, dd);
    // a day and month with no year is the next one on or after the day it was written (allowing a week back)
    return d !== undefined && Date.parse(d) < base.getTime() - 7 * day ? iso(y0 + 1, mo, dd) : d;
  };
  if (
    (m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?(?:\s+(\d{4}))?\b/.exec(
      s,
    )) !== null
  ) {
    const d = yearAfter(monthIndex(m[2]!), +m[1]!, m[3] !== undefined ? +m[3] : undefined);
    if (d !== undefined) return { date: d, words: m[0].trim() };
  }
  if (
    (m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?(?:\s+(\d{4}))?\b/.exec(s)) !==
    null
  ) {
    const d = yearAfter(monthIndex(m[1]!), +m[2]!, m[3] !== undefined ? +m[3] : undefined);
    if (d !== undefined) return { date: d, words: m[0].trim() };
  }
  if ((m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/.exec(s)) !== null) {
    const a = +m[1]!;
    const b = +m[2]!;
    const y = +m[3]!;
    const d = a > 12 || b <= 12 ? yearAfter(b - 1, a, y) : yearAfter(a - 1, b, y);
    if (d !== undefined) return { date: d, words: m[0] };
  }
  const add = (n: number) => new Date(base.getTime() + n * day).toISOString().slice(0, 10);
  if ((m = /\b(today|end of (?:the )?day|eod|cob|close of business)\b/.exec(s)) !== null) return { date: add(0), words: m[0] };
  if ((m = /\btomorrow\b/.exec(s)) !== null) return { date: add(1), words: m[0] };
  if ((m = /\bwithin (\d{1,3}) (?:working |business )?days?\b/.exec(s)) !== null) return { date: add(+m[1]!), words: m[0] };
  if ((m = /\b(?:end of (?:the |this )?week|eow)\b/.exec(s)) !== null) return { date: add((5 - base.getUTCDay() + 7) % 7), words: m[0] };
  if ((m = /\b(?:end of (?:the |this )?month|month[- ]end|eom)\b/.exec(s)) !== null)
    return { date: new Date(Date.UTC(y0, base.getUTCMonth() + 1, 0)).toISOString().slice(0, 10), words: m[0] };
  // "by the 25th": the next such day of a month, on or after the day it was written
  if (
    (m =
      /\b(?:by|before|on|until|till|due)\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/.exec(
        s,
      )) !== null
  ) {
    const dd = +m[1]!;
    for (let k = 0; k < 3; k++) {
      const mo = base.getUTCMonth() + k;
      const d = iso(y0 + Math.floor(mo / 12), mo % 12, dd);
      if (d !== undefined && Date.parse(d) >= base.getTime()) return { date: d, words: m[0] };
    }
  }
  if ((m = /\b(?:by|before|on|this|next|until|till)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(s)) !== null) {
    const want = WEEKDAYS.indexOf(m[1]!);
    let n = (want - base.getUTCDay() + 7) % 7;
    if (n === 0) n = 7;
    if (m[0].startsWith('next') && n < 7) n += 7;
    return { date: add(n), words: m[0] };
  }
  return undefined;
}

// --------------------------------------------------------------------------------------------------------------------- text

/** Sentences of a message body, without what it quotes from earlier messages and without its signature. */
export function sentencesOf(body: string): string[] {
  // paragraphs (a blank line ends one); a greeting or sign-off line ("Hello,", "Thanks,") is not part of any sentence
  const paragraphs: string[][] = [[]];
  for (const raw of body.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (/^>/.test(line)) continue; // quoted reply
    if (/^(on .+wrote:|-{2,}\s*original message|from:\s.+|sent from my )/i.test(line)) break; // the earlier message starts
    if (/^(--|__)$/.test(line)) break; // signature
    if (line === '' || (line.length <= 40 && /,$/.test(line))) {
      paragraphs.push([]);
      continue;
    }
    paragraphs[paragraphs.length - 1]!.push(line);
  }
  return paragraphs
    .filter((p) => p.length > 0)
    .flatMap((p) =>
      p
        .join(' ')
        .replace(/\s+/g, ' ')
        .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/),
    )
    .map((x) => x.trim())
    .filter((x) => x.length >= 8 && x.length <= 600);
}

const DEADLINE = /\b(due|deadline|no later than|latest by|not later than|by|before|until|till|expires?|expiry|within \d+)\b/i;
const PROMISE =
  /\b(i will|i'll|i’ll|we will|we'll|we’ll|i shall|we shall|will (?:send|share|revert|get back|confirm|update|submit|pay|file|call|arrange|prepare|review|check))\b/i;
const NOT_A_PROMISE = /\b(if (?:i|we) |would|could|will you|can you|could you|won't|will not|please)\b/i;
const quoteOf = (s: string) => (s.length > 300 ? `${s.slice(0, 297)}…` : s);

/** A subject's pattern: replies and forwards stripped, dates and numbers made alike, so a monthly message matches itself. */
export function subjectPattern(subject: string): string {
  return subject
    .toLowerCase()
    .replace(/^\s*((re|fw|fwd|aw|wg)\s*:\s*)+/i, '')
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/g, '#')
    .replace(/\b(q[1-4]|h[12]|fy\s?\d{2,4}(-\d{2,4})?)\b/g, '#')
    .replace(/\d+/g, '#')
    .replace(/[#\s/._-]*#[#\s/._-]*/g, ' # ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cadence(gapDays: number): string | undefined {
  if (gapDays >= 0.7 && gapDays <= 1.5) return 'day';
  if (gapDays >= 6 && gapDays <= 8) return 'week';
  if (gapDays >= 13 && gapDays <= 16) return 'two weeks';
  if (gapDays >= 26 && gapDays <= 35) return 'month';
  if (gapDays >= 84 && gapDays <= 98) return 'quarter';
  return undefined;
}

const who = (a: Address) => (a.name !== undefined ? `${a.name} <${a.email}>` : a.email);
const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const icsLine = (raw: string, prop: string): string | undefined =>
  raw
    .replace(/\r\n[ \t]/g, '')
    .split(/\r?\n/)
    .find((l) => l.toUpperCase().startsWith(`${prop}:`) || l.toUpperCase().startsWith(`${prop};`));

// --------------------------------------------------------------------------------------------------------------------- signals

export function workSignals(i: SignalInputs): WorkSignal[] {
  const own = new Set(i.ownDomains.map((d) => d.toLowerCase()));
  const ownAddr = new Set(i.ownAddresses.map((a) => a.toLowerCase()));
  const isOurs = (a: Address) => ownAddr.has(a.email) || (own.has(domainOf(a.email)) && !PERSONAL_DOMAINS.has(domainOf(a.email)));
  const out: WorkSignal[] = [];

  // recurring: meetings that repeat
  for (const c of i.events) {
    const e = c.event;
    if (e.rrule === undefined || e.cancelled) continue;
    const every = rruleInWords(e.rrule);
    if (every === undefined) continue;
    const people = [
      ...(e.organizer?.email !== undefined ? [e.organizer as Address] : []),
      ...e.attendees.filter((a): a is Address => a.email !== undefined),
    ];
    out.push({
      signalId: id('recurring', 'event', e.uid),
      kind: 'recurring',
      statement: `“${e.summary || 'An untitled event'}” happens ${every}${
        people.length > 0
          ? `, with ${people
              .slice(0, 4)
              .map((p) => p.name ?? p.email)
              .join(', ')}${people.length > 4 ? ` and ${people.length - 4} more` : ''}`
          : ''
      }.`,
      details: {
        what: e.summary,
        every,
        ...(e.start !== undefined ? { from: dateOnly(e.start) } : {}),
        people: people.map(who),
        source: 'calendar',
      },
      evidence: [
        {
          sourceId: c.sourceId,
          filename: c.filename,
          quote: [icsLine(c.raw, 'SUMMARY'), icsLine(c.raw, 'RRULE')].filter((x): x is string => x !== undefined).join(' · '),
          ...(c.at !== undefined ? { at: c.at } : {}),
        },
      ],
    });
  }

  // recurring: a message that arrives from the same sender on a cadence
  const bySender = new Map<string, MailMessage[]>();
  for (const m of i.messages) {
    if (m.from === undefined || m.date === undefined) continue;
    const pattern = subjectPattern(m.subject);
    if (pattern.replace(/[#\s]/g, '').length < 3) continue;
    const key = `${m.from.email}\u0000${pattern}`;
    bySender.set(key, [...(bySender.get(key) ?? []), m]);
  }
  for (const [key, list] of bySender) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => a.date!.localeCompare(b.date!));
    const gaps = sorted.slice(1).map((m, k) => (Date.parse(m.date!) - Date.parse(sorted[k]!.date!)) / day);
    const mid = median(gaps);
    const unit = cadence(mid);
    if (unit === undefined || gaps.some((g) => Math.abs(g - mid) > Math.max(1, mid * 0.4))) continue;
    const from = sorted[0]!.from!;
    out.push({
      signalId: id('recurring', 'mail', key),
      kind: 'recurring',
      statement: `“${sorted.at(-1)!.subject}” arrives from ${from.name ?? from.email} about every ${unit} (${sorted.length} times, ${dateOnly(sorted[0]!.date!)} to ${dateOnly(sorted.at(-1)!.date!)}).`,
      details: { what: sorted.at(-1)!.subject, every: unit, from: who(from), times: sorted.length, source: 'mail' },
      evidence: sorted.slice(-4).map((m) => ({ sourceId: m.sourceId, filename: m.filename, quote: `Subject: ${m.subject}`, at: m.date! })),
    });
  }

  // parties: who the work is done with (an organisation by its mail domain; a person on a personal mail service)
  interface Party {
    readonly people: Map<string, Address>;
    readonly messages: Set<string>;
    readonly meetings: Set<string>;
    /** Meetings that repeat: one series is ongoing work with the party, not a single contact. */
    readonly series: Set<string>;
    readonly evidence: Evidence[];
  }
  const parties = new Map<string, Party>();
  const meet = (
    a: Address,
    src: { sourceId: string; filename: string; at?: string },
    how: 'message' | 'meeting',
    quote: string,
    repeats = false,
  ) => {
    if (isOurs(a) || AUTOMATED.test(a.email)) return;
    const d = domainOf(a.email);
    if (d === '') return;
    const key = PERSONAL_DOMAINS.has(d) ? a.email : d;
    const p: Party = parties.get(key) ?? { people: new Map(), messages: new Set(), meetings: new Set(), series: new Set(), evidence: [] };
    p.people.set(a.email, p.people.get(a.email) ?? a);
    (how === 'message' ? p.messages : p.meetings).add(src.sourceId);
    if (repeats) p.series.add(src.sourceId);
    if (p.evidence.length < 3 && !p.evidence.some((e) => e.sourceId === src.sourceId))
      p.evidence.push({ sourceId: src.sourceId, filename: src.filename, quote, ...(src.at !== undefined ? { at: src.at } : {}) });
    parties.set(key, p);
  };
  for (const m of i.messages) {
    const src = { sourceId: m.sourceId, filename: m.filename, ...(m.date !== undefined ? { at: m.date } : {}) };
    if (m.from !== undefined) meet(m.from, src, 'message', `From: ${who(m.from)}`);
    for (const a of [...m.to, ...m.cc]) meet(a, src, 'message', `To: ${who(a)}`);
  }
  for (const c of i.events) {
    const e = c.event;
    const src = { sourceId: c.sourceId, filename: c.filename, ...(c.at !== undefined ? { at: c.at } : {}) };
    for (const a of [
      ...(e.organizer?.email !== undefined ? [e.organizer as Address] : []),
      ...e.attendees.filter((x): x is Address => x.email !== undefined),
    ])
      meet(
        a,
        src,
        'meeting',
        `${icsLine(c.raw, 'SUMMARY') ?? 'SUMMARY:'} · ${a.name ?? ''} <${a.email}>`.replace(' ·  <', ' · <'),
        e.rrule !== undefined,
      );
  }
  for (const [key, p] of parties) {
    if (p.messages.size + p.meetings.size + p.series.size < 2) continue;
    const people = [...p.people.values()];
    const personal = key.includes('@');
    const name = personal ? (people[0]!.name ?? key) : key;
    const counts = [
      ...(p.messages.size > 0 ? [`${p.messages.size} ${p.messages.size === 1 ? 'message' : 'messages'}`] : []),
      ...(p.meetings.size > 0
        ? [
            `${p.meetings.size} ${p.meetings.size === 1 ? 'meeting' : 'meetings'}${p.series.size > 0 ? ` (${p.series.size === p.meetings.size ? (p.series.size === 1 ? 'it repeats' : 'all repeat') : `${p.series.size} repeat`})` : ''}`,
          ]
        : []),
    ].join(' and ');
    out.push({
      signalId: id('party', key),
      kind: 'party',
      statement: personal
        ? `${name} (${key}) is someone the team works with: ${counts}.`
        : `${key} is an organisation the team works with: ${counts}, with ${people
            .slice(0, 4)
            .map((x) => x.name ?? x.email)
            .join(', ')}${people.length > 4 ? ` and ${people.length - 4} more` : ''}.`,
      details: {
        party: key,
        kind: personal ? 'person' : 'organisation',
        people: people.map(who),
        messages: p.messages.size,
        meetings: p.meetings.size,
        repeatingMeetings: p.series.size,
      },
      evidence: p.evidence,
    });
  }

  // deadlines and commitments, sentence by sentence
  const texts: { src: Evidence; from?: Address; written: string; sentences: string[]; subject: string }[] = [
    ...i.messages
      .filter((m) => m.date !== undefined)
      .map((m) => ({
        src: { sourceId: m.sourceId, filename: m.filename, quote: '', at: m.date! },
        ...(m.from !== undefined ? { from: m.from } : {}),
        written: m.date!,
        sentences: sentencesOf(m.body),
        subject: m.subject,
      })),
    ...i.events
      .filter((c) => c.event.description !== undefined && (c.at ?? c.event.start) !== undefined)
      .map((c) => ({
        src: { sourceId: c.sourceId, filename: c.filename, quote: '', ...(c.at !== undefined ? { at: c.at } : {}) },
        ...(c.event.organizer?.email !== undefined ? { from: c.event.organizer as Address } : {}),
        written: (c.at ?? c.event.start)!,
        sentences: sentencesOf(c.event.description!),
        subject: c.event.summary,
      })),
  ];
  for (const t of texts) {
    for (const s of t.sentences) {
      const date = dateIn(s, t.written);
      const ours = t.from !== undefined && isOurs(t.from);
      if (ours && PROMISE.test(s) && !NOT_A_PROMISE.test(s)) {
        const by = t.from!;
        out.push({
          signalId: id('commitment', t.src.sourceId, s),
          kind: 'commitment',
          statement: `${by.name ?? by.email} said: “${quoteOf(s)}”${date !== undefined ? ` (by ${date.date})` : ''}.`,
          details: { by: who(by), ...(date !== undefined ? { due: date.date } : {}), subject: t.subject, written: dateOnly(t.written) },
          evidence: [{ ...t.src, quote: quoteOf(s) }],
        });
        continue;
      }
      if (date !== undefined && DEADLINE.test(s) && !/^\s*(on|sent|date)\b/i.test(s)) {
        out.push({
          signalId: id('deadline', t.src.sourceId, s),
          kind: 'deadline',
          statement: `Due ${date.date}: “${quoteOf(s)}”${t.from !== undefined ? ` (${t.from.name ?? t.from.email}, “${t.subject}”)` : ''}.`,
          details: {
            due: date.date,
            ...(t.from !== undefined ? { from: who(t.from) } : {}),
            subject: t.subject,
            written: dateOnly(t.written),
            words: date.words,
          },
          evidence: [{ ...t.src, quote: quoteOf(s) }],
        });
      }
    }
  }
  const order: Readonly<Record<SignalKind, number>> = { recurring: 0, deadline: 1, commitment: 2, party: 3 };
  return out.sort(
    (a, b) =>
      order[a.kind] - order[b.kind] ||
      String(a.details['due'] ?? '').localeCompare(String(b.details['due'] ?? '')) ||
      a.statement.localeCompare(b.statement),
  );
}
