/**
 * ADR 0172 to 0175 — things that are kept track of.
 *
 *   POST /workspaces/:ws/tracks                           a tracker out of a sentence, a pasted table or a page's code (author)
 *   GET  /workspaces/:ws/tracks                           those in use, what needs somebody first (read)
 *   GET  /workspaces/:ws/tracks/:id                       one, with its lines (read)
 *   POST /workspaces/:ws/tracks/:id/say                   something said about it: a new line, one that got somewhere, a column more (author)
 *   POST /workspaces/:ws/tracks/:id/shape                 a change to the tracker itself, tapped (author)
 *   POST /workspaces/:ws/tracks/:id/keep                  it is used from now on, or not after all (author)
 *   POST /workspaces/:ws/tracks/:id/lines                 one line, filled in by hand (author)
 *   GET  /workspaces/:ws/tracks/:id/lines/:line           what was said of a line, and the link to its page (read)
 *   POST /workspaces/:ws/tracks/:id/lines/:line           it got somewhere, a value changed, a note (author)
 *   POST /workspaces/:ws/tracks/:id/lines/:line/tell      something for whoever it is for, on their page (author)
 *   POST /workspaces/:ws/tracks/:id/undo                  the last change is taken back (author)
 *   POST /workspaces/:ws/tracks/:id/means                 what people here say for a stage (author)
 *   GET  /workspaces/:ws/tracks/:id/link                  the link to add one, and the page as it will be seen (author)
 *   POST /workspaces/:ws/tracks/:id/link                  the page is opened or closed, or gets a new link (author)
 *   POST /workspaces/:ws/tracks/:id/end                   it is over (author)
 *   GET  /workspaces/:ws/tracks/:id/file                  every line, and what was said of each, as Excel (read)
 *   DELETE /workspaces/:ws/tracks/:id                     with its lines (author)
 *   GET  /where/:token    POST /where/:token              the pages for people outside (public: the link is the key)
 */
import { createHash } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { bringIn, FIELD_KINDS, isCode, LIMITS, listInCode, readSaid, squash, stagesFrom, tableIn, trackIn, valueFor, type Field, type FieldKind, type TrackShape, type Turn } from '@xo/tracks'; // prettier-ignore
import { lineNow } from '../ask/tracks.js';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { closedGathering, documentOf, goTo, pageOf, slowDown } from '../gather/page.js';
import { keepPhotos, photosOf, plainName } from '../gather/photos.js';
import { publicApi, tooMany } from '../gather/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { nameHere } from '../routines/service.js';
import { trackFile } from '../tracks/file.js';
import { dropList } from '../tracks/list.js';
import { addPage, asksOutside, wherePage } from '../tracks/page.js';
import { addLines, addOutside, doSaid, endTrack, learn, listTracks, newLinks, openDoor, refuse, shapeTrack, showTrack, startTrack, tellLine, turnLine, undo, useTrack, wordFrom, type Changed, type Hand } from '../tracks/service.js'; // prettier-ignore
import { getTrack, inUse, isLineId, openTrack, pathFor, trackKey, TRACKS, trackState, WHERE_PUBLIC_PREFIX, type KeptTrack, type Opened } from '../tracks/store.js'; // prettier-ignore
import { dayOf } from '../tracks/view.js';
import type { Where } from '../ways/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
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
const quiet = { 'cache-control': 'no-store' };
const fieldId = (v: unknown): string => (typeof v === 'string' && /^f\d{1,4}$/.test(v) ? v : bad('"field" is the id of a column'));
const stageId = (v: unknown): string => (typeof v === 'string' && /^g\d{1,4}$/.test(v) ? v : bad('"stage" is the id of a stage'));
const lineId = (v: unknown): string => (typeof v === 'string' && isLineId(v) ? v : bad('"line" is the id of a line'));
const names = (v: unknown, what: string, most: number): string[] =>
  Array.isArray(v) && v.length <= most ? v.map((x) => words(x, what, LIMITS.name)) : bad(`"${what}" is a list of up to ${most} names`);
const valuesOf = (v: unknown): Record<string, string> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('"values" says what stands in which column');
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Body))
    out[fieldId(k)] = typeof x === 'string' && x.length <= LIMITS.value ? x : bad(`a value is up to ${LIMITS.value} characters`);
  return out;
};
/** What happened to a line, from the screen: every field is checked. */
export function readTurn(b: Body): Turn {
  only(b, ['stage', 'values', 'note', 'off', 'still']);
  if (Object.keys(b).length === 0) return bad('say what happened to it');
  return {
    ...(b['stage'] !== undefined ? { stage: stageId(b['stage']) } : {}),
    ...(b['values'] !== undefined ? { values: valuesOf(b['values']) } : {}),
    ...(b['note'] !== undefined ? { note: words(b['note'], 'note', LIMITS.note) } : {}),
    ...(b['off'] === true ? { off: true as const } : {}),
    ...(b['still'] === true ? { still: true as const } : {}),
  };
}
/** One change to the tracker itself, from the screen. */
export function readShape(v: unknown): TrackShape | { readonly kind: 'ideas'; readonly ids: readonly string[] } {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('"change" is one change');
  const o = v as Body;
  const fields = (...f: string[]) => only(o, ['kind', ...f]);
  switch (o['kind']) {
    case 'name':
      fields('name');
      return { kind: 'name', name: words(o['name'], 'name', LIMITS.name) };
    case 'ideas':
      fields('ids');
      return Array.isArray(o['ids']) &&
        o['ids'].length > 0 &&
        o['ids'].length <= 10 &&
        o['ids'].every((i) => typeof i === 'string' && /^i\d{1,2}$/.test(i))
        ? { kind: 'ideas', ids: o['ids'] as string[] }
        : bad('"ids" are the ideas that were tapped');
    case 'field': {
      fields('name', 'as', 'choices', 'unit', 'due');
      const as = o['as'] ?? 'text';
      if (!FIELD_KINDS.includes(as as FieldKind)) return bad(`"as" is one of ${FIELD_KINDS.join(', ')}`);
      const f: Omit<Field, 'id'> = {
        name: words(o['name'], 'name', LIMITS.name),
        kind: as as FieldKind,
        ...(o['choices'] !== undefined ? { choices: names(o['choices'], 'choices', LIMITS.choices) } : {}),
        ...(o['unit'] !== undefined ? { unit: words(o['unit'], 'unit', 12) } : {}),
        ...(o['due'] === true && as === 'date' ? { due: true as const } : {}),
      };
      return { kind: 'field', fields: [f] };
    }
    case 'no_field':
      fields('field');
      return { kind: 'no_field', field: fieldId(o['field']) };
    case 'field_name':
      fields('field', 'name');
      return { kind: 'field_name', field: fieldId(o['field']), name: words(o['name'], 'name', LIMITS.name) };
    case 'stage':
      fields('name', 'after', 'before');
      return {
        kind: 'stage',
        name: words(o['name'], 'name', LIMITS.name),
        ...(o['after'] !== undefined ? { after: stageId(o['after']) } : {}),
        ...(o['before'] !== undefined ? { before: stageId(o['before']) } : {}),
      };
    case 'no_stage':
      fields('stage');
      return { kind: 'no_stage', stage: stageId(o['stage']) };
    case 'stage_name':
      fields('stage', 'name');
      return { kind: 'stage_name', stage: stageId(o['stage']), name: words(o['name'], 'name', LIMITS.name) };
    case 'stages':
      fields('names');
      return { kind: 'stages', stages: stagesFrom(names(o['names'], 'names', LIMITS.stages)) };
    default:
      return bad('"change" is not one XO knows');
  }
}
const senderOf = (c: Where): string => (c.workspace.name ?? '').trim() || 'The team';

export function registerTrackRoutes(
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
  const base = '/workspaces/:workspaceId/tracks';
  const idOf = (req: ApiRequest) => req.params['trackId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, trackId: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'track', id: trackId }, detail });
  const shown = (c: Where, x: Changed, status = 200) => {
    const { track, ...more } = x;
    const opened = more.line === undefined ? undefined : lineNow(c, track, more.line);
    return json(status, { track: showTrack(track), ...more, ...(opened !== undefined ? { opened } : {}) }, quiet);
  };
  const hand = async (c: Where, by: string): Promise<Hand> => ({ by, name: await nameHere(c, by) });

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'keep track of something');
    const b = await readBody(req);
    only(b, ['text', 'timezone', 'name']);
    const text = words(b['text'], 'text', LIMITS.chars);
    const timezone = zone(b['timezone']);
    const name = b['name'] === undefined ? undefined : words(b['name'], 'name', LIMITS.name);
    const code = isCode(text) ? listInCode(text) : undefined;
    const rows = code ?? tableIn(text);
    if (rows !== undefined && rows.rows.length > 0) {
      const got = bringIn(rows, dayOf({ timezone }), name);
      if (got !== undefined) {
        const track = await startTrack(c, by, got.read, { timezone, brought: { ...got, from: 'what was pasted' } });
        await audit(req, c, 'track.made', track.trackId, { how: 'brought', fields: track.track.fields.length, lines: track.lines.length });
        return shown(c, { track, said: '' }, 201);
      }
    }
    const read = trackIn(text)?.read ?? trackIn(`keep track of ${text}`)?.read;
    if (read === undefined) return json(200, { track: null }, quiet);
    const track = await startTrack(c, by, name === undefined ? read : { ...read, name }, { timezone });
    await audit(req, c, 'track.made', track.trackId, {
      how: 'given',
      fields: track.track.fields.length,
      stages: track.track.stages.length,
    });
    return shown(c, { track, said: '' }, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { tracks: await listTracks(c) }, quiet);
  });
  router.get(`${base}/:trackId`, async (req) => {
    const { c } = await may(req, 'read');
    return shown(c, { track: await getTrack(c, idOf(req)), said: '' });
  });
  const act = (
    path: string,
    action: string,
    fields: readonly string[] | undefined,
    f: (c: Where, by: string, trackId: string, b: Body, req: ApiRequest) => Promise<Changed>,
    event: AuditEventType = 'track.changed',
  ) =>
    router.post(`${base}/:trackId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      if (fields !== undefined) only(b, fields);
      const x = await f(c, by, idOf(req), b, req);
      if (x.quiet !== true) await audit(req, c, event, x.track.trackId, { how: path.replace(/\/:lineId/, ''), lines: 1 });
      return shown(c, x);
    });
  act('say', 'say something about what is kept track of', ['text', 'line'], async (c, by, trackId, b) => {
    const text = words(b['text'], 'text', 8_000);
    const r = await getTrack(c, trackId);
    const line = b['line'] === undefined ? undefined : lineId(b['line']);
    const s = readSaid(text, r.track, r.lines, { today: dayOf(r), own: true, ...(line !== undefined ? { last: line } : {}) });
    if (s === undefined)
      return refuse(
        `XO did not see what that is about. Say it with its name, like “the lamp is ready”, or a new ${r.track.one} with commas between.`,
        'not_read',
      );
    return doSaid(c, trackId, await hand(c, by), s);
  });
  act('shape', 'change how something is kept track of', ['change'], async (c, by, trackId, b) =>
    shapeTrack(c, trackId, by, readShape(b['change'])),
  );
  act(
    'keep',
    'keep track of something',
    ['on'],
    async (c, by, trackId, b) => {
      if (b['on'] !== undefined && typeof b['on'] !== 'boolean') return bad('"on" is true or false');
      return { track: await useTrack(c, trackId, by, b['on'] !== false), said: '' };
    },
    'track.kept',
  );
  act(
    'lines',
    'add to what is kept track of',
    ['values', 'stage'],
    async (c, by, trackId, b) => {
      const r = await getTrack(c, trackId);
      const given = valuesOf(b['values']);
      const values: Record<string, string> = {};
      for (const [k, raw] of Object.entries(given)) {
        const f = r.track.fields.find((x) => x.id === k) ?? bad('"values" names a column that is not there');
        const v = valueFor(f, raw, dayOf(r));
        if ('problem' in v) return refuse(`${f.name}: ${v.problem}.`, 'value');
        if (v.value !== '') values[k] = v.value;
      }
      if (Object.keys(values).length === 0) return refuse(`Say something about the ${r.track.one} first.`, 'empty');
      const stage = b['stage'] === undefined ? undefined : stageId(b['stage']);
      return addLines(c, trackId, await hand(c, by), [{ values, ...(stage !== undefined ? { stage } : {}) }]);
    },
    'track.added',
  );
  router.get(`${base}/:trackId/lines/:lineId`, async (req) => {
    const { c } = await may(req, 'read');
    const line = lineNow(c, await getTrack(c, idOf(req)), lineId(req.params['lineId']));
    if (line === undefined) throw new NotFoundError('there is no such line');
    return json(200, { line }, quiet);
  });
  act(
    'lines/:lineId',
    'say how far something is',
    undefined,
    async (c, by, trackId, b, req) => turnLine(c, trackId, await hand(c, by), lineId(req.params['lineId']), readTurn(b)),
    'track.moved',
  );
  act(
    'lines/:lineId/tell',
    'tell somebody how far it is',
    ['text'],
    async (c, by, trackId, b, req) =>
      tellLine(c, trackId, await hand(c, by), lineId(req.params['lineId']), words(b['text'], 'text', LIMITS.note)),
    'track.told',
  );
  act('undo', 'take back a change', [], async (c, _by, trackId) => undo(c, trackId));
  act('means', 'teach a word for a stage', ['said', 'stage', 'line'], async (c, by, trackId, b) => {
    const stage = stageId(b['stage']);
    const track = await learn(c, trackId, words(b['said'], 'said', 40), stage);
    return b['line'] === undefined ? { track, said: 'Noted.' } : turnLine(c, trackId, await hand(c, by), lineId(b['line']), { stage });
  });
  const links = (c: Where, r: KeptTrack) => {
    const of = { r, sender: senderOf(c), today: dayOf(r) };
    // the page as it will be seen, and the one that comes after it
    const stage = r.track.stages[Math.min(1, r.track.stages.length - 1)]?.id;
    const at = new Date().toISOString();
    const first = r.track.fields.find((f) => f.kind === 'text') ?? r.track.fields[0]!;
    const like = { id: 'l0000000000000000', no: r.next, at, since: at, touched: at, values: { [first.id]: `Your ${r.track.one}` }, own: { [first.id]: `Your ${r.track.one}` }, ...(stage !== undefined ? { stage } : {}), marks: [] }; // prettier-ignore
    return {
      open: inUse(r) && r.door !== undefined,
      ...(inUse(r) && r.door !== undefined ? { url: `${publicApi(env) ?? ''}${pathFor(c, r)}` } : {}),
      asks: asksOutside(r.track).map((a) => (a.as === 'name' ? 'Your name' : a.field.name)),
      pages: [addPage(of), wherePage(of, like)].map((p) => documentOf(p.title, p.body, undefined, p.css)),
    };
  };
  router.get(`${base}/:trackId/link`, async (req) => {
    const { c } = await may(req, 'author', 'see the link of what is kept track of');
    return json(200, { link: links(c, await getTrack(c, idOf(req))) }, quiet);
  });
  router.post(`${base}/:trackId/link`, async (req) => {
    const { c, by } = await may(req, 'author', 'open or close the page of what is kept track of');
    const b = await readBody(req);
    only(b, ['open', 'fresh']);
    if (b['open'] !== undefined && typeof b['open'] !== 'boolean') return bad('"open" is true or false');
    if (b['fresh'] === true) {
      const r = await newLinks(c, idOf(req));
      await audit(req, c, 'track.link_changed', r.trackId, { lines: r.lines.length });
      return json(200, { link: links(c, r) }, quiet);
    }
    const have = await getTrack(c, idOf(req));
    if (!inUse(have)) return refuse('Use it first, and the link is there.', 'not_used');
    const r = await openDoor(c, idOf(req), by, b['open'] !== false);
    await audit(req, c, 'track.door', r.trackId, { open: r.door !== undefined });
    return json(200, { link: links(c, r) }, quiet);
  });
  router.post(`${base}/:trackId/end`, async (req) => {
    const { c, by } = await may(req, 'author', 'end what is kept track of');
    only(await readBody(req), []);
    const track = await endTrack(c, idOf(req), by);
    await audit(req, c, 'track.ended', track.trackId, { lines: track.lines.length });
    return shown(c, { track, said: '' });
  });
  router.get(`${base}/:trackId/file`, async (req) => {
    const { c } = await may(req, 'read');
    const f = trackFile(await getTrack(c, idOf(req)));
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'List.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  router.delete(`${base}/:trackId`, async (req) => {
    const { c } = await may(req, 'author', 'take away what is kept track of');
    const r = await getTrack(c, idOf(req));
    await dropList(c, r);
    await trackState(c).delete(trackKey(r.trackId));
    await audit(req, c, 'track.removed', r.trackId, { lines: r.lines.length });
    return json(200, { removed: true }, quiet);
  });

  // ---- the pages for people outside --------------------------------------------------------------------------------------------------------

  const of = (o: Opened) => ({ r: o.r, sender: senderOf(o.c), today: dayOf(o.r) });
  router.get(`${WHERE_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openTrack(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    if (o === undefined) return pageOf(404, closedGathering());
    return pageOf(
      200,
      o.line === undefined
        ? addPage(of(o))
        : wherePage(of(o), o.line, { fresh: req.query.get('new') === '1', told: req.query.get('told') === '1' }),
    );
  });
  router.post(`${WHERE_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openTrack(workspaceStore, dataConfig, env, token);
    if (o === undefined) return pageOf(404, closedGathering());
    if (tooMany(createHash('sha256').update(token).digest('hex').slice(0, 24), o.line !== undefined)) return pageOf(429, slowDown());
    let bytes: Buffer;
    try {
      const most = TRACKS.bytes * TRACKS.files + 64 * 1024;
      bytes = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(most) : await req.rawBody();
    } catch {
      return pageOf(
        422,
        o.line === undefined ? addPage(of(o), { problem: 'That was too large: up to 15 MB for a photo.' }) : wherePage(of(o), o.line),
      );
    }
    const form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': req.headers['content-type'] ?? '' } })
      .formData()
      .catch(() => undefined);
    if (form === undefined) return pageOf(400, closedGathering());
    const said = (k: string): string => {
      const v = form.get(k);
      return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '';
    };
    // a field no person sees was filled in
    if (said('site') !== '') return pageOf(400, closedGathering());
    if (o.line !== undefined) {
      const w = said('w').slice(0, LIMITS.note);
      if (!/[\p{L}\p{N}?]/u.test(w)) return pageOf(422, wherePage(of(o), o.line, { problem: 'Please write something first.' }));
      await wordFrom(o.c, o.r.trackId, o.line.id, w);
      return goTo('?told=1');
    }
    const asks = asksOutside(o.r.track);
    const values: Record<string, string> = {};
    const raw: Record<string, string> = {};
    for (const a of asks) {
      const v = said(a.field.id).slice(0, LIMITS.value);
      raw[a.field.id] = v;
      if (v === '') {
        if (a.must)
          return pageOf(
            422,
            addPage(of(o), {
              said: rawOf(form, asks),
              problem: a.as === 'name' ? 'Please write your name.' : `Please fill in “${a.field.name}”.`,
            }),
          );
        continue;
      }
      const got = valueFor(a.field, v, dayOf(o.r));
      if ('problem' in got) return pageOf(422, addPage(of(o), { said: rawOf(form, asks), problem: `${a.field.name}: ${got.problem}.` }));
      values[a.field.id] = got.value;
    }
    const files = await photosOf(form, TRACKS.files);
    let photos: readonly { sourceId: string; name: string }[] = [];
    if (files.length > 0) {
      const kept = await keepPhotos(o.c, files, {
        by: o.r.by,
        actor: `track:${o.r.trackId}`,
        id: o.r.trackId,
        folder: `Kept track of/${plainName(o.r.track.name).slice(0, 80)}`,
        name: `${o.r.track.one} ${o.r.next}`,
        bytes: TRACKS.bytes,
      });
      if (typeof kept === 'string') return pageOf(422, addPage(of(o), { said: rawOf(form, asks), problem: `${kept}.` }));
      photos = kept;
    }
    const name = asks.find((a) => a.as === 'name');
    const from = name === undefined ? '' : squash(raw[name.field.id] ?? '').slice(0, 80);
    const x = await addOutside(o.c, o.r.trackId, { values, ...(from !== '' ? { from } : {}), photos });
    return goTo(`${pathFor(o.c, x.track, x.line.id).split('/').at(-1)!}?new=1`);
  });
}
const rawOf = (form: FormData, asks: ReturnType<typeof asksOutside>): Record<string, string> =>
  Object.fromEntries(asks.flatMap((a) => { const v = form.get(a.field.id); return typeof v === 'string' ? [[a.field.id, v]] : []; })); // prettier-ignore
