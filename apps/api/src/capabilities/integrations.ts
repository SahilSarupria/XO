import { capture, isSandbox } from '../sandbox/sandbox.js';
import { logSecretRead } from '../secrets/read-log.js';
/**
 * ADR 0092 — declared integrations: another system a manager describes once (its https address, its key, and for each operation
 * the contract it fulfils, the method, the path, the fields it sends and where the answer's values are), so XO can use it through
 * the capability contracts without an adapter written for it.
 *
 * - The address and the key are sealed with a key derived from XO_CREDENTIALS_KEY, never shown again, and every call goes through
 *   the governed REST connector: https, public addresses only, pinned at connect, no redirects, the declared paths only, bounded
 *   bodies, a timeout, an idempotency key on every change.
 * - A workflow names an integration and an operation; it never names a host, a path or a header.
 * - An operation is used only once a manager checked it: a read by a live call with a sample (its answer shown), a change by
 *   confirming the exact request XO would send for a sample (nothing is sent). Changing an operation clears its check.
 * - An operation that moves money must say the most one call may move and the most one run may move.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { contractById, SYSTEM_KINDS, type CapabilityContract, type SystemKind } from '@xo/capability-registry';
import {
  ConnectorError,
  httpConnector,
  tenantKey,
  type EgressPolicy,
  type Json,
  type MultipartFile,
  type OperationContext,
} from '@xo/connectors';
import { xmlToJson } from './xml.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { ErrorCode, XoError } from '@xo/errors';
import { engineDir } from '../constructed/engine.js';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { destinationUrlProblem } from '../goals/destinations.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface IntegrationOperation {
  readonly operationId: string;
  readonly capability: string;
  /** The business's own name for it ("Raise a bill"). */
  readonly label: string;
  readonly method: Method;
  /** A path under the integration's address, with `{input}` placeholders for the contract's inputs: `/contacts/{reference}`. */
  readonly path: string;
  /** For a read: query parameters, each a template. */
  readonly query?: Readonly<Record<string, string>>;
  /** For a change: the JSON body's fields, each a template; a template that is exactly `{amount}` sends the value as a number. */
  readonly body?: Readonly<Record<string, string>>;
  /**
   * ADR 0093: how the body is sent: JSON (the default) or a form (`application/x-www-form-urlencoded`, as Stripe takes it). Field
   * names may use bracket notation (`metadata[ref]`).
   */
  readonly bodyFormat?: 'json' | 'form' | 'multipart';
  /**
   * C13: for a multipart upload, the file parts: field name → a template naming an input whose value is one of the workspace's
   * documents (its source id or its file name). At most 5 files, 10 MB in all.
   */
  readonly files?: Readonly<Record<string, string>>;
  /** C13: how the answer is read: JSON (the default), XML (read as JSON, so outputs are pointers), or text (output pointer `/`). */
  readonly responseFormat?: 'json' | 'xml' | 'text';
  /**
   * C13: a read that pages with a cursor: the query parameter that carries it, where the next cursor is in each answer, and where
   * the page's items are. Outputs are then read from `{ items, count }` (all pages), or, with `find`, from the first item whose
   * field (a pointer into the item) equals the template's value, across pages. At most `maxPages` pages (default 20, at most 50).
   */
  readonly pagination?: {
    readonly cursorParam: string;
    readonly nextCursor: string;
    readonly items: string;
    readonly maxPages?: number;
    readonly find?: { readonly field: string; readonly equals: string };
  };
  /** Where each contract output is in the answer: a JSON pointer (`/data/id`), or `status` for the HTTP status. */
  readonly outputs: Readonly<Record<string, string>>;
  /** Money: the most one call may move, and the most one run may move. */
  readonly maxAmount?: number;
  readonly maxRunTotal?: number;
  readonly verified?: {
    readonly by: string;
    readonly at: string;
    readonly how: 'live_read' | 'confirmed_request';
    /** What the check saw: the status of a live read, or the digest of the request confirmed. */
    readonly saw: string;
  };
}

export interface Integration {
  readonly integrationId: string;
  readonly name: string;
  readonly system: SystemKind;
  /** For people: where it is (the host only). */
  readonly host: string;
  /** How the key is sent: `Authorization: Bearer`, a header of its own, or no key. */
  readonly auth:
    | { readonly kind: 'bearer' }
    | { readonly kind: 'header'; readonly header: string }
    | { readonly kind: 'none' }
    /**
     * C13: OAuth 2 with a refresh token (Zoho's hourly tokens, for example): XO exchanges the refresh token for an access token at
     * `tokenUrl` (client id and secret in the form, or as Basic when `clientAuth` is `basic`), keeps it sealed until a minute before
     * it expires, refreshes once on a 401, and keeps a rotated refresh token.
     */
    | {
        readonly kind: 'oauth2';
        readonly tokenUrl: string;
        readonly clientId: string;
        readonly scope?: string;
        readonly clientAuth?: 'form' | 'basic';
      };
  readonly operations: readonly IntegrationOperation[];
  readonly addedBy: string;
  readonly addedAt: string;
}
interface Stored extends Integration {
  readonly sealed: { readonly iv: string; readonly tag: string; readonly data: string };
}

export interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}

const file = (c: Ctx) => join(engineDir(c, 'integrations'), 'integrations.json');
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

async function key(c: Ctx): Promise<Buffer> {
  const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
  if (config === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'integrations need XO_CREDENTIALS_KEY on this instance (their addresses and keys are kept sealed)',
    );
  return tenantKey(config.masterKey, `\u0000integrations:${c.workspace.workspaceId}`);
}

async function readAll(c: Ctx): Promise<Stored[]> {
  try {
    return JSON.parse(await readFile(file(c), 'utf8')) as Stored[];
  } catch {
    return [];
  }
}
async function writeAll(c: Ctx, all: readonly Stored[]): Promise<void> {
  await mkdir(join(file(c), '..'), { recursive: true });
  const tmp = `${file(c)}.${randomBytes(4).toString('hex')}`;
  await writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
  await rename(tmp, file(c));
}

const view = ({ sealed: _s, ...i }: Stored): Integration => i;

export async function listIntegrations(c: Ctx): Promise<Integration[]> {
  return (await readAll(c)).map(view);
}
export async function getIntegration(c: Ctx, id: string): Promise<Integration | undefined> {
  const s = (await readAll(c)).find((x) => x.integrationId === id);
  return s === undefined ? undefined : view(s);
}

interface Secrets {
  readonly baseUrl: string;
  /** The API key or token; for OAuth 2, the client secret. */
  readonly key?: string;
  /** C13: OAuth 2's refresh token, and the access token XO holds with when it expires. */
  readonly refreshToken?: string;
  readonly accessToken?: string;
  readonly accessExpiresAt?: string;
}
async function seal(c: Ctx, id: string, s: Secrets): Promise<Stored['sealed']> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await key(c), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(JSON.stringify(s), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
async function unseal(c: Ctx, s: Stored, purpose: string): Promise<Secrets> {
  // S11: every read of an integration's secrets is logged (its id and why, never the secret)
  await logSecretRead(c.dataConfig.dataRootDir, c.workspace.workspaceId, { kind: 'integration', id: s.integrationId, purpose });
  const de = createDecipheriv('aes-256-gcm', await key(c), Buffer.from(s.sealed.iv, 'base64'));
  de.setAAD(Buffer.from(s.integrationId));
  de.setAuthTag(Buffer.from(s.sealed.tag, 'base64'));
  return JSON.parse(Buffer.concat([de.update(Buffer.from(s.sealed.data, 'base64')), de.final()]).toString('utf8')) as Secrets;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Declaring

const PLACEHOLDER = /\{([^{}]{1,60})\}/g;
const placeholders = (t: string): string[] => [...t.matchAll(PLACEHOLDER)].map((m) => m[1]!);

/** Checks an operation against its contract; returns it cleaned, or throws with what is wrong. */
export function checkOperation(
  o: Omit<IntegrationOperation, 'operationId' | 'verified'>,
): Omit<IntegrationOperation, 'operationId' | 'verified'> {
  const contract = contractById(o.capability);
  if (contract === undefined) bad(`“${o.capability}” is not a capability XO knows (GET /capabilities lists them)`);
  const c = contract!;
  if (
    c.permission === 'workspace.read' ||
    c.permission === 'workspace.author' ||
    c.permission === 'model.use' ||
    c.permission === 'workspace.review'
  )
    bad(`“${c.title}” is XO’s own work, not another system’s`);
  if (typeof o.label !== 'string' || o.label.trim() === '' || o.label.length > 80) bad('"label" is a short name, up to 80 characters');
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(o.method)) bad('"method" is GET, POST, PUT, PATCH or DELETE');
  if (c.sideEffect === 'none' && o.method !== 'GET') bad(`“${c.title}” only reads, so it is a GET`);
  if (c.sideEffect !== 'none' && o.method === 'GET') bad(`“${c.title}” changes something, so it is not a GET`);
  if (typeof o.path !== 'string' || !o.path.startsWith('/') || o.path.length > 300 || /[?#\s\\]|\.\./.test(o.path))
    bad('"path" starts with / and holds no query, spaces or ..');
  const inputs = new Set(c.inputs.map((i) => i.name));
  const used = [
    ...placeholders(o.path),
    ...Object.values(o.query ?? {}).flatMap(placeholders),
    ...Object.values(o.body ?? {}).flatMap(placeholders),
    ...Object.values(o.files ?? {}).flatMap(placeholders),
    ...(o.pagination?.find !== undefined ? placeholders(o.pagination.find.equals) : []),
  ];
  for (const p of used) if (!inputs.has(p)) bad(`{${p}} is not an input of “${c.title}” (its inputs: ${[...inputs].join(', ')})`);
  for (const i of c.inputs.filter((x) => x.required))
    if (!used.includes(i.name)) bad(`the request never sends “${i.name}”, which “${c.title}” needs`);
  for (const [k, t] of Object.entries({ ...(o.query ?? {}), ...(o.body ?? {}) })) {
    // a name, or a name with bracketed parts (`metadata[ref]`, `expand[0]`)
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}(?:\[[A-Za-z0-9_.-]{1,40}\]){0,3}$/.test(k)) bad(`“${k}” is not a field name`);
    if (typeof t !== 'string' || t.length > 500) bad(`“${k}” must be a template of up to 500 characters`);
  }
  if (Object.keys(o.query ?? {}).length > 20 || Object.keys(o.body ?? {}).length > 40) bad('too many fields');
  const outputs = new Set(c.outputs.map((x) => x.name));
  for (const [k, p] of Object.entries(o.outputs ?? {})) {
    if (!outputs.has(k)) bad(`“${k}” is not an output of “${c.title}” (its outputs: ${[...outputs].join(', ')})`);
    if (p !== 'status' && p !== '/' && !/^(\/[^/~]*(~[01][^/~]*)*)+$/.test(p))
      bad(`where “${k}” is must be a JSON pointer (/data/id), / (the whole answer) or status`);
  }
  // a receipt must be read from the answer, or XO could not tell it happened
  if (c.verification.kind === 'receipt' && (o.outputs ?? {})[c.verification.field] === undefined)
    bad(`say where “${c.verification.field}” is in the answer: XO checks it to know the change happened`);
  if (o.bodyFormat !== undefined && !['json', 'form', 'multipart'].includes(o.bodyFormat)) bad('"bodyFormat" is json, form or multipart');
  if (o.files !== undefined) {
    if (o.bodyFormat !== 'multipart') bad('"files" go with "bodyFormat": "multipart"');
    if (Object.keys(o.files).length === 0 || Object.keys(o.files).length > 5) bad('"files" names 1 to 5 file fields');
    for (const [k, t] of Object.entries(o.files)) {
      if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(k)) bad(`“${k}” is not a field name`);
      const only = /^\{([^{}]{1,60})\}$/.exec(t);
      if (only === null || !inputs.has(only[1]!))
        bad(`the file “${k}” is one input in braces, naming a document (its inputs: ${[...inputs].join(', ')})`);
    }
  }
  if (o.responseFormat !== undefined && !['json', 'xml', 'text'].includes(o.responseFormat)) bad('"responseFormat" is json, xml or text');
  const POINTER = /^(\/[^/~]*(~[01][^/~]*)*)+$/;
  if (o.pagination !== undefined) {
    const g = o.pagination;
    if (o.method !== 'GET') bad('only a read pages');
    if (typeof g.cursorParam !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(g.cursorParam))
      bad('"pagination.cursorParam" is a query parameter name');
    if (typeof g.nextCursor !== 'string' || !POINTER.test(g.nextCursor)) bad('"pagination.nextCursor" is a JSON pointer');
    if (typeof g.items !== 'string' || !POINTER.test(g.items)) bad('"pagination.items" is a JSON pointer');
    if (g.maxPages !== undefined && !(Number.isInteger(g.maxPages) && g.maxPages >= 1 && g.maxPages <= 50))
      bad('"pagination.maxPages" is 1 to 50');
    if (g.find !== undefined) {
      if (typeof g.find.field !== 'string' || !POINTER.test(g.find.field)) bad('"pagination.find.field" is a JSON pointer into an item');
      if (typeof g.find.equals !== 'string' || g.find.equals.length > 200) bad('"pagination.find.equals" is a template');
      for (const p of placeholders(g.find.equals)) if (!inputs.has(p)) bad(`{${p}} is not an input of “${c.title}”`);
    }
  }
  if (c.moneyInput !== undefined) {
    if (!(typeof o.maxAmount === 'number' && o.maxAmount > 0 && Number.isFinite(o.maxAmount)))
      bad('an operation that moves money needs "maxAmount": the most one call may move');
    if (!(typeof o.maxRunTotal === 'number' && o.maxRunTotal >= (o.maxAmount ?? 0) && Number.isFinite(o.maxRunTotal)))
      bad('an operation that moves money needs "maxRunTotal": the most one run may move, at least maxAmount');
  }
  return {
    capability: o.capability,
    label: o.label.trim(),
    method: o.method,
    path: o.path,
    ...(o.query !== undefined ? { query: o.query } : {}),
    ...(o.body !== undefined ? { body: o.body } : {}),
    ...(o.bodyFormat === 'form' || o.bodyFormat === 'multipart' ? { bodyFormat: o.bodyFormat } : {}),
    ...(o.files !== undefined ? { files: o.files } : {}),
    ...(o.responseFormat !== undefined && o.responseFormat !== 'json' ? { responseFormat: o.responseFormat } : {}),
    ...(o.pagination !== undefined ? { pagination: o.pagination } : {}),
    outputs: o.outputs ?? {},
    ...(o.maxAmount !== undefined ? { maxAmount: o.maxAmount } : {}),
    ...(o.maxRunTotal !== undefined ? { maxRunTotal: o.maxRunTotal } : {}),
  };
}

export async function addIntegration(
  c: Ctx,
  i: {
    readonly name: string;
    readonly system: string;
    readonly url: string;
    readonly auth: Integration['auth'];
    readonly key?: string;
    /** C13: OAuth 2's refresh token. */
    readonly refreshToken?: string;
    readonly by: string;
    readonly allowPrivate?: boolean;
  },
): Promise<Integration> {
  if (typeof i.name !== 'string' || i.name.trim() === '' || i.name.length > 60) bad('"name" is up to 60 characters');
  if (!SYSTEM_KINDS.includes(i.system as SystemKind) || i.system === 'native')
    bad(`"system" is one of ${SYSTEM_KINDS.filter((s) => s !== 'native').join(', ')}`);
  const problem = destinationUrlProblem(i.url, i.allowPrivate === true);
  if (problem !== undefined) bad(`"url": ${problem}`);
  const u = new URL(i.url);
  if (u.search !== '' || u.hash !== '') bad('"url" is the address the paths go under, with no query');
  if (i.auth.kind !== 'none' && (typeof i.key !== 'string' || i.key.length < 8 || i.key.length > 4096))
    bad('"key" is the system’s API key or token');
  if (i.auth.kind === 'header' && !/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(i.auth.header)) bad('"auth.header" is a header name');
  if (i.auth.kind === 'oauth2') {
    const tp = destinationUrlProblem(i.auth.tokenUrl, i.allowPrivate === true);
    if (tp !== undefined) bad(`"auth.tokenUrl": ${tp}`);
    if (typeof i.auth.clientId !== 'string' || i.auth.clientId.length < 1 || i.auth.clientId.length > 300)
      bad('"auth.clientId" is the client id');
    if (i.auth.scope !== undefined && (typeof i.auth.scope !== 'string' || i.auth.scope.length > 1000)) bad('"auth.scope" is a scope list');
    if (i.auth.clientAuth !== undefined && i.auth.clientAuth !== 'form' && i.auth.clientAuth !== 'basic')
      bad('"auth.clientAuth" is form or basic');
    if (typeof i.refreshToken !== 'string' || i.refreshToken.length < 8 || i.refreshToken.length > 4096)
      bad('"refreshToken" is the OAuth refresh token');
  }
  const all = await readAll(c);
  if (all.some((d) => d.name.toLowerCase() === i.name.trim().toLowerCase()))
    throw new XoError(ErrorCode.ALREADY_EXISTS, `an integration is already named “${i.name}”`);
  if (all.length >= 30) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a workspace has at most 30 integrations');
  const id = `int_${randomBytes(12).toString('hex')}`;
  const stored: Stored = {
    integrationId: id,
    name: i.name.trim(),
    system: i.system as SystemKind,
    host: u.hostname,
    auth:
      i.auth.kind === 'oauth2'
        ? {
            kind: 'oauth2',
            tokenUrl: i.auth.tokenUrl,
            clientId: i.auth.clientId,
            ...(i.auth.scope !== undefined ? { scope: i.auth.scope } : {}),
            ...(i.auth.clientAuth === 'basic' ? { clientAuth: 'basic' as const } : {}),
          }
        : i.auth,
    operations: [],
    addedBy: i.by,
    addedAt: new Date().toISOString(),
    sealed: await seal(c, id, {
      baseUrl: i.url.replace(/\/+$/, ''),
      ...(i.key !== undefined && i.auth.kind !== 'none' ? { key: i.key } : {}),
      ...(i.auth.kind === 'oauth2' && i.refreshToken !== undefined ? { refreshToken: i.refreshToken } : {}),
    }),
  };
  await writeAll(c, [...all, stored]);
  return view(stored);
}

export async function removeIntegration(c: Ctx, id: string): Promise<boolean> {
  const all = await readAll(c);
  const next = all.filter((d) => d.integrationId !== id);
  if (next.length === all.length) return false;
  await writeAll(c, next);
  return true;
}

async function change(c: Ctx, id: string, f: (s: Stored) => Stored): Promise<Integration> {
  const all = await readAll(c);
  const s = all.find((x) => x.integrationId === id);
  if (s === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such integration');
  const next = f(s);
  await writeAll(
    c,
    all.map((x) => (x.integrationId === id ? next : x)),
  );
  return view(next);
}

/** ADR 0093: an application's integration takes the name and kind of system its manifest says. */
export async function setIntegrationIdentity(c: Ctx, id: string, name: string, system: SystemKind): Promise<Integration> {
  if (name.trim() === '' || name.length > 60) bad('"name" is up to 60 characters');
  return change(c, id, (s) => ({ ...s, name: name.trim(), system }));
}

/** Adds an operation, or replaces the one with the same capability and label (a replaced operation must be checked again). */
export async function putOperation(
  c: Ctx,
  id: string,
  o: Omit<IntegrationOperation, 'operationId' | 'verified'>,
): Promise<IntegrationOperation> {
  const clean = checkOperation(o);
  let out!: IntegrationOperation;
  await change(c, id, (s) => {
    const same = s.operations.find((x) => x.capability === clean.capability && x.label.toLowerCase() === clean.label.toLowerCase());
    if (same === undefined && s.operations.length >= 40) bad('an integration has at most 40 operations');
    out = { ...clean, operationId: same?.operationId ?? `op_${randomBytes(8).toString('hex')}` };
    return { ...s, operations: same !== undefined ? s.operations.map((x) => (x === same ? out : x)) : [...s.operations, out] };
  });
  return out;
}

export async function removeOperation(c: Ctx, id: string, operationId: string): Promise<boolean> {
  let found = false;
  await change(c, id, (s) => {
    found = s.operations.some((x) => x.operationId === operationId);
    return { ...s, operations: s.operations.filter((x) => x.operationId !== operationId) };
  });
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Calling

export type Inputs = Readonly<Record<string, string | number | undefined>>;

const fill = (t: string, inputs: Inputs, encode: boolean): string =>
  t.replace(PLACEHOLDER, (_m, k: string) => {
    const v = inputs[k];
    const s = v === undefined ? '' : String(v);
    if (encode && s.includes('/')) throw new ConnectorError('DENIED', `“${k}” holds a "/" and cannot go in a path`, 'none');
    return encode ? encodeURIComponent(s) : s;
  });

/** The exact request XO would send for these inputs (no address or key): what a manager confirms. */
export function requestFor(o: IntegrationOperation, inputs: Inputs, contract: CapabilityContract = contractById(o.capability)!) {
  const types = new Map(contract.inputs.map((i) => [i.name, i.type]));
  const body: Record<string, Json> = {};
  for (const [k, t] of Object.entries(o.body ?? {})) {
    const only = /^\{([^{}]{1,60})\}$/.exec(t);
    const v = only !== null ? inputs[only[1]!] : undefined;
    body[k] =
      only !== null && types.get(only[1]!) === 'number' && v !== undefined && v !== '' && Number.isFinite(Number(v))
        ? Number(v)
        : fill(t, inputs, false);
  }
  const query: Record<string, string> = {};
  for (const [k, t] of Object.entries(o.query ?? {})) query[k] = fill(t, inputs, false);
  return {
    method: o.method,
    path: fill(o.path, inputs, true),
    ...(Object.keys(query).length > 0 ? { query } : {}),
    ...(o.method !== 'GET' && Object.keys(body).length > 0 ? { body } : {}),
    // what a manager confirms includes how it is sent (left out for JSON, so earlier confirmations still match)
    ...(o.method !== 'GET' && o.bodyFormat === 'form' ? { format: 'form' as const } : {}),
    ...(o.method !== 'GET' && o.bodyFormat === 'multipart' ? { format: 'multipart' as const } : {}),
    ...(o.files !== undefined ? { files: Object.fromEntries(Object.entries(o.files).map(([k, t]) => [k, fill(t, inputs, false)])) } : {}),
  };
}

export const requestDigest = (r: ReturnType<typeof requestFor>): string =>
  `sha256:${createHash('sha256').update(JSON.stringify(r)).digest('hex')}`;

function pointer(body: unknown, p: string): unknown {
  let v: unknown = body;
  for (const part of p
    .split('/')
    .slice(1)
    .map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'))) {
    if (v === null || typeof v !== 'object') return undefined;
    v = Array.isArray(v) ? v[Number(part)] : (v as Record<string, unknown>)[part];
  }
  return v;
}

export interface CallResult {
  readonly status: number;
  readonly ok: boolean;
  /** The contract's outputs as read from the answer (text; a flag as "yes" or "no"). */
  readonly outputs: Readonly<Record<string, string>>;
}

/** Turns an answer's value into a cell: flags as yes/no, everything else as text. */
function cell(v: unknown, flag: boolean): string {
  if (v === undefined || v === null) return '';
  if (flag) {
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    const s = String(v).toLowerCase();
    if (['true', 'yes', 'y', '1', 'paid', 'ok', 'success', 'succeeded', 'found', 'done', 'settled', 'complete', 'completed'].includes(s))
      return 'yes';
    if (
      [
        'false',
        'no',
        'n',
        '0',
        'unpaid',
        'failed',
        'not_found',
        'missing',
        'pending',
        'open',
        'due',
        // states payment systems report for money not (yet) received
        'canceled',
        'cancelled',
        'processing',
        'incomplete',
        'declined',
        'void',
        'voided',
        'requires_payment_method',
        'requires_confirmation',
        'requires_action',
        'requires_capture',
      ].includes(s)
    )
      return 'no';
    return s;
  }
  return typeof v === 'object' ? JSON.stringify(v).slice(0, 500) : String(v).slice(0, 500);
}

/** Calls one operation for one row's inputs. Tests may allow private addresses (a local fake system). */
export async function callOperation(
  c: Ctx,
  integrationId: string,
  operationId: string,
  inputs: Inputs,
  opts: { readonly idempotencyKey?: string; readonly egress?: Partial<EgressPolicy>; readonly signal?: AbortSignal } = {},
): Promise<CallResult> {
  const s = (await readAll(c)).find((x) => x.integrationId === integrationId);
  if (s === undefined) throw new ConnectorError('DENIED', 'the integration was removed', 'none');
  const o = s.operations.find((x) => x.operationId === operationId);
  if (o === undefined) throw new ConnectorError('DENIED', 'the operation was removed from the integration', 'none');
  const contract = contractById(o.capability)!;
  // D7: in a sandbox the call is captured, exactly as it would go, and answered 200 with empty outputs; nothing leaves
  if (isSandbox(c.workspace)) {
    const req = requestFor(o, inputs, contract);
    await capture(c.workspace, c.dataConfig, {
      kind: 'call',
      at: new Date().toISOString(),
      integration: s.name,
      operation: o.label,
      method: o.method,
      path: req.path,
      ...(req.query !== undefined ? { query: req.query as Record<string, string> } : {}),
      ...(req.body !== undefined ? { body: req.body } : {}),
    });
    return {
      status: 200,
      ok: true,
      outputs: Object.fromEntries(Object.entries(o.outputs).map(([k, p]) => [k, p === 'status' ? '200' : ''])),
    };
  }
  const secrets = await unseal(c, s, 'call');
  const base = new URL(secrets.baseUrl);
  const req = requestFor(o, inputs, contract);
  const prefix = base.pathname.replace(/\/+$/, '');
  const fullPath = `${prefix}${req.path}`;
  const files = o.files !== undefined ? await filesFor(c, req.files ?? {}) : undefined;
  const flags = new Set(contract.outputs.filter((x) => x.role === 'flag').map((x) => x.name));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.pagination !== undefined ? 60_000 : 20_000);
  const signal = opts.signal ?? ctl.signal;
  const attempt = async (token: string | undefined): Promise<{ status: number; ok: boolean; body: unknown }> => {
    const conn = httpConnector(
      {
        baseUrl: base.origin,
        methods: [o.method],
        pathPatterns: [fullPath],
        maxResponseBytes: 1_048_576,
        ...(o.bodyFormat === 'multipart' ? { maxRequestBytes: 11 * 1_048_576 } : {}),
        ...(s.auth.kind !== 'none' ? { bearerSecret: 'KEY' } : {}),
        ...(s.auth.kind === 'header' ? { secretHeader: s.auth.header } : {}),
        ...(opts.egress?.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}),
        ...(o.bodyFormat === 'form' || o.bodyFormat === 'multipart' ? { bodyEncoding: o.bodyFormat } : {}),
      },
      {},
    );
    const ctx: OperationContext = {
      ...(opts.idempotencyKey !== undefined ? { idempotencyKey: opts.idempotencyKey } : {}),
      runId: 'capability',
      stepId: o.operationId,
      signal,
      secret: () => token ?? secrets.key ?? '',
    };
    const once = async (query: Readonly<Record<string, string>> | undefined) => {
      const args: Record<string, Json> = { path: fullPath, ...(query !== undefined ? { query } : {}) };
      const out = (
        o.method === 'GET'
          ? await conn.operations['get']!.execute(args, ctx)
          : await conn.operations['send']!.execute(
              {
                ...args,
                method: o.method,
                ...(req.body !== undefined ? { body: req.body } : {}),
                ...(files !== undefined ? { files: files as unknown as Json } : {}),
              },
              ctx,
            )
      ) as { status: number; ok: boolean; body: unknown };
      return { ...out, body: readAnswer(out.body, o.responseFormat) };
    };
    const g = o.pagination;
    if (g === undefined) return once(req.query);
    // C13: a cursor, page after page, until there is no next cursor, the item is found, or the page limit
    const want = g.find !== undefined ? fill(g.find.equals, inputs, false) : undefined;
    const items: unknown[] = [];
    let cursor: string | undefined;
    let last: { status: number; ok: boolean; body: unknown } | undefined;
    for (let page = 0; page < (g.maxPages ?? 20); page++) {
      last = await once({ ...(req.query ?? {}), ...(cursor !== undefined ? { [g.cursorParam]: cursor } : {}) });
      if (!last.ok) return last;
      const got = pointer(last.body, g.items);
      const list = Array.isArray(got) ? got : [];
      if (want !== undefined) {
        const hit = list.find((it) => String(pointer(it, g.find!.field) ?? '') === want);
        if (hit !== undefined) return { status: last.status, ok: true, body: hit };
      } else items.push(...list.slice(0, 10_000 - items.length));
      const next = pointer(last.body, g.nextCursor);
      if (next === undefined || next === null || next === '' || list.length === 0) break;
      cursor = String(next);
    }
    return want !== undefined
      ? { status: last?.status ?? 200, ok: true, body: {} }
      : { status: last?.status ?? 200, ok: true, body: { items, count: items.length } };
  };
  try {
    let out: { status: number; ok: boolean; body: unknown };
    if (s.auth.kind === 'oauth2') {
      out = await attempt(await accessToken(c, s.integrationId, opts.egress, false));
      // an access token the system no longer takes: refresh once and try again (a 401 means nothing was done)
      if (out.status === 401) out = await attempt(await accessToken(c, s.integrationId, opts.egress, true));
    } else out = await attempt(undefined);
    const outputs: Record<string, string> = {};
    for (const [k, p] of Object.entries(o.outputs))
      outputs[k] = p === 'status' ? String(out.status) : cell(p === '/' ? out.body : pointer(out.body, p), flags.has(k));
    return { status: out.status, ok: out.ok, outputs };
  } finally {
    clearTimeout(timer);
  }
}

/** C13: an answer as data: XML read into JSON, text kept as text, JSON as parsed. */
function readAnswer(body: unknown, format: IntegrationOperation['responseFormat']): unknown {
  if (format === 'xml' && typeof body === 'string') {
    try {
      return xmlToJson(body);
    } catch (e) {
      throw new ConnectorError('FAILED', `the answer is not XML XO can read: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (format === 'text') return typeof body === 'string' ? body : JSON.stringify(body);
  return body;
}

/** C13: the workspace documents a multipart upload attaches, each named by its source id or file name. */
async function filesFor(c: Ctx, named: Readonly<Record<string, string>>): Promise<MultipartFile[]> {
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const listed = await store.list();
  const all = listed.ok ? listed.value.filter((r) => r.retired === undefined) : [];
  const out: MultipartFile[] = [];
  let total = 0;
  for (const [field, ref] of Object.entries(named)) {
    const r = all.find((x) => x.sourceId === ref) ?? [...all].reverse().find((x) => x.originalFilename === ref);
    if (r === undefined) throw new ConnectorError('DENIED', `no document “${ref.slice(0, 80)}” to attach`, 'none');
    const bytes = await store.getContent(r.sourceId);
    if (!bytes.ok) throw new ConnectorError('DENIED', `the document “${r.originalFilename}” could not be read`, 'none');
    total += bytes.value.byteLength;
    if (total > 10 * 1_048_576) throw new ConnectorError('DENIED', 'the files to attach are over 10 MB', 'none');
    out.push({
      field,
      filename: r.originalFilename.replace(/["\r\n\\]/g, '_').slice(0, 200),
      contentType: /^[a-z]+\/[A-Za-z0-9.+-]+$/.test(r.mediaType) ? r.mediaType : 'application/octet-stream',
      base64: Buffer.from(bytes.value).toString('base64'),
    });
  }
  return out;
}

const tokenLocks = new Map<string, Promise<unknown>>();

/**
 * C13: the access token for an OAuth 2 integration: the one held while it has more than a minute left, else a fresh one from the
 * refresh token (and a rotated refresh token kept). One refresh at a time per integration in this process.
 */
async function accessToken(c: Ctx, integrationId: string, egress: Partial<EgressPolicy> | undefined, force: boolean): Promise<string> {
  const lockKey = `${c.dataConfig.dataRootDir}\u0000${c.workspace.workspaceId}\u0000${integrationId}`;
  const run = (tokenLocks.get(lockKey) ?? Promise.resolve()).then(async () => {
    const s = (await readAll(c)).find((x) => x.integrationId === integrationId);
    if (s === undefined || s.auth.kind !== 'oauth2') throw new ConnectorError('DENIED', 'the integration was removed', 'none');
    const auth = s.auth;
    const secrets = await unseal(c, s, 'token');
    if (!force && secrets.accessToken !== undefined && Date.parse(secrets.accessExpiresAt ?? '') - 60_000 > Date.now())
      return secrets.accessToken;
    if (secrets.refreshToken === undefined)
      throw new ConnectorError('DENIED', 'the integration has no refresh token: connect it again', 'none');
    const t = new URL(auth.tokenUrl);
    const basic = auth.clientAuth === 'basic';
    const conn = httpConnector(
      {
        baseUrl: t.origin,
        methods: ['POST'],
        pathPatterns: [t.pathname],
        maxResponseBytes: 65_536,
        bodyEncoding: 'form',
        ...(basic ? { bearerSecret: 'BASIC', secretHeader: 'Authorization' } : {}),
        ...(egress?.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}),
      },
      {},
    );
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    let out: { status: number; ok: boolean; body: unknown };
    try {
      out = (await conn.operations['send']!.execute(
        {
          path: t.pathname,
          method: 'POST',
          ...(t.search !== '' ? { query: Object.fromEntries(t.searchParams) } : {}),
          body: {
            grant_type: 'refresh_token',
            refresh_token: secrets.refreshToken,
            client_id: auth.clientId,
            ...(!basic && secrets.key !== undefined ? { client_secret: secrets.key } : {}),
            ...(auth.scope !== undefined ? { scope: auth.scope } : {}),
          },
        },
        {
          runId: 'oauth',
          stepId: 'refresh',
          signal: ctl.signal,
          secret: () => `Basic ${Buffer.from(`${auth.clientId}:${secrets.key ?? ''}`).toString('base64')}`,
        },
      )) as { status: number; ok: boolean; body: unknown };
    } finally {
      clearTimeout(timer);
    }
    const b = (
      typeof out.body === 'string'
        ? (() => {
            try {
              return JSON.parse(out.body as string) as unknown;
            } catch {
              return {};
            }
          })()
        : out.body
    ) as Record<string, unknown>;
    const token = typeof b?.['access_token'] === 'string' ? b['access_token'] : undefined;
    if (!out.ok || token === undefined)
      throw new ConnectorError(
        'DENIED',
        `the token endpoint answered ${out.status} without an access token: the integration must be connected again`,
        'none',
      );
    const seconds = Number(b['expires_in'] ?? 3600);
    const next: Secrets = {
      ...secrets,
      accessToken: token,
      accessExpiresAt: new Date(Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000).toISOString(),
      ...(typeof b['refresh_token'] === 'string' && b['refresh_token'].length >= 8 ? { refreshToken: b['refresh_token'] } : {}),
    };
    const sealed = await seal(c, integrationId, next);
    await change(c, integrationId, (x) => ({ ...x, sealed }));
    return token;
  });
  tokenLocks.set(
    lockKey,
    run.catch(() => undefined),
  );
  return run;
}

/**
 * ADR 0093: reads one JSON document from an integration's own address (an application's manifest), with its key, through the
 * same pinned egress as every call. Only a GET, only that exact path, at most 256 KB.
 */
export async function getFromIntegration(
  c: Ctx,
  integrationId: string,
  path: string,
  opts: { readonly egress?: Partial<EgressPolicy> } = {},
): Promise<{ readonly status: number; readonly body: unknown }> {
  const s = (await readAll(c)).find((x) => x.integrationId === integrationId);
  if (s === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such integration');
  const secrets = await unseal(c, s, 'read');
  const base = new URL(secrets.baseUrl);
  const fullPath = `${base.pathname.replace(/\/+$/, '')}${path}`;
  const conn = httpConnector(
    {
      baseUrl: base.origin,
      methods: ['GET'],
      pathPatterns: [fullPath],
      maxResponseBytes: 262_144,
      ...(s.auth.kind !== 'none' ? { bearerSecret: 'KEY' } : {}),
      ...(s.auth.kind === 'header' ? { secretHeader: s.auth.header } : {}),
      ...(opts.egress?.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}),
    },
    {},
  );
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const out = (await conn.operations['get']!.execute(
      { path: fullPath },
      { runId: 'application', stepId: 'manifest', signal: ctl.signal, secret: () => secrets.key ?? '' },
    )) as { status: number; body: unknown };
    return { status: out.status, body: out.body };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Checking

/**
 * A manager checks an operation before XO uses it. A read is called once with the sample (its answer's outputs are shown); a
 * change is never called: the manager confirms the exact request XO would send for the sample, by its digest.
 */
export async function verifyOperation(
  c: Ctx,
  integrationId: string,
  operationId: string,
  i: { readonly sample: Inputs; readonly by: string; readonly confirm?: string; readonly egress?: Partial<EgressPolicy> },
): Promise<
  | {
      readonly verified: true;
      readonly operation: IntegrationOperation;
      readonly result?: CallResult;
      readonly request?: ReturnType<typeof requestFor>;
    }
  | { readonly verified: false; readonly request: ReturnType<typeof requestFor>; readonly digest: string; readonly why: string }
> {
  const s = await getIntegration(c, integrationId);
  const o = s?.operations.find((x) => x.operationId === operationId);
  if (s === undefined || o === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such integration operation');
  const contract = contractById(o.capability)!;
  const missing = contract.inputs.filter((x) => x.required && (i.sample[x.name] === undefined || i.sample[x.name] === ''));
  if (missing.length > 0) bad(`the sample needs ${missing.map((x) => `“${x.name}”`).join(', ')}`);
  const at = new Date().toISOString();
  if (contract.sideEffect === 'none') {
    let result: CallResult;
    try {
      result = await callOperation(c, integrationId, operationId, i.sample, i.egress !== undefined ? { egress: i.egress } : {});
    } catch (e) {
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `the check call failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!result.ok) throw new XoError(ErrorCode.PRECONDITION_FAILED, `the system answered ${result.status}: the operation is not checked`);
    const verified = { by: i.by, at, how: 'live_read' as const, saw: `status ${result.status}` };
    const next = await change(c, integrationId, (x) => ({
      ...x,
      operations: x.operations.map((y) => (y.operationId === operationId ? { ...y, verified } : y)),
    }));
    return { verified: true, operation: next.operations.find((y) => y.operationId === operationId)!, result };
  }
  const request = requestFor(o, i.sample, contract);
  const digest = requestDigest(request);
  if (i.confirm !== digest)
    return {
      verified: false,
      request,
      digest,
      why: 'nothing was sent: confirm this is the request the system expects (send its "confirm" value back)',
    };
  const verified = { by: i.by, at, how: 'confirmed_request' as const, saw: digest };
  const next = await change(c, integrationId, (x) => ({
    ...x,
    operations: x.operations.map((y) => (y.operationId === operationId ? { ...y, verified } : y)),
  }));
  return { verified: true, operation: next.operations.find((y) => y.operationId === operationId)!, request };
}
