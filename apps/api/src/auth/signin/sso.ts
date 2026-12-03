import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import { readJson } from '../session/fs-util.js';
import { assertTrustedUrl } from '../oidc/config.js';

/**
 * Single sign-on: a company's own OpenID Connect identity provider (Okta, Entra ID, Google Workspace, Keycloak, ...). An
 * operator registers one CONNECTION per company in `<XO_API_SIGNIN_DIR>/sso-connections.json` (`scripts/manage-sso.ts`):
 * which email domains it serves, who the provider is, and the NAME of the environment variable holding its client secret (the
 * secret itself is never written to disk). A person types a work address; its domain picks the connection.
 *
 * The identity is `(connection issuer, sub)`. The address the provider asserts must belong to one of the connection's domains, so
 * one company's provider can never sign anyone in as another company's person.
 */
export interface SsoConnection {
  readonly id: string;
  readonly name?: string;
  /** Lowercase email domains this connection serves, e.g. `lawfirm.com`. */
  readonly domains: readonly string[];
  readonly issuer: string;
  readonly clientId: string;
  /** Name of the environment variable holding the client secret (never the secret). */
  readonly clientSecretEnv: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri?: string;
  readonly scopes?: string;
  /** When true, a first sign-in through this connection creates the person's account; otherwise it needs an existing binding. */
  readonly autoProvision?: boolean;
}

export const SSO_FILE = 'sso-connections.json';
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;

/** Throws a CONFIG_INVALID_VALUE describing the first problem; used on load and by the operator script. */
export function checkConnection(c: unknown, where = 'connection'): SsoConnection {
  const bad = (why: string): XoError => new XoError(ErrorCode.CONFIG_INVALID_VALUE, `invalid single sign-on ${where}: ${why}`);
  if (typeof c !== 'object' || c === null) throw bad('not an object');
  const o = c as Record<string, unknown>;
  const str = (k: string): string => {
    const v = o[k];
    if (typeof v !== 'string' || v.trim() === '' || v.length > 2048) throw bad(`"${k}" must be a non-empty string`);
    return v.trim();
  };
  const id = str('id');
  if (!ID.test(id)) throw bad('"id" must be lowercase letters, digits and dashes');
  const domains = o['domains'];
  if (!Array.isArray(domains) || domains.length === 0 || domains.length > 50) throw bad('"domains" must list 1 to 50 domains');
  const ds = domains.map((d) => (typeof d === 'string' ? d.trim().toLowerCase() : ''));
  for (const d of ds) if (!DOMAIN.test(d)) throw bad(`"${String(d).slice(0, 80)}" is not a domain`);
  const secretEnv = str('clientSecretEnv');
  if (!ENV_NAME.test(secretEnv) || secretEnv.startsWith('XO_')) throw bad('"clientSecretEnv" must name an environment variable that does not start with XO_');
  const issuer = str('issuer');
  const authorizationEndpoint = str('authorizationEndpoint');
  const tokenEndpoint = str('tokenEndpoint');
  assertTrustedUrl(`${where} issuer`, issuer);
  assertTrustedUrl(`${where} authorizationEndpoint`, authorizationEndpoint);
  assertTrustedUrl(`${where} tokenEndpoint`, tokenEndpoint);
  let jwksUri: string | undefined;
  if (o['jwksUri'] !== undefined) {
    jwksUri = str('jwksUri');
    assertTrustedUrl(`${where} jwksUri`, jwksUri);
  }
  return {
    id,
    ...(typeof o['name'] === 'string' && o['name'].trim() !== '' ? { name: o['name'].trim().slice(0, 120) } : {}),
    domains: [...new Set(ds)],
    issuer,
    clientId: str('clientId'),
    clientSecretEnv: secretEnv,
    authorizationEndpoint,
    tokenEndpoint,
    ...(jwksUri !== undefined ? { jwksUri } : {}),
    ...(typeof o['scopes'] === 'string' && o['scopes'].trim() !== '' ? { scopes: o['scopes'].trim() } : {}),
    ...(o['autoProvision'] === true ? { autoProvision: true } : {}),
  };
}

export class SsoRegistry {
  private readonly file: string;
  constructor(dir: string) {
    this.file = join(dir, SSO_FILE);
  }

  /** Read on every call: connections are few, and an operator's change takes effect without a restart. A bad file or entry yields none. */
  async list(): Promise<readonly SsoConnection[]> {
    const raw = await readJson<{ connections?: unknown }>(this.file).catch(() => undefined);
    if (raw === undefined || !Array.isArray(raw.connections)) return [];
    const out: SsoConnection[] = [];
    for (const c of raw.connections) {
      try {
        out.push(checkConnection(c));
      } catch {
        /* an invalid entry is ignored here; the operator script reports it */
      }
    }
    return out;
  }

  async forEmail(email: string): Promise<SsoConnection | undefined> {
    const at = email.lastIndexOf('@');
    if (at < 1) return undefined;
    const domain = email.slice(at + 1).toLowerCase();
    return (await this.list()).find((c) => c.domains.includes(domain));
  }

  async get(id: string): Promise<SsoConnection | undefined> {
    return (await this.list()).find((c) => c.id === id);
  }
}
