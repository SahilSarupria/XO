/**
 * ADR 0117 — everything settled with one company, on one page, and what to know before talking to them.
 *
 * It keeps nothing of its own. Every line is read from where it is kept: the ledgers and what was promised in them, the rates agreed,
 * what they answered from their side, where they are paid, the exceptions made for them and why, and the note a colleague left. The
 * first lines are the ones that would change what a person says on the phone, in a fixed order; no model writes them and nothing
 * scores the company.
 */
import { partyKey } from '@xo/agreements';
import { standingOf } from '@xo/both-sides';
import { NotFoundError } from '@xo/errors';
import type { CompanyWord, LedgerState } from '@xo/ledger';
import type { Decision } from '@xo/precedents';
import { everyInWords } from '@xo/rhythm';
import { heldByLedger, liveTerms } from '../agreements/service.js';
import { listAsked } from '../both-sides/service.js';
import { book, companySubject, noteOn } from '../know-how/service.js';
import { bookOf } from '../ledgers/promises.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import { allAccounts, namedAgain, theirWord, warningsIn, type CompanyAccounts } from '../paid-at/service.js';
import { allDecisions, type KeptDecision } from '../precedents/service.js';
import { waitingQuestions, listQuestions } from '../desk/service.js';
import { wordsNow } from '../own-word/service.js';
import { rhythms } from '../quiet/service.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { knownCompanies, type Here } from './known.js';

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const DONE = new Set(['paid', 'overpaid', 'written_off', 'reversed']);
export const idOf = (company: string) => companySubject(company).id;

export interface Owes {
  readonly ledgerId: string;
  readonly ledger: string;
  readonly currency: string;
  readonly open: number;
  readonly overdue: number;
  readonly lines: number;
  readonly overdueLines: number;
  /** Days the longest overdue line has been. */
  readonly longest: number;
  readonly disputed: number;
}
function owesIn(d: LedgerDefinition, st: LedgerState, key: string): Owes | undefined {
  const mine = st.expected.filter((x) => partyKey(x.party) === key);
  if (mine.length === 0) return undefined;
  const open = mine.filter((x) => !DONE.has(x.status) && x.outstanding > 0);
  const overdue = open.filter((x) => x.mark === undefined && (x.daysOverdue ?? 0) > 0);
  const sum = (xs: typeof mine) => r2(xs.reduce((n, x) => n + x.outstanding, 0));
  return {
    ledgerId: d.ledgerId,
    ledger: d.name,
    currency: d.policy.currency,
    open: sum(open),
    overdue: sum(overdue),
    lines: open.length,
    overdueLines: overdue.length,
    longest: Math.max(0, ...overdue.map((x) => x.daysOverdue ?? 0)),
    disputed: open.filter((x) => x.mark === 'disputed').length,
  };
}

export interface CompanyRow {
  readonly companyId: string;
  readonly company: string;
  readonly overdue: readonly { readonly currency: string; readonly amount: number }[];
  /** An account nobody has confirmed, or named again after a person refused it. */
  readonly accountChanged: boolean;
}
export async function listCompanies(c: Here, now = new Date()): Promise<CompanyRow[]> {
  const today = now.toISOString().slice(0, 10);
  const known = await knownCompanies(c);
  for (const x of await allAccounts(c)) if (!known.has(partyKey(x.company))) known.set(partyKey(x.company), x.company);
  const owed = new Map<string, Map<string, number>>();
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  for (const d of await ledgers.list())
    for (const x of (await ledgers.stateAt(d.ledgerId, d.policy, today)).expected) {
      if (DONE.has(x.status) || x.mark !== undefined || (x.daysOverdue ?? 0) <= 0) continue;
      const mine = owed.get(partyKey(x.party)) ?? new Map<string, number>();
      owed.set(partyKey(x.party), mine.set(d.policy.currency, (mine.get(d.policy.currency) ?? 0) + x.outstanding));
    }
  const warned = new Set(warningsIn(await allAccounts(c)).map((w) => partyKey(w.company)));
  return [...known]
    .map(([key, company]): CompanyRow => ({
      companyId: idOf(company),
      company,
      overdue: [...(owed.get(key) ?? [])].map(([currency, amount]) => ({ currency, amount: r2(amount) })),
      accountChanged: warned.has(key),
    }))
    .sort(
      (a, b) =>
        Number(b.accountChanged) - Number(a.accountChanged) ||
        (b.overdue[0]?.amount ?? 0) - (a.overdue[0]?.amount ?? 0) ||
        a.company.localeCompare(b.company),
    );
}

export type Know =
  | { readonly kind: 'account_changed'; readonly shown: string; readonly was: string | null }
  | { readonly kind: 'account_against_their_word'; readonly shown: string; readonly theirs: string }
  | { readonly kind: 'disputes'; readonly lines: number; readonly currency: string }
  | { readonly kind: 'promise_broken'; readonly payBy: string; readonly amount: number; readonly currency: string }
  | { readonly kind: 'promise_ahead'; readonly payBy: string; readonly amount: number; readonly currency: string }
  | { readonly kind: 'overdue'; readonly amount: number; readonly currency: string; readonly lines: number; readonly longest: number }
  | { readonly kind: 'word'; readonly inWords: string; readonly keeps: boolean }
  | { readonly kind: 'short_of_agreed'; readonly amount: number; readonly currency: string; readonly lines: number }
  | { readonly kind: 'waits_for_them'; readonly since: string; readonly lines: number }
  | { readonly kind: 'answered'; readonly at: string; readonly lines: number }
  | { readonly kind: 'exception'; readonly said: Decision['said']; readonly why: string; readonly at: string }
  /** ADR 0118: something they asked waits for a person here. */
  | { readonly kind: 'asked_us'; readonly at: string; readonly text: string }
  /** ADR 0119: what we said we would do for them. */
  | { readonly kind: 'our_word_late'; readonly what: string; readonly by: string }
  | { readonly kind: 'our_word'; readonly what: string; readonly by: string }
  /** ADR 0120: their work usually comes, and has stopped. */
  | {
      readonly kind: 'quiet';
      readonly every: string;
      readonly last: string;
      readonly each: number;
      readonly currency: string;
      readonly missed: number;
    };

export interface Happened {
  readonly at: string;
  readonly kind:
    | 'paid'
    | 'promised'
    | 'disputed'
    | 'written_off'
    | 'letter'
    | 'reply'
    | 'told'
    | 'asked'
    | 'answered'
    | 'rate'
    | 'account'
    | 'exception'
    | 'note'
    | 'asked_us'
    | 'we_said'
    | 'we_did'
    | 'quiet';
  readonly amount?: number;
  readonly currency?: string;
  readonly text?: string;
}

export interface CompanyPage {
  readonly companyId: string;
  readonly company: string;
  readonly know: readonly Know[];
  readonly owes: readonly Owes[];
  readonly word: readonly (CompanyWord & { readonly ledger: string })[];
  readonly rates: readonly {
    readonly rate: number;
    readonly per: string;
    readonly from: string;
    readonly until: string | null;
    readonly startsWith: string | null;
  }[];
  readonly short: readonly { readonly currency: string; readonly amount: number; readonly lines: number }[];
  readonly accounts: CompanyAccounts | null;
  readonly theirWord: readonly { readonly shown: string; readonly at: string }[];
  readonly exceptions: readonly KeptDecision[];
  readonly happened: readonly Happened[];
}

export async function companyPage(c: Here, companyId: string, now = new Date()): Promise<CompanyPage> {
  const today = now.toISOString().slice(0, 10);
  const known = await knownCompanies(c);
  const accountsAll = await allAccounts(c);
  for (const x of accountsAll) if (!known.has(partyKey(x.company))) known.set(partyKey(x.company), x.company);
  const hit = [...known].find(([, name]) => idOf(name) === companyId);
  if (hit === undefined) throw new NotFoundError('no such company here');
  const [key, company] = hit;
  const is = (name: string) => partyKey(name) === key;
  const happened: Happened[] = [];
  const know: { order: number; k: Know }[] = [];
  const say = (order: number, k: Know) => know.push({ order, k });

  // what they owe, what they promised, and what came
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const owes: Owes[] = [];
  const word: (CompanyWord & { ledger: string })[] = [];
  for (const d of await ledgers.list()) {
    const st = await ledgers.stateAt(d.ledgerId, d.policy, today);
    const o = owesIn(d, st, key);
    if (o === undefined) continue;
    owes.push(o);
    const currency = d.policy.currency;
    if (o.disputed > 0) say(2, { kind: 'disputes', lines: o.disputed, currency });
    if (o.overdue > 0) say(5, { kind: 'overdue', amount: o.overdue, currency, lines: o.overdueLines, longest: o.longest });
    const pb = await bookOf(ledgers, d, today);
    const w = pb.companies.find((x) => is(x.party));
    if (w !== undefined) {
      word.push({ ...w, ledger: d.name });
      if (w.standing !== 'too_new') say(6, { kind: 'word', inWords: w.inWords, keeps: w.standing === 'keeps' });
    }
    for (const p of pb.promises.filter((x) => is(x.party))) {
      happened.push({ at: p.saidAt, kind: 'promised', amount: p.promised, currency, text: p.payBy });
      if (p.state === 'broken') say(3, { kind: 'promise_broken', payBy: p.payBy, amount: r2(p.promised - p.paid), currency });
      if (p.state === 'waiting') say(4, { kind: 'promise_ahead', payBy: p.payBy, amount: r2(p.promised - p.paid), currency });
    }
    const mine = new Set(st.expected.filter((x) => is(x.party)).map((x) => x.id));
    const came = new Map(st.received.map((x) => [x.id, x]));
    const events = await ledgers.events(d.ledgerId);
    const undone = new Set(events.flatMap((e) => (e.type === 'match.undone' ? [e.matchId] : [])));
    for (const e of events) {
      if (e.type === 'match.made') {
        if (undone.has(e.matchId)) continue;
        const amount = e.allocations.filter((a) => mine.has(a.expectedId)).reduce((n, a) => n + a.amount, 0);
        if (amount !== 0) happened.push({ at: came.get(e.receivedId)?.date ?? e.at, kind: 'paid', amount: r2(amount), currency });
      } else if (e.type === 'expected.marked' && mine.has(e.expectedId) && (e.mark === 'disputed' || e.mark === 'written_off'))
        happened.push({ at: e.at, kind: e.mark, ...(e.note !== undefined ? { text: e.note } : {}) });
    }
    const cases = new Set<string>();
    for (const e of await ledgers.caseEvents(d.ledgerId)) {
      if (e.type === 'case.opened' && is(e.party)) cases.add(e.caseId);
      else if (!('caseId' in e) || !cases.has(e.caseId)) continue;
      else if (e.type === 'chaser.sent') happened.push({ at: e.at, kind: 'letter' });
      else if (e.type === 'reply.linked') happened.push({ at: e.at, kind: 'reply' });
      else if (e.type === 'case.told') happened.push({ at: e.at, kind: 'told' });
    }
  }

  // what was agreed
  const rates = (await liveTerms(c)).filter((t) => is(t.party)).sort((a, b) => b.from.localeCompare(a.from));
  for (const t of rates) happened.push({ at: t.recordedAt, kind: 'rate', text: `${t.rate}${t.per === 'percent' ? '%' : ' each'}` });
  const short: { currency: string; amount: number; lines: number }[] = [];
  if (rates.length > 0)
    for (const h of await heldByLedger(c, now)) {
      const p = h.holding.parties.find((x) => is(x.party));
      if (p === undefined || p.missing <= 0) continue;
      const s = { currency: h.ledger.policy.currency, amount: p.missing, lines: p.missingLines };
      short.push(s);
      say(7, { kind: 'short_of_agreed', ...s });
    }

  // what they answered from their side
  for (const a of (await listAsked(c)).filter((x) => is(x.request.to))) {
    happened.push({ at: a.askedAt, kind: 'asked', text: String(a.request.lines.length) });
    for (const r of a.replies) happened.push({ at: r.at, kind: 'answered', text: String(r.answers.length) });
    if (a.status !== 'open' || Date.parse(a.expiresAt) <= now.getTime()) continue;
    const s = standingOf(a.request, a.replies, a.taken);
    const fresh = s.lines.filter((l) => l.answer !== undefined && !l.taken).length;
    if (fresh > 0) say(1, { kind: 'answered', at: s.lastReplyAt!, lines: fresh });
    else if (s.answered < s.of) say(8, { kind: 'waits_for_them', since: a.askedAt, lines: s.of - s.answered });
  }

  // where they are paid
  const accounts = accountsAll.find((x) => is(x.company)) ?? null;
  const own = (await theirWord(c)).get(key) ?? [];
  for (const w of accounts === null ? [] : warningsIn([accounts])) {
    // held against their own word by the whole number (paid-at/service.ts): the last characters can be the same on purpose
    if (own.length > 0 && w.account.heldAgainst !== undefined)
      say(0, { kind: 'account_against_their_word', shown: w.account.shown, theirs: own.map((o) => o.shown).join(', ') });
    else say(0, { kind: 'account_changed', shown: w.account.shown, was: w.was?.shown ?? null });
  }
  for (const a of accounts?.accounts ?? []) {
    happened.push({ at: a.firstSeen, kind: 'account', text: a.shown });
    if (namedAgain(a)) happened.push({ at: a.papers[0]!.at, kind: 'account', text: a.shown });
  }

  // the exceptions made for them, and the note
  const exceptions = (await allDecisions(c)).filter((d) => d.company !== undefined && is(d.company.name));
  for (const d of exceptions) happened.push({ at: d.at, kind: 'exception', text: d.why });
  const lately = exceptions.find((d) => d.takenBack === undefined);
  if (lately !== undefined) say(9, { kind: 'exception', said: lately.said, why: lately.why, at: lately.at });
  // what they asked, what we said we would do, and whether their work stopped
  for (const q of (await waitingQuestions(c)).filter((x) => is(x.company)))
    say(1, { kind: 'asked_us', at: q.at, text: q.text.slice(0, 300) });
  for (const q of (await listQuestions(c)).filter((x) => is(x.company) && x.closed === undefined))
    happened.push({ at: q.at, kind: 'asked_us', text: q.text.slice(0, 300) });
  for (const w of (await wordsNow(c, now)).words.filter((x) => is(x.word.company))) {
    happened.push({ at: w.word.saidAt, kind: 'we_said', text: w.word.what });
    if (w.word.doneAt !== undefined) happened.push({ at: w.word.doneAt, kind: 'we_did', text: w.word.what });
    if (w.state === 'late') say(1, { kind: 'our_word_late', what: w.word.what, by: w.word.by });
    else if (w.state === 'soon' || w.state === 'ahead') say(4, { kind: 'our_word', what: w.word.what, by: w.word.by });
  }
  for (const x of (await rhythms(c, now)).filter((y) => y.companyId === companyId)) {
    if (x.state === 'quiet')
      say(2, {
        kind: 'quiet',
        every: everyInWords(x.rhythm.usual!),
        last: x.rhythm.last,
        each: x.each,
        currency: x.currency,
        missed: x.rhythm.missed!,
      });
    if (x.said !== undefined) happened.push({ at: x.said.at, kind: 'quiet', text: x.said.text });
  }
  const note = await noteOn(c, companyId);
  if (note !== undefined) happened.push({ at: note.at, kind: 'note' });

  return {
    companyId,
    company,
    know: know.sort((a, b) => a.order - b.order).map((x) => x.k),
    owes,
    word,
    rates: rates.map((t) => ({ rate: t.rate, per: t.per, from: t.from, until: t.until ?? null, startsWith: t.startsWith ?? null })),
    short,
    accounts,
    theirWord: own.map((o) => ({ shown: o.shown, at: o.at })),
    exceptions,
    happened: happened.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60),
  };
}
/** Who settles things with this company here, from what was settled (ADR 0110). */
export const settledBy = async (c: Here, companyId: string, now = new Date()) =>
  (await book(c, now)).find((s) => s.subject.id === companyId);
