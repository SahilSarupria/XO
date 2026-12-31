/**
 * X4 — hosted XO registries: an organisation's own catalogue on this server (its visibility and tokens), and a workspace's
 * connections to catalogues on other servers (what they hold, bringing XOs in, publishing, updates).
 */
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
