/**
 * ADR 0093 — Application XOs: an application describes itself to XO, and XO plugs what it can do into the capability registry.
 *
 * An application publishes a manifest at `<its API address>/.well-known/xo-application.json` (format `xo.application/1`): what it
 * is, the things it keeps (entities, with their fields' roles), the operations its API offers, each mapped to one of XO's
 * capability contracts with its exact request, and the events it can send XO. A manager attaches it with its address and key; XO
 * fetches the manifest, checks every operation against its contract, and declares them as the application's integration
 * operations. Discovered is not permitted: every operation starts NOT checked, and a manager checks each one (a live read, or the
 * exact request of a change) before any workflow may use it, as for any integration (ADR 0092).
 *
 * When the application changes, XO fetches the manifest again (a manager asks, or the application says it changed) and keeps
 * what changed as a proposed upgrade: operations added, removed or changed, entities and events. Nothing changes until a manager
 * applies it by its digest; then a changed operation is not checked any more, so a workflow that used it stops before using it
 * until a manager checks it again.
 *
 * The application gets its own key for XO's app-facing API (app-routes.ts), shown once; only its hash is kept.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROLES, SYSTEM_KINDS, type Role, type SystemKind } from '@xo/capability-registry';
import type { EgressPolicy } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import { engineDir } from '../constructed/engine.js';
import {
  addIntegration,
  checkOperation,
  getFromIntegration,
  getIntegration,
  listIntegrations,
  putOperation,
  removeIntegration,
  removeOperation,
  setIntegrationIdentity,
  type Ctx,
  type Integration,
  type IntegrationOperation,
  type Method,
} from './integrations.js';

export const MANIFEST_PATH = '/.well-known/xo-application.json';
export const MANIFEST_FORMAT = 'xo.application/1';

export interface AppEntity {
  readonly name: string;
  readonly plural?: string;
  readonly key?: string;
  readonly fields: readonly { readonly name: string; readonly role: Role }[];
}
export interface AppOperation {
  readonly id: string;
  readonly capability: string;
  readonly label: string;
  readonly method: Method;
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly body?: Readonly<Record<string, string>>;
  readonly bodyFormat?: 'json' | 'form' | 'multipart' | 'xml';
  readonly files?: Readonly<Record<string, string>>;
  readonly responseFormat?: 'json' | 'xml' | 'text';
  readonly pagination?: NonNullable<IntegrationOperation['pagination']>;
  readonly outputs: Readonly<Record<string, string>>;
  readonly maxAmount?: number;
  readonly maxRunTotal?: number;
}
export interface AppEvent {
  readonly name: string;
  readonly entity?: string;
  readonly description?: string;
}
export interface ApplicationManifest {
  readonly format: typeof MANIFEST_FORMAT;
  readonly name: string;
  readonly version: string;
  readonly system: SystemKind;
  readonly description?: string;
  readonly entities: readonly AppEntity[];
  readonly operations: readonly AppOperation[];
  readonly events: readonly AppEvent[];
}

export interface ManifestDiff {
  readonly from: string;
  readonly to: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
  readonly entities: { readonly added: readonly string[]; readonly removed: readonly string[]; readonly changed: readonly string[] };
  readonly events: { readonly added: readonly string[]; readonly removed: readonly string[] };
}

export interface Subscription {
  readonly event: string;
  readonly workflowId: string;
  readonly by: string;
  readonly at: string;
}

export interface Application {
  readonly applicationId: string;
  readonly integrationId: string;
  readonly name: string;
  readonly version: string;
  readonly system: SystemKind;
  readonly description?: string;
  readonly digest: string;
  readonly manifest: ApplicationManifest;
  /** The application's operation ids and the integration operations XO declared for them. */
  readonly operations: readonly { readonly id: string; readonly operationId: string }[];
  readonly subscriptions: readonly Subscription[];
  readonly attachedBy: string;
  readonly attachedAt: string;
  readonly syncedAt: string;
  readonly pending?: {
    readonly digest: string;
    readonly manifest: ApplicationManifest;
    readonly diff: ManifestDiff;
    readonly foundAt: string;
  };
}
interface Stored extends Application {
  /** sha256 of the application's key for XO's app-facing API. */
  readonly keyHash: string;
}

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const file = (c: Ctx) => join(engineDir(c, 'applications'), 'applications.json');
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
const view = ({ keyHash: _k, ...a }: Stored): Application => a;

// ---------------------------------------------------------------------------------------------------------------------------
// The manifest

const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;
const ID = /^[a-z][a-z0-9_.-]{0,59}$/;
const str = (v: unknown, what: string, max = 200): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : bad(`${what} is text of up to ${max} characters`);
const strRecord = (v: unknown, what: string): Record<string, string> | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.values(v).some((x) => typeof x !== 'string'))
    bad(`${what} is an object of text values`);
  return v as Record<string, string>;
};
const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : typeof v === 'object' && v !== null
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
      : JSON.stringify(v);
export const manifestDigest = (m: ApplicationManifest): string => `sha256:${createHash('sha256').update(canonical(m)).digest('hex')}`;

/**
 * A manifest checked and normalised, or a refusal that says what is wrong. Every operation is checked against its capability
 * contract exactly as a manager's own declaration would be (checkOperation): reads are GETs, changes are not, every required
 * input is sent, outputs are where the answer says, money has its limits.
 */
export function checkManifest(raw: unknown): ApplicationManifest {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) bad('the manifest is not a JSON object');
  const m = raw as Record<string, unknown>;
  if (m['format'] !== MANIFEST_FORMAT) bad(`the manifest's "format" is not "${MANIFEST_FORMAT}"`);
  const name = str(m['name'], 'the application’s "name"', 60);
  if (!NAME.test(name)) bad('the application’s "name" uses letters, digits, spaces, dots, dashes and underscores');
  const version = str(m['version'], '"version"', 40);
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]{1,30})?$/.test(version)) bad('"version" is a semantic version (2.1.0)');
  const system = m['system'];
  if (!SYSTEM_KINDS.includes(system as SystemKind) || system === 'native')
    bad(`"system" is one of ${SYSTEM_KINDS.filter((s) => s !== 'native').join(', ')}`);
  const list = (v: unknown, what: string, max: number): unknown[] =>
    v === undefined ? [] : Array.isArray(v) && v.length <= max ? v : bad(`"${what}" is a list of at most ${max}`);
  const entities = list(m['entities'], 'entities', 40).map((e, i): AppEntity => {
    const x = (e ?? {}) as Record<string, unknown>;
    const fields = list(x['fields'], `entities[${i}].fields`, 80).map((f) => {
      const y = (f ?? {}) as Record<string, unknown>;
      const role = y['role'];
      if (!ROLES.includes(role as Role)) bad(`a field of entity ${i + 1} has the unknown role “${String(role)}”`);
      return { name: str(y['name'], 'a field name', 80), role: role as Role };
    });
    return {
      name: str(x['name'], 'an entity name', 60),
      ...(x['plural'] !== undefined ? { plural: str(x['plural'], 'an entity plural', 60) } : {}),
      ...(x['key'] !== undefined ? { key: str(x['key'], 'an entity key', 80) } : {}),
      fields,
    };
  });
  const seen = new Set<string>();
  const operations = list(m['operations'], 'operations', 40).map((o, i): AppOperation => {
    const x = (o ?? {}) as Record<string, unknown>;
    const id = str(x['id'], `operations[${i}].id`, 60);
    if (!ID.test(id)) bad(`operation id “${id}” uses lower-case letters, digits, dots, dashes and underscores`);
    if (seen.has(id)) bad(`operation id “${id}” is declared twice`);
    seen.add(id);
    const num = (k: string) => (x[k] === undefined ? undefined : typeof x[k] === 'number' ? (x[k] as number) : bad(`"${k}" is a number`));
    const query = strRecord(x['query'], `operation “${id}” query`);
    const body = strRecord(x['body'], `operation “${id}” body`);
    const maxAmount = num('maxAmount');
    const maxRunTotal = num('maxRunTotal');
    let checked: Omit<IntegrationOperation, 'operationId' | 'verified'>;
    try {
      checked = checkOperation({
        capability: str(x['capability'], `operation “${id}” capability`, 120),
        label: str(x['label'], `operation “${id}” label`, 80),
        method: (typeof x['method'] === 'string' ? x['method'].toUpperCase() : '') as Method,
        path: str(x['path'], `operation “${id}” path`, 300),
        ...(query !== undefined ? { query } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(x['bodyFormat'] !== undefined ? { bodyFormat: x['bodyFormat'] as 'json' | 'form' } : {}),
        outputs: strRecord(x['outputs'], `operation “${id}” outputs`) ?? {},
        ...(maxAmount !== undefined ? { maxAmount } : {}),
        ...(maxRunTotal !== undefined ? { maxRunTotal } : {}),
      });
    } catch (e) {
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `operation “${id}”: ${(e as Error).message}`);
    }
    return { id, ...checked };
  });
  const events = list(m['events'], 'events', 40).map((e): AppEvent => {
    const x = (e ?? {}) as Record<string, unknown>;
    const n = str(x['name'], 'an event name', 80);
    if (!/^[a-z][a-z0-9_.-]{0,79}$/.test(n)) bad(`event “${n}” uses lower-case letters, digits, dots, dashes and underscores`);
    return {
      name: n,
      ...(x['entity'] !== undefined ? { entity: str(x['entity'], 'an event entity', 60) } : {}),
      ...(x['description'] !== undefined ? { description: str(x['description'], 'an event description', 300) } : {}),
    };
  });
  if (new Set(events.map((e) => e.name)).size !== events.length) bad('an event is declared twice');
  return {
    format: MANIFEST_FORMAT,
    name,
    version,
    system: system as SystemKind,
    ...(m['description'] !== undefined ? { description: str(m['description'], '"description"', 500) } : {}),
    entities,
    operations,
    events,
  };
}

/** What changed between two versions of an application's manifest. */
export function diffManifests(a: ApplicationManifest, b: ApplicationManifest): ManifestDiff {
  const ops = (m: ApplicationManifest) => new Map(m.operations.map((o) => [o.id, canonical(o)]));
  const ents = (m: ApplicationManifest) => new Map(m.entities.map((e) => [e.name, canonical(e)]));
  const cmp = (x: Map<string, string>, y: Map<string, string>) => ({
    added: [...y.keys()].filter((k) => !x.has(k)),
    removed: [...x.keys()].filter((k) => !y.has(k)),
    changed: [...y.keys()].filter((k) => x.has(k) && x.get(k) !== y.get(k)),
  });
  const o = cmp(ops(a), ops(b));
  const ev = (m: ApplicationManifest) => new Set(m.events.map((e) => e.name));
  return {
    from: a.version,
    to: b.version,
    ...o,
    entities: cmp(ents(a), ents(b)),
    events: { added: [...ev(b)].filter((k) => !ev(a).has(k)), removed: [...ev(a)].filter((k) => !ev(b).has(k)) },
  };
}

async function fetchManifest(c: Ctx, integrationId: string, egress?: Partial<EgressPolicy>): Promise<ApplicationManifest> {
  let got: { status: number; body: unknown };
  try {
    got = await getFromIntegration(c, integrationId, MANIFEST_PATH, egress !== undefined ? { egress } : {});
  } catch (e) {
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `XO could not reach the application: ${(e as Error).message}`);
  }
  if (got.status !== 200) throw new XoError(ErrorCode.PRECONDITION_FAILED, `the application answered ${got.status} for ${MANIFEST_PATH}`);
  return checkManifest(got.body);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Attaching, syncing, upgrading

export const APP_KEY = /^xoapp\.([A-Za-z0-9_-]{1,64})\.(app_[0-9a-f]{24})\.[A-Za-z0-9_-]{43}$/;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
function newAppKey(workspaceId: string, applicationId: string): { key: string; hash: string } {
  const key = `xoapp.${workspaceId}.${applicationId}.${randomBytes(32).toString('base64url')}`;
  return { key, hash: sha256(key) };
}

export async function listApplications(c: Ctx): Promise<Application[]> {
  return (await readAll(c)).map(view);
}
export async function getApplication(c: Ctx, id: string): Promise<Application> {
  const a = (await readAll(c)).find((x) => x.applicationId === id);
  if (a === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such application');
  return view(a);
}

/** Declares (or re-declares) an application's operations on its integration: every one starts not checked. */
async function declareOperations(c: Ctx, integrationId: string, ops: readonly AppOperation[]) {
  const out: { id: string; operationId: string }[] = [];
  for (const { id, ...o } of ops) {
    const op = await putOperation(c, integrationId, o);
    out.push({ id, operationId: op.operationId });
  }
  return out;
}

/**
 * Attaches an application: its address and key are sealed like any integration's; its manifest is fetched and checked; its
 * operations are declared, none checked. Returns the application and its key for XO's app-facing API, shown this once.
 */
export async function attachApplication(
  c: Ctx,
  i: {
    readonly url: string;
    readonly auth: Integration['auth'];
    readonly key?: string;
    readonly by: string;
    readonly egress?: Partial<EgressPolicy>;
  },
): Promise<{ readonly application: Application; readonly appKey: string }> {
  const all = await readAll(c);
  if (all.length >= 20) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a workspace has at most 20 applications');
  // the integration is declared under a placeholder name first, so its key is sealed before anything is fetched with it
  const temp = await addIntegration(c, {
    name: `application ${randomBytes(4).toString('hex')}`,
    system: 'any',
    url: i.url,
    auth: i.auth,
    ...(i.key !== undefined ? { key: i.key } : {}),
    by: i.by,
    ...(i.egress?.allowPrivateNetwork === true ? { allowPrivate: true } : {}),
  });
  try {
    const manifest = await fetchManifest(c, temp.integrationId, i.egress);
    if (all.some((a) => a.name.toLowerCase() === manifest.name.toLowerCase()))
      throw new XoError(ErrorCode.ALREADY_EXISTS, `an application named “${manifest.name}” is already attached`);
    await renameIntegration(c, temp.integrationId, manifest.name, manifest.system);
    const operations = await declareOperations(c, temp.integrationId, manifest.operations);
    const applicationId = `app_${randomBytes(12).toString('hex')}`;
    const { key, hash } = newAppKey(c.workspace.workspaceId, applicationId);
    const at = new Date().toISOString();
    const stored: Stored = {
      applicationId,
      integrationId: temp.integrationId,
      name: manifest.name,
      version: manifest.version,
      system: manifest.system,
      ...(manifest.description !== undefined ? { description: manifest.description } : {}),
      digest: manifestDigest(manifest),
      manifest,
      operations,
      subscriptions: [],
      attachedBy: i.by,
      attachedAt: at,
      syncedAt: at,
      keyHash: hash,
    };
    await writeAll(c, [...all, stored]);
    return { application: view(stored), appKey: key };
  } catch (e) {
    await removeIntegration(c, temp.integrationId).catch(() => undefined);
    throw e;
  }
}

async function renameIntegration(c: Ctx, id: string, name: string, system: SystemKind): Promise<void> {
  // integrations.ts keeps names unique; a clash with a manager's own integration is said, not overwritten
  if ((await listIntegrations(c)).some((x) => x.integrationId !== id && x.name.toLowerCase() === name.toLowerCase()))
    throw new XoError(ErrorCode.ALREADY_EXISTS, `an integration is already named “${name}”`);
  await setIntegrationIdentity(c, id, name, system);
}

/** Fetches the manifest again; a different one is kept as a proposed upgrade with what changed. Nothing else changes. */
export async function syncApplication(
  c: Ctx,
  id: string,
  egress?: Partial<EgressPolicy>,
): Promise<{ readonly application: Application; readonly changed: boolean }> {
  const a = await getApplication(c, id);
  const manifest = await fetchManifest(c, a.integrationId, egress);
  const digest = manifestDigest(manifest);
  const at = new Date().toISOString();
  const changed = digest !== a.digest;
  const next = await update(c, id, (s) => {
    const { pending: _p, ...rest } = s;
    return changed
      ? { ...rest, syncedAt: at, pending: { digest, manifest, diff: diffManifests(s.manifest, manifest), foundAt: at } }
      : { ...rest, syncedAt: at };
  });
  return { application: next, changed };
}

/**
 * Applies a proposed upgrade, confirmed by its digest: added operations are declared (not checked), removed ones are removed, and
 * changed ones are declared again, so they are not checked any more and no workflow uses them until a manager checks them.
 */
export async function upgradeApplication(c: Ctx, id: string, confirm: string): Promise<Application> {
  const a = await getApplication(c, id);
  if (a.pending === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'there is no upgrade to apply; sync the application first');
  if (confirm !== a.pending.digest)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'that is not the upgrade XO found (it may have changed again); sync and review it');
  const m = a.pending.manifest;
  const { added, removed, changed } = a.pending.diff;
  const byId = new Map(a.operations.map((o) => [o.id, o.operationId]));
  const before = new Map(a.manifest.operations.map((o) => [o.id, o]));
  // removed: gone; changed under the same contract and name: declared again in place (same operation, no longer checked), so the
  // workflows using it stop before it until a manager checks it, and run again once one has; renamed or re-mapped: replaced
  const replaced = changed.filter((id) => {
    const o = before.get(id);
    const n = m.operations.find((x) => x.id === id);
    return o === undefined || n === undefined || o.capability !== n.capability || o.label.toLowerCase() !== n.label.toLowerCase();
  });
  for (const r of [...removed, ...replaced]) {
    const opId = byId.get(r);
    if (opId !== undefined) await removeOperation(c, a.integrationId, opId);
    byId.delete(r);
  }
  const declared = await declareOperations(
    c,
    a.integrationId,
    m.operations.filter((o) => added.includes(o.id) || changed.includes(o.id)),
  );
  for (const d of declared) byId.set(d.id, d.operationId);
  await setIdentityIfNeeded(c, a.integrationId, m);
  return update(c, id, (s) => {
    const { pending: _p, ...rest } = s;
    return {
      ...rest,
      version: m.version,
      system: m.system,
      ...(m.description !== undefined ? { description: m.description } : {}),
      digest: manifestDigest(m),
      manifest: m,
      operations: m.operations.map((o) => ({ id: o.id, operationId: byId.get(o.id)! })),
      // a subscription to an event the application no longer sends ends with it
      subscriptions: s.subscriptions.filter((x) => m.events.some((e) => e.name === x.event)),
    };
  });
}

async function setIdentityIfNeeded(c: Ctx, integrationId: string, m: ApplicationManifest): Promise<void> {
  const i = await getIntegration(c, integrationId);
  if (i !== undefined && i.system !== m.system) await renameIntegration(c, integrationId, i.name, m.system);
}

async function update(c: Ctx, id: string, f: (s: Stored) => Stored): Promise<Application> {
  const all = await readAll(c);
  const s = all.find((x) => x.applicationId === id);
  if (s === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such application');
  const next = f(s);
  await writeAll(
    c,
    all.map((x) => (x.applicationId === id ? next : x)),
  );
  return view(next);
}

export async function detachApplication(c: Ctx, id: string): Promise<boolean> {
  const all = await readAll(c);
  const a = all.find((x) => x.applicationId === id);
  if (a === undefined) return false;
  await removeIntegration(c, a.integrationId);
  await writeAll(
    c,
    all.filter((x) => x.applicationId !== id),
  );
  return true;
}

/** A new key for the application's use of XO's API; the old one stops working at once. */
export async function rotateAppKey(c: Ctx, id: string): Promise<string> {
  const { key, hash } = newAppKey(c.workspace.workspaceId, id);
  await update(c, id, (s) => ({ ...s, keyHash: hash }));
  return key;
}

export async function subscribe(c: Ctx, id: string, event: string, workflowId: string, by: string): Promise<Application> {
  return update(c, id, (s) => {
    if (!s.manifest.events.some((e) => e.name === event)) bad(`“${s.name}” does not send “${event}”`);
    if (s.subscriptions.some((x) => x.event === event && x.workflowId === workflowId)) return s;
    if (s.subscriptions.length >= 50) bad('an application has at most 50 subscriptions');
    return { ...s, subscriptions: [...s.subscriptions, { event, workflowId, by, at: new Date().toISOString() }] };
  });
}
export async function unsubscribe(c: Ctx, id: string, event: string, workflowId: string): Promise<Application> {
  return update(c, id, (s) => ({
    ...s,
    subscriptions: s.subscriptions.filter((x) => !(x.event === event && x.workflowId === workflowId)),
  }));
}

/** The application an app key belongs to, or nothing (compared in constant time). */
export async function applicationForKey(c: Ctx, key: string): Promise<Application | undefined> {
  const m = APP_KEY.exec(key);
  if (m === null || m[1] !== c.workspace.workspaceId) return undefined;
  const a = (await readAll(c)).find((x) => x.applicationId === m[2]);
  if (a === undefined || !/^[0-9a-f]{64}$/.test(a.keyHash)) return undefined;
  return timingSafeEqual(Buffer.from(sha256(key), 'hex'), Buffer.from(a.keyHash, 'hex')) ? view(a) : undefined;
}

/** ADR 0094: an application XO could not reach on its own daily check is tried again the next day, not every tick. */
export async function markApplicationTried(c: Ctx, id: string, now: Date): Promise<void> {
  await update(c, id, (s) => ({ ...s, syncedAt: now.toISOString() }));
}
