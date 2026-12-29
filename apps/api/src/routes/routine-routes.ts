/**
 * ADR 0168 to 0171 — the way something is done here, and whether it was done.
 *
 *   POST /workspaces/:ws/routines                         a checklist, instructions or a sentence (author)
 *   GET  /workspaces/:ws/routines                         those in use, what needs somebody first (read)
 *   GET  /workspaces/:ws/routines/:id                     one, with its days (read)
 *   POST /workspaces/:ws/routines/:id/say                 something said about it: "fridge below 4", "windows only on Fridays" (author)
 *   POST /workspaces/:ws/routines/:id/do                  one change (author)
 *   POST /workspaces/:ws/routines/:id/keep                people go through it from now on, or not after all (author)
 *   POST /workspaces/:ws/routines/:id/begin               a run for somebody or something (author)
 *   POST /workspaces/:ws/routines/:id/answers             done here, by whoever is signed in (author)
 *   POST /workspaces/:ws/routines/:id/raised/:matter      what came of something that was raised, or that nothing has to (author)
 *   GET  /workspaces/:ws/routines/:id/link                the link, one for each run that is open, and the page as it will be seen (author)
 *   POST /workspaces/:ws/routines/:id/link                a new link; the old one opens nothing any more (author)
 *   POST /workspaces/:ws/routines/:id/end                 it is over (author)
 *   GET  /workspaces/:ws/routines/:id/file                everything that was gone through, as Excel (read)
 *   DELETE /workspaces/:ws/routines/:id                   with its days (author)
 *   GET  /do/:token    POST /do/:token                    the page it is gone through on (public: the link is the key)
 */
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import {
  calledFor,
  LIMITS,
  readRoutine,
  readRoutineChange,
  routineIn,
  STEP_KINDS,
  take,
  weekday,
  type Step,
  type StepKind,
  type When,
} from '@xo/routines';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { closedGathering, documentOf, goTo, pageOf, slowDown } from '../gather/page.js';
import { publicApi, tooMany } from '../gather/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { routineFile } from '../routines/file.js';
import { allPage, endPage, link, oddPage, startPage, stepPage, whyPage, type At } from '../routines/page.js';
import {
  answer,
  answerMatter,
  beginRun,
  clockOf,
  didHere,
  doAll,
  doneOf,
  doTo,
  endRoutine,
  improve,
  listRoutines,
  newHand,
  newLink,
  raise,
  refuse,
  showRoutine,
  startRoutine,
  useRoutine,
  type Act,
  type Changed,
} from '../routines/service.js';
import {
  DO_PUBLIC_PREFIX,
  forgetRuns,
  getRoutine,
  getRun,
  openRoutine,
  pathFor,
  ROUTINES,
  routineKey,
  runsBetween,
  state,
  type KeptRoutine,
  type Opened,
} from '../routines/store.js';
import { askedOf, turnOf } from '../routines/view.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType } from '../sources/source.js';
import type { Where } from '../whole-jobs/service.js';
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
const stepId = (v: unknown): string => (typeof v === 'string' && /^s\d{1,6}$/.test(v) ? v : bad('"step" is the id of a step'));
const kindOf = (v: unknown): StepKind =>
  STEP_KINDS.includes(v as StepKind) ? (v as StepKind) : bad(`"as" is one of ${STEP_KINDS.join(', ')}`);
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const daysOf = (v: unknown): number[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.length <= 7 &&
  v.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) &&
  new Set(v).size === v.length
    ? [...(v as number[])].sort((a, b) => a - b)
    : bad('"days" are the days of the week, Monday 1 to Sunday 7');
/** When it comes round, from the screen. */
export function readWhen(v: unknown, today: string): When {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('"when" says when it comes round');
  const o = v as Readonly<Record<string, unknown>>;
  const by =
    o['by'] === undefined ? {} : typeof o['by'] === 'string' && TIME.test(o['by']) ? { by: o['by'] } : bad('"by" is a time, like 22:00');
  const every =
    o['every'] === undefined || o['every'] === 1
      ? undefined
      : Number.isInteger(o['every']) && Number(o['every']) >= 2 && Number(o['every']) <= 26
        ? Number(o['every'])
        : bad('"every" is 1 to 26');
  switch (o['kind']) {
    case 'days': {
      only(o, ['kind', 'days', 'every', 'by', 'times']);
      const days = daysOf(o['days']);
      const times = o['times'];
      if (
        times !== undefined &&
        (!Array.isArray(times) || times.length < 2 || times.length > 8 || !times.every((t) => typeof t === 'string' && TIME.test(t)))
      )
        return bad('"times" are two to eight times, like 09:00');
      const monday = new Date(Date.parse(`${today}T00:00:00Z`) - (weekday(today) - 1) * 86_400_000).toISOString().slice(0, 10);
      return {
        kind: 'days',
        days,
        ...(every !== undefined ? { every, from: monday } : {}),
        ...(times !== undefined ? { times: [...new Set(times as string[])].sort() } : by),
      };
    }
    case 'month': {
      only(o, ['kind', 'on', 'wd', 'every', 'by']);
      const on =
        o['on'] === 'last'
          ? 'last'
          : Number.isInteger(o['on']) && Number(o['on']) >= 1 && Number(o['on']) <= 31
            ? Number(o['on'])
            : bad('"on" is a day of the month, or last');
      const wd = o['wd'] === undefined ? {} : { wd: daysOf([o['wd']])[0]! };
      return { kind: 'month', on: on as number | 'last', ...wd, ...(every !== undefined ? { every, from: today } : {}), ...by };
    }
    case 'each':
      only(o, ['kind', 'of']);
      return { kind: 'each', of: words(o['of'], 'of', 40) };
    case 'any':
      only(o, ['kind']);
      return { kind: 'any' };
    default:
      return bad('"when" is of a kind XO does not know');
  }
}
const num = (v: unknown, what: string): number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12 ? v : bad(`"${what}" is a number`);
/** One change, from the screen: every field is checked. */
export function readAct(v: unknown, today: string): Act {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('"change" is one change');
  const o = v as Readonly<Record<string, unknown>>;
  const fields = (...f: string[]) => only(o, ['kind', ...f]);
  switch (o['kind']) {
    case 'undo':
    case 'settle_all':
      fields();
      return { kind: o['kind'] };
    case 'settle':
      fields('step', 'as');
      return { kind: 'settle', step: stepId(o['step']), as: o['as'] === 'off' ? 'off' : kindOf(o['as']) };
    case 'take':
      fields('line');
      return { kind: 'take', line: words(o['line'], 'line', LIMITS.note) };
    case 'ideas':
      fields('ids');
      return Array.isArray(o['ids']) &&
        o['ids'].length > 0 &&
        o['ids'].length <= 20 &&
        o['ids'].every((i) => typeof i === 'string' && /^i\d{1,2}$/.test(i))
        ? { kind: 'ideas', ids: o['ids'] as string[] }
        : bad('"ids" are the ideas that were tapped');
    case 'drop':
      fields('steps');
      return Array.isArray(o['steps']) && o['steps'].length > 0 && o['steps'].length <= LIMITS.steps
        ? { kind: 'drop', steps: o['steps'].map(stepId) }
        : bad('"steps" is a list of ids');
    case 'only':
      fields('step', 'days');
      return { kind: 'only', step: stepId(o['step']), days: daysOf(o['days']) };
    case 'move': {
      fields('step', 'to', 'before', 'after');
      const step = stepId(o['step']);
      if (o['to'] === 'first' || o['to'] === 'last') return { kind: 'move', step, to: o['to'] };
      return o['before'] !== undefined
        ? { kind: 'move', step, to: { before: stepId(o['before']) } }
        : { kind: 'move', step, to: { after: stepId(o['after']) } };
    }
    case 'name':
      fields('name');
      return { kind: 'name', name: words(o['name'], 'name', 80) };
    case 'when':
      fields('when');
      return { kind: 'when', when: readWhen(o['when'], today) };
    case 'step': {
      fields('step', 'as', 'min', 'max', 'unit', 'text', 'otherwise', 'note', 'choices');
      const set: { -readonly [K in keyof Step]?: Step[K] } = {};
      if (o['as'] !== undefined) set.kind = kindOf(o['as']);
      if (o['min'] !== undefined && o['min'] !== null) set.min = num(o['min'], 'min');
      if (o['max'] !== undefined && o['max'] !== null) set.max = num(o['max'], 'max');
      if (o['unit'] !== undefined) set.unit = words(o['unit'], 'unit', LIMITS.unit);
      if (o['text'] !== undefined) set.text = words(o['text'], 'text', LIMITS.text);
      if (o['otherwise'] !== undefined) set.otherwise = words(o['otherwise'], 'otherwise', LIMITS.note);
      if (o['note'] !== undefined) set.note = words(o['note'], 'note', LIMITS.note);
      if (o['choices'] !== undefined) {
        const l = o['choices'];
        if (!Array.isArray(l) || l.length < 2 || l.length > LIMITS.choices) return bad(`"choices" are 2 to ${LIMITS.choices}`);
        set.choices = l.map((x) => words(x, 'choices', LIMITS.choice));
      }
      if (Object.keys(set).length === 0) return bad('say what is changed about the step');
      if ((set.kind ?? 'tick') === 'choice' && set.choices === undefined) return bad('"choices" are what can be chosen');
      if (set.min !== undefined || set.max !== undefined) set.kind = 'number';
      return { kind: 'step', step: stepId(o['step']), set };
    }
    default:
      return bad('"change" is not one XO knows');
  }
}
const senderOf = (c: Where): string => (c.workspace.name ?? '').trim() || 'The team';

export function registerRoutineRoutes(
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
  const base = '/workspaces/:workspaceId/routines';
  const idOf = (req: ApiRequest) => req.params['routineId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, routineId: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'routine', id: routineId }, detail });
  const shown = async (c: Where, x: Changed, status = 200) => {
    const { routine, ...more } = x;
    return json(status, { routine: await showRoutine(c, routine), ...more }, quiet);
  };

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'write down how something is done');
    const b = await readBody(req);
    only(b, ['text', 'timezone']);
    const text = words(b['text'], 'text', LIMITS.chars);
    // it was given as a routine: read as such, whatever it looks like
    const seen = routineIn(text);
    const plain = seen?.read ?? readRoutine(text);
    const name = calledFor(plain, text);
    const read = name === undefined ? plain : { ...plain, name };
    if (read.steps.length === 0 && read.left.length === 0 && read.name === undefined) return json(200, { routine: null }, quiet);
    const routine = await startRoutine(c, by, read, { timezone: zone(b['timezone']), wanted: seen?.empty === true });
    await audit(req, c, 'routine.made', routine.routineId, { how: 'given', steps: routine.steps.length, left: routine.left.length });
    return shown(c, { routine, said: '' }, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { routines: await listRoutines(c) }, quiet);
  });
  router.get(`${base}/:routineId`, async (req) => {
    const { c } = await may(req, 'read');
    return shown(c, { routine: await getRoutine(c, idOf(req)), said: '' });
  });
  const act = (
    path: string,
    action: string,
    fields: readonly string[],
    f: (c: Where, by: string, routineId: string, b: Readonly<Record<string, unknown>>) => Promise<Changed>,
    event: AuditEventType = 'routine.changed',
  ) =>
    router.post(`${base}/:routineId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      only(b, fields);
      const x = await f(c, by, idOf(req), b);
      if (x.quiet !== true) await audit(req, c, event, x.routine.routineId, { how: path, steps: x.routine.steps.length });
      return shown(c, x);
    });
  act('say', 'change how something is done', ['text'], async (c, by, routineId, b) => {
    const text = words(b['text'], 'text', 900);
    const r = await getRoutine(c, routineId);
    const x = readRoutineChange(text, { name: r.name, steps: r.steps, when: r.when, today: clockOf(r).day });
    if (x.changes.length === 0)
      return refuse(
        'XO did not see what to change. Say it with the step, like “the fridge below 4” or “windows only on Fridays”.',
        'not_read',
      );
    return doAll(c, by, routineId, x.changes, x.missed);
  });
  act('do', 'change how something is done', ['change'], async (c, by, routineId, b) => {
    const o = b['change'] as Readonly<Record<string, unknown>> | undefined;
    if (o?.['kind'] === 'improve') {
      only(o, ['kind', 'key', 'yes']);
      if (typeof o['yes'] !== 'boolean') return bad('"yes" is true or false');
      return improve(c, by, routineId, words(o['key'], 'key', 60), o['yes']);
    }
    return doTo(c, by, routineId, readAct(o, clockOf(await getRoutine(c, routineId)).day));
  });
  act(
    'keep',
    'have people go through a list',
    ['on'],
    async (c, by, routineId, b) => {
      if (b['on'] !== undefined && typeof b['on'] !== 'boolean') return bad('"on" is true or false');
      return {
        routine: await useRoutine(c, routineId, by, b['on'] !== false),
        said: '',
        ...(b['on'] !== false ? { show: 'link' as const } : {}),
      };
    },
    'routine.kept',
  );
  act('begin', 'begin a list for somebody', ['for'], async (c, by, routineId, b) =>
    doTo(c, by, routineId, { kind: 'begin', for: words(b['for'], 'for', 60) }),
  );
  act('answers', 'go through a list', ['answers', 'all'], async (c, by, routineId, b) => {
    const l = b['answers'] ?? [];
    if (!Array.isArray(l) || l.length > LIMITS.steps || (l.length === 0 && b['all'] !== true))
      return bad('"answers" is a list of { step, value } or { step, skipped }');
    const answers = l.map((x: unknown) => {
      if (typeof x !== 'object' || x === null) return bad('"answers" is a list of { step, value } or { step, skipped }');
      const o = x as Readonly<Record<string, unknown>>;
      only(o, ['step', 'value', 'skipped']);
      return {
        step: stepId(o['step']),
        ...(o['value'] !== undefined ? { value: words(o['value'], 'value', LIMITS.words) } : {}),
        ...(o['skipped'] !== undefined
          ? {
              skipped:
                typeof o['skipped'] === 'string' && o['skipped'].length <= LIMITS.note ? o['skipped'].trim() : bad('"skipped" says why'),
            }
          : {}),
      };
    });
    return didHere(c, by, await getRoutine(c, routineId), { answers, ...(b['all'] === true ? { all: true as const } : {}) });
  });
  router.post(`${base}/:routineId/raised/:matterId`, async (req) => {
    const { c, by } = await may(req, 'author', 'answer what was raised');
    const b = await readBody(req);
    only(b, ['text']);
    const x = await answerMatter(
      c,
      by,
      idOf(req),
      req.params['matterId'] ?? '',
      b['text'] === undefined ? undefined : words(b['text'], 'text', 400),
    );
    await audit(req, c, 'routine.answered', x.routine.routineId, { how: b['text'] === undefined ? 'aside' : 'answered' });
    return shown(c, x);
  });
  const links = async (c: Where, r: KeptRoutine) => {
    const at = publicApi(env) ?? '';
    const s = await showRoutine(c, r);
    const page = startPage({ r, sender: senderOf(c), now: clockOf(r) }, turnOf(r, [], clockOf(r)), new Date());
    // the page as it will be seen: the first step that asks for more than a tick tells the most
    const first = r.steps.find((x) => x.kind !== 'tick') ?? r.steps[0];
    const run = { id: 'u000000000000000000', day: clockOf(r).day, at: '', version: r.version, answers: {} };
    const step =
      first === undefined
        ? undefined
        : stepPage({ r, sender: senderOf(c), now: clockOf(r), run, steps: r.steps, hand: 'h' }, first, new Date());
    return {
      open: r.kept !== undefined && r.ended === undefined,
      ...(r.kept !== undefined && r.ended === undefined
        ? { url: `${at}${pathFor(c, r)}`, runs: s.open.map((x) => ({ for: x.for, run: x.run, url: `${at}${pathFor(c, r, x.run)}` })) }
        : { runs: [] }),
      pages: [page, ...(step !== undefined ? [step] : [])].map((p) => documentOf(p.title, p.body, undefined, p.css)),
    };
  };
  router.get(`${base}/:routineId/link`, async (req) => {
    const { c } = await may(req, 'author', 'see the link of a list');
    return json(200, { link: await links(c, await getRoutine(c, idOf(req))) }, quiet);
  });
  router.post(`${base}/:routineId/link`, async (req) => {
    const { c } = await may(req, 'author', 'change the link of a list');
    only(await readBody(req), []);
    const r = await newLink(c, idOf(req));
    await audit(req, c, 'routine.link_changed', r.routineId, { steps: r.steps.length });
    return json(200, { link: await links(c, r) }, quiet);
  });
  router.post(`${base}/:routineId/end`, async (req) => {
    const { c, by } = await may(req, 'author', 'end a list');
    only(await readBody(req), []);
    const routine = await endRoutine(c, idOf(req), by);
    await audit(req, c, 'routine.ended', routine.routineId, { steps: routine.steps.length });
    return shown(c, { routine, said: '' });
  });
  router.get(`${base}/:routineId/file`, async (req) => {
    const { c } = await may(req, 'read');
    const r = await getRoutine(c, idOf(req));
    const today = clockOf(r).day;
    const f = routineFile(r, r.kept === undefined ? { runs: [], stepsOf: () => r.steps } : await runsBetween(c, r, r.kept.day, today));
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'Routine.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  router.delete(`${base}/:routineId`, async (req) => {
    const { c } = await may(req, 'author', 'take a list away');
    const r = await getRoutine(c, idOf(req));
    await state(c).delete(routineKey(r.routineId));
    await forgetRuns(c, r.routineId);
    await audit(req, c, 'routine.removed', r.routineId, { steps: r.steps.length });
    return json(200, { removed: true }, quiet);
  });

  // ---- the page it is gone through on ------------------------------------------------------------------------------------------------------

  const DAY = 86_400_000;
  const raw = (s: string): string => s.replace(/&amp;/g, '&');
  /** The run and the hand the address names, while it can still be changed. */
  const atOf = async (o: Opened, req: ApiRequest, now: Date): Promise<At | undefined> => {
    const [run, hand] = [req.query.get('r') ?? '', req.query.get('h') ?? ''];
    if (o.run !== undefined && o.run !== run) return undefined;
    const g = await getRun(o.c, o.r, run);
    if (g === undefined || g.run.hands?.[hand] === undefined || g.run.closed !== undefined) return undefined;
    if (g.run.done !== undefined && now.getTime() - Date.parse(g.run.done) > DAY) return undefined;
    return { r: o.r, sender: senderOf(o.c), now: clockOf(o.r, now), run: g.run, steps: g.steps, hand };
  };
  const start = async (o: Opened, now: Date, problem?: string): Promise<ApiResponse> => {
    const at = clockOf(o.r, now);
    const own = o.run === undefined ? undefined : await getRun(o.c, o.r, o.run);
    if (o.run !== undefined && own === undefined) return pageOf(404, closedGathering());
    const turn = turnOf(o.r, own !== undefined ? [] : (await doneOf(o.c, o.r, at, ROUTINES.back)).runs, at);
    return pageOf(
      problem !== undefined ? 422 : 200,
      startPage({ r: o.r, sender: senderOf(o.c), now: at }, turn, now, {
        ...(own !== undefined ? { run: own } : {}),
        ...(problem !== undefined ? { problem } : {}),
      }),
    );
  };
  const next = (a: At): Step | undefined => askedOf(a.run, a.steps).find((s) => a.run.answers[s.id] === undefined);
  router.get(`${DO_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openRoutine(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    if (o === undefined) return pageOf(404, closedGathering());
    const now = new Date();
    const a = req.query.get('r') === null ? undefined : await atOf(o, req, now);
    if (a === undefined) return start(o, now);
    if (req.query.get('do') === 'all') return pageOf(200, allPage(a));
    const s = askedOf(a.run, a.steps).find((x) => x.id === req.query.get('at')) ?? next(a);
    if (s === undefined) return pageOf(200, endPage(a, req.query.get('told') === '1'));
    return pageOf(200, req.query.get('do') === 'not' ? whyPage(a, s) : stepPage(a, s, now));
  });
  router.post(`${DO_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openRoutine(workspaceStore, dataConfig, env, token);
    if (o === undefined) return pageOf(404, closedGathering());
    if (tooMany(createHash('sha256').update(token).digest('hex').slice(0, 24), true)) return pageOf(429, slowDown());
    const now = new Date();
    let bytes: Buffer;
    try {
      const most = ROUTINES.bytes * ROUTINES.files + 64 * 1024;
      bytes = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(most) : await req.rawBody();
    } catch {
      const a = await atOf(o, req, now);
      const s = a?.steps.find((x) => x.id === req.query.get('at'));
      return a === undefined || s === undefined
        ? pageOf(413, slowDown())
        : pageOf(422, stepPage(a, s, now, { problem: 'That was too large: up to 15 MB for a photo' }));
    }
    const form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': req.headers['content-type'] ?? '' } })
      .formData()
      .catch(() => undefined);
    if (form === undefined) return pageOf(400, closedGathering());
    const said = (k: string): string => {
      const v = form.get(k);
      return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '';
    };
    const what = said('do');
    if (what === 'begin') {
      const name = said('name').replace(/\s+/g, ' ').slice(0, 60);
      if (!/[\p{L}\p{N}]/u.test(name)) return start(o, now, 'Please write your name.');
      const of = said('for').replace(/\s+/g, ' ').slice(0, 60);
      if (o.run === undefined && o.r.when.kind === 'each' && !/[\p{L}\p{N}]/u.test(of))
        return start(o, now, 'Please write for whom or what it is.');
      const at = clockOf(o.r, now);
      if (
        o.run === undefined &&
        o.r.when.kind !== 'each' &&
        turnOf(o.r, (await doneOf(o.c, o.r, at, ROUTINES.back)).runs, at).state === 'next'
      )
        return goTo('?');
      const hand = { id: newHand(), name };
      const run = await beginRun(
        o.c,
        o.r,
        { hand, ...(o.run !== undefined ? { run: o.run } : o.r.when.kind === 'each' ? { for: of } : {}) },
        now,
      );
      return goTo(raw(link(run.id, hand.id)));
    }
    const a = await atOf(o, req, now);
    if (a === undefined) return start(o, now, 'That list is closed. Begin again here.');
    const by = a.run.hands![a.hand]!;
    if (what === 'tell') {
      const text = said('v').slice(0, 600);
      if (text !== '') await raise(o.c, o.r, { day: a.run.day, runId: a.run.id, who: by, text }, now);
      return goTo(raw(link(a.run.id, a.hand, { told: '1' })));
    }
    const s = askedOf(a.run, a.steps).find((x) => x.id === req.query.get('at'));
    if (s === undefined) return goTo(raw(link(a.run.id, a.hand)));
    const onward = async (x: Parameters<typeof answer>[4]): Promise<ApiResponse> => {
      await answer(o.c, o.r, a.run.id, s.id, { ...x, by }, now);
      return goTo(raw(link(a.run.id, a.hand)));
    };
    if (what === 'skip') return onward({ skipped: said('none') === '1' ? '' : said('v').slice(0, 300) });
    if (s.kind === 'photo') {
      const files = await photosOf(form);
      if (files.length === 0) return pageOf(422, stepPage(a, s, now, { problem: 'Take a photo or choose one' }));
      const kept = await keepPhotos(o.c, o.r, a.run.day, s, files);
      return typeof kept === 'string' ? pageOf(422, stepPage(a, s, now, { problem: kept })) : onward({ files: kept });
    }
    if (s.kind === 'words' && said('none') === '1') return onward({ value: 'Nothing' });
    const v = said('v');
    const took = take(s, v);
    if (!took.ok) return pageOf(422, stepPage(a, s, now, { problem: took.problem, said: v.slice(0, 1_000) }));
    if (took.odd === true && what !== 'odd') return pageOf(200, oddPage(a, s, took.value ?? v, took.why ?? ''));
    const note = what === 'odd' ? said('n').slice(0, LIMITS.note) : '';
    return onward({
      ...(took.value !== undefined ? { value: took.value } : {}),
      ...(took.odd === true ? { odd: true as const } : {}),
      ...(note !== '' ? { note } : {}),
    });
  });
}
const PHOTOS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);
const BY_TYPE: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
};
interface Photo {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}
async function photosOf(form: FormData): Promise<Photo[]> {
  const out: Photo[] = [];
  for (const f of form.getAll('file').slice(0, ROUTINES.files))
    if (typeof f !== 'string' && f.size > 0)
      out.push({ name: f.name.slice(0, 200), type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
  return out;
}
const plain = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Kept as documents of this workspace, in a folder of the routine; no list is read out of them. */
async function keepPhotos(
  c: Where,
  r: KeptRoutine,
  day: string,
  s: Step,
  files: readonly Photo[],
): Promise<readonly { readonly sourceId: string; readonly name: string }[] | string> {
  const kept: { sourceId: string; name: string }[] = [];
  for (const [i, f] of files.entries()) {
    const ext = PHOTOS.has(extname(f.name).toLowerCase())
      ? extname(f.name).toLowerCase()
      : BY_TYPE[f.type.toLowerCase().split(';')[0]!.trim()];
    if (ext === undefined) return 'That is no photo XO can keep. A JPG or PNG is';
    if (f.bytes.length > ROUTINES.bytes) return 'That photo is too large: up to 15 MB';
    const name = `${plain(`${day} ${s.text}`).slice(0, 100)}${files.length > 1 ? ` ${i + 1}` : ''}${ext}`;
    try {
      const source = await storeSourceBytes(
        {
          workspace: c.workspace,
          dataConfig: c.dataConfig,
          identityId: r.by,
          audit: async (entry) => {
            await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
              ...entry,
              actor: { identityId: `routine:${r.routineId}`, kind: 'system' },
            });
          },
        },
        name,
        ext,
        inferMediaType(ext, undefined),
        f.bytes,
        { kind: 'gathered', gatherId: r.routineId, folder: `Routines/${plain(r.name).slice(0, 80)}` },
      );
      kept.push({ sourceId: source.sourceId, name });
    } catch (e) {
      if (e instanceof XoError && e.code === ErrorCode.INVALID_ARGUMENT) return 'That photo cannot be opened. Please take it again';
      throw e;
    }
  }
  return kept;
}
