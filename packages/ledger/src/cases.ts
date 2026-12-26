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
import { DEFAULT_PHRASES } from './lexicon/reply-phrases.js';
import { createHash } from 'node:crypto';
import type { ExpectedView, LedgerState } from './ledger.js';
import { addDays, chaseable, keyOf, unexplainedFrom } from './ledger.js';
import { policyFor, unitsOf, type Arm, type FollowUpTest } from './ways.js';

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
  /**
   * The formal letter for a query case (what a reconciliation found differs): `{party}`, `{count}`, `{total}` (what is short),
   * `{currency}`, `{case}`, `{lines}` (one paragraph per record, with why it differs), `{pattern}` (what most differences share,
   * or nothing) and `{summary}` (what is asked: the shortfall paid or explained, the higher records confirmed). A built-in letter
   * is used when absent.
   */
  readonly letter?: { readonly subject: string; readonly body: string };
  /** Who signs letters and chasers, when the templates say `{signature}`. */
  readonly signature?: string;
  /** Phrases that say what a reply means, by intent. The pack supplies them, in the languages its customers write. */
  readonly phrases?: Readonly<Partial<Record<Exclude<ReplyIntent, 'unclear'>, readonly string[]>>>;
  /** ADR 0104: two ways of following up being compared now. Set by XO when a test starts, taken out when it ends. */
  readonly test?: FollowUpTest;
}

export { DEFAULT_PHRASES };

/**
 * One record a query letter asks about, from a reconciliation: as the documents write it, both amounts (in currency units), and why
 * they differ in words. `short` is what the reference says is due beyond what was reported (0 when reported higher).
 */
export interface QueryLine {
  readonly reference: string;
  readonly kind: 'short' | 'not_reported' | 'over';
  readonly expected?: number;
  readonly stated?: number;
  readonly short: number;
  readonly why?: string;
  /** ADR 0109: the ledger's own item, and what had come in for it when this was asked. */
  readonly itemId?: string;
  readonly got?: number;
}

export type CaseEvent =
  | {
      readonly type: 'case.opened';
      readonly at: string;
      readonly caseId: string;
      readonly party: string;
      readonly expectedIds: readonly string[];
      readonly reason: string;
      /**
       * `query`: a reconciliation found records that differ from the reference, and the party is asked to explain or pay the
       * difference in a formal letter. Its records are in `case.query_lines`, not in the ledger.
       */
      readonly kind?: 'query';
      /** ADR 0109: a query about the rate agreed, not about a reconciliation: only the agreement changes or ends it. */
      readonly about?: 'agreed';
    }
  | {
      /** ADR 0109: a person asked about these lines themselves (a call, their own email), on this day. */
      readonly type: 'case.told';
      readonly at: string;
      readonly caseId: string;
      readonly by: string;
      readonly lines: readonly QueryLine[];
      readonly note?: string;
    }
  | {
      /** What a query case asks about now: replaces the lines before it. No lines: the latest documents agree, and it is resolved. */
      readonly type: 'case.query_lines';
      readonly at: string;
      readonly caseId: string;
      readonly lines: readonly QueryLine[];
      readonly pattern?: string;
      /** When the reconciliation behind these lines ran. */
      readonly basis: string;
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
      /** What it asks for, so it can be checked against the ledger before it is sent. */
      readonly items?: readonly { readonly expectedId: string; readonly amount: number }[];
      /** A query letter: the records it asks about, checked against the case's latest lines before it is sent. */
      readonly lines?: readonly {
        readonly reference: string;
        readonly expected?: number;
        readonly stated?: number;
        readonly short?: number;
        readonly itemId?: string;
        readonly got?: number;
      }[];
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
      /** C6: the mail server reported it could not deliver this chaser (read from the sending mailbox). */
      readonly type: 'chaser.bounced';
      readonly at: string;
      readonly caseId: string;
      readonly draftId: string;
      readonly messageId: string;
      readonly status?: string;
      readonly sourceId: string;
    }
  | {
      /** XO is sending this draft now. Written before the send, so a crash after it is never read as "not sent". */
      readonly type: 'chaser.send_started';
      readonly at: string;
      readonly caseId: string;
      readonly draftId: string;
      readonly by: string;
    }
  | {
      /** The mail server refused it and nothing was sent: the draft can be approved again. */
      readonly type: 'chaser.send_failed';
      readonly at: string;
      readonly caseId: string;
      readonly draftId: string;
      readonly why: string;
    }
  | {
      /** It may or may not have gone: a person checks the Sent folder. XO never sends it again by itself. */
      readonly type: 'chaser.send_uncertain';
      readonly at: string;
      readonly caseId: string;
      readonly draftId: string;
      readonly why: string;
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
  | {
      /** A person says a chaser that went out was wrong (recipient, amount or party): the pilot's first gate counts these. */
      readonly type: 'chaser.reported_wrong';
      readonly at: string;
      readonly caseId: string;
      readonly draftId: string;
      readonly by: string;
      readonly why: string;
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
  | 'held' // a fair test compares two ways, and this case's says to wait (ADR 0104)
  | 'resolved';

export interface CaseView {
  readonly caseId: string;
  /** A query case: what a reconciliation found differs (see `case.opened`). */
  readonly kind?: 'query';
  readonly about?: 'agreed';
  /** A query case's records now, and what most of them share. */
  readonly lines?: readonly QueryLine[];
  readonly pattern?: string;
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
  /** Drafts whose send started or is uncertain: never sent again by XO; a person says what happened. */
  readonly inDoubt: readonly string[];
  /** Drafts waiting for a person to approve and send (not sent, not in doubt). */
  readonly awaitingApproval: readonly string[];
  readonly sentMessageIds: readonly string[];
  /** C6: chasers the mail server could not deliver. */
  readonly bounced: readonly string[];
  /** ADR 0104: the way this case follows in a fair test, and the day before which nothing is sent about it. */
  readonly way?: { readonly testId: string; readonly arm: Arm; readonly name: string; readonly heldUntil?: string };
  readonly history: readonly CaseEvent[];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const days = (from: string, to: string): number => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);
export const caseToken = (caseId: string): string => `XO-${caseId.slice(-6).toUpperCase()}`;

/** Opens a case for every party with overdue items not already in an open case, and adds new overdue items to a party's open case. */
export function openCases(ledger: LedgerState, events: readonly CaseEvent[], policy: FollowUpPolicy, at: string): CaseEvent[] {
  const after = policy.chaseAfterDaysOverdue ?? 0;
  const views = caseViews(events, ledger, policy, ledger.asOf);
  // a query case asks about differences, not overdue items: overdue items have cases of their own
  const open = views.filter((c) => c.status !== 'resolved' && c.kind !== 'query');
  const covered = new Set(open.flatMap((c) => c.expectedIds));
  const due = ledger.expected.filter((x) => chaseable(x) && (x.daysOverdue ?? 0) >= after && !covered.has(x.id));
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

const sameLines = (a: readonly QueryLine[], b: readonly QueryLine[]): boolean =>
  JSON.stringify(a.map((x) => [x.reference, x.kind, x.expected, x.stated])) ===
  JSON.stringify(b.map((x) => [x.reference, x.kind, x.expected, x.stated]));

/**
 * Query cases from a reconciliation: for each party whose records differ, a case that asks it to explain or pay, kept in step with
 * the latest reconciliation. A party whose differences are gone gets empty lines, which resolves its case; one with new or changed
 * differences gets the new lines (a letter drafted before then no longer says what is true, and is not sent).
 */
export function openQueryCases(
  events: readonly CaseEvent[],
  ledger: LedgerState,
  policy: FollowUpPolicy,
  parties: readonly { readonly party: string; readonly lines: readonly QueryLine[]; readonly pattern?: string }[],
  basis: string,
  at: string,
): CaseEvent[] {
  const open = caseViews(events, ledger, policy, ledger.asOf).filter(
    (c) => c.kind === 'query' && c.about === undefined && c.status !== 'resolved',
  );
  const out: CaseEvent[] = [];
  const seen = new Set<string>();
  for (const p of parties) {
    seen.add(keyOf(p.party));
    const existing = open.find((c) => keyOf(c.party) === keyOf(p.party));
    const lines = { lines: p.lines, ...(p.pattern !== undefined ? { pattern: p.pattern } : {}), basis };
    if (existing !== undefined) {
      if (!sameLines(existing.lines ?? [], p.lines)) out.push({ type: 'case.query_lines', at, caseId: existing.caseId, ...lines });
      continue;
    }
    if (p.lines.length === 0) continue;
    const caseId = `case_${createHash('sha256')
      .update(`query|${keyOf(p.party)}|${basis}`)
      .digest('hex')
      .slice(0, 20)}`;
    out.push({
      type: 'case.opened',
      at,
      caseId,
      party: p.party,
      expectedIds: [],
      kind: 'query',
      reason: `${p.lines.length} record${p.lines.length === 1 ? '' : 's'} differ from the reference`,
    });
    out.push({ type: 'case.query_lines', at, caseId, ...lines });
  }
  // a party the reconciliation no longer lists has nothing that differs
  for (const c of open) if (!seen.has(keyOf(c.party))) out.push({ type: 'case.query_lines', at, caseId: c.caseId, lines: [], basis });
  return out;
}

/**
 * ADR 0109: the case that asks one company about lines short of the rate agreed with it, one at a time per company, kept to what is
 * still short now. No lines left: it is settled. The lines are the caller's: this knows no rate.
 */
export function agreedCase(
  events: readonly CaseEvent[],
  ledger: LedgerState,
  policy: FollowUpPolicy,
  party: string,
  lines: readonly QueryLine[],
  basis: string,
  at: string,
): { readonly caseId?: string; readonly events: CaseEvent[] } {
  const existing = caseViews(events, ledger, policy, ledger.asOf).find(
    (c) => c.about === 'agreed' && c.status !== 'resolved' && keyOf(c.party) === keyOf(party),
  );
  if (existing !== undefined)
    return {
      caseId: existing.caseId,
      events: sameLines(existing.lines ?? [], lines) ? [] : [{ type: 'case.query_lines', at, caseId: existing.caseId, lines, basis }],
    };
  if (lines.length === 0) return { events: [] };
  const n = events.filter((e) => e.type === 'case.opened').length;
  const caseId = `case_${createHash('sha256')
    .update(`agreed|${keyOf(party)}|${basis}|${n}`)
    .digest('hex')
    .slice(0, 20)}`;
  return {
    caseId,
    events: [
      {
        type: 'case.opened',
        at,
        caseId,
        party,
        expectedIds: [],
        kind: 'query',
        about: 'agreed',
        reason: `${lines.length} line${lines.length === 1 ? '' : 's'} short of the rate agreed`,
      },
      { type: 'case.query_lines', at, caseId, lines, basis },
    ],
  };
}

const AGREED_LETTER = {
  subject: 'Amounts short of our agreed rate: {currency} {total} on {count} [{case}]',
  body: [
    'Dear {party} team,',
    '',
    'We checked what we billed you and what you paid against the rate agreed between us. The amounts below are short of it.',
    '',
    '{lines}',
    '',
    '{currency} {total} is due in all. Please pay it with your next payment. If you read our agreement differently, please tell us which rate you hold and from which date, and we will look at it together.',
    '',
    'Please quote {case} in your reply.',
    '',
    'Regards,',
    '{signature}',
  ].join('\n'),
};

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const LETTER = {
  subject: 'Reconciliation of your statement: {count} records to settle, {currency} {total} [{case}]',
  body: [
    'Dear {party} team,',
    '',
    'We have reconciled your statement against our records. The records below do not agree. For each, we give both figures and what the difference is:',
    '',
    '{lines}',
    '{pattern}',
    '{summary}',
    '',
    'Regards,',
    '{signature}',
  ].join('\n'),
};

/** The formal letter for a query case, from the policy's letter template (or the built-in one). Recipients only from its contacts. */
export function draftLetter(
  c: CaseView,
  policy: FollowUpPolicy,
  currency: string,
  at: string,
): Extract<CaseEvent, { type: 'chaser.drafted' }> | { readonly problem: string } {
  const to = Object.entries(policy.contacts).find(([p]) => keyOf(p) === keyOf(c.party))?.[1] ?? [];
  if (to.length === 0) return { problem: `no address is set for ${c.party}; a person has to follow this up` };
  const lines = c.lines ?? [];
  if (lines.length === 0) return { problem: 'nothing in this case differs any more' };
  const total = r2(lines.reduce((s, x) => s + x.short, 0));
  const paragraph = (x: QueryLine, n: number) =>
    `${n}. ${x.reference}: ${
      x.kind === 'not_reported'
        ? `${currency} ${money(x.expected ?? 0)} due as per our records; not on your statement.`
        : `${currency} ${money(x.expected ?? 0)} as per our records, ${currency} ${money(x.stated ?? 0)} on your statement (${x.kind === 'over' ? 'more' : 'less'} by ${currency} ${money(Math.abs((x.stated ?? 0) - (x.expected ?? 0)))}).`
    }${x.why !== undefined ? `\n   ${x.why}` : ''}`;
  const shortLines = lines.filter((x) => x.kind !== 'over');
  const overLines = lines.filter((x) => x.kind === 'over');
  const over = r2(overLines.reduce((s, x) => s + ((x.stated ?? 0) - (x.expected ?? 0)), 0));
  const plural = (n: number) => `${n} record${n === 1 ? '' : 's'}`;
  const agreed = c.about === 'agreed';
  const agreedParagraph = (x: QueryLine, n: number) =>
    `${n}. ${x.reference}: ${currency} ${money(x.expected ?? 0)} by our agreement, ${currency} ${money(x.short)} short${x.why !== undefined ? ` (${x.why})` : ''}.`;
  const summary = [
    ...(shortLines.length > 0
      ? [
          `On ${plural(shortLines.length)}, ${currency} ${money(total)} in all is short of our records. Please remit the shortfall, or send a corrected statement or the basis on which ${shortLines.length === 1 ? 'it was' : 'they were'} worked out.`,
        ]
      : []),
    ...(overLines.length > 0
      ? [
          `On ${plural(overLines.length)}, your statement shows ${currency} ${money(over)} in all more than our records. Please confirm how ${overLines.length === 1 ? 'it was' : 'they were'} worked out, so that our records can be corrected if they are wrong.`,
        ]
      : []),
    `Please quote ${c.token} in your reply.`,
  ].join('\n\n');
  const template = agreed ? AGREED_LETTER : (policy.letter ?? LETTER);
  const fill = (t: string) =>
    t
      .replaceAll('{party}', c.party)
      .replaceAll('{count}', agreed ? `${lines.length} line${lines.length === 1 ? '' : 's'}` : String(lines.length))
      .replaceAll('{total}', money(total))
      .replaceAll('{currency}', currency)
      .replaceAll('{case}', c.token)
      .replaceAll('{lines}', lines.map((x, n) => (agreed ? agreedParagraph : paragraph)(x, n + 1)).join('\n'))
      .replaceAll('{pattern}', c.pattern !== undefined ? `\n${c.pattern}\n` : '')
      .replaceAll('{summary}', summary)
      .replaceAll('{signature}', policy.signature ?? 'Accounts');
  const subject = fill(template.subject);
  return {
    type: 'chaser.drafted',
    at,
    caseId: c.caseId,
    draftId: `drf_${createHash('sha256').update(`${c.caseId}|${c.chasersSent}|${at}`).digest('hex').slice(0, 16)}`,
    to: [...to],
    subject: subject.includes(c.token) ? subject : `${subject} [${c.token}]`,
    body: fill(template.body),
    lines: lines.map((x) => ({
      reference: x.reference,
      ...(x.expected !== undefined ? { expected: x.expected } : {}),
      ...(x.stated !== undefined ? { stated: x.stated } : {}),
      ...(x.itemId !== undefined ? { short: x.short, itemId: x.itemId, got: x.got ?? 0 } : {}),
    })),
  };
}

/** Whether a drafted letter still asks about exactly the case's records now, with the same amounts. */
export function letterStillTrue(
  draft: Extract<CaseEvent, { type: 'chaser.drafted' }>,
  c: CaseView,
  ledger?: LedgerState,
): { readonly ok: true } | { readonly ok: false; readonly why: string } {
  // ADR 0109: nothing came in for these lines since, and nobody settled one otherwise
  if (c.about === 'agreed' && ledger !== undefined)
    for (const l of draft.lines ?? []) {
      const x = ledger.expected.find((e) => e.id === l.itemId);
      if (x === undefined || x.mark !== undefined || r2(x.received + (x.deducted ?? 0)) !== r2(l.got ?? 0))
        return { ok: false, why: `${l.reference} has changed since it was drafted` };
    }
  const now = (c.lines ?? []).map((x) => ({ reference: x.reference, expected: x.expected, stated: x.stated }));
  const then = (draft.lines ?? []).map((x) => ({ reference: x.reference, expected: x.expected, stated: x.stated }));
  return JSON.stringify(now) === JSON.stringify(then)
    ? { ok: true }
    : { ok: false, why: `the ${c.about === 'agreed' ? 'lines have' : 'reconciliation has'} changed since it was drafted` };
}

/** The chaser for a case, from the policy's templates. Recipients only from the policy's contacts for the party. */
export function draftChaser(
  c: CaseView,
  ledger: LedgerState,
  policy: FollowUpPolicy,
  currency: string,
  at: string,
): Extract<CaseEvent, { type: 'chaser.drafted' }> | { readonly problem: string } {
  if (c.kind === 'query') return draftLetter(c, policy, currency, at);
  if (c.way?.heldUntil !== undefined && at.slice(0, 10) < c.way.heldUntil)
    return { problem: `it waits until ${c.way.heldUntil}: a fair test is comparing two ways of following up (“${c.way.name}”)` };
  const own = c.way !== undefined ? policy.test?.[c.way.arm] : undefined;
  const to = Object.entries(policy.contacts).find(([p]) => keyOf(p) === keyOf(c.party))?.[1] ?? [];
  if (to.length === 0) return { problem: `no address is set for ${c.party}; a person has to follow this up` };
  // Only what is owed and overdue today: an item paid, paid less tax, or short at a different rate since the case opened is left out.
  const items = ledger.expected.filter((x) => c.expectedIds.includes(x.id) && chaseable(x));
  if (items.length === 0) return { problem: 'nothing in this case is owed and overdue' };
  if (unexplainedFrom(ledger, c.party).length > 0)
    return { problem: `${c.party} has paid money that is not explained yet: match it before chasing` };
  const total = r2(items.reduce((s, x) => s + x.outstanding, 0));
  const fill = (t: string) =>
    t
      .replaceAll('{party}', c.party)
      .replaceAll('{count}', String(items.length))
      .replaceAll('{total}', total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
      .replaceAll('{currency}', currency)
      .replaceAll('{case}', c.token)
      .replaceAll('{signature}', policy.signature ?? 'Accounts')
      .replaceAll(
        '{items}',
        items
          .map(
            (x) =>
              `- ${x.reference}: ${x.outstanding.toLocaleString('en-IN', { minimumFractionDigits: 2 })}${x.dueDate !== undefined ? ` (due ${x.dueDate})` : ''}`,
          )
          .join('\n'),
      );
  const subject = fill(own?.subject ?? policy.subject);
  return {
    type: 'chaser.drafted',
    at,
    caseId: c.caseId,
    draftId: `drf_${createHash('sha256').update(`${c.caseId}|${c.chasersSent}|${at}`).digest('hex').slice(0, 16)}`,
    to: [...to],
    subject: subject.includes(c.token) ? subject : `${subject} [${c.token}]`,
    body: fill(own?.body ?? policy.body),
    items: items.map((x) => ({ expectedId: x.id, amount: x.outstanding })),
  };
}

/**
 * Whether a drafted chaser still says what the ledger says now: the same items, each with the same amount owed and overdue. A draft
 * that no longer does (a payment arrived, an item was disputed) must not be sent; it is drafted again.
 */
export function draftStillTrue(
  draft: Extract<CaseEvent, { type: 'chaser.drafted' }>,
  ledger: LedgerState,
): { readonly ok: true } | { readonly ok: false; readonly why: string } {
  if (draft.items === undefined) return { ok: false, why: 'the draft does not record what it asks for; draft it again' };
  const first = ledger.expected.find((e) => e.id === draft.items![0]?.expectedId);
  if (first?.party !== undefined && unexplainedFrom(ledger, first.party).length > 0)
    return { ok: false, why: `${first.party} has paid money that is not explained yet` };
  for (const it of draft.items) {
    const x = ledger.expected.find((e) => e.id === it.expectedId);
    if (x?.promise?.live === true) return { ok: false, why: `${x.reference} is promised for ${x.promise.payBy}` };
    if (x === undefined || !chaseable(x)) return { ok: false, why: `${x?.reference ?? it.expectedId} is no longer owed and overdue` };
    if (Math.abs(x.outstanding - it.amount) > 0.005)
      return { ok: false, why: `${x.reference} now has ${x.outstanding} outstanding, not ${it.amount}` };
  }
  return { ok: true };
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
  // A phrase inside a longer one that matched is the longer one's ("will be transferred" holds "transferred").
  const kept = hits.filter(
    (h) =>
      !hits.some((o) => o !== h && o.phrase.length > h.phrase.length && o.at <= h.at && h.at + h.phrase.length <= o.at + o.phrase.length),
  );
  hits.length = 0;
  hits.push(...kept);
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
  const escalateAfter = policy.escalateAfterChasers ?? 2;
  const units = new Map(policy.test === undefined ? [] : unitsOf(policy.test, events).map((u) => [u.caseId, u] as const));
  return ids.map((caseId) => {
    const own = policyFor(policy, units.get(caseId));
    const rechase = own.policy.rechaseAfterDays ?? 7;
    const h = until.filter((e) => e.caseId === caseId);
    const opened = h.find((e) => e.type === 'case.opened') as Extract<CaseEvent, { type: 'case.opened' }>;
    const expectedIds = [...new Set(h.flatMap((e) => (e.type === 'case.opened' || e.type === 'case.items_added' ? e.expectedIds : [])))];
    const query = opened.kind === 'query';
    const latest = [...h].reverse().find((e): e is Extract<CaseEvent, { type: 'case.query_lines' }> => e.type === 'case.query_lines');
    const lines = query ? (latest?.lines ?? []) : undefined;
    const items = ledger.expected.filter((x) => expectedIds.includes(x.id));
    const live = items.filter((x) => chaseable(x) || x.mark === 'disputed');
    const waiting = items.filter((x) => x.mark === undefined && x.promise?.live === true);
    const outstanding = r2(
      lines !== undefined ? lines.reduce((s, x) => s + x.short, 0) : [...live, ...waiting].reduce((s, x) => s + x.outstanding, 0),
    );
    const rateQueries = items.filter((x) => x.mark === undefined && x.status === 'rate_difference');
    const sent = h.filter((e): e is Extract<CaseEvent, { type: 'chaser.sent' }> => e.type === 'chaser.sent');
    const drafts = h.filter((e): e is Extract<CaseEvent, { type: 'chaser.drafted' }> => e.type === 'chaser.drafted');
    const settled = (d: { draftId: string }) => sent.some((x) => x.draftId === d.draftId);
    // The last thing that happened to each draft's send: started, failed (it can be approved again) or uncertain (a person checks).
    const sendState = new Map<string, 'started' | 'failed' | 'uncertain'>();
    for (const e of h)
      if (e.type === 'chaser.send_started') sendState.set(e.draftId, 'started');
      else if (e.type === 'chaser.send_failed') sendState.set(e.draftId, 'failed');
      else if (e.type === 'chaser.send_uncertain') sendState.set(e.draftId, 'uncertain');
    // a query letter drafted before the records changed no longer says what is true: it is set aside and drafted again
    const asked = (x: readonly { reference: string; expected?: number; stated?: number }[]) =>
      JSON.stringify(x.map((y) => [y.reference, y.expected, y.stated]));
    const stale = (d: Extract<CaseEvent, { type: 'chaser.drafted' }>) =>
      lines !== undefined && d.lines !== undefined && asked(d.lines) !== asked(lines) && sendState.get(d.draftId) === undefined;
    // ADR 0109: a person asked themselves; a letter drafted before that is not sent on top of it
    const told = [...h].reverse().find((e) => e.type === 'case.told');
    const unsent = drafts.filter((d) => !settled(d) && !stale(d) && !(told !== undefined && d.at <= told.at));
    const inDoubt = unsent.filter((d) => sendState.get(d.draftId) === 'started' || sendState.get(d.draftId) === 'uncertain');
    const replies = h.filter((e): e is Extract<CaseEvent, { type: 'reply.linked' }> => e.type === 'reply.linked');
    const lastReply = replies.at(-1);
    const lastSent = sent.at(-1);
    const lastClose = [...h].reverse().find((e) => e.type === 'case.resolved' || e.type === 'case.reopened');
    const escalated = h.some((e) => e.type === 'case.escalated' && (lastClose === undefined || e.at > lastClose.at));
    const base = {
      caseId,
      ...(opened.about !== undefined ? { about: opened.about } : {}),
      ...(query ? { kind: 'query' as const, lines: lines!, ...(latest?.pattern !== undefined ? { pattern: latest.pattern } : {}) } : {}),
      token: caseToken(caseId),
      party: opened.party,
      expectedIds,
      openedAt: opened.at,
      outstanding,
      chasersSent: sent.length,
      ...(lastSent !== undefined ? { lastChaserAt: lastSent.at } : {}),
      ...(lastReply !== undefined ? { lastReply } : {}),
      drafts,
      inDoubt: inDoubt.map((d) => d.draftId),
      awaitingApproval: unsent.filter((d) => !inDoubt.includes(d)).map((d) => d.draftId),
      sentMessageIds: sent.map((s) => s.messageId),
      bounced: h.filter((e) => e.type === 'chaser.bounced').map((e) => (e as { draftId: string }).draftId),
      ...(own.way !== undefined
        ? {
            way: {
              testId: policy.test!.testId,
              arm: units.get(caseId)!.arm,
              name: own.way.name,
              ...(own.heldUntil !== undefined ? { heldUntil: own.heldUntil } : {}),
            },
          }
        : {}),
      history: h,
    };
    const say = (status: CaseStatus, next: string): CaseView => ({ ...base, status, next });
    if (lastClose?.type === 'case.resolved') return say('resolved', lastClose.why);
    if (lines !== undefined && lines.length === 0)
      return say(
        'resolved',
        opened.about === 'agreed' ? 'nothing is short of the agreed rate any more' : 'the latest documents agree with the reference',
      );
    // ADR 0103: what is promised for a day still to come is owed, and waits for that day
    const promisedFor = items.filter((x) => x.mark === undefined && x.outstanding > 0 && x.promise?.live === true);
    if (promisedFor.length > 0 && live.length === 0)
      return say(
        'promised',
        `wait until ${promisedFor
          .map((x) => x.promise!.payBy)
          .sort()
          .at(-1)!}`,
      );
    if (items.length > 0 && live.length === 0 && rateQueries.length === 0) return say('resolved', 'everything in the case is settled');
    if (items.length > 0 && live.length === 0)
      return say(
        'needs_person',
        `paid at a different rate (${rateQueries.map((x) => x.reference).join(', ')}): query the rate, do not chase`,
      );
    if (escalated) return say('escalated', `with ${policy.escalateTo ?? 'the person it was escalated to'}`);
    if (inDoubt.length > 0)
      return say('needs_person', 'a chaser may or may not have gone: check the Sent folder, then record it as sent or not sent');
    // C6: the latest chaser bounced: the address is wrong or the mailbox refuses it, and chasing again will not reach them
    if (lastSent !== undefined && h.some((e) => e.type === 'chaser.bounced' && (e as { draftId: string }).draftId === lastSent.draftId))
      return say('needs_person', 'the last chaser bounced: check the address on record, then send again');
    if (unsent.length > 0) return say('awaiting_approval', 'approve and send the drafted chaser');
    if (told !== undefined && lastSent === undefined && lastReply === undefined)
      return addDays(told.at.slice(0, 10), rechase) < asOf
        ? say('chase_again', `asked by a person on ${told.at.slice(0, 10)}; nothing since`)
        : say('awaiting_reply', `asked by a person on ${told.at.slice(0, 10)}; wait for what comes`);
    const brokenOn = live
      .filter((x) => x.promise !== undefined && (lastSent === undefined || lastSent.at.slice(0, 10) <= x.promise.payBy))
      .map((x) => x.promise!.payBy)
      .sort()
      .at(-1);
    if (brokenOn !== undefined) return say('promise_broken', `they promised payment by ${brokenOn}; chase again`);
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
    const unexplained = query ? [] : unexplainedFrom(ledger, opened.party);
    if (unexplained.length > 0)
      return say(
        'needs_person',
        `${opened.party} paid ${unexplained.map((r) => `${r.unallocated} on ${r.date}`).join(' and ')} without saying what for: match it, or wait for the breakdown, before chasing`,
      );
    if (own.heldUntil !== undefined && asOf < own.heldUntil && !query)
      return say('held', `wait until ${own.heldUntil}: a fair test is comparing two ways (“${own.way!.name}”)`);
    if (lastSent === undefined) return say('needs_chaser', query ? 'draft the letter asking about the differences' : 'draft a chaser');
    if (sent.length >= escalateAfter && days(lastSent.at, asOf) >= rechase)
      return say('needs_person', `${sent.length} chasers had no settling reply; escalate to ${policy.escalateTo ?? 'a person'}`);
    if (days(lastSent.at, asOf) >= rechase) return say('chase_again', `no reply for ${days(lastSent.at, asOf)} days; draft another chaser`);
    return say(
      'awaiting_reply',
      `chase again from ${new Date(Date.parse(lastSent.at.slice(0, 10)) + rechase * 86_400_000).toISOString().slice(0, 10)}`,
    );
  });
}

/**
 * Escalates every case whose chasers have run out (the policy's number sent, and no settling reply since the last one for the
 * rechase interval) to the named person. Returns the events; a case already escalated is left alone.
 */
export function escalateCases(ledger: LedgerState, events: readonly CaseEvent[], policy: FollowUpPolicy, at: string): CaseEvent[] {
  if (policy.escalateTo === undefined) return [];
  const to = policy.escalateTo;
  return caseViews(events, ledger, policy, ledger.asOf)
    .filter((c) => c.status === 'needs_person' && /chasers had no settling reply/.test(c.next))
    .map((c) => ({ type: 'case.escalated', at, caseId: c.caseId, to, why: `${c.chasersSent} chasers had no settling reply` }));
}
