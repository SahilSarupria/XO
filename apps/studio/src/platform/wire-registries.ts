/**
 * X4 — hosted XO registries: an organisation's own catalogue on this server (its visibility and tokens), and a workspace's
 * connections to catalogues on other servers (what they hold, bringing XOs in, publishing, updates).
 */
import { formatMoney } from '../domain/locale';
import { arr, bool, num, obj, optStr, str } from './wire';

export interface RegistryToken {
  readonly tokenId: string;
  readonly scope: 'read' | 'publish';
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
    scope: scope === 'publish' ? 'publish' : 'read',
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
  readonly addedAt: string;
}
function parseRegistry(v: unknown, p: string): HostedRegistry {
  const o = obj(v, p);
  return {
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
