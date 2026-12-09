/**
 * ADR 0090 — destinations: places outside XO a workspace manager names, so a workflow can send its rows there (a webhook that
 * feeds another system, an automation service or a chat channel). A workflow names a destination; it can never name a host, a
 * path or a header. The URL is kept sealed (it is often the credential itself) and every call goes through egress: https only,
 * public addresses only, no redirects, bounded bodies, a timeout.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { slackWebhookConnector, tenantKey, webhookOutConnector, type Json, type OperationContext } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import type { EgressPolicy } from '@xo/connectors';
import { engineDir } from '../constructed/engine.js';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Destination {
  readonly destinationId: string;
  readonly name: string;
  readonly kind: 'webhook' | 'chat';
  /** For people: where it goes (the host only). */
  readonly host: string;
  readonly addedBy: string;
  readonly addedAt: string;
}
interface Stored extends Destination {
  readonly sealed: { readonly iv: string; readonly tag: string; readonly data: string };
}

interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
const file = (c: Ctx) => join(engineDir(c, 'destinations'), 'destinations.json');

async function key(c: Ctx): Promise<Buffer> {
  const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
  if (config === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'destinations need XO_CREDENTIALS_KEY on this instance (their addresses are kept sealed)',
    );
  return tenantKey(config.masterKey, `\u0000destinations:${c.workspace.workspaceId}`);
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

const view = ({ sealed: _s, ...d }: Stored): Destination => d;

export async function listDestinations(c: Ctx): Promise<Destination[]> {
  return (await readAll(c)).map(view);
}

/** A destination's address: https, no credentials in it, a host name (not a bare address). */
export function destinationUrlProblem(raw: string, allowPrivate = false): string | undefined {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'not a web address';
  }
  if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:')) return 'it must start with https://';
  if (u.username !== '' || u.password !== '') return 'it must not hold a user name or password';
  if (!allowPrivate && (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.includes(':') || u.hostname === 'localhost'))
    return 'it must name a host, not an address on this network';
  return undefined;
}

export async function addDestination(
  c: Ctx,
  i: { name: string; kind: 'webhook' | 'chat'; url: string; by: string; allowPrivate?: boolean },
): Promise<Destination> {
  const problem = destinationUrlProblem(i.url, i.allowPrivate === true);
  if (problem !== undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, `"url": ${problem}`);
  const all = await readAll(c);
  if (all.some((d) => d.name.toLowerCase() === i.name.toLowerCase()))
    throw new XoError(ErrorCode.ALREADY_EXISTS, `a destination is already named “${i.name}”`);
  if (all.length >= 50) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a workspace has at most 50 destinations');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await key(c), iv);
  const id = `dst_${randomBytes(12).toString('hex')}`;
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(i.url, 'utf8'), cipher.final()]);
  const d: Stored = {
    destinationId: id,
    name: i.name,
    kind: i.kind,
    host: new URL(i.url).hostname,
    addedBy: i.by,
    addedAt: new Date().toISOString(),
    sealed: { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') },
  };
  await writeAll(c, [...all, d]);
  return view(d);
}

export async function removeDestination(c: Ctx, id: string): Promise<boolean> {
  const all = await readAll(c);
  const next = all.filter((d) => d.destinationId !== id);
  if (next.length === all.length) return false;
  await writeAll(c, next);
  return true;
}

async function urlOf(c: Ctx, d: Stored): Promise<string> {
  const de = createDecipheriv('aes-256-gcm', await key(c), Buffer.from(d.sealed.iv, 'base64'));
  de.setAAD(Buffer.from(d.destinationId));
  de.setAuthTag(Buffer.from(d.sealed.tag, 'base64'));
  return Buffer.concat([de.update(Buffer.from(d.sealed.data, 'base64')), de.final()]).toString('utf8');
}

/** Sends one row to a destination. Tests may allow private addresses (a local fake receiver). */
export async function callDestination(
  c: Ctx,
  destinationId: string,
  i: { readonly event: string; readonly body: Readonly<Record<string, string>>; readonly idempotencyKey: string; readonly text: string },
  egress?: Partial<EgressPolicy>,
): Promise<{ ok: boolean; status: number }> {
  const d = (await readAll(c)).find((x) => x.destinationId === destinationId);
  if (d === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'the destination was removed');
  const url = await urlOf(c, d);
  const host = new URL(url).hostname;
  const local =
    egress?.allowPrivateNetwork === true
      ? { allowPrivateNetwork: true, ...(egress.allowedPorts !== undefined ? { allowedPorts: egress.allowedPorts } : {}) }
      : {};
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    const op =
      d.kind === 'chat'
        ? slackWebhookConnector({ webhookSecret: 'url', allowedHosts: [host], ...local }).operations['post_message']!
        : webhookOutConnector({ url, allowedHosts: [host], ...local }).operations['post']!;
    const ctx: OperationContext = {
      idempotencyKey: i.idempotencyKey,
      runId: 'destination',
      stepId: 'call',
      signal: ctl.signal,
      secret: () => url,
    };
    const out = (await op.execute(
      d.kind === 'chat' ? { text: i.text.slice(0, 2900) } : { event: i.event, body: { event: i.event, record: i.body } as unknown as Json },
      ctx,
    )) as { ok?: boolean; status?: number };
    return { ok: out.ok !== false, status: Number(out.status ?? 200) };
  } finally {
    clearTimeout(timer);
  }
}
