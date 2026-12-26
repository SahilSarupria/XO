/**
 * ADR 0109 — what was agreed with each company, kept beside the ledgers and held against every line they have.
 *
 *   agreements/terms.json   every rate agreed, from which day, where it comes from and who recorded it. A rate is never rewritten: a
 *                           new one starts on its day, and one recorded by mistake is withdrawn and stays on record as withdrawn.
 *
 * XO asks nobody by itself. A person opens the question; its letter goes through the governed path every chaser goes through (ADR
 * 0076): approved by a person, to the ledger's own contacts, checked against the ledger as it goes. Or a person says they asked
 * themselves.
 */
import { randomBytes } from 'node:crypto';
import {
  clash,
  holdAll,
  partyKey,
  quoteHolds,
  ratesSaid,
  suggestTerms,
  type Held,
  type Holding,
  type Line,
  type Term,
} from '@xo/agreements';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import {
  agreedCase,
  caseViews,
  draftLetter,
  ledgerState,
  type CaseView,
  type FollowUpPolicy,
  type LedgerState,
  type QueryLine,
} from '@xo/ledger';
import { documentInputOf } from '../document-fields/input.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceSourcesStore, workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface KeptTerm extends Term {
  readonly recordedBy: string;
  readonly recordedAt: string;
  readonly withdrawn?: { readonly at: string; readonly by: string; readonly why?: string };
}
interface TermsDoc {
  readonly schema: 'xo.agreements.v1';
  readonly terms: readonly KeptTerm[];
}
export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const ledgersOf = (c: Where) => ledgerStore(c.workspace, c.dataConfig);
const TERMS = 'agreements/terms.json';
export const MAX_TERMS = 5_000;
const invalid = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

export const allTerms = async (c: Where): Promise<readonly KeptTerm[]> => (await readDoc<TermsDoc>(store(c), TERMS))?.terms ?? [];
export const liveTerms = async (c: Where): Promise<KeptTerm[]> => (await allTerms(c)).filter((t) => t.withdrawn === undefined);

// ---- recording what was agreed --------------------------------------------------------------------------------------------------

async function textOf(c: Where, sourceId: string): Promise<string> {
  const sources = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const [meta, bytes] = [await sources.get(sourceId), await sources.getContent(sourceId)];
  if (!meta.ok || !bytes.ok) throw new NotFoundError('no such document');
  const input = documentInputOf(meta.value.extension, bytes.value, meta.value.originalFilename);
  if ('problem' in input) return refuse(`this document cannot be read here: ${input.problem}`, 'unreadable');
  return [input.text, ...(input.tables ?? []).flatMap((t) => t.rows.map((r) => r.join(' ')))].join('\n');
}
/** Every per cent a document states, with the words around it: a person picks the one that is the rate. */
export const ratesIn = async (c: Where, sourceId: string) => ratesSaid(await textOf(c, sourceId));

export async function recordTerms(c: Where, given: readonly Omit<Term, 'termId'>[], by: string, now = new Date()): Promise<KeptTerm[]> {
  const texts = new Map<string, string>();
  for (const t of given) {
    if (t.basis.kind !== 'document') continue;
    const id = t.basis.sourceId;
    if (!texts.has(id)) texts.set(id, await textOf(c, id));
    const holds = quoteHolds(texts.get(id)!, t.basis.quote, t.rate);
    if (holds === 'not_in_document') invalid(`these words are not in the document: “${t.basis.quote.slice(0, 120)}”`);
    if (holds === 'other_rate') invalid(`the words given for ${t.party} do not say ${t.rate}`);
  }
  const added: KeptTerm[] = given.map((t) => ({
    ...t,
    termId: `ag_${randomBytes(10).toString('hex')}`,
    recordedBy: by,
    recordedAt: now.toISOString(),
  }));
  await updateDoc<TermsDoc>(store(c), c.workspace.workspaceId, TERMS, (cur) => {
    const terms = [...(cur?.terms ?? [])];
    for (const t of added) {
      const other = clash(
        t,
        terms.filter((x) => x.withdrawn === undefined),
      );
      if (other !== undefined)
        refuse(
          `${t.party} has a rate from ${t.from} already (${other.rate}${other.per === 'percent' ? '%' : ' each'}): withdraw it first if it is wrong`,
          'clash',
        );
      terms.push(t);
    }
    if (terms.length > MAX_TERMS) refuse(`a workspace keeps up to ${MAX_TERMS} rates`, 'too_many');
    return { schema: 'xo.agreements.v1', terms };
  });
  await keepCasesTrue(c, now);
  return added;
}

export async function withdrawTerm(c: Where, termId: string, by: string, why: string | undefined, now = new Date()): Promise<KeptTerm> {
  const next = await updateDoc<TermsDoc>(store(c), c.workspace.workspaceId, TERMS, (cur) => {
    const t = cur?.terms.find((x) => x.termId === termId);
    if (cur === undefined || t === undefined) throw new NotFoundError('no such rate');
    if (t.withdrawn !== undefined) return undefined;
    const withdrawn = { at: now.toISOString(), by, ...(why !== undefined ? { why } : {}) };
    return { ...cur, terms: cur.terms.map((x) => (x.termId === termId ? { ...x, withdrawn } : x)) };
  });
  await keepCasesTrue(c, now);
  return next!.terms.find((x) => x.termId === termId)!;
}

// ---- holding the ledgers against it ---------------------------------------------------------------------------------------------

const ASIDE: Readonly<Record<string, string>> = {
  written_off: 'a person wrote it off',
  reversed: 'it was reversed',
  disputed: 'it is in dispute',
};
export const linesOf = (st: LedgerState): Line[] =>
  st.expected.map((x) => ({
    id: x.id,
    reference: x.reference,
    party: x.party,
    amount: x.amount,
    ...(x.base !== undefined ? { base: x.base } : {}),
    // what the payer was entitled to take off came in too, as credit
    got: Math.round((x.received + (x.deducted ?? 0)) * 100) / 100,
    ...(x.status === 'rate_difference' ? { paidAtOtherRate: true } : {}),
    ...(x.period !== undefined ? { period: x.period } : {}),
    ...(x.dueDate !== undefined ? { dueDate: x.dueDate } : {}),
    ...(x.mark !== undefined && ASIDE[x.mark] !== undefined ? { aside: ASIDE[x.mark]! } : {}),
  }));

const asQuery = (h: Held): QueryLine => ({
  reference: h.reference,
  kind: 'short',
  expected: h.agreed!,
  stated: Math.round((h.agreed! - h.missing) * 100) / 100,
  short: h.missing,
  why: h.why,
  itemId: h.id,
  got: h.got,
});
/** The most lines one letter asks about: the largest first. */
export const MAX_LETTER_LINES = 100;
const forLetter = (held: readonly Held[], party: string): QueryLine[] =>
  held
    .filter((h) => h.missing > 0 && partyKey(h.party) === partyKey(party))
    .sort((a, b) => b.missing - a.missing || a.reference.localeCompare(b.reference))
    .slice(0, MAX_LETTER_LINES)
    .map(asQuery);

export interface LedgerHeld {
  readonly ledger: LedgerDefinition;
  readonly state: LedgerState;
  readonly holding: Holding;
  /** The open or latest question to each company, by its key. */
  readonly cases: ReadonlyMap<string, CaseView>;
}

export async function heldByLedger(c: Where, now = new Date(), ledgerId?: string): Promise<LedgerHeld[]> {
  const terms = await liveTerms(c);
  const today = now.toISOString().slice(0, 10);
  const out: LedgerHeld[] = [];
  for (const ledger of await ledgersOf(c).list()) {
    if (ledgerId !== undefined && ledger.ledgerId !== ledgerId) continue;
    const state = await ledgersOf(c).stateAt(ledger.ledgerId, ledger.policy, today);
    const holding = holdAll(linesOf(state), terms, ledger.policy.tolerance ?? 1);
    const cases = new Map<string, CaseView>();
    if (ledger.followUp !== undefined)
      for (const x of caseViews(await ledgersOf(c).caseEvents(ledger.ledgerId), state, ledger.followUp, today))
        if (x.about === 'agreed') cases.set(partyKey(x.party), x);
    out.push({ ledger, state, holding, cases });
  }
  return out;
}

export async function suggestions(c: Where, held: readonly LedgerHeld[]) {
  const terms = await liveTerms(c);
  return held.flatMap((h) =>
    suggestTerms(linesOf(h.state), terms, h.ledger.policy.tolerance ?? 1).map((s) => ({ ...s, ledgerId: h.ledger.ledgerId })),
  );
}

/** Every question already open is kept to what is still short: money that came, a rate withdrawn or a new one changes it at once. */
export async function keepCasesTrue(c: Where, now = new Date()): Promise<number> {
  const terms = await liveTerms(c);
  const today = now.toISOString().slice(0, 10);
  let changed = 0;
  for (const d of await ledgersOf(c).list()) {
    const followUp = d.followUp;
    if (followUp === undefined) continue;
    if (!(await ledgersOf(c).caseEvents(d.ledgerId)).some((e) => e.type === 'case.opened' && e.about === 'agreed')) continue;
    changed += await ledgersOf(c).appendCases(d.ledgerId, (ledger, cases) => {
      const st = ledgerState(ledger, d.policy, today);
      const { held } = holdAll(linesOf(st), terms, d.policy.tolerance ?? 1);
      const events = caseViews(cases, st, followUp, today)
        .filter((x) => x.about === 'agreed' && x.status !== 'resolved')
        .flatMap((x) => {
          // only what was asked about: a line found short later is a new question
          const asked = new Set((x.lines ?? []).map((l) => l.itemId));
          const still = forLetter(held, x.party).filter((l) => asked.has(l.itemId));
          return agreedCase(cases, st, followUp, x.party, still, now.toISOString(), now.toISOString()).events;
        });
      return { events, result: events.length };
    });
  }
  return changed;
}

/** How a ledger nobody has set up follows up, until somebody says otherwise. */
const PLAIN_FOLLOW_UP: Omit<FollowUpPolicy, 'contacts'> = {
  subject: '{party}: {count} overdue, {currency} {total} [{case}]',
  body: 'Dear {party} team,\n\nThese are overdue:\n\n{items}\n\nPlease tell us when they will be paid. Please quote {case} in your reply.\n\nRegards,\n{signature}',
};

/** Opens the question to one company: its letter drafted for approval, or a person's word that they asked themselves. */
export async function ask(
  c: Where,
  i: {
    readonly ledgerId: string;
    readonly party: string;
    readonly how: 'letter' | 'told';
    readonly note?: string;
    /** Where the letter goes, when the ledger has no address for them: kept as this company's contact. */
    readonly to?: string;
  },
  by: string,
  now = new Date(),
): Promise<{ readonly caseId: string; readonly draftId?: string; readonly lines: number; readonly amount: number }> {
  const d = await ledgersOf(c).get(i.ledgerId);
  if (d === undefined) throw new NotFoundError('no such ledger');
  const known = Object.keys(d.followUp?.contacts ?? {}).find(
    (p) => partyKey(p) === partyKey(i.party) && d.followUp!.contacts[p]!.length > 0,
  );
  const contacts = { ...(d.followUp?.contacts ?? {}), ...(known === undefined && i.to !== undefined ? { [i.party]: [i.to] } : {}) };
  const followUp: FollowUpPolicy = { ...(d.followUp ?? PLAIN_FOLLOW_UP), contacts };
  // nothing is kept when there is nothing to ask
  const short = (await heldByLedger(c, now, i.ledgerId))[0]!.holding.held.some(
    (h) => h.missing > 0 && partyKey(h.party) === partyKey(i.party),
  );
  if (short && (d.followUp === undefined || (known === undefined && i.to !== undefined))) await ledgersOf(c).update({ ...d, followUp });
  const terms = await liveTerms(c);
  const at = now.toISOString();
  type Asked = { readonly caseId: string; readonly draftId?: string; readonly lines: number; readonly amount: number };
  return ledgersOf(c).appendCases<Asked>(i.ledgerId, (ledger, cases) => {
    const st = ledgerState(ledger, d.policy, at.slice(0, 10));
    const lines = forLetter(holdAll(linesOf(st), terms, d.policy.tolerance ?? 1).held, i.party);
    if (lines.length === 0) return refuse(`nothing from ${i.party} is short of what was agreed`, 'nothing_short');
    const opened = agreedCase(cases, st, followUp, i.party, lines, at, at);
    const caseId = opened.caseId!;
    const amount = Math.round(lines.reduce((n, l) => n + l.short, 0) * 100) / 100;
    if (i.how === 'told')
      return {
        events: [
          ...opened.events,
          { type: 'case.told' as const, at, caseId, by, lines, ...(i.note !== undefined ? { note: i.note } : {}) },
        ],
        result: { caseId, lines: lines.length, amount },
      };
    const view = caseViews([...cases, ...opened.events], st, followUp, at.slice(0, 10)).find((x) => x.caseId === caseId)!;
    const waiting = view.awaitingApproval[0];
    if (waiting !== undefined) return { events: opened.events, result: { caseId, draftId: waiting, lines: lines.length, amount } };
    if (view.status !== 'needs_chaser' && view.status !== 'chase_again')
      return refuse(`${i.party} has been asked already: ${view.next}`, 'asked');
    const letter = draftLetter(view, followUp, d.policy.currency, at);
    if ('problem' in letter) return refuse(letter.problem, 'no_address');
    return { events: [...opened.events, letter], result: { caseId, draftId: letter.draftId, lines: lines.length, amount } };
  });
}
