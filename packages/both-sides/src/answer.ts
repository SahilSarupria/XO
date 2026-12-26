import { createHash } from 'node:crypto';
import { SAYS, type LineAnswer, type Reply, type Request, type Says } from './types.js';

export class AnswerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnswerError';
  }
}

const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object')
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(',')}}`;
  return JSON.stringify(v);
};
/** The same words and figures have the same digest, on either side. */
export const digestOf = (v: unknown): string => createHash('sha256').update(canonical(v)).digest('hex');

const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim()
    .slice(0, max);
  return t === '' ? undefined : t;
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | undefined => {
  const t = text(v, 10);
  if (t === undefined) return undefined;
  if (!DAY.test(t) || Number.isNaN(Date.parse(`${t}T00:00:00Z`))) throw new AnswerError('a date is written YYYY-MM-DD');
  return t;
};

/** An amount as people type it: `1,20,000.50`, `₹ 500`, `(200)` for minus 200. Undefined when it is not one. */
export function amountOf(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const t = v
    .replace(/[\s\u00A0]/g, '')
    .replace(/^(?:₹|\$|€|£|¥|rs\.?|inr|usd|eur|gbp)/i, '')
    .replace(/(?:\/-|cr|dr)$/i, '');
  const m = /^(\()?(-?\d{1,3}(?:,\d{2,3})*(?:\.\d+)?|-?\d+(?:\.\d+)?)(\))?$/.exec(t);
  if (m === null || (m[1] === undefined) !== (m[3] === undefined)) return undefined;
  const n = Number(m[2]!.replace(/,/g, ''));
  return Number.isFinite(n) && Math.abs(n) < 1e15 ? (m[1] !== undefined ? -Math.abs(n) : n) : undefined;
}

/** Checks one side's answers against what was asked. Only lines of the request, each once; every line need not be answered. */
export function parseReply(request: Request, raw: unknown, via: Reply['via'], at: string): Reply {
  if (typeof raw !== 'object' || raw === null) throw new AnswerError('an answer is an object');
  const r = raw as Record<string, unknown>;
  const by = (typeof r['by'] === 'object' && r['by'] !== null ? r['by'] : {}) as Record<string, unknown>;
  const name = text(by['name'], 120);
  if (name === undefined) throw new AnswerError('say who is answering');
  const email = text(by['email'], 254);
  if (email !== undefined && !/^[^\s@<>]{1,64}@[^\s@<>]{1,253}$/.test(email)) throw new AnswerError('that is not an email address');
  const role = text(by['role'], 120);
  if (!Array.isArray(r['answers'])) throw new AnswerError('"answers" is a list');
  const known = new Map(request.lines.map((l) => [l.id, l] as const));
  const seen = new Set<string>();
  const answers: LineAnswer[] = [];
  for (const a of r['answers'] as unknown[]) {
    if (typeof a !== 'object' || a === null) throw new AnswerError('each answer is an object');
    const x = a as Record<string, unknown>;
    const line = typeof x['line'] === 'string' ? x['line'] : '';
    const asked = known.get(line);
    if (asked === undefined) throw new AnswerError('an answer names a line that was not asked about');
    if (seen.has(line)) throw new AnswerError(`${asked.reference} is answered twice`);
    seen.add(line);
    const says = x['says'];
    if (!SAYS.includes(says as Says)) throw new AnswerError(`${asked.reference}: choose one of the answers`);
    const given = x['amount'] !== undefined && x['amount'] !== '' ? amountOf(x['amount']) : undefined;
    if (x['amount'] !== undefined && x['amount'] !== '' && given === undefined)
      throw new AnswerError(`${asked.reference}: that is not an amount`);
    const note = text(x['note'], 500);
    if (says === 'different' && given === undefined) throw new AnswerError(`${asked.reference}: give the amount you have`);
    if (says === 'dispute' && note === undefined) throw new AnswerError(`${asked.reference}: say why you do not accept it`);
    const date = says === 'paid' || says === 'agree' ? day(x['date']) : undefined;
    if (says === 'agree' && date !== undefined && date < at.slice(0, 10))
      throw new AnswerError(`${asked.reference}: the day you will pay is still to come`);
    const reference = says === 'paid' ? text(x['reference'], 120) : undefined;
    answers.push({
      line,
      says: says as Says,
      ...((says === 'different' || says === 'paid') && given !== undefined ? { amount: given } : {}),
      ...(date !== undefined ? { date } : {}),
      ...(reference !== undefined ? { reference } : {}),
      ...(note !== undefined ? { note } : {}),
    });
  }
  if (answers.length === 0) throw new AnswerError('answer at least one line');
  const note = text(r['note'], 1000);
  return {
    at,
    by: { name, ...(email !== undefined ? { email } : {}), ...(role !== undefined ? { role } : {}) },
    via,
    answers,
    ...(note !== undefined ? { note } : {}),
  };
}

export interface AnsweredLine {
  readonly line: string;
  readonly answer?: LineAnswer;
  /** When the answer that stands was given. */
  readonly at?: string;
  /** The asker has taken the answer into its own records. */
  readonly taken: boolean;
}

export interface Standing {
  readonly lines: readonly AnsweredLine[];
  readonly counts: Readonly<Record<Says | 'waiting', number>>;
  /** Amounts as the asker has them, by answer. */
  readonly amounts: Readonly<Record<Says | 'waiting', number>>;
  readonly answered: number;
  readonly of: number;
  readonly firstReplyAt?: string;
  readonly lastReplyAt?: string;
}

/** Where a request stands: the latest answer to each line. A line answered again after it was taken is open again. */
export function standingOf(request: Request, replies: readonly Reply[], taken: Readonly<Record<string, string>> = {}): Standing {
  const ordered = [...replies].sort((a, b) => a.at.localeCompare(b.at));
  const latest = new Map<string, { answer: LineAnswer; at: string }>();
  for (const r of ordered) for (const a of r.answers) latest.set(a.line, { answer: a, at: r.at });
  const zero = () => ({ agree: 0, different: 0, paid: 0, dispute: 0, no_record: 0, waiting: 0 });
  const counts = zero();
  const amounts = zero();
  const lines = request.lines.map((l): AnsweredLine => {
    const a = latest.get(l.id);
    const k = a?.answer.says ?? 'waiting';
    counts[k]++;
    amounts[k] = Math.round((amounts[k] + (l.amount ?? 0)) * 100) / 100;
    return {
      line: l.id,
      ...(a !== undefined ? { answer: a.answer, at: a.at } : {}),
      taken: a !== undefined && (taken[l.id] ?? '') >= a.at,
    };
  });
  return {
    lines,
    counts,
    amounts,
    answered: lines.filter((l) => l.answer !== undefined).length,
    of: lines.length,
    ...(ordered[0] !== undefined ? { firstReplyAt: ordered[0].at, lastReplyAt: ordered.at(-1)!.at } : {}),
  };
}
