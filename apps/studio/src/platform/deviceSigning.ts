/**
 * X1 — signing an XO in the browser. The signer's Ed25519 key is made here, by the browser's own cryptography, with a private key
 * that cannot be exported: it never leaves this device, and XO's server never sees it. Only the public key is sent, to register it
 * in the workspace (X12). The key is kept in this browser's storage (IndexedDB), one per signer and server; a browser that keeps
 * nothing (a private window) gets a key for this visit only, and Studio says so.
 */

export interface KeyVault {
  /** Whether a key kept here survives closing the browser. */
  readonly lasting: boolean;
  get(id: string): Promise<CryptoKeyPair | undefined>;
  put(id: string, keys: CryptoKeyPair): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Keys for this visit only. */
export function memoryVault(): KeyVault {
  const keys = new Map<string, CryptoKeyPair>();
  return {
    lasting: false,
    get: async (id) => keys.get(id),
    put: async (id, k) => void keys.set(id, k),
    remove: async (id) => void keys.delete(id),
  };
}

const DB = 'xo-signing';
const STORE = 'keys';

/** Keys kept in IndexedDB (CryptoKey objects are stored as they are: the private key stays unexportable). */
export function indexedDbVault(idb: IDBFactory): KeyVault {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const r = idb.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('this browser could not open its key store'));
    });
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('this browser could not use its key store'));
      });
    } finally {
      db.close();
    }
  };
  return {
    lasting: true,
    get: async (id) =>
      (await tx<CryptoKeyPair | undefined>('readonly', (s) => s.get(id) as IDBRequest<CryptoKeyPair | undefined>)) ?? undefined,
    put: async (id, k) => void (await tx('readwrite', (s) => s.put(k, id))),
    remove: async (id) => void (await tx('readwrite', (s) => s.delete(id))),
  };
}

let vault: KeyVault | undefined;
let subtle: SubtleCrypto | undefined;

/** For tests and embedders: where keys are kept and which cryptography makes them. */
export function configureDeviceSigning(o: { readonly vault?: KeyVault; readonly subtle?: SubtleCrypto }): void {
  if (o.vault !== undefined) vault = o.vault;
  if (o.subtle !== undefined) subtle = o.subtle;
}

const vaultOf = (): KeyVault => {
  if (vault === undefined) {
    const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    vault = idb !== undefined ? indexedDbVault(idb) : memoryVault();
  }
  return vault;
};
const subtleOf = (): SubtleCrypto => {
  const s = subtle ?? globalThis.crypto?.subtle;
  if (s === undefined) throw new Error('this browser cannot sign: it has no Web Cryptography');
  return s;
};

const b64 = (b: ArrayBuffer): string => {
  let s = '';
  for (const x of new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Which key: one per server and signer, so two accounts on one device keep two keys. */
export const keyIdFor = (server: string, signerDid: string): string => `${server}|${signerDid}`;

export interface DeviceKey {
  readonly publicKeyPem: string;
  readonly lasting: boolean;
}

async function pemOf(k: CryptoKeyPair): Promise<string> {
  const spki = await subtleOf().exportKey('spki', k.publicKey);
  const lines = b64(spki).match(/.{1,64}/g) ?? [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----\n`;
}

/** The key this device holds for the signer, if any. */
export async function deviceKey(id: string): Promise<DeviceKey | undefined> {
  const k = await vaultOf().get(id);
  return k === undefined ? undefined : { publicKeyPem: await pemOf(k), lasting: vaultOf().lasting };
}

/** Makes this device's key for the signer (or returns the one it has). The private key cannot be exported. */
export async function makeDeviceKey(id: string): Promise<DeviceKey> {
  const have = await vaultOf().get(id);
  if (have !== undefined) return { publicKeyPem: await pemOf(have), lasting: vaultOf().lasting };
  let k: CryptoKeyPair;
  try {
    k = (await subtleOf().generateKey({ name: 'Ed25519' }, false, ['sign', 'verify'])) as CryptoKeyPair;
  } catch {
    throw new Error('this browser cannot make an Ed25519 key: use a current Chrome, Edge, Firefox or Safari');
  }
  await vaultOf().put(id, k);
  return { publicKeyPem: await pemOf(k), lasting: vaultOf().lasting };
}

/** Signs `signable` (base64, as the server gives it) with this device's key; the signature as base64. */
export async function signWithDeviceKey(id: string, signable: string): Promise<string> {
  const k = await vaultOf().get(id);
  if (k === undefined) throw new Error('this device holds no signing key for you yet');
  const bytes = unb64(signable);
  const sig = await subtleOf().sign(
    { name: 'Ed25519' },
    k.privateKey,
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  );
  return b64(sig);
}

/** Forgets this device's key (the registered public key stays until an admin revokes it). */
export async function forgetDeviceKey(id: string): Promise<void> {
  await vaultOf().remove(id);
}
