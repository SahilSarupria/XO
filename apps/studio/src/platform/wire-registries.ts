/**
 * X4 — hosted XO registries: an organisation's own catalogue on this server (its visibility and tokens), and a workspace's
 * connections to catalogues on other servers (what they hold, bringing XOs in, publishing, updates).
 */
import { formatMoney } from '../domain/locale';
import { arr, bool, num, obj, optStr, str } from './wire';

export interface RegistryToken {
  readonly tokenId: string;
  readonly scope: 'read' | 'publish' | 'runner';
  readonly label: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
  readonly revokedAt?: string;
}
export type OrgCatalogue =
  | { readonly hosting: false }
  | {
      readonly hosting: true;
      readonly catalogue: string;
      readonly url: string | null;
      readonly visibility: 'private' | 'public';
      readonly tokens: readonly RegistryToken[];
      readonly packages: number;
    };

function parseToken(v: unknown, p: string): RegistryToken {
  const o = obj(v, p);
  const scope = str(o['scope'], `${p}.scope`);
  const lastUsedAt = optStr(o['lastUsedAt'], `${p}.lastUsedAt`);
  const revokedAt = optStr(o['revokedAt'], `${p}.revokedAt`);
  return {
    tokenId: str(o['tokenId'], `${p}.tokenId`),
    scope: scope === 'publish' || scope === 'runner' ? scope : 'read',
    label: str(o['label'], `${p}.label`),
    createdBy: str(o['createdBy'], `${p}.createdBy`),
    createdAt: str(o['createdAt'], `${p}.createdAt`),
    ...(lastUsedAt !== undefined ? { lastUsedAt } : {}),
    ...(revokedAt !== undefined ? { revokedAt } : {}),
  };
}

export function parseOrgCatalogue(v: unknown): OrgCatalogue {
  const o = obj(v, 'body');
  if (o['hosting'] !== true) return { hosting: false };
  return {
    hosting: true,
    catalogue: str(o['catalogue'], 'catalogue'),
    url: o['url'] === null || o['url'] === undefined ? null : str(o['url'], 'url'),
    visibility: o['visibility'] === 'public' ? 'public' : 'private',
    tokens: arr(o['tokens'] ?? [], 'tokens').map((t, i) => parseToken(t, `tokens[${i}]`)),
    packages: num(o['packages'] ?? 0, 'packages'),
  };
}

export function parseMadeToken(v: unknown): { readonly token: RegistryToken; readonly secret: string } {
  const o = obj(v, 'body');
  return { token: parseToken(o['token'], 'token'), secret: str(o['secret'], 'secret') };
}

export interface HostedRegistry {
  readonly registryId: string;
  readonly url: string;
  readonly name: string;
  readonly visibility: 'private' | 'public';
  readonly withToken: boolean;
  /** X6: what the connection's token may do there; unknown for connections made before X6. */
  readonly access: 'public' | 'read' | 'publish' | 'runner' | 'unknown';
  readonly addedAt: string;
}
function parseRegistry(v: unknown, p: string): HostedRegistry {
  const o = obj(v, p);
  const access = o['access'];
  return {
    access: access === 'public' || access === 'read' || access === 'publish' || access === 'runner' ? access : 'unknown',
    registryId: str(o['registryId'], `${p}.registryId`),
    url: str(o['url'], `${p}.url`),
    name: str(o['name'], `${p}.name`),
    visibility: o['visibility'] === 'public' ? 'public' : 'private',
    withToken: bool(o['withToken'], `${p}.withToken`),
    addedAt: str(o['addedAt'], `${p}.addedAt`),
  };
}
export function parseHostedRegistries(v: unknown): HostedRegistry[] {
  return arr(obj(v, 'body')['registries'] ?? [], 'registries').map((r, i) => parseRegistry(r, `registries[${i}]`));
}
export function parseHostedRegistry(v: unknown): HostedRegistry {
  return parseRegistry(obj(v, 'body')['registry'], 'registry');
}

export interface RemoteXo {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly summary: string | null;
  readonly signed: boolean;
  /** This workspace's registry already has it. */
  readonly here: boolean;
  readonly needs: readonly string[];
  /** X5: how its catalogue licenses it. */
  readonly license: XoLicense;
  /** X6: the scores standing for it in the catalogue, one per model. */
  readonly scores: readonly ScoreSummary[];
  /** X20: the catalogue it was mirrored from, when the catalogue mirrors another. */
  readonly mirroredFrom?: string;
}
export function parseRemoteXos(v: unknown): RemoteXo[] {
  return arr(obj(v, 'body')['packages'] ?? [], 'packages').map((x, i) => {
    const o = obj(x, `packages[${i}]`);
    return {
      id: str(o['id'], `packages[${i}].id`),
      name: str(o['name'], `packages[${i}].name`),
      version: str(o['version'], `packages[${i}].version`),
      summary: typeof o['summary'] === 'string' ? o['summary'] : null,
      signed: o['signed'] === true,
      here: o['here'] === true,
      needs: arr(o['dependencies'] ?? [], `packages[${i}].dependencies`).map((d, j) => {
        const dd = obj(d, `packages[${i}].dependencies[${j}]`);
        return `${str(dd['name'], 'name')} ${str(dd['versionRange'], 'versionRange')}`;
      }),
      license: parseXoLicense(o['license'], `packages[${i}].license`),
      scores: arr(o['scores'] ?? [], `packages[${i}].scores`).map((x, j) => parseScoreSummary(x, `packages[${i}].scores[${j}]`)),
      ...(typeof o['mirroredFrom'] === 'string' ? { mirroredFrom: o['mirroredFrom'] } : {}),
    };
  });
}

export interface Fetched {
  readonly root: { readonly name: string; readonly version: string; readonly packageId: string; readonly state: string };
  readonly dependencies: readonly { readonly name: string; readonly version: string; readonly state: string }[];
}
export function parseFetched(v: unknown): Fetched {
  const o = obj(v, 'body');
  const one = (x: unknown, p: string) => {
    const r = obj(x, p);
    return {
      name: str(r['name'], `${p}.name`),
      version: str(r['version'], `${p}.version`),
      packageId: str(r['packageId'], `${p}.packageId`),
      state: str(r['state'], `${p}.state`),
    };
  };
  return {
    root: one(o['root'], 'root'),
    dependencies: arr(o['dependencies'] ?? [], 'dependencies').map((d, i) => one(d, `dependencies[${i}]`)),
  };
}

export interface RegistryUpdate {
  readonly name: string;
  readonly installed: string;
  readonly available: string;
  readonly packageId: string;
}
export function parseRegistryUpdates(v: unknown): RegistryUpdate[] {
  return arr(obj(v, 'body')['updates'] ?? [], 'updates').map((x, i) => {
    const o = obj(x, `updates[${i}]`);
    return {
      name: str(o['name'], `updates[${i}].name`),
      installed: str(o['installed'], `updates[${i}].installed`),
      available: str(o['available'], `updates[${i}].available`),
      packageId: str(o['packageId'], `updates[${i}].packageId`),
    };
  });
}

// ---- X5: licenses and royalties --------------------------------------------------------------------------------------

export type LicenseType = 'free' | 'commercial_per_seat' | 'commercial_org';
export interface LicenseTerms {
  readonly redistribution: boolean;
  readonly derivativeWorks: boolean;
  readonly trainingOnOutputs: boolean;
  readonly jurisdictionRestrictions: readonly string[];
}
export type RoyaltyRole = 'primary_author' | 'co_author' | 'reviewer' | 'dataset_contributor' | 'platform';
export interface RoyaltyShare {
  readonly role: RoyaltyRole;
  readonly recipient: string;
  readonly bps: number;
}
export interface Money {
  readonly amount: number;
  readonly currency: string;
}
export interface XoLicense {
  readonly licenseType: LicenseType;
  readonly price: Money | null;
  readonly maxSeats: number | null;
  readonly terms: LicenseTerms | null;
  readonly royaltySplit: readonly RoyaltyShare[];
  readonly revision: number;
}
export const FREE_LICENSE: XoLicense = { licenseType: 'free', price: null, maxSeats: null, terms: null, royaltySplit: [], revision: 0 };

const ROLES: readonly RoyaltyRole[] = ['primary_author', 'co_author', 'reviewer', 'dataset_contributor', 'platform'];
function parseMoney(v: unknown, p: string): Money | null {
  if (v === null || v === undefined) return null;
  const o = obj(v, p);
  return { amount: num(o['amount'], `${p}.amount`), currency: str(o['currency'], `${p}.currency`) };
}
function parseTerms(v: unknown, p: string): LicenseTerms | null {
  if (v === null || v === undefined) return null;
  const o = obj(v, p);
  return {
    redistribution: o['redistribution'] === true,
    derivativeWorks: o['derivativeWorks'] === true,
    trainingOnOutputs: o['trainingOnOutputs'] === true,
    jurisdictionRestrictions: arr(o['jurisdictionRestrictions'] ?? [], `${p}.jurisdictionRestrictions`).map((c, i) =>
      str(c, `${p}.jurisdictionRestrictions[${i}]`),
    ),
  };
}
function parseSplit(v: unknown, p: string): RoyaltyShare[] {
  return arr(v ?? [], p).map((x, i) => {
    const o = obj(x, `${p}[${i}]`);
    const role = str(o['role'], `${p}[${i}].role`);
    return {
      role: (ROLES as readonly string[]).includes(role) ? (role as RoyaltyRole) : 'co_author',
      recipient: str(o['recipient'], `${p}[${i}].recipient`),
      bps: num(o['bps'], `${p}[${i}].bps`),
    };
  });
}
export function parseXoLicense(v: unknown, p = 'license'): XoLicense {
  if (v === null || v === undefined) return FREE_LICENSE;
  const o = obj(v, p);
  const t = o['licenseType'];
  return {
    licenseType: t === 'commercial_per_seat' || t === 'commercial_org' ? t : 'free',
    price: parseMoney(o['price'], `${p}.price`),
    maxSeats: typeof o['maxSeats'] === 'number' ? o['maxSeats'] : null,
    terms: parseTerms(o['terms'], `${p}.terms`),
    royaltySplit: parseSplit(o['royaltySplit'], `${p}.royaltySplit`),
    revision: typeof o['revision'] === 'number' ? o['revision'] : 0,
  };
}

export type OrderStatus = 'pending' | 'paid' | 'cancelled' | 'refunded' | 'revoked';
const STATUSES: readonly OrderStatus[] = ['pending', 'paid', 'cancelled', 'refunded', 'revoked'];
const statusOf = (v: unknown): OrderStatus => ((STATUSES as readonly unknown[]).includes(v) ? (v as OrderStatus) : 'pending');

/** A license this workspace ordered from another registry. */
export interface WorkspaceLicense {
  readonly orderId: string;
  readonly registryId: string;
  readonly registryName: string;
  readonly name: string;
  readonly licenseType: 'commercial_per_seat' | 'commercial_org';
  readonly seats: number | null;
  readonly amount: number;
  readonly currency: string;
  readonly licensee: string;
  readonly status: OrderStatus;
  readonly orderedAt: string;
  readonly checkoutUrl?: string;
  readonly licenseId?: string;
  readonly terms?: LicenseTerms;
  readonly test: boolean;
}
function parseWorkspaceLicense(v: unknown, p: string): WorkspaceLicense {
  const o = obj(v, p);
  const checkoutUrl = optStr(o['checkoutUrl'], `${p}.checkoutUrl`);
  const licenseId = optStr(o['licenseId'], `${p}.licenseId`);
  const terms = parseTerms(o['terms'], `${p}.terms`);
  return {
    orderId: str(o['orderId'], `${p}.orderId`),
    registryId: str(o['registryId'], `${p}.registryId`),
    registryName: str(o['registryName'], `${p}.registryName`),
    name: str(o['name'], `${p}.name`),
    licenseType: o['licenseType'] === 'commercial_org' ? 'commercial_org' : 'commercial_per_seat',
    seats: typeof o['seats'] === 'number' ? o['seats'] : null,
    amount: num(o['amount'] ?? 0, `${p}.amount`),
    currency: str(o['currency'] ?? '', `${p}.currency`),
    licensee: str(o['licensee'] ?? '', `${p}.licensee`),
    status: statusOf(o['status']),
    orderedAt: str(o['orderedAt'], `${p}.orderedAt`),
    ...(checkoutUrl !== undefined && checkoutUrl.startsWith('https://') ? { checkoutUrl } : {}),
    ...(licenseId !== undefined ? { licenseId } : {}),
    ...(terms !== null ? { terms } : {}),
    test: o['test'] === true,
  };
}
export function parseWorkspaceLicenses(v: unknown): WorkspaceLicense[] {
  return arr(obj(v, 'body')['licenses'] ?? [], 'licenses').map((l, i) => parseWorkspaceLicense(l, `licenses[${i}]`));
}
export function parseOrderedLicense(v: unknown): WorkspaceLicense {
  return parseWorkspaceLicense(obj(v, 'body')['license'], 'license');
}

/** A sale the catalogue made. */
export interface SaleOrder {
  readonly orderId: string;
  readonly name: string;
  readonly licenseType: 'commercial_per_seat' | 'commercial_org';
  readonly seats: number | null;
  readonly seatsInUse: number;
  readonly amount: number;
  readonly currency: string;
  readonly licensee: string;
  readonly status: OrderStatus;
  readonly provider: string;
  readonly createdAt: string;
  readonly paidAt?: string;
  readonly reason?: string;
}
export interface RoyaltyBalance {
  readonly recipient: string;
  readonly currency: string;
  readonly earned: number;
  readonly paidOut: number;
  readonly owed: number;
}
export interface LedgerEntryView {
  readonly seq: number;
  readonly at: string;
  readonly kind: 'sale' | 'refund' | 'payout';
  readonly currency: string;
  readonly reference: string;
  readonly hash: string;
}
export interface CatalogueSales {
  readonly payments: 'none' | 'test' | 'razorpay';
  readonly platformBps: number;
  readonly xos: readonly { readonly name: string; readonly license: XoLicense; readonly updatedAt: string | null }[];
  readonly orders: readonly SaleOrder[];
  readonly settlement: {
    readonly ledger: 'test' | 'live';
    readonly verified: boolean;
    readonly problem?: string;
    readonly balances: readonly RoyaltyBalance[];
    readonly entries: readonly LedgerEntryView[];
    readonly entryCount: number;
  };
}
export function parseCatalogueSales(v: unknown): CatalogueSales {
  const o = obj(v, 'body');
  const pay = o['payments'];
  const s = obj(o['settlement'] ?? {}, 'settlement');
  const problem = optStr(s['problem'], 'settlement.problem');
  return {
    payments: pay === 'test' || pay === 'razorpay' ? pay : 'none',
    platformBps: num(o['platformBps'] ?? 0, 'platformBps'),
    xos: arr(o['xos'] ?? [], 'xos').map((x, i) => {
      const xo = obj(x, `xos[${i}]`);
      return {
        name: str(xo['name'], `xos[${i}].name`),
        license: parseXoLicense(xo['license'], `xos[${i}].license`),
        updatedAt: typeof xo['updatedAt'] === 'string' ? xo['updatedAt'] : null,
      };
    }),
    orders: arr(o['orders'] ?? [], 'orders').map((x, i) => {
      const r = obj(x, `orders[${i}]`);
      const paidAt = optStr(r['paidAt'], `orders[${i}].paidAt`);
      const reason = optStr(r['reason'], `orders[${i}].reason`);
      return {
        orderId: str(r['orderId'], `orders[${i}].orderId`),
        name: str(r['name'], `orders[${i}].name`),
        licenseType: r['licenseType'] === 'commercial_org' ? 'commercial_org' : 'commercial_per_seat',
        seats: typeof r['seats'] === 'number' ? r['seats'] : null,
        seatsInUse: num(r['seatsInUse'] ?? 0, `orders[${i}].seatsInUse`),
        amount: num(r['amount'], `orders[${i}].amount`),
        currency: str(r['currency'], `orders[${i}].currency`),
        licensee: str(obj(r['licensee'] ?? {}, `orders[${i}].licensee`)['name'] ?? '', `orders[${i}].licensee.name`),
        status: statusOf(r['status']),
        provider: str(r['provider'] ?? '', `orders[${i}].provider`),
        createdAt: str(r['createdAt'], `orders[${i}].createdAt`),
        ...(paidAt !== undefined ? { paidAt } : {}),
        ...(reason !== undefined ? { reason } : {}),
      };
    }),
    settlement: {
      ledger: s['ledger'] === 'test' ? 'test' : 'live',
      verified: s['verified'] === true,
      ...(problem !== undefined ? { problem } : {}),
      balances: arr(s['balances'] ?? [], 'settlement.balances').map((x, i) => {
        const b = obj(x, `settlement.balances[${i}]`);
        return {
          recipient: str(b['recipient'], 'recipient'),
          currency: str(b['currency'], 'currency'),
          earned: num(b['earned'], 'earned'),
          paidOut: num(b['paidOut'], 'paidOut'),
          owed: num(b['owed'], 'owed'),
        };
      }),
      entries: arr(s['entries'] ?? [], 'settlement.entries').map((x, i) => {
        const e = obj(x, `settlement.entries[${i}]`);
        const kind = e['kind'];
        return {
          seq: num(e['seq'], 'seq'),
          at: str(e['at'], 'at'),
          kind: kind === 'refund' || kind === 'payout' ? kind : 'sale',
          currency: str(e['currency'], 'currency'),
          reference: str(e['reference'], 'reference'),
          hash: str(e['hash'], 'hash'),
        };
      }),
      entryCount: num(s['entryCount'] ?? 0, 'settlement.entryCount'),
    },
  };
}

/** The number of minor units in one major unit of a currency (100 for INR, USD; 1 for JPY). */
export function minorUnits(currency: string): number {
  try {
    const d = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    return 10 ** d;
  } catch {
    return 100;
  }
}
/** An amount in a currency's smallest unit, as people read it: ₹999.00. */
export function formatMinor(amount: number, currency: string): string {
  const m = minorUnits(currency);
  return formatMoney(amount / m, currency, { fractionDigits: Math.round(Math.log10(m)) });
}
/** What a license costs, in words. */
export function priceWords(l: XoLicense): string {
  if (l.licenseType === 'free' || l.price === null) return 'Free';
  const p = formatMinor(l.price.amount, l.price.currency);
  return l.licenseType === 'commercial_per_seat' ? `${p} a seat` : `${p} for your organization`;
}

// ---- X6: scores, challenges and independent re-runs ---------------------------------------------------------------------

export type ScoreStatus = 'standing' | 'challenged' | 'overturned' | 'superseded' | 'evidence';
export interface ScoreSummary {
  readonly entryId: string;
  readonly model: string;
  readonly withXo: number;
  readonly alone: number | null;
  readonly scored: number;
  readonly kind: 'claim' | 'rerun' | 'revision';
  readonly status: ScoreStatus;
  /** Measured by one of the catalogue's verified runners in a challenge. */
  readonly certified: boolean;
  readonly signedBy: string | null;
  /** Re-measured within tolerance by independent runners this many times. */
  readonly reproduced: number;
}
export interface ScoreEntryView extends ScoreSummary {
  readonly suiteOrigin: 'xo' | 'challenger';
  readonly tasks: number;
  readonly challengeId?: string;
  readonly submittedAt: string;
  readonly history: readonly { readonly at: string; readonly status: ScoreStatus; readonly why: string }[];
}
export type ChallengeState = 'open' | 'running' | 'upheld' | 'rejected' | 'invalid';
export interface ChallengeView {
  readonly challengeId: string;
  readonly packageId: string;
  readonly name: string;
  readonly version: string;
  readonly disputedEntryId: string;
  readonly claimed: number;
  readonly model: string;
  readonly challenger: string;
  readonly methodology: string;
  readonly tasks: number;
  readonly state: ChallengeState;
  readonly openedAt: string;
  readonly runner?: string;
  readonly outcome?: {
    readonly original: number;
    readonly challenger: number;
    readonly revised: number | null;
    readonly tolerancePoints: number;
    readonly why: string;
    readonly decidedAt: string;
  };
  readonly invalid?: { readonly reason: string; readonly at: string };
}
export interface RemoteScores {
  readonly tolerancePoints: number;
  readonly current: readonly ScoreSummary[];
  readonly history: readonly ScoreEntryView[];
  readonly challenges: readonly ChallengeView[];
}

const SCORE_STATUSES: readonly ScoreStatus[] = ['standing', 'challenged', 'overturned', 'superseded', 'evidence'];
const CHALLENGE_STATES: readonly ChallengeState[] = ['open', 'running', 'upheld', 'rejected', 'invalid'];
const scoreStatusOf = (v: unknown): ScoreStatus => ((SCORE_STATUSES as readonly unknown[]).includes(v) ? (v as ScoreStatus) : 'standing');

export function parseScoreSummary(v: unknown, p: string): ScoreSummary {
  const o = obj(v, p);
  const kind = o['kind'];
  return {
    entryId: str(o['entryId'], `${p}.entryId`),
    model: str(o['model'], `${p}.model`),
    withXo: num(o['withXo'], `${p}.withXo`),
    alone: typeof o['alone'] === 'number' ? o['alone'] : null,
    scored: num(o['scored'] ?? 0, `${p}.scored`),
    kind: kind === 'rerun' || kind === 'revision' ? kind : 'claim',
    status: scoreStatusOf(o['status']),
    certified: o['certified'] === true,
    signedBy: typeof o['signedBy'] === 'string' ? o['signedBy'] : null,
    reproduced: typeof o['reproduced'] === 'number' ? o['reproduced'] : 0,
  };
}

export function parseChallenge(v: unknown, p = 'challenge'): ChallengeView {
  const o = obj(v, p);
  const host = obj(o['hostModel'] ?? {}, `${p}.hostModel`);
  const set = obj(o['set'] ?? {}, `${p}.set`);
  const state = o['state'];
  const runner = o['runner'] !== undefined && o['runner'] !== null ? obj(o['runner'], `${p}.runner`) : undefined;
  const out = o['outcome'] !== undefined && o['outcome'] !== null ? obj(o['outcome'], `${p}.outcome`) : undefined;
  const invalid = o['invalid'] !== undefined && o['invalid'] !== null ? obj(o['invalid'], `${p}.invalid`) : undefined;
  return {
    challengeId: str(o['challengeId'], `${p}.challengeId`),
    packageId: str(o['packageId'], `${p}.packageId`),
    name: str(o['name'], `${p}.name`),
    version: str(o['version'], `${p}.version`),
    disputedEntryId: str(o['disputedEntryId'], `${p}.disputedEntryId`),
    claimed: num(o['claimed'], `${p}.claimed`),
    model: `${str(host['provider'] ?? '', 'provider')}/${str(host['model'] ?? '', 'model')}`,
    challenger: str(obj(o['challenger'] ?? {}, `${p}.challenger`)['name'] ?? '', `${p}.challenger.name`),
    methodology: str(o['methodology'] ?? '', `${p}.methodology`),
    tasks: num(set['tasks'] ?? 0, `${p}.set.tasks`),
    state: (CHALLENGE_STATES as readonly unknown[]).includes(state) ? (state as ChallengeState) : 'open',
    openedAt: str(o['openedAt'], `${p}.openedAt`),
    ...(runner !== undefined ? { runner: str(runner['label'] ?? '', `${p}.runner.label`) } : {}),
    ...(out !== undefined
      ? {
          outcome: {
            original: num(obj(out['original'], 'original')['withXo'], 'original.withXo'),
            challenger: num(obj(out['challenger'], 'challenger')['withXo'], 'challenger.withXo'),
            revised: typeof out['revised'] === 'number' ? out['revised'] : null,
            tolerancePoints: num(out['tolerancePoints'] ?? 3, 'tolerancePoints'),
            why: str(out['why'] ?? '', 'why'),
            decidedAt: str(out['decidedAt'] ?? '', 'decidedAt'),
          },
        }
      : {}),
    ...(invalid !== undefined ? { invalid: { reason: str(invalid['reason'] ?? '', 'reason'), at: str(invalid['at'] ?? '', 'at') } } : {}),
  };
}

export function parseRemoteScores(v: unknown): RemoteScores {
  const o = obj(v, 'body');
  return {
    tolerancePoints: num(o['tolerancePoints'] ?? 3, 'tolerancePoints'),
    current: arr(o['current'] ?? [], 'current').map((x, i) => parseScoreSummary(x, `current[${i}]`)),
    history: arr(o['history'] ?? [], 'history').map((x, i) => {
      const e = obj(x, `history[${i}]`);
      const suite = obj(e['suite'] ?? {}, `history[${i}].suite`);
      const challengeId = optStr(e['challengeId'], `history[${i}].challengeId`);
      return {
        ...parseScoreSummary(x, `history[${i}]`),
        suiteOrigin: suite['origin'] === 'challenger' ? 'challenger' : 'xo',
        tasks: num(suite['tasks'] ?? 0, 'tasks'),
        ...(challengeId !== undefined ? { challengeId } : {}),
        submittedAt: str(e['submittedAt'] ?? '', 'submittedAt'),
        history: arr(e['history'] ?? [], `history[${i}].history`).map((h, j) => {
          const hh = obj(h, `history[${i}].history[${j}]`);
          return { at: str(hh['at'] ?? '', 'at'), status: scoreStatusOf(hh['status']), why: str(hh['why'] ?? '', 'why') };
        }),
      };
    }),
    challenges: arr(o['challenges'] ?? [], 'challenges').map((c, i) => parseChallenge(c, `challenges[${i}]`)),
  };
}

export function parseChallenges(v: unknown): ChallengeView[] {
  return arr(obj(v, 'body')['challenges'] ?? [], 'challenges').map((c, i) => parseChallenge(c, `challenges[${i}]`));
}

export type VerificationState = 'fetching' | 'running_original' | 'running_challenger' | 'reporting' | 'decided' | 'failed';
export interface VerificationJob {
  readonly challengeId: string;
  readonly registryId: string;
  readonly registryName: string;
  readonly name: string;
  readonly version: string;
  readonly model: string;
  readonly state: VerificationState;
  readonly outcome?: {
    readonly state: string;
    readonly claimed: number;
    readonly original: number | null;
    readonly challenger: number | null;
    readonly revised: number | null;
    readonly why: string;
  };
  readonly error?: string;
  readonly startedAt: string;
}
const JOB_STATES: readonly VerificationState[] = ['fetching', 'running_original', 'running_challenger', 'reporting', 'decided', 'failed'];
function parseJob(v: unknown, p: string): VerificationJob {
  const o = obj(v, p);
  const out = o['outcome'] !== undefined && o['outcome'] !== null ? obj(o['outcome'], `${p}.outcome`) : undefined;
  const error = optStr(o['error'], `${p}.error`);
  const n = (x: unknown) => (typeof x === 'number' ? x : null);
  return {
    challengeId: str(o['challengeId'], `${p}.challengeId`),
    registryId: str(o['registryId'], `${p}.registryId`),
    registryName: str(o['registryName'] ?? '', `${p}.registryName`),
    name: str(o['name'], `${p}.name`),
    version: str(o['version'], `${p}.version`),
    model: str(o['model'] ?? '', `${p}.model`),
    state: (JOB_STATES as readonly unknown[]).includes(o['state']) ? (o['state'] as VerificationState) : 'failed',
    ...(out !== undefined
      ? {
          outcome: {
            state: str(out['state'] ?? '', 'state'),
            claimed: num(out['claimed'] ?? 0, 'claimed'),
            original: n(out['original']),
            challenger: n(out['challenger']),
            revised: n(out['revised']),
            why: str(out['why'] ?? '', 'why'),
          },
        }
      : {}),
    ...(error !== undefined ? { error } : {}),
    startedAt: str(o['startedAt'] ?? '', `${p}.startedAt`),
  };
}
export function parseVerifications(v: unknown): VerificationJob[] {
  return arr(obj(v, 'body')['verifications'] ?? [], 'verifications').map((j, i) => parseJob(j, `verifications[${i}]`));
}
export function parseVerification(v: unknown): VerificationJob {
  return parseJob(obj(v, 'body')['verification'], 'verification');
}

export interface OrgVerification {
  readonly tolerancePoints: number;
  readonly runners: readonly RegistryToken[];
  readonly challenges: readonly ChallengeView[];
  readonly challengers: readonly {
    readonly challenger: string;
    readonly challenges: number;
    readonly upheld: number;
    readonly rejected: number;
    readonly invalid: number;
    readonly open: number;
  }[];
}
export function parseOrgVerification(v: unknown): OrgVerification {
  const o = obj(v, 'body');
  return {
    tolerancePoints: num(o['tolerancePoints'] ?? 3, 'tolerancePoints'),
    runners: arr(o['runners'] ?? [], 'runners').map((t, i) => parseToken(t, `runners[${i}]`)),
    challenges: arr(o['challenges'] ?? [], 'challenges').map((c, i) => parseChallenge(c, `challenges[${i}]`)),
    challengers: arr(o['challengers'] ?? [], 'challengers').map((c, i) => {
      const r = obj(c, `challengers[${i}]`);
      return {
        challenger: str(r['challenger'], 'challenger'),
        challenges: num(r['challenges'] ?? 0, 'challenges'),
        upheld: num(r['upheld'] ?? 0, 'upheld'),
        rejected: num(r['rejected'] ?? 0, 'rejected'),
        invalid: num(r['invalid'] ?? 0, 'invalid'),
        open: num(r['open'] ?? 0, 'open'),
      };
    }),
  };
}

// ---- X20: mirrors, federation peers and conformance -----------------------------------------------------------------------

export interface MirrorSync {
  readonly at: string;
  readonly listed: number;
  readonly fetched: readonly { readonly name: string; readonly version: string }[];
  readonly already: number;
  readonly refused: readonly { readonly name: string; readonly version: string; readonly why: string }[];
  readonly remaining: number;
}
export interface CatalogueMirror {
  readonly mirrorId: string;
  readonly url: string;
  readonly name: string;
  readonly withToken: boolean;
  readonly addedAt: string;
  readonly lastSync?: MirrorSync;
  readonly lastError?: { readonly at: string; readonly message: string };
}
export function parseMirrorSync(v: unknown, p = 'report'): MirrorSync {
  const o = obj(v, p);
  const item = (x: unknown, q: string) => {
    const r = obj(x, q);
    return { name: str(r['name'], `${q}.name`), version: str(r['version'], `${q}.version`) };
  };
  return {
    at: str(o['at'], `${p}.at`),
    listed: num(o['listed'] ?? 0, `${p}.listed`),
    fetched: arr(o['fetched'] ?? [], `${p}.fetched`).map((x, i) => item(x, `${p}.fetched[${i}]`)),
    already: num(o['already'] ?? 0, `${p}.already`),
    refused: arr(o['refused'] ?? [], `${p}.refused`).map((x, i) => ({
      ...item(x, `${p}.refused[${i}]`),
      why: str(obj(x, `${p}.refused[${i}]`)['why'] ?? '', 'why'),
    })),
    remaining: num(o['remaining'] ?? 0, `${p}.remaining`),
  };
}
function parseMirror(v: unknown, p: string): CatalogueMirror {
  const o = obj(v, p);
  const err = o['lastError'] !== undefined && o['lastError'] !== null ? obj(o['lastError'], `${p}.lastError`) : undefined;
  return {
    mirrorId: str(o['mirrorId'], `${p}.mirrorId`),
    url: str(o['url'], `${p}.url`),
    name: str(o['name'], `${p}.name`),
    withToken: o['withToken'] === true,
    addedAt: str(o['addedAt'] ?? '', `${p}.addedAt`),
    ...(o['lastSync'] !== undefined && o['lastSync'] !== null ? { lastSync: parseMirrorSync(o['lastSync'], `${p}.lastSync`) } : {}),
    ...(err !== undefined ? { lastError: { at: str(err['at'] ?? '', 'at'), message: str(err['message'] ?? '', 'message') } } : {}),
  };
}
export function parseMirrors(v: unknown): { readonly mirrors: readonly CatalogueMirror[]; readonly peers: readonly string[] } {
  const o = obj(v, 'body');
  return {
    mirrors: arr(o['mirrors'] ?? [], 'mirrors').map((m, i) => parseMirror(m, `mirrors[${i}]`)),
    peers: arr(o['peers'] ?? [], 'peers').map((x, i) => str(x, `peers[${i}]`)),
  };
}
export function parseMirrorMade(v: unknown): CatalogueMirror {
  return parseMirror(obj(v, 'body')['mirror'], 'mirror');
}

export interface ConformanceReport {
  readonly role: string;
  readonly target: string;
  readonly passed: boolean;
  readonly suite: string;
  readonly checks: readonly {
    readonly id: string;
    readonly requirement: string;
    readonly ok: boolean;
    readonly detail: string;
    readonly skipped?: string;
  }[];
}
export function parseConformance(v: unknown): ConformanceReport {
  const o = obj(obj(v, 'body')['report'], 'report');
  return {
    role: str(o['role'], 'role'),
    target: str(o['target'], 'target'),
    passed: o['passed'] === true,
    suite: str(o['suite'] ?? '', 'suite'),
    checks: arr(o['checks'] ?? [], 'checks').map((c, i) => {
      const x = obj(c, `checks[${i}]`);
      const skipped = optStr(x['skipped'], `checks[${i}].skipped`);
      return {
        id: str(x['id'], 'id'),
        requirement: str(x['requirement'] ?? '', 'requirement'),
        ok: x['ok'] === true,
        detail: str(x['detail'] ?? '', 'detail'),
        ...(skipped !== undefined ? { skipped } : {}),
      };
    }),
  };
}

// ---- M10: partner agreements ---------------------------------------------------------------------------------------------

export interface PartnerTerms {
  readonly commissionBps: number;
  readonly namespace: string;
  readonly startsAt: string;
  readonly endsAt: string;
}
export interface PartnerAgreement {
  readonly agreementId: string;
  readonly partner: string;
  readonly terms: PartnerTerms;
  readonly state: 'offered' | 'in_force' | 'ended';
  readonly signedBy: string | null;
  readonly createdAt: string;
  readonly endedAt?: string;
  readonly reason?: string;
  readonly xos: readonly string[];
}
function parsePartnerTerms(v: unknown, p: string): PartnerTerms {
  const o = obj(v, p);
  return {
    commissionBps: num(o['commissionBps'], `${p}.commissionBps`),
    namespace: str(o['namespace'], `${p}.namespace`),
    startsAt: str(o['startsAt'], `${p}.startsAt`),
    endsAt: str(o['endsAt'], `${p}.endsAt`),
  };
}
export function parsePartnerAgreement(v: unknown, p = 'agreement'): PartnerAgreement {
  const o = obj(v, p);
  const state = o['state'];
  const key = o['partnerKey'] !== undefined && o['partnerKey'] !== null ? obj(o['partnerKey'], `${p}.partnerKey`) : undefined;
  const endedAt = optStr(o['endedAt'], `${p}.endedAt`);
  const reason = optStr(o['reason'], `${p}.reason`);
  return {
    agreementId: str(o['agreementId'], `${p}.agreementId`),
    partner: str(obj(o['partner'] ?? {}, `${p}.partner`)['name'] ?? '', `${p}.partner.name`),
    terms: parsePartnerTerms(o['terms'], `${p}.terms`),
    state: state === 'in_force' || state === 'ended' ? state : 'offered',
    signedBy: key !== undefined && typeof key['signedBy'] === 'string' ? key['signedBy'] : null,
    createdAt: str(o['createdAt'] ?? '', `${p}.createdAt`),
    ...(endedAt !== undefined ? { endedAt } : {}),
    ...(reason !== undefined ? { reason } : {}),
    xos: arr(o['xos'] ?? [], `${p}.xos`).map((x, i) => str(x, `${p}.xos[${i}]`)),
  };
}
export function parsePartnerAgreements(v: unknown): PartnerAgreement[] {
  return arr(obj(v, 'body')['partners'] ?? [], 'partners').map((x, i) => parsePartnerAgreement(x, `partners[${i}]`));
}

/** A partner agreement this workspace signed. */
export interface SignedAgreement {
  readonly agreementId: string;
  readonly registryId: string;
  readonly catalogue: string;
  readonly terms: PartnerTerms;
  readonly grants: readonly string[];
  readonly signedBy: string;
  readonly acceptedAt: string;
}
function parseSigned(v: unknown, p: string): SignedAgreement {
  const o = obj(v, p);
  return {
    agreementId: str(o['agreementId'], `${p}.agreementId`),
    registryId: str(o['registryId'], `${p}.registryId`),
    catalogue: str(obj(o['catalogue'] ?? {}, `${p}.catalogue`)['name'] ?? '', `${p}.catalogue.name`),
    terms: parsePartnerTerms(o['terms'], `${p}.terms`),
    grants: arr(o['grants'] ?? [], `${p}.grants`).map((g, i) => str(g, `${p}.grants[${i}]`)),
    signedBy: str(o['signedBy'] ?? '', `${p}.signedBy`),
    acceptedAt: str(o['acceptedAt'] ?? '', `${p}.acceptedAt`),
  };
}
export function parseSignedAgreements(v: unknown): SignedAgreement[] {
  return arr(obj(v, 'body')['agreements'] ?? [], 'agreements').map((x, i) => parseSigned(x, `agreements[${i}]`));
}
export function parseAccepted(v: unknown): SignedAgreement {
  return parseSigned(obj(v, 'body')['agreement'], 'agreement');
}

export interface PartnerOverview {
  readonly state: 'offered' | 'in_force' | 'ended';
  readonly terms: PartnerTerms;
  readonly xos: readonly { readonly name: string; readonly license: XoLicense }[];
  readonly orders: readonly {
    readonly orderId: string;
    readonly name: string;
    readonly licensee: string;
    readonly amount: number;
    readonly currency: string;
    readonly status: OrderStatus;
    readonly createdAt: string;
  }[];
  readonly balances: readonly RoyaltyBalance[];
  readonly ledger: 'test' | 'live';
}
export function parsePartnerOverview(v: unknown): PartnerOverview {
  const o = obj(v, 'body');
  const a = parsePartnerAgreement(o['agreement'], 'agreement');
  return {
    state: a.state,
    terms: a.terms,
    xos: arr(o['xos'] ?? [], 'xos').map((x, i) => {
      const r = obj(x, `xos[${i}]`);
      return { name: str(r['name'], 'name'), license: parseXoLicense(r['license'], `xos[${i}].license`) };
    }),
    orders: arr(o['orders'] ?? [], 'orders').map((x, i) => {
      const r = obj(x, `orders[${i}]`);
      return {
        orderId: str(r['orderId'], 'orderId'),
        name: str(r['name'], 'name'),
        licensee: str(obj(r['licensee'] ?? {}, 'licensee')['name'] ?? '', 'licensee.name'),
        amount: num(r['amount'] ?? 0, 'amount'),
        currency: str(r['currency'] ?? '', 'currency'),
        status: statusOf(r['status']),
        createdAt: str(r['createdAt'] ?? '', 'createdAt'),
      };
    }),
    balances: arr(o['balances'] ?? [], 'balances').map((x, i) => {
      const b = obj(x, `balances[${i}]`);
      return {
        recipient: str(b['recipient'], 'recipient'),
        currency: str(b['currency'], 'currency'),
        earned: num(b['earned'], 'earned'),
        paidOut: num(b['paidOut'], 'paidOut'),
        owed: num(b['owed'], 'owed'),
      };
    }),
    ledger: o['ledger'] === 'test' ? 'test' : 'live',
  };
}

// ---- L6: trust lists ------------------------------------------------------------------------------------------------------

export type RevocationReason = 'retired' | 'compromised';

/** A signer a catalogue vouches for on its trust list. */
export interface VouchedSignerView {
  readonly keyId: string;
  readonly signerDid: string;
  readonly notBefore: string;
  readonly status: 'active' | 'revoked';
  /** In force now (active and past its start). Only the catalogue's own view says; a reader works it out. */
  readonly inForce: boolean;
  readonly revokedAt?: string;
  readonly revocation?: { readonly reason: RevocationReason; readonly comment?: string };
  readonly comment?: string;
}
function parseVouched(v: unknown, p: string, now: string): VouchedSignerView {
  const o = obj(v, p);
  const status = o['status'] === 'revoked' ? 'revoked' : 'active';
  const notBefore = str(o['notBefore'], `${p}.notBefore`);
  const rev = o['revocation'] === undefined || o['revocation'] === null ? undefined : obj(o['revocation'], `${p}.revocation`);
  const revokedAt = optStr(o['revokedAt'], `${p}.revokedAt`);
  const comment = optStr(o['comment'], `${p}.comment`);
  const revComment = rev === undefined ? undefined : optStr(rev['comment'], `${p}.revocation.comment`);
  return {
    keyId: str(o['keyId'], `${p}.keyId`),
    signerDid: str(o['signerDid'], `${p}.signerDid`),
    notBefore,
    status,
    inForce: typeof o['inForce'] === 'boolean' ? o['inForce'] : status === 'active' && notBefore <= now,
    ...(revokedAt !== undefined ? { revokedAt } : {}),
    ...(rev !== undefined
      ? {
          revocation: {
            reason: rev['reason'] === 'retired' ? ('retired' as const) : ('compromised' as const),
            ...(revComment !== undefined ? { comment: revComment } : {}),
          },
        }
      : {}),
    ...(comment !== undefined ? { comment } : {}),
  };
}

export interface CatalogueSigners {
  readonly sequence: number;
  readonly maxAgeHours: number;
  readonly delayHours: number;
  readonly signers: readonly VouchedSignerView[];
}
export function parseCatalogueSigners(v: unknown): CatalogueSigners {
  const o = obj(v, 'body');
  const now = new Date().toISOString();
  return {
    sequence: num(o['sequence'], 'sequence'),
    maxAgeHours: num(o['maxAgeHours'], 'maxAgeHours'),
    delayHours: typeof o['delayHours'] === 'number' ? o['delayHours'] : 72,
    signers: arr(o['signers'], 'signers').map((x, i) => parseVouched(x, `signers[${i}]`, now)),
  };
}
export function parseVouchedSigner(v: unknown): VouchedSignerView {
  return parseVouched(obj(v, 'body')['signer'], 'signer', new Date().toISOString());
}

/** A catalogue's trust list this workspace relies on. */
export interface TrustAnchorView {
  readonly anchorId: string;
  readonly registryId: string;
  readonly catalogue: { readonly id: string; readonly name: string };
  readonly sequence: number;
  readonly fetchedAt: string;
  readonly maxAgeHours: number;
  /** Not read again within `maxAgeHours`: its keys verify nothing until it is. */
  readonly stale: boolean;
  readonly signers: readonly VouchedSignerView[];
  readonly addedBy: string;
  readonly lastError?: { readonly at: string; readonly message: string };
}
function parseAnchor(v: unknown, p: string): TrustAnchorView {
  const o = obj(v, p);
  const cat = obj(o['catalogue'], `${p}.catalogue`);
  const now = new Date().toISOString();
  const err = o['lastError'] === undefined || o['lastError'] === null ? undefined : obj(o['lastError'], `${p}.lastError`);
  return {
    anchorId: str(o['anchorId'], `${p}.anchorId`),
    registryId: str(o['registryId'], `${p}.registryId`),
    catalogue: { id: str(cat['id'], `${p}.catalogue.id`), name: str(cat['name'], `${p}.catalogue.name`) },
    sequence: num(o['sequence'], `${p}.sequence`),
    fetchedAt: str(o['fetchedAt'], `${p}.fetchedAt`),
    maxAgeHours: num(o['maxAgeHours'], `${p}.maxAgeHours`),
    stale: bool(o['stale'], `${p}.stale`),
    signers: arr(o['signers'], `${p}.signers`).map((x, i) => parseVouched(x, `${p}.signers[${i}]`, now)),
    addedBy: str(o['addedBy'], `${p}.addedBy`),
    ...(err !== undefined
      ? { lastError: { at: str(err['at'], `${p}.lastError.at`), message: str(err['message'], `${p}.lastError.message`) } }
      : {}),
  };
}
export function parseTrustAnchors(v: unknown): TrustAnchorView[] {
  return arr(obj(v, 'body')['anchors'], 'anchors').map((x, i) => parseAnchor(x, `anchors[${i}]`));
}
export function parseTrustAnchor(v: unknown): TrustAnchorView {
  return parseAnchor(obj(v, 'body')['anchor'], 'anchor');
}
export interface TrustRefresh {
  readonly anchor: TrustAnchorView;
  readonly revoked: readonly { readonly keyId: string; readonly signerDid: string; readonly reason: string }[];
  readonly added: number;
}
export function parseTrustRefresh(v: unknown): TrustRefresh {
  const o = obj(v, 'body');
  return {
    anchor: parseAnchor(o['anchor'], 'anchor'),
    revoked: arr(o['revoked'], 'revoked').map((x, i) => {
      const r = obj(x, `revoked[${i}]`);
      return {
        keyId: str(r['keyId'], `revoked[${i}].keyId`),
        signerDid: str(r['signerDid'], `revoked[${i}].signerDid`),
        reason: str(r['reason'], `revoked[${i}].reason`),
      };
    }),
    added: num(o['added'], 'added'),
  };
}
