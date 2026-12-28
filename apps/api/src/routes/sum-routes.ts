/**
 * ADR 0160 to 0163 — sums and the team's calculators.
 *
 *   POST /workspaces/:ws/sums                          a sum from its words or formulas (author)
 *   GET  /workspaces/:ws/sums                          the team's calculators, and who asked on their pages (read)
 *   GET  /workspaces/:ws/sums/:id                      one, worked out as it stands (read)
 *   POST /workspaces/:ws/sums/:id/say                  something said of it: "at £14", "what price for 100 tickets?" (author)
 *   POST /workspaces/:ws/sums/:id/do                   one change (author)
 *   POST /workspaces/:ws/sums/:id/use                  a calculator used: a sum of its own (author)
 *   GET  /workspaces/:ws/sums/:id/figures/:quantity    figures of the lists here that this number could be (read)
 *   GET  /workspaces/:ws/sums/:id/file                 an Excel file that goes on working it out (read)
 *   POST /workspaces/:ws/sums/:id/page                 the page customers see: open, closed, what they may set (manage)
 *   GET  /workspaces/:ws/sums/:id/look                 what that page looks like (author)
 *   POST /workspaces/:ws/sums/:id/enquiries/:enquiry   looked at, or answered with a letter to read and send (author)
 *   DELETE /workspaces/:ws/sums/:id                    (author)
 *   GET  /price/:token    POST /price/:token           the page itself (public: the link is the key)
 */
import { createHash } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import { heardOf, quantityOf, readFormulas, readSum } from '@xo/reckoning';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { showDraft } from '../drafts/service.js';
import { closedGathering, documentOf, goTo, pageOf, slowDown } from '../gather/page.js';
import { tooMany } from '../gather/store.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { recordSum } from '../sums/audit.js';
import { freshened, suggestedFor } from '../sums/figures.js';
import { sumFile } from '../sums/file.js';
import { askedPage, estimate, fieldsOf, givenOf, pricePage } from '../sums/page.js';
import {
  doAll,
  doTo,
  hearEnquiry,
  listSums,
  quoteFor,
  refuse,
  seen,
  setPage,
  showSum,
  startSum,
  usualAsks,
  useSum,
  type Changed,
} from '../sums/service.js';
import { idIn, readPageAsked, readSumDo } from '../sums/shape.js';
import { getSum, openPrice, PRICE_PUBLIC_PREFIX, state, sumKey, type KeptSum } from '../sums/store.js';
import { boardFor } from '../sums/view.js';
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
const senderOf = (c: Where): string => (c.workspace.name ?? '').trim() || 'The team';
const quiet = { 'cache-control': 'no-store' };

export function registerSumRoutes(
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
  const base = '/workspaces/:workspaceId/sums';
  const idOf = (req: ApiRequest) => req.params['sumId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, id: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'sum', id }, detail });
  const shown = async (req: ApiRequest, c: Where, x: Changed, status = 200) =>
    json(
      status,
      {
        sum: await showSum(c, x.sum, { url: await hasPermission(req, c.workspace, 'author') }),
        said: x.said,
        ...(x.tile !== undefined ? { tile: x.tile } : {}),
        ...(x.open !== undefined ? { open: x.open } : {}),
        ...(x.quiet === true ? { quiet: true } : {}),
      },
      quiet,
    );

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'work out a sum');
    const b = await readBody(req);
    only(b, ['text', 'timezone']);
    const text = words(b['text'], 'text', 4_000);
    const formulas = readFormulas(text);
    const read = formulas === undefined ? readSum(text) : undefined;
    const s = formulas ?? read?.sum;
    if (s === undefined) return json(200, { sum: null }, quiet);
    const how = formulas !== undefined ? 'formulas' : 'said';
    const unsure = read !== undefined && read.doubts.length > 0 ? { unsure: true as const } : {};
    const sum = await startSum(c, by, s, { asked: text, timezone: zone(b['timezone']), how, ...unsure });
    await audit(req, c, 'sum.made', sum.sumId, { how, numbers: s.quantities.length });
    return shown(req, c, { sum, said: '' }, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { sums: await listSums(c) }, quiet);
  });
  router.get(`${base}/:sumId`, async (req) => {
    const { c } = await may(req, 'read');
    return shown(req, c, { sum: await getSum(c, idOf(req)), said: '' });
  });
  router.get(`${base}/:sumId/figures/:quantity`, async (req) => {
    const { c } = await may(req, 'read');
    const r = await getSum(c, idOf(req));
    const q = quantityOf(r.sum, idIn(req.params['quantity']));
    return json(200, { figures: q === undefined ? [] : await suggestedFor(c, q) }, quiet);
  });
  router.get(`${base}/:sumId/file`, async (req) => {
    const { c } = await may(req, 'read');
    const r = await getSum(c, idOf(req));
    const f = sumFile((await freshened(c, r.sum)).sum);
    await audit(req, c, 'sum.taken', r.sumId, { bytes: f.bytes.length });
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'Sum.xlsx'}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        ...quiet,
      },
      body: f.bytes,
    };
  });
  router.post(`${base}/:sumId/say`, async (req) => {
    const { c, by } = await may(req, 'author', 'change a sum');
    const b = await readBody(req);
    only(b, ['text']);
    const r = await getSum(c, idOf(req));
    const h = heardOf(words(b['text'], 'text', 400), r.sum);
    if (h.changes.length === 0)
      return refuse(
        'XO did not see what to change. Say it with what it is about, like “the hall costs £300” or “what price for 100 people?”.',
        'not_read',
      );
    const x = await doAll(c, by, r.sumId, h.changes, h.missed);
    if (x.quiet !== true) await audit(req, c, x.open === 'keep' ? 'sum.kept' : 'sum.changed', r.sumId, { how: 'say' });
    return shown(req, c, x);
  });
  router.post(`${base}/:sumId/do`, async (req) => {
    const { c, by } = await may(req, 'author', 'change a sum');
    const b = await readBody(req);
    only(b, ['change']);
    const r = await getSum(c, idOf(req));
    const change = readSumDo(b['change'], boardFor(r));
    const x = await doTo(c, by, r.sumId, change);
    if (x.quiet !== true) await audit(req, c, change.kind === 'keep' ? 'sum.kept' : 'sum.changed', r.sumId, { how: change.kind });
    return shown(req, c, x);
  });
  router.post(`${base}/:sumId/use`, async (req) => {
    const { c, by } = await may(req, 'author', 'work out a sum');
    const b = await readBody(req);
    only(b, ['timezone', 'text']);
    const r = await getSum(c, idOf(req));
    const text = b['text'] === undefined ? '' : words(b['text'], 'text', 400);
    const h = text === '' ? { changes: [], missed: [] } : heardOf(text, r.sum);
    const x = await useSum(
      c,
      by,
      { r, ...h },
      {
        asked: text === '' ? r.sum.name : `${r.sum.name}: ${text}`,
        timezone: b['timezone'] === undefined ? r.timezone : zone(b['timezone']),
      },
    );
    await audit(req, c, 'sum.used', x.sum.sumId, { how: 'touch' });
    return shown(req, c, x, 201);
  });
  router.delete(`${base}/:sumId`, async (req) => {
    const { c } = await may(req, 'author', 'take a sum away');
    const r = await getSum(c, idOf(req));
    await state(c).delete(sumKey(r.sumId));
    await audit(req, c, 'sum.removed', r.sumId, { kept: r.kept !== undefined });
    return json(200, { removed: true }, quiet);
  });

  // ---- the page for customers -----------------------------------------------------------------------------------------------------------------

  router.post(`${base}/:sumId/page`, async (req) => {
    const { c, by } = await may(req, 'manage', 'show a price to customers');
    const sum = await setPage(c, by, idOf(req), readPageAsked(await readBody(req)));
    await audit(req, c, sum.page!.on ? 'sum.page_opened' : 'sum.page_closed', sum.sumId, { asks: sum.page!.asks.length });
    return shown(req, c, { sum, said: '', open: 'page' });
  });
  router.get(`${base}/:sumId/look`, async (req) => {
    const { c, by } = await may(req, 'author', 'see the page for customers');
    const r = await getSum(c, idOf(req));
    const page = r.page ?? { secret: '', on: false, at: r.at, by, title: r.sum.name, asks: usualAsks(r.sum) };
    const s = (await freshened(c, r.sum)).sum;
    const values = Object.fromEntries(fieldsOf(s, page).map((f) => [f.ask.id, f.q.value ?? 0]));
    const out = estimate(s, fieldsOf(s, page), values);
    const p = pricePage(s, page, senderOf(c), out === undefined ? {} : { given: { values, wrong: {}, some: true }, out });
    return json(200, { html: documentOf(p.title, p.body, undefined, p.css) }, quiet);
  });
  router.post(`${base}/:sumId/enquiries/:enquiryId`, async (req) => {
    const { c, by } = await may(req, 'author', 'answer somebody who asked for a price');
    const b = await readBody(req);
    only(b, ['write']);
    if (b['write'] !== undefined && typeof b['write'] !== 'boolean') return bad('"write" is true or false');
    const enquiry = req.params['enquiryId'] ?? '';
    if (b['write'] === true) {
      const q = await quoteFor(c, by, idOf(req), enquiry);
      await audit(req, c, 'sum.answered', q.sum.sumId, { how: 'letter' });
      return json(201, { sum: await showSum(c, q.sum, { url: true }), said: '', draft: await showDraft(c, q.draft, by) }, quiet);
    }
    const sum = await seen(c, by, idOf(req), enquiry);
    await audit(req, c, 'sum.answered', sum.sumId, { how: 'seen' });
    return shown(req, c, { sum, said: '', quiet: true });
  });

  const opened = async (
    req: ApiRequest,
  ): Promise<
    | {
        readonly c: Where;
        readonly r: KeptSum;
        readonly sender: string;
        readonly fresh: KeptSum['sum'];
        readonly page: NonNullable<KeptSum['page']>;
      }
    | undefined
  > => {
    const o = await openPrice(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    if (o === undefined) return undefined;
    return { c: o.c, r: o.r, page: o.page, sender: senderOf(o.c), fresh: (await freshened(o.c, o.r.sum)).sum };
  };
  router.get(`${PRICE_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await opened(req);
    if (o === undefined) return pageOf(404, closedGathering());
    if (req.query.get('sent') === '1') return pageOf(200, askedPage(o.page, o.sender));
    const fields = fieldsOf(o.fresh, o.page);
    const given = givenOf(req.query, fields);
    if (!given.some) return pageOf(200, pricePage(o.fresh, o.page, o.sender));
    const out = Object.keys(given.wrong).length > 0 ? undefined : estimate(o.fresh, fields, given.values);
    return pageOf(out === undefined ? 422 : 200, pricePage(o.fresh, o.page, o.sender, { given, ...(out !== undefined ? { out } : {}) }));
  });
  router.post(`${PRICE_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await opened(req);
    if (o === undefined) return pageOf(404, closedGathering());
    if (tooMany(createHash('sha256').update(token).digest('hex').slice(0, 24), true)) return pageOf(429, slowDown());
    const fields = fieldsOf(o.fresh, o.page);
    let raw: Buffer;
    try {
      raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(8 * 1024) : await req.rawBody();
    } catch {
      return pageOf(422, pricePage(o.fresh, o.page, o.sender));
    }
    const form = new URLSearchParams(raw.toString('utf8'));
    const given = givenOf(form, fields);
    const out = Object.keys(given.wrong).length > 0 ? undefined : estimate(o.fresh, fields, given.values);
    if (out === undefined) return pageOf(422, pricePage(o.fresh, o.page, o.sender, { given }));
    const [name, contact, note] = ['name', 'contact', 'note'].map((k) => (form.get(k) ?? '').replace(/[^\S\n]+/g, ' ').trim()) as [
      string,
      string,
      string,
    ];
    // a box nobody sees, filled in: no person
    if ((form.get('website') ?? '') !== '') return goTo('?sent=1');
    const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
    const problem =
      name === '' || name.length > 80
        ? 'Put in your name.'
        : contact.length > 120 || !(mail || (contact.match(/\d/g) ?? []).length >= 6)
          ? 'Put in an email address or a phone number, so that we can get back to you.'
          : note.length > 500
            ? 'Write a few words, up to 500 characters.'
            : undefined;
    if (problem !== undefined)
      return pageOf(422, pricePage(o.fresh, o.page, o.sender, { given, out, name, contact, note: note.slice(0, 500), problem }));
    await hearEnquiry(o.c, o.r.sumId, {
      name,
      contact,
      ...(note !== '' ? { note } : {}),
      given: given.values,
      answer: out.words,
      set: out.set,
    });
    await recordSum(o.c, undefined, 'sum.asked', o.r.sumId, { mail });
    return goTo('?sent=1');
  });
}
