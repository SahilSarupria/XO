import { capture, isSandbox } from '../sandbox/sandbox.js';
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
import { ConnectorError, httpConnector, tenantKey, type EgressPolicy, type Json, type OperationContext } from '@xo/connectors';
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
  readonly bodyFormat?: 'json' | 'form';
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
  readonly auth: { readonly kind: 'bearer' } | { readonly kind: 'header'; readonly header: string } | { readonly kind: 'none' };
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
  readonly key?: string;
}
async function seal(c: Ctx, id: string, s: Secrets): Promise<Stored['sealed']> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await key(c), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(JSON.stringify(s), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
async function unseal(c: Ctx, s: Stored): Promise<Secrets> {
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
    if (p !== 'status' && !/^(\/[^/~]*(~[01][^/~]*)*)+$/.test(p)) bad(`where “${k}” is must be a JSON pointer (/data/id) or status`);
  }
  // a receipt must be read from the answer, or XO could not tell it happened
  if (c.verification.kind === 'receipt' && (o.outputs ?? {})[c.verification.field] === undefined)
    bad(`say where “${c.verification.field}” is in the answer: XO checks it to know the change happened`);
  if (o.bodyFormat !== undefined && o.bodyFormat !== 'json' && o.bodyFormat !== 'form') bad('"bodyFormat" is json or form');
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
    ...(o.bodyFormat === 'form' ? { bodyFormat: 'form' as const } : {}),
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
    auth: i.auth,
    operations: [],
    addedBy: i.by,
    addedAt: new Date().toISOString(),
    sealed: await seal(c, id, {
      baseUrl: i.url.replace(/\/+$/, ''),
      ...(i.key !== undefined && i.auth.kind !== 'none' ? { key: i.key } : {}),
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
  const secrets = await unseal(c, s);
  const base = new URL(secrets.baseUrl);
  const req = requestFor(o, inputs, contract);
  const prefix = base.pathname.replace(/\/+$/, '');
  const fullPath = `${prefix}${req.path}`;
  const conn = httpConnector(
    {
      baseUrl: base.origin,
      methods: [o.method],
      pathPatterns: [fullPath],
      maxResponseBytes: 1_048_576,
      ...(s.auth.kind !== 'none' ? { bearerSecret: 'KEY' } : {}),
      ...(s.auth.kind === 'header' ? { secretHeader: s.auth.header } : {}),
      ...(opts.egress?.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}),
      ...(o.bodyFormat === 'form' ? { bodyEncoding: 'form' as const } : {}),
    },
    {},
  );
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  const signal = opts.signal ?? ctl.signal;
  try {
    const ctx: OperationContext = {
      ...(opts.idempotencyKey !== undefined ? { idempotencyKey: opts.idempotencyKey } : {}),
      runId: 'capability',
      stepId: o.operationId,
      signal,
      secret: () => secrets.key ?? '',
    };
    const args: Record<string, Json> = { path: fullPath, ...(req.query !== undefined ? { query: req.query } : {}) };
    const out = (
      o.method === 'GET'
        ? await conn.operations['get']!.execute(args, ctx)
        : await conn.operations['send']!.execute({ ...args, method: o.method, ...(req.body !== undefined ? { body: req.body } : {}) }, ctx)
    ) as {
      status: number;
      ok: boolean;
      body: unknown;
    };
    const flags = new Set(contract.outputs.filter((x) => x.role === 'flag').map((x) => x.name));
    const outputs: Record<string, string> = {};
    for (const [k, p] of Object.entries(o.outputs))
      outputs[k] = p === 'status' ? String(out.status) : cell(pointer(out.body, p), flags.has(k));
    return { status: out.status, ok: out.ok, outputs };
  } finally {
    clearTimeout(timer);
  }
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
  const secrets = await unseal(c, s);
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
