/**
 * D4 — subscriptions to XO's own events: a run started or finished, an approval needed or decided, a question asked, a rule
 * that blocked something, a source synced, a message bounced. Each delivery is signed and retried.
 *
 * Producing. `emitEvent` appends an event to the workspace's outbox (`state/events/outbox/<segment>.jsonl`), but only while the
 * workspace has a subscription: a workspace nobody listens to writes nothing. Two sources feed it:
 *   - the workspace audit log (`publishAudit`, called after every append): a curated set of audit events map to public types;
 *   - the workflow engine (`constructed/engine.ts`): a run reaching an approval, and a run reaching an end state.
 * An event that can be produced twice (a run seen finished by a resume and by a recovery) carries a key; the same key always
 * gives the same event id, so a consumer that remembers ids sees it once, and the producer itself drops a repeat seen in 7 days.
 *
 * Payloads are ids, states and counts only, as the audit log's are: never a recipient, a value read from a document, a person's
 * name or a model's answer. A consumer that needs more reads it through the API with its own credentials.
 *
 * Delivering. Each subscription keeps a cursor into the outbox and receives its events in order. A delivery is an HTTPS POST,
 * signed the Standard Webhooks way (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256 of
 * "id.timestamp.body">`, the secret being `whsec_<base64 key>`), so any Standard Webhooks or Svix verifier checks it. A 2xx
 * answer is a delivery; anything else (a redirect included) is retried after 30 s, 2 min, 10 min, 1 h, 6 h and 24 h, then given up
 * and recorded; a subscription whose last 3 events were all given up, or whose endpoint answers 410, is disabled (shown, and
 * re-enabled by a manager). The address is checked against private networks when it is resolved, on every delivery (C8).
 * One deliverer at a time per subscription, across processes (a lock file). Delivery is at least once: dedupe by `id`.
 *
 * The secret is sealed (AES-256-GCM, a per-workspace key from XO_CREDENTIALS_KEY), shown once when made. Rotating it keeps the
 * old one signing beside the new for 24 hours, so a consumer can switch without missing a delivery.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { appendFile, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertConnectable, pinnedFetch, tenantKey } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

/** The public event types, with what each means. A subscription names some of these, or `*`. */
export const EVENT_TYPES: Readonly<Record<string, string>> = {
  'run.started': 'A workflow run started (data: workflowId, runId)',
  'run.finished': 'A run reached an end state (data: workflowId, runId, state: completed, failed, escalated, cancelled or compensated)',
  'approval.requested': 'A run is waiting for a person to approve a step (data: workflowId, runId, approvalId, step)',
  'approval.decided': 'A person decided on a step or a task (data: target, result)',
  'question.asked': 'XO asked a person for information it needs to go on (data: target)',
  'rule.blocked': 'A rule, an emergency stop or a daily limit refused to start a run or apply a decision (data: target, reason)',
  'source.synced': 'A source or a connection finished syncing (data: target and counts)',
  'message.bounced': 'A message XO sent came back undelivered (data: counts)',
  'case.opened': 'Follow-up cases were opened on a ledger (data: target and counts)',
  'workflows.paused': 'All workflows in the workspace were paused',
  'workflows.resumed': 'Workflows in the workspace were resumed',
};
export const PING = 'ping';

/** Which audit events are published, and as what. Everything else in the audit log stays there. */
const FROM_AUDIT: Readonly<Record<string, string>> = {
  'constructed_workflow.decided': 'approval.decided',
  'human_task.resolved': 'approval.decided',
  'human_task.info_requested': 'question.asked',
  'constructed_workflow.start_refused': 'rule.blocked',
  'constructed_workflow.decision_refused': 'rule.blocked',
  'source.synced': 'source.synced',
  'source_connection.synced': 'source.synced',
  'email.bounces_recorded': 'message.bounced',
  'ledger.cases_opened': 'case.opened',
  'workflows.paused': 'workflows.paused',
  'workflows.resumed': 'workflows.resumed',
};

export interface OutboundEvent {
  readonly id: string;
  readonly type: string;
  readonly createdAt: string;
  readonly workspaceId: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface Subscription {
  readonly subscriptionId: string;
  readonly url: string;
  /** Public types, or `['*']` for every type. */
  readonly events: readonly string[];
  readonly description?: string;
  readonly enabled: boolean;
  readonly disabledReason?: 'endpoint_gone' | 'failing' | 'by_person';
  readonly createdAt: string;
  readonly createdBy: string;
  readonly secretRotatedAt?: string;
}

interface Sealed {
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
}
interface Stored extends Subscription {
  readonly sealed: Sealed;
  /** The secret before the last rotation, still signing until `until`. */
  readonly previous?: { readonly sealed: Sealed; readonly until: string };
}

export interface Delivery {
  readonly eventId: string;
  readonly type: string;
  readonly at: string;
  readonly attempt: number;
  readonly outcome: 'delivered' | 'retrying' | 'gave_up' | 'redelivered' | 'redelivery_failed' | 'test_delivered' | 'test_failed';
  readonly status?: number;
  readonly ms: number;
  /** A code, never a response body. */
  readonly error?: string;
  readonly nextAttemptAt?: string;
}

interface Cursor {
  readonly segment: number;
  readonly offset: number;
  readonly attempts: number;
  readonly nextAt?: string;
  /** Events given up in a row (reset by any delivery). */
  readonly gaveUpInARow: number;
}

export interface Ctx {
  readonly workspace: Pick<WorkspaceRecord, 'workspaceId'>;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
type Where = { readonly dataRootDir: string; readonly workspaceId: string };

export const MAX_SUBSCRIPTIONS = 20;
export const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000, 21_600_000, 86_400_000] as const;
/** The first attempt plus one per backoff step. */
export const MAX_ATTEMPTS = BACKOFF_MS.length + 1;
const DISABLE_AFTER_GIVEN_UP = 3;
const SEGMENT_BYTES = 4 * 1024 * 1024;
const RETAIN_MS = 7 * 86_400_000;
const ROTATION_OVERLAP_MS = 86_400_000;
const TIMEOUT_MS = 10_000;
const LOCK_STALE_MS = 120_000;
const BATCH = 200;
const SUB_ID = /^es_[0-9a-f]{24}$/;
export const isSubscriptionId = (s: string): boolean => SUB_ID.test(s);
const EVENT_ID = /^evt_[0-9a-f]{32}$/;
export const isEventId = (s: string): boolean => EVENT_ID.test(s);

const base = (w: Where) => join(w.dataRootDir, w.workspaceId, 'state', 'events');
const subsFile = (w: Where) => join(base(w), 'subscriptions.json');
const outboxDir = (w: Where) => join(base(w), 'outbox');
const segFile = (w: Where, n: number) => join(outboxDir(w), `${String(n).padStart(10, '0')}.jsonl`);
const cursorFile = (w: Where, id: string) => join(base(w), 'cursors', `${id}.json`);
const deliveriesFile = (w: Where, id: string) => join(base(w), 'deliveries', `${id}.jsonl`);
const lockFile = (w: Where, id: string) => join(base(w), 'locks', `${id}.lock`);
const keyFile = (w: Where, key: string) =>
  join(base(w), 'keys', createHash('sha256').update(`${w.workspaceId}\u0000${key}`).digest('hex').slice(0, 32));
const where = (c: Ctx): Where => ({ dataRootDir: c.dataConfig.dataRootDir, workspaceId: c.workspace.workspaceId });

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}
async function writeJson(file: string, v: unknown): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}`;
  await writeFile(tmp, JSON.stringify(v), { mode: 0o600 });
  await rename(tmp, file);
}

const queues = new Map<string, Promise<unknown>>();
function serial<T>(k: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(k) ?? Promise.resolve()).then(fn, fn);
  queues.set(
    k,
    run.catch(() => undefined),
  );
  return run;
}

// ---- secrets --------------------------------------------------------------------------------------------------------------

async function sealKey(c: Ctx): Promise<Buffer> {
  const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
  if (config === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'event subscriptions need XO_CREDENTIALS_KEY on this instance (their secrets are kept sealed)',
    );
  return tenantKey(config.masterKey, `\u0000event-subscriptions:${c.workspace.workspaceId}`);
}
async function seal(c: Ctx, id: string, secret: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await sealKey(c), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
async function unseal(c: Ctx, id: string, s: Sealed): Promise<string> {
  const de = createDecipheriv('aes-256-gcm', await sealKey(c), Buffer.from(s.iv, 'base64'));
  de.setAAD(Buffer.from(id));
  de.setAuthTag(Buffer.from(s.tag, 'base64'));
  return Buffer.concat([de.update(Buffer.from(s.data, 'base64')), de.final()]).toString('utf8');
}
const newSecret = () => `whsec_${randomBytes(32).toString('base64')}`;

/** Standard Webhooks: `v1,<base64 HMAC-SHA256(key, "id.timestamp.body")>`, the key being the base64 after `whsec_`. */
export function signDelivery(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}

// ---- subscriptions --------------------------------------------------------------------------------------------------------

const view = ({ sealed: _s, previous: _p, ...s }: Stored): Subscription => (void _s, void _p, s);

/** The address is HTTPS (plain HTTP only where the instance allows private systems, for development), with no credentials in it. */
export function checkUrl(raw: unknown, env: Readonly<Record<string, string | undefined>>): string {
  if (typeof raw !== 'string' || raw.length > 2048)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"url" is an address of at most 2048 characters');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"url" is not an address');
  }
  const dev = env['XO_ALLOW_PRIVATE_SYSTEMS'] === 'true';
  if (u.protocol !== 'https:' && !(dev && u.protocol === 'http:')) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"url" must use https');
  if (u.username !== '' || u.password !== '') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"url" must not carry a user name or password');
  try {
    assertConnectable(u.hostname, dev);
  } catch (e) {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `"url": ${(e as Error).message}`);
  }
  return u.toString();
}

export function checkEventTypes(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `"events" is a list of event types (${Object.keys(EVENT_TYPES).join(', ')}) or ["*"]`);
  const out = [...new Set(raw.map(String))];
  for (const t of out)
    if (t !== '*' && EVENT_TYPES[t] === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, `"${t}" is not an event type`);
  return out.includes('*') ? ['*'] : out.sort();
}

const subsCache = new Map<string, { mtimeMs: number; subs: Stored[] }>();
async function readSubs(w: Where): Promise<Stored[]> {
  const f = subsFile(w);
  let s;
  try {
    s = await stat(f);
  } catch {
    subsCache.delete(f);
    return [];
  }
  const hit = subsCache.get(f);
  if (hit !== undefined && hit.mtimeMs === s.mtimeMs) return hit.subs;
  const subs = await readJson<Stored[]>(f, []);
  subsCache.set(f, { mtimeMs: s.mtimeMs, subs });
  return subs;
}
async function changeSubs(w: Where, f: (all: Stored[]) => Stored[] | Promise<Stored[]>): Promise<void> {
  await serial(subsFile(w), async () => {
    const next = await f(await readJson<Stored[]>(subsFile(w), []));
    await writeJson(subsFile(w), next);
    subsCache.delete(subsFile(w));
  });
}

export async function listSubscriptions(c: Ctx): Promise<Subscription[]> {
  return (await readSubs(where(c))).map(view);
}

export async function addSubscription(
  c: Ctx,
  i: { readonly url: string; readonly events: readonly string[]; readonly description?: string; readonly by: string },
): Promise<{ readonly subscription: Subscription; readonly secret: string }> {
  const subscriptionId = `es_${randomBytes(12).toString('hex')}`;
  const secret = newSecret();
  const stored: Stored = {
    subscriptionId,
    url: i.url,
    events: [...i.events],
    ...(i.description !== undefined ? { description: i.description } : {}),
    enabled: true,
    createdAt: new Date().toISOString(),
    createdBy: i.by,
    sealed: await seal(c, subscriptionId, secret),
  };
  const w = where(c);
  await changeSubs(w, (all) => {
    if (all.length >= MAX_SUBSCRIPTIONS)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `a workspace has at most ${MAX_SUBSCRIPTIONS} event subscriptions`);
    return [...all, stored];
  });
  // it starts at the end of the outbox: events from before it existed are not sent to it
  const head = await outboxHead(w);
  await writeJson(cursorFile(w, subscriptionId), { ...head, attempts: 0, gaveUpInARow: 0 } satisfies Cursor);
  return { subscription: view(stored), secret };
}

export async function changeSubscription(
  c: Ctx,
  id: string,
  p: { readonly events?: readonly string[]; readonly description?: string; readonly url?: string; readonly enabled?: boolean },
): Promise<Subscription | undefined> {
  let out: Stored | undefined;
  const w = where(c);
  await changeSubs(w, (all) =>
    all.map((s) => {
      if (s.subscriptionId !== id) return s;
      const enabling = p.enabled === true && !s.enabled;
      const { disabledReason: _d, ...rest } = s;
      void _d;
      out = {
        ...(p.enabled === undefined ? s : p.enabled ? rest : { ...s, disabledReason: 'by_person' as const }),
        ...(p.events !== undefined ? { events: [...p.events] } : {}),
        ...(p.description !== undefined ? { description: p.description } : {}),
        ...(p.url !== undefined ? { url: p.url } : {}),
        ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
      };
      if (enabling) void resetFailures(w, id);
      return out;
    }),
  );
  return out === undefined ? undefined : view(out);
}

async function resetFailures(w: Where, id: string): Promise<void> {
  const cur = await readJson<Cursor | undefined>(cursorFile(w, id), undefined);
  if (cur !== undefined) {
    const { nextAt: _n, ...rest } = cur;
    void _n;
    await writeJson(cursorFile(w, id), { ...rest, attempts: 0, gaveUpInARow: 0 });
  }
}

export async function removeSubscription(c: Ctx, id: string): Promise<boolean> {
  let found = false;
  const w = where(c);
  await changeSubs(w, (all) => {
    found = all.some((s) => s.subscriptionId === id);
    return all.filter((s) => s.subscriptionId !== id);
  });
  if (found) await Promise.all([rm(cursorFile(w, id), { force: true }), rm(deliveriesFile(w, id), { force: true })]);
  return found;
}

/** A new secret, answered once; the old one keeps signing beside it for 24 hours. */
export async function rotateSecret(c: Ctx, id: string): Promise<string | undefined> {
  const secret = newSecret();
  let found = false;
  const sealed = await seal(c, id, secret);
  const now = new Date();
  await changeSubs(where(c), (all) =>
    all.map((s) => {
      if (s.subscriptionId !== id) return s;
      found = true;
      return {
        ...s,
        sealed,
        previous: { sealed: s.sealed, until: new Date(now.getTime() + ROTATION_OVERLAP_MS).toISOString() },
        secretRotatedAt: now.toISOString(),
      };
    }),
  );
  return found ? secret : undefined;
}

// ---- producing ------------------------------------------------------------------------------------------------------------

async function outboxHead(w: Where): Promise<{ segment: number; offset: number }> {
  const segs = await segments(w);
  const last = segs.at(-1);
  if (last === undefined) return { segment: 1, offset: 0 };
  try {
    return { segment: last, offset: (await stat(segFile(w, last))).size };
  } catch {
    return { segment: last, offset: 0 };
  }
}
async function segments(w: Where): Promise<number[]> {
  try {
    return (await readdir(outboxDir(w)))
      .filter((n) => /^\d{10}\.jsonl$/.test(n))
      .map((n) => Number(n.slice(0, 10)))
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

const SAFE_STRING = /^[A-Za-z0-9_.:-]{1,64}$/;
/** Keeps what an event may carry: numbers, booleans, and short id-like strings (no `@`, no spaces, nothing long). */
export function safeData(d: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d ?? {})) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && SAFE_STRING.test(v) && !/^[0-9a-f]{40,}$/i.test(v)) out[k] = v;
    else if (Array.isArray(v)) out[`${k}Count`] = v.length;
  }
  return out;
}

/**
 * Appends an event to the outbox, if the workspace has a subscription that wants it. `key` makes it idempotent: the same key
 * always gives the same id, and a repeat within 7 days is dropped.
 */
export async function emitEvent(
  w: Where,
  e: { readonly type: string; readonly data: Readonly<Record<string, unknown>>; readonly key?: string; readonly at?: string },
): Promise<OutboundEvent | undefined> {
  const subs = await readSubs(w);
  if (!subs.some((s) => s.enabled && (s.events.includes('*') || s.events.includes(e.type)))) return undefined;
  let id = `evt_${randomBytes(16).toString('hex')}`;
  if (e.key !== undefined) {
    const kf = keyFile(w, e.key);
    id = `evt_${createHash('sha256').update(`${w.workspaceId}\u0000${e.key}`).digest('hex').slice(0, 32)}`;
    await mkdir(join(kf, '..'), { recursive: true });
    try {
      await writeFile(kf, '', { flag: 'wx' });
    } catch {
      return undefined; // produced already
    }
  }
  const event: OutboundEvent = { id, type: e.type, createdAt: e.at ?? new Date().toISOString(), workspaceId: w.workspaceId, data: e.data };
  await serial(outboxDir(w), async () => {
    await mkdir(outboxDir(w), { recursive: true });
    let { segment, offset } = await outboxHead(w);
    if (offset >= SEGMENT_BYTES) segment += 1;
    await appendFile(segFile(w, segment), `${JSON.stringify(event)}\n`, { mode: 0o600 });
  });
  kick(w);
  return event;
}

/** The audit entry, as a public event, if its type is one that is published. */
export async function publishAudit(
  w: Where,
  entry: {
    readonly event: string;
    readonly eventId: string;
    readonly at: string;
    readonly result: string;
    readonly target?: { readonly kind: string; readonly id: string };
    readonly actor: { readonly kind: string };
    readonly detail?: Readonly<Record<string, unknown>>;
  },
): Promise<void> {
  const type = FROM_AUDIT[entry.event];
  if (type === undefined) return;
  const target =
    entry.target !== undefined && SAFE_STRING.test(entry.target.kind) ? { kind: entry.target.kind, id: entry.target.id } : undefined;
  await emitEvent(w, {
    type,
    key: `audit:${entry.eventId}`,
    at: entry.at,
    data: {
      ...safeData(entry.detail),
      ...(target !== undefined && SAFE_STRING.test(target.id) ? { target } : {}),
      result: entry.result,
      actorKind: entry.actor.kind,
      source: entry.event,
    },
  });
}

// ---- delivering -----------------------------------------------------------------------------------------------------------

export interface DeliverDeps {
  /** Tests: a fixed clock. */
  readonly now?: () => Date;
  readonly fetch?: typeof pinnedFetch;
}

async function lock(w: Where, id: string): Promise<(() => Promise<void>) | undefined> {
  const f = lockFile(w, id);
  await mkdir(join(f, '..'), { recursive: true });
  for (let n = 0; n < 2; n++) {
    try {
      await writeFile(f, String(process.pid), { flag: 'wx' });
      return () => unlink(f).catch(() => undefined);
    } catch {
      try {
        if (Date.now() - (await stat(f)).mtimeMs > LOCK_STALE_MS) await unlink(f).catch(() => undefined);
        else return undefined;
      } catch {
        // gone in between: try again
      }
    }
  }
  return undefined;
}

async function secretsOf(c: Ctx, s: Stored, now: Date): Promise<string[]> {
  const out = [await unseal(c, s.subscriptionId, s.sealed)];
  if (s.previous !== undefined && Date.parse(s.previous.until) > now.getTime())
    out.push(await unseal(c, s.subscriptionId, s.previous.sealed));
  return out;
}

async function post(
  c: Ctx,
  s: Stored,
  e: OutboundEvent,
  now: Date,
  d: DeliverDeps,
): Promise<{ ok: boolean; status?: number; error?: string; ms: number; gone: boolean }> {
  const body = JSON.stringify(e);
  const ts = Math.floor(now.getTime() / 1000);
  const signatures = (await secretsOf(c, s, now)).map((k) => signDelivery(k, e.id, ts, body)).join(' ');
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await (d.fetch ?? pinnedFetch)(
      new URL(s.url),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'XO-Webhooks/1',
          'webhook-id': e.id,
          'webhook-timestamp': String(ts),
          'webhook-signature': signatures,
        },
        body,
        signal: ac.signal,
      },
      { allowPrivate: c.env['XO_ALLOW_PRIVATE_SYSTEMS'] === 'true' },
    );
    await res.body?.cancel().catch(() => undefined); // the answer's body is never read
    const ok = res.status >= 200 && res.status < 300;
    return { ok, status: res.status, ms: Date.now() - t0, gone: res.status === 410, ...(ok ? {} : { error: `http_${res.status}` }) };
  } catch (err) {
    const code = (err as { code?: string }).code;
    return { ok: false, error: typeof code === 'string' ? code.toLowerCase() : 'failed', ms: Date.now() - t0, gone: false };
  } finally {
    clearTimeout(timer);
  }
}

const DELIVERIES_CAP = 1024 * 1024;
async function note(w: Where, id: string, d: Delivery): Promise<void> {
  const f = deliveriesFile(w, id);
  await mkdir(join(f, '..'), { recursive: true });
  await appendFile(f, `${JSON.stringify(d)}\n`, { mode: 0o600 });
  try {
    if ((await stat(f)).size > DELIVERIES_CAP) {
      const lines = (await readFile(f, 'utf8')).trimEnd().split('\n');
      const tmp = `${f}.${randomBytes(4).toString('hex')}`;
      await writeFile(tmp, `${lines.slice(-2000).join('\n')}\n`, { mode: 0o600 });
      await rename(tmp, f);
    }
  } catch {
    // a full log is trimmed next time
  }
}

/** The most recent deliveries to a subscription, newest first. */
export async function listDeliveries(c: Ctx, id: string, limit = 100): Promise<Delivery[]> {
  try {
    const lines = (await readFile(deliveriesFile(where(c), id), 'utf8')).trimEnd().split('\n').filter(Boolean);
    return lines
      .slice(-limit)
      .reverse()
      .map((l) => JSON.parse(l) as Delivery);
  } catch {
    return [];
  }
}

/** Reads events from a cursor: what follows it in its segment, then later segments. */
async function readFrom(
  w: Where,
  cur: { segment: number; offset: number },
  max: number,
): Promise<{ e: OutboundEvent; next: { segment: number; offset: number } }[]> {
  const out: { e: OutboundEvent; next: { segment: number; offset: number } }[] = [];
  let { segment, offset } = cur;
  const segs = await segments(w);
  while (out.length < max) {
    let buf: Buffer;
    try {
      const fh = await open(segFile(w, segment), 'r');
      try {
        const size = (await fh.stat()).size;
        const want = Math.min(size - offset, 1024 * 1024);
        buf = Buffer.alloc(Math.max(0, want));
        if (want > 0) await fh.read(buf, 0, want, offset);
      } finally {
        await fh.close();
      }
    } catch {
      buf = Buffer.alloc(0);
    }
    let pos = 0;
    while (out.length < max) {
      const nl = buf.indexOf(10, pos);
      if (nl < 0) break; // a line still being written is read next time
      const line = buf.subarray(pos, nl).toString('utf8');
      pos = nl + 1;
      try {
        out.push({ e: JSON.parse(line) as OutboundEvent, next: { segment, offset: offset + pos } });
      } catch {
        out.push({ e: { id: '', type: '', createdAt: '', workspaceId: w.workspaceId, data: {} }, next: { segment, offset: offset + pos } });
      }
    }
    if (out.length >= max) break;
    const later = segs.find((n) => n > segment);
    if (later === undefined || pos < buf.length) break;
    segment = later;
    offset = 0;
  }
  return out;
}

/**
 * Delivers what is due to each enabled subscription of a workspace, in order, one deliverer per subscription across processes.
 * Returns how many were delivered.
 */
export async function deliverDue(c: Ctx, d: DeliverDeps = {}): Promise<number> {
  const w = where(c);
  const subs = (await readSubs(w)).filter((s) => s.enabled);
  let delivered = 0;
  for (const s of subs) {
    const release = await lock(w, s.subscriptionId);
    if (release === undefined) continue; // another process is delivering to it
    try {
      delivered += await deliverOne(c, w, s, d);
    } finally {
      await release();
    }
  }
  return delivered;
}

async function deliverOne(c: Ctx, w: Where, s: Stored, d: DeliverDeps): Promise<number> {
  let cur = await readJson<Cursor>(cursorFile(w, s.subscriptionId), { ...(await outboxHead(w)), attempts: 0, gaveUpInARow: 0 });
  let delivered = 0;
  const started = Date.now();
  for (const { e, next } of await readFrom(w, cur, BATCH)) {
    if (Date.now() - started > 25_000) break; // the rest next time
    const now = (d.now ?? (() => new Date()))();
    if (e.id === '' || !(s.events.includes('*') || s.events.includes(e.type))) {
      cur = { ...cur, ...next };
      await writeJson(cursorFile(w, s.subscriptionId), cur);
      continue;
    }
    if (cur.nextAt !== undefined && Date.parse(cur.nextAt) > now.getTime()) break; // waiting to retry the event at the head
    const attempt = cur.attempts + 1;
    const r = await post(c, s, e, now, d);
    if (r.ok) {
      await note(w, s.subscriptionId, {
        eventId: e.id,
        type: e.type,
        at: now.toISOString(),
        attempt,
        outcome: 'delivered',
        status: r.status!,
        ms: r.ms,
      });
      cur = { ...next, attempts: 0, gaveUpInARow: 0 };
      await writeJson(cursorFile(w, s.subscriptionId), cur);
      delivered++;
      continue;
    }
    if (r.gone || attempt >= MAX_ATTEMPTS) {
      await note(w, s.subscriptionId, {
        eventId: e.id,
        type: e.type,
        at: now.toISOString(),
        attempt,
        outcome: 'gave_up',
        ...(r.status !== undefined ? { status: r.status } : {}),
        ms: r.ms,
        ...(r.error !== undefined ? { error: r.error } : {}),
      });
      const gaveUpInARow = cur.gaveUpInARow + 1;
      cur = { ...next, attempts: 0, gaveUpInARow };
      await writeJson(cursorFile(w, s.subscriptionId), cur);
      if (r.gone || gaveUpInARow >= DISABLE_AFTER_GIVEN_UP) {
        await changeSubs(w, (all) =>
          all.map((x) =>
            x.subscriptionId === s.subscriptionId ? { ...x, enabled: false, disabledReason: r.gone ? 'endpoint_gone' : 'failing' } : x,
          ),
        );
        break;
      }
      continue;
    }
    const nextAt = new Date(now.getTime() + BACKOFF_MS[attempt - 1]!).toISOString();
    await note(w, s.subscriptionId, {
      eventId: e.id,
      type: e.type,
      at: now.toISOString(),
      attempt,
      outcome: 'retrying',
      ...(r.status !== undefined ? { status: r.status } : {}),
      ms: r.ms,
      ...(r.error !== undefined ? { error: r.error } : {}),
      nextAttemptAt: nextAt,
    });
    cur = { ...cur, attempts: attempt, nextAt };
    await writeJson(cursorFile(w, s.subscriptionId), cur);
    break;
  }
  return delivered;
}

/** Sends one `ping` event now, outside the outbox, and answers what happened. */
export async function sendTest(c: Ctx, id: string, d: DeliverDeps = {}): Promise<Delivery | undefined> {
  const w = where(c);
  const s = (await readSubs(w)).find((x) => x.subscriptionId === id);
  if (s === undefined) return undefined;
  const now = (d.now ?? (() => new Date()))();
  const e: OutboundEvent = {
    id: `evt_${randomBytes(16).toString('hex')}`,
    type: PING,
    createdAt: now.toISOString(),
    workspaceId: w.workspaceId,
    data: { subscriptionId: id },
  };
  const r = await post(c, s, e, now, d);
  const out: Delivery = {
    eventId: e.id,
    type: PING,
    at: now.toISOString(),
    attempt: 1,
    outcome: r.ok ? 'test_delivered' : 'test_failed',
    ...(r.status !== undefined ? { status: r.status } : {}),
    ms: r.ms,
    ...(r.error !== undefined ? { error: r.error } : {}),
  };
  await note(w, id, out);
  return out;
}

/** Sends one event from the outbox again (kept 7 days), whatever happened to it before. */
export async function redeliver(
  c: Ctx,
  id: string,
  eventId: string,
  d: DeliverDeps = {},
): Promise<Delivery | 'no_subscription' | 'no_event'> {
  const w = where(c);
  const s = (await readSubs(w)).find((x) => x.subscriptionId === id);
  if (s === undefined) return 'no_subscription';
  let found: OutboundEvent | undefined;
  for (const n of (await segments(w)).reverse()) {
    let text: string;
    try {
      text = await readFile(segFile(w, n), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.includes(eventId)) continue;
      try {
        const e = JSON.parse(line) as OutboundEvent;
        if (e.id === eventId) found = e;
      } catch {
        // a torn line
      }
    }
    if (found !== undefined) break;
  }
  if (found === undefined) return 'no_event';
  const now = (d.now ?? (() => new Date()))();
  const r = await post(c, s, found, now, d);
  const out: Delivery = {
    eventId,
    type: found.type,
    at: now.toISOString(),
    attempt: 1,
    outcome: r.ok ? 'redelivered' : 'redelivery_failed',
    ...(r.status !== undefined ? { status: r.status } : {}),
    ms: r.ms,
    ...(r.error !== undefined ? { error: r.error } : {}),
  };
  await note(w, id, out);
  return out;
}

/**
 * Housekeeping: a segment every cursor has passed and older than 7 days is removed, as are repeat-markers older than 7 days.
 * A workspace with no subscription keeps no outbox at all.
 */
export async function sweepOutbox(w: Where, now = new Date()): Promise<{ segments: number; keys: number }> {
  const subs = await readSubs(w);
  const segs = await segments(w);
  let removedSegs = 0;
  let removedKeys = 0;
  if (subs.length === 0) {
    if (segs.length > 0) await rm(outboxDir(w), { recursive: true, force: true });
    return { segments: segs.length, keys: 0 };
  }
  const cursors = await Promise.all(subs.map((s) => readJson<Cursor | undefined>(cursorFile(w, s.subscriptionId), undefined)));
  const lowest = Math.min(...cursors.map((c) => c?.segment ?? 0));
  for (const n of segs) {
    if (n >= lowest || n === segs.at(-1)) continue;
    try {
      if (now.getTime() - (await stat(segFile(w, n))).mtimeMs < RETAIN_MS) continue;
      await unlink(segFile(w, n));
      removedSegs++;
    } catch {
      // gone already
    }
  }
  try {
    const dir = join(base(w), 'keys');
    for (const k of await readdir(dir)) {
      const f = join(dir, k);
      try {
        if (now.getTime() - (await stat(f)).mtimeMs > RETAIN_MS) {
          await unlink(f);
          removedKeys++;
        }
      } catch {
        // gone already
      }
    }
  } catch {
    // no keys yet
  }
  return { segments: removedSegs, keys: removedKeys };
}

// ---- prompt delivery in this process ---------------------------------------------------------------------------------------

type Deliverer = (w: Where) => Promise<void>;
/** One deliverer per data directory (a test process may run several instances). */
const deliverers = new Map<string, Deliverer>();
const pending = new Set<string>();
/** The API registers how to deliver a workspace's events promptly (it knows the environment and the credentials). */
export function setDeliverer(dataRootDir: string, f: Deliverer | undefined): void {
  if (f === undefined) deliverers.delete(dataRootDir);
  else deliverers.set(dataRootDir, f);
}
function kick(w: Where): void {
  const f = deliverers.get(w.dataRootDir);
  if (f === undefined) return; // the scheduler's next tick delivers it
  const k = `${w.dataRootDir}\u0000${w.workspaceId}`;
  if (pending.has(k)) return;
  pending.add(k);
  const t = setTimeout(() => {
    pending.delete(k);
    void f(w).catch(() => undefined);
  }, 200);
  t.unref();
}
