/**
 * ADR 0105 — trust XO earns. The reminders people approved, one after another without a mistake, are a record; when it is long enough
 * XO asks to send that kind by itself, inside what was approved before. A person gives the permission, for a while, and takes it back
 * at any moment. One reminder reported wrong, or one that bounces, ends it at once, and the record starts again.
 *
 *   earned-trust/<permissionId>.json   the permission: its terms, the record it rests on, who gave it, signed; and how it ended
 *
 * What holds: every email still goes through the one governed path (ADR 0076), checked against the ledger as it goes, to the case's
 * own contacts, never twice; sending off, an emergency stop, the day's limit or the hour stops it; what the terms do not cover, and
 * one in so many that they do, waits for a person as before; and formal letters about differences are never sent this way.
 */
import { createPrivateKey, createPublicKey, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';
import { digestOf } from '@xo/both-sides';
import { beyond, DEFAULT_TRUST_POLICY, mayGo, recordOf, type Done, type Terms, type TrustRecord } from '@xo/earned-trust';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { addDays, caseViews, draftChaser, ledgerState, openCases, type CaseEvent } from '@xo/ledger';
import type { AuditService } from '../audit/audit-service.js';
import { sendChasers, type SendContext } from '../ledgers/sending.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import { DEFAULT_BRIEF, localDayHour } from '../notifications/daily-brief.js';
import { readBriefPreference } from '../notifications/daily-brief-service.js';
import { approvalKeyring, currentPublicKeys } from '../pre-execution/approval-keys.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { EmergencyStops } from '../workflow-controls/emergency-stops.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleAllows } from '../workspace/permissions.js';
import { roleOf, type WorkspaceRecord } from '../workspace/workspace.js';

/** What a permission says, and what its signature covers. */
export interface Given {
  readonly permissionId: string;
  readonly workspaceId: string;
  readonly ledgerId: string;
  readonly kind: 'reminders';
  readonly terms: Terms;
  /** The record it rests on, as it stood. */
  readonly record: { readonly inARow: number; readonly done: number; readonly since?: string };
  readonly by: string;
  readonly at: string;
  /** The hours it sends in, where the person who gave it is. */
  readonly timeZone: string;
}
export interface Permission {
  readonly schema: 'xo.earned-trust.v1';
  readonly given: Given;
  readonly signature: { readonly keyId: string; readonly digest: string; readonly value: string };
  readonly ended?: { readonly at: string; readonly by: string; readonly why: string };
}

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly audit?: AuditService;
  readonly endpoints?: SendContext['endpoints'];
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const ledgersOf = (c: Where) => ledgerStore(c.workspace, c.dataConfig);
const PERMISSION_ID = /^et_[0-9a-f]{20}$/;
const keyOf = (id: string) => {
  if (!PERMISSION_ID.test(id)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not a permission id');
  return `earned-trust/${id}.json`;
};
const sender = (id: string) => `trust:${id}`;
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

export const listPermissions = async (c: Where): Promise<Permission[]> =>
  (await listDocs<Permission>(store(c), 'earned-trust')).sort((a, b) => b.given.at.localeCompare(a.given.at));
export const readPermission = (c: Where, id: string) => readDoc<Permission>(store(c), keyOf(id));

// ---- the record -----------------------------------------------------------------------------------------------------------------

/** Every reminder that went, as the cases tell it. Formal letters about differences are no part of it. */
export function remindersDone(events: readonly CaseEvent[]): Done[] {
  const drafted = new Map<string, Extract<CaseEvent, { type: 'chaser.drafted' }>>();
  const party = new Map<string, string>();
  const wrong = new Map<string, { at: string; why: string }>();
  for (const e of events) {
    if (e.type === 'case.opened') party.set(e.caseId, e.party);
    else if (e.type === 'chaser.drafted') drafted.set(e.draftId, e);
    else if (e.type === 'chaser.reported_wrong') wrong.set(e.draftId, { at: e.at, why: `a person reported one wrong: ${e.why}` });
    else if (e.type === 'chaser.bounced' && !wrong.has(e.draftId))
      wrong.set(e.draftId, { at: e.at, why: 'one bounced: the address is wrong' });
  }
  return events.flatMap((e): Done[] => {
    if (e.type !== 'chaser.sent') return [];
    const d = drafted.get(e.draftId);
    if (d === undefined || d.lines !== undefined) return [];
    const mistake = wrong.get(e.draftId);
    return [
      {
        id: e.draftId,
        at: e.at,
        party: party.get(e.caseId) ?? '',
        amount: Math.round((d.items ?? []).reduce((n, x) => n + x.amount, 0) * 100) / 100,
        how: e.by.startsWith('trust:') ? 'trusted' : 'approved',
        ...(mistake !== undefined ? { mistake } : {}),
      },
    ];
  });
}

export interface LedgerTrust {
  readonly ledger: LedgerDefinition;
  readonly record: TrustRecord;
  readonly permission?: Permission;
}
/** The permission that holds now on a ledger, if any: not ended, not past its last day. */
const live = (all: readonly Permission[], ledgerId: string, today: string) =>
  all.find((p) => p.given.ledgerId === ledgerId && p.ended === undefined && today <= p.given.terms.until);

export async function trustByLedger(c: Where, now = new Date()): Promise<LedgerTrust[]> {
  const all = await listPermissions(c);
  const today = now.toISOString().slice(0, 10);
  const out: LedgerTrust[] = [];
  for (const ledger of await ledgersOf(c).list()) {
    if (ledger.followUp === undefined) continue;
    const record = recordOf(remindersDone(await ledgersOf(c).caseEvents(ledger.ledgerId)));
    const p = live(all, ledger.ledgerId, today);
    if (record.done === 0 && p === undefined) continue;
    out.push({ ledger, record, ...(p !== undefined ? { permission: p } : {}) });
  }
  return out;
}

// ---- giving it, and taking it back ----------------------------------------------------------------------------------------------

export async function give(
  c: Where,
  i: { readonly ledgerId: string; readonly terms: Partial<Omit<Terms, 'until'>> & { readonly until?: string } },
  by: string,
  now = new Date(),
): Promise<Permission> {
  const d = await ledgersOf(c).get(i.ledgerId);
  if (d === undefined) throw new NotFoundError('no such ledger');
  if (d.sending?.state !== 'on') return refuse('sending is switched off for this ledger: switch it on first', 'sending_off');
  const today = now.toISOString().slice(0, 10);
  if (live(await listPermissions(c), i.ledgerId, today) !== undefined)
    return refuse('XO has this permission already: end it to give other terms', 'given');
  const record = recordOf(remindersDone(await ledgersOf(c).caseEvents(i.ledgerId)));
  const offer = record.offer;
  if (offer === undefined)
    return refuse(`the record is too short: ${record.inARow} right in a row, and it takes ${DEFAULT_TRUST_POLICY.inARow}`, 'not_earned');
  const terms: Terms = { ...offer, until: addDays(today, 30), ...i.terms };
  const over = beyond(terms, offer, today);
  if (over !== undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, over);
  const given: Given = {
    permissionId: `et_${randomBytes(10).toString('hex')}`,
    workspaceId: c.workspace.workspaceId,
    ledgerId: i.ledgerId,
    kind: 'reminders',
    terms,
    record: { inARow: record.inARow, done: record.done, ...(record.since !== undefined ? { since: record.since } : {}) },
    by,
    at: now.toISOString(),
    timeZone: (await readBriefPreference(c.workspace, c.dataConfig, by).catch(() => DEFAULT_BRIEF)).timeZone,
  };
  const keys = await approvalKeyring(c.dataConfig.dataRootDir, c.env);
  const digest = digestOf(given);
  const p: Permission = {
    schema: 'xo.earned-trust.v1',
    given,
    signature: {
      keyId: keys.active.keyId,
      digest,
      value: edSign(null, Buffer.from(digest, 'utf8'), createPrivateKey(keys.active.privateKeyPem)).toString('base64'),
    },
  };
  await updateDoc<Permission>(store(c), c.workspace.workspaceId, keyOf(given.permissionId), () => p);
  return p;
}

export async function end(c: Where, id: string, by: string, why: string, now = new Date()): Promise<Permission> {
  const next = await updateDoc<Permission>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such permission');
    return cur.ended !== undefined ? cur : { ...cur, ended: { at: now.toISOString(), by, why: why.slice(0, 300) } };
  });
  return next!;
}

/** Why a permission ended when the person behind it is no longer here, or may no longer give it. */
export const LEFT = 'the person who gave it is no longer here, or may no longer give it';

/** What makes a permission no longer hold, whatever its file says; undefined while it does. */
async function broken(c: Where, p: Permission, events: readonly CaseEvent[]): Promise<string | undefined> {
  const pem = (await currentPublicKeys(c.dataConfig.dataRootDir)).get(p.signature.keyId);
  const sound =
    pem !== undefined &&
    p.given.workspaceId === c.workspace.workspaceId &&
    digestOf(p.given) === p.signature.digest &&
    edVerify(null, Buffer.from(p.signature.digest, 'utf8'), createPublicKey(pem), Buffer.from(p.signature.value, 'base64'));
  if (!sound) return 'the permission is not as it was signed';
  // ADR 0110: a permission is a person's word, and holds while they are here and could still give it
  const role = roleOf(c.workspace, p.given.by);
  if (role === undefined || !roleAllows(role, 'review')) return LEFT;
  const after = remindersDone(events).flatMap((d) => (d.mistake !== undefined && d.mistake.at > p.given.at ? [d.mistake] : []));
  return after.sort((a, b) => a.at.localeCompare(b.at))[0]?.why;
}

/** Ends the permissions a mistake has ended, so a page shows it at once and not at the next round. Returns those ended now. */
export async function checkPermissions(c: Where, now = new Date()): Promise<Permission[]> {
  const out: Permission[] = [];
  for (const p of await listPermissions(c)) {
    if (p.ended !== undefined) continue;
    const why = await broken(c, p, await ledgersOf(c).caseEvents(p.given.ledgerId));
    if (why !== undefined) out.push(await end(c, p.given.permissionId, 'xo', why, now));
  }
  return out;
}

// ---- using it -------------------------------------------------------------------------------------------------------------------

export interface Round {
  readonly permissionId: string;
  readonly sent: number;
  readonly notSent: number;
  /** Left for a person: outside the terms, or the one in so many. */
  readonly forAPerson: number;
  readonly why?: string;
}

/** Nobody wants a reminder at three in the morning, or on a Sunday. */
export function inWorkingHours(now: Date, timeZone: string): boolean {
  const local = localDayHour(now, timeZone);
  return local.hour >= 9 && local.hour < 18 && new Date(`${local.day}T00:00:00Z`).getUTCDay() !== 0;
}

/** One round for every permission that holds: opens and writes what is due, sends what the terms cover, leaves the rest. */
export async function useTrust(c: Where, now = new Date(), open: typeof inWorkingHours = inWorkingHours): Promise<Round[]> {
  await checkPermissions(c, now);
  const out: Round[] = [];
  const today = now.toISOString().slice(0, 10);
  const at = now.toISOString();
  for (const p of await listPermissions(c)) {
    const id = p.given.permissionId;
    if (p.ended !== undefined || today > p.given.terms.until) continue;
    const idle = (why: string) => out.push({ permissionId: id, sent: 0, notSent: 0, forAPerson: 0, why });
    if (!open(now, p.given.timeZone)) {
      idle('outside working hours');
      continue;
    }
    const ledgers = ledgersOf(c);
    const d = await ledgers.get(p.given.ledgerId);
    const followUp = d?.followUp;
    if (d === undefined || followUp === undefined || d.sending?.state !== 'on') {
      idle('sending is switched off for this ledger');
      continue;
    }
    const stops = await EmergencyStops.load(c.dataConfig.dataRootDir, c.workspace.workspaceId);
    if (stops.check({ connector: 'xo', operation: 'send_chasers' }) !== undefined) {
      idle('an emergency stop is on');
      continue;
    }
    const paused = (await new FsControlsStore(store(c), c.workspace.workspaceId).getControls()).paused === true;
    if (paused) {
      idle('this workspace is paused');
      continue;
    }
    const waiting = await ledgers.appendCases(d.ledgerId, (ledger, cases) => {
      const st = ledgerState(ledger, d.policy, today);
      const opened = openCases(st, cases, followUp, at);
      const all = [...cases, ...opened];
      const drafts = caseViews(all, st, followUp, today)
        .filter((x) => x.kind !== 'query' && ['needs_chaser', 'chase_again', 'promise_broken'].includes(x.status))
        .flatMap((x) => {
          const r = draftChaser(x, st, followUp, d.policy.currency, at);
          return 'problem' in r ? [] : [r];
        });
      const now_ = caseViews([...all, ...drafts], st, followUp, today);
      return {
        events: [...opened, ...drafts],
        result: now_
          .filter((x) => x.kind !== 'query')
          .flatMap((x) =>
            x.awaitingApproval.flatMap((draftId) => {
              const draft = x.drafts.find((y) => y.draftId === draftId);
              return draft === undefined || draft.lines !== undefined
                ? []
                : [{ caseId: x.caseId, draftId, party: x.party, amount: (draft.items ?? []).reduce((n, y) => n + y.amount, 0) }];
            }),
          ),
      };
    });
    let today_ = (await ledgers.caseEvents(d.ledgerId)).filter(
      (e) => e.type === 'chaser.sent' && e.by === sender(id) && e.at.slice(0, 10) === today,
    ).length;
    let sent = 0;
    let notSent = 0;
    let forAPerson = 0;
    for (const x of waiting) {
      const go = mayGo(p.given.terms, { id: x.draftId, party: x.party, amount: Math.round(x.amount * 100) / 100 }, today_, today);
      if (!go.go) {
        if (go.kind !== 'today') forAPerson++;
        continue;
      }
      const [o] = await sendChasers(
        {
          workspace: c.workspace,
          dataConfig: c.dataConfig,
          env: c.env,
          ...(c.audit !== undefined ? { audit: c.audit } : {}),
          ...(c.endpoints !== undefined ? { endpoints: c.endpoints } : {}),
          by: sender(id),
        },
        ledgers,
        d.ledgerId,
        [{ caseId: x.caseId, draftId: x.draftId }],
      );
      if (o?.outcome === 'sent') {
        sent++;
        today_++;
      } else {
        notSent++;
        // a send in doubt, or sending switched off under it: nothing more goes this round
        if (o?.outcome === 'uncertain' || o?.outcome === 'stopped') break;
      }
    }
    out.push({ permissionId: id, sent, notSent, forAPerson });
  }
  return out;
}
