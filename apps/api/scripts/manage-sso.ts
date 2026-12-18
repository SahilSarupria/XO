#!/usr/bin/env node
/**
 * Single sign-on connections (one identity provider per company) for the Studio "Single sign-on" method.
 * An operator tool, like `manage-oidc-bindings.ts`. For OpenID Connect the client secret is never stored: `--secret-env` names
 * the environment variable the API reads it from. SAML 2.0 (S8) needs no secret: the provider's entity id, sign-in URL and the
 * certificate(s) it signs with. Give the provider this connection's metadata: `GET <api>/auth/saml/<id>/metadata`.
 *
 * Usage:
 *   node --import tsx scripts/manage-sso.ts add --id <slug> --domains a.com,b.com --issuer <url> --client-id <id> --secret-env <ENV_NAME> \
 *        --authorization-endpoint <url> --token-endpoint <url> [--jwks-uri <url>] [--scopes "openid email"] [--name <text>] [--auto-provision true] [--dir <dir>]
 *   node --import tsx scripts/manage-sso.ts add-saml --id <slug> --domains a.com,b.com --entity-id <idp entity id> --sso-url <url> \
 *        --cert-files idp.pem[,next.pem] [--email-attribute <name>] [--name <text>] [--auto-provision true] [--dir <dir>]
 *   node --import tsx scripts/manage-sso.ts list   [--dir <dir>]
 *   node --import tsx scripts/manage-sso.ts remove --id <slug> [--dir <dir>]
 *
 * `--dir` defaults to `XO_API_SIGNIN_DIR`, else `.xo-data/signin`. Changes take effect without a restart.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SSO_FILE, checkConnection, type SsoConnection } from '../src/auth/signin/sso.js';

function parseFlags(args: readonly string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined || !arg.startsWith('--')) throw new Error(`unexpected argument "${arg ?? ''}"`);
    const value = args[i + 1];
    if (value === undefined) throw new Error(`flag ${arg} requires a value`);
    flags[arg.slice(2)] = value;
    i++;
  }
  return flags;
}

async function load(file: string): Promise<SsoConnection[]> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  const raw = JSON.parse(text) as { connections?: unknown[] };
  return (raw.connections ?? []).map((c, i) => checkConnection(c, `entry ${i}`));
}

async function save(dir: string, file: string, connections: readonly SsoConnection[]): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify({ connections }, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, file);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest);
  const dir = f['dir'] ?? process.env['XO_API_SIGNIN_DIR'] ?? '.xo-data/signin';
  const file = join(dir, SSO_FILE);
  const all = await load(file);

  if (command === 'add') {
    const c = checkConnection({
      id: f['id'],
      name: f['name'],
      domains: (f['domains'] ?? '').split(',').map((d) => d.trim()),
      issuer: f['issuer'],
      clientId: f['client-id'],
      clientSecretEnv: f['secret-env'],
      authorizationEndpoint: f['authorization-endpoint'],
      tokenEndpoint: f['token-endpoint'],
      jwksUri: f['jwks-uri'],
      scopes: f['scopes'],
      autoProvision: f['auto-provision'] === 'true',
    });
    const taken = all.find((x) => x.id !== c.id && x.domains.some((d) => c.domains.includes(d)));
    if (taken !== undefined) throw new Error(`a domain is already served by connection "${taken.id}"`);
    await save(dir, file, [...all.filter((x) => x.id !== c.id), c]);
    console.log(`saved connection ${c.id} for ${c.domains.join(', ')}`);
    if (c.protocol === 'oidc' && process.env[c.clientSecretEnv] === undefined)
      console.log(`note: ${c.clientSecretEnv} is not set in this shell; the API process needs it.`);
  } else if (command === 'add-saml') {
    const certs = await Promise.all(
      (f['cert-files'] ?? '')
        .split(',')
        .filter((p) => p.trim() !== '')
        .map((p) => readFile(p.trim(), 'utf8')),
    );
    const c = checkConnection({
      id: f['id'],
      name: f['name'],
      protocol: 'saml',
      domains: (f['domains'] ?? '').split(',').map((d) => d.trim()),
      idpEntityId: f['entity-id'],
      idpSsoUrl: f['sso-url'],
      idpCertificates: certs,
      ...(f['email-attribute'] !== undefined ? { emailAttribute: f['email-attribute'] } : {}),
      autoProvision: f['auto-provision'] === 'true',
    });
    const taken = all.find((x) => x.id !== c.id && x.domains.some((d) => c.domains.includes(d)));
    if (taken !== undefined) throw new Error(`a domain is already served by connection "${taken.id}"`);
    await save(dir, file, [...all.filter((x) => x.id !== c.id), c]);
    console.log(`saved SAML connection ${c.id} for ${c.domains.join(', ')}`);
    console.log(
      `give the identity provider: <api>/auth/saml/${c.id}/metadata (entity id <api>/auth/saml/${c.id}, ACS <api>/auth/saml/${c.id}/acs)`,
    );
  } else if (command === 'list') {
    for (const c of all)
      console.log(
        c.protocol === 'saml'
          ? `${c.id}  ${c.domains.join(',')}  SAML ${c.idpEntityId}  ${c.idpCertificates.length} certificate(s)`
          : `${c.id}  ${c.domains.join(',')}  ${c.issuer}  secret from ${c.clientSecretEnv}`,
      );
  } else if (command === 'remove') {
    if (f['id'] === undefined) throw new Error('--id is required');
    if (!all.some((x) => x.id === f['id'])) throw new Error('no such connection');
    await save(
      dir,
      file,
      all.filter((x) => x.id !== f['id']),
    );
    console.log(`removed ${f['id']}`);
  } else {
    throw new Error('usage: manage-sso.ts add|add-saml|list|remove (see the header of this file)');
  }
}

main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
