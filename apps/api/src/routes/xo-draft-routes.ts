/**
 * X1 — XOs written in Studio: drafts an expert edits (knowledge, one decision tree, safety rules, worked examples), previews on
 * sample rows, signs in their own browser, has a reviewer sign, and publishes to the workspace registry. The server never holds a
 * signer's private key: it gives the bytes to sign and checks each signature against the signer's key registered here (X12).
 *
 *   GET    /workspaces/:ws/xo-drafts                          drafts (read)
 *   POST   /workspaces/:ws/xo-drafts                          a new draft, blank or from a starter (author)
 *   GET    /workspaces/:ws/xo-drafts/:id                      the draft, with what it still needs and how its examples fare (read)
 *   PUT    /workspaces/:ws/xo-drafts/:id                      save, guarded by expectedRevision; drops signatures (author)
 *   DELETE /workspaces/:ws/xo-drafts/:id                      (author)
 *   POST   /workspaces/:ws/xo-drafts/:id/preview              run the draft on sample rows (read)
 *   GET    /workspaces/:ws/xo-drafts/:id/signing              what to sign, and who has signed (read)
 *   POST   /workspaces/:ws/xo-drafts/:id/signatures           sign as its author or as a reviewer (author for the author; review for a reviewer)
 *   POST   /workspaces/:ws/xo-drafts/:id/publish              publish to the workspace registry (publish)
 *   PUT    /workspaces/:ws/xo-drafts/:id/adapters/:adapterId  X13: a LoRA adapter for a local model; the file is the body (author)
 *   DELETE /workspaces/:ws/xo-drafts/:id/adapters/:adapterId  X13 (author)
 *
 * K11 — the expert interview that builds a draft's decision:
 *   GET    /workspaces/:ws/xo-drafts/:id/interview            where it stands: the question waiting, the decision so far in words (read)
 *   PUT    /workspaces/:ws/xo-drafts/:id/interview            what the decision answers and what the expert looks at (author)
 *   POST   /workspaces/:ws/xo-drafts/:id/interview/answers    the expert's answer to the case in front of them (author)
 *   POST   /workspaces/:ws/xo-drafts/:id/interview/check      fresh cases to check the decision on, XO's answer kept back (author)
 *   POST   /workspaces/:ws/xo-drafts/:id/interview/apply      the decision, and the answers as examples, into the draft (author)
 */
import { RegistryClient } from '@xo/registry';
import { Ed25519Signer } from '@xo/crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { recordAudit } from '../audit/record.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  workspaceArchivesStore,
  workspacePackageValidator,
  workspaceRegistryStore,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { join } from 'node:path';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { listSigningKeys } from '../capabilities/signing-keys.js';
import { recordPublisher, retainArchive } from '../library/package-meta.js';
import { starterArchive, starterById } from '../library/starters.js';
import {
  DraftStore,
  blankDraft,
  checkDraft,
  draftBundle,
  draftStarter,
  parseDraftContent,
  previewDraft,
  rowsFromCsv,
  signable,
  type DraftContent,
  type DraftSignature,
  type XoDraft,
} from '../authoring/drafts.js';
import {
  InterviewStore,
  answer as answerCase,
  asDecisionTree,
  learnedFrom,
  parseSetup,
  startCheck,
  viewOf,
  withNextQuestion,
  type InterviewState,
} from '../authoring/interview.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const contentOf = (d: XoDraft): DraftContent => ({
  identity: d.identity,
  knowledge: d.knowledge,
  tree: d.tree,
  safety: d.safety,
  examples: d.examples,
});
const didOf = (req: ApiRequest) => req.identity?.creatorDid ?? `did:xo:${callerIdentityId(req)}`;

/** `content`: the draft's content with its weight adapters (X13), which are part of its package id. */
function summary(d: XoDraft, content: DraftContent) {
  const check = checkDraft(content);
  const current = check.packageId === undefined ? [] : d.signatures.filter((s) => s.packageId === check.packageId);
  return {
    draftId: d.draftId,
    revision: d.revision,
    name: d.identity.name,
    version: d.identity.version,
    title: d.identity.title,
    updatedAt: d.updatedAt,
    updatedBy: d.updatedBy,
    ready: check.ready,
    problems: check.problems.length,
    examples: { total: check.examples.length, passing: check.examples.filter((e) => e.passed).length },
    signed: { author: current.some((s) => s.role === 'creator'), reviewer: current.some((s) => s.role === 'reviewer') },
    ...(d.published !== undefined ? { published: d.published } : {}),
  };
}

function detail(d: XoDraft, content: DraftContent) {
  const check = checkDraft(content);
  return {
    draft: { ...d, signatures: d.signatures.filter((s) => s.packageId === check.packageId) },
    check,
    ...(d.published !== undefined ? { published: d.published } : {}),
  };
}

/** A starter's content as a draft to start from: its knowledge, decision, safety rules and benchmark as worked examples. */
function fromStarter(id: string, creatorDid: string): DraftContent {
  const s = starterById(id);
  if (s === undefined) throw new NotFoundError(`there is no starter XO “${id}”`);
  const knowledge = JSON.parse(new TextDecoder().decode(s.files.knowledge)) as { nodes?: Record<string, unknown>[] };
  const safety = JSON.parse(new TextDecoder().decode(s.files.safety)) as { rules?: Record<string, unknown>[] };
  return parseDraftContent({
    identity: {
      name: `${s.name}_own`.slice(0, 64),
      version: '0.1.0',
      title: `${s.title} (your version)`,
      domain: s.domain,
      description: s.description,
      scope: s.scope,
      limitations: s.limitations,
      creatorDid,
      sources: [{ title: `the starter XO “${s.title}” ${s.version}` }, ...s.sources],
    },
    knowledge: (knowledge.nodes ?? []).map((n) => ({ id: n['id'], label: n['label'] ?? n['id'], text: n['text'], source: n['source'] })),
    tree: s.decision,
    safety: (safety.rules ?? [])
      .filter((r) => r['applies_to'] === 'output')
      .map((r) => ({ id: r['id'], when: r['when'], action: r['action'], message: r['message'] ?? r['description'] ?? r['id'] })),
    examples: s.benchmark.map((c) => ({
      id: c.id,
      input: Object.fromEntries(Object.entries(c.input).filter(([, v]) => v !== null)),
      expected: c.expected,
    })),
  });
}

export function registerXoDraftRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const storeOf = (w: WorkspaceRecord) => new DraftStore(join(dataConfig.dataRootDir, w.workspaceId));
  const registryOf = (w: WorkspaceRecord) =>
    new RegistryClient(workspaceRegistryStore(w, dataConfig), { validator: workspacePackageValidator(dataConfig) });
  const base = '/workspaces/:workspaceId/xo-drafts';
  /** X13: the draft's content with its weight adapters, as its package is built. */
  const full = async (w: WorkspaceRecord, d: XoDraft): Promise<DraftContent> => {
    const weights = await storeOf(w).weights(d);
    return weights === undefined ? contentOf(d) : { ...contentOf(d), weights };
  };
  const detailOf = async (w: WorkspaceRecord, d: XoDraft) => detail(d, await full(w, d));

  router.get(base, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see XO drafts' });
    return json(200, { drafts: await Promise.all((await storeOf(w).list()).map(async (d) => summary(d, await full(w, d)))) });
  });

  router.post(base, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'write an XO' });
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const b = body.value ?? {};
    const creatorDid = didOf(req);
    let content: DraftContent;
    const from = b['from'];
    if (isObject(from) && typeof from['starter'] === 'string') content = fromStarter(from['starter'], creatorDid);
    else if (from !== undefined) return bad('"from" is { starter: "<collection>/<name>" }');
    else {
      const title = typeof b['title'] === 'string' ? b['title'].trim() : '';
      if (title === '' || title.length > 120) bad('"title" names the XO (at most 120 characters)');
      const name =
        typeof b['name'] === 'string'
          ? b['name']
          : `${title
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_+|_+$/g, '')
              .replace(/^(?=[^a-z])/, 'xo_')}`.slice(0, 64);
      content = parseDraftContent(blankDraft(name.length >= 3 ? name : `xo_${name}`.padEnd(3, 'x'), title, creatorDid));
    }
    const d = await storeOf(w).create(content, callerIdentityId(req));
    await recordAudit(req, w, dataConfig, {
      event: 'xo_draft.created',
      result: 'succeeded',
      target: { kind: 'xo_draft', id: d.draftId, label: d.identity.name },
      detail: { ...(isObject(from) ? { from: String(from['starter']) } : {}) },
    });
    return json(201, await detailOf(w, d));
  });

  router.get(`${base}/:draftId`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see XO drafts' });
    return json(200, await detailOf(w, await storeOf(w).get(req.params['draftId'] ?? '')));
  });

  router.put(`${base}/:draftId`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'edit an XO' });
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const b = body.value ?? {};
    const expected = b['expectedRevision'];
    if (!Number.isInteger(expected)) bad('"expectedRevision" is the revision you opened');
    const content = parseDraftContent(b);
    const by = callerIdentityId(req);
    const d = await storeOf(w).change(req.params['draftId'] ?? '', expected as number, (cur) => {
      if (content.identity.creatorDid !== cur.identity.creatorDid) bad('who wrote an XO (identity.creatorDid) does not change');
      const same = JSON.stringify(contentOf(cur)) === JSON.stringify(content);
      // new content: the signatures were over the old, and go
      return { ...cur, ...content, updatedAt: new Date().toISOString(), updatedBy: by, signatures: same ? cur.signatures : [] };
    });
    await recordAudit(req, w, dataConfig, {
      event: 'xo_draft.saved',
      result: 'succeeded',
      target: { kind: 'xo_draft', id: d.draftId, label: d.identity.name },
      detail: { revision: d.revision },
    });
    return json(200, await detailOf(w, d));
  });

  router.delete(`${base}/:draftId`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'delete an XO draft' });
    const id = req.params['draftId'] ?? '';
    const d = await storeOf(w).get(id);
    await storeOf(w).remove(id);
    await recordAudit(req, w, dataConfig, {
      event: 'xo_draft.deleted',
      result: 'succeeded',
      target: { kind: 'xo_draft', id, label: d.identity.name },
      detail: {},
    });
    return json(200, { deleted: id });
  });

  router.post(`${base}/:draftId/preview`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'preview an XO draft' });
    const d = await storeOf(w).get(req.params['draftId'] ?? '');
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const b = body.value ?? {};
    // unsaved content may be previewed as it is on screen: nothing is stored
    const content = b['content'] === undefined ? contentOf(d) : parseDraftContent(b['content']);
    const rows =
      typeof b['csv'] === 'string'
        ? rowsFromCsv(content.tree, b['csv'])
        : Array.isArray(b['rows']) && b['rows'].every(isObject)
          ? (b['rows'] as Record<string, unknown>[])
          : bad('give "rows" (a list of facts) or "csv" (a header line naming the facts, then rows)');
    if (rows.length === 0) bad('give at least one row');
    const results = previewDraft(content, rows);
    return json(200, {
      rows: results,
      summary: {
        rows: results.length,
        decided: results.filter((r) => r.ok).length,
        blocked: results.filter((r) => (r.blocked?.length ?? 0) > 0).length,
        outcomes: Object.fromEntries(
          [...new Set(results.filter((r) => r.ok).map((r) => r.outcome!))].map((o) => [o, results.filter((r) => r.outcome === o).length]),
        ),
      },
    });
  });

  router.get(`${base}/:draftId/signing`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see who signed an XO draft' });
    const d = await storeOf(w).get(req.params['draftId'] ?? '');
    const check = checkDraft(await full(w, d));
    const me = didOf(req);
    const now = new Date().toISOString();
    const mine = (await listSigningKeys(w, dataConfig)).filter((k) => k.signerDid === me && k.status === 'active');
    if (!check.ready)
      return json(200, {
        ready: false,
        problems: check.problems,
        signatures: [],
        you: { signerDid: me, keys: mine.length, inForce: mine.some((k) => k.notBefore <= now) },
      });
    const s = signable(await full(w, d));
    return json(200, {
      ready: true,
      packageId: s.packageId,
      signable: Buffer.from(s.bytes).toString('base64'),
      author: d.identity.creatorDid,
      signatures: d.signatures.filter((x) => x.packageId === s.packageId).map(({ signature: _s, ...rest }) => rest),
      you: {
        signerDid: me,
        keys: mine.length,
        inForce: mine.some((k) => k.notBefore <= now),
        canSignAs: [...(me === d.identity.creatorDid ? ['creator'] : ['reviewer'])],
      },
    });
  });

  router.post(`${base}/:draftId/signatures`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    // an author signs what they write, a reviewer what they review: someone who is neither is refused before anything else
    if (!(await hasPermission(req, w, 'author'))) await requirePermission(req, w, 'review', dataConfig, { action: 'sign an XO' });
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const b = body.value ?? {};
    const role = b['role'];
    if (role !== 'creator' && role !== 'reviewer') return bad('"role" is creator (its author) or reviewer');
    await requirePermission(req, w, role === 'creator' ? 'author' : 'review', dataConfig, {
      action: role === 'creator' ? 'sign an XO as its author' : 'sign an XO as its reviewer',
    });
    const signature = b['signature'];
    if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{80,100}={0,2}$/.test(signature))
      bad('"signature" is an Ed25519 signature, base64');
    const id = req.params['draftId'] ?? '';
    const me = didOf(req);
    const by = callerIdentityId(req);
    const d = await storeOf(w).get(id);
    const check = checkDraft(await full(w, d));
    if (!check.ready || check.packageId === undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `the draft is not ready to sign: ${check.problems[0]?.message ?? 'it does not build'}`,
      );
    if (b['packageId'] !== check.packageId)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the draft changed since you opened it to sign: sign the current version');
    if (role === 'creator' && me !== d.identity.creatorDid)
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'only its author signs an XO as its author');
    if (role === 'reviewer' && me === d.identity.creatorDid)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a second person reviews an XO: its author cannot sign as its reviewer');
    // the signature must verify under one of the signer's keys registered here and in force now
    const s = signable(await full(w, d));
    const now = new Date().toISOString();
    const keys = (await listSigningKeys(w, dataConfig)).filter((k) => k.signerDid === me && k.status === 'active' && k.notBefore <= now);
    if (keys.length === 0)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'register your signing key first (Settings → Trust and signing, or on this screen)');
    const verifier = new Ed25519Signer();
    const verified = keys.some((k) => {
      try {
        return verifier.verify(s.bytes, signature as string, k.publicKeyPem);
      } catch {
        return false;
      }
    });
    if (!verified) throw new XoError(ErrorCode.CRYPTO_SIGNATURE_INVALID, 'the signature does not verify under your registered key');
    const entry: DraftSignature = { signerDid: me, role, signature: signature as string, packageId: s.packageId, by, at: now };
    // guarded by the revision read above: content saved in between is new content, and this signature is not over it
    const saved = await storeOf(w).change(id, d.revision, (cur) => ({
      ...cur,
      signatures: [...cur.signatures.filter((x) => x.packageId === s.packageId && x.role !== role), entry],
    }));
    await recordAudit(req, w, dataConfig, {
      event: 'xo_draft.signed',
      result: 'succeeded',
      target: { kind: 'xo_draft', id, label: saved.identity.name },
      detail: { role, signer: me, packageId: s.packageId },
    });
    return json(200, await detailOf(w, saved));
  });

  // ---- X13: weight adapters for local models

  const adapterInput = (req: ApiRequest) => {
    const q = req.query;
    const num = (k: string): number | undefined => {
      const v = q.get(k);
      if (v === null || v.trim() === '') return undefined;
      const n = Number(v);
      if (!Number.isFinite(n)) bad(`"${k}" is a number`);
      return n;
    };
    const expected = num('expectedRevision');
    if (expected === undefined || !Number.isInteger(expected)) bad('"expectedRevision" is the revision you opened');
    const baseModel = q.get('baseModel') ?? '';
    const architecture = q.get('architecture') ?? '';
    const rank = num('rank');
    const alpha = num('alpha');
    const description = q.get('description') ?? undefined;
    return {
      expected: expected as number,
      input: {
        adapterId: req.params['adapterId'] ?? '',
        baseModel,
        architecture,
        ...(rank !== undefined ? { rank } : {}),
        ...(alpha !== undefined ? { alpha } : {}),
        ...(description !== undefined ? { description } : {}),
      },
    };
  };

  // the adapter file is the body (safetensors or GGUF); what it is for is in the query
  router.put(`${base}/:draftId/adapters/:adapterId`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'add a weight adapter to an XO' });
    const { expected, input } = adapterInput(req);
    const bytes = new Uint8Array(await req.rawBody());
    const id = req.params['draftId'] ?? '';
    const d = await storeOf(w).putAdapter(id, expected, input, bytes, callerIdentityId(req));
    const added = d.adapters?.find((a) => a.id === input.adapterId);
    await recordAudit(req, w, dataConfig, {
      event: 'xo_draft.adapter_added',
      result: 'succeeded',
      target: { kind: 'xo_draft', id, label: d.identity.name },
      detail: {
        adapter: input.adapterId,
        baseModel: added?.baseModel ?? input.baseModel,
        format: added?.format ?? null,
        sha256: added?.sha256 ?? null,
        bytes: bytes.byteLength,
      },
    });
    return json(200, await detailOf(w, d));
  });

  router.delete(`${base}/:draftId/adapters/:adapterId`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'remove a weight adapter from an XO' });
    const raw = req.query.get('expectedRevision');
    const expected = raw === null ? Number.NaN : Number(raw);
    if (!Number.isInteger(expected)) bad('"expectedRevision" is the revision you opened');
    const id = req.params['draftId'] ?? '';
    const adapterId = req.params['adapterId'] ?? '';
    const d = await storeOf(w).removeAdapter(id, expected, adapterId, callerIdentityId(req));
    await recordAudit(req, w, dataConfig, {
      event: 'xo_draft.adapter_removed',
      result: 'succeeded',
      target: { kind: 'xo_draft', id, label: d.identity.name },
      detail: { adapter: adapterId },
    });
    return json(200, await detailOf(w, d));
  });

  // ---- K11: the expert interview
  const interviewsOf = (w: WorkspaceRecord) => new InterviewStore(join(dataConfig.dataRootDir, w.workspaceId));

  router.get(`${base}/:draftId/interview`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see an expert interview' });
    const id = req.params['draftId'] ?? '';
    await storeOf(w).get(id);
    const s = await interviewsOf(w).get(id);
    return json(200, s === undefined ? { started: false } : { started: true, ...viewOf(s) });
  });

  router.put(`${base}/:draftId/interview`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'run an expert interview' });
    const id = req.params['draftId'] ?? '';
    await storeOf(w).get(id);
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const b = body.value ?? {};
    const setup = parseSetup(b);
    const restart = b['restart'] === true;
    const expected = b['expectedRevision'];
    if (expected !== undefined && !Number.isInteger(expected)) bad('"expectedRevision" is the revision you opened');
    const now = new Date().toISOString();
    const s = await interviewsOf(w).change(id, expected as number | undefined, (cur) => {
      const same = cur !== undefined && JSON.stringify([cur.outcomes, cur.facts]) === JSON.stringify([setup.outcomes, setup.facts]);
      const answered = (cur?.cases ?? []).some((c) => c.answer !== undefined);
      if (cur !== undefined && !same && answered && !restart)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          'the expert has answered cases about the facts as they were: start again (restart) to change what they look at',
        );
      const base: Omit<InterviewState, 'revision'> =
        cur === undefined || (!same && restart) || (!same && !answered)
          ? { draftId: id, startedAt: now, startedBy: callerIdentityId(req), ...setup, cases: [], answeringSeconds: 0 }
          : { ...cur, question: setup.question };
      return withNextQuestion(base as InterviewState);
    });
    if (s.revision === 1 || restart)
      await recordAudit(req, w, dataConfig, {
        event: 'xo_interview.started',
        result: 'succeeded',
        target: { kind: 'xo_draft', id },
        detail: { outcomes: s.outcomes.length, facts: s.facts.length },
      });
    return json(200, { started: true, ...viewOf(s) });
  });

  router.post(`${base}/:draftId/interview/answers`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'answer an expert interview' });
    const id = req.params['draftId'] ?? '';
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const b = body.value ?? {};
    if (typeof b['caseId'] !== 'string' || typeof b['answer'] !== 'string') bad('give { caseId, answer }: an outcome, or skip');
    const now = new Date();
    const s = await interviewsOf(w).change(id, undefined, (cur) => {
      if (cur === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'start the interview first');
      const last = [...cur.cases].reverse().find((c) => c.answeredAt !== undefined)?.answeredAt ?? cur.startedAt;
      return withNextQuestion(answerCase(cur, b['caseId'] as string, b['answer'] as string, now, last));
    });
    return json(200, { started: true, ...viewOf(s) });
  });

  router.post(`${base}/:draftId/interview/check`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'check an interview’s decision' });
    const id = req.params['draftId'] ?? '';
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const count = (body.value ?? {})['count'] ?? 50;
    if (!Number.isInteger(count)) bad('"count" is how many fresh cases to check on');
    const s = await interviewsOf(w).change(id, undefined, (cur) => {
      if (cur === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'start the interview first');
      return startCheck(cur, count as number);
    });
    return json(200, { started: true, ...viewOf(s) });
  });

  router.post(`${base}/:draftId/interview/apply`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'use an interview’s decision' });
    const id = req.params['draftId'] ?? '';
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const expected = (body.value ?? {})['expectedRevision'];
    if (!Number.isInteger(expected)) bad('"expectedRevision" is the draft revision you opened');
    const s = await interviewsOf(w).get(id);
    const learned = s === undefined ? undefined : learnedFrom(s);
    if (s === undefined || learned === undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'answer some cases first: there is no decision yet');
    const view = viewOf(s);
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const d = await storeOf(w).change(id, expected as number, (cur) => {
      const tree = asDecisionTree(s, learned, cur.tree.id);
      const examples = s.cases
        .filter((c) => c.answer !== undefined && c.answer !== 'skip')
        .slice(0, 500)
        .map((c) => ({
          id: `I${c.caseId}`.replace(/[^A-Za-z0-9_-]/g, '_'),
          input: c.facts,
          expected: c.answer!,
          explanation: `the expert’s answer in the interview (${c.phase === 'check' ? 'a check case' : 'a learning case'})`,
        }));
      const agreement = view.check?.agreement;
      const note = {
        id: 'INTERVIEW',
        label: 'The expert interview',
        text: `${s.question} Built from ${view.progress.answered} answers given in an interview${agreement !== null && agreement !== undefined ? `; on ${view.check!.answered} fresh cases it agreed with the expert on ${view.check!.agreed}` : ''}.`,
        source: `an interview in XO Studio, ${s.startedAt.slice(0, 10)}`,
      };
      return {
        ...cur,
        tree,
        knowledge: [...cur.knowledge.filter((k) => k.id !== 'INTERVIEW'), note],
        examples: [...cur.examples.filter((x) => !/^I[qc]\d+$/.test(x.id)), ...examples],
        updatedAt: at,
        updatedBy: by,
        signatures: [],
      };
    });
    await recordAudit(req, w, dataConfig, {
      event: 'xo_interview.applied',
      result: 'succeeded',
      target: { kind: 'xo_draft', id, label: d.identity.name },
      detail: {
        answers: view.progress.answered,
        checks: view.tree?.checks ?? 0,
        ...(view.check !== undefined ? { checkedOn: view.check.answered, agreed: view.check.agreed } : {}),
      },
    });
    return json(200, await detailOf(w, d));
  });

  router.post(`${base}/:draftId/publish`, async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'publish', dataConfig, { action: 'publish an XO' });
    const id = req.params['draftId'] ?? '';
    const d = await storeOf(w).get(id);
    const content = await full(w, d);
    const check = checkDraft(content);
    if (!check.ready || check.packageId === undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `the draft is not ready to publish: ${check.problems[0]?.message ?? 'it does not build'}`,
      );
    const signatures = d.signatures.filter((s) => s.packageId === check.packageId);
    const settings = await new FsSettingsStore(workspaceStateStore(w, dataConfig), w.workspaceId).get();
    if (settings.trust.requireSignedPackages && !signatures.some((s) => s.role === 'creator'))
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this workspace takes only signed XOs: sign it as its author first');
    if (
      settings.trust.requireAuthorAndReviewer &&
      !(signatures.some((s) => s.role === 'creator') && signatures.some((s) => s.role === 'reviewer'))
    )
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'this workspace installs only XOs signed by their author and a reviewer: both sign first',
      );
    const registry = registryOf(w);
    // one name and version is one content: a change is a new version
    const clash = (await registry.listByCreator(d.identity.creatorDid)).find(
      (r) => r.manifest.name === d.identity.name && r.manifest.version === d.identity.version && r.id !== check.packageId,
    );
    if (clash !== undefined)
      throw new XoError(
        ErrorCode.ALREADY_EXISTS,
        `${d.identity.name} ${d.identity.version} is already published with other content: raise the version`,
      );
    const bundle = draftBundle(content, signatures);
    const packageId = bundle.manifest.merkleRoot as string;
    const existing = await registry.get(packageId);
    let record;
    if (existing.ok) record = existing.value;
    else {
      const published = await registry.publish(bundle);
      if (!published.ok) {
        if (published.error.code === ErrorCode.REGISTRY_PACKAGE_UNVERIFIED && /signature|trust/i.test(published.error.message))
          throw new XoError(
            ErrorCode.PRECONDITION_FAILED,
            `this server accepts only XOs signed by a publisher it trusts (${published.error.message})`,
          );
        throw published.error;
      }
      record = published.value;
      await retainArchive(workspaceArchivesStore(w, dataConfig), packageId, await starterArchive(draftStarter(content, signatures)));
      await recordPublisher(workspaceStateStore(w, dataConfig), w.workspaceId, packageId, callerIdentityId(req));
      await recordAudit(req, w, dataConfig, {
        event: 'xo.published',
        result: 'succeeded',
        target: { kind: 'xo', id: packageId, label: `${d.identity.name}@${d.identity.version}` },
        detail: {
          draft: id,
          signedByAuthor: signatures.some((s) => s.role === 'creator'),
          signedByReviewer: signatures.some((s) => s.role === 'reviewer'),
        },
      });
    }
    const at = new Date().toISOString();
    const saved = await storeOf(w).change(id, undefined, (cur) => ({
      ...cur,
      published: { packageId, version: cur.identity.version, at, by: callerIdentityId(req) },
    }));
    return json(existing.ok ? 200 : 201, { package: record, alreadyInRegistry: existing.ok, ...(await detailOf(w, saved)) });
  });
}
