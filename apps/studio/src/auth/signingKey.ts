import { failAuth, okAuth, type AuthResult } from './oidc';
import type { SigninApi } from './signinApi';
import type { XoSessionTokens } from './xoSession';

/**
 * Signing-key sign-in, from the device's side. The person holds an Ed25519 private key (PKCS#8 PEM, the format XO's own
 * tooling writes). Studio fetches a server-issued single-use challenge, signs `xo-signin-v1:<challengeId>:<nonce>` with the key
 * in this page (WebCrypto), and sends the API only the PUBLIC key and the signature.
 *
 * The private key is read once, imported as a non-persistent CryptoKey, and dropped when this function returns. It is never
 * sent anywhere, never logged, never put in storage, and no error message contains any part of it.
 */
export const UNSUPPORTED_SENTENCE =
  'This browser can’t use signing keys yet. Try the desktop app or a current Chrome, Firefox or Safari.';
const NOT_ED25519 = 'That doesn’t look like an Ed25519 private key. Use the PEM file that starts with “BEGIN PRIVATE KEY”.';
const MAX_PEM = 4096;

export function signingMessage(challengeId: string, nonce: string): string {
  return `xo-signin-v1:${challengeId}:${nonce}`;
}

export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The DER bytes of an unencrypted PKCS#8 PEM, or a sentence saying what is wrong with what was given. */
export function readPkcs8Pem(pem: string): AuthResult<Uint8Array> {
  const text = pem.trim();
  if (text.length === 0) return failAuth('config', 'Choose your signing key file or paste the key.');
  if (text.length > MAX_PEM) return failAuth('config', NOT_ED25519);
  if (/BEGIN ENCRYPTED PRIVATE KEY/.test(text))
    return failAuth('config', 'Encrypted keys aren’t supported yet. Use an unencrypted PKCS#8 key.');
  const m = /^-----BEGIN PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----$/.exec(text);
  if (m === null) return failAuth('config', NOT_ED25519);
  const body = (m[1] ?? '').replace(/\s+/g, '');
  let raw: string;
  try {
    raw = atob(body);
  } catch {
    return failAuth('config', NOT_ED25519);
  }
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return okAuth(out);
}

export interface SigningKeyDeps {
  readonly api: SigninApi;
  readonly pem: string;
  /** Test seam; production uses the browser's own `crypto`. */
  readonly crypto?: Crypto;
}

export async function signInWithSigningKey(d: SigningKeyDeps): Promise<AuthResult<XoSessionTokens>> {
  const subtle = (d.crypto ?? globalThis.crypto)?.subtle;
  if (subtle === undefined) return failAuth('config', UNSUPPORTED_SENTENCE);
  const der = readPkcs8Pem(d.pem);
  if (!der.ok) return der;

  let key: CryptoKey;
  let publicKey: string;
  try {
    // Extractable only so the public half can be read from the JWK; the private half is never exported or read.
    key = await subtle.importKey('pkcs8', der.value as BufferSource, { name: 'Ed25519' }, true, ['sign']);
    const jwk = await subtle.exportKey('jwk', key);
    if (typeof jwk.x !== 'string' || jwk.x.length === 0) return failAuth('config', NOT_ED25519);
    publicKey = jwk.x;
  } catch (cause) {
    const name = (cause as { name?: unknown } | null)?.name;
    return failAuth('config', name === 'NotSupportedError' ? UNSUPPORTED_SENTENCE : NOT_ED25519);
  } finally {
    der.value.fill(0);
  }

  const challenge = await d.api.createChallenge();
  if (!challenge.ok) return challenge;
  let signature: string;
  try {
    const data = new TextEncoder().encode(signingMessage(challenge.value.challengeId, challenge.value.nonce));
    signature = toBase64Url(new Uint8Array(await subtle.sign({ name: 'Ed25519' }, key, data)));
  } catch {
    return failAuth('config', UNSUPPORTED_SENTENCE);
  }
  return d.api.signingKeySession({ challengeId: challenge.value.challengeId, publicKey, signature });
}
