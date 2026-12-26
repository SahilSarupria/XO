/**
 * ADR 0101 — both sides of the same lines. A business asks another company to confirm what its records show; the other company
 * answers line by line, through a private link with no account, or from its own XO, which prepares the answer from its own lists.
 *
 *   both-sides/asked/<id>.json       what this workspace asked, as it was asked, and every answer
 *   both-sides/received/<id>.json    what another workspace asked this one (a pointer: the request itself stays with who asked)
 *   both-sides/connections.json      companies whose requests come straight here, and go straight there, because both sides agreed
 *
 * What holds:
 *   - a request never changes once made; an answer is added, never edited, and both sides can keep the same signed record;
 *   - an answer changes nothing in the asker's records until a person takes it in;
 *   - "already paid" is what the other side says, not a payment: it is shown as something to look for, never as money received;
 *   - only a digest of the link's secret is kept; a new link ends the old one; a request ends on its day or when withdrawn.
 */
import { createHash, createPrivateKey, randomBytes, sign as edSign, timingSafeEqual } from 'node:crypto';
import {
  AnswerError,
  digestOf,
  parseReply,
  prepareAnswers,
  standingOf,
  type AskedLine,
  type OwnList,
  type Prepared,
  type Reply,
  type Request,
  type Standing,
} from '@xo/both-sides';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { keyOf, type ExpectedView } from '@xo/ledger';
import { ledgerStore } from '../routes/ledger-routes.js';
import { planWorkspace } from '../goals/workspace-view.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { organizationStoreFor } from '../organizations/organization.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export const BOTH_SIDES_LIMITS = { lines: 200, days: 30, maxDays: 120, replies: 50 } as const;

export interface Asked {
  readonly schema: 'xo.both-sides-asked.v1';
  readonly request: Request;
  /** Digest of the request: both sides see it, and every record carries it. */
  readonly digest: string;
  readonly askedAt: string;
  readonly askedBy: string;
  readonly expiresAt: string;
  readonly status: 'open' | 'withdrawn';
  readonly secretSha256: string;
  readonly contact?: string;
  /** The ledger the lines came from, and each line's item in it. */
  readonly source?: { readonly ledgerId: string; readonly items: Readonly<Record<string, string>> };
  readonly replies: readonly Reply[];
  /** When a person last took each line's answer in. */
  readonly taken: Readonly<Record<string, string>>;
  /** Emails of it a person sent. `started` is written before the send, so one in doubt is never sent again by XO. */
  readonly sent?: readonly SentEmail[];
  /** The workspace that opened it in its own XO, and may answer from there. */
  readonly peer?: { readonly workspaceId: string; readonly name: string };
}

export interface SentEmail {
  /** The same text to the same address. */
  readonly key: string;
  readonly at: string;
  readonly by: string;
  readonly outcome: 'started' | 'sent' | 'failed' | 'uncertain';
  readonly why?: string;
}

export interface ReceivedPointer {
  readonly schema: 'xo.both-sides-received.v1';
  readonly requestId: string;
  readonly fromWorkspace: string;
  readonly at: string;
  /** A person opened the link here, or it came by a connection both sides keep. */
  readonly how: 'link' | 'connection';
}

export type ConnectionState =
  /** This side is willing; the other has not said. */
  | 'offered'
  /** The other side offered; a person here has not decided. */
  | 'to_decide'
  | 'on'
  | 'off';
export interface Connection {
  readonly connectionId: string;
  /** The other company, as this side's records name it. */
  readonly party: string;
  readonly peerWorkspace: string;
  readonly peerName: string;
  readonly state: ConnectionState;
  readonly changedAt: string;
}
interface ConnectionsDoc {
  readonly schema: 'xo.both-sides-connections.v1';
  readonly connections: readonly Connection[];
}

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const REQUEST_ID = /^bs_[0-9a-f]{24}$/;
const WORKSPACE_ID = /^ws_[0-9a-f]{32}$/;
const store = (c: Pick<Where, 'workspace' | 'dataConfig'>) => workspaceStateStore(c.workspace, c.dataConfig);
const askedKey = (id: string) => (REQUEST_ID.test(id) ? `both-sides/asked/${id}.json` : bad('not a request id'));
const receivedKey = (id: string) => (REQUEST_ID.test(id) ? `both-sides/received/${id}.json` : bad('not a request id'));
const CONNECTIONS = 'both-sides/connections.json';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** What this side is called to the other: the organisation, or the workspace when it belongs to none. */
export async function nameOf(w: WorkspaceRecord, dc: WorkspaceDataConfig): Promise<string> {
  const org =
    w.orgId !== undefined
      ? await organizationStoreFor(dc.dataRootDir)
          .get(w.orgId)
          .catch(() => undefined)
      : undefined;
  // a person's own organisation is only their name for it; the workspace says more
  const name = ((org?.personal === true ? undefined : org?.name) ?? w.name ?? org?.name ?? '').trim();
  if (name === '')
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'give your workspace a name first: it is how the other company knows who is asking');
  return name;
}

// ---- links --------------------------------------------------------------------------------------------------------------------

export const linkToken = (workspaceId: string, requestId: string, secret: string): string => `${workspaceId}.${requestId}.${secret}`;
export function readToken(token: string): { workspaceId: string; requestId: string; secret: string } | undefined {
  const [workspaceId = '', requestId = '', secret = '', ...rest] = token.split('.');
  if (rest.length > 0 || !WORKSPACE_ID.test(workspaceId) || !REQUEST_ID.test(requestId) || !/^[A-Za-z0-9_-]{43}$/.test(secret))
    return undefined;
  return { workspaceId, requestId, secret };
}
/** The token in a pasted link (or the token itself). */
export const tokenIn = (link: string): string => /([^/?#\s]+)\/?(?:[?#].*)?$/.exec(link.trim())?.[1] ?? '';

/** The request a token opens, or undefined for any token that opens none (unknown, ended, wrong): the caller says one thing for all. */
export async function openByToken(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
): Promise<{ readonly c: Where; readonly asked: Asked } | undefined> {
  const t = readToken(token);
  if (t === undefined) return undefined;
  const ws = await workspaces.get(t.workspaceId);
  if (!ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const asked = await readDoc<Asked>(store(c), askedKey(t.requestId));
  if (asked === undefined) return undefined;
  const given = Buffer.from(sha(t.secret), 'hex');
  const want = Buffer.from(asked.secretSha256, 'hex');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return undefined;
  return { c, asked };
}
export const isOpen = (a: Asked, now = Date.now()): boolean => a.status === 'open' && Date.parse(a.expiresAt) > now;

// ---- asking -------------------------------------------------------------------------------------------------------------------

export interface AskInput {
  readonly to: string;
  readonly about?: string;
  readonly currency: string;
  readonly asOf: string;
  readonly message?: string;
  readonly contact?: string;
  readonly lines: readonly Omit<AskedLine, 'id'>[];
  readonly expiresInDays?: number;
  readonly source?: { readonly ledgerId: string; readonly items: readonly (string | undefined)[] };
}

/** One party's open lines in a ledger: what is still owed on each. */
export async function linesFromLedger(
  c: Where,
  ledgerId: string,
  party: string,
  asOf: string,
): Promise<Pick<AskInput, 'to' | 'currency' | 'lines' | 'source'>> {
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const d = await ledgers.get(ledgerId);
  if (d === undefined) throw new NotFoundError('no such ledger');
  const st = await ledgers.stateAt(ledgerId, d.policy, asOf);
  const mine = st.expected.filter((x) => x.party.trim().toUpperCase() === party.trim().toUpperCase() && x.outstanding > 0 && openToAsk(x));
  if (mine.length === 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, `nothing is open with ${party} in this ledger`);
  if (mine.length > BOTH_SIDES_LIMITS.lines)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `${party} has ${mine.length} open lines; one request holds at most ${BOTH_SIDES_LIMITS.lines}`,
    );
  return {
    to: mine[0]!.party,
    currency: d.policy.currency,
    lines: mine.map((x) => ({
      reference: x.reference,
      amount: x.outstanding,
      ...(x.dueDate !== undefined ? { date: x.dueDate } : {}),
      ...(x.outstanding !== x.amount ? { note: `of ${x.amount}; the rest is received` } : {}),
    })),
    source: { ledgerId, items: mine.map((x) => x.id) },
  };
}
const openToAsk = (x: ExpectedView): boolean => !['written_off', 'reversed', 'paid', 'overpaid'].includes(x.status);

export async function ask(c: Where, i: AskInput, by: string): Promise<{ readonly asked: Asked; readonly secret: string }> {
  if (i.lines.length === 0 || i.lines.length > BOTH_SIDES_LIMITS.lines) bad(`a request has 1 to ${BOTH_SIDES_LIMITS.lines} lines`);
  const seen = new Set<string>();
  for (const l of i.lines) {
    const k = keyOf(l.reference);
    if (k === '') bad('every line needs a reference the other side can look up');
    if (seen.has(k)) bad(`${l.reference} is listed twice`);
    seen.add(k);
  }
  const requestId = `bs_${randomBytes(12).toString('hex')}`;
  const lines = i.lines.map((l, n) => ({ id: `l${n + 1}`, ...l }));
  const request: Request = {
    schema: 'xo.both-sides.v1',
    requestId,
    from: await nameOf(c.workspace, c.dataConfig),
    to: i.to,
    about: i.about ?? 'What our records show open with you',
    currency: i.currency,
    asOf: i.asOf,
    ...(i.message !== undefined ? { message: i.message } : {}),
    lines,
  };
  const secret = randomBytes(32).toString('base64url');
  const now = new Date();
  const asked: Asked = {
    schema: 'xo.both-sides-asked.v1',
    request,
    digest: digestOf(request),
    askedAt: now.toISOString(),
    askedBy: by,
    expiresAt: new Date(now.getTime() + (i.expiresInDays ?? BOTH_SIDES_LIMITS.days) * 86_400_000).toISOString(),
    status: 'open',
    secretSha256: sha(secret),
    ...(i.contact !== undefined ? { contact: i.contact } : {}),
    ...(i.source !== undefined
      ? {
          source: {
            ledgerId: i.source.ledgerId,
            items: Object.fromEntries(lines.flatMap((l, n) => (i.source!.items[n] !== undefined ? [[l.id, i.source!.items[n]!]] : []))),
          },
        }
      : {}),
    replies: [],
    taken: {},
  };
  await updateDoc<Asked>(store(c), c.workspace.workspaceId, askedKey(requestId), () => asked);
  return { asked, secret };
}

export const readAsked = (c: Pick<Where, 'workspace' | 'dataConfig'>, id: string) => readDoc<Asked>(store(c), askedKey(id));
export const listAsked = async (c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<Asked[]> =>
  (await listDocs<Asked>(store(c), 'both-sides/asked')).sort((a, b) => b.askedAt.localeCompare(a.askedAt));

export async function changeAsked(c: Where, id: string, compute: (a: Asked) => Asked): Promise<Asked> {
  const next = await updateDoc<Asked>(store(c), c.workspace.workspaceId, askedKey(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such request');
    return compute(cur);
  });
  return next!;
}

/** A new link: the old one stops at once. */
export async function newLink(c: Where, id: string): Promise<{ readonly asked: Asked; readonly secret: string }> {
  const secret = randomBytes(32).toString('base64url');
  const asked = await changeAsked(c, id, (a) => {
    if (!isOpen(a)) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request has ended; ask again with a new one');
    return { ...a, secretSha256: sha(secret) };
  });
  return { asked, secret };
}

/** Says a send has started, or refuses: the same email that went, or may have gone, is never sent again. */
export async function startSend(c: Where, id: string, key: string, by: string): Promise<Asked> {
  return changeAsked(c, id, (a) => {
    if (!isOpen(a)) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request has ended');
    const before = (a.sent ?? []).find((x) => x.key === key && x.outcome !== 'failed');
    if (before !== undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        before.outcome === 'sent'
          ? `this email went on ${before.at.slice(0, 10)}; change the text to send a reminder`
          : 'this email may have gone: look in the Sent folder before anything is sent again',
      );
    return { ...a, sent: [...(a.sent ?? []), { key, at: new Date().toISOString(), by, outcome: 'started' }] };
  });
}
export async function endSend(c: Where, id: string, key: string, outcome: 'sent' | 'failed' | 'uncertain', why?: string): Promise<Asked> {
  return changeAsked(c, id, (a) => ({
    ...a,
    sent: (a.sent ?? []).map((x) =>
      x.key === key && x.outcome === 'started' ? { ...x, outcome, ...(why !== undefined ? { why: why.slice(0, 300) } : {}) } : x,
    ),
  }));
}

/** Adds the other side's answer. */
export async function addReply(c: Where, id: string, raw: unknown, via: Reply['via']): Promise<Asked> {
  return changeAsked(c, id, (a) => {
    if (!isOpen(a)) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request has ended');
    if (a.replies.length >= BOTH_SIDES_LIMITS.replies)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request has been answered many times; ask for a new one');
    try {
      return { ...a, replies: [...a.replies, parseReply(a.request, raw, via, new Date().toISOString())] };
    } catch (e) {
      if (e instanceof AnswerError) throw new XoError(ErrorCode.INVALID_ARGUMENT, e.message);
      throw e;
    }
  });
}

/**
 * A person takes answers into this side's records. A line the other side does not accept is marked disputed in the ledger it came
 * from, with their words; nothing else in the ledger moves, because an answer is not a payment and a figure of theirs is not ours.
 */
export async function takeAnswers(
  c: Where,
  id: string,
  lines: readonly string[] | undefined,
  by: string,
): Promise<{ readonly asked: Asked; readonly taken: number; readonly disputed: number; readonly promised: number }> {
  const at = new Date().toISOString();
  let picked: Standing['lines'] = [];
  const asked = await changeAsked(c, id, (a) => {
    const s = standingOf(a.request, a.replies, a.taken);
    for (const l of lines ?? []) if (!s.lines.some((x) => x.line === l && x.answer !== undefined)) bad(`${l} has no answer to take`);
    picked = s.lines.filter((l) => l.answer !== undefined && !l.taken && (lines === undefined || lines.includes(l.line)));
    return picked.length === 0 ? a : { ...a, taken: { ...a.taken, ...Object.fromEntries(picked.map((l) => [l.line, at])) } };
  });
  const src = asked.source;
  let disputed = 0;
  let promised = 0;
  if (src !== undefined) {
    // ADR 0103: a line they agree is owed, with the day they will pay it, is a promise the ledger keeps count of
    const dated = picked.filter((l) => l.answer!.says === 'agree' && l.answer!.date !== undefined && src.items[l.line] !== undefined);
    if (dated.length > 0) {
      const who = asked.replies.at(-1)?.by.name;
      promised = await ledgerStore(c.workspace, c.dataConfig).append(src.ledgerId, (events) => {
        const known = new Set(events.flatMap((e) => (e.type === 'expected.recorded' ? [e.item.id] : [])));
        const said = dated
          .filter((l) => known.has(src.items[l.line]!))
          .map((l) => ({
            type: 'expected.promised' as const,
            // the day they said it, which is the day their word is counted from
            at: l.at!,
            expectedId: src.items[l.line]!,
            payBy: l.answer!.date!,
            via: 'both_sides' as const,
            by,
            ...(who !== undefined ? { who } : {}),
          }));
        return { events: said, result: said.length };
      });
    }
    const disputes = picked.filter((l) => l.answer!.says === 'dispute' && src.items[l.line] !== undefined);
    if (disputes.length > 0) {
      const who = asked.replies.at(-1)?.by.name ?? asked.request.to;
      disputed = await ledgerStore(c.workspace, c.dataConfig).append(src.ledgerId, (events) => {
        const known = new Set(events.flatMap((e) => (e.type === 'expected.recorded' ? [e.item.id] : [])));
        const marks = disputes
          .filter((l) => known.has(src.items[l.line]!))
          .map((l) => ({
            type: 'expected.marked' as const,
            at,
            expectedId: src.items[l.line]!,
            mark: 'disputed' as const,
            by,
            note: `${asked.request.to} does not accept it: “${l.answer!.note ?? ''}” (${who}, request ${asked.request.requestId})`.slice(
              0,
              500,
            ),
          }));
        return { events: marks, result: marks.length };
      });
    }
  }
  return { asked, taken: picked.length, disputed, promised };
}

// ---- the record both sides keep -------------------------------------------------------------------------------------------------

export async function signedRecord(c: Where, a: Asked): Promise<unknown> {
  const s = standingOf(a.request, a.replies);
  const record = {
    format: 'xo.both-sides-record.v1',
    request: a.request,
    requestDigest: a.digest,
    askedAt: a.askedAt,
    replies: a.replies,
    standing: { answered: s.answered, of: s.of, counts: s.counts, amounts: s.amounts },
    generatedAt: new Date().toISOString(),
  };
  const keys = await approvalKeyring(c.dataConfig.dataRootDir, c.env);
  const digest = digestOf(record);
  return {
    ...record,
    signature: {
      algorithm: 'Ed25519',
      over: 'the SHA-256 (hex) of this record without its signature, as canonical JSON (keys sorted, no spaces)',
      digest,
      keyId: keys.active.keyId,
      publicKeyPem: keys.active.publicKeyPem,
      value: edSign(null, Buffer.from(digest, 'utf8'), createPrivateKey(keys.active.privateKeyPem)).toString('base64'),
    },
    note: 'Who answered is as they gave it. This shows what each side said and when; whether an amount is owed is for the two companies and their auditors.',
  };
}

// ---- receiving in this side's own XO --------------------------------------------------------------------------------------------

/** Opens a link another workspace of this XO sent, so it can be answered from here. */
export async function receive(c: Where, opened: { readonly c: Where; readonly asked: Asked }): Promise<ReceivedPointer> {
  const from = opened.c.workspace.workspaceId;
  if (from === c.workspace.workspaceId) bad('this is your own request: send the link to the other company');
  const name = await nameOf(c.workspace, c.dataConfig);
  await changeAsked(opened.c, opened.asked.request.requestId, (a) => {
    if (!isOpen(a)) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request has ended');
    if (a.peer !== undefined && a.peer.workspaceId !== c.workspace.workspaceId)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'this request is already open in another workspace; answer it there or through the link',
      );
    return { ...a, peer: { workspaceId: c.workspace.workspaceId, name } };
  });
  return point(c, opened.asked.request.requestId, from, 'link');
}

async function point(c: Where, requestId: string, fromWorkspace: string, how: ReceivedPointer['how']): Promise<ReceivedPointer> {
  const p: ReceivedPointer = { schema: 'xo.both-sides-received.v1', requestId, fromWorkspace, at: new Date().toISOString(), how };
  return (await updateDoc<ReceivedPointer>(store(c), c.workspace.workspaceId, receivedKey(requestId), (cur) => cur ?? p))!;
}

/** What was received, read from the side that asked, and only while that side still names this workspace on it. */
export async function readReceived(
  c: Where,
  workspaces: WorkspaceStore,
  id: string,
): Promise<{ readonly from: Where; readonly asked: Asked; readonly pointer: ReceivedPointer } | undefined> {
  const pointer = await readDoc<ReceivedPointer>(store(c), receivedKey(id));
  if (pointer === undefined) return undefined;
  const ws = await workspaces.get(pointer.fromWorkspace);
  if (!ws.ok) return undefined;
  const from: Where = { workspace: ws.value, dataConfig: c.dataConfig, env: c.env };
  const asked = await readAsked(from, id);
  if (asked === undefined || asked.peer?.workspaceId !== c.workspace.workspaceId) return undefined;
  return { from, asked, pointer };
}
export async function listReceived(c: Where, workspaces: WorkspaceStore) {
  const out = [];
  for (const p of await listDocs<ReceivedPointer>(store(c), 'both-sides/received')) {
    const r = await readReceived(c, workspaces, p.requestId);
    if (r !== undefined) out.push(r);
  }
  return out.sort((a, b) => b.pointer.at.localeCompare(a.pointer.at));
}

/** This side's own lists and ledgers, as rows the answer can be prepared from. */
export async function prepareFrom(c: Where, request: Request): Promise<Prepared> {
  const lists: OwnList[] = (await planWorkspace(c.workspace, c.dataConfig)).datasets.map((d) => {
    const headers = Object.keys(d.values);
    const n = Math.max(0, ...headers.map((h) => d.values[h]!.length));
    return {
      id: d.id,
      name: d.label,
      rows: Array.from({ length: n }, (_, k) => Object.fromEntries(headers.map((h) => [h, d.values[h]![k]?.value ?? '']))),
    };
  });
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  for (const d of await ledgers.list()) {
    const st = await ledgers.stateAt(d.ledgerId, d.policy, new Date().toISOString().slice(0, 10));
    lists.push({
      id: d.ledgerId,
      name: d.name,
      rows: st.expected.map((x) => ({ Reference: x.reference, 'Amount open': String(x.outstanding) })),
    });
  }
  return prepareAnswers(request.lines, lists);
}

// ---- companies that keep a connection -------------------------------------------------------------------------------------------

export const connections = async (c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<readonly Connection[]> =>
  (await readDoc<ConnectionsDoc>(store(c), CONNECTIONS))?.connections ?? [];
async function putConnection(c: Where, x: Omit<Connection, 'connectionId' | 'changedAt'>): Promise<Connection> {
  let kept: Connection | undefined;
  await updateDoc<ConnectionsDoc>(store(c), c.workspace.workspaceId, CONNECTIONS, (cur) => {
    const all = cur?.connections ?? [];
    const had = all.find((y) => y.peerWorkspace === x.peerWorkspace);
    kept = { ...x, connectionId: had?.connectionId ?? `bc_${randomBytes(10).toString('hex')}`, changedAt: new Date().toISOString() };
    return { schema: 'xo.both-sides-connections.v1', connections: [...all.filter((y) => y !== had), kept] };
  });
  return kept!;
}

/** The side that answers offers to keep the connection; the side that asked decides. */
export async function offerConnection(receiver: Where, asker: Where, a: Asked): Promise<Connection> {
  const theirs = (await connections(asker)).find((x) => x.peerWorkspace === receiver.workspace.workspaceId);
  if (theirs?.state === 'on') return (await connections(receiver)).find((x) => x.peerWorkspace === asker.workspace.workspaceId)!;
  await putConnection(asker, {
    party: a.request.to,
    peerWorkspace: receiver.workspace.workspaceId,
    peerName: await nameOf(receiver.workspace, receiver.dataConfig),
    state: 'to_decide',
  });
  return putConnection(receiver, {
    party: a.request.from,
    peerWorkspace: asker.workspace.workspaceId,
    peerName: a.request.from,
    state: 'offered',
  });
}

/** Turns a connection on (only the side that was offered it) or off (either side, at any time). */
export async function decideConnection(
  c: Where,
  workspaces: WorkspaceStore,
  connectionId: string,
  state: 'on' | 'off',
): Promise<Connection> {
  const x = (await connections(c)).find((y) => y.connectionId === connectionId);
  if (x === undefined) throw new NotFoundError('no such connection');
  if (state === 'on' && x.state !== 'to_decide')
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      x.state === 'on' ? 'this connection is on' : 'the other company has to agree: answer or ask again, and offer to keep the connection',
    );
  const ws = await workspaces.get(x.peerWorkspace);
  if (!ws.ok && state === 'on') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the other workspace is no longer here');
  if (ws.ok) {
    const other: Where = { workspace: ws.value, dataConfig: c.dataConfig, env: c.env };
    const back = (await connections(other)).find((y) => y.peerWorkspace === c.workspace.workspaceId);
    if (back !== undefined) await putConnection(other, { ...strip(back), state });
  }
  return putConnection(c, { ...strip(x), state });
}
const strip = ({ connectionId: _c, changedAt: _a, ...x }: Connection) => x;

/** With a connection both sides keep, a new request goes straight to the other workspace. Returns whether it did. */
export async function deliver(c: Where, workspaces: WorkspaceStore, a: Asked): Promise<Asked | undefined> {
  const x = (await connections(c)).find((y) => y.state === 'on' && y.party.trim().toUpperCase() === a.request.to.trim().toUpperCase());
  if (x === undefined) return undefined;
  const ws = await workspaces.get(x.peerWorkspace);
  if (!ws.ok) return undefined;
  const other: Where = { workspace: ws.value, dataConfig: c.dataConfig, env: c.env };
  // both sides must hold it: a connection the other side turned off does not deliver
  if (!(await connections(other)).some((y) => y.peerWorkspace === c.workspace.workspaceId && y.state === 'on')) return undefined;
  const next = await changeAsked(c, a.request.requestId, (cur) => ({ ...cur, peer: { workspaceId: x.peerWorkspace, name: x.peerName } }));
  await point(other, a.request.requestId, c.workspace.workspaceId, 'connection');
  return next;
}
