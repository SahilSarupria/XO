/**
 * ADR 0116 — where each company is paid, and what to do when a paper names another account.
 *
 *   paid-at/companies/<co_…>.json   the accounts a company's papers name: a fingerprint, the last four characters, where it was seen,
 *                                   and what a person said about it
 *   paid-at/read.json               which papers were read, and how many could not be put down to one company
 *   paid-at/their-word.json         where connected companies say, from their own XO, that they are paid
 *   paid-at/own.json                where this business itself is paid, for the companies it keeps a connection with (ADR 0101)
 *
 * No account number is kept. XO pays nobody. What it does: say that an account changed, hold back a row that would use one nobody
 * confirmed, and take a company's own word for it only when it comes from that company's own XO.
 */
import { createHash, randomBytes } from 'node:crypto';
import { partyKey } from '@xo/agreements';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import {
  accountOf,
  accountsIn,
  current,
  fingerprint,
  holds,
  isSame,
  seenOnPaper,
  shown,
  type Account,
  type Fingerprint,
  type How,
  type KeptAccount,
} from '@xo/paid-at';
import { connections } from '../both-sides/service.js';
import { companyIn, knownCompanies, type Here } from '../companies/known.js';
import { documentInputOf } from '../document-fields/input.js';
import { companySubject } from '../know-how/service.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceSourcesStore, workspaceStateStore } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

const store = (c: Here) => workspaceStateStore(c.workspace, c.dataConfig);
const FOLDER = 'paid-at/companies';
const READ = 'paid-at/read.json';
const OWN = 'paid-at/own.json';
const WORD = 'paid-at/their-word.json';
export const PAID_AT_LIMITS = { papersAPass: 200, textChars: 400_000, own: 5, readKept: 20_000 } as const;
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

export interface CompanyAccounts {
  readonly schema: 'xo.paid-at.v1';
  readonly companyId: string;
  readonly company: string;
  readonly accounts: readonly KeptAccount[];
}
interface ReadDoc {
  readonly schema: 'xo.paid-at-read.v1';
  readonly sources: readonly string[];
  /** Papers that name an account and more than one company, or none XO knows. */
  readonly unsure: readonly string[];
}
interface OwnAccount extends Fingerprint {
  /** How it is written: an IBAN, a plain number or a payment address. */
  readonly kind?: Account['kind'];
  readonly shown: string;
  readonly bank?: string;
  readonly at: string;
  readonly by: string;
}
interface OwnDoc {
  readonly schema: 'xo.paid-at-own.v1';
  readonly accounts: readonly OwnAccount[];
}
const keyFor = (company: string) => companySubject(company).id;
const fileFor = (company: string) => `${FOLDER}/${keyFor(company)}.json`;
export const accountsOf = (c: Here, company: string) => readDoc<CompanyAccounts>(store(c), fileFor(company));
export const allAccounts = async (c: Here): Promise<CompanyAccounts[]> =>
  (await listDocs<CompanyAccounts>(store(c), FOLDER)).sort((a, b) => a.company.localeCompare(b.company));
export const ownAccounts = async (c: Here): Promise<readonly OwnAccount[]> => (await readDoc<OwnDoc>(store(c), OWN))?.accounts ?? [];

// ---- reading papers -------------------------------------------------------------------------------------------------------------

const ACCOUNT_COLUMN = /\b(?:a\s*\/?\s*c|acc(?:oun)?t|account|iban|upi|vpa)\b/i;
interface Found {
  readonly company: string;
  readonly account: Account;
}
/** What one paper says: in a list, row by row; in running text, only when it is about a single company XO knows. */
function saidIn(
  input: { readonly text: string; readonly tables?: readonly { readonly rows: readonly (readonly string[])[] }[] },
  known: ReadonlyMap<string, string>,
  notThem: ReadonlySet<string>,
  mine: (a: Account) => boolean,
): { readonly found: Found[]; readonly unsure: boolean } {
  const found: Found[] = [];
  let rowsSaid = false;
  for (const t of input.tables ?? []) {
    const head = t.rows.findIndex((r) => r.some((x) => x.length <= 60 && ACCOUNT_COLUMN.test(x)));
    if (head === -1) continue;
    const cols = t.rows[head]!.flatMap((x, i) => (x.length <= 60 && ACCOUNT_COLUMN.test(x) ? [i] : []));
    for (const r of t.rows.slice(head + 1)) {
      const who = companyIn(Object.fromEntries(r.map((x, i) => [String(i), x])), known);
      if (who === undefined) continue;
      for (const i of cols) {
        const a = accountOf(r[i] ?? '');
        if (a === undefined || mine(a)) continue;
        rowsSaid = true;
        found.push({ company: known.get(who.key)!, account: a });
      }
    }
  }
  if (rowsSaid) return { found, unsure: false };
  const text = input.text.slice(0, PAID_AT_LIMITS.textChars);
  const accounts = accountsIn(text).filter((a) => !mine(a));
  if (accounts.length === 0) return { found, unsure: false };
  // whole words only: "Alder" is not in "Alderney"
  const words = ` ${text.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const named = [...known].filter(
    ([k, name]) =>
      !notThem.has(k) &&
      words.includes(
        ` ${name
          .toUpperCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim()} `,
      ),
  );
  if (named.length !== 1) return { found, unsure: true };
  return { found: accounts.map((account) => ({ company: named[0]![1], account })), unsure: false };
}

export interface Change {
  readonly company: string;
  readonly accountId: string;
  readonly what: 'new' | 'again';
}
/** Reads the papers that came since the last time. Returns the accounts that are new for a company, or named again after being refused. */
export async function readPapers(c: Here): Promise<Change[]> {
  const known = await knownCompanies(c);
  if (known.size === 0) return [];
  const sources = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const list = await sources.list();
  if (!list.ok) return [];
  const before = await readDoc<ReadDoc>(store(c), READ);
  const done = new Set(before?.sources ?? []);
  // the oldest first: the account a company always had comes before the one that changed
  const todo = list.value
    .filter((s) => !done.has(s.sourceId))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, PAID_AT_LIMITS.papersAPass);
  if (todo.length === 0) return [];
  const own = await ownAccounts(c);
  const mine = (a: Account) => own.some((o) => isSame(o, a));
  const notThem = new Set([partyKey(c.workspace.name ?? '')]);
  const changes: Change[] = [];
  const unsure: string[] = [];
  for (const s of todo) {
    const bytes = await sources.getContent(s.sourceId);
    if (!bytes.ok) continue;
    let input: ReturnType<typeof documentInputOf>;
    try {
      input = documentInputOf(s.extension, bytes.value, s.originalFilename);
    } catch {
      continue;
    }
    if ('problem' in input) continue;
    const said = saidIn(input, known, notThem, mine);
    if (said.unsure) unsure.push(s.sourceId);
    for (const f of said.found) {
      await updateDoc<CompanyAccounts>(store(c), c.workspace.workspaceId, fileFor(f.company), (cur) => {
        const r = seenOnPaper(cur?.accounts ?? [], f.account, { sourceId: s.sourceId, at: s.createdAt }, newId);
        if (r.what === 'new' || r.what === 'again')
          changes.push({ company: f.company, accountId: r.kept.find((k) => isSame(k, f.account))!.accountId, what: r.what });
        if (cur !== undefined && r.kept === cur.accounts) return undefined;
        return { schema: 'xo.paid-at.v1', companyId: keyFor(f.company), company: cur?.company ?? f.company, accounts: r.kept };
      });
    }
  }
  await updateDoc<ReadDoc>(store(c), c.workspace.workspaceId, READ, (cur) => ({
    schema: 'xo.paid-at-read.v1',
    sources: [...new Set([...(cur?.sources ?? []), ...todo.map((s) => s.sourceId)])].slice(-PAID_AT_LIMITS.readKept),
    unsure: [...new Set([...(cur?.unsure ?? []), ...unsure])].slice(-200),
  }));
  return changes;
}
const newId = () => `pa_${randomBytes(8).toString('hex')}`;
export const unsurePapers = async (c: Here): Promise<number> => (await readDoc<ReadDoc>(store(c), READ))?.unsure.length ?? 0;

// ---- a company's own word -------------------------------------------------------------------------------------------------------

interface WordDoc {
  readonly schema: 'xo.paid-at-word.v1';
  /** By the workspace that says it. */
  readonly said: Readonly<Record<string, readonly OwnAccount[]>>;
}
const connected = async (c: Here) => (await connections(c)).filter((x) => x.state === 'on');
/** Brings each connected company's own word here, read from its own XO, and only while both sides hold the connection. */
export async function syncWord(c: Here, workspaces: WorkspaceStore): Promise<void> {
  const said: Record<string, readonly OwnAccount[]> = {};
  for (const x of await connected(c)) {
    const w = await workspaces.get(x.peerWorkspace);
    if (!w.ok) continue;
    const other: Here = { workspace: w.value, dataConfig: c.dataConfig, env: c.env };
    if (!(await connected(other)).some((y) => y.peerWorkspace === c.workspace.workspaceId)) continue;
    const own = await ownAccounts(other);
    if (own.length > 0) said[x.peerWorkspace] = own;
  }
  await updateDoc<WordDoc>(store(c), c.workspace.workspaceId, WORD, (cur) =>
    JSON.stringify(cur?.said ?? {}) === JSON.stringify(said) ? undefined : { schema: 'xo.paid-at-word.v1', said },
  );
  await holdAgainstWord(c);
}
/** The whole number of a kept account, read again from a paper that names it. */
async function numberOf(c: Here, a: KeptAccount): Promise<Account | undefined> {
  const sources = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  for (const p of a.papers.slice(0, 3)) {
    const [about, bytes] = [await sources.get(p.sourceId), await sources.getContent(p.sourceId)];
    if (!about.ok || !bytes.ok) continue;
    let input: ReturnType<typeof documentInputOf>;
    try {
      input = documentInputOf(about.value.extension, bytes.value, about.value.originalFilename);
    } catch {
      continue;
    }
    if ('problem' in input) continue;
    const cells = (input.tables ?? []).flatMap((t) => t.rows.flat()).flatMap((x) => accountOf(x) ?? []);
    const hit = [...accountsIn(input.text.slice(0, PAID_AT_LIMITS.textChars)), ...cells].find((x) => isSame(a, x));
    if (hit !== undefined) return hit;
  }
  return undefined;
}
/**
 * Holds what papers named against what each connected company says itself: the whole number, never its last characters, because a thief can
 * open an account that ends the same. What agrees is confirmed by their word; what their word confirmed and no longer says is left.
 */
async function holdAgainstWord(c: Here, now = new Date()): Promise<void> {
  const kept_ = (await readDoc<WordDoc>(store(c), WORD))?.said ?? {};
  // a company that is connected and says nothing any more took its word back; one that is not connected is not asked
  const word = new Map((await connected(c)).map((x) => [partyKey(x.party), kept_[x.peerWorkspace] ?? []] as const));
  if (word.size === 0) return;
  const at = now.toISOString();
  for (const x of await allAccounts(c)) {
    const own = word.get(partyKey(x.company));
    if (own === undefined) continue;
    const said = own
      .map((o) => o.digest)
      .sort()
      .join('|');
    const tag = createHash('sha256').update(said).digest('hex').slice(0, 16);
    const agrees = new Map<string, boolean>();
    for (const a of x.accounts) {
      const byWord = a.settled?.how === 'their_xo';
      if (a.heldAgainst === tag || (a.state === 'confirmed' && !byWord) || (own.length === 0 && !byWord)) continue;
      if (own.length === 0) {
        agrees.set(a.accountId, false);
        continue;
      }
      const number = await numberOf(c, a);
      if (number !== undefined)
        agrees.set(
          a.accountId,
          own.some((o) => isSame(o, number)),
        );
    }
    if (agrees.size === 0) continue;
    await updateDoc<CompanyAccounts>(store(c), c.workspace.workspaceId, fileFor(x.company), (cur) =>
      cur === undefined
        ? undefined
        : {
            ...cur,
            accounts: cur.accounts.map((a): KeptAccount => {
              const theirs = agrees.get(a.accountId);
              if (theirs === undefined) return a;
              const byWord = a.state === 'confirmed' && a.settled?.how === 'their_xo';
              if (theirs)
                return {
                  ...a,
                  heldAgainst: tag,
                  state: 'confirmed',
                  settled: byWord ? a.settled! : { how: 'their_xo', by: 'their_xo', at },
                };
              return byWord ? { ...a, heldAgainst: tag, state: 'old', settled: { by: 'their_xo', at } } : { ...a, heldAgainst: tag };
            }),
          },
    );
  }
}
/** What was stated or taken away here is told at once to every company with a connection. */
export async function tellConnected(c: Here, workspaces: WorkspaceStore): Promise<number> {
  let told = 0;
  for (const x of await connected(c)) {
    const w = await workspaces.get(x.peerWorkspace);
    if (!w.ok) continue;
    await syncWord({ workspace: w.value, dataConfig: c.dataConfig, env: c.env }, workspaces);
    told++;
  }
  return told;
}
/** Where connected companies say themselves they are paid, by company. A connection turned off since says nothing. */
export async function theirWord(c: Here): Promise<ReadonlyMap<string, readonly OwnAccount[]>> {
  const said = (await readDoc<WordDoc>(store(c), WORD))?.said ?? {};
  return new Map(
    (await connected(c)).flatMap((x) =>
      said[x.peerWorkspace] !== undefined ? [[partyKey(x.party), said[x.peerWorkspace]!] as const] : [],
    ),
  );
}
export async function stateOwn(c: Here, number: string, bank: string | undefined, by: string, now = new Date()): Promise<OwnAccount> {
  const a = accountOf(number);
  if (a === undefined)
    throw new XoError(
      ErrorCode.INVALID_ARGUMENT,
      'this does not read as an account: give the number, the IBAN or the payment address alone',
    );
  const kept: OwnAccount = {
    ...fingerprint(a),
    kind: a.kind,
    shown: shown(a),
    ...(bank !== undefined ? { bank } : {}),
    at: now.toISOString(),
    by,
  };
  let had: OwnAccount | undefined;
  await updateDoc<OwnDoc>(store(c), c.workspace.workspaceId, OWN, (cur) => {
    const all = cur?.accounts ?? [];
    had = all.find((x) => isSame(x, a));
    if (had !== undefined) return undefined;
    if (all.length >= PAID_AT_LIMITS.own) return refuse(`a business states up to ${PAID_AT_LIMITS.own} accounts`, 'too_many');
    return { schema: 'xo.paid-at-own.v1', accounts: [...all, kept] };
  });
  return had ?? kept;
}
export async function dropOwn(c: Here, digest: string): Promise<void> {
  await updateDoc<OwnDoc>(store(c), c.workspace.workspaceId, OWN, (cur) => {
    if (cur === undefined || !cur.accounts.some((x) => x.digest === digest)) throw new NotFoundError('no such account');
    return { ...cur, accounts: cur.accounts.filter((x) => x.digest !== digest) };
  });
}

// ---- what a person says ---------------------------------------------------------------------------------------------------------

export type Settle =
  | { readonly say: 'theirs'; readonly how: Exclude<How, 'their_xo'>; readonly with?: string; readonly keepOthers: boolean }
  | { readonly say: 'not_theirs'; readonly note?: string };
export async function settle(
  c: Here,
  companyId: string,
  accountId: string,
  s: Settle,
  by: string,
  now = new Date(),
): Promise<CompanyAccounts> {
  if (!/^co_[0-9a-f]{20}$/.test(companyId)) throw new NotFoundError('no such company');
  const at = now.toISOString();
  const next = await updateDoc<CompanyAccounts>(store(c), c.workspace.workspaceId, `${FOLDER}/${companyId}.json`, (cur) => {
    if (cur === undefined || !cur.accounts.some((a) => a.accountId === accountId)) throw new NotFoundError('no such account');
    return {
      ...cur,
      accounts: cur.accounts.map((a): KeptAccount => {
        if (a.accountId === accountId)
          return s.say === 'theirs'
            ? { ...a, state: 'confirmed', settled: { how: s.how, ...(s.with !== undefined ? { with: s.with } : {}), by, at } }
            : { ...a, state: 'refused', settled: { by, at, ...(s.note !== undefined ? { note: s.note } : {}) } };
        // they are paid at the new one now, and at no other
        return s.say === 'theirs' && !s.keepOthers && (a.state === 'first' || a.state === 'confirmed')
          ? { ...a, state: 'old', settled: { by, at } }
          : a;
      }),
    };
  });
  return next!;
}
/** An account a person knows another way, before any paper names it. */
export async function addKnown(
  c: Here,
  company: string,
  i: { readonly number: string; readonly bank?: string; readonly how: Exclude<How, 'their_xo'>; readonly with?: string },
  by: string,
  now = new Date(),
): Promise<CompanyAccounts> {
  const a = accountOf(i.number);
  if (a === undefined)
    throw new XoError(
      ErrorCode.INVALID_ARGUMENT,
      'this does not read as an account: give the number, the IBAN or the payment address alone',
    );
  const at = now.toISOString();
  const settled = { how: i.how, ...(i.with !== undefined ? { with: i.with } : {}), by, at };
  const next = await updateDoc<CompanyAccounts>(store(c), c.workspace.workspaceId, fileFor(company), (cur) => {
    const all = cur?.accounts ?? [];
    const had = all.find((x) => isSame(x, a));
    const accounts: readonly KeptAccount[] =
      had !== undefined
        ? all.map((x) => (x === had ? { ...x, state: 'confirmed' as const, settled } : x))
        : [
            ...all,
            {
              accountId: newId(),
              kind: a.kind,
              shown: shown(a),
              ...(i.bank !== undefined ? { bank: i.bank } : {}),
              ...fingerprint(a),
              state: 'confirmed' as const,
              firstSeen: at,
              papers: [],
              settled,
            },
          ];
    return { schema: 'xo.paid-at.v1', companyId: keyFor(company), company: cur?.company ?? company.trim(), accounts };
  });
  return next!;
}

// ---- what follows from it -------------------------------------------------------------------------------------------------------

/** A refused or left account that a paper named after a person settled it. */
export const namedAgain = (a: KeptAccount): boolean =>
  (a.state === 'refused' || a.state === 'old') && a.settled !== undefined && (a.papers[0]?.at ?? '') > a.settled.at;
export interface Warning {
  readonly companyId: string;
  readonly company: string;
  readonly account: KeptAccount;
  readonly was?: KeptAccount;
  readonly what: 'new' | 'again';
}
export const warningsIn = (all: readonly CompanyAccounts[]): Warning[] =>
  all.flatMap((x) =>
    x.accounts.flatMap((account): Warning[] => {
      const was = current(x.accounts);
      const base = { companyId: x.companyId, company: x.company, account, ...(was !== undefined && was !== account ? { was } : {}) };
      return account.state === 'new' ? [{ ...base, what: 'new' }] : namedAgain(account) ? [{ ...base, what: 'again' }] : [];
    }),
  );
export const warnings = async (c: Here): Promise<Warning[]> => warningsIn(await allAccounts(c));

const ENDS = (s: string) => (s.includes('@') ? s : `ending ${s}`);
/**
 * For one run: why a row that names an account must wait, or nothing. It looks at the row's own words: the company it names, and
 * the account in it. A row that names no known company, or a company XO has never seen an account of, goes on as before.
 */
export async function accountHolds(c: Here): Promise<(values: Readonly<Record<string, string>>) => string | undefined> {
  const all = new Map((await allAccounts(c)).map((x) => [partyKey(x.company), x]));
  const word = await theirWord(c);
  if (all.size === 0 && word.size === 0) return () => undefined;
  const known = new Map([...(await knownCompanies(c)), ...[...all].map(([k, x]) => [k, x.company] as const)]);
  return (values) => {
    const who = companyIn(values, known);
    if (who === undefined) return undefined;
    for (const [column, v] of Object.entries(values)) {
      if (!ACCOUNT_COLUMN.test(column)) continue;
      const a = accountOf(v);
      if (a === undefined) continue;
      const own = word.get(who.key);
      if (own !== undefined) {
        if (own.some((o) => isSame(o, a))) continue;
        return `it would go to an account ${ENDS(shown(a))}, and ${who.name} itself says it is paid at ${own.map((o) => ENDS(o.shown)).join(' or ')}`;
      }
      const kept = all.get(who.key)?.accounts ?? [];
      const hold = holds(kept, a);
      if (hold === undefined) continue;
      const now = current(kept);
      const usual =
        now !== undefined ? `${who.name} is paid at the one ${ENDS(now.shown)}` : `nobody has confirmed where ${who.name} is paid`;
      if (hold === 'refused') return `a person said the account ${ENDS(shown(a))} is not ${who.name}’s`;
      if (hold === 'old') return `${who.name} is not paid at the account ${ENDS(shown(a))} any more`;
      return `it would go to an account ${ENDS(shown(a))} that nobody has confirmed: ${usual}`;
    }
    return undefined;
  };
}
