/**
 * ADR 0156 to 0159 — choosing between options.
 *
 *   POST /workspaces/:ws/choices                          options from their words, or from papers here (author)
 *   GET  /workspaces/:ws/choices                          those somebody works on, those to look at again, and what was decided last (read)
 *   GET  /workspaces/:ws/choices/:id                      one, worked out as it stands (read)
 *   POST /workspaces/:ws/choices/:id/say                  something said about it: "parking is a must" (author)
 *   POST /workspaces/:ws/choices/:id/do                   one change (author)
 *   POST /workspaces/:ws/choices/:id/decide               this one, and why (author)
 *   POST /workspaces/:ws/choices/:id/open                 it is not decided after all (author)
 *   POST /workspaces/:ws/choices/:id/look                 bring it up again on a day, or not (author)
 *   POST /workspaces/:ws/choices/:id/went                 how it went (author)
 *   POST /workspaces/:ws/choices/:id/again                the same question again, from what counted then (author)
 *   POST /workspaces/:ws/choices/:id/write                a letter to who made an offer, to read and send (author)
 *   GET  /workspaces/:ws/choices/:id/page/:sourceId/:page the page an offer stands on, as a picture (read)
 *   GET  /workspaces/:ws/choices/:id/file                 an Excel file (read)
 *   POST /workspaces/:ws/choices/:id/people               who is asked what counts for them (author)
 *   GET  /workspaces/:ws/choices/:id/letter               what each would be told, and everybody's link (author)
 *   POST /workspaces/:ws/choices/:id/send                 the letters are got ready, and wait for a yes (manage)
 *   DELETE /workspaces/:ws/choices/:id                    (author)
 *   GET  /weigh/:token    POST /weigh/:token              somebody's own page (public: the link is the key)
 */
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { readChanges, readChoice, type Level } from '@xo/choosing';
import { pagePicture } from '@xo/compiler';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { rulesFor } from '../ask/choices.js';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { recordChoice } from '../choices/audit.js';
import { choiceFile } from '../choices/file.js';
import { letterTo, roundFor, sendRound } from '../choices/letters.js';
import { askedOf, decidedPage, saidPage, weighPage } from '../choices/page.js';
import {
  againFrom,
  decide,
  doAll,
  doTo,
  hearView,
  listChoices,
  lookOn,
  refuse,
  setPeople,
  showChoice,
  startChoice,
  undecide,
  wentHow,
  type Changed,
} from '../choices/service.js';
import { readChoiceDo } from '../choices/shape.js';
import { choiceKey, getChoice, openWeigh, pathFor, state, WEIGH_PUBLIC_PREFIX, type KeptChoice } from '../choices/store.js';
import { showDraft } from '../drafts/service.js';
import { closedGathering, documentOf, goTo, pageOf, slowDown } from '../gather/page.js';
import { publicApi, tooMany } from '../gather/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { sourcesOf } from '../papers/store.js';
import { isDay } from '../roads/shape.js';
import { isSandbox } from '../sandbox/sandbox.js';
import { readMessage } from '../ways/service.js';
import type { Where } from '../whole-jobs/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Body = Readonly<Record<string, unknown>>;
const only = (b: Body, fields: readonly string[]) => {
  const extra = Object.keys(b).filter((k) => !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};
const words = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : bad(`"${what}" is up to ${max} characters`);
const zone = (v: unknown): string => {
  if (v === undefined) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: v as string });
    return v as string;
  } catch {
    return bad('"timezone" is a time zone, like Europe/London');
  }
};
const names = (v: unknown): string[] =>
  Array.isArray(v) && v.length > 0 && v.length <= 40 && v.every((n) => typeof n === 'string' && n.trim() !== '' && n.length <= 80)
    ? (v as string[]).map((n) => n.replace(/\s+/g, ' ').trim())
    : bad('"names" is a list of up to 40 names');
const senderOf = (c: Where): string => (c.workspace.name ?? '').trim() || 'The team';
const quiet = { 'cache-control': 'no-store' };

export function registerChoiceRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string) => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    const c: Where = { workspace, dataConfig, env };
    return { c, by: callerIdentityId(req) };
  };
  const base = '/workspaces/:workspaceId/choices';
  const idOf = (req: ApiRequest) => req.params['choiceId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, id: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'choice', id }, detail });
  /** Everybody's link is shown to those who may ask people, and to nobody else. */
  const linksFor = async (req: ApiRequest, c: Where, r: KeptChoice) =>
    r.asks.length > 0 && r.decided === undefined && (await hasPermission(req, c.workspace, 'author'))
      ? { url: (name: string) => `${publicApi(env) ?? ''}${pathFor(c, r, name)}` }
      : {};
  const shown = async (req: ApiRequest, c: Where, by: string, x: Changed, status = 200) =>
    json(
      status,
      {
        choice: await showChoice(c, x.choice, by, await linksFor(req, c, x.choice)),
        said: x.said,
        ...(x.option !== undefined ? { option: x.option } : {}),
        ...(x.aspect !== undefined ? { aspect: x.aspect } : {}),
        ...(x.open !== undefined ? { open: x.open } : {}),
        ...(x.quiet === true ? { quiet: true } : {}),
      },
      quiet,
    );

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'make a choice');
    const b = await readBody(req);
    only(b, ['text', 'timezone']);
    const text = words(b['text'], 'text', 40_000);
    const timezone = zone(b['timezone']);
    const r = readChoice(text, rulesFor(timezone));
    if (r?.choice === undefined) return json(200, { choice: null }, quiet);
    const choice = await startChoice(c, by, r.choice, { asked: text, timezone, how: 'said' });
    await audit(req, c, 'choice.made', choice.choiceId, { how: 'said', options: choice.options.length });
    return shown(req, c, by, { choice, said: '' }, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { choices: await listChoices(c) }, quiet);
  });
  router.get(`${base}/:choiceId`, async (req) => {
    const { c, by } = await may(req, 'read');
    return shown(req, c, by, { choice: await getChoice(c, idOf(req)), said: '' });
  });
  router.get(`${base}/:choiceId/file`, async (req) => {
    const { c, by } = await may(req, 'read');
    const r = await getChoice(c, idOf(req));
    const f = choiceFile(await showChoice(c, r, by));
    await audit(req, c, 'choice.taken', r.choiceId, { bytes: f.bytes.length });
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'Choice.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  router.get(`${base}/:choiceId/page/:sourceId/:page`, async (req) => {
    const { c } = await may(req, 'read');
    const r = await getChoice(c, idOf(req));
    const paper = r.options.find((o) => o.from !== undefined && o.from.sourceId === req.params['sourceId'])?.from;
    const n = Number(req.params['page']);
    if (paper === undefined || !Number.isInteger(n) || n < 1 || n > 200) throw new NotFoundError('that page is not in this choice');
    const bytes = await sourcesOf(c).getContent(paper.sourceId);
    const p = bytes.ok ? await pagePicture(extname(paper.name), bytes.value, n).catch(() => undefined) : undefined;
    if (p === undefined) throw new NotFoundError('that page cannot be shown');
    return {
      status: 200,
      headers: { 'content-type': p.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=600' },
      body: Buffer.from(p.bytes),
    };
  });

  const act = (
    path: string,
    event: Extract<AuditEventType, `choice.${string}`>,
    fields: readonly string[],
    f: (c: Where, by: string, id: string, b: Body) => Promise<Changed>,
  ) =>
    router.post(`${base}/:choiceId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', 'change a choice');
      const b = await readBody(req);
      only(b, fields);
      const x = await f(c, by, idOf(req), b);
      if (x.quiet !== true)
        await audit(req, c, path === 'say' && x.open === 'decide' ? 'choice.decided' : event, x.choice.choiceId, { how: path });
      return shown(req, c, by, x);
    });
  act('say', 'choice.changed', ['text'], async (c, by, id, b) => {
    const text = words(b['text'], 'text', 1_200);
    const r = await getChoice(c, id);
    const x = readChanges(text, r, { ...rulesFor(r.timezone), ...(r.currency !== undefined ? { currency: r.currency } : {}) });
    if (x.changes.length === 0)
      return refuse(
        'XO did not see what to change. Say it with what it is about, like “parking is a must” or “the Old Mill came down to £900”.',
        'not_read',
      );
    if (x.changes.some((y) => y.kind === 'write')) return refuse('Say this in the chat, and XO writes the letter there.', 'letter');
    return doAll(c, by, id, x.changes, x.missed);
  });
  act('do', 'choice.changed', ['change'], (c, by, id, b) => doTo(c, by, id, readChoiceDo(b['change'])));
  act('decide', 'choice.decided', ['option', 'why'], async (c, by, id, b) => {
    const why = b['why'] === undefined || b['why'] === '' ? undefined : words(b['why'], 'why', 500);
    const choice = await decide(c, by, id, { option: words(b['option'], 'option', 10), ...(why !== undefined ? { why } : {}) });
    return { choice, said: '' };
  });
  act('open', 'choice.opened', [], async (c, _by, id) => ({ choice: await undecide(c, id), said: '' }));
  act('look', 'choice.changed', ['on'], async (c, _by, id, b) => {
    if (b['on'] !== undefined && !isDay(b['on'])) return bad('"on" is a day, like 2027-03-14');
    return { choice: await lookOn(c, id, b['on'] as string | undefined), said: '' };
  });
  act('went', 'choice.went', ['how', 'note'], async (c, by, id, b) => {
    const how = b['how'];
    if (how !== 'well' && how !== 'so' && how !== 'badly') return bad('"how" is well, so or badly');
    const note = b['note'] === undefined || b['note'] === '' ? undefined : words(b['note'], 'note', 300);
    return { choice: await wentHow(c, by, id, how, note), said: '' };
  });
  act('people', 'choice.changed', ['names'], async (c, _by, id, b) => ({ choice: await setPeople(c, id, names(b['names'])), said: '' }));
  router.post(`${base}/:choiceId/again`, async (req) => {
    const { c, by } = await may(req, 'author', 'make a choice');
    only(await readBody(req), []);
    const choice = await againFrom(c, by, idOf(req));
    await audit(req, c, 'choice.made', choice.choiceId, { how: 'again', options: choice.options.length });
    return shown(req, c, by, { choice, said: 'The same question again, with what counted then. Bring what is new.' }, 201);
  });
  router.post(`${base}/:choiceId/write`, async (req) => {
    const { c, by } = await may(req, 'author', 'write to somebody who made an offer');
    const b = await readBody(req);
    only(b, ['option', 'about', 'price']);
    if (b['price'] !== undefined && typeof b['price'] !== 'boolean') return bad('"price" is true or false');
    const r = await getChoice(c, idOf(req));
    const d = await letterTo(c, by, r, words(b['option'], 'option', 10), {
      ...(b['about'] !== undefined ? { about: words(b['about'], 'about', 10) } : {}),
      ...(b['price'] === true ? { price: true } : {}),
    });
    await audit(req, c, 'choice.changed', r.choiceId, { how: 'letter' });
    return json(201, { draft: await showDraft(c, d, by) }, quiet);
  });
  router.delete(`${base}/:choiceId`, async (req) => {
    const { c } = await may(req, 'author', 'take a choice away');
    const r = await getChoice(c, idOf(req));
    await state(c).delete(choiceKey(r.choiceId));
    await audit(req, c, 'choice.removed', r.choiceId, { decided: r.decided !== undefined });
    return json(200, { removed: true }, quiet);
  });

  // ---- asking colleagues what counts for them -----------------------------------------------------------------------------------------------

  router.get(`${base}/:choiceId/letter`, async (req) => {
    const { c, by } = await may(req, 'author', 'see what people would be told');
    const r = await getChoice(c, idOf(req));
    const l = await roundFor(c, r, by);
    const who = l.to[0]?.name ?? r.asks[0] ?? l.here[0]?.name ?? 'Sam';
    const page = weighPage({ ...r, views: [] }, who, senderOf(c));
    return json(
      200,
      {
        letter: {
          message: l.message,
          ...(l.like !== undefined ? { like: l.like } : {}),
          to: l.to,
          without: l.without,
          ...(l.noAddress === true ? { noAddress: true } : {}),
        },
        here: l.here,
        page: { who, html: documentOf(page.title, page.body, undefined, page.css) },
      },
      quiet,
    );
  });
  router.post(`${base}/:choiceId/send`, async (req) => {
    const { c, by } = await may(req, 'manage', 'write to people about a choice');
    const b = await readBody(req);
    only(b, ['sendFrom', 'message', 'names']);
    const sendFrom = b['sendFrom'];
    if (sendFrom !== undefined && (typeof sendFrom !== 'string' || !/^crd_[0-9a-f]{24}$/.test(sendFrom)))
      return bad('"sendFrom" names the email connection the emails are sent through');
    if (sendFrom !== undefined) await requireRecentAuthentication(req, c.workspace, dataConfig, 'write to people about a choice');
    else if (!isSandbox(c.workspace))
      return refuse('XO needs a mailbox to send these from. Connect one, or copy each one’s link.', 'no_mail');
    const message = b['message'] === undefined ? undefined : readMessage(b['message']);
    const choice = await sendRound(c, by, idOf(req), {
      ...(typeof sendFrom === 'string' ? { sendFrom } : {}),
      ...(message !== undefined ? { message } : {}),
      ...(b['names'] !== undefined ? { names: names(b['names']) } : {}),
    });
    await audit(req, c, 'choice.sent', choice.choiceId, { letters: choice.rounds.at(-1)?.to.length ?? 0 });
    return shown(req, c, by, { choice, said: '' }, 201);
  });

  // ---- somebody's own page ------------------------------------------------------------------------------------------------------------------

  router.get(`${WEIGH_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openWeigh(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    if (o === undefined) return pageOf(404, closedGathering());
    const sender = senderOf(o.c);
    if (o.r.decided !== undefined) return pageOf(200, decidedPage(o.r, o.who, sender));
    const v = o.r.views.find((x) => x.who === o.who);
    return pageOf(200, v !== undefined && req.query.get('said') === '1' ? saidPage(o.r, v, sender) : weighPage(o.r, o.who, sender));
  });
  router.post(`${WEIGH_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openWeigh(workspaceStore, dataConfig, env, token);
    if (o === undefined) return pageOf(404, closedGathering());
    const sender = senderOf(o.c);
    if (o.r.decided !== undefined) return pageOf(200, decidedPage(o.r, o.who, sender));
    if (tooMany(createHash('sha256').update(token).digest('hex').slice(0, 24), false)) return pageOf(429, slowDown());
    let raw: Buffer;
    try {
      raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(8 * 1024) : await req.rawBody();
    } catch {
      return pageOf(422, weighPage(o.r, o.who, sender, 'That was too long'));
    }
    const form = new URLSearchParams(raw.toString('utf8'));
    const counts = Object.fromEntries(
      askedOf(o.r).flatMap((a) => {
        const v = Number(form.get(`w_${a.id}`) ?? Number.NaN);
        return v === 0 || v === 1 || v === 2 || v === 3 ? [[a.id, v as Level]] : [];
      }),
    );
    const pick = form.get('pick') ?? '';
    const why = (form.get('why') ?? '').replace(/\s+/g, ' ').trim();
    if (pick !== '' && !o.r.options.some((x) => x.id === pick && x.aside !== true))
      return pageOf(422, weighPage(o.r, o.who, sender, 'That one is not here any more.'));
    if (why.length > 300) return pageOf(422, weighPage(o.r, o.who, sender, 'Write a few words, up to 300 characters.'));
    await hearView(o.c, o.r.choiceId, {
      who: o.who,
      counts,
      ...(pick !== '' ? { pick } : {}),
      ...(why !== '' ? { why } : {}),
    });
    await recordChoice(o.c, undefined, 'choice.heard', o.r.choiceId, { picked: pick !== '' });
    return goTo('?said=1');
  });
}
