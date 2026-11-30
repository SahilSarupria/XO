/**
 * Phase 1.4 (ADR 0071) — following up what is owed, as cases. A case gathers one party's overdue items, carries the chasers sent for
 * them and the replies that came back, and says what should happen next. Like the ledger, a case is an event log and its state is
 * derived, so it can be shown for any day and every step traced.
 *
 * Replies are linked to their case by the thread (the reply's In-Reply-To or References names a chaser's Message-ID) or by the case
 * token in the subject, never by guessing from the sender. What a reply says is read by phrases the pack names (deterministic, with
 * the words that matched as the quote); a reply that says more than one thing, or nothing the phrases know, is `unclear` and goes to
 * a person.
 */
import { createHash } from 'node:crypto';
import type { ExpectedView, LedgerState } from './ledger.js';
import { keyOf } from './ledger.js';

export type ReplyIntent = 'paid' | 'will_pay' | 'dispute' | 'needs_document' | 'acknowledged' | 'unclear';
export const REPLY_INTENTS: readonly ReplyIntent[] = ['paid', 'will_pay', 'dispute', 'needs_document', 'acknowledged', 'unclear'];

export interface FollowUpPolicy {
  /** Who to write to, by party name. A party with no address is not chased by mail: its case asks a person to. */
  readonly contacts: Readonly<Record<string, readonly string[]>>;
  /** Templates: `{party}`, `{count}`, `{total}`, `{currency}`, `{items}` (one line per item), `{case}` (the case token). */
  readonly subject: string;
  readonly body: string;
  /** Open a case once an item is this many days overdue (default 0: as soon as it is). */
  readonly chaseAfterDaysOverdue?: number;
  /** Chase again this many days after a chaser with no reply (default 7). */
  readonly rechaseAfterDays?: number;
  /** After this many chasers with no settling reply, escalate (default 2). */
  readonly escalateAfterChasers?: number;
  /** Who escalations go to, in words (`the accounts manager`). */
  readonly escalateTo?: string;
  /** Phrases that say what a reply means, by intent. The pack supplies them, in the languages its customers write. */
  readonly phrases?: Readonly<Partial<Record<Exclude<ReplyIntent, 'unclear'>, readonly string[]>>>;
}

export const DEFAULT_PHRASES: Readonly<Record<Exclude<ReplyIntent, 'unclear'>, readonly string[]>> = {
  paid: [
    'already paid',
    'has been paid',
    'have paid',
    'payment made',
    'payment has been made',
    'remitted',
    'transferred',
    'paid on',
    'utr',
  ],
  will_pay: ['will pay', 'will be paid', 'will release', 'will be released', 'will transfer', 'by next week', 'shall pay', 'will remit'],
  dispute: ['dispute', 'disagree', 'not agree', 'incorrect', 'not payable', 'wrong amount', 'not due', 'already cancelled'],
  needs_document: [
    'please send',
    'please share',
    'kindly share',
    'kindly send',
    'send us the',
    'copy of the',
    'need the statement',
    'need the invoice',
  ],
  acknowledged: ['noted', 'received your', 'will check', 'looking into', 'checking with', 'acknowledge'],
};

export type CaseEvent =
  | {
      readonly type: 'case.opened';
      readonly at: string;
      readonly caseId: string;
      readonly party: string;
      readonly expectedIds: readonly string[];
      readonly reason: string;
    }
  | { readonly type: 'case.items_added'; readonly at: string; readonly caseId: string; readonly expectedIds: readonly string[] }
  | {
      readonly type: 'chaser.drafted';
      readonly at: string;
      readonly caseId: string;
      readonly draftId: string;
      readonly to: readonly string[];
      readonly subject: string;
      readonly body: string;
    }
  | {
      readonly type: 'chaser.sent';
      readonly at: string;
      readonly caseId: string;
      readonly draftId: string;
      readonly messageId: string;
      readonly by: string;
    }
  | {
      readonly type: 'reply.linked';
      readonly at: string;
      readonly caseId: string;
      readonly sourceId: string;
      readonly messageId?: string;
      readonly receivedAt: string;
      readonly linkedBy: 'thread' | 'case_token' | 'person';
      readonly intent: ReplyIntent;
      /** The words that say it. */
      readonly quote?: string;
      readonly promisedDate?: string;
    }
  | { readonly type: 'case.escalated'; readonly at: string; readonly caseId: string; readonly to: string; readonly why: string }
  | { readonly type: 'case.resolved'; readonly at: string; readonly caseId: string; readonly by: string; readonly why: string }
  | { readonly type: 'case.reopened'; readonly at: string; readonly caseId: string; readonly by: string; readonly why: string };

export type CaseStatus =
  | 'needs_chaser' // a chaser should be drafted
  | 'awaiting_approval' // a chaser is drafted and waits for a person to approve and send it
  | 'awaiting_reply' // sent; no reply yet, not yet time to chase again
  | 'chase_again' // sent; no reply, and it is time to chase again
  | 'promised' // the party said it will pay by a date that has not passed
  | 'promise_broken' // that date passed and items are still open
  | 'paid_claimed' // the party says it paid; the receipt has not been matched yet
  | 'disputed'
  | 'needs_document'
  | 'needs_person' // an unclear reply, or a party with no address to write to
  | 'escalated'
  | 'resolved';

export interface CaseView {
  readonly caseId: string;
  /** Short and stable, for the subject line: `XO-1A2B3C`. */
  readonly token: string;
  readonly party: string;
  readonly expectedIds: readonly string[];
  readonly openedAt: string;
  readonly status: CaseStatus;
  /** What should happen next, in words. */
  readonly next: string;
  readonly outstanding: number;
  readonly chasersSent: number;
  readonly lastChaserAt?: string;
  readonly lastReply?: Extract<CaseEvent, { type: 'reply.linked' }>;
  readonly drafts: readonly Extract<CaseEvent, { type: 'chaser.drafted' }>[];
  readonly sentMessageIds: readonly string[];
  readonly history: readonly CaseEvent[];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const days = (from: string, to: string): number => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);
export const caseToken = (caseId: string): string => `XO-${caseId.slice(-6).toUpperCase()}`;

/** Opens a case for every party with overdue items not already in an open case, and adds new overdue items to a party's open case. */
export function openCases(ledger: LedgerState, events: readonly CaseEvent[], policy: FollowUpPolicy, at: string): CaseEvent[] {
  const after = policy.chaseAfterDaysOverdue ?? 0;
  const views = caseViews(events, ledger, policy, ledger.asOf);
  const open = views.filter((c) => c.status !== 'resolved');
  const covered = new Set(open.flatMap((c) => c.expectedIds));
  const due = ledger.expected.filter(
    (x) => x.mark === undefined && x.outstanding > 0 && (x.daysOverdue ?? 0) > 0 && (x.daysOverdue ?? 0) >= after && !covered.has(x.id),
  );
  const byParty = new Map<string, ExpectedView[]>();
  for (const x of due) byParty.set(keyOf(x.party), [...(byParty.get(keyOf(x.party)) ?? []), x]);
  const out: CaseEvent[] = [];
  for (const [party, items] of byParty) {
    const existing = open.find((c) => keyOf(c.party) === party);
    const ids = items.map((x) => x.id).sort();
    if (existing !== undefined) out.push({ type: 'case.items_added', at, caseId: existing.caseId, expectedIds: ids });
    else {
      const caseId = `case_${createHash('sha256')
        .update(`${party}|${ids.join(',')}|${ledger.asOf}`)
        .digest('hex')
        .slice(0, 20)}`;
      out.push({
        type: 'case.opened',
        at,
        caseId,
        party: items[0]!.party,
        expectedIds: ids,
        reason: `${items.length} item${items.length === 1 ? '' : 's'} overdue`,
      });
    }
  }
  return out;
}

/** The chaser for a case, from the policy's templates. Recipients only from the policy's contacts for the party. */
export function draftChaser(
  c: CaseView,
  ledger: LedgerState,
  policy: FollowUpPolicy,
  currency: string,
  at: string,
): Extract<CaseEvent, { type: 'chaser.drafted' }> | { readonly problem: string } {
  const to = Object.entries(policy.contacts).find(([p]) => keyOf(p) === keyOf(c.party))?.[1] ?? [];
  if (to.length === 0) return { problem: `no address is set for ${c.party}; a person has to follow this up` };
  const items = ledger.expected.filter((x) => c.expectedIds.includes(x.id) && x.outstanding > 0);
  if (items.length === 0) return { problem: 'nothing in this case is outstanding' };
  const total = r2(items.reduce((s, x) => s + x.outstanding, 0));
  const fill = (t: string) =>
    t
      .replaceAll('{party}', c.party)
      .replaceAll('{count}', String(items.length))
      .replaceAll('{total}', total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
      .replaceAll('{currency}', currency)
      .replaceAll('{case}', c.token)
      .replaceAll(
        '{items}',
        items
          .map(
            (x) =>
              `- ${x.reference}: ${x.outstanding.toLocaleString('en-IN', { minimumFractionDigits: 2 })}${x.dueDate !== undefined ? ` (due ${x.dueDate})` : ''}`,
          )
          .join('\n'),
      );
  const subject = fill(policy.subject);
  return {
    type: 'chaser.drafted',
    at,
    caseId: c.caseId,
    draftId: `drf_${createHash('sha256').update(`${c.caseId}|${c.chasersSent}|${at}`).digest('hex').slice(0, 16)}`,
    to: [...to],
    subject: subject.includes(c.token) ? subject : `${subject} [${c.token}]`,
    body: fill(policy.body),
  };
}

/** What a reply says: the one intent whose phrases it uses, with the words as the quote; `unclear` when none or several. */
export function classifyReply(
  text: string,
  policy: Pick<FollowUpPolicy, 'phrases'>,
  dateOf?: (s: string) => string | undefined,
): {
  intent: ReplyIntent;
  quote?: string;
  promisedDate?: string;
} {
  // Only what the sender wrote: quoted earlier messages ("> …", "On … wrote:") are left out.
  const own = text
    .split(/\r?\n/)
    .filter((l) => !l.trimStart().startsWith('>'))
    .join('\n')
    .split(/\n\s*(?:On .{5,80} wrote:|-{2,} ?Original Message ?-{2,}|From: .+\nSent: )/i)[0]!;
  const lower = ` ${own.toLowerCase().replace(/\s+/g, ' ')} `;
  const phrases = { ...DEFAULT_PHRASES, ...(policy.phrases ?? {}) };
  const hits: { intent: Exclude<ReplyIntent, 'unclear'>; phrase: string; at: number }[] = [];
  for (const [intent, list] of Object.entries(phrases) as [Exclude<ReplyIntent, 'unclear'>, readonly string[]][])
    for (const p of list) {
      const at = lower.indexOf(p.toLowerCase());
      if (at >= 0 && /[^a-z0-9]/.test(lower[at - 1] ?? ' ')) hits.push({ intent, phrase: p, at });
    }
  // "acknowledged" never outweighs a stronger statement in the same reply
  const strong = new Set(hits.filter((h) => h.intent !== 'acknowledged').map((h) => h.intent));
  const intents = strong.size > 0 ? strong : new Set(hits.map((h) => h.intent));
  if (intents.size !== 1) return { intent: 'unclear' };
  const intent = [...intents][0]!;
  const hit = hits.filter((h) => h.intent === intent).sort((a, b) => a.at - b.at)[0]!;
  const sentence =
    own
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .find((s) => s.toLowerCase().includes(hit.phrase.toLowerCase())) ?? hit.phrase;
  const promised = intent === 'will_pay' && dateOf !== undefined ? dateOf(sentence) : undefined;
  return { intent, quote: sentence.trim().slice(0, 300), ...(promised !== undefined ? { promisedDate: promised } : {}) };
}

/** Which open case a reply belongs to: by the thread (a chaser's Message-ID), else by the case token in its subject. */
export function caseForReply(
  reply: { readonly inReplyTo?: string; readonly references?: string; readonly subject?: string },
  cases: readonly CaseView[],
): { caseId: string; linkedBy: 'thread' | 'case_token' } | undefined {
  const ids: string[] = `${reply.inReplyTo ?? ''} ${reply.references ?? ''}`.match(/<[^<>\s]+>/g) ?? [];
  const byThread = cases.filter((c) => c.sentMessageIds.some((m) => ids.includes(m)));
  if (byThread.length === 1) return { caseId: byThread[0]!.caseId, linkedBy: 'thread' };
  const tokens: string[] = (reply.subject ?? '').toUpperCase().match(/XO-[0-9A-F]{6}/g) ?? [];
  const byToken = cases.filter((c) => tokens.includes(c.token));
  if (byToken.length === 1) return { caseId: byToken[0]!.caseId, linkedBy: 'case_token' };
  return undefined;
}

/** Every case's state on `asOf`. */
export function caseViews(events: readonly CaseEvent[], ledger: LedgerState, policy: FollowUpPolicy, asOf: string): CaseView[] {
  const until = events.filter((e) => e.at.slice(0, 10) <= asOf);
  const ids = [...new Set(until.filter((e) => e.type === 'case.opened').map((e) => e.caseId))];
  const rechase = policy.rechaseAfterDays ?? 7;
  const escalateAfter = policy.escalateAfterChasers ?? 2;
  return ids.map((caseId) => {
    const h = until.filter((e) => e.caseId === caseId);
    const opened = h.find((e) => e.type === 'case.opened') as Extract<CaseEvent, { type: 'case.opened' }>;
    const expectedIds = [...new Set(h.flatMap((e) => (e.type === 'case.opened' || e.type === 'case.items_added' ? e.expectedIds : [])))];
    const items = ledger.expected.filter((x) => expectedIds.includes(x.id));
    const outstanding = r2(items.filter((x) => x.mark === undefined || x.mark === 'disputed').reduce((s, x) => s + x.outstanding, 0));
    const sent = h.filter((e): e is Extract<CaseEvent, { type: 'chaser.sent' }> => e.type === 'chaser.sent');
    const drafts = h.filter((e): e is Extract<CaseEvent, { type: 'chaser.drafted' }> => e.type === 'chaser.drafted');
    const unsent = drafts.filter((d) => !sent.some((s) => s.draftId === d.draftId));
    const replies = h.filter((e): e is Extract<CaseEvent, { type: 'reply.linked' }> => e.type === 'reply.linked');
    const lastReply = replies.at(-1);
    const lastSent = sent.at(-1);
    const lastClose = [...h].reverse().find((e) => e.type === 'case.resolved' || e.type === 'case.reopened');
    const escalated = h.some((e) => e.type === 'case.escalated' && (lastClose === undefined || e.at > lastClose.at));
    const base = {
      caseId,
      token: caseToken(caseId),
      party: opened.party,
      expectedIds,
      openedAt: opened.at,
      outstanding,
      chasersSent: sent.length,
      ...(lastSent !== undefined ? { lastChaserAt: lastSent.at } : {}),
      ...(lastReply !== undefined ? { lastReply } : {}),
      drafts,
      sentMessageIds: sent.map((s) => s.messageId),
      history: h,
    };
    const say = (status: CaseStatus, next: string): CaseView => ({ ...base, status, next });
    if (lastClose?.type === 'case.resolved') return say('resolved', lastClose.why);
    if (items.length > 0 && items.every((x) => x.outstanding === 0 || x.mark === 'written_off' || x.mark === 'reversed'))
      return say('resolved', 'everything in the case is settled');
    if (escalated) return say('escalated', `with ${policy.escalateTo ?? 'the person it was escalated to'}`);
    if (unsent.length > 0) return say('awaiting_approval', 'approve and send the drafted chaser');
    const replyAfterLastChaser = lastReply !== undefined && (lastSent === undefined || lastReply.receivedAt >= lastSent.at);
    if (replyAfterLastChaser && lastReply !== undefined) {
      switch (lastReply.intent) {
        case 'paid':
          return say('paid_claimed', 'look for the receipt; ask for the payment reference if it does not arrive');
        case 'will_pay':
          if (lastReply.promisedDate !== undefined && lastReply.promisedDate < asOf)
            return say('promise_broken', `they promised payment by ${lastReply.promisedDate}; chase again`);
          return say(
            'promised',
            lastReply.promisedDate !== undefined ? `wait until ${lastReply.promisedDate}` : 'wait, then chase if nothing arrives',
          );
        case 'dispute':
          return say('disputed', 'a person looks at the dispute');
        case 'needs_document':
          return say('needs_document', 'send them what they asked for');
        case 'acknowledged':
          break;
        case 'unclear':
          return say('needs_person', 'read the reply: XO could not tell what it says');
      }
    }
    if (!Object.keys(policy.contacts).some((p) => keyOf(p) === keyOf(opened.party)))
      return say('needs_person', `no address is set for ${opened.party}; follow up by phone or add one`);
    if (lastSent === undefined) return say('needs_chaser', 'draft a chaser');
    if (sent.length >= escalateAfter && days(lastSent.at, asOf) >= rechase)
      return say('needs_person', `${sent.length} chasers had no settling reply; escalate to ${policy.escalateTo ?? 'a person'}`);
    if (days(lastSent.at, asOf) >= rechase) return say('chase_again', `no reply for ${days(lastSent.at, asOf)} days; draft another chaser`);
    return say(
      'awaiting_reply',
      `chase again from ${new Date(Date.parse(lastSent.at.slice(0, 10)) + rechase * 86_400_000).toISOString().slice(0, 10)}`,
    );
  });
}
