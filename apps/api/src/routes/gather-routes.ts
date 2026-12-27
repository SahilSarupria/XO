/**
 * ADR 0146, 0147 — getting what is missing from people.
 *
 *   POST /workspaces/:ws/gatherings/look                 the words, or a changed plan: who lacks what, their page, the letters (author)
 *   POST /workspaces/:ws/gatherings                      start it (author; manage where XO writes to people)
 *   GET  /workspaces/:ws/gatherings                      every one kept here, and how far it is (read)
 *   GET  /workspaces/:ws/gatherings/:id                  one: each person and each answer (read; the links for an author)
 *   GET  /workspaces/:ws/gatherings/:id/file             the answers as an Excel file (read)
 *   POST /workspaces/:ws/gatherings/:id/right            what was odd is right (author)
 *   POST /workspaces/:ws/gatherings/:id/again            ask one thing of one person once more (author)
 *   POST /workspaces/:ws/gatherings/:id/type             type an answer in for somebody (author)
 *   POST /workspaces/:ws/gatherings/:id/off              they need nothing more, or do after all (author)
 *   POST /workspaces/:ws/gatherings/:id/fill             answers go into the list by themselves, or not (author)
 *   POST /workspaces/:ws/gatherings/:id/links            new links; the old ones stop (author)
 *   POST /workspaces/:ws/gatherings/:id/seen             the caller has looked (author)
 *   POST /workspaces/:ws/gatherings/:id/end              the pages close (author)
 *
 *   GET  /asked/:token    POST /asked/:token             somebody's own page (public: the link is the key)
 */
import { createHash } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import { complete, readGather, type Person, type Piece } from '@xo/gather';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { hasPermission } from '../workspace/workspace-context.js';
import {
  begins,
  laterDays,
  newcomer,
  nextPiece,
  notForMe,
  opened,
  pieceOf,
  putOff,
  takeCannot,
  takeFiles,
  takeSame,
  takeValue,
  tried,
  type FileIn,
  type Took,
} from '../gather/answer.js';
import { answersFile } from '../gather/fill.js';
import { closedGathering, endPage, goTo, laterPage, oddPage, pageOf, slowDown, stepPage, whyPage } from '../gather/page.js';
import {
  askAgain,
  beginGathering,
  endGathering,
  listGatherings,
  lookAt,
  lookedAt,
  newLinks,
  sayRight,
  setFill,
  settle,
  showGathering,
  takeOffLine,
  typeIn,
  type GatherPlan,
} from '../gather/service.js';
import { readGatherPlan } from '../gather/shape.js';
import {
  GATHER_PUBLIC_PREFIX,
  getGathering,
  KEPT,
  openPage,
  pathFor,
  publicApi,
  tokenFor,
  tooMany,
  type Gathering,
  type Opened,
} from '../gather/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import type { Message } from '@xo/ways';
import { isSandbox } from '../sandbox/sandbox.js';
import { readMessage } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { getWhole, worldWith, type Where } from '../whole-jobs/service.js';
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
const zone = (v: unknown): string => {
  if (v === undefined) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: v as string });
    return v as string;
  } catch {
    return bad('"timezone" is a time zone, like Europe/London');
  }
};
const words = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : bad(`"${what}" is up to ${max} characters`);
const strings = (v: unknown, what: string): string[] =>
  v === undefined
    ? []
    : Array.isArray(v) && v.length <= 40 && v.every((x) => typeof x === 'string' && x.length <= 300)
      ? (v as string[])
      : bad(`"${what}" is a list of words`);
function lettersIn(v: unknown): { first?: Message; remind?: Message } {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('"letters" holds the first letter and the reminder');
  const o = v as Record<string, unknown>;
  only(o, ['first', 'remind']);
  const [first, remind] = [readMessage(o['first']), readMessage(o['remind'])];
  return { ...(first !== undefined ? { first } : {}), ...(remind !== undefined ? { remind } : {}) };
}
const quiet = { 'cache-control': 'no-store' };
const today = () => new Date().toISOString().slice(0, 10);

export function registerGatherRoutes(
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
  const base = '/workspaces/:workspaceId/gatherings';
  const idOf = (req: ApiRequest) => req.params['gatherId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, id: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'gathering', id }, detail });
  const shown = async (req: ApiRequest, c: Where, by: string, g: Gathering) =>
    json(200, { gathering: await showGathering(c, g, by, { links: await hasPermission(req, c.workspace, 'author') }) }, quiet);

  router.post(`${base}/look`, async (req) => {
    const { c, by } = await may(req, 'author', 'ask people for something');
    const b = await readBody(req);
    only(b, ['text', 'plan', 'asked', 'about', 'timezone', 'refused', 'doubts', 'lists']);
    const timezone = zone(b['timezone']);
    const ws = await worldWith(c, by);
    if (b['plan'] === undefined) {
      const text = words(b['text'], 'text', 800);
      const about = b['about'] === undefined ? undefined : words(b['about'], 'about', 300);
      const r = readGather(text, ws, { today: nowIn(timezone, new Date()).day, timezone, ...(about !== undefined ? { about } : {}) });
      if (r === undefined) return json(200, { draft: null }, quiet);
      const { refused, doubts, lists, ...plan } = r;
      return json(
        200,
        {
          draft: await lookAt(c, by, ws, plan as GatherPlan, {
            asked: text,
            timezone,
            refused,
            doubts,
            ...(lists !== undefined && about === undefined ? { lists } : {}),
          }),
        },
        quiet,
      );
    }
    const plan = readGatherPlan(b['plan'], { empty: true });
    const asked = b['asked'] === undefined ? plan.name : words(b['asked'], 'asked', 1200);
    const lists = strings(b['lists'], 'lists');
    return json(
      200,
      {
        draft: await lookAt(c, by, ws, plan, {
          asked,
          timezone,
          refused: strings(b['refused'], 'refused'),
          doubts: strings(b['doubts'], 'doubts'),
          ...(lists.length > 0 ? { lists } : {}),
        }),
      },
      quiet,
    );
  });

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'ask people for something');
    const b = await readBody(req);
    only(b, ['plan', 'asked', 'timezone', 'how', 'sendFrom', 'letters']);
    const plan = readGatherPlan(b['plan']);
    const how = b['how'] === 'mail' || b['how'] === 'links' ? b['how'] : bad('"how" is mail or links');
    if (plan.mode === 'open' && how === 'mail') return bad('a page anybody may open has one link, and no letters');
    const sendFrom = b['sendFrom'];
    if (sendFrom !== undefined && (typeof sendFrom !== 'string' || !/^crd_[0-9a-f]{24}$/.test(sendFrom)))
      return bad('"sendFrom" names the email connection the emails are sent through');
    if (how === 'mail') {
      await requirePermission(req, c.workspace, 'manage', dataConfig, { action: 'write to people to ask them for something' });
      if (sendFrom !== undefined)
        await requireRecentAuthentication(req, c.workspace, dataConfig, 'write to people to ask them for something');
      else if (!isSandbox(c.workspace))
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          'XO needs a mailbox to send these from. Connect one, or take the links and send them yourself.',
          {
            context: { reason: 'no_mail' },
          },
        );
    }
    const g = await beginGathering(c, by, {
      plan,
      asked: b['asked'] === undefined ? plan.name : words(b['asked'], 'asked', 1200),
      timezone: zone(b['timezone']),
      how,
      ...(b['letters'] !== undefined ? { letters: lettersIn(b['letters']) } : {}),
      ...(typeof sendFrom === 'string' ? { sendFrom } : {}),
    });
    await audit(req, c, 'gathering.started', g.gatherId, { mode: g.mode, how: g.how, asks: g.asks.length, people: g.people.length });
    return { ...(await shown(req, c, by, g)), status: 201 };
  });
  router.get(base, async (req) => {
    const { c, by } = await may(req, 'read');
    return json(200, { gatherings: await listGatherings(c, by) }, quiet);
  });
  router.get(`${base}/:gatherId`, async (req) => {
    const { c, by } = await may(req, 'read');
    return shown(req, c, by, await getGathering(c, idOf(req)));
  });
  router.get(`${base}/:gatherId/file`, async (req) => {
    const { c } = await may(req, 'read');
    const g = await getGathering(c, idOf(req));
    // each one's own page goes with it for whoever may ask people, where this instance knows how it is reached from outside
    const base = publicApi(env);
    const links = g.mode === 'list' && base !== undefined && g.ended === undefined && (await hasPermission(req, c.workspace, 'author'));
    const f = answersFile(g, links ? (p) => `${base}${pathFor(c, g, p)}` : undefined);
    await audit(req, c, 'gathering.taken', g.gatherId, { bytes: f.bytes.length });
    return {
      status: 200,
      headers: {
        'content-type': f.type,
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'Answers.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  const act = (
    path: string,
    action: string,
    fields: readonly string[],
    f: (c: Where, by: string, id: string, b: Readonly<Record<string, unknown>>) => Promise<Gathering>,
    event: AuditEventType = 'gathering.changed',
  ) =>
    router.post(`${base}/:gatherId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      only(b, fields);
      const g = await f(c, by, idOf(req), b);
      await audit(req, c, event, g.gatherId, { how: path });
      return shown(req, c, by, g);
    });
  const who = (b: Readonly<Record<string, unknown>>) => words(b['person'], 'person', 40);
  act('right', 'say that an answer is right', ['person', 'piece'], async (c, by, id, b) => {
    await sayRight(c, id, by, who(b), b['piece'] === undefined ? undefined : words(b['piece'], 'piece', 60));
    return settle(c, id);
  });
  act('again', 'ask somebody once more', ['person', 'piece', 'why'], async (c, _by, id, b) => {
    await askAgain(c, id, who(b), words(b['piece'], 'piece', 60), b['why'] === undefined ? '' : words(b['why'], 'why', 200));
    return settle(c, id);
  });
  act('type', 'type an answer in', ['person', 'piece', 'value'], async (c, by, id, b) => {
    await typeIn(c, id, by, who(b), words(b['piece'], 'piece', 60), words(b['value'], 'value', 2000));
    return settle(c, id);
  });
  act('off', 'take somebody off', ['person', 'off'], async (c, by, id, b) => {
    if (typeof b['off'] !== 'boolean') return bad('"off" is true or false');
    await takeOffLine(c, id, by, who(b), b['off']);
    return settle(c, id);
  });
  act('fill', 'say whether answers go into the list', ['on'], async (c, _by, id, b) => {
    if (typeof b['on'] !== 'boolean') return bad('"on" is true or false');
    await setFill(c, id, b['on']);
    return settle(c, id);
  });
  act('links', 'make new links', [], (c, _by, id) => newLinks(c, id));
  act('end', 'close the pages', [], (c, _by, id) => endGathering(c, id), 'gathering.ended');
  router.post(`${base}/:gatherId/seen`, async (req) => {
    const { c, by } = await may(req, 'author', 'look at the answers');
    only(await readBody(req), []);
    const g = await getGathering(c, idOf(req));
    // what came is in the list when somebody looks, and not two minutes later
    if (g.by === by) await lookedAt(c, g.gatherId);
    return shown(req, c, by, await settle(c, g.gatherId));
  });

  // ---- their page ---------------------------------------------------------------------------------------------------------------------

  const canLater = async (o: Opened): Promise<boolean> => {
    if (o.g.jobId === undefined || o.person?.email === undefined || laterDays(o.g, today()).length === 0) return false;
    const j = await getWhole(o.c, o.g.jobId).catch(() => undefined);
    const r = j?.rounds.at(-1);
    // only while a reminder can still come: the line has a letter ahead of them
    return (
      j !== undefined &&
      r !== undefined &&
      r.ended === undefined &&
      r.walkers.some((w) => w.end === undefined && o.person!.rows.includes(w.row) && w.next < 2 && j.plan.stops.some((s) => s.id === 's2'))
    );
  };
  const stepOf = async (
    o: Opened,
    person: Person | undefined,
    piece: Piece,
    more: { problem?: string; sure?: string; said?: string; change?: true } = {},
  ): Promise<ApiResponse> =>
    pageOf(
      more.problem !== undefined ? 422 : 200,
      stepPage({
        g: o.g,
        ...(person !== undefined ? { person } : {}),
        piece,
        pieces: (person ?? newcomer(o.g, 'pnew00000')).pieces,
        later: person !== undefined && (await canLater(o)),
        ...more,
      }),
    );

  router.get(`${GATHER_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openPage(workspaceStore, dataConfig, env, req.params['token'] ?? '', today());
    if (o === undefined) return pageOf(404, closedGathering());
    if (o.person === undefined) return stepOf(o, undefined, newcomer(o.g, 'pnew00000').pieces[0]!);
    const p = o.person;
    if (p.opened === undefined) await opened(o.c, o.g, p.id);
    const what = req.query.get('do');
    const at = pieceOf(p, req.query.get('at'));
    if (what === 'on' && p.off !== undefined) {
      const back = await notForMe(o.c, o.g, p.id, undefined);
      return goTo(nextPiece(back) === undefined ? '?done=1' : '?');
    }
    if (p.off !== undefined) return pageOf(200, endPage(o.g, p, 'off'));
    if (what === 'later' && (await canLater(o))) return pageOf(200, laterPage(o.g, p, laterDays(o.g, today())));
    if (what === 'off' && o.g.mode === 'list') return pageOf(200, whyPage(o.g, p, undefined));
    if (what === 'cannot' && at !== undefined && o.g.mode === 'list') return pageOf(200, whyPage(o.g, p, at));
    if (what === 'wait' && p.later !== undefined) return pageOf(200, endPage(o.g, p, 'later'));
    if (at !== undefined) return stepOf(o, p, at, req.query.get('change') === '1' ? { change: true } : {});
    const next = nextPiece(p, req.query.get('after') ?? undefined) ?? nextPiece(p);
    return next === undefined ? pageOf(200, endPage(o.g, p, 'done')) : stepOf(o, p, next);
  });

  router.post(`${GATHER_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openPage(workspaceStore, dataConfig, env, token, today());
    if (o === undefined) return pageOf(404, closedGathering());
    if (tooMany(createHash('sha256').update(token).digest('hex').slice(0, 24), o.person === undefined)) return pageOf(429, slowDown());
    const most = KEPT.bytes * KEPT.files + 64 * 1024;
    let raw: Buffer;
    try {
      raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(most) : await req.rawBody();
    } catch {
      return o.person === undefined
        ? pageOf(413, slowDown())
        : stepOf(o, o.person, pieceOf(o.person, req.query.get('at')) ?? o.person.pieces[0]!, {
            problem: 'That was too large: up to 15 MB for a file',
          });
    }
    const type = req.headers['content-type'] ?? '';
    const form = await new Response(new Uint8Array(raw), { headers: { 'content-type': type } }).formData().catch(() => undefined);
    if (form === undefined) return pageOf(400, closedGathering());
    const said = (k: string): string | undefined => {
      const v = form.get(k);
      return typeof v === 'string' ? v : undefined;
    };
    // several of the choices come one by one, and are one answer
    const picked = (): string | undefined => {
      const all = form.getAll('many').filter((x): x is string => typeof x === 'string');
      return all.length > 0 ? all.slice(0, 20).join(', ') : undefined;
    };
    const what = req.query.get('do');
    // somebody who begins on the page anybody may open
    if (o.person === undefined) {
      // a box no person sees was filled in: a program did it
      if ((said('website') ?? '') !== '') return goTo('?');
      const first = newcomer(o.g, 'pnew00000').pieces[0]!;
      const a = o.g.asks.find((x) => x.id === first.ask)!;
      const value = said('none') === '1' ? 'None' : (picked() ?? said('pick') ?? said('v') ?? '');
      if (a.kind !== 'file') {
        if (said('back') === '1') return stepOf(o, undefined, first, { said: value });
        const x = tried(o.g, first, value, said('sure') === '1');
        if (!x.ok)
          return stepOf(
            o,
            undefined,
            first,
            'sure' in x ? { sure: x.sure, said: x.value } : { problem: x.problem, said: value.slice(0, 2000) },
          );
      }
      const p = await begins(o.c, o.g);
      if (p === undefined) return pageOf(429, slowDown());
      const g = await getGathering(o.c, o.g.gatherId);
      const took =
        a.kind === 'file'
          ? await takeFiles(o.c, g, p, p.pieces[0]!, await filesOf(form))
          : await takeValue(o.c, g, p, p.pieces[0]!, value, true);
      return goTo(`./${tokenFor(o.c, g, p.id)}${took.kind === 'problem' || took.kind === 'odd' ? `?at=${p.pieces[0]!.id}` : ''}`);
    }
    const p = o.person;
    if (what === 'later') {
      const day = laterDays(o.g, today()).find((d) => d.day === said('day'));
      if (day === undefined || !(await canLater(o))) return goTo('?');
      await putOff(o.c, o.g, p.id, day.day);
      return goTo('?do=wait');
    }
    if (what === 'off' && o.g.mode === 'list') {
      await notForMe(o.c, o.g, p.id, (said('v') ?? '').trim());
      return goTo('?');
    }
    const piece = pieceOf(p, req.query.get('at'));
    if (piece === undefined) return goTo('?');
    const a = o.g.asks.find((x) => x.id === piece.ask)!;
    const onward = (q: Person): ApiResponse => goTo(complete(q) ? '?' : `?after=${encodeURIComponent(piece.id)}`);
    if (what === 'cannot' && o.g.mode === 'list') return onward(await takeCannot(o.c, o.g, p, piece, said('v') ?? ''));
    if (said('keep') === '1') return onward(p);
    if (said('same') === '1' && piece.had !== undefined) return onward(await takeSame(o.c, o.g, p, piece));
    let took: Took;
    if (a.kind === 'file') took = await takeFiles(o.c, o.g, p, piece, await filesOf(form));
    else {
      const value = said('none') === '1' && a.none === true ? 'None' : (picked() ?? said('pick') ?? said('v') ?? '');
      if (said('back') === '1') return stepOf(o, p, piece, { said: value, change: true });
      took = await takeValue(o.c, o.g, p, piece, value, said('sure') === '1');
    }
    switch (took.kind) {
      case 'problem':
        return stepOf(o, p, piece, { problem: took.problem, ...(took.said !== undefined ? { said: took.said } : {}), change: true });
      case 'sure':
        return stepOf(o, p, piece, { sure: took.sure, said: took.said });
      case 'odd':
        return pageOf(200, oddPage({ g: o.g, person: took.person, piece, pieces: took.person.pieces }, took.odd));
      default:
        return onward(took.person);
    }
  });
}
async function filesOf(form: FormData): Promise<FileIn[]> {
  const out: FileIn[] = [];
  for (const f of form.getAll('file').slice(0, KEPT.files + 1))
    if (typeof f !== 'string' && f.size > 0)
      out.push({ name: f.name.slice(0, 200), type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
  return out;
}
