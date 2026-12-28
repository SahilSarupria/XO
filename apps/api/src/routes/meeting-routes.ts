/**
 * ADR 0164 to 0167 — what was agreed in a meeting, and whether it happens.
 *
 *   POST /workspaces/:ws/meetings                       notes, however they were written (author)
 *   GET  /workspaces/:ws/meetings                       those that are followed (read)
 *   GET  /workspaces/:ws/meetings/agreed                what was decided or is open, in all of them (read)
 *   GET  /workspaces/:ws/meetings/:id                   one, as it stands today (read)
 *   POST /workspaces/:ws/meetings/:id/say               something said about it: "the grinder is ordered" (author)
 *   POST /workspaces/:ws/meetings/:id/do                one change, or what a line is (author)
 *   POST /workspaces/:ws/meetings/:id/next              these are the next notes of a meeting that is kept, or are not (author)
 *   POST /workspaces/:ws/meetings/:id/keep              this is what was agreed, or is not after all (author)
 *   POST /workspaces/:ws/meetings/:id/seen              what people said was read (author)
 *   POST /workspaces/:ws/meetings/:id/end               it is over: the links of its people close (author)
 *   GET  /workspaces/:ws/meetings/:id/letter            what each would be told, who would be, and everybody's link (author)
 *   POST /workspaces/:ws/meetings/:id/send              the letters are got ready, and wait for a yes (manage)
 *   DELETE /workspaces/:ws/meetings/:id                 (author)
 *   GET  /agreed/:token    POST /agreed/:token          somebody's own page (public: the link is the key)
 */
import { createHash } from 'node:crypto';
import { notesIn, readAgreed, readMeetingChange, type Kind } from '@xo/agreed';
import { ErrorCode, XoError } from '@xo/errors';
import { dayNo } from '@xo/roads';
import { keepNotes } from '../ask/meetings.js';
import { monthFirst } from '../ask/roads.js';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { closedGathering, documentOf, goTo, pageOf, slowDown } from '../gather/page.js';
import { publicApi, tooMany } from '../gather/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { recordMeeting } from '../meetings/audit.js';
import { mineOf, roundFor, sendRound } from '../meetings/letters.js';
import { agreedPage, untilPage, whyPage } from '../meetings/page.js';
import {
  dayOf,
  doAll,
  doTo,
  endMeeting,
  foundIn,
  hear,
  joinMeeting,
  listMeetings,
  refuse,
  seenMeeting,
  showMeeting,
  useMeeting,
  type Act,
  type Changed,
} from '../meetings/service.js';
import { AGREED_PUBLIC_PREFIX, getMeeting, meetingKey, openAgreed, pathFor, peopleOf, state, type Opened } from '../meetings/store.js';
import { peopleHere } from '../roads/people.js';
import { isDay } from '../roads/shape.js';
import { isSandbox } from '../sandbox/sandbox.js';
import { readMessage } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith, type Where } from '../whole-jobs/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const only = (b: Readonly<Record<string, unknown>>, fields: readonly string[]) => {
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
const quiet = { 'cache-control': 'no-store' };
const id = (v: unknown): string => (typeof v === 'string' && /^i\d{1,6}$/.test(v) ? v : bad('"item" is the id of something in the notes'));
const ids = (v: unknown): string[] => (Array.isArray(v) && v.length > 0 && v.length <= 60 ? v.map(id) : bad('"items" is a list of ids'));
const names = (v: unknown): string[] =>
  Array.isArray(v) && v.length <= 6 && v.every((n) => typeof n === 'string' && n.trim() !== '' && n.length <= 60)
    ? (v as string[]).map((n) => n.trim())
    : bad('"who" is up to 6 names');
const kindOf = (v: unknown): Kind => (v === 'task' || v === 'decision' || v === 'open' ? v : bad('"as" is task, decision or open'));
/** One change, from the screen: every field is checked. */
export function readAct(v: unknown): Act {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('"change" is one change');
  const o = v as Readonly<Record<string, unknown>>;
  const fields = (...f: string[]) => only(o, ['kind', ...f]);
  switch (o['kind']) {
    case 'undo':
    case 'settle_all':
      fields();
      return { kind: o['kind'] };
    case 'settle':
      fields('item', 'as', 'who');
      return {
        kind: 'settle',
        item: id(o['item']),
        as: o['as'] === 'off' ? 'off' : kindOf(o['as']),
        ...(o['who'] !== undefined ? { who: names(o['who']) } : {}),
      };
    case 'take':
      fields('line', 'as');
      return { kind: 'take', line: words(o['line'], 'line', 400), as: kindOf(o['as']) };
    case 'text':
      fields('item', 'text');
      return { kind: 'text', item: id(o['item']), text: words(o['text'], 'text', 240) };
    case 'done':
    case 'undone':
    case 'drop':
    case 'back':
      fields('items');
      return { kind: o['kind'], items: ids(o['items']) };
    case 'who':
      fields('items', 'who');
      return { kind: 'who', items: ids(o['items']), who: names(o['who']) };
    case 'by':
      fields('item', 'by');
      if (o['by'] !== undefined && !isDay(o['by'])) return bad('"by" is a day, like 2027-01-08');
      return { kind: 'by', item: id(o['item']), ...(o['by'] !== undefined ? { by: o['by'] as string } : {}) };
    case 'stuck':
      fields('item', 'why');
      return { kind: 'stuck', item: id(o['item']), why: words(o['why'], 'why', 200) };
    case 'answer':
      fields('item', 'text');
      return { kind: 'answer', item: id(o['item']), text: words(o['text'], 'text', 200) };
    case 'meet':
      fields('day');
      return isDay(o['day']) ? { kind: 'meet', day: o['day'] as string } : bad('"day" is a day, like 2027-01-12');
    case 'name':
      fields('name');
      return { kind: 'name', name: words(o['name'], 'name', 80) };
    case 'apart':
      fields('no', 'match');
      return Number.isInteger(o['no']) && Number.isInteger(o['match']) && Number(o['match']) >= 0
        ? { kind: 'apart', no: Number(o['no']), match: Number(o['match']) }
        : bad('"no" and "match" say what does not belong together');
    default:
      return bad('"change" is not one XO knows');
  }
}

export function registerMeetingRoutes(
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
  const base = '/workspaces/:workspaceId/meetings';
  const idOf = (req: ApiRequest) => req.params['meetingId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, meetingId: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'meeting', id: meetingId }, detail });
  const shown = async (c: Where, by: string, x: Changed, status = 200) => {
    const { meeting, ...more } = x;
    return json(status, { meeting: await showMeeting(c, meeting, by), ...more }, quiet);
  };

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'keep the notes of a meeting');
    const b = await readBody(req);
    only(b, ['text', 'timezone']);
    const text = words(b['text'], 'text', 40_000);
    const timezone = zone(b['timezone']);
    const { day: today } = nowIn(timezone, new Date());
    const rules = { today, monthFirst: monthFirst(timezone), people: peopleHere(await worldWith(c, by), today) };
    // they were given as notes: read as such, whatever they look like
    const read = notesIn(text, rules)?.read ?? readAgreed(text, rules);
    if (read.items.length === 0 && read.left.length === 0) return json(200, { meeting: null }, quiet);
    return shown(c, by, { meeting: await keepNotes(c, by, read, { timezone }), said: '' }, 201);
  });
  router.get(base, async (req) => {
    const { c, by } = await may(req, 'read');
    return json(200, { meetings: await listMeetings(c, by) }, quiet);
  });
  router.get(`${base}/agreed`, async (req) => {
    const { c } = await may(req, 'read');
    const about = req.query.get('about')?.trim() ?? '';
    if (about.length > 120) return bad('"about" is up to 120 characters');
    const what = req.query.get('what') ?? 'decided';
    if (what !== 'decided' && what !== 'open') return bad('"what" is decided or open');
    return json(200, { found: await foundIn(c, what, about === '' ? undefined : about) }, quiet);
  });
  router.get(`${base}/:meetingId`, async (req) => {
    const { c, by } = await may(req, 'read');
    return shown(c, by, { meeting: await getMeeting(c, idOf(req)), said: '' });
  });
  const act = (
    path: string,
    action: string,
    fields: readonly string[],
    f: (c: Where, by: string, meetingId: string, b: Readonly<Record<string, unknown>>) => Promise<Changed>,
  ) =>
    router.post(`${base}/:meetingId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      only(b, fields);
      const x = await f(c, by, idOf(req), b);
      if (x.quiet !== true)
        await audit(
          req,
          c,
          path === 'keep' ? 'meeting.kept' : path === 'next' ? 'meeting.joined' : 'meeting.changed',
          x.meeting.meetingId,
          { how: path },
        );
      return shown(c, by, x);
    });
  act('say', 'change what was agreed', ['text'], async (c, by, meetingId, b) => {
    const text = words(b['text'], 'text', 400);
    const r = await getMeeting(c, meetingId);
    const today = dayOf(r);
    const x = readMeetingChange(text, r.items, {
      today,
      monthFirst: monthFirst(r.timezone),
      people: [...r.sessions.flatMap((s) => s.people), ...peopleHere(await worldWith(c, by), today)],
    });
    if (x.changes.length === 0)
      return refuse(
        'XO did not see what to change. Say it with the thing, like “the grinder is ordered” or “Anna needs until Friday”.',
        'not_read',
      );
    return doAll(c, by, meetingId, x.changes, x.missed);
  });
  act('do', 'change what was agreed', ['change'], (c, by, meetingId, b) => doTo(c, by, meetingId, readAct(b['change'])));
  act('next', 'put notes together', ['yes'], (c, _by, meetingId, b) =>
    typeof b['yes'] === 'boolean' ? joinMeeting(c, meetingId, b['yes']) : bad('"yes" is true or false'),
  );
  act('keep', 'keep what was agreed', ['on'], async (c, by, meetingId, b) => {
    if (b['on'] !== undefined && typeof b['on'] !== 'boolean') return bad('"on" is true or false');
    return { meeting: await useMeeting(c, meetingId, by, b['on'] !== false), said: '' };
  });
  router.post(`${base}/:meetingId/seen`, async (req) => {
    const { c, by } = await may(req, 'author', 'change what was agreed');
    only(await readBody(req), []);
    // audit-exempt: only that the news of a meeting was read; nothing that was agreed changes
    return shown(c, by, { meeting: await seenMeeting(c, idOf(req)), said: '' });
  });
  router.post(`${base}/:meetingId/end`, async (req) => {
    const { c, by } = await may(req, 'author', 'close a meeting');
    only(await readBody(req), []);
    const meeting = await endMeeting(c, idOf(req), by);
    await audit(req, c, 'meeting.ended', meeting.meetingId, {
      items: meeting.items.length,
      done: meeting.items.filter((x) => x.done !== undefined).length,
    });
    return shown(c, by, { meeting, said: '' });
  });

  // ---- everybody's own part ----------------------------------------------------------------------------------------------------------------

  router.get(`${base}/:meetingId/letter`, async (req) => {
    const { c, by } = await may(req, 'author', 'see what people would be told');
    const r = await getMeeting(c, idOf(req));
    const l = await roundFor(c, r, by);
    const all = peopleOf(r);
    const who = l.to[0]?.name ?? all.find((n) => mineOf(r, n).some((x) => x.done === undefined)) ?? all[0];
    const page = who === undefined ? undefined : agreedPage(r, who, senderOf(c), dayOf(r));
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
        links:
          r.kept === undefined || r.ended !== undefined
            ? []
            : all.map((name) => ({ name, url: `${publicApi(env) ?? ''}${pathFor(c, r, name)}` })),
        ...(page !== undefined && who !== undefined ? { page: { who, html: documentOf(page.title, page.body, undefined, page.css) } } : {}),
      },
      quiet,
    );
  });
  router.post(`${base}/:meetingId/send`, async (req) => {
    const { c, by } = await may(req, 'manage', 'write to the people of a meeting');
    const b = await readBody(req);
    only(b, ['sendFrom', 'message', 'to']);
    if (
      b['to'] !== undefined &&
      (!Array.isArray(b['to']) || b['to'].length === 0 || b['to'].length > 60 || !b['to'].every((n) => typeof n === 'string'))
    )
      return bad('"to" is a list of names of the meeting');
    const sendFrom = b['sendFrom'];
    if (sendFrom !== undefined && (typeof sendFrom !== 'string' || !/^crd_[0-9a-f]{24}$/.test(sendFrom)))
      return bad('"sendFrom" names the email connection the emails are sent through');
    if (sendFrom !== undefined) await requireRecentAuthentication(req, c.workspace, dataConfig, 'write to the people of a meeting');
    else if (!isSandbox(c.workspace))
      return refuse('XO needs a mailbox to send these from. Connect one, or copy each one’s link.', 'no_mail');
    const message = b['message'] === undefined ? undefined : readMessage(b['message']);
    const meeting = await sendRound(c, by, idOf(req), {
      ...(typeof sendFrom === 'string' ? { sendFrom } : {}),
      ...(message !== undefined ? { message } : {}),
      ...(b['to'] !== undefined ? { only: b['to'] as string[] } : {}),
    });
    await audit(req, c, 'meeting.sent', meeting.meetingId, {
      letters: meeting.rounds.at(-1)?.to.length ?? 0,
      no: meeting.rounds.at(-1)?.no ?? 0,
    });
    return shown(c, by, { meeting, said: '' }, 201);
  });
  router.delete(`${base}/:meetingId`, async (req) => {
    const { c } = await may(req, 'author', 'take a meeting away');
    const r = await getMeeting(c, idOf(req));
    await state(c).delete(meetingKey(r.meetingId));
    await audit(req, c, 'meeting.removed', r.meetingId, { sessions: r.sessions.length });
    return json(200, { removed: true }, quiet);
  });

  // ---- somebody's own page -----------------------------------------------------------------------------------------------------------------

  const own = (o: Opened, problem?: string): ApiResponse =>
    pageOf(problem !== undefined ? 422 : 200, agreedPage(o.r, o.who, senderOf(o.c), dayOf(o.r), problem));
  router.get(`${AGREED_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openAgreed(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    return o === undefined ? pageOf(404, closedGathering()) : own(o);
  });
  router.post(`${AGREED_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openAgreed(workspaceStore, dataConfig, env, token);
    if (o === undefined) return pageOf(404, closedGathering());
    if (tooMany(createHash('sha256').update(token).digest('hex').slice(0, 24), false)) return pageOf(429, slowDown());
    let raw: Buffer;
    try {
      raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(8 * 1024) : await req.rawBody();
    } catch {
      return own(o, 'That was too long');
    }
    const form = new URLSearchParams(raw.toString('utf8'));
    const what = form.get('do') ?? '';
    const s = mineOf(o.r, o.who).find((x) => x.id === form.get('s'));
    if (s === undefined) return own(o, 'That is not yours any more.');
    const [sender, today] = [senderOf(o.c), dayOf(o.r)];
    if (what === 'longer') return pageOf(200, untilPage(o.r, o.who, s.id, sender, today));
    if (what === 'stuck') return pageOf(200, whyPage(o.r, o.who, s.id, sender));
    const on = form.get('on') ?? '';
    const why = (form.get('why') ?? '').replace(/\s+/g, ' ').trim();
    if (what === 'until' && (!dayOr(on) || on < today || dayNo(on) - dayNo(today) > 1_100))
      return pageOf(422, untilPage(o.r, o.who, s.id, sender, today, 'Choose a day that is still to come.'));
    if (what === 'why' && (why === '' || why.length > 200))
      return pageOf(422, whyPage(o.r, o.who, s.id, sender, 'Write a few words, up to 200 characters.'));
    const did = what === 'why' ? 'stuck' : what;
    if (did !== 'done' && did !== 'until' && did !== 'undone' && did !== 'stuck') return own(o, 'Tap one of the buttons.');
    await hear(o.c, o.r.meetingId, o.who, {
      item: s.id,
      did,
      ...(did === 'until' ? { until: on } : {}),
      ...(did === 'stuck' ? { why } : {}),
    });
    await recordMeeting(o.c, undefined, 'meeting.heard', o.r.meetingId, { did });
    return goTo('?');
  });
}
const senderOf = (c: Where): string => (c.workspace.name ?? '').trim() || 'The team';
const dayOr = (v: string): boolean => {
  try {
    return isDay(v);
  } catch {
    return false;
  }
};
