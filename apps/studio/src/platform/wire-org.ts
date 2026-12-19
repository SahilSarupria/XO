/**
 * Organisation admin (P-1, P-2, P-3, P-6, S4, S9): what Studio reads about an organization — its members and workspaces, invites,
 * plan and usage, keys, export, deletion — and the samples a workspace can start from. Each parser checks the shape the API
 * answers with, so a change on either side fails loudly in a test.
 */
import { arr, bool, num, obj, optStr, str } from './wire';

const optNum = (v: unknown, path: string): number | undefined => (v === undefined || v === null ? undefined : num(v, path));

export type OrgRole = 'owner' | 'admin' | 'member';
const role = (v: unknown, path: string): OrgRole => {
  const r = str(v, path);
  if (r !== 'owner' && r !== 'admin' && r !== 'member') throw new Error(`${path}: not an organization role`);
  return r;
};

export interface OrgDeletion {
  readonly requestedAt: string;
  readonly purgeAfter: string;
  readonly certificateId?: string;
}
const deletionOf = (v: unknown, path: string): OrgDeletion | undefined => {
  if (v === undefined) return undefined;
  const d = obj(v, path);
  const certificateId = optStr(d['certificateId'], `${path}.certificateId`);
  return {
    requestedAt: str(d['requestedAt'], `${path}.requestedAt`),
    purgeAfter: str(d['purgeAfter'], `${path}.purgeAfter`),
    ...(certificateId !== undefined ? { certificateId } : {}),
  };
};

export interface OrgMember {
  readonly identityId: string;
  readonly role: OrgRole;
  readonly addedAt?: string;
}
export interface OrgDetail {
  readonly orgId: string;
  readonly name: string;
  readonly role: OrgRole;
  readonly personal: boolean;
  readonly memberCount: number;
  readonly createdAt?: string;
  readonly deletion?: OrgDeletion;
  readonly members: readonly OrgMember[];
}
export function parseOrgDetail(v: unknown): OrgDetail {
  const o = obj(v, 'body');
  const deletion = deletionOf(o['deletion'], 'deletion');
  const createdAt = optStr(o['createdAt'], 'createdAt');
  return {
    orgId: str(o['orgId'], 'orgId'),
    name: str(o['name'], 'name'),
    role: role(o['role'], 'role'),
    personal: o['personal'] === true,
    memberCount: num(o['memberCount'], 'memberCount'),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(deletion !== undefined ? { deletion } : {}),
    members: arr(o['members'] ?? [], 'members').map((x, i) => {
      const m = obj(x, `members[${i}]`);
      const addedAt = optStr(m['addedAt'], `members[${i}].addedAt`);
      return {
        identityId: str(m['identityId'], `members[${i}].identityId`),
        role: role(m['role'], `members[${i}].role`),
        ...(addedAt !== undefined ? { addedAt } : {}),
      };
    }),
  };
}

export interface OrgWorkspace {
  readonly workspaceId: string;
  readonly name?: string;
  readonly owner: string;
  readonly memberCount: number;
  readonly createdAt: string;
}
export function parseOrgWorkspaces(v: unknown): OrgWorkspace[] {
  return arr(obj(v, 'body')['workspaces'], 'workspaces').map((x, i) => {
    const w = obj(x, `workspaces[${i}]`);
    const name = optStr(w['name'], `workspaces[${i}].name`);
    return {
      workspaceId: str(w['workspaceId'], `workspaces[${i}].workspaceId`),
      ...(name !== undefined ? { name } : {}),
      owner: str(w['owner'], `workspaces[${i}].owner`),
      memberCount: num(w['memberCount'], `workspaces[${i}].memberCount`),
      createdAt: str(w['createdAt'], `workspaces[${i}].createdAt`),
    };
  });
}

export interface OrgInvite {
  readonly inviteId: string;
  readonly role: OrgRole;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly mailed: boolean;
}
export function parseOrgInvites(v: unknown): OrgInvite[] {
  return arr(obj(v, 'body')['invites'], 'invites').map((x, i) => {
    const n = obj(x, `invites[${i}]`);
    return {
      inviteId: str(n['inviteId'], `invites[${i}].inviteId`),
      role: role(n['role'], `invites[${i}].role`),
      createdBy: str(n['createdBy'], `invites[${i}].createdBy`),
      createdAt: str(n['createdAt'], `invites[${i}].createdAt`),
      expiresAt: str(n['expiresAt'], `invites[${i}].expiresAt`),
      mailed: bool(n['mailed'], `invites[${i}].mailed`),
    };
  });
}
/** A new invite: its code is shown once, here, and never again. */
export interface CreatedInvite {
  readonly inviteId: string;
  readonly role: OrgRole;
  readonly expiresAt: string;
  readonly mailed: boolean;
  readonly code: string;
}
export function parseCreatedInvite(v: unknown): CreatedInvite {
  const o = obj(v, 'body');
  return {
    inviteId: str(o['inviteId'], 'inviteId'),
    role: role(o['role'], 'role'),
    expiresAt: str(o['expiresAt'], 'expiresAt'),
    mailed: bool(o['mailed'], 'mailed'),
    code: str(o['code'], 'code'),
  };
}
export interface JoinedOrg {
  readonly orgId: string;
  readonly name: string;
  readonly role: OrgRole;
}
export function parseJoinedOrg(v: unknown): JoinedOrg {
  const o = obj(v, 'body');
  return { orgId: str(o['orgId'], 'orgId'), name: str(o['name'], 'name'), role: role(o['role'], 'role') };
}

// ---- plans and usage (P-3)

export type Meter = 'runsPerMonth' | 'modelCallsPerMonth' | 'storageBytes' | 'connectedSources' | 'members';
export interface PlanOffer {
  readonly id: string;
  readonly name: string;
  readonly price: { readonly amount: number; readonly currency: string; readonly per: string } | null;
  readonly limits: Readonly<Record<string, number | null>>;
}
export interface PlanCatalog {
  readonly default: string;
  readonly plans: readonly PlanOffer[];
  /** 'not configured' when this instance takes no payments (paid plans cannot be bought here). */
  readonly billing: string;
}
export function parsePlanCatalog(v: unknown): PlanCatalog {
  const o = obj(v, 'body');
  const plans = obj(o['plans'], 'plans');
  return {
    default: str(o['default'], 'default'),
    billing: str(o['billing'], 'billing'),
    plans: Object.entries(plans).map(([id, x]) => {
      const p = obj(x, `plans.${id}`);
      const price = p['price'] === null || p['price'] === undefined ? null : obj(p['price'], `plans.${id}.price`);
      const limits = obj(p['limits'], `plans.${id}.limits`);
      return {
        id,
        name: str(p['name'], `plans.${id}.name`),
        price:
          price === null
            ? null
            : {
                amount: num(price['amount'], `plans.${id}.price.amount`),
                currency: str(price['currency'], `plans.${id}.price.currency`),
                per: str(price['per'], `plans.${id}.price.per`),
              },
        limits: Object.fromEntries(Object.entries(limits).map(([k, l]) => [k, l === null ? null : num(l, `plans.${id}.limits.${k}`)])),
      };
    }),
  };
}
export interface OrgUsage {
  readonly plan: string;
  readonly planName: string;
  readonly month: string;
  readonly meters: readonly { readonly limit: Meter; readonly used: number; readonly allowed: number | null }[];
}
export function parseOrgUsage(v: unknown): OrgUsage {
  const o = obj(v, 'body');
  return {
    plan: str(o['plan'], 'plan'),
    planName: str(o['planName'], 'planName'),
    month: str(o['month'], 'month'),
    meters: arr(o['meters'], 'meters').map((x, i) => {
      const m = obj(x, `meters[${i}]`);
      return {
        limit: str(m['limit'], `meters[${i}].limit`) as Meter,
        used: num(m['used'], `meters[${i}].used`),
        allowed: m['allowed'] === null ? null : num(m['allowed'], `meters[${i}].allowed`),
      };
    }),
  };
}
/** A free plan changes at once; a paid one answers with where to pay, and changes only once the payment is confirmed. */
export type PlanChange =
  { readonly kind: 'changed'; readonly plan: string } | { readonly kind: 'checkout'; readonly url: string; readonly plan: string };
export function parsePlanChange(v: unknown): PlanChange {
  const o = obj(v, 'body');
  const url = optStr(o['checkoutUrl'], 'checkoutUrl');
  return url !== undefined ? { kind: 'checkout', url, plan: str(o['plan'], 'plan') } : { kind: 'changed', plan: str(o['plan'], 'plan') };
}

// ---- keys (S4)

export interface OrgEncryption {
  /** 'on' when data is sealed at rest on this instance. */
  readonly atRest: string;
  readonly key:
    | { readonly mode: 'instance' }
    | { readonly mode: 'customer'; readonly keyId: string; readonly installedAt?: string; readonly revokedAt?: string };
  readonly workspaces: readonly {
    readonly workspaceId: string;
    readonly dataKeys?: number;
    readonly wrappedBy?: string;
    readonly readable: boolean;
  }[];
}
export function parseOrgEncryption(v: unknown): OrgEncryption {
  const o = obj(v, 'body');
  const k = obj(o['key'], 'key');
  const mode = str(k['mode'], 'key.mode');
  const installedAt = optStr(k['installedAt'], 'key.installedAt');
  const revokedAt = optStr(k['revokedAt'], 'key.revokedAt');
  return {
    atRest: str(o['atRest'], 'atRest'),
    key:
      mode === 'customer'
        ? {
            mode: 'customer',
            keyId: str(k['keyId'], 'key.keyId'),
            ...(installedAt !== undefined ? { installedAt } : {}),
            ...(revokedAt !== undefined ? { revokedAt } : {}),
          }
        : { mode: 'instance' },
    workspaces: arr(o['workspaces'] ?? [], 'workspaces').map((x, i) => {
      const w = obj(x, `workspaces[${i}]`);
      const dataKeys = optNum(w['dataKeys'], `workspaces[${i}].dataKeys`);
      const wrappedBy = optStr(w['wrappedBy'], `workspaces[${i}].wrappedBy`);
      return {
        workspaceId: str(w['workspaceId'], `workspaces[${i}].workspaceId`),
        ...(dataKeys !== undefined ? { dataKeys } : {}),
        ...(wrappedBy !== undefined ? { wrappedBy } : {}),
        readable: bool(w['readable'], `workspaces[${i}].readable`),
      };
    }),
  };
}
export interface KeyRotation {
  readonly workspaces: number;
  readonly resealed: number;
  readonly retired: number;
}
export function parseKeyRotation(v: unknown): KeyRotation {
  const o = obj(v, 'body');
  return {
    workspaces: num(o['workspaces'], 'workspaces'),
    resealed: num(o['resealed'], 'resealed'),
    retired: num(o['retired'], 'retired'),
  };
}

// ---- deletion (P-2, S9)

export function parseDeletionRequested(v: unknown): { deletion: OrgDeletion; graceDays?: number } {
  const o = obj(v, 'body');
  const graceDays = optNum(o['graceDays'], 'graceDays');
  return { deletion: deletionOf(o['deletion'], 'deletion')!, ...(graceDays !== undefined ? { graceDays } : {}) };
}

/** A signed certificate of deletion (S9): ids, counts and times only. Kept whole so it can be saved and verified later. */
export interface DeletionCertificate {
  readonly certificateId: string;
  readonly complete: boolean;
  readonly subject: { readonly kind: string; readonly id: string };
  readonly erasedAt: string;
  readonly raw: Readonly<Record<string, unknown>>;
}
export function parseDeletionCertificate(v: unknown, path = 'certificate'): DeletionCertificate {
  const c = obj(v, path);
  const s = obj(c['subject'], `${path}.subject`);
  return {
    certificateId: str(c['certificateId'], `${path}.certificateId`),
    complete: bool(c['complete'], `${path}.complete`),
    subject: { kind: str(s['kind'], `${path}.subject.kind`), id: str(s['id'], `${path}.subject.id`) },
    erasedAt: str(c['erasedAt'], `${path}.erasedAt`),
    raw: c,
  };
}
export function parseWorkspaceDeleted(v: unknown): { deleted: string; certificate: DeletionCertificate } {
  const o = obj(v, 'body');
  return { deleted: str(o['deleted'], 'deleted'), certificate: parseDeletionCertificate(o['certificate']) };
}

// ---- samples (P-6)

export interface SampleOffer {
  readonly id: string;
  readonly name: string;
  readonly industry: string;
  readonly summary: string;
  readonly files: number;
}
export function parseSamples(v: unknown): SampleOffer[] {
  return arr(obj(v, 'body')['samples'], 'samples').map((x, i) => {
    const s = obj(x, `samples[${i}]`);
    return {
      id: str(s['id'], `samples[${i}].id`),
      name: str(s['name'], `samples[${i}].name`),
      industry: str(s['industry'], `samples[${i}].industry`),
      summary: str(s['summary'], `samples[${i}].summary`),
      files: num(s['files'], `samples[${i}].files`),
    };
  });
}
export function parseSampleWorkspace(v: unknown): { workspaceId: string; name?: string; sources: number } {
  const o = obj(v, 'body');
  const w = obj(o['workspace'], 'workspace');
  const name = optStr(w['name'], 'workspace.name');
  return {
    workspaceId: str(w['workspaceId'], 'workspace.workspaceId'),
    ...(name !== undefined ? { name } : {}),
    sources: arr(o['sources'] ?? [], 'sources').length,
  };
}

/** U7: one bill of the organisation, as the platform issued it (amounts in the currency's smallest unit). */
export interface InvoiceSummary {
  readonly invoiceId: string;
  readonly number: string;
  readonly issuedAt: string;
  readonly planId: string;
  readonly currency: string;
  readonly total: number;
}
export function parseInvoices(v: unknown): InvoiceSummary[] {
  return arr(obj(v, 'body')['invoices'] ?? [], 'invoices').map((x, i) => {
    const o = obj(x, `invoices[${i}]`);
    return {
      invoiceId: str(o['invoiceId'], `invoices[${i}].invoiceId`),
      number: str(o['number'], `invoices[${i}].number`),
      issuedAt: str(o['issuedAt'], `invoices[${i}].issuedAt`),
      planId: str(o['planId'] ?? '', `invoices[${i}].planId`),
      currency: str(o['currency'], `invoices[${i}].currency`),
      total: typeof o['total'] === 'number' ? o['total'] : 0,
    };
  });
}
