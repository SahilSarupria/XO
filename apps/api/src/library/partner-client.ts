/**
 * M10 — a firm's side of a catalogue's partner channel, from its own XO server: accept the agreement it was offered (check the
 * catalogue's signature, countersign with this server's key, connect with the partner token it gets back), then publish its XOs
 * (written in the authoring studio, X1) in its namespace, price them, and see their sales and what its contributors are owed.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createPublicKey, verify as edVerify } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { DsseEnvelope } from '../compilations/attestation.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { agreementBytes, countersign, readAgreement, type AgreementStatement } from '../registry-hosting/partners.js';
import {
  addRegistry,
  catalogueUrl,
  connectionOf,
  registryFetch,
  registryJson,
  type Ctx,
  type HostedRegistry,
} from './hosted-registries.js';

export interface WorkspaceAgreement {
  readonly agreementId: string;
  readonly registryId: string;
  readonly catalogue: { readonly id: string; readonly name: string };
  readonly terms: AgreementStatement['terms'];
  readonly grants: readonly string[];
  readonly signedBy: string;
  readonly acceptedAt: string;
  readonly envelope: DsseEnvelope;
}

const file = (c: Ctx) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'hosted-registries', 'agreements.json');
async function read(c: Ctx): Promise<WorkspaceAgreement[]> {
  try {
    const v = JSON.parse(await readFile(file(c), 'utf8')) as unknown;
    return Array.isArray(v) ? (v as WorkspaceAgreement[]) : [];
  } catch {
    return [];
  }
}

export async function listAgreements(c: Ctx): Promise<WorkspaceAgreement[]> {
  return (await read(c)).reverse();
}

const message = (b: Record<string, unknown>) => (b['error'] as { message?: unknown } | undefined)?.message;

/**
 * Accepts the agreement the catalogue offered: reads it with its code, checks the catalogue signed it, countersigns it with this
 * server's key, and connects the catalogue with the partner token that comes back.
 */
export async function acceptAgreement(
  c: Ctx,
  input: { readonly url: unknown; readonly agreementId: unknown; readonly code: unknown; readonly signedBy: string },
  by: string,
): Promise<{ readonly agreement: WorkspaceAgreement; readonly registry: HostedRegistry }> {
  const url = catalogueUrl(input.url, c.env);
  const id = typeof input.agreementId === 'string' && /^pag_[0-9a-f]{16}$/.test(input.agreementId) ? input.agreementId : undefined;
  const code = typeof input.code === 'string' && /^xopa_[A-Za-z0-9_-]{32}$/.test(input.code) ? input.code : undefined;
  if (id === undefined || code === undefined)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"agreementId" (pag_…) and "code" (xopa_…) are what the catalogue’s owners gave you');
  const r = await registryFetch(c.env, `${url}/partners/${id}`, { headers: { 'x-xo-partner-code': code } });
  const opened = (() => {
    try {
      return JSON.parse(new TextDecoder().decode(r.bytes)) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  if (r.status === 401) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'that code does not open this agreement');
  if (r.status !== 200) throw new XoError(ErrorCode.IO_ERROR, `the catalogue did not give the agreement (${r.status})`);
  const view = opened['agreement'] as { envelope?: DsseEnvelope; state?: string } | undefined;
  const envelope = view?.envelope;
  if (envelope === undefined || typeof envelope.payload !== 'string' || !Array.isArray(envelope.signatures))
    throw new XoError(ErrorCode.IO_ERROR, 'the catalogue answered without an agreement');
  if (view?.state !== 'offered') throw new XoError(ErrorCode.PRECONDITION_FAILED, `this agreement is ${String(view?.state)}`);
  const statement = readAgreement(envelope);
  if (statement.agreementId !== id || url.endsWith(`/catalogues/${statement.catalogue.id}`) === false)
    throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, 'the agreement is not the one this address and id name');
  // the catalogue's own signature, under a key it publishes
  const keys = (Array.isArray(opened['hostKeys']) ? (opened['hostKeys'] as { keyId?: unknown; publicKeyPem?: unknown }[]) : []).filter(
    (k): k is { keyId: string; publicKeyPem: string } => typeof k.keyId === 'string' && typeof k.publicKeyPem === 'string',
  );
  const hostSigned = envelope.signatures.some((s) => {
    const pem = keys.find((k) => k.keyId === s.keyid)?.publicKeyPem;
    if (pem === undefined) return false;
    try {
      return edVerify(null, agreementBytes(envelope), createPublicKey(pem), Buffer.from(s.sig, 'base64'));
    } catch {
      return false;
    }
  });
  if (!hostSigned)
    throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, 'the catalogue’s signature on the agreement does not check out');
  const key = (await approvalKeyring(c.dataConfig.dataRootDir, c.env)).active;
  const accepted = await registryJson(c, `${url}/partners/${id}/accept`, undefined, {
    code,
    signature: countersign(envelope, key),
    publicKeyPem: key.publicKeyPem,
    signedBy: input.signedBy,
  });
  if (accepted.status !== 200 || typeof accepted.body['token'] !== 'string') {
    const why = message(accepted.body);
    throw new XoError(
      accepted.status === 412 ? ErrorCode.PRECONDITION_FAILED : ErrorCode.IO_ERROR,
      `the catalogue did not take the signature: ${typeof why === 'string' ? why : `it answered ${accepted.status}`}`,
    );
  }
  const signed = (accepted.body['agreement'] as { envelope?: DsseEnvelope } | undefined)?.envelope ?? envelope;
  const registry = await addRegistry(c, { url, token: accepted.body['token'] }, by);
  const agreement: WorkspaceAgreement = {
    agreementId: id,
    registryId: registry.registryId,
    catalogue: statement.catalogue,
    terms: statement.terms,
    grants: statement.grants,
    signedBy: input.signedBy,
    acceptedAt: new Date().toISOString(),
    envelope: signed,
  };
  const all = await read(c);
  await mkdir(join(file(c), '..'), { recursive: true });
  const tmp = `${file(c)}.${randomBytes(4).toString('hex')}`;
  await writeFile(tmp, JSON.stringify([...all.filter((a) => a.agreementId !== id), agreement]), { mode: 0o600 });
  await rename(tmp, file(c));
  return { agreement, registry };
}

/** The partner's view of its business in the catalogue: its agreement, XOs, sales and what its contributors are owed. */
export async function partnerOverview(c: Ctx, registryId: string): Promise<Record<string, unknown>> {
  const conn = await connectionOf(c, registryId, 'see partner sales');
  const r = await registryJson(c, `${conn.url}/partner`, conn.token);
  if (r.status === 401 || r.status === 403) throw new NotFoundError(`a partner agreement with ${conn.registry.name}`);
  if (r.status !== 200) throw new XoError(ErrorCode.IO_ERROR, `${conn.registry.name} answered ${r.status}`);
  return r.body;
}

/** Sets the licence of one of the partner's XOs at the catalogue. */
export async function setPartnerLicense(
  c: Ctx,
  registryId: string,
  name: string,
  license: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const conn = await connectionOf(c, registryId, 'price a partner XO');
  const res = await registryFetch(c.env, `${conn.url}/partner/licenses/${encodeURIComponent(name)}`, {
    method: 'PUT',
    ...(conn.token !== undefined ? { token: conn.token } : {}),
    contentType: 'application/json',
    body: new TextEncoder().encode(JSON.stringify(license)),
  });
  const body = (() => {
    try {
      return JSON.parse(new TextDecoder().decode(res.bytes)) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  const why = message(body);
  if (res.status === 200) return body;
  if (res.status === 400 || res.status === 422)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, typeof why === 'string' ? why : 'the licence was refused');
  if (res.status === 403) throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, typeof why === 'string' ? why : 'not yours to price');
  if (res.status === 404) throw new NotFoundError(`${name} in ${conn.registry.name}`);
  if (res.status === 412) throw new XoError(ErrorCode.PRECONDITION_FAILED, typeof why === 'string' ? why : 'changed meanwhile');
  throw new XoError(ErrorCode.IO_ERROR, `${conn.registry.name} answered ${res.status}`);
}
