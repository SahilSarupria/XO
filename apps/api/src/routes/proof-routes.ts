/**
 * ADR 0106 and 0108 — a proof of what companies owe, for someone with no account here; and everything a business settled, as one file
 * it keeps.
 *
 *   GET  /workspaces/:ws/proofs                         every proof made, what has happened since, and how often its link was opened
 *   GET  /workspaces/:ws/proofs/choices?ledgerId=       the open lines, and how strong what is on record about each is
 *   POST /workspaces/:ws/proofs                         { ledgerId, parties?, references?, madeFor, days? }  the link is shown once
 *   GET  /workspaces/:ws/proofs/:id/file                the sealed file again (a page that checks itself)
 *   POST /workspaces/:ws/proofs/:id/link                a new link (the old one stops)
 *   POST /workspaces/:ws/proofs/:id/end
 *   GET  /workspaces/:ws/takeout                        what the takeout would hold
 *   POST /workspaces/:ws/takeout                        the file itself
 *
 *   GET  /proofs/:token                                 the reader's page (public: the link is the key); ?file=1 the sealed file
 *   GET  /proofs/check   POST /proofs/check             whether a file was made here and is unchanged (public; nothing is kept)
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { checkSeal, isProof, proofPage, sealedIn, takeoutPage, type Proof } from '@xo/sealed-files';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { checkedPage, checkPage, closedProofPage, headingOf, proofStatusPage } from '../proofs/page.js';
import {
  choices,
  endProof,
  isLive,
  listProofs,
  make,
  newLink,
  noteOpened,
  openProof,
  PROOF_LIMITS,
  proofToken,
  readProof,
  sinceThen,
  type KeptProof,
  type Where,
} from '../proofs/service.js';
import { gatherTakeout, sealTakeout, takeoutInside } from '../proofs/takeout.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export const PROOF_PUBLIC_PREFIX = '/proofs/';
const MAX_CHECKED_FILE = 8 * 1024 * 1024;
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) return bad(`"${name}" is text of up to ${max} characters`);
  return v.trim();
};
const strings = (v: unknown, name: string): string[] | undefined => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length === 0 || v.length > 1000 || v.some((x) => typeof x !== 'string' || x.length > 300))
    return bad(`"${name}" is a list of names`);
  return v as string[];
};
const download = (name: string, html: string): ApiResponse => ({
  status: 200,
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'content-disposition': `attachment; filename="${name}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  },
  body: Buffer.from(html, 'utf8'),
});

export function registerProofRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/proofs';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace: w, dataConfig, env };
  };
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  const trim = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '');
  /** The API's own public address, when the operator set one. */
  const publicApi =
    trim(env['XO_PUBLIC_API_URL']) || (trim(env['XO_PUBLIC_BASE_URL']) !== '' ? `${trim(env['XO_PUBLIC_BASE_URL'])}/api` : '');
  const at = (path: string) => ({ path, url: publicApi !== '' ? `${publicApi}${path}` : null });
  const linkOf = (c: Where, id: string, secret: string) => at(`${PROOF_PUBLIC_PREFIX}${proofToken(c.workspace.workspaceId, id, secret)}`);
  const checkAt = publicApi !== '' ? { check: `${publicApi}${PROOF_PUBLIC_PREFIX}check` } : {};
  const fileName = (p: Proof) => `proof ${p.asOf} ${p.proofId.slice(3, 11)}.html`;

  const view = async (c: Where, k: KeptProof) => {
    const live = isLive(k);
    const p = k.sealed.body;
    return {
      proofId: k.proofId,
      ledgerId: k.ledgerId,
      heading: headingOf(p),
      madeFor: p.madeFor,
      madeAt: p.madeAt,
      expiresAt: k.expiresAt,
      state: k.endedAt !== undefined ? 'ended' : live ? 'open' : Date.parse(k.expiresAt) <= Date.now() ? 'over' : 'ended',
      currency: p.currency,
      total: p.total,
      inTheirWords: p.inTheirWords,
      leftOut: p.leftOut,
      opened: k.opened,
      lastOpenedAt: k.lastOpenedAt ?? null,
      lines: p.lines.map(({ entries, ...l }) => ({ ...l, entries: entries.map(({ document: _d, ...e }) => e) })),
      since: live ? await sinceThen(c, k) : null,
    };
  };
  const proofOf = async (c: Where, req: ApiRequest): Promise<KeptProof> => {
    const k = await readProof(c, req.params['proofId'] ?? '');
    if (k === undefined) throw new NotFoundError('no such proof');
    return k;
  };

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    return json(200, { proofs: await Promise.all((await listProofs(c)).slice(0, 100).map((k) => view(c, k))) });
  });
  router.get(`${base}/choices`, async (req) => {
    const c = await may(req, 'read');
    return json(200, await choices(c, text(req.query.get('ledgerId'), 'ledgerId', 80)));
  });
  router.post(base, async (req) => {
    // it leaves the workspace: the same standing as deciding what goes out
    const c = await may(req, 'review', 'make a proof for someone outside');
    const b = await body(req);
    const days = b['days'];
    if (days !== undefined && (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > PROOF_LIMITS.maxDays))
      bad(`"days" is a whole number from 1 to ${PROOF_LIMITS.maxDays}`);
    const parties = strings(b['parties'], 'parties');
    const references = strings(b['references'], 'references');
    const { kept, secret } = await make(
      c,
      {
        ledgerId: text(b['ledgerId'], 'ledgerId', 80),
        madeFor: text(b['madeFor'], 'madeFor', 160),
        ...(parties !== undefined ? { parties } : {}),
        ...(references !== undefined ? { references } : {}),
        ...(days !== undefined ? { days: days as number } : {}),
      },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'proof.made',
      result: 'succeeded',
      target: { kind: 'proof', id: kept.proofId },
      detail: { lines: kept.items.length, leftOut: kept.sealed.body.leftOut },
    });
    const link = linkOf(c, kept.proofId, secret);
    return json(201, {
      proof: await view(c, kept),
      link,
      file: {
        name: fileName(kept.sealed.body),
        html: proofPage(kept.sealed, { ...(link.url !== null ? { link: link.url } : {}), ...checkAt }),
      },
    });
  });
  router.get(`${base}/:proofId/file`, async (req) => {
    const k = await proofOf(await may(req, 'review', 'take a proof out'), req);
    if (!isLive(k)) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this file is no longer offered; make a new one');
    return download(fileName(k.sealed.body), proofPage(k.sealed, checkAt));
  });
  router.post(`${base}/:proofId/link`, async (req) => {
    const c = await may(req, 'review', 'make a proof for someone outside');
    const { kept, secret } = await newLink(c, (await proofOf(c, req)).proofId);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'proof.link_changed',
      result: 'succeeded',
      target: { kind: 'proof', id: kept.proofId },
      detail: { ended: false },
    });
    return json(200, { proof: await view(c, kept), link: linkOf(c, kept.proofId, secret) });
  });
  router.post(`${base}/:proofId/end`, async (req) => {
    const c = await may(req, 'author', 'stop offering a proof');
    const kept = await endProof(c, (await proofOf(c, req)).proofId);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'proof.link_changed',
      result: 'succeeded',
      target: { kind: 'proof', id: kept.proofId },
      detail: { ended: true },
    });
    return json(200, { proof: await view(c, kept) });
  });

  // ---- leaving with everything -----------------------------------------------------------------------------------------------------

  const takeout = '/workspaces/:workspaceId/takeout';
  router.get(takeout, async (req) => json(200, takeoutInside(await gatherTakeout(await may(req, 'manage', 'take everything out')))));
  router.post(takeout, async (req) => {
    const c = await may(req, 'manage', 'take everything out');
    await requireRecentAuthentication(req, c.workspace, dataConfig, 'take everything out');
    const t = await gatherTakeout(c);
    const inside = takeoutInside(t);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'takeout.made',
      result: 'succeeded',
      target: { kind: 'workspace', id: c.workspace.workspaceId },
      detail: { answers: inside.answers, rules: inside.rules, tables: inside.tables.length },
    });
    return json(200, {
      inside,
      file: { name: `everything settled ${t.madeAt.slice(0, 10)}.html`, html: takeoutPage(await sealTakeout(c, t)) },
    });
  });

  // ---- the reader's side -------------------------------------------------------------------------------------------------------------

  router.get(`${PROOF_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    if (token === 'check') return checkPage();
    const o = await openProof(workspaceStore, dataConfig, env, token);
    if (o === undefined) return closedProofPage();
    if (req.query.get('file') === '1') {
      const link = at(`${PROOF_PUBLIC_PREFIX}${token}`).url;
      return download(fileName(o.kept.sealed.body), proofPage(o.kept.sealed, { ...(link !== null ? { link } : {}), ...checkAt }));
    }
    await noteOpened(o.c, o.kept.proofId);
    return proofStatusPage(o.kept, await sinceThen(o.c, o.kept));
  });
  router.post(`${PROOF_PUBLIC_PREFIX}check`, async (req): Promise<ApiResponse> => {
    const raw = await req.rawBody();
    const type = req.headers['content-type'] ?? '';
    if (raw.length > MAX_CHECKED_FILE || !type.startsWith('multipart/form-data'))
      return checkedPage({ check: { ok: false, why: 'not_a_sealed_file' }, ours: false });
    const file = await new Response(new Uint8Array(raw), { headers: { 'content-type': type } })
      .formData()
      .then((f) => f.get('file'))
      .catch(() => null);
    const found = file === null ? undefined : sealedIn(typeof file === 'string' ? file : await file.text());
    const check = checkSeal(found);
    const ours = check.ok && (await approvalKeyring(dataConfig.dataRootDir, env)).publicKeys.has(check.keyId);
    const sealed = (found as { body?: unknown } | undefined)?.body;
    return checkedPage({ check, ours, ...(check.ok && isProof(sealed) ? { proof: sealed } : {}) });
  });
}
