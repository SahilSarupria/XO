/**
 * ADR 0113 and 0114 — a firm that looks after several businesses, and its one way of working.
 *
 * In the firm's workspace:
 *   practice/practice.json           its name, and its method: due dates and lessons, each with a number that goes up when it changes
 *   practice/clients/<linkId>.json   a client it asked to be let in by, the digest of the code, and when that began and ended
 * In the client's workspace:
 *   practice/advisers/<linkId>.json  the firm it let in, and what it took and left
 *
 * The client's record decides. Every time the firm looks, XO reads that record, and one that has ended shows nothing. A firm sees the due
 * dates and lessons a client took from it, and nothing else; opening a client's workspace still needs a role in it (ADR 0061).
 * A lesson leaves a client only when a person there sends it, and never with a name, an address or a long number of theirs.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { KnownValueDictionary, ProtectionScanner } from '@xo/ai-core';
import { problemWith, type DutyTerms, type Kept } from '@xo/duties';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { ruleInWords, type JudgedCase, type JudgmentStep, type LearnedRule } from '@xo/judgments';
import { carries, textsOf, trialInWords, tryLesson, waiting, type Answer, type Lesson, type Trial } from '@xo/practice';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { addDuty, changeDuty, listDuties, standingOf } from '../duties/service.js';
import { judgedRuns, knownSteps, readRules, updateRules, type KeptRule } from '../judgments/store.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceRecord, type WorkspaceStore } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly workspaces: WorkspaceStore;
}
type Here = Pick<Where, 'workspace' | 'dataConfig'>;
const store = (c: Here) => workspaceStateStore(c.workspace, c.dataConfig);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const LINK_ID = /^pl_[0-9a-f]{20}$/;
const WORKSPACE_ID = /^ws_[0-9a-f]{32}$/;
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const linkKey = (kind: 'clients' | 'advisers', id: string) => {
  if (!LINK_ID.test(id)) throw new NotFoundError('no such link');
  return `practice/${kind}/${id}.json`;
};
const PRACTICE = 'practice/practice.json';
export const PRACTICE_LIMITS = { inviteDays: 14, items: 300, clients: 2_000, advisers: 5 } as const;

export type MethodItem = {
  readonly itemId: string;
  readonly rev: number;
  readonly changedAt: string;
  readonly by: string;
} & ({ readonly kind: 'duty'; readonly duty: DutyTerms } | { readonly kind: 'lesson'; readonly lesson: Lesson });

/** A lesson a client sent, waiting for somebody at the firm to put it in the method or leave it. */
export interface SentLesson {
  readonly lessonId: string;
  readonly linkId: string;
  readonly at: string;
  readonly lesson: Lesson;
  /** How many answers it covered where it was learned. */
  readonly covers: number;
}
interface PracticeDoc {
  readonly schema: 'xo.practice.v1';
  readonly name: string;
  readonly startedAt: string;
  readonly startedBy: string;
  readonly items: readonly MethodItem[];
  readonly sent: readonly SentLesson[];
}
export interface ClientLink {
  readonly schema: 'xo.practice-client.v1';
  readonly linkId: string;
  readonly name: string;
  readonly invitedAt: string;
  readonly invitedBy: string;
  readonly secretSha256: string;
  readonly expiresAt: string;
  readonly workspaceId?: string;
  readonly letInAt?: string;
  readonly endedAt?: string;
}
export interface AdviserLink {
  readonly schema: 'xo.practice-adviser.v1';
  readonly linkId: string;
  readonly firmWorkspaceId: string;
  readonly firm: string;
  readonly letInAt: string;
  readonly letInBy: string;
  readonly endedAt?: string;
  readonly endedBy?: string;
  readonly answers: Readonly<Record<string, Answer & { readonly at: string; readonly by: string; readonly as?: string }>>;
}

// ---- the firm's side ------------------------------------------------------------------------------------------------------------

export const readPractice = (c: Here) => readDoc<PracticeDoc>(store(c), PRACTICE);
async function changePractice(c: Here, compute: (p: PracticeDoc) => PracticeDoc): Promise<PracticeDoc> {
  const next = await updateDoc<PracticeDoc>(store(c), c.workspace.workspaceId, PRACTICE, (cur) =>
    cur === undefined ? refuse('say first that this workspace looks after other businesses', 'no_practice') : compute(cur),
  );
  return next!;
}
export async function startPractice(c: Here, name: string, by: string, now = new Date()): Promise<PracticeDoc> {
  const next = await updateDoc<PracticeDoc>(store(c), c.workspace.workspaceId, PRACTICE, (cur) =>
    cur !== undefined
      ? { ...cur, name }
      : { schema: 'xo.practice.v1', name, startedAt: now.toISOString(), startedBy: by, items: [], sent: [] },
  );
  return next!;
}
export const listClients = async (c: Here): Promise<ClientLink[]> =>
  (await listDocs<ClientLink>(store(c), 'practice/clients')).sort(
    (a, b) => a.name.localeCompare(b.name) || a.invitedAt.localeCompare(b.invitedAt),
  );

/** A code the client enters in its own XO. It is shown once; only its digest is kept. */
export async function invite(
  c: Here,
  name: string,
  by: string,
  now = new Date(),
): Promise<{ readonly link: ClientLink; readonly code: string }> {
  if ((await readPractice(c)) === undefined) return refuse('say first that this workspace looks after other businesses', 'no_practice');
  if ((await listClients(c)).length >= PRACTICE_LIMITS.clients)
    return refuse(`a firm keeps up to ${PRACTICE_LIMITS.clients} clients here`, 'too_many');
  const secret = randomBytes(24).toString('base64url');
  const link: ClientLink = {
    schema: 'xo.practice-client.v1',
    linkId: `pl_${randomBytes(10).toString('hex')}`,
    name,
    invitedAt: now.toISOString(),
    invitedBy: by,
    secretSha256: sha(secret),
    expiresAt: new Date(now.getTime() + PRACTICE_LIMITS.inviteDays * 86_400_000).toISOString(),
  };
  await updateDoc<ClientLink>(store(c), c.workspace.workspaceId, linkKey('clients', link.linkId), () => link);
  return { link, code: `${c.workspace.workspaceId}.${link.linkId}.${secret}` };
}

export async function putDuty(c: Here, itemId: string | undefined, duty: DutyTerms, by: string, now = new Date()): Promise<MethodItem> {
  const wrong = problemWith(duty);
  if (wrong !== undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, wrong);
  const id = itemId ?? `mi_${randomBytes(10).toString('hex')}`;
  const p = await changePractice(c, (cur) => {
    const had = cur.items.find((x) => x.itemId === id);
    if (itemId !== undefined && had?.kind !== 'duty') throw new NotFoundError('no such part of the method');
    if (had === undefined && cur.items.length >= PRACTICE_LIMITS.items)
      return refuse(`a method has up to ${PRACTICE_LIMITS.items} parts`, 'too_many');
    const next: MethodItem = { itemId: id, rev: (had?.rev ?? 0) + 1, changedAt: now.toISOString(), by, kind: 'duty', duty };
    return { ...cur, items: had === undefined ? [...cur.items, next] : cur.items.map((x) => (x.itemId === id ? next : x)) };
  });
  return p.items.find((x) => x.itemId === id)!;
}
/** Not offered any more. A client that took it keeps it: it is theirs. */
export const dropItem = (c: Here, itemId: string): Promise<PracticeDoc> =>
  changePractice(c, (cur) => {
    if (!cur.items.some((x) => x.itemId === itemId)) throw new NotFoundError('no such part of the method');
    return { ...cur, items: cur.items.filter((x) => x.itemId !== itemId) };
  });

/** Puts a lesson a client sent into the method, or leaves it. The client it came from has it already. */
export async function decideSent(c: Where, lessonId: string, add: boolean, by: string, now = new Date()): Promise<MethodItem | undefined> {
  const itemId = `mi_${randomBytes(10).toString('hex')}`;
  let from: SentLesson | undefined;
  let item: MethodItem | undefined;
  await changePractice(c, (cur) => {
    from = cur.sent.find((x) => x.lessonId === lessonId);
    if (from === undefined) throw new NotFoundError('no such lesson');
    const same = cur.items.find((x) => x.kind === 'lesson' && x.lesson.rule.id === from!.lesson.rule.id);
    item = add ? (same ?? { itemId, rev: 1, changedAt: now.toISOString(), by, kind: 'lesson', lesson: from.lesson }) : undefined;
    return {
      ...cur,
      sent: cur.sent.filter((x) => x.lessonId !== lessonId),
      items: item !== undefined && same === undefined ? [...cur.items, item] : cur.items,
    };
  });
  if (item !== undefined) {
    const at = await letIn(c, from!.linkId);
    if (at !== undefined)
      await updateDoc<AdviserLink>(store(at.client), at.client.workspace.workspaceId, linkKey('advisers', at.link.linkId), (cur) =>
        cur === undefined
          ? undefined
          : {
              ...cur,
              answers: {
                ...cur.answers,
                [item!.itemId]: { rev: item!.rev, said: 'taken', at: now.toISOString(), by: 'xo', as: from!.lesson.rule.id },
              },
            },
      );
  }
  return item;
}

/** The client's workspace behind a link, only while the client's own record says this firm is let in. */
async function letIn(
  c: Where,
  linkId: string,
): Promise<{ readonly client: Here; readonly link: ClientLink; readonly adviser: AdviserLink } | undefined> {
  const link = await readDoc<ClientLink>(store(c), linkKey('clients', linkId));
  if (link?.workspaceId === undefined || link.endedAt !== undefined) return undefined;
  const w = await c.workspaces.get(link.workspaceId);
  if (!w.ok) return undefined;
  const client: Here = { workspace: w.value, dataConfig: c.dataConfig };
  const adviser = await readDoc<AdviserLink>(store(client), linkKey('advisers', linkId)).catch(() => undefined);
  return adviser === undefined || adviser.endedAt !== undefined || adviser.firmWorkspaceId !== c.workspace.workspaceId
    ? undefined
    : { client, link, adviser };
}

export interface ClientSeen {
  readonly linkId: string;
  readonly name: string;
  readonly state: 'invited' | 'code_over' | 'in' | 'ended';
  readonly since: string | null;
  /** Set only when the caller has a role in the client's workspace. */
  readonly workspaceId: string | null;
  readonly late: readonly DueSeen[];
  readonly soon: readonly DueSeen[];
  readonly kept: Kept;
  readonly lessons: { readonly inUse: number; readonly stopped: number };
  /** Parts of the method this client has not answered yet. */
  readonly waiting: number;
}
export interface DueSeen {
  readonly itemId: string;
  readonly title: string;
  readonly period: string;
  readonly due: string;
  readonly days: number;
}
const NOTHING: Kept = { times: 0, onTime: 0, doneLate: 0, stillLate: 0, inARow: 0 };

type Seen = Pick<ClientSeen, 'since' | 'late' | 'soon' | 'kept' | 'lessons' | 'waiting'>;
/**
 * Everything a firm sees of one client, and the only place it is worked out: the client is shown the same thing. Whatever is added here
 * must be added to FIRM_SEES, which a client reads before it lets a firm in.
 */
async function seenOf(
  client: Here,
  adviser: AdviserLink,
  items: readonly MethodItem[],
  now: Date,
): Promise<{ readonly seen: Seen; readonly said: ReadonlyMap<string, readonly (keyof ItemSeen)[]> }> {
  const linkId = adviser.linkId;
  const mine = (await listDuties(client)).filter((d) => d.from?.linkId === linkId).map((d) => standingOf(d, now));
  // in the firm's own words: a client may have written its own over them, and those are the client's
  const titles = new Map(items.flatMap((i) => (i.kind === 'duty' ? [[i.itemId, i.duty.title] as const] : [])));
  const due = (state: 'late' | 'due_soon'): DueSeen[] =>
    mine
      .filter((x) => x.duty.endedAt === undefined)
      .flatMap((x) =>
        x.occurrences
          .filter((o) => o.state === state)
          .map((o) => ({
            itemId: x.duty.from!.itemId,
            title: titles.get(x.duty.from!.itemId) ?? 'Something no longer offered',
            period: o.period,
            due: o.due,
            days: o.days,
          })),
      )
      .sort((a, b) => a.due.localeCompare(b.due));
  const rules = (await readRules(client)).filter((r) => r.from?.linkId === linkId);
  const kept = mine.reduce(
    (n, x): Kept => ({
      times: n.times + x.kept.times,
      onTime: n.onTime + x.kept.onTime,
      doneLate: n.doneLate + x.kept.doneLate,
      stillLate: n.stillLate + x.kept.stillLate,
      inARow: 0,
    }),
    NOTHING,
  );
  const open = new Set(waiting(items, adviser.answers).map((x) => x.itemId));
  const said = new Map(
    items.map((i): [string, (keyof ItemSeen)[]] => [
      i.itemId,
      [
        open.has(i.itemId) ? 'waiting' : adviser.answers[i.itemId]?.said === 'taken' ? 'taken' : 'left',
        ...(i.kind === 'lesson' && rules.some((r) => r.id === i.lesson.rule.id && r.state === 'stopped') ? (['stopped'] as const) : []),
      ],
    ]),
  );
  return {
    seen: {
      since: adviser.letInAt,
      late: due('late'),
      soon: due('due_soon'),
      kept,
      lessons: { inUse: rules.filter((r) => r.state === 'approved').length, stopped: rules.filter((r) => r.state === 'stopped').length },
      waiting: open.size,
    },
    said,
  };
}

export async function clientsSeen(
  c: Where,
  me: string,
  now = new Date(),
): Promise<{ readonly clients: ClientSeen[]; readonly byItem: ReadonlyMap<string, ItemSeen> }> {
  const items = (await readPractice(c))?.items ?? [];
  const byItem = new Map<string, ItemSeen>(items.map((i) => [i.itemId, { taken: 0, left: 0, waiting: 0, stopped: 0 }]));
  const clients: ClientSeen[] = [];
  for (const link of await listClients(c)) {
    const at = await letIn(c, link.linkId);
    if (at === undefined) {
      const over = link.workspaceId !== undefined || link.endedAt !== undefined;
      clients.push({
        linkId: link.linkId,
        name: link.name,
        state: over ? 'ended' : Date.parse(link.expiresAt) <= now.getTime() ? 'code_over' : 'invited',
        since: null,
        workspaceId: null,
        late: [],
        soon: [],
        kept: NOTHING,
        lessons: { inUse: 0, stopped: 0 },
        waiting: 0,
      });
      continue;
    }
    const { seen, said } = await seenOf(at.client, at.adviser, items, now);
    for (const [id, ks] of said) for (const k of ks) byItem.set(id, { ...byItem.get(id)!, [k]: byItem.get(id)![k] + 1 });
    clients.push({
      linkId: link.linkId,
      name: link.name,
      state: 'in',
      workspaceId: roleOf(at.client.workspace, me) !== undefined ? at.client.workspace.workspaceId : null,
      ...seen,
    });
  }
  return { clients, byItem };
}
/** What one firm sees of this client now, worked out by the same code that shows it to the firm. */
export async function whatTheySee(c: Where, a: AdviserLink, now = new Date()): Promise<Seen | null> {
  if (a.endedAt !== undefined) return null;
  const w = await c.workspaces.get(a.firmWorkspaceId);
  if (!w.ok) return null;
  const p = await readPractice({ workspace: w.value, dataConfig: c.dataConfig });
  return (await seenOf(c, a, p?.items ?? [], now)).seen;
}
export interface ItemSeen {
  readonly taken: number;
  readonly left: number;
  readonly waiting: number;
  /** Clients where somebody corrected an answer it gave. */
  readonly stopped: number;
}

// ---- the client's side ----------------------------------------------------------------------------------------------------------

/** What a client is told before it lets a firm in. It must stay the whole truth about `clientsSeen`. */
export const FIRM_SEES = [
  'The due dates you take from them: which are done, which are due and which are late.',
  'Which of their rules you use, and which you stopped because one was wrong here.',
  'Which of their suggestions you have not answered.',
] as const;
export const FIRM_DOES_NOT_SEE = 'They see no amounts, no documents, no names, and none of your own due dates.';

export const listAdvisers = async (c: Here): Promise<AdviserLink[]> =>
  (await listDocs<AdviserLink>(store(c), 'practice/advisers')).sort((a, b) => b.letInAt.localeCompare(a.letInAt));

async function byCode(
  c: Where,
  code: string,
  now: Date,
): Promise<{ readonly firm: Here; readonly link: ClientLink; readonly name: string }> {
  const [ws = '', linkId = '', secret = '', ...rest] = code.trim().split('.');
  const no = (): never => {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, 'this code does not open anything: ask the firm for a new one');
  };
  if (rest.length > 0 || !WORKSPACE_ID.test(ws) || !LINK_ID.test(linkId) || secret === '') return no();
  const w = await c.workspaces.get(ws);
  if (!w.ok) return no();
  const firm: Here = { workspace: w.value, dataConfig: c.dataConfig };
  const [link, p] = [await readDoc<ClientLink>(store(firm), linkKey('clients', linkId)), await readPractice(firm)];
  if (link === undefined || p === undefined || !timingSafeEqual(Buffer.from(sha(secret), 'hex'), Buffer.from(link.secretSha256, 'hex')))
    return no();
  if (link.workspaceId !== undefined || link.endedAt !== undefined)
    return refuse('this code was used already: ask the firm for a new one', 'used');
  if (Date.parse(link.expiresAt) <= now.getTime()) return refuse('this code has run out: ask the firm for a new one', 'over');
  if (ws === c.workspace.workspaceId) return refuse('this is your own code: give it to your client', 'own');
  return { firm, link, name: p.name };
}
/** Whose code it is and what letting them in means, before anything changes. */
export async function lookAt(c: Where, code: string, now = new Date()) {
  const { name, link, firm } = await byCode(c, code, now);
  const items = (await readPractice(firm))?.items ?? [];
  return {
    firm: name,
    callsYou: link.name,
    dueDates: items.filter((i) => i.kind === 'duty').length,
    lessons: items.filter((i) => i.kind === 'lesson').length,
  };
}
export async function letThemIn(c: Where, code: string, by: string, now = new Date()): Promise<AdviserLink> {
  const { firm, link, name } = await byCode(c, code, now);
  const live = (await listAdvisers(c)).filter((a) => a.endedAt === undefined);
  if (live.some((a) => a.firmWorkspaceId === firm.workspace.workspaceId)) return refuse(`${name} is let in already`, 'in');
  if (live.length >= PRACTICE_LIMITS.advisers) return refuse(`up to ${PRACTICE_LIMITS.advisers} firms at a time`, 'too_many');
  // one code, one client: whoever used it first
  await updateDoc<ClientLink>(store(firm), firm.workspace.workspaceId, linkKey('clients', link.linkId), (cur) => {
    if (cur === undefined || cur.workspaceId !== undefined || cur.endedAt !== undefined)
      return refuse('this code was used already', 'used');
    return { ...cur, workspaceId: c.workspace.workspaceId, letInAt: now.toISOString() };
  });
  const a: AdviserLink = {
    schema: 'xo.practice-adviser.v1',
    linkId: link.linkId,
    firmWorkspaceId: firm.workspace.workspaceId,
    firm: name,
    letInAt: now.toISOString(),
    letInBy: by,
    answers: {},
  };
  await updateDoc<AdviserLink>(store(c), c.workspace.workspaceId, linkKey('advisers', a.linkId), () => a);
  return a;
}
/** Ends it at once. What the client took stays the client's; what the firm learned to do stays the firm's. */
export async function endAsClient(c: Where, linkId: string, by: string, now = new Date()): Promise<AdviserLink> {
  const next = await updateDoc<AdviserLink>(store(c), c.workspace.workspaceId, linkKey('advisers', linkId), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such firm');
    return cur.endedAt !== undefined ? undefined : { ...cur, endedAt: now.toISOString(), endedBy: by };
  });
  return next!;
}
export async function endAsFirm(c: Where, linkId: string, by: string, now = new Date()): Promise<void> {
  const at = await letIn(c, linkId);
  await updateDoc<ClientLink>(store(c), c.workspace.workspaceId, linkKey('clients', linkId), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such client');
    return cur.endedAt !== undefined ? undefined : { ...cur, endedAt: now.toISOString() };
  });
  if (at === undefined) return;
  await endAsClient({ ...c, workspace: at.client.workspace }, linkId, by, now);
  // it ended there too: that belongs in the client's record, not only in the firm's
  await openWorkspaceAuditLog(at.client.workspace, c.dataConfig).append({
    event: 'adviser.ended',
    actor: { identityId: 'firm', kind: 'system' },
    result: 'succeeded',
    target: { kind: 'adviser', id: linkId },
    detail: { by: 'firm' },
  });
}

export interface Offer {
  readonly linkId: string;
  readonly firm: string;
  readonly item: MethodItem;
  /** It was taken before, and has changed since. */
  readonly changed: boolean;
  readonly trial?: Trial;
}
const settledHere = async (c: Here): Promise<JudgedCase[]> => (await judgedRuns(c)).flatMap((r) => r.cases);

/** What the firms let in here suggest and nobody here has answered, each lesson tried on this client's own answers. */
export async function offersFor(c: Where): Promise<Offer[]> {
  const live = (await listAdvisers(c)).filter((a) => a.endedAt === undefined);
  if (live.length === 0) return [];
  const cases = await settledHere(c);
  const own = await readRules(c);
  const out: Offer[] = [];
  for (const a of live) {
    const w = await c.workspaces.get(a.firmWorkspaceId);
    const p = w.ok ? await readPractice({ workspace: w.value, dataConfig: c.dataConfig }) : undefined;
    for (const item of waiting(p?.items ?? [], a.answers)) {
      // a rule this client uses already is no news
      if (item.kind === 'lesson' && own.some((r) => r.id === item.lesson.rule.id && r.state === 'approved')) continue;
      out.push({
        linkId: a.linkId,
        firm: a.firm,
        item,
        changed: a.answers[item.itemId]?.said === 'taken',
        ...(item.kind === 'lesson' ? { trial: tryLesson(item.lesson, cases) } : {}),
      });
    }
  }
  return out;
}
export const offerInWords = (o: Offer): string => (o.trial !== undefined ? trialInWords(o.trial) : '');

export async function answerOffer(
  c: Where,
  linkId: string,
  itemId: string,
  act: 'take' | 'leave',
  by: string,
  now = new Date(),
): Promise<{ readonly as?: string }> {
  const o = (await offersFor(c)).find((x) => x.linkId === linkId && x.item.itemId === itemId);
  if (o === undefined) throw new NotFoundError('nothing like this is suggested any more');
  const from = { linkId, itemId, rev: o.item.rev, firm: o.firm };
  let as: string | undefined;
  if (act === 'take' && o.item.kind === 'duty') {
    const had = (await listDuties(c)).find((d) => d.from?.linkId === linkId && d.from.itemId === itemId && d.endedAt === undefined);
    as = (
      had !== undefined ? await changeDuty(c, had.dutyId, o.item.duty, by, from, now) : await addDuty(c, o.item.duty, by, { from }, now)
    ).dutyId;
  } else if (act === 'take' && o.item.kind === 'lesson') {
    const { rule } = o.item.lesson;
    if (o.trial!.verdict === 'does_not_hold') return refuse(`it does not hold here: ${trialInWords(o.trial!)}`, 'does_not_hold');
    as = rule.id;
    await updateRules(c, (all) => [
      ...all.filter((r) => r.id !== rule.id),
      {
        ...rule,
        state: 'approved',
        covers: o.trial!.right,
        checkedOn: o.trial!.right,
        decidedAt: now.toISOString(),
        decidedBy: by,
        from: { linkId, firm: o.firm },
      },
    ]);
  }
  await updateDoc<AdviserLink>(store(c), c.workspace.workspaceId, linkKey('advisers', linkId), (cur) => ({
    ...cur!,
    answers: {
      ...cur!.answers,
      [itemId]: {
        rev: o.item.rev,
        said: act === 'take' ? 'taken' : 'left',
        at: now.toISOString(),
        by,
        ...(as !== undefined ? { as } : {}),
      },
    },
  }));
  return as !== undefined ? { as } : {};
}

// ---- a lesson on its way out ----------------------------------------------------------------------------------------------------

/** Finds this client's names in a text: what its records hold, and anything else shaped like a person or a company. */
async function namesHere(c: Here, cases: readonly JudgedCase[]): Promise<(text: string) => string[]> {
  const d = new KnownValueDictionary();
  const add = (value: string | undefined, kind: 'name' | 'organization' | 'email') => {
    if (value !== undefined && value.trim() !== '') d.add({ value, kind });
  };
  add(c.workspace.name, 'organization');
  for (const m of c.workspace.members ?? []) {
    add(m.displayName, 'name');
    add(m.email, 'email');
  }
  const parties = new Set<string>();
  for (const l of await ledgerStore(c.workspace, c.dataConfig).list()) {
    for (const p of Object.keys(l.followUp?.contacts ?? {})) parties.add(p);
    for (const e of await ledgerStore(c.workspace, c.dataConfig).events(l.ledgerId))
      if (e.type === 'expected.recorded') parties.add(e.item.party);
  }
  for (const p of parties) add(p, 'organization');
  const scanner = new ProtectionScanner({ dictionary: d, names: true });
  // rules hold their words in lower case; a name is easier to see as the records write it
  const written = new Map<string, string>();
  for (const x of cases)
    for (const v of Object.values(x.fields))
      if (v.length <= 120 && !written.has(v.trim().toLowerCase())) written.set(v.trim().toLowerCase(), v.trim());
  return (text) => {
    const as = written.get(text.trim().toLowerCase());
    return [
      ...new Set(
        [text, ...(as !== undefined ? [as] : [])].flatMap((t) => scanner.scan(t).map((h) => t.slice(h.start, h.end).trim().toLowerCase())),
      ),
    ].filter((x) => x !== '');
  };
}

export interface LeavingLesson {
  readonly ruleId: string;
  readonly inWords: string;
  /** Everything that would leave. */
  readonly texts: readonly string[];
  /** What keeps it here, if anything. */
  readonly keeps: readonly string[];
}
const lessonOf = (r: KeptRule | LearnedRule, step: JudgmentStep): Lesson => ({
  rule: { id: r.id, step: r.step, when: r.when, column: r.column, then: r.then },
  step,
});
/** The rules approved here that came from nobody else, with what would leave with each and whether it may. */
export async function couldSend(c: Here): Promise<LeavingLesson[]> {
  const rules = (await readRules(c)).filter((r) => r.state === 'approved' && r.from === undefined);
  if (rules.length === 0) return [];
  const runs = await judgedRuns(c);
  const steps = await knownSteps(c, runs);
  const names = await namesHere(
    c,
    runs.flatMap((r) => r.cases),
  );
  return rules.flatMap((r) => {
    const step = steps.get(r.step);
    if (step === undefined) return [];
    const l = lessonOf(r, step);
    return [
      {
        ruleId: r.id,
        inWords: ruleInWords(r),
        texts: [...new Set(textsOf(l))],
        keeps: carries(l, names).map((x) =>
          x.why === 'name'
            ? `“${x.what}” may be the name of somebody you deal with`
            : `“${x.what}” is ${x.why === 'number' ? 'a number' : 'an address'} of yours`,
        ),
      },
    ];
  });
}
export async function sendLesson(c: Where, linkId: string, ruleId: string, now = new Date()): Promise<SentLesson> {
  const a = (await listAdvisers(c)).find((x) => x.linkId === linkId && x.endedAt === undefined);
  if (a === undefined) throw new NotFoundError('this firm is not let in here');
  const l = (await couldSend(c)).find((x) => x.ruleId === ruleId);
  if (l === undefined) throw new NotFoundError('no such rule of your own is in use');
  if (l.keeps.length > 0) return refuse(`it stays here: ${l.keeps[0]}`, 'carries');
  const w = await c.workspaces.get(a.firmWorkspaceId);
  if (!w.ok) throw new NotFoundError('this firm is no longer here');
  const r = (await readRules(c)).find((x) => x.id === ruleId)!;
  const step = (await knownSteps(c, await judgedRuns(c))).get(r.step)!;
  const sent: SentLesson = {
    lessonId: `le_${randomBytes(10).toString('hex')}`,
    linkId,
    at: now.toISOString(),
    lesson: lessonOf(r, step),
    covers: r.covers,
  };
  await changePractice({ workspace: w.value, dataConfig: c.dataConfig }, (p) => {
    if (p.items.some((x) => x.kind === 'lesson' && x.lesson.rule.id === ruleId)) return refuse(`${a.firm} has this one already`, 'known');
    if (p.sent.some((x) => x.lesson.rule.id === ruleId)) return refuse(`${a.firm} is looking at this one already`, 'sent');
    return { ...p, sent: [...p.sent, sent].slice(-200) };
  });
  return sent;
}

/** For the firm's daily brief: across everyone who let it in. */
export async function clientsDue(
  c: Where,
  now = new Date(),
): Promise<{ readonly late: number; readonly soon: number; readonly clients: number } | undefined> {
  if ((await readPractice(c)) === undefined) return undefined;
  const { clients } = await clientsSeen(c, '', now);
  return {
    late: clients.reduce((n, x) => n + x.late.length, 0),
    soon: clients.reduce((n, x) => n + x.soon.filter((d) => d.days <= 3).length, 0),
    clients: clients.filter((x) => x.late.length > 0).length,
  };
}
