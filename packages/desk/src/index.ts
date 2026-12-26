/**
 * What another company, or the assistant it uses, may ask this business (ADR 0118), and how the answer reads. Every answer is made from
 * records, in fixed words. No model reads the question or writes the answer, so nothing written in a question can change what is said.
 */
export * from './protocol.js';

/** The kinds a business can switch on, one by one, for each company. Asking a person is always possible. */
export const KINDS = ['answers', 'open', 'received', 'account', 'letters', 'rate', 'word'] as const;
export type Kind = (typeof KINDS)[number];

export interface DeskLine {
  readonly reference: string;
  readonly amount: number;
  readonly received: number;
  readonly outstanding: number;
  readonly dueDate?: string;
  /** `closed`: nothing more is asked for; `person`: only a person here speaks about it. */
  readonly state: 'open' | 'paid' | 'more_than_due' | 'disputed' | 'cancelled' | 'person';
  /** The day the last money for it came in. */
  readonly lastCame?: string;
}
export interface DeskAnswer {
  readonly kind: Kind | 'person';
  /** One sentence a person can act on. */
  readonly say: string;
  /** More, a line each. */
  readonly lines: readonly string[];
  /** The same as data, for an assistant that will use it. */
  readonly data: Readonly<Record<string, unknown>>;
  /** What the records cannot say, and where to go with it. */
  readonly limits?: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dayInWords = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export function money(n: number, currency: string): string {
  const s = Math.abs(n).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-GB', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${n < 0 ? '-' : ''}${currency === 'INR' ? '₹' : `${currency} `}${s}`;
}
const PERSON = 'If this is not what your records show, ask a person here.';
const key = (r: string) => r.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** `lines` are this company's only. Written-off and cancelled ones are not named as open. */
export function openAnswer(lines: readonly DeskLine[], currency: string, today: string, from: string): DeskAnswer {
  const open = lines
    .filter((l) => (l.state === 'open' || l.state === 'disputed') && l.outstanding > 0)
    .sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  const total = Math.round(open.reduce((n, l) => n + l.outstanding, 0) * 100) / 100;
  const say =
    open.length === 0
      ? `Nothing is open between you and ${from} in our records of ${dayInWords(today)}.`
      : `${money(total, currency)} is open on ${open.length === 1 ? 'one line' : `${open.length} lines`}, by our records of ${dayInWords(today)}.`;
  return {
    kind: 'open',
    say,
    lines: open.map(
      (l) =>
        `${l.reference}: ${money(l.outstanding, currency)}${l.received > 0 ? ` of ${money(l.amount, currency)}, ${money(l.received, currency)} has come in` : ''}${
          l.dueDate !== undefined ? `, due ${dayInWords(l.dueDate)}` : ''
        }${l.state === 'disputed' ? ', not agreed between us yet' : ''}`,
    ),
    data: {
      currency,
      asOf: today,
      total,
      lines: open.map((l) => ({
        reference: l.reference,
        amount: l.amount,
        received: l.received,
        open: l.outstanding,
        due: l.dueDate ?? null,
        agreed: l.state !== 'disputed',
      })),
    },
    limits: PERSON,
  };
}

/** Whether money for one reference came in. A reference of another company is answered as one we do not have. */
export function receivedAnswer(reference: string, lines: readonly DeskLine[], currency: string, today: string): DeskAnswer {
  const l = lines.find((x) => key(x.reference) === key(reference));
  const base = { kind: 'received' as const, lines: [], limits: PERSON };
  if (l === undefined)
    return {
      ...base,
      say: `We have no line with the reference “${reference}” for you. Check how it is written, or ask a person here.`,
      data: { reference, found: false },
    };
  const data = {
    reference: l.reference,
    found: true,
    state: l.state,
    amount: l.amount,
    received: l.received,
    open: l.state === 'person' || l.state === 'cancelled' ? null : l.outstanding,
    currency,
    asOf: today,
  };
  const when = l.lastCame !== undefined ? ` on ${dayInWords(l.lastCame)}` : '';
  const say = {
    paid: `Yes. ${money(l.received, currency)} for ${l.reference} came in${when}. Nothing more is open on it.`,
    more_than_due: `Yes. ${money(l.received, currency)} for ${l.reference} came in${when}. That is more than the ${money(l.amount, currency)} asked for.`,
    open:
      l.received > 0
        ? `In part. ${money(l.received, currency)} of ${money(l.amount, currency)} for ${l.reference} came in${when}, and ${money(l.outstanding, currency)} is open.`
        : `Not yet. No payment has been put to ${l.reference}, and ${money(l.outstanding, currency)} is open${l.dueDate !== undefined ? `, due ${dayInWords(l.dueDate)}` : ''}.`,
    disputed: `We do not agree on ${l.reference} yet: ${money(l.outstanding, currency)} is open. A person here can speak about it.`,
    cancelled: `${l.reference} was cancelled. Nothing is asked for it.`,
    person: `A person here speaks about ${l.reference}. Ask them.`,
  }[l.state];
  return {
    ...base,
    say,
    data,
    ...(l.state === 'open' && l.received === 0
      ? { limits: 'If you have paid it, a payment may be here without its reference: ask a person, and say when you paid and how much.' }
      : {}),
  };
}

export type AccountCheck = 'ours' | 'not_ours' | 'cannot_tell' | 'not_an_account';
export function accountAnswer(check: AccountCheck, from: string, asked: string): DeskAnswer {
  const say = {
    ours: `Yes. ${from} is paid at the account ${asked}.`,
    not_ours: `No. ${from} is not paid at the account ${asked}. Do not pay it. Tell us who gave it to you, by a phone number you already had.`,
    cannot_tell: `We cannot tell from this. ${from} says where it is paid in another form of number. Do not pay it before a person here has answered.`,
    not_an_account: 'This does not read as an account. Give the number, the IBAN or the payment address alone.',
  }[check];
  return { kind: 'account', say, lines: [], data: { answer: check } };
}

export interface SentLetter {
  readonly at: string;
  readonly subject: string;
}
export function lettersAnswer(sent: readonly SentLetter[], from: string): DeskAnswer {
  const last = [...sent].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20);
  return {
    kind: 'letters',
    say: last.length === 0 ? `${from} has sent you nothing through XO.` : `These are the last letters ${from} sent you through XO.`,
    lines: last.map((l) => `${dayInWords(l.at.slice(0, 10))}: ${l.subject}`),
    data: { letters: last.map((l) => ({ date: l.at.slice(0, 10), subject: l.subject })) },
    limits: 'A letter that is not here can still be ours, sent another way. If one asks you to pay somewhere new, ask a person here first.',
  };
}

export interface AgreedRate {
  readonly rate: number;
  readonly per: string;
  readonly from: string;
  readonly startsWith?: string;
}
export function rateAnswer(rates: readonly AgreedRate[], from: string): DeskAnswer {
  const words = (r: AgreedRate) =>
    `${r.rate}${r.per === 'percent' ? '%' : ' each'} from ${dayInWords(r.from)}${r.startsWith !== undefined ? `, for references that start with ${r.startsWith}` : ''}`;
  return {
    kind: 'rate',
    say:
      rates.length === 0
        ? `${from} has no rate agreed with you on record.`
        : `By our records, this is the rate agreed between you and ${from}.`,
    lines: rates.map(words),
    data: { rates: rates.map((r) => ({ rate: r.rate, per: r.per, from: r.from, startsWith: r.startsWith ?? null })) },
    limits: PERSON,
  };
}

export interface SaidWord {
  readonly what: string;
  readonly by: string;
  readonly state: 'ahead' | 'soon' | 'late' | 'kept' | 'kept_late' | 'dropped';
  readonly doneAt?: string;
}
export function wordAnswer(words: readonly SaidWord[], from: string): DeskAnswer {
  const open = words.filter((w) => w.state === 'ahead' || w.state === 'soon' || w.state === 'late');
  const done = words.filter((w) => w.state === 'kept' || w.state === 'kept_late');
  return {
    kind: 'word',
    say:
      open.length === 0
        ? `${from} has nothing open that it said it would do for you.`
        : `${from} said it would do ${open.length === 1 ? 'one thing' : `${open.length} things`} for you.`,
    lines: [
      ...open.map(
        (w) => `${w.what}, by ${dayInWords(w.by)}${w.state === 'late' ? '. That day has passed, and it is not marked as done' : ''}`,
      ),
      ...done.slice(0, 5).map((w) => `Done${w.doneAt !== undefined ? ` on ${dayInWords(w.doneAt.slice(0, 10))}` : ''}: ${w.what}`),
    ],
    data: { open: open.map((w) => ({ what: w.what, by: w.by, late: w.state === 'late' })), done: done.length },
  };
}

/** A question a person here answered once for everybody who asks: a price, opening hours, how to send something back. */
export interface GivenAnswer {
  readonly question: string;
  readonly answer: string;
  /** The day a person last said it holds. */
  readonly on: string;
}
export function answersAnswer(all: readonly GivenAnswer[], from: string): DeskAnswer {
  return {
    kind: 'answers',
    say: all.length === 0 ? `${from} has not answered anything for everybody yet.` : `${from} has answered these for everybody who asks.`,
    lines: all.map((a) => `${a.question} ${a.answer} (${dayInWords(a.on)})`),
    data: { answers: all.map((a) => ({ question: a.question, answer: a.answer, on: a.on })) },
    limits: 'If yours is not among them, ask a person here.',
  };
}

/** What an assistant or a page reads: the sentence, the lines under it, and what the records cannot say. */
export const inWords = (a: DeskAnswer): string =>
  [a.say, ...a.lines.map((l) => `- ${l}`), ...(a.limits !== undefined ? [a.limits] : [])].join('\n');
