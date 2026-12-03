#!/usr/bin/env node
/**
 * Signing keys for the Studio "Sign in with a signing key" method: register, list, revoke. An operator tool for the
 * same reason `manage-oidc-bindings.ts` is: whoever can run it already has filesystem access to the server's data.
 * A registered Ed25519 public key signs in as the principal named by `--identity`; the private key never reaches XO.
 *
 * Usage:
 *   node --import tsx scripts/manage-signing-keys.ts add    --identity <principalId> (--public-key <base64url raw> | --pem-file <spki.pem>) [--label <text>] [--dir <dir>]
 *   node --import tsx scripts/manage-signing-keys.ts list   [--identity <principalId>] [--dir <dir>]
 *   node --import tsx scripts/manage-signing-keys.ts revoke --identity <principalId> --fingerprint <hex> [--dir <dir>]
 *
 * `--dir` defaults to `XO_API_SIGNIN_DIR`, else `.xo-data/signin`; the bindings directory is `XO_API_OIDC_BINDINGS_DIR`,
 * else `.xo-data/oidc-bindings` (pass the directories the running server uses).
 */
import { readFile } from 'node:fs/promises';
import { FsIdentityBindingStore } from '../src/auth/oidc/fs-binding-store.js';
import { FsSigningKeyStore, SigningKeyService } from '../src/auth/signin/signing-keys.js';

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

const show = (v: string): string => JSON.stringify(v);

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const store = new FsSigningKeyStore(flags['dir'] ?? process.env['XO_API_SIGNIN_DIR'] ?? '.xo-data/signin');
  const bindings = new FsIdentityBindingStore(process.env['XO_API_OIDC_BINDINGS_DIR'] ?? '.xo-data/oidc-bindings');
  // Registration and revocation use only the store and the bindings; sign-in dependencies are not needed here.
  const service = new SigningKeyService({ store, bindings } as never);
  const identity = flags['identity'];

  if (command === 'add') {
    if (identity === undefined) throw new Error('--identity is required');
    const pem = flags['pem-file'] !== undefined ? await readFile(flags['pem-file'], 'utf8') : undefined;
    if (pem === undefined && flags['public-key'] === undefined) throw new Error('give --public-key or --pem-file');
    const r = await service.register(identity, {
      ...(pem !== undefined ? { publicKeyPem: pem } : { publicKey: flags['public-key'] }),
      label: flags['label'] ?? '',
    });
    console.log(`registered ${r.fingerprint} for ${show(identity)}`);
  } else if (command === 'list') {
    for (const k of await store.list()) {
      if (identity !== undefined && k.identityId !== identity) continue;
      console.log(`${k.fingerprint}  ${show(k.identityId)}  ${show(k.label)}  ${k.createdAt}${k.revokedAt !== undefined ? `  revoked ${k.revokedAt}` : ''}`);
    }
  } else if (command === 'revoke') {
    if (identity === undefined || flags['fingerprint'] === undefined) throw new Error('--identity and --fingerprint are required');
    await service.revoke(identity, flags['fingerprint']);
    console.log(`revoked ${flags['fingerprint']}`);
  } else {
    throw new Error('usage: manage-signing-keys.ts add|list|revoke (see the header of this file)');
  }
}

main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
