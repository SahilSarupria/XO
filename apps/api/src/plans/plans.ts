/**
 * P-3 (ADR 0063) — plans, quotas and metering, per organization. The plans and their limits are configuration
 * (`apps/api/config/plans.json`, or the file `XO_PLANS_FILE` names), not code.
 *
 * Metered per calendar month (UTC), counted at the point the thing happens, before it happens:
 *   runs          a generated-workflow run is requested (next to its `generated-workflow.run.requested` audit event)
 *   modelCalls    a governed model call is reserved (model steps, rule reading, need matching)
 * Gauged when something would add to them:
 *   storageBytes      the files of the organization's workspaces, at a source upload
 *   connectedSources  active source connections of its workspaces, at a new connection
 *   members           the organization's members, at each way of joining
 * A refusal says, in plain words, what the plan allows, what is used, and how to raise it.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import type { FeeTerms } from '@xo/results';
import { orgDir, organizationStoreFor, type OrganizationRecord } from '../organizations/organization.js';

export const METERS = ['runsPerMonth', 'modelCallsPerMonth', 'storageBytes', 'connectedSources', 'members'] as const;
export type Limit = (typeof METERS)[number];

export interface Plan {
  readonly name: string;
  readonly price: { readonly amount: number; readonly currency: string; readonly per: 'month' } | null;
  readonly limits: Readonly<Record<Limit, number | null>>;
  /**
   * D9: API requests one key (or session) of the organization may make a minute. Each key has its own allowance; the instance
   * limit (`XO_API_CLIENT_RATE_LIMIT_PER_MINUTE`) still caps it. Absent or null: the instance limit alone.
   */
  readonly rate?: { readonly requestsPerMinute: number | null };
  /**
   * ADR 0111: what a month's accepted results come to: a share of them, up to a cap the customer knows beforehand. Absent: nothing
   * is charged for results. The plans XO ships with set none: that is the operator's price to set.
   */
  readonly results?: FeeTerms;
  /**
   * ADR 0135: what finished pieces of work come to: so many included, so much for each one more, up to a cap the customer knows
   * beforehand. Absent: nothing is charged by them. The plans XO ships with set none: that is the operator's price to set.
   */
  readonly work?: WorkTerms;
}
export interface WorkTerms {
  readonly included: number;
  readonly each: number;
  readonly capAMonth: number;
  readonly currency: string;
}

export interface PlansConfig {
  readonly schema: 'xo.plans.v1';
  readonly default: string;
  readonly plans: Readonly<Record<string, Plan>>;
}

const WORDS: Readonly<Record<Limit, string>> = {
  runsPerMonth: 'workflow runs a month',
  modelCallsPerMonth: 'model calls a month',
  storageBytes: 'bytes of storage',
  connectedSources: 'connected sources',
  members: 'members',
};

export function validatePlans(v: unknown): PlansConfig {
  const bad = (why: string) => new XoError(ErrorCode.CONFIG_INVALID_VALUE, `plans configuration: ${why}`);
  if (typeof v !== 'object' || v === null) throw bad('not an object');
  const c = v as Record<string, unknown>;
  if (c['schema'] !== 'xo.plans.v1') throw bad('schema must be "xo.plans.v1"');
  const plans = c['plans'] as Record<string, unknown> | undefined;
  if (typeof plans !== 'object' || plans === null || Object.keys(plans).length === 0) throw bad('no plans');
  for (const [id, p] of Object.entries(plans)) {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw bad(`plan id "${id}"`);
    const plan = p as Record<string, unknown>;
    if (typeof plan['name'] !== 'string') throw bad(`${id}: name`);
    const price = plan['price'] as Record<string, unknown> | null;
    if (price !== null && (typeof price?.['amount'] !== 'number' || typeof price['currency'] !== 'string' || price['per'] !== 'month'))
      throw bad(`${id}: price must be null or { amount, currency, per: "month" }`);
    const limits = plan['limits'] as Record<string, unknown> | undefined;
    for (const m of METERS) {
      const l = limits?.[m];
      if (l !== null && (typeof l !== 'number' || !Number.isInteger(l) || l < 0))
        throw bad(`${id}: limits.${m} must be a whole number or null`);
    }
    const rate = plan['rate'] as Record<string, unknown> | undefined;
    if (rate !== undefined) {
      const r = rate?.['requestsPerMinute'];
      if (typeof rate !== 'object' || rate === null || (r !== null && (typeof r !== 'number' || !Number.isInteger(r) || r < 1)))
        throw bad(`${id}: rate.requestsPerMinute must be a whole number of at least 1, or null`);
    }
    const results = plan['results'] as Record<string, unknown> | undefined;
    if (results !== undefined) {
      const { sharePercent: share, capAMonth: cap, currency } = results ?? {};
      if (
        typeof share !== 'number' ||
        !(share > 0 && share <= 50) ||
        typeof cap !== 'number' ||
        !(cap > 0) ||
        typeof currency !== 'string' ||
        !/^[A-Z]{3}$/.test(currency)
      )
        throw bad(`${id}: results must be { sharePercent (above 0, at most 50), capAMonth (above 0), currency }`);
    }
    const work = plan['work'] as Record<string, unknown> | undefined;
    if (work !== undefined) {
      const { included, each, capAMonth: cap, currency } = work ?? {};
      if (
        !Number.isInteger(included) ||
        (included as number) < 0 ||
        typeof each !== 'number' ||
        !(each > 0) ||
        typeof cap !== 'number' ||
        !(cap > 0) ||
        typeof currency !== 'string' ||
        !/^[A-Z]{3}$/.test(currency)
      )
        throw bad(`${id}: work must be { included (a whole number), each (above 0), capAMonth (above 0), currency }`);
    }
  }
  if (typeof c['default'] !== 'string' || plans[c['default']] === undefined) throw bad('default must name a plan');
  const def = plans[c['default']] as Plan;
  if (def.price !== null) throw bad('the default plan must be free');
  return { schema: 'xo.plans.v1', default: c['default'], plans: plans as Record<string, Plan> };
}

/** Where an instance reads its plans: `dataConfig.plansFile` (from `XO_PLANS_FILE`), else the shipped `config/plans.json`. */
export interface PlansContext {
  readonly dataRootDir: string;
  readonly plansFile?: string;
}

/**
 * Without `XO_PLANS_FILE` an instance is not a metered SaaS (self-hosted, or a dedicated instance a customer pays for): it has one
 * plan without limits, and the meters still count. A hosted instance names its plans file; `config/plans.json` is the shipped one.
 */
export const UNLIMITED: PlansConfig = {
  schema: 'xo.plans.v1',
  default: 'unlimited',
  plans: {
    unlimited: {
      name: 'Unlimited',
      price: null,
      limits: { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: null, connectedSources: null, members: null },
    },
  },
};

export const SHIPPED_PLANS_FILE = new URL('../../config/plans.json', import.meta.url).pathname;

const cache = new Map<string, PlansConfig>();
export async function loadPlans(ctx: Pick<PlansContext, 'plansFile'>): Promise<PlansConfig> {
  if (ctx.plansFile === undefined) return UNLIMITED;
  const file = ctx.plansFile;
  let c = cache.get(file);
  if (c === undefined) cache.set(file, (c = validatePlans(JSON.parse(await readFile(file, 'utf8')))));
  return c;
}

export const planIdOf = (org: OrganizationRecord, plans: PlansConfig): string =>
  org.plan !== undefined && plans.plans[org.plan] !== undefined ? org.plan : plans.default;

export class QuotaExceededError extends XoError {
  constructor(org: OrganizationRecord, planId: string, plan: Plan, limit: Limit, allowed: number, used: number) {
    super(
      ErrorCode.QUOTA_EXCEEDED,
      `${org.name}'s ${plan.name} plan allows ${allowed.toLocaleString('en')} ${WORDS[limit]}, and ${used.toLocaleString('en')} are used. ` +
        `An owner can move to a larger plan in the organization's plan settings.`,
      { context: { limit, allowed, used, plan: planId, upgrade: `/organizations/${org.orgId}/plan` } },
    );
  }
}

const month = (at: Date): string => at.toISOString().slice(0, 7);
const meterFile = (root: string, orgId: string, m: string) => join(orgDir(root, orgId), 'meter', `${m}.json`);
type Counters = { runsPerMonth: number; modelCallsPerMonth: number };

const chains = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).then(fn, fn);
  chains.set(
    key,
    run.catch(() => undefined),
  );
  return run;
}

async function readCounters(root: string, orgId: string, m: string): Promise<Counters> {
  try {
    const v = JSON.parse(await readFile(meterFile(root, orgId, m), 'utf8')) as Partial<Counters>;
    return { runsPerMonth: v.runsPerMonth ?? 0, modelCallsPerMonth: v.modelCallsPerMonth ?? 0 };
  } catch {
    return { runsPerMonth: 0, modelCallsPerMonth: 0 };
  }
}

/** Counts one use of a monthly meter, or refuses (`QuotaExceededError`) when the organization's plan has none left. */
export async function consume(
  ctx: PlansContext,
  orgId: string | undefined,
  meter: 'runsPerMonth' | 'modelCallsPerMonth',
  at: Date = new Date(),
): Promise<void> {
  if (orgId === undefined) return; // a workspace from before organizations is not metered
  const root = ctx.dataRootDir;
  const plans = await loadPlans(ctx);
  const org = await organizationStoreFor(root).get(orgId);
  if (org === undefined) return;
  const planId = planIdOf(org, plans);
  const plan = plans.plans[planId]!;
  const m = month(at);
  await serial(`${orgId}:${m}`, async () => {
    const c = await readCounters(root, orgId, m);
    const allowed = plan.limits[meter];
    if (allowed !== null && c[meter] + 1 > allowed) throw new QuotaExceededError(org, planId, plan, meter, allowed, c[meter]);
    const next = { ...c, [meter]: c[meter] + 1 };
    await mkdir(join(orgDir(root, orgId), 'meter'), { recursive: true, mode: 0o700 });
    const tmp = `${meterFile(root, orgId, m)}.${randomBytes(4).toString('hex')}`;
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
    await rename(tmp, meterFile(root, orgId, m));
  });
}

async function bytesUnder(dir: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await bytesUnder(p);
    else if (e.isFile()) total += (await stat(p).catch(() => ({ size: 0 }))).size;
  }
  return total;
}

/**
 * K15: a folder's size, measured at most every 30 seconds (a walk of every file), and kept current in between by what this
 * process stores (`noteStorageAdded`). A sync of tens of thousands of files checks the plan's storage before each file without
 * walking the whole workspace each time.
 */
const sizes = new Map<string, { at: number; bytes: number }>();
const SIZE_TTL_MS = 30_000;
export async function bytesUnderCached(dir: string): Promise<number> {
  const hit = sizes.get(dir);
  if (hit !== undefined && Date.now() - hit.at < SIZE_TTL_MS) return hit.bytes;
  const bytes = await bytesUnder(dir);
  sizes.set(dir, { at: Date.now(), bytes });
  return bytes;
}
/** What was just stored in a workspace counts at once toward its organisation's storage (until the next measurement). */
export function noteStorageAdded(root: string, workspaceId: string, bytes: number): void {
  const hit = sizes.get(join(root, workspaceId));
  if (hit !== undefined) hit.bytes += bytes;
}

export interface Gauges {
  readonly storageBytes: number;
  readonly connectedSources: number;
  readonly members: number;
}

/** The gauges, measured now. */
export async function gauges(
  root: string,
  org: OrganizationRecord,
  workspaceIds: readonly string[],
  activeConnections: (workspaceId: string) => Promise<number>,
): Promise<Gauges> {
  let storageBytes = await bytesUnderCached(orgDir(root, org.orgId));
  let connectedSources = 0;
  for (const w of workspaceIds) {
    storageBytes += await bytesUnderCached(join(root, w));
    connectedSources += await activeConnections(w);
  }
  return { storageBytes, connectedSources, members: org.members.length };
}

/** Refuses when adding `adding` to a gauge would pass the plan's limit. */
export async function checkGauge(
  ctx: PlansContext,
  org: OrganizationRecord,
  gauge: 'storageBytes' | 'connectedSources' | 'members',
  current: number,
  adding: number,
): Promise<void> {
  const plans = await loadPlans(ctx);
  const planId = planIdOf(org, plans);
  const plan = plans.plans[planId]!;
  const allowed = plan.limits[gauge];
  if (allowed !== null && current + adding > allowed) throw new QuotaExceededError(org, planId, plan, gauge, allowed, current);
}

export async function monthlyUsage(root: string, orgId: string, at: Date = new Date()): Promise<Counters & { month: string }> {
  const m = month(at);
  return { month: m, ...(await readCounters(root, orgId, m)) };
}

/**
 * D9: the per-minute request allowance of each key of an organization, from its plan (undefined: no plan rate, the instance
 * limit alone). Read through a short cache: a plan change takes effect within a minute.
 */
export function planRateLimits(
  ctx: PlansContext,
  ttlMs = 60_000,
  now: () => number = Date.now,
): (orgId: string) => Promise<number | undefined> {
  const seen = new Map<string, { at: number; v: number | undefined }>();
  return async (orgId) => {
    const t = now();
    const hit = seen.get(orgId);
    if (hit !== undefined && t - hit.at < ttlMs) return hit.v;
    let v: number | undefined;
    try {
      const plans = await loadPlans(ctx);
      const org = await organizationStoreFor(ctx.dataRootDir).get(orgId);
      v = org === undefined ? undefined : (plans.plans[planIdOf(org, plans)]?.rate?.requestsPerMinute ?? undefined);
    } catch {
      v = undefined; // never refuse a request because the plan could not be read; the instance limit still holds
    }
    if (seen.size > 10_000) seen.clear();
    seen.set(orgId, { at: t, v });
    return v;
  };
}
