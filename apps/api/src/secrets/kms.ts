/**
 * S11 — the instance key that seals every connection secret lives in a key management service.
 *
 * With `XO_KMS=vault-transit`, the instance's 32-byte key (the root of every sealed connection secret: OAuth tokens, mailbox
 * passwords, integration keys, webhook and subscription secrets, the token vault, encryption at rest) is kept only wrapped
 * (`XO_CREDENTIALS_KEY_WRAPPED`, a Vault Transit ciphertext such as `vault:v3:…`). At start the instance asks the KMS to unwrap it;
 * the plain key lives in the process's memory only, never on disk or in the environment. Every unwrap is a decrypt the KMS records
 * in its own audit log, with the token that asked.
 *
 * Rotation without downtime: rotate the Transit key (`vault write -f transit/keys/<key>/rotate`), then rewrap the ciphertext
 * (`node --import tsx scripts/kms.ts rewrap`, or Vault's own rewrap) and roll the new ciphertext out; old and new ciphertexts both
 * unwrap to the same instance key, so instances on either keep working while they restart one by one. Nothing sealed with the
 * instance key is re-encrypted. Retiring the old Transit key version (`min_decryption_version`) then makes the old ciphertext useless.
 */
export interface KmsConfig {
  readonly kind: 'vault-transit';
  readonly url: string;
  readonly token: string;
  readonly key: string;
}

export type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}>;

const KEY = /^[A-Za-z0-9_.-]{1,128}$/;

export function kmsConfig(env: Readonly<Record<string, string | undefined>>): KmsConfig | undefined {
  const kind = (env['XO_KMS'] ?? '').trim();
  if (kind === '' || kind === 'none') return undefined;
  if (kind !== 'vault-transit') throw new Error(`XO_KMS must be vault-transit or none, not "${kind}"`);
  const url = (env['XO_KMS_URL'] ?? '').trim().replace(/\/+$/, '');
  const token = (env['XO_KMS_TOKEN'] ?? '').trim();
  const key = (env['XO_KMS_KEY'] ?? '').trim();
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url))
    throw new Error('XO_KMS_URL must be an https address (plain http only on this machine)');
  if (token === '') throw new Error('XO_KMS_TOKEN is needed with XO_KMS');
  if (!KEY.test(key)) throw new Error('XO_KMS_KEY names the Transit key');
  return { kind: 'vault-transit', url, token, key };
}

async function transit(
  cfg: KmsConfig,
  op: 'encrypt' | 'decrypt' | 'rewrap',
  body: Record<string, string>,
  f: Fetch,
): Promise<Record<string, unknown>> {
  const res = await f(`${cfg.url}/v1/transit/${op}/${encodeURIComponent(cfg.key)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vault-token': cfg.token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`the key management service refused to ${op} (HTTP ${res.status})`);
  const data = ((await res.json()) as { data?: Record<string, unknown> }).data;
  if (data === undefined) throw new Error(`the key management service's ${op} answer has no data`);
  return data;
}

const fetchOf = (): Fetch => (url, init) => fetch(url, init) as ReturnType<Fetch>;

/** The instance key, unwrapped by the KMS. Throws (the instance does not start) when it cannot be. */
export async function unwrapInstanceKey(cfg: KmsConfig, wrapped: string, f: Fetch = fetchOf()): Promise<Buffer> {
  if (!/^vault:v\d+:[A-Za-z0-9+/=]+$/.test(wrapped.trim()))
    throw new Error('XO_CREDENTIALS_KEY_WRAPPED is a Transit ciphertext (vault:vN:…)');
  const data = await transit(cfg, 'decrypt', { ciphertext: wrapped.trim() }, f);
  const key = Buffer.from(String(data['plaintext'] ?? ''), 'base64');
  if (key.length !== 32) throw new Error('the key the KMS unwrapped is not 32 bytes');
  return key;
}

/** Wraps an instance key (first setup, or moving an existing XO_CREDENTIALS_KEY into the KMS). */
export async function wrapInstanceKey(cfg: KmsConfig, key: Buffer, f: Fetch = fetchOf()): Promise<string> {
  if (key.length !== 32) throw new Error('the instance key is 32 bytes');
  return String((await transit(cfg, 'encrypt', { plaintext: key.toString('base64') }, f))['ciphertext']);
}

/** The same instance key under the Transit key's newest version (after a rotation). */
export async function rewrapInstanceKey(cfg: KmsConfig, wrapped: string, f: Fetch = fetchOf()): Promise<string> {
  return String((await transit(cfg, 'rewrap', { ciphertext: wrapped.trim() }, f))['ciphertext']);
}
