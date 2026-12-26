/**
 * ADR 0103 — a ledger's promise book, from its own log and its cases' replies, and recording what a person here was told.
 */
import { ErrorCode, XoError } from '@xo/errors';
import { promiseBook, promisesIn, type LedgerEvent, type PromiseBook } from '@xo/ledger';
import type { FsLedgerStore, LedgerDefinition } from './store.js';

export async function bookOf(ledgers: FsLedgerStore, d: LedgerDefinition, asOf: string): Promise<PromiseBook> {
  const events = await ledgers.events(d.ledgerId);
  const state = await ledgers.stateAt(d.ledgerId, d.policy, asOf);
  return promiseBook(promisesIn(events, await ledgers.caseEvents(d.ledgerId), state), state);
}

export interface Told {
  readonly party: string;
  readonly payBy: string;
  /** The lines it is about; every open one of the company when absent. */
  readonly references?: readonly string[];
  readonly who?: string;
  readonly note?: string;
}

/** Records what somebody who owes money told a person here. Returns how many lines it covers. */
export async function recordTold(ledgers: FsLedgerStore, d: LedgerDefinition, t: Told, by: string, now = new Date()): Promise<number> {
  const at = now.toISOString();
  const st = await ledgers.stateAt(d.ledgerId, d.policy, at.slice(0, 10));
  const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
  const open = st.expected.filter((x) => same(x.party, t.party) && x.mark === undefined && x.outstanding > 0);
  if (open.length === 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, `nothing is open with ${t.party} in this ledger`);
  const picked = t.references === undefined ? open : open.filter((x) => t.references!.some((r) => same(r, x.reference)));
  const missing = (t.references ?? []).filter((r) => !open.some((x) => same(r, x.reference)));
  if (missing.length > 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, `${missing[0]} is not open with ${t.party}`);
  return ledgers.append(d.ledgerId, () => ({
    events: picked.map((x): LedgerEvent => ({
      type: 'expected.promised',
      at,
      expectedId: x.id,
      payBy: t.payBy,
      via: 'person',
      by,
      ...(t.who !== undefined ? { who: t.who } : {}),
      ...(t.note !== undefined ? { note: t.note } : {}),
    })),
    result: picked.length,
  }));
}
