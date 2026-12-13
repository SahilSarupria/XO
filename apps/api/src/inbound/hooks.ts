/**
 * C5 — inbound webhooks per system: each with the provider's own signature scheme, and replay protection.
 *
 * A manager adds a hook to a workspace: which system sends it (its scheme), the signing secret the system gave (or one XO makes,
 * for the XO scheme), and the workflow it starts. The system posts to `POST /hooks/:hookId`, a public address that takes no
 * sign-in: the signature over the exact bytes received is the only proof, checked before anything else is read.
 *
 *   stripe    Stripe-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">               at most 5 minutes old
 *   slack     X-Slack-Signature: v0=<hex of "v0:ts:body">, X-Slack-Request-Timestamp   at most 5 minutes old
 *   github    X-Hub-Signature-256: sha256=<hex of body>; X-GitHub-Delivery is the event id
 *   shopify   X-Shopify-Hmac-Sha256: <base64 of body>; X-Shopify-Webhook-Id is the event id
 *   razorpay  X-Razorpay-Signature: <hex of body>; X-Razorpay-Event-Id is the event id
 *   svix      svix-id, svix-timestamp, svix-signature (Clerk, Resend and other Svix senders)      at most 5 minutes old
 *   xo        x-xo-signature: t=<unix>,v1=<hex of "t.body"> (XO's own scheme, for any system that can sign)
 *
 * Replay: an event id (the provider's, or the body's SHA-256 when it gives none) is accepted once per hook (kept 7 days), and a
 * scheme with a timestamp refuses one older than 5 minutes. A refused delivery is answered 401 with no detail; the audit keeps
 * the hook id and the reason code, never the body.
 *
 * The secret is sealed (AES-256-GCM, a per-workspace key from XO_CREDENTIALS_KEY) and never shown again, except a secret XO
 * made, shown once when the hook is added.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tenantKey } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { verifySvixSignature, verifyWebhookSignature } from '../lifecycle/system-mail-providers.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const HOOK_SCHEMES = ['stripe', 'slack', 'github', 'shopify', 'razorpay', 'svix', 'xo'] as const;
export type HookScheme = (typeof HOOK_SCHEMES)[number];

export interface InboundHook {
  readonly hookId: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly scheme: HookScheme;
  /** What it starts: a workflow XO built from a goal (a plan). */
  readonly target: { readonly kind: 'constructed-workflow'; readonly workflowId: string };
  readonly addedBy: string;
  readonly addedAt: string;
  readonly lastDelivery?: { readonly at: string; readonly outcome: string };
}

interface Stored extends InboundHook {
  readonly sealed: { readonly iv: string; readonly tag: string; readonly data: string };
}

interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}

const HOOK_ID = /^hk_[0-9a-f]{24}$/;
export const isHookId = (s: string): boolean => HOOK_ID.test(s);
const TOLERANCE_S = 300;
const SEEN_TTL_MS = 7 * 86_400_000;

// hooks are found by id from a public address: an instance-wide index maps each id to its workspace
const indexFile = (root: string) => join(root, '_instance', 'inbound-hooks.json');
const hooksFile = (c: Pick<Ctx, 'workspace' | 'dataConfig'>) =>
  join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'state', 'inbound-hooks.json');
const seenFile = (root: string, workspaceId: string, hookId: string) => join(root, workspaceId, 'state', 'inbound-hooks', `${hookId}.seen`);

async function key(c: Ctx): Promise<Buffer> {
  const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
  if (config === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'inbound webhooks need XO_CREDENTIALS_KEY on this instance (their secrets are kept sealed)',
    );
  return tenantKey(config.masterKey, `\u0000inbound-hooks:${c.workspace.workspaceId}`);
}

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

const view = ({ sealed: _s, ...h }: Stored): InboundHook => (void _s, h);

const queues = new Map<string, Promise<unknown>>();
function serial<T>(k: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(k) ?? Promise.resolve()).then(fn, fn);
  queues.set(
    k,
    run.catch(() => undefined),
  );
  return run;
}

export async function listHooks(c: Ctx): Promise<InboundHook[]> {
  return (await readJson<Stored[]>(hooksFile(c), [])).map(view);
}

export async function addHook(
  c: Ctx,
  i: { readonly name: string; readonly scheme: HookScheme; readonly secret?: string; readonly workflowId: string; readonly by: string },
): Promise<{ readonly hook: InboundHook; readonly secret?: string }> {
  // a secret the system gives is required for every scheme but XO's, where XO makes one and shows it once
  let secret = i.secret;
  let made: string | undefined;
  if (secret === undefined || secret === '') {
    if (i.scheme !== 'xo')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `"secret" is the signing secret ${i.scheme} shows for this webhook`);
    made = `xohk_${randomBytes(32).toString('base64url')}`;
    secret = made;
  }
  if (secret.length < 8 || secret.length > 512) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"secret" must be 8 to 512 characters');
  const hookId = `hk_${randomBytes(12).toString('hex')}`;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await key(c), iv);
  cipher.setAAD(Buffer.from(hookId));
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const stored: Stored = {
    hookId,
    workspaceId: c.workspace.workspaceId,
    name: i.name,
    scheme: i.scheme,
    target: { kind: 'constructed-workflow', workflowId: i.workflowId },
    addedBy: i.by,
    addedAt: new Date().toISOString(),
    sealed: { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') },
  };
  await serial(hooksFile(c), async () => {
    const all = await readJson<Stored[]>(hooksFile(c), []);
    if (all.length >= 50) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a workspace has at most 50 inbound webhooks');
    await writeJson(hooksFile(c), [...all, stored]);
  });
  await serial(indexFile(c.dataConfig.dataRootDir), async () => {
    const idx = await readJson<Record<string, string>>(indexFile(c.dataConfig.dataRootDir), {});
    await writeJson(indexFile(c.dataConfig.dataRootDir), { ...idx, [hookId]: c.workspace.workspaceId });
  });
  return { hook: view(stored), ...(made !== undefined ? { secret: made } : {}) };
}

export async function removeHook(c: Ctx, hookId: string): Promise<boolean> {
  let found = false;
  await serial(hooksFile(c), async () => {
    const all = await readJson<Stored[]>(hooksFile(c), []);
    found = all.some((h) => h.hookId === hookId);
    await writeJson(
      hooksFile(c),
      all.filter((h) => h.hookId !== hookId),
    );
  });
  await serial(indexFile(c.dataConfig.dataRootDir), async () => {
    const idx = await readJson<Record<string, string>>(indexFile(c.dataConfig.dataRootDir), {});
    delete idx[hookId];
    await writeJson(indexFile(c.dataConfig.dataRootDir), idx);
  });
  return found;
}

/** The workspace a hook belongs to (from the public address), or undefined. */
export async function workspaceOfHook(dataRootDir: string, hookId: string): Promise<string | undefined> {
  if (!isHookId(hookId)) return undefined;
  return (await readJson<Record<string, string>>(indexFile(dataRootDir), {}))[hookId];
}

async function secretOf(c: Ctx, h: Stored): Promise<string> {
  const de = createDecipheriv('aes-256-gcm', await key(c), Buffer.from(h.sealed.iv, 'base64'));
  de.setAAD(Buffer.from(h.hookId));
  de.setAuthTag(Buffer.from(h.sealed.tag, 'base64'));
  return Buffer.concat([de.update(Buffer.from(h.sealed.data, 'base64')), de.final()]).toString('utf8');
}

type Headers = Readonly<Record<string, string | string[] | undefined>>;
const one = (h: Headers, name: string): string | undefined => {
  const v = h[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};
const eqHex = (a: Buffer, hex: string | undefined): boolean => {
  if (hex === undefined || !/^[0-9a-f]+$/i.test(hex)) return false;
  const b = Buffer.from(hex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};
const eqB64 = (a: Buffer, b64: string | undefined): boolean => {
  if (b64 === undefined) return false;
  const b = Buffer.from(b64, 'base64');
  return a.length === b.length && timingSafeEqual(a, b);
};
const fresh = (t: number, now: number) => Number.isFinite(t) && Math.abs(now / 1000 - t) <= TOLERANCE_S;

export type Verdict =
  { readonly ok: true; readonly eventId: string } | { readonly ok: false; readonly reason: 'signature' | 'stale' | 'missing' };

/** Checks one delivery against its scheme. The event id is the provider's when it gives one, else the body's SHA-256. */
export function verifyDelivery(scheme: HookScheme, secret: string, headers: Headers, raw: Buffer, now = Date.now()): Verdict {
  const body = raw.toString('utf8');
  const hmac = (data: string | Buffer, k: string | Buffer = secret) => createHmac('sha256', k).update(data).digest();
  const bodyId = `sha256:${createHash('sha256').update(raw).digest('hex')}`;
  switch (scheme) {
    case 'stripe': {
      const h = one(headers, 'stripe-signature');
      if (h === undefined) return { ok: false, reason: 'missing' };
      const parts = h.split(',').map((p) => p.trim().split('=', 2) as [string, string]);
      const t = Number(parts.find(([k]) => k === 't')?.[1]);
      if (!fresh(t, now)) return { ok: false, reason: 'stale' };
      const want = hmac(`${t}.${body}`);
      const good = parts.filter(([k]) => k === 'v1').some(([, v]) => eqHex(want, v));
      if (!good) return { ok: false, reason: 'signature' };
      const id = (() => {
        try {
          return (JSON.parse(body) as { id?: unknown }).id;
        } catch {
          return undefined;
        }
      })();
      return { ok: true, eventId: typeof id === 'string' ? id : bodyId };
    }
    case 'slack': {
      const ts = one(headers, 'x-slack-request-timestamp');
      const sig = one(headers, 'x-slack-signature');
      if (ts === undefined || sig === undefined) return { ok: false, reason: 'missing' };
      if (!fresh(Number(ts), now)) return { ok: false, reason: 'stale' };
      if (!sig.startsWith('v0=') || !eqHex(hmac(`v0:${ts}:${body}`), sig.slice(3))) return { ok: false, reason: 'signature' };
      return { ok: true, eventId: `${ts}:${bodyId}` };
    }
    case 'github': {
      const sig = one(headers, 'x-hub-signature-256');
      if (sig === undefined) return { ok: false, reason: 'missing' };
      if (!sig.startsWith('sha256=') || !eqHex(hmac(raw), sig.slice(7))) return { ok: false, reason: 'signature' };
      return { ok: true, eventId: one(headers, 'x-github-delivery') ?? bodyId };
    }
    case 'shopify': {
      const sig = one(headers, 'x-shopify-hmac-sha256');
      if (sig === undefined) return { ok: false, reason: 'missing' };
      if (!eqB64(hmac(raw), sig)) return { ok: false, reason: 'signature' };
      return { ok: true, eventId: one(headers, 'x-shopify-webhook-id') ?? bodyId };
    }
    case 'razorpay': {
      const sig = one(headers, 'x-razorpay-signature');
      if (sig === undefined) return { ok: false, reason: 'missing' };
      if (!eqHex(hmac(raw), sig)) return { ok: false, reason: 'signature' };
      return { ok: true, eventId: one(headers, 'x-razorpay-event-id') ?? bodyId };
    }
    case 'svix': {
      const id = one(headers, 'svix-id') ?? one(headers, 'webhook-id');
      const ts = one(headers, 'svix-timestamp') ?? one(headers, 'webhook-timestamp');
      const sig = one(headers, 'svix-signature') ?? one(headers, 'webhook-signature');
      if (id === undefined || ts === undefined || sig === undefined) return { ok: false, reason: 'missing' };
      if (!fresh(Number(ts), now)) return { ok: false, reason: 'stale' };
      if (!verifySvixSignature(secret, { id, timestamp: ts, signature: sig }, body, now)) return { ok: false, reason: 'signature' };
      return { ok: true, eventId: id };
    }
    case 'xo': {
      const sig = one(headers, 'x-xo-signature');
      if (sig === undefined) return { ok: false, reason: 'missing' };
      const t = Number(/(?:^|,)\s*t=(\d+)/.exec(sig)?.[1]);
      if (!fresh(t, now)) return { ok: false, reason: 'stale' };
      if (!verifyWebhookSignature(secret, sig, body, now)) return { ok: false, reason: 'signature' };
      return { ok: true, eventId: one(headers, 'x-xo-event-id') ?? `${t}:${bodyId}` };
    }
  }
}

/** Records an event id as seen; false when it was seen before (a replay). Ids older than 7 days are forgotten. */
async function firstTime(root: string, workspaceId: string, hookId: string, eventId: string, now: number): Promise<boolean> {
  const f = seenFile(root, workspaceId, hookId);
  const k = createHash('sha256').update(eventId).digest('hex').slice(0, 40);
  return serial(f, async () => {
    const lines = (await readFile(f, 'utf8').catch(() => '')).split('\n').filter((l) => l !== '');
    const live = lines.filter((l) => now - Number(l.slice(0, l.indexOf(' '))) < SEEN_TTL_MS);
    if (live.some((l) => l.endsWith(` ${k}`))) return false;
    await mkdir(join(f, '..'), { recursive: true });
    if (live.length !== lines.length) await writeFile(f, live.map((l) => `${l}\n`).join(''), { mode: 0o600 });
    await appendFile(f, `${now} ${k}\n`, { mode: 0o600 });
    return true;
  });
}

export type Delivery =
  | { readonly accepted: true; readonly hook: InboundHook; readonly eventId: string }
  | {
      readonly accepted: false;
      readonly hook?: InboundHook;
      readonly reason: 'unknown_hook' | 'signature' | 'stale' | 'missing' | 'replay';
    };

/** Checks a delivery to a hook: known, signed by its system, fresh, and not seen before. */
export async function receiveDelivery(c: Ctx, hookId: string, headers: Headers, raw: Buffer, now = Date.now()): Promise<Delivery> {
  const stored = (await readJson<Stored[]>(hooksFile(c), [])).find((h) => h.hookId === hookId);
  if (stored === undefined) return { accepted: false, reason: 'unknown_hook' };
  const v = verifyDelivery(stored.scheme, await secretOf(c, stored), headers, raw, now);
  if (!v.ok) return { accepted: false, hook: view(stored), reason: v.reason };
  if (!(await firstTime(c.dataConfig.dataRootDir, c.workspace.workspaceId, hookId, v.eventId, now)))
    return { accepted: false, hook: view(stored), reason: 'replay' };
  return { accepted: true, hook: view(stored), eventId: v.eventId };
}

export async function noteDelivery(c: Ctx, hookId: string, outcome: string): Promise<void> {
  await serial(hooksFile(c), async () => {
    const all = await readJson<Stored[]>(hooksFile(c), []);
    await writeJson(
      hooksFile(c),
      all.map((h) => (h.hookId === hookId ? { ...h, lastDelivery: { at: new Date().toISOString(), outcome } } : h)),
    );
  });
}
