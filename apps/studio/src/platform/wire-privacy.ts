/**
 * A workspace's privacy and lifecycle (ADR 0037, ADR 0042, ADR 0036, S12): what it protects before a hosted model sees anything,
 * how long it keeps what, who XO may email, and the accounts it is connected with. Parsers check the API's shapes.
 */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';

export const KNOWN_VALUE_KINDS = ['name', 'organization', 'email', 'phone', 'identifier', 'address', 'other'] as const;
export type KnownValueKind = (typeof KNOWN_VALUE_KINDS)[number];

export interface DataProtectionView {
  readonly revision: number;
  readonly values: readonly { readonly value: string; readonly kind: KnownValueKind }[];
  readonly protectColumns: readonly string[];
  readonly ignoreColumns: readonly string[];
  readonly updatedAt?: string;
  /** What the workspace's spreadsheets contribute: headers and counts, never values. */
  readonly dictionary: {
    readonly knownValues: number;
    readonly truncated: boolean;
    readonly columns: readonly {
      readonly sourceId: string;
      readonly recordSet: string;
      readonly header: string;
      readonly kind: string;
      readonly values: number;
    }[];
    readonly unreadableSources: readonly string[];
  };
}
const settingsOf = (s: Record<string, unknown>, path: string) => {
  const updatedAt = optStr(s['updatedAt'], `${path}.updatedAt`);
  return {
    revision: num(s['revision'], `${path}.revision`),
    values: arr(s['values'] ?? [], `${path}.values`).map((x, i) => {
      const v = obj(x, `${path}.values[${i}]`);
      return { value: str(v['value'], `${path}.values[${i}].value`), kind: str(v['kind'], `${path}.values[${i}].kind`) as KnownValueKind };
    }),
    protectColumns: strArr(s['protectColumns'] ?? [], `${path}.protectColumns`),
    ignoreColumns: strArr(s['ignoreColumns'] ?? [], `${path}.ignoreColumns`),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
};
export function parseDataProtection(v: unknown): DataProtectionView {
  const o = obj(v, 'body');
  const d = obj(o['dictionary'], 'dictionary');
  return {
    ...settingsOf(obj(o['settings'], 'settings'), 'settings'),
    dictionary: {
      knownValues: num(d['knownValues'], 'dictionary.knownValues'),
      truncated: bool(d['truncated'], 'dictionary.truncated'),
      columns: arr(d['columns'], 'dictionary.columns').map((x, i) => {
        const c = obj(x, `dictionary.columns[${i}]`);
        return {
          sourceId: str(c['sourceId'], `dictionary.columns[${i}].sourceId`),
          recordSet: str(c['recordSet'], `dictionary.columns[${i}].recordSet`),
          header: str(c['header'], `dictionary.columns[${i}].header`),
          kind: str(c['kind'], `dictionary.columns[${i}].kind`),
          values: num(c['values'], `dictionary.columns[${i}].values`),
        };
      }),
      unreadableSources: strArr(d['unreadableSources'] ?? [], 'dictionary.unreadableSources'),
    },
  };
}
export function parseDataProtectionSaved(v: unknown): { revision: number } {
  return { revision: num(obj(obj(v, 'body')['settings'], 'settings')['revision'], 'settings.revision') };
}
export interface ProtectionScan {
  readonly blocked: boolean;
  readonly hits: readonly { readonly entity: string; readonly detector: string; readonly start: number; readonly end: number }[];
  /** The text as a hosted model would be allowed to see it: each protected value replaced by its kind. */
  readonly masked: string;
}
export function parseProtectionScan(v: unknown): ProtectionScan {
  const o = obj(v, 'body');
  return {
    blocked: bool(o['blocked'], 'blocked'),
    hits: arr(o['hits'], 'hits').map((x, i) => {
      const h = obj(x, `hits[${i}]`);
      return {
        entity: str(h['entity'], `hits[${i}].entity`),
        detector: str(h['detector'], `hits[${i}].detector`),
        start: num(h['start'], `hits[${i}].start`),
        end: num(h['end'], `hits[${i}].end`),
      };
    }),
    masked: str(o['masked'], 'masked'),
  };
}

export const RETENTION_CATEGORIES = ['runs', 'previews', 'conversations'] as const;
export type RetentionCategory = (typeof RETENTION_CATEGORIES)[number];
type Days = Readonly<Record<RetentionCategory, number>>;
const daysOf = (v: unknown, path: string, partial = false): Partial<Record<RetentionCategory, number>> => {
  const o = obj(v, path);
  const out: Partial<Record<RetentionCategory, number>> = {};
  for (const c of RETENTION_CATEGORIES) if (o[c] !== undefined || !partial) out[c] = num(o[c], `${path}.${c}`);
  return out;
};
export interface SweepReport {
  readonly at: string;
  readonly dryRun: boolean;
  readonly removed: Readonly<Record<RetentionCategory, { readonly items: number; readonly files: number }>>;
  readonly keptUnfinished: number;
}
const sweepOf = (v: unknown, path: string): SweepReport => {
  const s = obj(v, path);
  const r = obj(s['removed'], `${path}.removed`);
  return {
    at: str(s['at'], `${path}.at`),
    dryRun: bool(s['dryRun'], `${path}.dryRun`),
    removed: Object.fromEntries(
      RETENTION_CATEGORIES.map((c) => {
        const x = obj(r[c] ?? { items: 0, files: 0 }, `${path}.removed.${c}`);
        return [c, { items: num(x['items'], `${path}.removed.${c}.items`), files: num(x['files'], `${path}.removed.${c}.files`) }];
      }),
    ) as SweepReport['removed'],
    keptUnfinished: num(s['keptUnfinished'] ?? 0, `${path}.keptUnfinished`),
  };
};
export interface RetentionView {
  readonly instance: { readonly defaults: Days; readonly maxDays: number };
  readonly workspace: Partial<Record<RetentionCategory, number>>;
  readonly effective: Days;
  readonly kept: Readonly<Record<string, string>>;
  readonly lastSweep: SweepReport | null;
}
export function parseRetention(v: unknown): RetentionView {
  const o = obj(v, 'body');
  const i = obj(o['instance'], 'instance');
  const kept = obj(o['kept'] ?? {}, 'kept');
  return {
    instance: { defaults: daysOf(i['defaults'], 'instance.defaults') as Days, maxDays: num(i['maxDays'], 'instance.maxDays') },
    workspace: daysOf(o['workspace'] ?? {}, 'workspace', true),
    effective: daysOf(o['effective'], 'effective') as Days,
    kept: Object.fromEntries(Object.entries(kept).map(([k, x]) => [k, str(x, `kept.${k}`)])),
    lastSweep: o['lastSweep'] === null || o['lastSweep'] === undefined ? null : sweepOf(o['lastSweep'], 'lastSweep'),
  };
}
export function parseSweep(v: unknown): SweepReport {
  return sweepOf(obj(v, 'body')['report'], 'report');
}

export interface RecipientRulesView {
  readonly revision: number;
  readonly addresses: readonly string[];
  readonly domains: readonly string[];
  readonly updatedAt?: string;
}
export function parseRecipientRules(v: unknown): RecipientRulesView {
  const o = obj(v, 'body');
  const updatedAt = optStr(o['updatedAt'], 'updatedAt');
  return {
    revision: num(o['revision'], 'revision'),
    addresses: strArr(o['addresses'] ?? [], 'addresses'),
    domains: strArr(o['domains'] ?? [], 'domains'),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

/** A connected account (ADR 0036): which provider and account, what it may do, its state. Never a secret. */
export interface ConnectedAccount {
  readonly credentialId: string;
  readonly kind: string;
  readonly provider: string;
  readonly capabilities: readonly string[];
  readonly scopes: readonly string[];
  readonly accountLabel?: string;
  readonly username?: string;
  readonly host?: string;
  readonly state: string;
  readonly createdAt: string;
  readonly createdBy?: string;
  readonly accessExpiresAt?: string;
  readonly endedAt?: string;
  readonly endedReason?: string;
}
export function parseConnectedAccount(v: unknown, path = 'credential'): ConnectedAccount {
  const c = obj(v, path);
  const opt = (k: string) => optStr(c[k], `${path}.${k}`);
  const by = c['createdBy'];
  const createdBy =
    typeof by === 'object' && by !== null ? optStr((by as Record<string, unknown>)['id'], `${path}.createdBy.id`) : undefined;
  const fields = {
    accountLabel: opt('accountLabel'),
    username: opt('username'),
    host: opt('host'),
    accessExpiresAt: opt('accessExpiresAt'),
    endedAt: opt('endedAt'),
    endedReason: opt('endedReason'),
  };
  return {
    credentialId: str(c['credentialId'], `${path}.credentialId`),
    kind: str(c['kind'], `${path}.kind`),
    provider: str(c['provider'], `${path}.provider`),
    capabilities: strArr(c['capabilities'] ?? [], `${path}.capabilities`),
    scopes: strArr(c['scopes'] ?? [], `${path}.scopes`),
    state: str(c['state'], `${path}.state`),
    createdAt: str(c['createdAt'], `${path}.createdAt`),
    ...(createdBy !== undefined ? { createdBy } : {}),
    ...Object.fromEntries(Object.entries(fields).filter(([, x]) => x !== undefined)),
  };
}
export function parseConnectedAccounts(v: unknown): ConnectedAccount[] {
  return arr(obj(v, 'body')['credentials'], 'credentials').map((x, i) => parseConnectedAccount(x, `credentials[${i}]`));
}
export function parseRevokedAccount(v: unknown): { account: ConnectedAccount; providerRevocation: string } {
  const o = obj(v, 'body');
  const p = o['providerRevocation'];
  return {
    account: parseConnectedAccount(o['credential']),
    providerRevocation:
      typeof p === 'string'
        ? p
        : typeof p === 'object' && p !== null
          ? str((p as Record<string, unknown>)['outcome'] ?? 'unknown', 'providerRevocation.outcome')
          : 'none',
  };
}

/** UW-9: exactly which permissions XO asks a provider for, per capability, before a person allows them. */
export interface OAuthProviderScopes {
  readonly provider: string;
  readonly displayName: string;
  readonly configured: boolean;
  readonly providerRevocation: boolean;
  readonly capabilities: readonly { readonly capability: string; readonly scopes: readonly string[] }[];
}
export function parseOAuthProviders(v: unknown): OAuthProviderScopes[] {
  return arr(obj(v, 'body')['oauth'] ?? [], 'oauth').map((x, i) => {
    const p = obj(x, `oauth[${i}]`);
    return {
      provider: str(p['provider'], 'provider'),
      displayName: str(p['displayName'] ?? p['provider'], 'displayName'),
      configured: p['configured'] === true,
      providerRevocation: p['providerRevocation'] === true,
      capabilities: arr(p['capabilities'] ?? [], 'capabilities').map((y, j) => {
        const c = obj(y, `capabilities[${j}]`);
        return { capability: str(c['capability'], 'capability'), scopes: strArr(c['scopes'] ?? [], 'scopes') };
      }),
    };
  });
}
