/**
 * ADR 0130 — any app that offers a connector for assistants, plugged in by its address. The same address that is given to Claude is given
 * here; somebody who manages the workspace signs in once, chooses what XO looks up, and each look-up is a document of the workspace that
 * is kept up to date, like a file in a connected folder.
 *
 *   plugs/<pg_…>.json    the app, what it offers, the look-ups that are kept; its address, keys and sign-in sealed
 *
 * What holds: XO only looks things up. A tool the app says changes something is never called, and one the app says nothing of only after a
 * person said that it only reads. That is asked of the app again before every look-up. No model chooses a tool or what it is asked.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  ConnectorError,
  findMcpSignIn,
  mcpAuthorizationUrl,
  McpSignInNeeded,
  McpSignInRefused,
  mcpTokensFromCode,
  newVerifier,
  openMcpReader,
  refreshMcpTokens,
  registerMcpClient,
  revokeMcpToken,
  tenantKey,
  type McpClient,
  type McpReader,
  type McpSignIn,
  type McpTokens,
  type McpTool,
} from '@xo/connectors';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { answerOf, argsOf, csvOf, fieldsOf, joinRows, nextField, type Answer, type Field, type Filled } from '@xo/look-ups';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { logSecretRead } from '../secrets/read-log.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
export const PLUG_LIMITS = { apps: 40, lookUps: 40, name: 60, pages: 20 } as const;
export const PLUG_ID = /^pg_[0-9a-f]{20}$/;
/** Where the app sends a person back to, in Studio. */
export const SIGNED_IN_PATH = '/app-signed-in';
export const CLIENT_DOCUMENT_PATH = '/plugs/client';
const SIGN_IN_MS = 15 * 60_000;

export interface LookUp {
  readonly lookUpId: string;
  /** What its document is called. */
  readonly name: string;
  readonly tool: string;
  readonly filled: Filled;
  readonly as: 'rows' | 'words';
  /** A person wants no more than the app gives at once: the latest fifty, say. */
  readonly part?: true;
  /** The columns it had, for a day on which the app finds nothing. */
  readonly headers?: readonly string[];
  readonly by: string;
  readonly at: string;
}
export interface Plug {
  readonly schema: 'xo.plug.v1';
  readonly plugId: string;
  readonly name: string;
  /** Named after its address only until it says its own name, once somebody has signed in. */
  readonly unnamed?: true;
  /** For people: where it is, without its path, which can hold a key. */
  readonly host: string;
  readonly way: 'open' | 'key' | 'sign_in';
  /**
   *   ready        it can be looked up in
   *   sign_in      somebody has to sign in, for the first time or again
   *   needs_client the app wants a client id that a person fetches there
   */
  readonly state: 'ready' | 'sign_in' | 'needs_client';
  readonly tools: readonly McpTool[];
  readonly toolsAt?: string;
  /** Tools the app says nothing of, and who said that they only read. */
  readonly onlyRead: Readonly<Record<string, { readonly by: string; readonly at: string }>>;
  readonly lookUps: readonly LookUp[];
  /** The source connection its documents are kept by, once there is a look-up. */
  readonly connectionId?: string;
  readonly signedInBy?: string;
  readonly signedInAt?: string;
  readonly by: string;
  readonly at: string;
  readonly sealed: Sealed;
}
interface Sealed {
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
}
interface Secrets {
  readonly url: string;
  readonly key?: string;
  /** The header the key goes in; Authorization: Bearer without one. */
  readonly header?: string;
  readonly signIn?: McpSignIn;
  readonly client?: McpClient;
  readonly tokens?: McpTokens;
  /** A sign-in somebody has begun: only they can end it, once. */
  readonly begun?: { readonly state: string; readonly verifier: string; readonly by: string; readonly until: string };
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const docKey = (id: string) => {
  if (!PLUG_ID.test(id)) throw new NotFoundError('no such app');
  return `plugs/${id}.json`;
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

async function config(c: Where) {
  const cfg = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
  return cfg ?? refuse('apps need XO_CREDENTIALS_KEY on this instance: their addresses and sign-ins are kept sealed', 'no_key');
}
const keyOf = async (c: Where) => tenantKey((await config(c)).masterKey, `\u0000plugs:${c.workspace.workspaceId}`);
/** Tests reach a stand-in on this machine; nothing else does. */
const allowPrivate = async (c: Where) => (await config(c)).mailTest?.loopbackPlainText === true;
async function seal(c: Where, id: string, s: Secrets): Promise<Sealed> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await keyOf(c), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(JSON.stringify(s), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
async function unseal(c: Where, p: Plug, purpose: string): Promise<Secrets> {
  await logSecretRead(c.dataConfig.dataRootDir, c.workspace.workspaceId, { kind: 'app', id: p.plugId, purpose });
  const de = createDecipheriv('aes-256-gcm', await keyOf(c), Buffer.from(p.sealed.iv, 'base64'));
  de.setAAD(Buffer.from(p.plugId));
  de.setAuthTag(Buffer.from(p.sealed.tag, 'base64'));
  return JSON.parse(Buffer.concat([de.update(Buffer.from(p.sealed.data, 'base64')), de.final()]).toString('utf8')) as Secrets;
}
export const listPlugs = async (c: Where): Promise<Plug[]> =>
  (await listDocs<Plug>(store(c), 'plugs')).sort((a, b) => a.at.localeCompare(b.at));
export async function getPlug(c: Where, id: string): Promise<Plug> {
  return (await readDoc<Plug>(store(c), docKey(id))) ?? Promise.reject(new NotFoundError('no such app'));
}
export const changePlug = async (c: Where, id: string, compute: (p: Plug) => Plug | Promise<Plug>): Promise<Plug> =>
  (await updateDoc<Plug>(store(c), c.workspace.workspaceId, docKey(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such app');
    return compute(cur);
  }))!;

/** What an app answered, as a person here can read it. */
const told = (e: unknown): never => {
  if (e instanceof ConnectorError) throw new XoError(ErrorCode.PRECONDITION_FAILED, e.message, { context: { reason: 'app' } });
  throw e;
};
/** Studio's address, which an app sends a person back to. */
export const studioOf = (env: Where['env']): string | undefined => {
  const s = (env['XO_PUBLIC_BASE_URL'] ?? '').trim().replace(/\/+$/, '');
  return s === '' ? undefined : s;
};
const redirectOf = (env: Where['env']): string =>
  `${studioOf(env) ?? refuse('an app that wants a sign-in sends you back to XO, so this instance needs its public address (XO_PUBLIC_BASE_URL)', 'no_address')}${SIGNED_IN_PATH}`;

/** The app opened for reading; a token that ran out is renewed first, and once more where the app does not take it. */
async function withApp<T>(c: Where, id: string, purpose: string, fn: (r: McpReader) => Promise<T>): Promise<T> {
  const priv = await allowPrivate(c);
  let p = await getPlug(c, id);
  let s = await unseal(c, p, purpose);
  const renew = async (): Promise<void> => {
    if (s.signIn === undefined || s.client === undefined || s.tokens?.refreshToken === undefined) throw new McpSignInNeeded('');
    const old = s.tokens.refreshToken;
    // one renewal at a time: a refresh token is often good for one use only
    p = await changePlug(c, id, async (cur) => {
      const now = await unseal(c, cur, 'renew');
      if (now.tokens?.refreshToken !== old) {
        s = now;
        return cur;
      }
      s = { ...now, tokens: await refreshMcpTokens(now.signIn!, now.client!, old, priv) };
      return { ...cur, sealed: await seal(c, id, s) };
    });
  };
  const once = async (): Promise<T> => {
    const token = s.tokens?.accessToken ?? s.key;
    const r = await openMcpReader({
      url: new URL(s.url),
      ...(token !== undefined ? { token } : {}),
      ...(s.tokens === undefined && s.header !== undefined ? { header: s.header } : {}),
      allowPrivate: priv,
    });
    try {
      return await fn(r);
    } finally {
      await r.close();
    }
  };
  try {
    const ends = s.tokens?.expiresAt;
    if (ends !== undefined && Date.parse(ends) < Date.now() + 60_000 && s.tokens?.refreshToken !== undefined) await renew();
    try {
      return await once();
    } catch (e) {
      if (!(e instanceof McpSignInNeeded) || s.tokens === undefined) throw e;
      await renew();
      return await once();
    }
  } catch (e) {
    if ((e instanceof McpSignInNeeded || e instanceof McpSignInRefused) && p.way === 'sign_in') {
      await changePlug(c, id, (cur) => ({ ...cur, state: 'sign_in' }));
      throw new ConnectorError('DENIED', `${p.name} wants somebody to sign in again`, 'none');
    }
    if (e instanceof McpSignInNeeded)
      throw new ConnectorError(
        'DENIED',
        p.way === 'key' ? `${p.name} does not take the key` : `${p.name} wants somebody to sign in`,
        'none',
      );
    throw e;
  }
}

export interface NewPlug {
  readonly address: string;
  readonly name?: string;
  readonly key?: string;
  readonly header?: string;
}
const freeName = (wanted: string, others: readonly Plug[]): string => {
  const name = wanted.slice(0, PLUG_LIMITS.name - 4);
  for (let n = 1; ; n++) {
    const s = n === 1 ? name : `${name} ${n}`;
    if (!others.some((p) => p.name.toLowerCase() === s.toLowerCase())) return s;
  }
};
/** Asks the app at this address who it is, and how somebody signs in to it. */
export async function plugIn(c: Where, i: NewPlug, by: string, now = new Date()): Promise<Plug> {
  const priv = await allowPrivate(c);
  let url: URL;
  try {
    url = new URL(i.address);
  } catch {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"address" is the web address of the app’s connector, beginning with https://');
  }
  if ((url.protocol !== 'https:' && !priv) || url.username !== '' || url.password !== '')
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"address" is the web address of the app’s connector, beginning with https://');
  url.hash = '';
  const all = await listPlugs(c);
  if (all.length >= PLUG_LIMITS.apps) return refuse(`up to ${PLUG_LIMITS.apps} apps are plugged in`, 'full');
  for (const p of all)
    if (p.host === url.hostname && new URL((await unseal(c, p, 'compare')).url).href === url.href)
      throw new XoError(ErrorCode.ALREADY_EXISTS, `${p.name} is plugged in already`, { context: { plugId: p.plugId } });
  const plugId = `pg_${randomBytes(10).toString('hex')}`;
  const secrets: Secrets = {
    url: url.href,
    ...(i.key !== undefined ? { key: i.key } : {}),
    ...(i.key !== undefined && i.header !== undefined ? { header: i.header } : {}),
  };
  let found: Pick<Plug, 'way' | 'state' | 'tools' | 'toolsAt'> & { readonly called?: string };
  let more: Partial<Secrets> = {};
  try {
    const r = await openMcpReader({
      url,
      ...(i.key !== undefined ? { token: i.key } : {}),
      ...(i.key !== undefined && i.header !== undefined ? { header: i.header } : {}),
      allowPrivate: priv,
    });
    try {
      found = {
        way: i.key !== undefined ? 'key' : 'open',
        state: 'ready',
        tools: await r.tools(),
        toolsAt: now.toISOString(),
        ...(r.server.name !== undefined ? { called: r.server.name } : {}),
      };
    } finally {
      await r.close();
    }
  } catch (e) {
    if (!(e instanceof McpSignInNeeded)) return told(e);
    if (i.key !== undefined) return refuse('the app does not take this key', 'app');
    redirectOf(c.env);
    const signIn = await findMcpSignIn(url, e.challenge, priv).catch(told);
    if (signIn === undefined) return refuse('the app wants a key: add it below, as the app’s own pages describe', 'wants_key');
    const client = await registerMcpClient(signIn, redirectOf(c.env), {
      clientDocument: `${studioOf(c.env)}/api${CLIENT_DOCUMENT_PATH}`,
      clientUri: studioOf(c.env)!,
      allowPrivate: priv,
    }).catch(told);
    more = { signIn, ...(client !== undefined ? { client } : {}) };
    found = { way: 'sign_in', state: client !== undefined ? 'sign_in' : 'needs_client', tools: [] };
  }
  const { called, ...rest } = found;
  const said = i.name ?? called;
  const name = freeName(said ?? url.hostname.replace(/^(?:mcp|api|www)\./, ''), all);
  const plug: Plug = {
    schema: 'xo.plug.v1',
    plugId,
    name,
    ...(said === undefined ? { unnamed: true as const } : {}),
    host: url.hostname,
    ...rest,
    onlyRead: {},
    lookUps: [],
    by,
    at: now.toISOString(),
    sealed: await seal(c, plugId, { ...secrets, ...more }),
  };
  await updateDoc<Plug>(store(c), c.workspace.workspaceId, docKey(plugId), () => plug);
  return plug;
}
/** For an app that takes only clients it knows: the id somebody was given there. */
export async function setClient(
  c: Where,
  id: string,
  client: { readonly clientId: string; readonly clientSecret?: string },
): Promise<Plug> {
  return changePlug(c, id, async (p) => {
    const s = await unseal(c, p, 'client');
    if (s.signIn === undefined) return refuse('this app has no sign-in', 'app');
    return { ...p, state: 'sign_in', sealed: await seal(c, id, { ...s, client: { ...client, secretIn: 'header' } }) };
  });
}
/** Where a person goes to sign in. */
export async function beginSignIn(c: Where, id: string, by: string, now = new Date()): Promise<string> {
  const redirectUri = redirectOf(c.env);
  let out = '';
  await changePlug(c, id, async (p) => {
    const s = await unseal(c, p, 'sign-in');
    if (s.signIn === undefined) return refuse('this app has no sign-in', 'app');
    if (s.client === undefined) return refuse('this app wants a client id first', 'needs_client');
    // Studio finds the workspace and the app in it; the rest cannot be guessed
    const state = `${c.workspace.workspaceId}.${id}.${randomBytes(24).toString('base64url')}`;
    const verifier = newVerifier();
    out = mcpAuthorizationUrl(s.signIn, s.client, { redirectUri, state, verifier });
    const begun = {
      state: createHash('sha256').update(state).digest('hex'),
      verifier,
      by,
      until: new Date(now.getTime() + SIGN_IN_MS).toISOString(),
    };
    return { ...p, sealed: await seal(c, id, { ...s, begun }) };
  });
  return out;
}
export interface CameBack {
  readonly state: string;
  readonly code: string;
  readonly iss?: string;
}
/** What the app sent back with the person who began, used once. */
export async function endSignIn(c: Where, i: CameBack, by: string, now = new Date()): Promise<Plug> {
  const id = i.state.split('.')[1] ?? '';
  const priv = await allowPrivate(c);
  let had: Secrets | undefined;
  await changePlug(c, id, async (p) => {
    const { begun, ...s } = await unseal(c, p, 'sign-in');
    if (begun === undefined || begun.state !== createHash('sha256').update(i.state).digest('hex') || begun.by !== by)
      return refuse('this sign-in was not begun here, or is used up; begin again', 'not_begun');
    had = { ...s, begun };
    return { ...p, sealed: await seal(c, id, s) };
  });
  const { begun, ...s } = had!;
  if (begun!.until < now.toISOString()) return refuse('the sign-in took too long; begin again', 'too_late');
  // whoever answers must be whom XO asked, where they say who they are
  if (i.iss !== undefined ? i.iss.replace(/\/+$/, '') !== s.signIn!.issuer.replace(/\/+$/, '') : s.signIn!.namesItself)
    return refuse('the answer did not come from the app’s own sign-in; begin again', 'other_issuer');
  const tokens = await mcpTokensFromCode(
    s.signIn!,
    s.client!,
    { code: i.code, verifier: begun!.verifier, redirectUri: redirectOf(c.env) },
    priv,
  ).catch(told);
  await changePlug(c, id, async (p) => ({
    ...p,
    state: 'ready',
    signedInBy: by,
    signedInAt: now.toISOString(),
    sealed: await seal(c, id, { ...s, tokens }),
  }));
  return lookAgain(c, id, now);
}
/** What the app offers now. */
export async function lookAgain(c: Where, id: string, now = new Date()): Promise<Plug> {
  const [tools, called] = await withApp(c, id, 'offers', async (r) => [await r.tools(), r.server.name] as const).catch(told);
  const others = await listPlugs(c);
  return changePlug(c, id, ({ unnamed, ...p }) => ({
    ...p,
    ...(unnamed === true && called !== undefined
      ? {
          name: freeName(
            called,
            others.filter((x) => x.plugId !== id),
          ),
        }
      : {}),
    tools,
    toolsAt: now.toISOString(),
  }));
}
export const nameOfTool = (t: McpTool): string => {
  const s =
    t.title ??
    t.name
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim();
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
};
/** Whether XO may ask with it: it only reads, by the app's word, or by a person's where the app says nothing. */
export const mayAsk = (p: Pick<Plug, 'onlyRead'>, t: McpTool): boolean =>
  t.says === 'reads' || (t.says === 'nothing' && p.onlyRead[t.name] !== undefined);

/** One look-up, page after page where the app gives it in pages. */
async function ask(r: McpReader, p: Pick<Plug, 'onlyRead' | 'name'>, i: Pick<LookUp, 'tool' | 'filled'>, now: Date): Promise<Answer> {
  // asked anew each time: what only read yesterday may change something today
  const t = (await r.tools()).find((x) => x.name === i.tool);
  if (t === undefined) throw new ConnectorError('DENIED', `${p.name} does not offer this look-up any more`, 'none');
  if (!mayAsk(p, t))
    throw new ConnectorError('DENIED', `${p.name} says that “${nameOfTool(t)}” changes something, so XO does not use it`, 'none');
  const fields = fieldsOf(t.inputSchema);
  const a = argsOf(fields, i.filled, now.toISOString().slice(0, 10));
  if (!a.ok) throw new ConnectorError('DENIED', `“${fields.find((f) => f.name === a.field)?.title ?? a.field}” ${a.problem}`, 'none');
  let out = answerOf(await r.call(t.name, a.args));
  const at = nextField(fields);
  for (
    let page = 2;
    page <= PLUG_LIMITS.pages && out.kind === 'rows' && out.more && at !== undefined && i.filled[at] === undefined;
    page++
  ) {
    const byNumber = /^page$/i.test(at);
    if (!byNumber && out.next === undefined) break;
    const next = answerOf(await r.call(t.name, { ...a.args, [at]: byNumber ? page : out.next! }));
    if (next.kind !== 'rows' || (next.next !== undefined && next.next === out.next)) {
      out = { ...out, more: next.kind !== 'nothing' && next.more };
      break;
    }
    out = { kind: 'rows', ...joinRows(out, next), more: next.more, ...(next.next !== undefined ? { next: next.next } : {}) };
  }
  return out;
}
export const tryLookUp = async (
  c: Where,
  id: string,
  i: Pick<LookUp, 'tool' | 'filled'>,
  onlyRead: boolean,
  now = new Date(),
): Promise<Answer> => {
  const p = await getPlug(c, id);
  const said = onlyRead ? { ...p.onlyRead, [i.tool]: { by: '', at: '' } } : p.onlyRead;
  return withApp(c, id, 'look-up', (r) => ask(r, { ...p, onlyRead: said }, i, now)).catch(told);
};
export async function keepLookUp(
  c: Where,
  id: string,
  i: Pick<LookUp, 'name' | 'tool' | 'filled' | 'as' | 'part' | 'headers'>,
  onlyRead: boolean,
  by: string,
  now = new Date(),
): Promise<{ readonly plug: Plug; readonly lookUp: LookUp }> {
  const at = now.toISOString();
  const lookUp: LookUp = { ...i, lookUpId: `lk_${randomBytes(8).toString('hex')}`, by, at };
  const plug = await changePlug(c, id, (p) => {
    const t = p.tools.find((x) => x.name === i.tool);
    if (t === undefined) throw new NotFoundError('no such look-up');
    const said = onlyRead && t.says === 'nothing' ? { ...p.onlyRead, [t.name]: p.onlyRead[t.name] ?? { by, at } } : p.onlyRead;
    if (!mayAsk({ onlyRead: said }, t)) return refuse('XO only looks things up, and this may change something', 'changes');
    if (p.lookUps.length >= PLUG_LIMITS.lookUps) return refuse(`up to ${PLUG_LIMITS.lookUps} look-ups are kept for an app`, 'full');
    if (p.lookUps.some((l) => l.name.toLowerCase() === i.name.toLowerCase()))
      throw new XoError(ErrorCode.ALREADY_EXISTS, `“${i.name}” is kept already: give this one another name`);
    return { ...p, onlyRead: said, lookUps: [...p.lookUps, lookUp] };
  });
  return { plug, lookUp };
}
export const dropLookUp = (c: Where, id: string, lookUpId: string): Promise<Plug> =>
  changePlug(c, id, (p) => {
    if (!p.lookUps.some((l) => l.lookUpId === lookUpId)) throw new NotFoundError('no such look-up');
    const lookUps = p.lookUps.filter((l) => l.lookUpId !== lookUpId);
    // what nobody looks up with any more is not trusted for the next time either
    const onlyRead = Object.fromEntries(Object.entries(p.onlyRead).filter(([t]) => lookUps.some((l) => l.tool === t)));
    return { ...p, lookUps, onlyRead };
  });
/** Takes the app out, and tells it that the sign-in is over where it wants to know. */
export async function takeOut(c: Where, id: string): Promise<Plug> {
  const p = await getPlug(c, id);
  const s = await unseal(c, p, 'end').catch(() => undefined);
  if (s?.signIn !== undefined && s.client !== undefined && s.tokens !== undefined)
    await revokeMcpToken(s.signIn, s.client, s.tokens.refreshToken ?? s.tokens.accessToken, await allowPrivate(c));
  const r = await store(c).delete(docKey(id));
  if (!r.ok && r.error.code !== ErrorCode.STORAGE_OBJECT_NOT_FOUND) throw r.error;
  return p;
}

/** One kept look-up as a file: rows as CSV, words as text. It keeps the kind it was kept with, or whoever uses it would be misled. */
export interface LookedUp {
  readonly lookUp: LookUp;
  readonly fileName: string;
  readonly extension: '.csv' | '.txt';
  readonly bytes?: Uint8Array;
  /** Why it could not be looked up this time. */
  readonly problem?: string;
}
export const fileNameOf = (l: Pick<LookUp, 'name' | 'as'>): string => `${l.name}${l.as === 'rows' ? '.csv' : '.txt'}`;
export async function lookUpAll(c: Where, id: string, now = new Date()): Promise<LookedUp[]> {
  const p = await getPlug(c, id);
  return withApp(c, id, 'look-up', async (r) => {
    const out: LookedUp[] = [];
    for (const l of p.lookUps) {
      const extension = l.as === 'rows' ? ('.csv' as const) : ('.txt' as const);
      const file = { lookUp: l, fileName: fileNameOf(l), extension };
      try {
        const a = await ask(r, p, l, now);
        const text =
          a.kind === 'rows'
            ? csvOf(a)
            : a.kind === 'words'
              ? `${a.text}\n`
              : l.headers !== undefined
                ? csvOf({ headers: l.headers, rows: [] })
                : undefined;
        if (a.more && l.part !== true)
          out.push({
            ...file,
            problem: `“${l.name}”: the app holds more than it gives at once; ask for less, or say that a part is enough`,
          });
        else if (text === undefined) out.push({ ...file, problem: `“${l.name}”: the app found nothing` });
        else if (a.kind !== 'nothing' && (a.kind === 'rows') !== (l.as === 'rows'))
          out.push({ ...file, problem: `“${l.name}”: the app answers in another form than before` });
        else out.push({ ...file, bytes: new TextEncoder().encode(text) });
      } catch (e) {
        if (e instanceof McpSignInNeeded) throw e;
        if (!(e instanceof ConnectorError)) throw e;
        out.push({ ...file, problem: `“${l.name}”: ${e.message}` });
      }
    }
    return out;
  });
}
export type { Field };
