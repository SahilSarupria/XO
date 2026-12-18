import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import { readJson } from '../session/fs-util.js';
import { assertTrustedUrl } from '../oidc/config.js';

/**
 * Single sign-on: a company's own identity provider (Okta, Entra ID, Google Workspace, Keycloak, ADFS, ...). An operator registers
 * one CONNECTION per company in `<XO_API_SIGNIN_DIR>/sso-connections.json` (`scripts/manage-sso.ts`): which email domains it
 * serves and who the provider is. A person types a work address; its domain picks the connection. Two protocols:
 *
 *  - OpenID Connect (`protocol: "oidc"`, the default): the provider's endpoints, a client id, and the NAME of the environment
 *    variable holding the client secret (the secret itself is never written to disk). The identity is `(connection issuer, sub)`.
 *  - SAML 2.0 (`protocol: "saml"`, S8): the provider's entity id, its single sign-on URL (HTTP-Redirect binding) and the
 *    certificates its assertions are signed with (more than one while the provider rotates them). No secret is involved. The
 *    identity is `(saml:<idp entity id>, NameID)`; `auth/signin/saml.ts` checks the assertion.
 *
 * Either way, the address the provider asserts must belong to one of the connection's domains, so one company's provider can never
 * sign anyone in as another company's person.
 */
interface SsoConnectionBase {
  readonly id: string;
  readonly name?: string;
  /** Lowercase email domains this connection serves, e.g. `lawfirm.com`. */
  readonly domains: readonly string[];
  /** When true, a first sign-in through this connection creates the person's account; otherwise it needs an existing binding. */
  readonly autoProvision?: boolean;
}

export interface OidcSsoConnection extends SsoConnectionBase {
  readonly protocol: 'oidc';
  readonly issuer: string;
  readonly clientId: string;
  /** Name of the environment variable holding the client secret (never the secret). */
  readonly clientSecretEnv: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri?: string;
  readonly scopes?: string;
}

export interface SamlSsoConnection extends SsoConnectionBase {
  readonly protocol: 'saml';
  /** The identity provider's entity id (the `Issuer` of its responses). */
  readonly idpEntityId: string;
  /** Where the browser is sent with the sign-in request (HTTP-Redirect binding). */
  readonly idpSsoUrl: string;
  /** PEM certificates the provider signs assertions with (1 to 4, so a rotation can overlap). */
  readonly idpCertificates: readonly string[];
  /** The attribute carrying the address, when it is not the NameID or one of the usual names (`email`, `mail`, the claims URIs). */
  readonly emailAttribute?: string;
}

export type SsoConnection = OidcSsoConnection | SamlSsoConnection;

export const SSO_FILE = 'sso-connections.json';
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;
const PEM = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** Throws a CONFIG_INVALID_VALUE describing the first problem; used on load and by the operator script. */
export function checkConnection(c: unknown, where = 'connection'): SsoConnection {
  const bad = (why: string): XoError => new XoError(ErrorCode.CONFIG_INVALID_VALUE, `invalid single sign-on ${where}: ${why}`);
  if (typeof c !== 'object' || c === null) throw bad('not an object');
  const o = c as Record<string, unknown>;
  const str = (k: string, max = 2048): string => {
    const v = o[k];
    if (typeof v !== 'string' || v.trim() === '' || v.length > max) throw bad(`"${k}" must be a non-empty string`);
    return v.trim();
  };
  const id = str('id');
  if (!ID.test(id)) throw bad('"id" must be lowercase letters, digits and dashes');
  const domains = o['domains'];
  if (!Array.isArray(domains) || domains.length === 0 || domains.length > 50) throw bad('"domains" must list 1 to 50 domains');
  const ds = domains.map((d) => (typeof d === 'string' ? d.trim().toLowerCase() : ''));
  for (const d of ds) if (!DOMAIN.test(d)) throw bad(`"${String(d).slice(0, 80)}" is not a domain`);
  const base = {
    id,
    ...(typeof o['name'] === 'string' && o['name'].trim() !== '' ? { name: o['name'].trim().slice(0, 120) } : {}),
    domains: [...new Set(ds)],
    ...(o['autoProvision'] === true ? { autoProvision: true } : {}),
  };
  const protocol = o['protocol'] ?? 'oidc';
  if (protocol === 'saml') {
    const idpEntityId = str('idpEntityId', 1024);
    const idpSsoUrl = str('idpSsoUrl');
    assertTrustedUrl(`${where} idpSsoUrl`, idpSsoUrl);
    const raw = o['idpCertificates'];
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4) throw bad('"idpCertificates" must list 1 to 4 PEM certificates');
    const idpCertificates = raw.map((pem, i) => {
      const found = typeof pem === 'string' && pem.length <= 16_384 ? (pem.match(PEM) ?? []) : [];
      if (found.length !== 1) throw bad(`idpCertificates[${i}] must be one PEM certificate`);
      try {
        const cert = new X509Certificate(found[0]!);
        if (Date.parse(cert.validTo) < Date.now()) throw bad(`idpCertificates[${i}] expired on ${cert.validTo}`);
      } catch (e) {
        if (e instanceof XoError) throw e;
        throw bad(`idpCertificates[${i}] is not a certificate`);
      }
      return found[0]!;
    });
    let emailAttribute: string | undefined;
    if (o['emailAttribute'] !== undefined) emailAttribute = str('emailAttribute', 512);
    return {
      ...base,
      protocol: 'saml',
      idpEntityId,
      idpSsoUrl,
      idpCertificates,
      ...(emailAttribute !== undefined ? { emailAttribute } : {}),
    };
  }
  if (protocol !== 'oidc') throw bad('"protocol" must be "oidc" or "saml"');
  const secretEnv = str('clientSecretEnv');
  if (!ENV_NAME.test(secretEnv) || secretEnv.startsWith('XO_'))
    throw bad('"clientSecretEnv" must name an environment variable that does not start with XO_');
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
    ...base,
    protocol: 'oidc',
    issuer,
    clientId: str('clientId'),
    clientSecretEnv: secretEnv,
    authorizationEndpoint,
    tokenEndpoint,
    ...(jwksUri !== undefined ? { jwksUri } : {}),
    ...(typeof o['scopes'] === 'string' && o['scopes'].trim() !== '' ? { scopes: o['scopes'].trim() } : {}),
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
