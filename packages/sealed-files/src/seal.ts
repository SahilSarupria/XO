/**
 * A seal over data that leaves XO: change one character and it no longer fits. Anyone can check it with the public key in the file
 * and nothing else. It shows the file is as it was sealed and which key sealed it; it does not show that what is in it is true.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

/** One way to write a value down: keys sorted, no spaces, nothing undefined. */
export const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(',')}]`;
  if (v !== null && typeof v === 'object')
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(',')}}`;
  return JSON.stringify(v);
};

export interface SealingKey {
  readonly keyId: string;
  readonly privateKeyPem: string;
  readonly publicKeyPem: string;
}
export interface Seal {
  readonly algorithm: 'Ed25519';
  readonly keyId: string;
  /** The public key, SPKI DER, base64. */
  readonly publicKey: string;
  /** SHA-256 (hex) of the body written canonically. */
  readonly digest: string;
  /** Signature over the digest's text, base64. */
  readonly value: string;
}
export interface Sealed<T> {
  readonly body: T;
  readonly seal: Seal;
}

export const digestOf = (v: unknown): string => createHash('sha256').update(canonical(v), 'utf8').digest('hex');
/** A key is named by what it is, so a name cannot be borrowed. */
export const keyIdOf = (publicKeyDer: Buffer): string => createHash('sha256').update(publicKeyDer).digest('hex').slice(0, 32);

export function seal<T>(body: T, key: SealingKey): Sealed<T> {
  // what is sealed is what a reader of the file gets back: nothing undefined, no class instances
  const plain = JSON.parse(JSON.stringify(body)) as T;
  const digest = digestOf(plain);
  const der = createPublicKey(key.publicKeyPem).export({ type: 'spki', format: 'der' });
  return {
    body: plain,
    seal: {
      algorithm: 'Ed25519',
      keyId: keyIdOf(der),
      publicKey: der.toString('base64'),
      digest,
      value: sign(null, Buffer.from(digest, 'utf8'), createPrivateKey(key.privateKeyPem)).toString('base64'),
    },
  };
}

export type SealCheck =
  { readonly ok: true; readonly keyId: string } | { readonly ok: false; readonly why: 'not_a_sealed_file' | 'changed' | 'signature' };

export function checkSeal(v: unknown): SealCheck {
  const no = (why: 'not_a_sealed_file' | 'changed' | 'signature'): SealCheck => ({ ok: false, why });
  if (typeof v !== 'object' || v === null) return no('not_a_sealed_file');
  const { body, seal: s } = v as { body?: unknown; seal?: Partial<Seal> };
  if (typeof body !== 'object' || body === null || typeof s !== 'object' || s === null) return no('not_a_sealed_file');
  if (s.algorithm !== 'Ed25519' || typeof s.publicKey !== 'string' || typeof s.value !== 'string' || typeof s.digest !== 'string')
    return no('not_a_sealed_file');
  if (digestOf(body) !== s.digest) return no('changed');
  try {
    const der = Buffer.from(s.publicKey, 'base64');
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519' || keyIdOf(der) !== s.keyId) return no('signature');
    return verify(null, Buffer.from(s.digest, 'utf8'), key, Buffer.from(s.value, 'base64'))
      ? { ok: true, keyId: s.keyId }
      : no('signature');
  } catch {
    return no('signature');
  }
}

const OPEN = '<script type="application/json" id="sealed">';
/** The sealed data inside a page XO made, or the data itself when the file is plain JSON. Undefined when there is none. */
export function sealedIn(text: string): unknown {
  const at = text.indexOf(OPEN);
  const json = at >= 0 ? text.slice(at + OPEN.length, text.indexOf('</script>', at)) : text;
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}
/** The data as it goes into a page: no character of it can end the script it sits in. */
export const embedded = (v: unknown): string =>
  `${OPEN}${JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')}</script>`;
