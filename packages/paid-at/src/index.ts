/**
 * Where a company is paid (ADR 0116). The commonest way to steal from a business is one changed line on a paper that looks right: the
 * account to pay. So the accounts a company's papers name are read and kept, not as numbers but as a fingerprint and their last four
 * characters. A different one is new until somebody confirms it by a way that did not come with the paper.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type AccountKind = 'iban' | 'account' | 'handle';
export interface Account {
  readonly kind: AccountKind;
  /** Letters and digits only, capitals, no zeros in front of a plain account number. */
  readonly number: string;
  /** The bank or branch code beside it, when the paper gives one. It is public. */
  readonly bank?: string;
}

const compact = (s: string) => s.replace(/[\s.\-–]/g, '').toUpperCase();
/** ISO 13616: the two check digits hold for the rest. */
export function ibanHolds(s: string): boolean {
  const x = compact(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(x)) return false;
  let r = 0;
  for (const ch of x.slice(4) + x.slice(0, 4)) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const c of v) r = (r * 10 + Number(c)) % 97;
  }
  return r === 1;
}
const plain = (digits: string) => compact(digits).replace(/^0+(?=\d{5})/, '');
/** One value that is an account and nothing else: a cell of a list. */
export function accountOf(value: string): Account | undefined {
  const v = value.trim();
  if (ibanHolds(v)) return { kind: 'iban', number: compact(v) };
  if (/^\d[\d \-–]{4,26}\d$/.test(v)) {
    const n = plain(v);
    if (n.length >= 6 && n.length <= 18) return { kind: 'account', number: n };
  }
  if (/^[A-Za-z0-9._-]{2,64}@[A-Za-z]{2,32}$/.test(v)) return { kind: 'handle', number: v.toUpperCase() };
  return undefined;
}

const LABEL = String.raw`(?:a\s*\/\s*c|acc(?:oun)?t|account)\.?(?:\s*(?:no|num|number|#))?\.?`;
/** The accounts a text names. A plain number counts only right after the word for it: a long number alone is anything. */
export function accountsIn(text: string): Account[] {
  const out = new Map<string, Account>();
  const add = (a: Account) => {
    const k = `${a.kind}|${a.number}`;
    if (!out.has(k) || (out.get(k)!.bank === undefined && a.bank !== undefined)) out.set(k, a);
  };
  for (const m of text.matchAll(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{2,4}){3,9}\b/g)) {
    // a word after it can be taken in with it: the longest beginning that holds is the number
    const x = compact(m[0]);
    for (let n = Math.min(34, x.length); n >= 15; n--)
      if (ibanHolds(x.slice(0, n))) {
        add({ kind: 'iban', number: x.slice(0, n) });
        break;
      }
  }
  // a branch code near it: eleven characters with a zero in the fifth place, or three pairs of digits
  const bankNear = (at: number): string | undefined => {
    const near = text.slice(Math.max(0, at - 220), at + 260);
    return (/\b([A-Z]{4}0[A-Z0-9]{6})\b/.exec(near) ?? /\b(\d{2}-\d{2}-\d{2})\b/.exec(near))?.[1];
  };
  for (const m of text.matchAll(
    new RegExp(String.raw`(?<![A-Za-z])${LABEL}\s*(?:\([^)\n]{0,30}\))?[\s:.\-–=]{0,24}(\d[\d \-–]{4,26}\d)(?![\d%])`, 'gi'),
  )) {
    const n = plain(m[1]!);
    if (n.length < 6 || n.length > 18) continue;
    const bank = bankNear(m.index);
    add({ kind: 'account', number: n, ...(bank !== undefined ? { bank } : {}) });
  }
  for (const m of text.matchAll(/\b(?:upi|vpa)(?:\s*id)?[\s:.\-–=]{1,12}([A-Za-z0-9._-]{2,64}@[A-Za-z]{2,32})\b(?!\.)/gi))
    add({ kind: 'handle', number: m[1]!.toUpperCase() });
  return [...out.values()];
}

/** How an account is written for a person: never the whole of it. */
export const shown = (a: Account): string =>
  a.kind === 'handle' ? `${a.number.slice(0, 2).toLowerCase()}…${a.number.slice(a.number.indexOf('@')).toLowerCase()}` : a.number.slice(-4);

// ---- what is kept ---------------------------------------------------------------------------------------------------------------

export interface Fingerprint {
  readonly salt: string;
  readonly digest: string;
}
const digestOf = (salt: string, a: Account) => createHmac('sha256', Buffer.from(salt, 'hex')).update(`${a.kind}|${a.number}`).digest('hex');
export const fingerprint = (a: Account, salt = randomBytes(16).toString('hex')): Fingerprint => ({ salt, digest: digestOf(salt, a) });
export const isSame = (f: Fingerprint, a: Account): boolean =>
  timingSafeEqual(Buffer.from(f.digest, 'hex'), Buffer.from(digestOf(f.salt, a), 'hex'));

/**
 * `first`: the only one ever seen for the company; only its own paper says so. `new`: another one, not confirmed. `confirmed`: somebody
 * checked it. `old`: they are not paid there any more. `refused`: it is not theirs.
 */
export type AccountState = 'first' | 'new' | 'confirmed' | 'old' | 'refused';
/** Ways that did not come with the paper. An answer to the message that brought it is not one, and is not offered. */
export const HOW = ['rang', 'met', 'paid_before', 'their_xo'] as const;
export type How = (typeof HOW)[number];
export interface KeptAccount extends Fingerprint {
  readonly accountId: string;
  readonly kind: AccountKind;
  readonly shown: string;
  readonly bank?: string;
  readonly state: AccountState;
  readonly firstSeen: string;
  /** The papers that name it, the latest first. */
  readonly papers: readonly { readonly sourceId: string; readonly at: string }[];
  /** The company's own word it was last held against, exactly, not by its last characters. */
  readonly heldAgainst?: string;
  readonly settled?: { readonly how?: How; readonly with?: string; readonly by: string; readonly at: string; readonly note?: string };
}
export const PAPERS_KEPT = 20;

/** Adds what a paper says. The first account a company is ever seen with is taken as it is; any other is new until confirmed. */
export function seenOnPaper(
  kept: readonly KeptAccount[],
  a: Account,
  paper: { readonly sourceId: string; readonly at: string },
  id: () => string,
): { readonly kept: readonly KeptAccount[]; readonly what: 'known' | 'first' | 'new' | 'again' } {
  const had = kept.find((k) => isSame(k, a));
  if (had !== undefined) {
    if (had.papers.some((p) => p.sourceId === paper.sourceId)) return { kept, what: 'known' };
    const next: KeptAccount = {
      ...had,
      ...(had.bank === undefined && a.bank !== undefined ? { bank: a.bank } : {}),
      papers: [paper, ...had.papers].slice(0, PAPERS_KEPT),
    };
    return { kept: kept.map((k) => (k === had ? next : k)), what: had.state === 'refused' || had.state === 'old' ? 'again' : 'known' };
  }
  const state: AccountState = kept.some((k) => k.state !== 'refused') ? 'new' : 'first';
  const next: KeptAccount = {
    accountId: id(),
    kind: a.kind,
    shown: shown(a),
    ...(a.bank !== undefined ? { bank: a.bank } : {}),
    ...fingerprint(a),
    state,
    firstSeen: paper.at,
    papers: [paper],
  };
  return { kept: [...kept, next], what: state === 'first' ? 'first' : 'new' };
}

export type Hold = 'new' | 'refused' | 'old' | 'unknown';
/** Whether a row may go on at this account: undefined when it may, or when nothing is known of the company yet. */
export function holds(kept: readonly KeptAccount[], a: Account): Hold | undefined {
  if (kept.length === 0) return undefined;
  const k = kept.find((x) => isSame(x, a));
  if (k === undefined) return 'unknown';
  return k.state === 'first' || k.state === 'confirmed' ? undefined : k.state;
}
/** The one they are paid at now, the best settled first. */
export const current = (kept: readonly KeptAccount[]): KeptAccount | undefined =>
  kept.find((k) => k.state === 'confirmed') ?? kept.find((k) => k.state === 'first');
