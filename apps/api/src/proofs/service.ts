/**
 * ADR 0106 — a proof of what companies owe: every line with what is on record about it and whose word it is, sealed, for a bank, an
 * auditor or a lawyer who has no account here.
 *
 *   proofs/<pf_…>.json   the sealed file as it was made, a digest of its link's secret, and when the link was opened
 *
 * What holds:
 *   - a line is taken whole: a dispute, a different figure or a payment on it is in the file too, and lines left out are counted;
 *   - the file never changes; the link says what has happened to each line since, and whether the same line is in another file;
 *   - what a person here wrote down is shown as our word, never as theirs;
 *   - XO says what is on record. It does not say the money is owed.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { LineAnswer, Reply, Request } from '@xo/both-sides';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { CaseEvent, ExpectedView, LedgerEvent, LedgerState } from '@xo/ledger';
import {
  checkSeal,
  makeProof,
  seal,
  since,
  standingOf,
  type Proof,
  type ProofEntry,
  type ProofLine,
  type Sealed,
  type Since,
  type Standing,
} from '@xo/sealed-files';
import type { LedgerDefinition } from '../ledgers/store.js';
import { money } from '../both-sides/page.js';
import { listAsked, nameOf, type Asked } from '../both-sides/service.js';
import { domainClaimsFor } from '../organizations/domains.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export const PROOF_LIMITS = { lines: 500, days: 60, maxDays: 365 } as const;

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
export interface KeptProof {
  readonly schema: 'xo.kept-proof.v1';
  readonly proofId: string;
  readonly ledgerId: string;
  /** The ledger's items, line by line, in the file's order. */
  readonly items: readonly string[];
  readonly sealed: Sealed<Proof>;
  readonly by: string;
  readonly secretSha256: string;
  readonly expiresAt: string;
  readonly endedAt?: string;
  /** How often the link was opened, and when last (at most one count a minute). */
  readonly opened: number;
  readonly lastOpenedAt?: string;
}

const PROOF_ID = /^pf_[0-9a-f]{24}$/;
const WORKSPACE_ID = /^ws_[0-9a-f]{32}$/;
const store = (c: Pick<Where, 'workspace' | 'dataConfig'>) => workspaceStateStore(c.workspace, c.dataConfig);
const keyOf = (id: string): string => {
  if (!PROOF_ID.test(id)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not a proof id');
  return `proofs/${id}.json`;
};
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const refuse = (m: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m);
};

// ---- links ----------------------------------------------------------------------------------------------------------------------

export const proofToken = (workspaceId: string, proofId: string, secret: string): string => `${workspaceId}.${proofId}.${secret}`;
/** The proof a link opens, or undefined for any link that opens none: the caller says one thing for all. */
export async function openProof(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
  now = new Date(),
): Promise<{ readonly c: Where; readonly kept: KeptProof } | undefined> {
  const [workspaceId = '', proofId = '', secret = '', ...rest] = token.split('.');
  if (rest.length > 0 || !WORKSPACE_ID.test(workspaceId) || !PROOF_ID.test(proofId) || !/^[A-Za-z0-9_-]{43}$/.test(secret))
    return undefined;
  const ws = await workspaces.get(workspaceId);
  if (!ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const kept = await readProof(c, proofId);
  if (kept === undefined || !isLive(kept, now)) return undefined;
  const given = Buffer.from(sha(secret), 'hex');
  const want = Buffer.from(kept.secretSha256, 'hex');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return undefined;
  return { c, kept };
}
/** In force: not ended, not past its day, and still as it was sealed (a correction of personal data ends it). */
export const isLive = (k: KeptProof, now = new Date()): boolean =>
  k.endedAt === undefined && Date.parse(k.expiresAt) > now.getTime() && checkSeal(k.sealed).ok;

export const readProof = (c: Pick<Where, 'workspace' | 'dataConfig'>, id: string) => readDoc<KeptProof>(store(c), keyOf(id));
export const listProofs = async (c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<KeptProof[]> =>
  (await listDocs<KeptProof>(store(c), 'proofs')).sort((a, b) => b.sealed.body.madeAt.localeCompare(a.sealed.body.madeAt));

async function change(c: Where, id: string, next: (k: KeptProof) => KeptProof | undefined): Promise<KeptProof> {
  const k = await updateDoc<KeptProof>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such proof');
    return next(cur);
  });
  return k ?? (await readProof(c, id))!;
}

// ---- what is on record about each line --------------------------------------------------------------------------------------------

const day = (iso: string): string =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
/** Ends a sentence once, also when it ends in somebody's quoted words. */
const stop = (s: string): string => (/[.!?]”?$/.test(s) ? s : `${s}.`);
const sameParty = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
const isClosed = (x: ExpectedView) => x.status === 'written_off' || x.status === 'reversed';
export const isOwed = (x: ExpectedView) => x.outstanding > 0 && !isClosed(x);

const answerEntries = (request: Request, r: Reply, a: LineAnswer, currency: string): ProofEntry[] => {
  const who = `${r.by.name}${r.by.role !== undefined ? `, ${r.by.role},` : ''} of ${request.to}`;
  const how = r.via === 'xo' ? 'from their own XO' : 'through a private link sent to them';
  const asked = request.lines.find((l) => l.id === a.line);
  const at = asked?.amount !== undefined ? ` at ${money(asked.amount, currency)}` : '';
  const note = a.note !== undefined ? `: “${a.note}”` : '';
  const says = (kind: ProofEntry['kind'], words: string): ProofEntry => ({
    at: r.at,
    voice: 'them',
    kind,
    words: stop(`${who} ${words}, ${how}${note}`),
  });
  switch (a.says) {
    case 'agree':
      return [
        says('agreed', `agreed this line${at}`),
        ...(a.date !== undefined ? [says('promised', `said it will be paid by ${day(a.date)}`)] : []),
      ];
    case 'different':
      return [says('different', `has it at ${a.amount !== undefined ? money(a.amount, currency) : 'another amount'}`)];
    case 'paid':
      return [
        says(
          'said_paid',
          `said it is paid${a.date !== undefined ? ` on ${day(a.date)}` : ''}${a.reference !== undefined ? `, reference ${a.reference}` : ''}`,
        ),
      ];
    case 'dispute':
      return [says('disputed', 'did not accept it')];
    case 'no_record':
      return [says('no_record', 'has no record of it')];
  }
};

/** Everything on record about one line, whoever it speaks for. */
function entriesOf(
  x: ExpectedView,
  i: {
    readonly ledgerId: string;
    readonly currency: string;
    readonly events: readonly LedgerEvent[];
    readonly cases: readonly CaseEvent[];
    readonly asked: readonly Asked[];
    readonly state: LedgerState;
  },
): ProofEntry[] {
  const out: ProofEntry[] = [];
  const seen = new Set<string>();
  const what = (amount: number, due: string | undefined) => `${money(amount, i.currency)}${due !== undefined ? `, due ${day(due)}` : ''}`;
  for (const e of i.events) {
    if (e.type === 'expected.recorded' && e.item.id === x.id) {
      const papers = e.item.evidence.filter((v) => v.digestSha256 !== undefined);
      if (papers.length === 0 && !seen.has('here')) {
        seen.add('here');
        out.push({ at: e.at, voice: 'here', kind: 'recorded', words: `Entered here as ${what(e.item.amount, e.item.dueDate)}.` });
      }
      for (const v of papers) {
        if (seen.has(v.digestSha256!)) continue;
        seen.add(v.digestSha256!);
        const quote = v.quote !== undefined && v.quote.trim() !== '' ? ` ${stop(`It says “${v.quote.trim().slice(0, 200)}”`)}` : '';
        out.push({
          at: e.at,
          voice: 'document',
          kind: 'recorded',
          words: `Read from a document as ${what(e.item.amount, e.item.dueDate)}.${quote}`,
          document: v.digestSha256!,
        });
      }
    } else if (e.type === 'expected.marked' && e.expectedId === x.id) {
      if (e.mark === 'disputed')
        out.push({
          at: e.at,
          voice: 'here',
          kind: 'disputed',
          words: stop(`Marked here as in dispute${e.note !== undefined ? `: “${e.note}”` : ''}`),
        });
      else if (e.mark === 'open') out.push({ at: e.at, voice: 'here', kind: 'marked', words: 'Marked here as open again.' });
    } else if (e.type === 'expected.promised' && e.expectedId === x.id && e.via === 'person')
      out.push({
        at: e.at,
        voice: 'here',
        kind: 'promised',
        words: `A person here noted that ${e.who ?? 'they'} said it will be paid by ${day(e.payBy)}${e.note !== undefined ? ` (${e.note})` : ''}.`,
      });
  }
  for (const m of x.matches) {
    const r = i.state.received.find((y) => y.id === m.receivedId);
    if (r === undefined) continue;
    const paper = r.evidence.find((v) => v.digestSha256 !== undefined)?.digestSha256;
    out.push({
      at: `${r.date}T00:00:00.000Z`,
      voice: paper !== undefined ? 'document' : 'here',
      kind: 'received',
      words: `${money(m.amount, i.currency)} received on ${day(r.date)}${r.paymentReference !== undefined ? `, reference ${r.paymentReference}` : ''}.`,
      ...(paper !== undefined ? { document: paper } : {}),
    });
  }
  for (const a of i.asked) {
    if (a.source?.ledgerId !== i.ledgerId) continue;
    const line = Object.entries(a.source.items).find(([, item]) => item === x.id)?.[0];
    if (line === undefined) continue;
    let last = '';
    for (const r of a.replies) {
      const says = r.answers.find((y) => y.line === line);
      if (says === undefined || JSON.stringify(says) === last) continue;
      last = JSON.stringify(says);
      out.push(...answerEntries(a.request, r, says, i.currency));
    }
  }
  const mine = new Set(
    i.cases.flatMap((e) => ((e.type === 'case.opened' || e.type === 'case.items_added') && e.expectedIds.includes(x.id) ? [e.caseId] : [])),
  );
  const drafts = new Map(i.cases.flatMap((e) => (e.type === 'chaser.drafted' ? [[e.draftId, e] as const] : [])));
  for (const e of i.cases) {
    if (!('caseId' in e) || !mine.has(e.caseId)) continue;
    if (e.type === 'chaser.sent') {
      const d = drafts.get(e.draftId);
      if (d?.items !== undefined && !d.items.some((y) => y.expectedId === x.id)) continue;
      const where = [...new Set((d?.to ?? []).map((t) => t.split('@')[1] ?? ''))].filter((t) => t !== '').join(', ');
      out.push({ at: e.at, voice: 'xo', kind: 'reminded', words: `A reminder went by email${where !== '' ? ` to ${where}` : ''}.` });
    } else if (e.type === 'reply.linked' && e.quote !== undefined) {
      const kind =
        e.intent === 'will_pay' && e.promisedDate !== undefined
          ? 'promised'
          : e.intent === 'dispute'
            ? 'disputed'
            : e.intent === 'paid'
              ? 'said_paid'
              : 'wrote';
      out.push({
        at: e.receivedAt,
        voice: 'them',
        kind,
        words: stop(
          `They wrote in an email: “${e.quote.trim().slice(0, 300)}”${kind === 'promised' ? ` (by ${day(e.promisedDate!)})` : ''}`,
        ),
      });
    }
  }
  return out;
}

async function linesNow(
  c: Where,
  d: LedgerDefinition,
  asOf: string,
): Promise<Map<string, { x: ExpectedView; line: Omit<ProofLine, 'standing'> }>> {
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const [events, cases, asked, state] = await Promise.all([
    ledgers.events(d.ledgerId),
    ledgers.caseEvents(d.ledgerId),
    listAsked(c),
    ledgers.stateAt(d.ledgerId, d.policy, asOf),
  ]);
  const i = { ledgerId: d.ledgerId, currency: d.policy.currency, events, cases, asked, state };
  return new Map(
    state.expected.map((x) => [
      x.id,
      {
        x,
        line: {
          party: x.party,
          reference: x.reference,
          amount: x.amount,
          outstanding: x.outstanding,
          ...(x.dueDate !== undefined ? { due: x.dueDate } : {}),
          ...((x.daysOverdue ?? 0) > 0 ? { daysLate: x.daysOverdue! } : {}),
          entries: entriesOf(x, i),
        },
      },
    ]),
  );
}

// ---- making one -------------------------------------------------------------------------------------------------------------------

export interface ProofInput {
  readonly ledgerId: string;
  /** The companies it is about; all with something open when absent. */
  readonly parties?: readonly string[];
  /** Only these lines of theirs. */
  readonly references?: readonly string[];
  /** Who it is for, as the file says. */
  readonly madeFor: string;
  readonly days?: number;
}
export interface Choice {
  readonly party: string;
  readonly reference: string;
  readonly outstanding: number;
  readonly daysLate: number;
  readonly standing: Standing;
}

async function ledgerOf(c: Where, ledgerId: string): Promise<LedgerDefinition> {
  const d = await ledgerStore(c.workspace, c.dataConfig).get(ledgerId);
  if (d === undefined) throw new NotFoundError('no such ledger');
  return d;
}

/** Every open line a proof could hold, with how strong what is on record about it is, the strongest companies first. */
export async function choices(
  c: Where,
  ledgerId: string,
  now = new Date(),
): Promise<{ readonly currency: string; readonly lines: Choice[] }> {
  const d = await ledgerOf(c, ledgerId);
  const all = [...(await linesNow(c, d, now.toISOString().slice(0, 10))).values()].filter(({ x }) => isOwed(x));
  return {
    currency: d.policy.currency,
    lines: all
      .map(({ x, line }) => ({
        party: x.party,
        reference: x.reference,
        outstanding: x.outstanding,
        daysLate: x.daysOverdue ?? 0,
        standing: standingOf(line.entries),
      }))
      .sort((a, b) => a.party.localeCompare(b.party) || b.outstanding - a.outstanding),
  };
}

export async function make(
  c: Where,
  i: ProofInput,
  by: string,
  now = new Date(),
): Promise<{ readonly kept: KeptProof; readonly secret: string }> {
  const d = await ledgerOf(c, i.ledgerId);
  const asOf = now.toISOString().slice(0, 10);
  const lines = await linesNow(c, d, asOf);
  const theirs = [...lines.values()].filter(
    ({ x }) => isOwed(x) && (i.parties === undefined || i.parties.some((p) => sameParty(p, x.party))),
  );
  const wanted = i.references === undefined ? undefined : new Set(i.references.map((r) => r.trim().toUpperCase()));
  const picked = theirs.filter(({ x }) => wanted === undefined || wanted.has(x.reference.trim().toUpperCase()));
  if (picked.length === 0) refuse('nothing chosen is open in this ledger');
  if (picked.length > PROOF_LIMITS.lines) refuse(`one file holds at most ${PROOF_LIMITS.lines} lines; choose fewer companies`);
  picked.sort((a, b) => a.x.party.localeCompare(b.x.party) || (a.x.dueDate ?? '').localeCompare(b.x.dueDate ?? ''));
  const companies = new Set(picked.map(({ x }) => x.party.trim().toUpperCase()));
  const domain =
    c.workspace.orgId === undefined
      ? undefined
      : (await domainClaimsFor(c.dataConfig.dataRootDir).list()).find(
          (x) => x.orgId === c.workspace.orgId && x.verifiedAt !== undefined && x.lapsed !== true,
        )?.domain;
  const proofId = `pf_${randomBytes(12).toString('hex')}`;
  const proof = makeProof({
    proofId,
    from: await nameOf(c.workspace, c.dataConfig),
    ...(domain !== undefined ? { fromDomain: domain } : {}),
    madeFor: i.madeFor,
    currency: d.policy.currency,
    asOf,
    madeAt: now.toISOString(),
    leftOut: [...lines.values()].filter(({ x }) => isOwed(x) && companies.has(x.party.trim().toUpperCase())).length - picked.length,
    lines: picked.map(({ line }) => line),
  });
  const secret = randomBytes(32).toString('base64url');
  const kept: KeptProof = {
    schema: 'xo.kept-proof.v1',
    proofId,
    ledgerId: i.ledgerId,
    items: picked.map(({ x }) => x.id),
    sealed: seal(proof, (await approvalKeyring(c.dataConfig.dataRootDir, c.env)).active),
    by,
    secretSha256: sha(secret),
    expiresAt: new Date(now.getTime() + (i.days ?? PROOF_LIMITS.days) * 86_400_000).toISOString(),
    opened: 0,
  };
  await updateDoc<KeptProof>(store(c), c.workspace.workspaceId, keyOf(proofId), () => kept);
  return { kept, secret };
}

/** A new link: the old one stops at once. The file stays as it is. */
export async function newLink(c: Where, id: string): Promise<{ readonly kept: KeptProof; readonly secret: string }> {
  const secret = randomBytes(32).toString('base64url');
  const kept = await change(c, id, (k) =>
    isLive(k) ? { ...k, secretSha256: sha(secret) } : refuse('this file is no longer offered; make a new one'),
  );
  return { kept, secret };
}
export const endProof = (c: Where, id: string, now = new Date()): Promise<KeptProof> =>
  change(c, id, (k) => (k.endedAt !== undefined ? undefined : { ...k, endedAt: now.toISOString() }));

export async function noteOpened(c: Where, id: string, now = new Date()): Promise<void> {
  await change(c, id, (k) =>
    k.lastOpenedAt !== undefined && now.getTime() - Date.parse(k.lastOpenedAt) < 60_000
      ? undefined
      : { ...k, opened: k.opened + 1, lastOpenedAt: now.toISOString() },
  );
}

// ---- what has happened since --------------------------------------------------------------------------------------------------------

export interface LineSince {
  readonly since: Since;
  readonly outstanding: number;
  /** How many other files in force hold this same line. */
  readonly alsoIn: number;
}
export async function sinceThen(
  c: Where,
  k: KeptProof,
  now = new Date(),
): Promise<{ readonly lines: LineSince[]; readonly stillOpen: number }> {
  const d = await ledgerStore(c.workspace, c.dataConfig).get(k.ledgerId);
  const lines = d === undefined ? new Map() : await linesNow(c, d, now.toISOString().slice(0, 10));
  const others = (await listProofs(c)).filter((x) => x.proofId !== k.proofId && x.ledgerId === k.ledgerId && isLive(x, now));
  const out = k.sealed.body.lines.map((then, n): LineSince => {
    const id = k.items[n]!;
    const cur = lines.get(id) as { x: ExpectedView; line: Omit<ProofLine, 'standing'> } | undefined;
    return {
      since: since(
        then,
        cur === undefined ? undefined : { outstanding: cur.x.outstanding, closed: isClosed(cur.x), standing: standingOf(cur.line.entries) },
      ),
      outstanding: cur === undefined || isClosed(cur.x) ? 0 : Math.max(0, cur.x.outstanding),
      alsoIn: others.filter((x) => x.items.includes(id)).length,
    };
  });
  return { lines: out, stillOpen: Math.round(out.reduce((n, l) => n + l.outstanding, 0) * 100) / 100 };
}
