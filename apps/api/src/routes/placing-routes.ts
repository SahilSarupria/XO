/**
 * ADR 0148 to 0151 — who goes where and when.
 *
 *   POST /workspaces/:ws/placings                       a plan from words (author)
 *   GET  /workspaces/:ws/placings                       those that are used (read)
 *   GET  /workspaces/:ws/placings/:id                   one, as it stands (read)
 *   POST /workspaces/:ws/placings/:id/say               something said about it: "Ben is ill on Thursday" (author)
 *   POST /workspaces/:ws/placings/:id/change            another number, day, rule or list (author)
 *   POST /workspaces/:ws/placings/:id/move              somebody is moved by hand (author)
 *   GET  /workspaces/:ws/placings/:id/could             who could take a place, and what stops the others (read)
 *   POST /workspaces/:ws/placings/:id/mend              fill what is empty with the fewest changes (author)
 *   POST /workspaces/:ws/placings/:id/another           another way to do it (author)
 *   POST /workspaces/:ws/placings/:id/undo              as it was before (author)
 *   POST /workspaces/:ws/placings/:id/again             the same again for the time after it (author)
 *   POST /workspaces/:ws/placings/:id/use               this is the one, or is not after all (author)
 *   GET  /workspaces/:ws/placings/:id/letter            what each would be told, and who would be (author)
 *   POST /workspaces/:ws/placings/:id/send              the letters are got ready, and wait for a yes (manage)
 *   POST /workspaces/:ws/placings/:id/hear              what they said there is taken into the plan (author)
 *   POST /workspaces/:ws/placings/:id/ask               they are asked when they can: what they would see (author)
 *   GET  /workspaces/:ws/placings/:id/file              an Excel file (read)
 *   DELETE /workspaces/:ws/placings/:id                 (author)
 */
import { ErrorCode, XoError } from '@xo/errors';
import { readChange, readPlan, type PlanSpec } from '@xo/placing';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { lookAt, setFill } from '../gather/service.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { planFile } from '../placings/file.js';
import { letterFor } from '../placings/letters.js';
import { lookAtColumn, sendPlacing, whenAsk } from '../placings/send.js';
import {
  againFrom,
  another,
  hear,
  listPlacings,
  mend,
  moveBy,
  refuse,
  respec,
  sayTo,
  showPlacing,
  startPlacing,
  undo,
  useIt,
  whoCould,
  withRules,
  type Changed,
} from '../placings/service.js';
import { readRule, readSpecPatch } from '../placings/shape.js';
import { wordsFor } from '../placings/words.js';
import { changePlacing, getPlacing, placingKey, state } from '../placings/store.js';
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

export function registerPlacingRoutes(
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
  const base = '/workspaces/:workspaceId/placings';
  const idOf = (req: ApiRequest) => req.params['placingId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, id: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'placing', id }, detail });
  const shown = async (c: Where, by: string, x: Changed, status = 200) =>
    json(
      status,
      { placing: await showPlacing(c, x.placing, by), said: x.said, ...(x.place !== undefined ? { place: x.place } : {}) },
      quiet,
    );

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'plan who goes where');
    const b = await readBody(req);
    only(b, ['text', 'about', 'timezone']);
    const text = words(b['text'], 'text', 800);
    const timezone = zone(b['timezone']);
    const ws = await worldWith(c, by);
    const about = b['about'] === undefined ? undefined : words(b['about'], 'about', 300);
    const r = readPlan(text, ws, { today: nowIn(timezone, new Date()).day, ...(about !== undefined ? { about } : {}) });
    if (r === undefined) return json(200, { placing: null }, quiet);
    const p = await startPlacing(c, by, r, { asked: text, timezone, ws });
    await audit(req, c, 'placing.made', p.placingId, { kind: p.spec.kind });
    return shown(c, by, { placing: p, said: '' }, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { placings: await listPlacings(c) }, quiet);
  });
  router.get(`${base}/:placingId`, async (req) => {
    const { c, by } = await may(req, 'read');
    return shown(c, by, { placing: await getPlacing(c, idOf(req)), said: '' });
  });
  router.get(`${base}/:placingId/could`, async (req) => {
    const { c, by } = await may(req, 'read');
    const place = words(req.query.get('place') ?? undefined, 'place', 80);
    const leaving = (req.query.get('leaving') ?? '').split(',').filter((x) => /^[\w-]{1,40}$/.test(x));
    return json(200, await whoCould(c, by, idOf(req), place, leaving), quiet);
  });
  router.get(`${base}/:placingId/file`, async (req) => {
    const { c, by } = await may(req, 'read');
    const p = await getPlacing(c, idOf(req));
    const f = planFile(await showPlacing(c, p, by));
    await audit(req, c, 'placing.taken', p.placingId, { bytes: f.bytes.length });
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'Plan.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });

  const act = (
    path: string,
    action: string,
    fields: readonly string[],
    f: (c: Where, by: string, id: string, b: Readonly<Record<string, unknown>>) => Promise<Changed>,
  ) =>
    router.post(`${base}/:placingId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      only(b, fields);
      const x = await f(c, by, idOf(req), b);
      await audit(req, c, 'placing.changed', x.placing.placingId, { how: path });
      return shown(c, by, x);
    });
  act('say', 'change a plan', ['text'], async (c, by, id, b) => {
    const text = words(b['text'], 'text', 400);
    const p = await getPlacing(c, id);
    const { day } = nowIn(p.timezone, new Date());
    const r = readChange(text, p.spec, wordsFor(p, await worldWith(c, by), day), day);
    if (
      r === undefined ||
      (r.change.kind === 'rules' &&
        r.change.rules.length + r.change.needs.length + r.change.closed.length + r.change.shut.length === 0 &&
        r.change.need === undefined &&
        r.change.size === undefined)
    )
      return refuse(
        r !== undefined && r.unknown.length > 0
          ? `${r.unknown.join(' and ')} ${r.unknown.length === 1 ? 'is' : 'are'} not in this plan.`
          : 'XO did not see what to change. Say it with a name and a day, like “Ben is off on Thursday”.',
        'not_read',
      );
    if (r.change.kind === 'again') return { placing: await againFrom(c, by, id, r.change), said: 'The same again, for the time after it.' };
    return sayTo(c, by, id, r.change);
  });
  act('change', 'change a plan', ['set', 'rule', 'mend', 'switch', 'remove'], async (c, by, id, b) => {
    if (b['set'] !== undefined) {
      const { set, drop } = readSpecPatch(b['set']);
      return respec(
        c,
        by,
        id,
        (s) => {
          const next = { ...s, ...set } as Record<string, unknown>;
          for (const k of drop) delete next[k];
          return next as unknown as PlanSpec;
        },
        // another list is another plan: what was said of the first one's people goes
        set.who !== undefined ? { free: true, told: { guessed: [], unknown: [], twice: [] } } : { told: { guessed: [] } },
      );
    }
    if (b['rule'] !== undefined) {
      const rule = readRule(b['rule']);
      // somebody cannot come, for once: whoever can takes it, and nobody else moves without need
      return respec(
        c,
        by,
        id,
        (s) => withRules(s, [rule]),
        b['mend'] === true ? { mend: true, ...(rule.kind === 'not' && 'ids' in rule.who ? { away: rule.who.ids } : {}) } : {},
      );
    }
    if (b['remove'] !== undefined) {
      const x = words(b['remove'], 'remove', 60);
      return respec(c, by, id, (s) => ({ ...s, rules: s.rules.filter((r) => r.id !== x) }));
    }
    const o = b['switch'];
    if (typeof o !== 'object' || o === null || Array.isArray(o)) return bad('one of "set", "rule", "switch" and "remove"');
    const x = o as Record<string, unknown>;
    only(x, ['id', 'on']);
    if (typeof x['on'] !== 'boolean') return bad('"on" is true or false');
    const which = words(x['id'], 'id', 320);
    const flip = <T extends { readonly off?: true }>(r: T): T => {
      const { off: _o, ...rest } = r;
      return (x['on'] === true ? rest : { ...rest, off: true as const }) as T;
    };
    return respec(c, by, id, (s) =>
      which.startsWith('free:')
        ? { ...s, free: s.free.map((f) => (`free:${f.column}` === which ? flip(f) : f)) }
        : { ...s, rules: s.rules.map((r) => (r.id === which ? flip(r) : r)) },
    );
  });
  act('move', 'move somebody in a plan', ['unit', 'to', 'from', 'instead'], (c, by, id, b) => {
    const opt = (k: string) => (b[k] === undefined ? undefined : words(b[k], k, 80));
    const [to, from, instead] = [opt('to'), opt('from'), opt('instead')];
    return moveBy(c, by, id, {
      unit: words(b['unit'], 'unit', 80),
      ...(to !== undefined ? { to } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(instead !== undefined ? { instead } : {}),
    });
  });
  act('hear', 'change a plan', [], (c, by, id) => hear(c, by, id));
  act('mend', 'change a plan', [], (c, by, id) => mend(c, by, id));
  act('another', 'change a plan', [], (c, by, id) => another(c, by, id));
  act('undo', 'change a plan', [], (c, _by, id) => undo(c, id));
  act('use', 'use a plan', ['on'], async (c, by, id, b) => {
    if (b['on'] !== undefined && typeof b['on'] !== 'boolean') return bad('"on" is true or false');
    return { placing: await useIt(c, id, by, b['on'] !== false), said: '' };
  });
  router.post(`${base}/:placingId/again`, async (req) => {
    const { c, by } = await may(req, 'author', 'plan who goes where');
    const b = await readBody(req);
    only(b, ['from', 'to']);
    const span = readSpecPatch({
      ...(b['from'] !== undefined ? { from: b['from'] } : {}),
      ...(b['to'] !== undefined ? { to: b['to'] } : {}),
    }).set;
    const p = await againFrom(c, by, idOf(req), {
      ...(span.from !== undefined ? { from: span.from } : {}),
      ...(span.to !== undefined ? { to: span.to } : {}),
    });
    await audit(req, c, 'placing.made', p.placingId, { kind: p.spec.kind, again: true });
    return shown(c, by, { placing: p, said: 'The same again.' }, 201);
  });

  // ---- telling people, and asking them ----------------------------------------------------------------------------------------------------

  router.get(`${base}/:placingId/letter`, async (req) => {
    const { c, by } = await may(req, 'author', 'see what people would be told');
    const p = await getPlacing(c, idOf(req));
    const l = await letterFor(c, p, by, p.sends.length > 0);
    return json(
      200,
      {
        letter: {
          message: l.message,
          ...(l.like !== undefined ? { like: l.like } : {}),
          to: l.to.map((r) => ({ id: r.id, label: r.label })),
          without: l.without,
          changed: p.sends.length > 0,
        },
      },
      quiet,
    );
  });
  router.post(`${base}/:placingId/send`, async (req) => {
    const { c, by } = await may(req, 'manage', 'write to the people of a plan');
    const b = await readBody(req);
    only(b, ['sendFrom', 'message']);
    const sendFrom = b['sendFrom'];
    if (sendFrom !== undefined && (typeof sendFrom !== 'string' || !/^crd_[0-9a-f]{24}$/.test(sendFrom)))
      return bad('"sendFrom" names the email connection the emails are sent through');
    if (sendFrom !== undefined) await requireRecentAuthentication(req, c.workspace, dataConfig, 'write to the people of a plan');
    else if (!isSandbox(c.workspace))
      return refuse('XO needs a mailbox to send these from. Connect one, or copy each one’s part.', 'no_mail');
    const message = b['message'] === undefined ? undefined : readMessage(b['message']);
    const p = await sendPlacing(c, by, idOf(req), {
      ...(typeof sendFrom === 'string' ? { sendFrom } : {}),
      ...(message !== undefined ? { message } : {}),
    });
    await audit(req, c, 'placing.sent', p.placingId, { letters: p.sends.at(-1)?.to.length ?? 0, no: p.sends.at(-1)?.no ?? 0 });
    return shown(c, by, { placing: p, said: '' }, 201);
  });
  router.post(`${base}/:placingId/ask`, async (req) => {
    const { c, by } = await may(req, 'author', 'ask people when they can');
    const b = await readBody(req);
    only(b, ['gatherId']);
    const p = await getPlacing(c, idOf(req));
    const a = whenAsk(p.spec, nowIn(p.timezone, new Date()).day);
    if (a === undefined)
      return refuse(
        p.spec.who.about === undefined
          ? 'These people are on no list here, so XO cannot ask them. Put them on a list with their email addresses first.'
          : 'There is only one day in this plan: nobody has to be asked which.',
        'no_ask',
      );
    if (b['gatherId'] !== undefined) {
      // they were asked: from now on the plan looks at what they say
      const gatherId = words(b['gatherId'], 'gatherId', 40);
      if (!/^ga_[0-9a-f]{20}$/.test(gatherId)) return bad('"gatherId" names what they were asked');
      const next = await changePlacing(c, p.placingId, (x) => ({ ...x, gatherId, spec: lookAtColumn(x.spec, a.column) }));
      // the answers stand in the plan and not in the list: a column for each week would fill it up
      await setFill(c, gatherId, false);
      await audit(req, c, 'placing.changed', p.placingId, { how: 'ask' });
      return shown(c, by, { placing: next, said: '' });
    }
    const ws = await worldWith(c, by);
    return json(
      200,
      { draft: await lookAt(c, by, ws, a.plan, { asked: `When can they work: ${p.spec.name}`, timezone: p.timezone }) },
      quiet,
    );
  });
  router.delete(`${base}/:placingId`, async (req) => {
    const { c } = await may(req, 'author', 'take a plan away');
    const p = await getPlacing(c, idOf(req));
    await state(c).delete(placingKey(p.placingId));
    await audit(req, c, 'placing.removed', p.placingId, { sent: p.sends.length });
    return json(200, { removed: true }, quiet);
  });
}
