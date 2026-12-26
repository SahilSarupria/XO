/**
 * ADR 0129 — XO by email. People here write or forward to an address of the business's own, and XO answers them from the business's
 * records, each with what they themselves may see and do. The address, the thread and everything in it are in the business's mailbox,
 * whichever model or assistant is used next year.
 *
 *   by-mail/settings.json        which mailbox, which address, which account answers, and how the mail provider marks a checked sender
 *   by-mail/messages/<…>.json    one message: who, what kind of thing, what became of it. Never what it said.
 *
 * What holds: only a person of this workspace is answered, and only at the address on their own account, whatever address the message
 * asks to be answered at; a sender the provider has not checked is not acted for; nothing is approved by email.
 */
import { createHash, randomInt } from 'node:crypto';
import type { ResidencyPolicy } from '@xo/ai-core';
import { MimeError, parseEmail, type ParsedEmail } from '@xo/compiler';
import type { Answered } from '@xo/desk';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { readInstanceStop } from '@xo/instance';
import type { Evidence, KnowledgePort, Principal } from '@xo/intelligence';
import { gridsIn } from '@xo/side-by-side';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { reachableModels } from '../chat/governed.js';
import { groundedTurn } from '../chat/grounded.js';
import { sendGoverned } from '../email/governed-send.js';
import { finishedAbout } from '../finished/for-others.js';
import { FINISHED } from '@xo/made-from';
import { keepFinished } from '../finished/service.js';
import { asPerson, type PersonDeps } from '../inside/as-person.js';
import { passagesFor } from '../inside/passages.js';
import type { Inside } from '../inside/service.js';
import { peopleStoreFor } from '../people/people-store.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { workspaceSourcesStore, workspaceStateStore } from '../workspace/workspace-context.js';
import { roleOf } from '../workspace/workspace.js';
import { BY_MAIL_SETTINGS, type Where } from './door.js';
import { addressed, automatic, checkedBy, domainOf, fromOf, insideExchange, wishOf, writtenIn, type Wish } from './read.js';

export { type Where } from './door.js';
export const BY_MAIL_LIMITS = { eachDay: 40, shown: 100, files: 5 } as const;

export interface Settings {
  readonly schema: 'xo.by-mail.v1';
  readonly on: boolean;
  /** Whether a person may start work by email. */
  readonly start: boolean;
  readonly connectionId: string;
  /** What people write to: an address that lands in that mailbox. */
  readonly address: string;
  /** The account that answers. */
  readonly credentialId: string;
  /** Written in the subject of the first message, which shows how a checked sender looks here. */
  readonly code: string;
  readonly proof?: { readonly by: string; readonly at: string; readonly how: 'provider' | 'exchange' };
  /** Why the last first message did not do, for the person who sent it. */
  readonly refused?: { readonly why: 'not_checked'; readonly at: string };
  readonly since: string;
  readonly by: string;
  readonly at: string;
}
export type Became = 'answered' | 'held' | 'not_sent';
export interface Message {
  readonly schema: 'xo.by-mail-message.v1';
  readonly key: string;
  readonly sourceId: string;
  readonly at: string;
  /** A person of this workspace whose address it says it is from. */
  readonly person: string;
  readonly kind?: Wish['kind'];
  readonly state: 'taken' | Became;
  readonly why?: 'not_checked' | 'too_many' | 'stopped' | 'may_not' | 'not_sent' | 'interrupted';
  readonly answeredAt?: string;
}
export interface MailDeps extends PersonDeps {
  readonly studio: string;
  readonly endpoints?: Parameters<typeof sendGoverned>[0]['endpoints'];
}

const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const messageKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 32);
const docKey = (k: string) => {
  if (!/^[0-9a-f]{32}$/.test(k)) throw new NotFoundError('no such message');
  return `by-mail/messages/${k}.json`;
};
export const readSettings = (c: Where): Promise<Settings | undefined> => readDoc<Settings>(store(c), BY_MAIL_SETTINGS);
export const listMessages = async (c: Where): Promise<Message[]> =>
  (await listDocs<Message>(store(c), 'by-mail/messages')).sort((a, b) => b.at.localeCompare(a.at));
/** What keeps it from being switched on here, if anything. */
export const standsInTheWay = (residency: ResidencyPolicy): 'stays_here' | undefined =>
  residency.mode === 'strict_local' ? 'stays_here' : undefined;

export async function setUp(
  c: Where,
  i: { readonly connectionId: string; readonly address: string; readonly credentialId: string },
  by: string,
  now = new Date(),
): Promise<Settings> {
  const s: Settings = {
    schema: 'xo.by-mail.v1',
    on: false,
    start: false,
    ...i,
    address: i.address.toLowerCase(),
    // no letters that are mistaken for others
    code: `XO-${Array.from({ length: 6 }, () => 'ACDEFGHJKMNPQRTUVWXY34679'[randomInt(25)]).join('')}`,
    since: now.toISOString(),
    by,
    at: now.toISOString(),
  };
  await updateDoc<Settings>(store(c), c.workspace.workspaceId, BY_MAIL_SETTINGS, () => s);
  return s;
}
export async function switchTo(
  c: Where,
  i: { readonly on: boolean; readonly start: boolean },
  by: string,
  now = new Date(),
): Promise<Settings> {
  return (await updateDoc<Settings>(store(c), c.workspace.workspaceId, BY_MAIL_SETTINGS, (cur) => {
    if (cur === undefined) throw new NotFoundError('no address is set up');
    if (i.on && cur.proof === undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'send the first message first, so XO sees how your mail provider marks a sender it checked',
        {
          context: { reason: 'no_proof' },
        },
      );
    // what came while it was off stays unanswered
    return { ...cur, on: i.on, start: i.start, ...(i.on && !cur.on ? { since: now.toISOString() } : {}), by, at: now.toISOString() };
  }))!;
}
export async function takeAway(c: Where): Promise<void> {
  const r = await store(c).delete(BY_MAIL_SETTINGS);
  if (!r.ok && r.error.code !== ErrorCode.STORAGE_OBJECT_NOT_FOUND) throw r.error;
}

/** The person of this workspace an address belongs to, by the address their own way of signing in verified. */
async function personAt(c: Where, address: string): Promise<{ readonly id: string; readonly email: string } | undefined> {
  const people = peopleStoreFor(c.dataConfig.dataRootDir);
  for (const id of new Set([c.workspace.identityId, ...(c.workspace.members ?? []).map((m) => m.identityId)])) {
    if (roleOf(c.workspace, id) === undefined) continue;
    const p = await people.get(id).catch(() => undefined);
    if (p?.email?.toLowerCase() === address) return { id, email: p.email };
  }
  return undefined;
}

// ---- answering -----------------------------------------------------------------------------------------------------------------------

const capital = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
/** What the port finds, with the documents' own sentences and finished documents beside it, as an assistant is given them (ADR 0123). */
function withPassages(port: KnowledgePort, c: Where): KnowledgePort {
  return {
    retrieve: async (q) => {
      const [r, docs, finished] = [await port.retrieve(q), await passagesFor(c, q.query, 8), await finishedAbout(c, q.query, 4)];
      const more = [...docs.found, ...finished].map((p, i): Evidence => ({
        id: `mail-${i}`,
        sourceId: `mail-${i}`,
        sourceName: p.source,
        excerpt: p.text,
        asOf: p.asOf,
      }));
      return r.status === 'ok' ? { ...r, evidence: [...more, ...r.evidence] } : more.length > 0 ? { status: 'ok', evidence: more } : r;
    },
  };
}
async function answerQuestion(
  c: Where,
  deps: MailDeps,
  as: NonNullable<Awaited<ReturnType<typeof asPerson>>>,
  o: Inside,
  question: string,
): Promise<string> {
  const settings = await new FsSettingsStore(store(c), c.workspace.workspaceId).get();
  let models = 0;
  try {
    models = deps.engine.providerFor === undefined ? 0 : reachableModels(settings, deps.engine.providerFor).length;
  } catch {
    // no model is chosen for this workspace: the records speak for themselves
  }
  if (models > 0)
    try {
      const principal: Principal = {
        identityId: o.link.person,
        workspaceId: c.workspace.workspaceId,
        role: o.role,
        ...(as.authenticated !== undefined ? { authenticated: as.authenticated } : {}),
      } as Principal;
      const g = await groundedTurn(
        { workspace: c.workspace, dataConfig: c.dataConfig, env: deps.engine.env, providerFor: deps.engine.providerFor! },
        { knowledge: withPassages(deps.knowledge(c.workspace), c), principal, question, history: [] },
      );
      const from = g.result.citations.map((x) => `[${x.index}] ${x.sourceName}${x.asOf !== undefined ? ` (${x.asOf.slice(0, 10)})` : ''}`);
      return from.length > 0
        ? `${g.result.text}\n\nFrom:\n${from.join('\n')}`
        : `${g.result.text}\n\nThis does not rest on anything in your records.`;
    } catch {
      // the model could not be asked: what the records say is still worth having
    }
  const r = await as.host.call('search_company_knowledge', { question });
  const found = (r.data as { found?: { number: number; source: string; asOf: string | null; passage: string }[] }).found ?? [];
  const unread = /\n\n(Not searched, [\s\S]*)$/.exec(r.text)?.[1];
  return [
    found.length === 0
      ? 'Your records say nothing about this.'
      : `Your records say:\n\n${found
          .slice(0, 5)
          .map((f) => `[${f.number}] ${f.source}${f.asOf !== null ? ` (${f.asOf})` : ''}\n${f.passage}`)
          .join('\n\n')}`,
    ...(unread !== undefined ? [unread] : []),
  ].join('\n\n');
}
const HELP = `Write to this address as you would to a colleague. For example:

- a question about anything in your records
- What needs me?
- How is the monthly report doing?
- Start the monthly report
- Remember that the office closes at 4 pm on Fridays
- forward a message or attach a file, and it is kept with your documents
- Compare, with the result you got from another assistant: XO holds it against its own
- Keep this, with a report or letter you finished: XO tells you when a figure in it is not true any more`;

interface Files {
  readonly name: string;
  readonly extension: string;
  readonly bytes: Uint8Array;
}
async function answer(
  c: Where,
  deps: MailDeps,
  as: NonNullable<Awaited<ReturnType<typeof asPerson>>>,
  o: Inside,
  wish: Wish,
  m: {
    readonly note: string;
    readonly forwarded: string;
    readonly files: readonly Files[];
    readonly kept: readonly string[];
    readonly subject: string;
  },
): Promise<string> {
  const call = async (name: string, args: Record<string, string> = {}): Promise<Answered> => {
    try {
      return await as.host.call(name, args);
    } catch (e) {
      if (e instanceof XoError && e.code !== ErrorCode.UNKNOWN) return { text: `${capital(e.message)}.`, data: {}, failed: true };
      throw e;
    }
  };
  switch (wish.kind) {
    case 'help':
      return HELP;
    case 'needs_me':
      return (await call('what_needs_me')).text;
    case 'work':
      return (await call('list_workflows')).text;
    case 'status': {
      // "how is the weather" names no work here: then it is a question like any other
      const r = await call('workflow_status', { workflow: wish.name });
      return r.failed === true && !r.text.startsWith('More than one')
        ? answerQuestion(c, deps, as, o, m.note)
        : r.text.replace(' Ask the person which.', ' Say which.');
    }
    case 'start':
      return as.host.tools.some((t) => t.name === 'start_workflow')
        ? (await call('start_workflow', { workflow: wish.name })).text
            .replace(' Ask the person which.', ' Say which.')
            .replace(' List them with list_workflows.', '')
        : `Work is not started by email here. Whoever manages the workspace can allow it. You can start it in XO: ${deps.studio}/w/${encodeURIComponent(c.workspace.workspaceId)}/work`;
    case 'remember':
      return as.may.includes('author')
        ? (await call('remember_for_the_team', { fact: capital(wish.fact.trim()) })).text
        : 'You may read here, not add to what the team remembers.';
    case 'compare': {
      if (!as.may.includes('author')) return 'You may read here, not compare work.';
      const text = [m.note.split('\n').slice(1).join('\n'), m.forwarded].find((t) => gridsIn(t).length > 0);
      const file = m.files.find((f) => /^\.(?:csv|txt|md)$/.test(f.extension));
      const result = file !== undefined ? new TextDecoder().decode(file.bytes) : text;
      if (result === undefined)
        return 'There is no table or list in the message to compare. Paste the result below the word “Compare”, or attach it as a CSV file. Other files are compared in XO.';
      return (await call('compare_with_xo', { result: result.slice(0, 40_000) })).text
        .replace('Do not decide who is right. Tell the person what differs; they say who was right in XO:', 'Say who was right in XO:')
        .replace(/\byours\b/g, 'the other');
    }
    case 'keep': {
      if (!as.may.includes('author')) return 'You may read here, not keep documents.';
      const lines: string[] = [];
      for (const f of m.files
        .filter((x) => (FINISHED.extensions as readonly string[]).includes(x.extension))
        .slice(0, BY_MAIL_LIMITS.files)) {
        const title = f.name.replace(/\.[a-z0-9]+$/i, '');
        try {
          const r = await keepFinished(
            c,
            { title, extension: f.extension, bytes: f.bytes, madeWith: 'other', waiting: true },
            o.link.person,
          );
          const t = r.doc.trace;
          lines.push(
            r.here ? `- ${title}: XO has it already` : `- ${title}: XO found where ${t.rests.length} of its ${t.figures} figures came from`,
          );
        } catch (e) {
          if (!(e instanceof XoError)) throw e;
          lines.push(`- ${title}: ${e.message}`);
        }
      }
      return lines.length === 0
        ? 'None of the files is a kind of document XO keeps: Word, PowerPoint, Excel, PDF, web page, Markdown, text or CSV.'
        : `Handed over:\n${lines.join('\n')}\n\nLook at it once and keep it in XO: ${deps.studio}/w/${encodeURIComponent(c.workspace.workspaceId)}/knowledge/finished`;
    }
    case 'files':
      return m.kept.length === 0
        ? 'The message is kept with your documents. No file in it could be opened.'
        : `Kept with your documents:\n${m.kept.map((n) => `- ${n}`).join('\n')}\n\nAsk about them here, or from any assistant you connected.`;
    case 'question':
      return answerQuestion(c, deps, as, o, wish.text);
  }
}

/** One message, from the mailbox to the answer. `yes`: the person said in XO that it was them (their provider had not checked it). */
async function handleOne(c: Where, deps: MailDeps, s: Settings, sourceId: string, yes: boolean, now: Date): Promise<void> {
  const sources = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const [rec, bytes] = [await sources.get(sourceId), await sources.getContent(sourceId)];
  if (!rec.ok || !bytes.ok) return;
  let mail: ParsedEmail;
  try {
    mail = parseEmail(bytes.value, { withContent: true });
  } catch (e) {
    if (e instanceof MimeError) return;
    throw e;
  }
  const h = mail.headers;
  if (!addressed(h, s.address) || automatic(h)) return;
  const from = fromOf(h);
  const person = from === undefined ? undefined : await personAt(c, from);
  // a stranger is not answered, and not written down either: it is one more message in the mailbox
  if (from === undefined || person === undefined) return;
  const checked = checkedBy(h);
  const exchange =
    insideExchange(h) &&
    (await new FsSourceConnectionStore(c.workspace, c.dataConfig).require(s.connectionId)).mailbox?.protocol === 'microsoft_graph';

  // the first message, which only shows how the provider marks a sender it has checked
  if (s.proof === undefined) {
    if (!(mail.subject ?? '').toUpperCase().includes(s.code) || person.id !== s.by) return;
    const ok = checked?.passes(domainOf(from)) === true;
    await updateDoc<Settings>(store(c), c.workspace.workspaceId, BY_MAIL_SETTINGS, (cur) => {
      if (cur === undefined || cur.code !== s.code) return undefined;
      const { refused: _r, ...rest } = cur;
      return ok || exchange
        ? {
            ...rest,
            proof: { by: ok ? checked!.by : '', at: now.toISOString(), how: ok ? 'provider' : 'exchange' },
            on: true,
            since: now.toISOString(),
          }
        : { ...rest, refused: { why: 'not_checked', at: now.toISOString() } };
    });
    await sources.retire(sourceId, { at: now.toISOString(), reason: 'removed' });
    return;
  }
  if (!s.on || (!yes && Date.parse(mail.date ?? '') < Date.parse(s.since) - 120_000)) return;
  const key = messageKey(mail.messageId ?? sourceId);
  const base = { schema: 'xo.by-mail-message.v1' as const, key, sourceId, at: now.toISOString(), person: person.id };
  const write = (m: Partial<Message>) =>
    updateDoc<Message>(store(c), c.workspace.workspaceId, docKey(key), (cur) => {
      const { why: _w, ...was } = cur ?? { ...base, state: 'taken' as const };
      return { ...was, ...m } as Message;
    });
  let first = false;
  await updateDoc<Message>(store(c), c.workspace.workspaceId, docKey(key), (cur) => {
    first = cur === undefined || (yes && cur.state === 'held');
    return first ? { ...(cur ?? base), state: 'taken' } : undefined;
  });
  if (!first) return;
  const proven = yes || (s.proof.how === 'provider' && checked?.by === s.proof.by && checked.passes(domainOf(from))) || exchange;
  if (!proven) {
    await sources.retire(sourceId, { at: now.toISOString(), reason: 'removed' });
    return void (await write({ state: 'held', why: 'not_checked' }));
  }

  const instance = await readInstanceStop(c.dataConfig.dataRootDir).catch(() => undefined);
  const controls = await new FsControlsStore(store(c), c.workspace.workspaceId).getControls().catch(() => undefined);
  if ((instance !== undefined && instance !== null) || controls?.paused === true)
    return void (await write({ state: 'held', why: 'stopped' }));
  const today = (await listMessages(c)).filter(
    (m) => m.person === person.id && m.at.slice(0, 10) === now.toISOString().slice(0, 10),
  ).length;
  if (today > BY_MAIL_LIMITS.eachDay) return void (await write({ state: 'held', why: 'too_many' }));
  const role = roleOf(c.workspace, person.id, now.getTime());
  if (role === undefined || (deps.accountIsOn !== undefined && !(await deps.accountIsOn(person.id))))
    return void (await write({ state: 'held', why: 'may_not' }));
  const o: Inside = {
    c,
    role,
    link: {
      schema: 'xo.inside-link.v1',
      linkId: `mail_${key.slice(0, 12)}`,
      person: person.id,
      app: 'Email',
      host: 'email',
      clientId: 'email',
      madeAt: s.at,
      endsAt: s.at,
      used: {},
    },
    settings: { schema: 'xo.inside-settings.v1', on: true, start: s.start, hosts: [], by: s.by, at: s.at },
  };
  const as = await asPerson(deps, o, deps.studio, () => now);
  if (as === undefined) return void (await write({ state: 'held', why: 'may_not' }));

  const written = writtenIn(mail.body);
  const files = mail.attachments
    .filter((a) => !a.inline && a.content !== undefined && a.filename !== undefined)
    .map((a): Files => ({ name: a.filename!, extension: /\.[a-z0-9]+$/i.exec(a.filename!)?.[0].toLowerCase() ?? '', bytes: a.content! }));
  const kept = (rec.value.attachments ?? []).flatMap((a) => (a.sourceId !== undefined && a.filename !== undefined ? [a.filename] : []));
  const subject = mail.subject ?? '';
  const wish = wishOf(subject, written.note, files.length > 0 || written.forwarded !== '');
  // what somebody asked is not something the business knows: only what they sent to be kept stays among its documents
  if (wish.kind !== 'files' && !(wish.kind === 'question' && written.forwarded !== ''))
    await sources.retire(sourceId, { at: now.toISOString(), reason: 'removed' });
  // and neither is another assistant's result, or a document made from the records
  if (wish.kind === 'keep' || wish.kind === 'compare')
    for (const x of rec.value.attachments ?? [])
      if (x.sourceId !== undefined) await sources.retire(x.sourceId, { at: now.toISOString(), reason: 'removed' });
  const text = await answer(c, deps, as, o, wish, { ...written, note: written.note !== '' ? written.note : subject, files, kept, subject });

  const audit = openWorkspaceAuditLog(c.workspace, c.dataConfig);
  const r = await sendGoverned(
    {
      workspace: c.workspace,
      dataConfig: c.dataConfig,
      env: deps.engine.env,
      ...(deps.engine.audit !== undefined ? { audit: deps.engine.audit } : {}),
      ...(deps.endpoints !== undefined ? { endpoints: deps.endpoints } : {}),
    },
    {
      credentialId: s.credentialId,
      capabilityId: 'by_mail.answer.send',
      purpose: 'by-mail:answer.send',
      dispatchKey: `by-mail:${key}`,
      to: [person.email],
      subject: `Re: ${subject.replace(/^(?:\s*re\s*:)+\s*/i, '').replace(/[\r\n\u0000]+/g, ' ') || 'your message'}`.slice(0, 200),
      body: `${text}\n\n--\nXO answers you alone, at the address on your account, with what you may see there. Decisions are taken in XO, never by email.`,
      alsoAllowed: [person.email],
      ...(mail.messageId !== undefined ? { inReplyTo: mail.messageId } : {}),
    },
  );
  const sent = r.kind === 'confirmed_success';
  await write({
    kind: wish.kind,
    state: sent ? 'answered' : 'not_sent',
    ...(sent ? { answeredAt: new Date().toISOString() } : { why: 'not_sent' as const }),
  });
  await audit.append({
    event: 'by_mail.answered',
    actor: { identityId: person.id, kind: 'user' },
    result: sent ? 'succeeded' : 'failed',
    target: { kind: 'message', id: key },
    detail: { kind: wish.kind, characters: text.length, files: files.length },
  });
}
/** Every message that came, one after another: two from one person are answered in the order they were written. */
export async function answerMail(
  deps: MailDeps,
  c: Where,
  connectionId: string,
  sourceIds: readonly string[],
  now = new Date(),
): Promise<void> {
  for (const id of sourceIds) {
    const s = await readSettings(c);
    if (
      s === undefined ||
      s.connectionId !== connectionId ||
      (!s.on && s.proof !== undefined) ||
      standsInTheWay(deps.residency) !== undefined
    )
      return;
    try {
      await handleOne(c, deps, s, id, false, now);
    } catch (e) {
      process.stderr.write(`[xo-api] a message to XO in ${c.workspace.workspaceId} could not be answered: ${(e as Error).message}\n`);
    }
  }
}
/** "That was me": a message whose sender the provider had not checked, said by that person, signed in. */
export async function itWasMe(deps: MailDeps, c: Where, key: string, person: string, now = new Date()): Promise<void> {
  const [s, m] = [await readSettings(c), await readDoc<Message>(store(c), docKey(key))];
  if (s?.on !== true || m === undefined || m.person !== person) throw new NotFoundError('no such message');
  if (m.state !== 'held')
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this message does not wait any more', { context: { reason: 'not_waiting' } });
  await handleOne(c, deps, s, m.sourceId, true, now);
}
