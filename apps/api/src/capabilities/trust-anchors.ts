/**
 * L6 (XO_PROTOCOL §7.2–7.5) — a workspace's trust anchors: the trust lists of catalogues it relies on (`registry-hosting/trust-list.ts`),
 * so that the signers another organisation vouches for verify XOs here, and stop verifying them when it revokes them.
 *
 * - **Anchoring** reads a connected catalogue's trust list and pins the instance keys the list names (first use). From then on a list
 *   is accepted only when one of the pinned keys signed it, it names this catalogue, and its number is not lower than the one held
 *   (an older list replayed is refused). Keys a trusted list names are pinned in turn, so the catalogue can rotate its own key.
 * - **Freshness.** A list is relied on for its `maxAgeHours`; the scheduler reads it again at half that. A list older than that
 *   contributes no key: XOs that rely only on it stop being trusted until it is read again (fail closed, §7.2).
 * - **Revocation.** A key the catalogue revokes as `compromised` stops verifying everything it signed, here, at the next read; one
 *   revoked as `retired` keeps verifying what was installed before its revocation and nothing installed after (§7.5).
 */
import { createPublicKey, randomBytes, verify as edVerify } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { normalizeEd25519PublicKey } from '@xo/package-sdk';
import type { DsseEnvelope } from '../compilations/attestation.js';
import { pae } from '../compilations/attestation.js';
import { connectionOf, registryJson, type Ctx } from '../library/hosted-registries.js';
import { keyIdOfPem } from '../library/score-reports.js';
import { TRUST_LIST_PAYLOAD_TYPE, TRUST_LIST_TYPE, type TrustListStatement, type VouchedSigner } from '../registry-hosting/trust-list.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const MAX_ANCHORS = 20;

export interface TrustAnchor {
  readonly anchorId: string;
  readonly registryId: string;
  readonly url: string;
  readonly catalogue: { readonly id: string; readonly name: string };
  readonly pinnedKeys: readonly { readonly keyId: string; readonly publicKeyPem: string }[];
  readonly sequence: number;
  readonly issuedAt: string;
  readonly fetchedAt: string;
  readonly maxAgeHours: number;
  readonly signers: readonly VouchedSigner[];
  readonly addedBy: string;
  readonly addedAt: string;
  readonly lastError?: { readonly at: string; readonly message: string };
}

export type AnchorView = Omit<TrustAnchor, 'pinnedKeys'> & { readonly stale: boolean; readonly pinnedKeyIds: readonly string[] };

const fileOf = (w: WorkspaceRecord, dc: WorkspaceDataConfig) => join(dc.dataRootDir, w.workspaceId, 'trust', 'anchors.json');

const chains = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(key, run);
  const forget = () => {
    if (chains.get(key) === run) chains.delete(key);
  };
  run.then(forget, forget);
  return run;
}

export async function readAnchors(w: WorkspaceRecord, dc: WorkspaceDataConfig): Promise<TrustAnchor[]> {
  try {
    const v = JSON.parse(await readFile(fileOf(w, dc), 'utf8')) as unknown;
    return Array.isArray(v) ? (v as TrustAnchor[]) : [];
  } catch {
    return [];
  }
}
async function writeAnchors(w: WorkspaceRecord, dc: WorkspaceDataConfig, all: readonly TrustAnchor[]): Promise<void> {
  const f = fileOf(w, dc);
  await mkdir(join(f, '..'), { recursive: true });
  const tmp = `${f}.${randomBytes(4).toString('hex')}`;
  await writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
  await rename(tmp, f);
}

export const isStale = (a: Pick<TrustAnchor, 'fetchedAt' | 'maxAgeHours'>, now = Date.now()): boolean =>
  now - Date.parse(a.fetchedAt) > a.maxAgeHours * 3_600_000;

const view = (a: TrustAnchor, now = Date.now()): AnchorView => {
  const { pinnedKeys, ...rest } = a;
  return { ...rest, stale: isStale(a, now), pinnedKeyIds: pinnedKeys.map((k) => k.keyId) };
};

export async function listAnchors(w: WorkspaceRecord, dc: WorkspaceDataConfig): Promise<AnchorView[]> {
  const now = Date.now();
  return (await readAnchors(w, dc)).map((a) => view(a, now));
}

/**
 * A trust list, checked: signed by one of `keys` (or, on first use, by one of the instance keys it names itself), about `catalogueId`,
 * well formed. Returns the statement, or why not.
 */
export function checkTrustList(
  envelope: unknown,
  catalogueId: string,
  keys: readonly { readonly keyId: string; readonly publicKeyPem: string }[] | 'first-use',
): { readonly ok: true; readonly statement: TrustListStatement } | { readonly ok: false; readonly why: string } {
  const e = envelope as Partial<DsseEnvelope> | undefined;
  if (
    typeof e !== 'object' ||
    e === null ||
    e.payloadType !== TRUST_LIST_PAYLOAD_TYPE ||
    typeof e.payload !== 'string' ||
    !Array.isArray(e.signatures)
  )
    return { ok: false, why: 'not a trust list' };
  const body = Buffer.from(e.payload, 'base64');
  let st: TrustListStatement;
  try {
    st = JSON.parse(body.toString('utf8')) as TrustListStatement;
  } catch {
    return { ok: false, why: 'its payload is not JSON' };
  }
  if (st?._type !== TRUST_LIST_TYPE || !Number.isInteger(st.sequence) || !Array.isArray(st.signers) || !Array.isArray(st.instanceKeys))
    return { ok: false, why: 'it is not a complete trust list' };
  if (st.catalogue?.id !== catalogueId) return { ok: false, why: `it is the list of another catalogue (${String(st.catalogue?.id)})` };
  if (!Number.isInteger(st.maxAgeHours) || st.maxAgeHours < 1 || st.maxAgeHours > 720)
    return { ok: false, why: 'it does not say how long it may be relied on' };
  // the keys that may have signed it: the pinned ones, or (first use) the ones it names, each consistent with its own id
  const trusted = (keys === 'first-use' ? st.instanceKeys : keys).filter(
    (k) => typeof k?.publicKeyPem === 'string' && keyIdOfPem(k.publicKeyPem) === k.keyId,
  );
  const message = pae(TRUST_LIST_PAYLOAD_TYPE, body);
  const signed = e.signatures.some((s) => {
    const k = trusted.find((x) => x.keyId === s?.keyid);
    if (k === undefined || typeof s.sig !== 'string') return false;
    try {
      return edVerify(null, message, createPublicKey(k.publicKeyPem), Buffer.from(s.sig, 'base64'));
    } catch {
      return false;
    }
  });
  if (!signed)
    return {
      ok: false,
      why:
        keys === 'first-use' ? 'it is not signed by a key it names' : 'it is not signed by a key this workspace pinned for the catalogue',
    };
  for (const k of st.signers)
    if (
      typeof k?.keyId !== 'string' ||
      typeof k.signerDid !== 'string' ||
      typeof k.publicKeyPem !== 'string' ||
      keyIdOfPemEd(k.publicKeyPem) !== k.keyId
    )
      return { ok: false, why: 'it names a key whose id does not match it' };
  return { ok: true, statement: st };
}

/** The id the package trust policy gives a key (`ed25519:<sha256 of SPKI>`), to match a vouched key to what it signed. */
function keyIdOfPemEd(pem: string): string | undefined {
  const n = normalizeEd25519PublicKey(pem);
  return n.ok ? n.value.keyId : undefined;
}

async function fetchList(c: Ctx, registryId: string): Promise<{ readonly url: string; readonly name: string; readonly envelope: unknown }> {
  const conn = await connectionOf(c, registryId, 'read a trust list');
  const r = await registryJson(c, `${conn.url}/trust`, conn.token);
  if (r.status === 401 || r.status === 403)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `${conn.registry.name} refused this connection’s token`);
  if (r.status === 404) throw new NotFoundError(`a trust list at ${conn.registry.name}`);
  if (r.status !== 200) throw new XoError(ErrorCode.IO_ERROR, `${conn.registry.name} answered ${r.status}`);
  return { url: conn.url, name: conn.registry.name, envelope: r.body['trustList'] };
}

const catalogueIdOf = (url: string) => /\/catalogues\/([^/]+)$/.exec(url)?.[1] ?? '';

/** Anchors a connected catalogue's trust list: read, checked, its instance keys pinned. */
export async function addAnchor(c: Ctx, registryId: string, by: string): Promise<AnchorView> {
  const got = await fetchList(c, registryId);
  const checked = checkTrustList(got.envelope, catalogueIdOf(got.url), 'first-use');
  if (!checked.ok) throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, `${got.name}’s trust list does not check out: ${checked.why}`);
  const st = checked.statement;
  const now = new Date().toISOString();
  const anchor: TrustAnchor = {
    anchorId: `ta_${randomBytes(8).toString('hex')}`,
    registryId,
    url: got.url,
    catalogue: st.catalogue,
    pinnedKeys: st.instanceKeys,
    sequence: st.sequence,
    issuedAt: st.issuedAt,
    fetchedAt: now,
    maxAgeHours: st.maxAgeHours,
    signers: st.signers,
    addedBy: by,
    addedAt: now,
  };
  return serial(fileOf(c.workspace, c.dataConfig), async () => {
    const all = await readAnchors(c.workspace, c.dataConfig);
    if (all.length >= MAX_ANCHORS)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `a workspace relies on at most ${MAX_ANCHORS} trust lists`);
    if (all.some((a) => a.url === got.url))
      throw new XoError(ErrorCode.ALREADY_EXISTS, `${got.name}’s trust list is already relied on here`);
    await writeAnchors(c.workspace, c.dataConfig, [...all, anchor]);
    return view(anchor);
  });
}

export interface RefreshResult {
  readonly anchor: AnchorView;
  /** Keys this read found newly revoked, with the catalogue's reason. */
  readonly revoked: readonly { readonly keyId: string; readonly signerDid: string; readonly reason: string }[];
  readonly added: number;
}

/** Reads an anchored list again: accepted only if a pinned key signed it and it is not older than the one held. */
export async function refreshAnchor(c: Ctx, anchorId: string): Promise<RefreshResult> {
  const anchor = (await readAnchors(c.workspace, c.dataConfig)).find((a) => a.anchorId === anchorId);
  if (anchor === undefined) throw new NotFoundError(`trust anchor "${anchorId}"`);
  const fail = async (message: string, code: (typeof ErrorCode)[keyof typeof ErrorCode]): Promise<never> => {
    await serial(fileOf(c.workspace, c.dataConfig), async () => {
      const all = await readAnchors(c.workspace, c.dataConfig);
      await writeAnchors(
        c.workspace,
        c.dataConfig,
        all.map((a) =>
          a.anchorId === anchorId ? { ...a, lastError: { at: new Date().toISOString(), message: message.slice(0, 300) } } : a,
        ),
      );
    });
    throw new XoError(code, message);
  };
  let got: Awaited<ReturnType<typeof fetchList>>;
  try {
    got = await fetchList(c, anchor.registryId);
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : String(cause), cause instanceof XoError ? cause.code : ErrorCode.IO_ERROR);
  }
  const checked = checkTrustList(got.envelope, anchor.catalogue.id, anchor.pinnedKeys);
  if (!checked.ok)
    return fail(`${anchor.catalogue.name}’s trust list does not check out: ${checked.why}`, ErrorCode.REGISTRY_PACKAGE_UNVERIFIED);
  const st = checked.statement;
  if (st.sequence < anchor.sequence)
    return fail(
      `${anchor.catalogue.name} sent list ${st.sequence}, older than list ${anchor.sequence} held here; it was refused`,
      ErrorCode.REGISTRY_PACKAGE_UNVERIFIED,
    );
  const before = new Map(anchor.signers.map((k) => [k.keyId, k] as const));
  const revoked = st.signers
    .filter(
      (k) =>
        k.status === 'revoked' &&
        (before.get(k.keyId)?.status !== 'revoked' || before.get(k.keyId)?.revocation?.reason !== k.revocation?.reason),
    )
    .map((k) => ({ keyId: k.keyId, signerDid: k.signerDid, reason: k.revocation?.reason ?? 'compromised' }));
  const added = st.signers.filter((k) => !before.has(k.keyId)).length;
  const pinned = new Map(anchor.pinnedKeys.map((k) => [k.keyId, k] as const));
  for (const k of st.instanceKeys) if (!pinned.has(k.keyId) && keyIdOfPem(k.publicKeyPem) === k.keyId) pinned.set(k.keyId, k);
  const next: TrustAnchor = {
    ...anchor,
    pinnedKeys: [...pinned.values()],
    sequence: st.sequence,
    issuedAt: st.issuedAt,
    fetchedAt: new Date().toISOString(),
    maxAgeHours: st.maxAgeHours,
    signers: st.signers,
  };
  delete (next as { lastError?: unknown }).lastError;
  await serial(fileOf(c.workspace, c.dataConfig), async () => {
    const all = await readAnchors(c.workspace, c.dataConfig);
    await writeAnchors(
      c.workspace,
      c.dataConfig,
      all.map((a) => (a.anchorId === anchorId ? next : a)),
    );
  });
  return { anchor: view(next), revoked, added };
}

export async function removeAnchor(w: WorkspaceRecord, dc: WorkspaceDataConfig, anchorId: string): Promise<AnchorView> {
  return serial(fileOf(w, dc), async () => {
    const all = await readAnchors(w, dc);
    const a = all.find((x) => x.anchorId === anchorId);
    if (a === undefined) throw new NotFoundError(`trust anchor "${anchorId}"`);
    await writeAnchors(
      w,
      dc,
      all.filter((x) => x.anchorId !== anchorId),
    );
    return view(a);
  });
}

/** Every anchor read at least half its interval ago, read again. A failure is kept with the anchor and returned. */
export async function refreshDueAnchors(
  c: Ctx,
  now = Date.now(),
): Promise<({ readonly anchor: TrustAnchor } & ({ readonly result: RefreshResult } | { readonly error: string }))[]> {
  const out: ({ readonly anchor: TrustAnchor } & ({ readonly result: RefreshResult } | { readonly error: string }))[] = [];
  for (const a of await readAnchors(c.workspace, c.dataConfig)) {
    if (now - Date.parse(a.fetchedAt) < (a.maxAgeHours * 3_600_000) / 2) continue;
    // after a failure, at most one retry every 15 minutes
    if (a.lastError !== undefined && now - Date.parse(a.lastError.at) < 15 * 60_000) continue;
    try {
      out.push({ anchor: a, result: await refreshAnchor(c, a.anchorId) });
    } catch (cause) {
      out.push({ anchor: a, error: cause instanceof Error ? cause.message : String(cause) });
    }
  }
  return out;
}
