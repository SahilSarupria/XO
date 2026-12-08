/**
 * ADR 0088 — the lifecycle of a workflow extension over HTTP: drafts and their stages, publishing immutable versions, pause, resume,
 * archive and restore, owners and editors, dependencies, duplicates and templates, and the run history with retry and cancel.
 *
 * Permissions: reading needs `read`; changing a draft needs `author` and being its owner, an editor or a manager; approving needs
 * `review`; publishing, pausing, resuming and rolling back need `publish`; archiving and restoring need `publish` and being the owner,
 * or `manage`; changing the owner and editors needs `manage` or being the owner. Every change is audited with ids and counts.
 */
import { randomBytes } from 'node:crypto';
import { availablePatterns, extensionStore, withExtensionLock, type ExtensionRecord } from '../extensions/extensions.js';
import {
  activeRunOf,
  approved,
  archived,
  dependenciesOf,
  discardDraft,
  editDraft,
  lifecycleOf,
  lifecycleView,
  mayEdit,
  needsOf,
  newTemplateId,
  paused,
  published,
  recoveredRuns,
  requestCancel,
  restored,
  resumed,
  runJournal,
  shadowCompare,
  shadowed,
  stateOf,
  templateStore,
  trackedRun,
  validated,
  withPeople,
  type Lifecycle,
} from '../extensions/lifecycle.js';
import { checkBlueprint, digestOf, type Blueprint } from '@xo/blueprints';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import type { AuditEventType } from '../audit/audit-entry.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { newLedgerId } from '../ledgers/store.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceRecord, type WorkspaceStore } from '../workspace/workspace.js';
import { roleAllows } from '../workspace/permissions.js';
import { documentFieldsStore } from './document-field-routes.js';
import { ledgerStore } from './ledger-routes.js';
import { runCounts, runExtension } from './composition-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function registerLifecycleRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (b.value === undefined || b.value === null) return {};
    if (!isObj(b.value)) bad('the body must be an object');
    return b.value as Record<string, unknown>;
  };
  const extensionOf = async (w: WorkspaceRecord, id: string): Promise<ExtensionRecord> => {
    const e = await extensionStore(w, dataConfig).get(id);
    if (e === undefined) throw new NotFoundError('no such extension');
    return e;
  };
  const save = async (e: ExtensionRecord, l: Lifecycle, w: WorkspaceRecord, patch: Partial<ExtensionRecord> = {}) => {
    const next: ExtensionRecord = { ...e, ...patch, lifecycle: l };
    await extensionStore(w, dataConfig).put(next);
    return next;
  };
  const view = (e: ExtensionRecord) => ({ extensionId: e.extensionId, name: e.name, lifecycle: lifecycleView(lifecycleOf(e)) });
  const audited = (
    req: ApiRequest,
    w: WorkspaceRecord,
    event: AuditEventType,
    id: string,
    detail: Record<string, string | number | boolean> = {},
  ) => recordAudit(req, w, dataConfig, { event, result: 'succeeded', target: { kind: 'extension', id }, detail });

  /** A change to the design: `author`, and the owner, an editor or a manager. */
  const editor = async (req: ApiRequest, w: WorkspaceRecord, action: string): Promise<ExtensionRecord> => {
    const id = req.params['extensionId'] ?? '';
    // the permission is checked before the workflow is looked up, so a caller without it learns nothing about what exists
    await requirePermission(req, w, 'author', dataConfig, { action, target: { kind: 'extension', id } });
    const e = await extensionOf(w, id);
    if (!mayEdit(lifecycleOf(e), { identityId: callerIdentityId(req), workspace: w }))
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, "only this workflow's owner, its editors or a manager may change it");
    return e;
  };
  /** The owner with `publish`, or a manager. */
  const ownerOrManager = async (req: ApiRequest, w: WorkspaceRecord, action: string) => {
    const id = callerIdentityId(req);
    const extensionId = req.params['extensionId'] ?? '';
    const role = roleOf(w, id);
    if (role !== undefined && roleAllows(role, 'manage')) return;
    await requirePermission(req, w, 'publish', dataConfig, { action, target: { kind: 'extension', id: extensionId } });
    if (lifecycleOf(await extensionOf(w, extensionId)).owner !== id)
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, "only this workflow's owner or a manager may do this");
  };

  const route = (method: 'get' | 'post' | 'put' | 'delete', path: string, fn: (req: ApiRequest, w: WorkspaceRecord) => Promise<unknown>) =>
    router[method](path, async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      const out = await fn(req, w);
      return isObj(out) && typeof out['__status'] === 'number'
        ? json(out['__status'] as number, out['body'])
        : json(200, out as Record<string, unknown>);
    });
  const P = '/workspaces/:workspaceId/extensions/:extensionId';

  // ---- reading
  route('get', `${P}/lifecycle`, async (req, w) => {
    await requirePermission(req, w, 'read', dataConfig);
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const l = lifecycleOf(e);
    const reviewer = roleOf(w, callerIdentityId(req));
    return {
      ...view(e),
      history: l.history.slice(-50),
      running: activeRunOf(e.extensionId) ?? null,
      can: {
        edit: mayEdit(l, { identityId: callerIdentityId(req), workspace: w }) && reviewer !== undefined && roleAllows(reviewer, 'author'),
        review: reviewer !== undefined && roleAllows(reviewer, 'review'),
        publish: reviewer !== undefined && roleAllows(reviewer, 'publish'),
        manage: reviewer !== undefined && roleAllows(reviewer, 'manage'),
      },
    };
  });

  route('get', `${P}/versions`, async (req, w) => {
    await requirePermission(req, w, 'read', dataConfig);
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const l = lifecycleOf(e);
    return {
      liveVersion: l.liveVersion ?? null,
      versions: l.versions.map(({ blueprint, ...v }) => ({ ...v, goal: blueprint.goal, schemas: blueprint.schemas.map((s) => s.id) })),
    };
  });

  route('get', `${P}/dependencies`, async (req, w) => {
    await requirePermission(req, w, 'read', dataConfig);
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const schemas = documentFieldsStore(w, dataConfig);
    const ledgers = ledgerStore(w, dataConfig);
    const which = req.query.get('of') === 'draft' ? lifecycleOf(e).draft?.blueprint : undefined;
    return {
      dependencies: await dependenciesOf(
        w,
        dataConfig,
        e,
        async (id) => (await schemas.schemaVersions(id)).length > 0,
        async (id) => (await ledgers.get(id)) !== undefined,
        which ?? e.blueprint,
      ),
    };
  });

  // ---- the draft
  route('put', `${P}/draft`, async (req, w) => {
    const e = await editor(req, w, 'edit a workflow draft');
    const b = await body(req);
    for (const k of ['name', 'goal', 'note']) if (b[k] !== undefined && typeof b[k] !== 'string') bad(`"${k}" is text`);
    const l = editDraft(lifecycleOf(e), callerIdentityId(req), {
      ...(typeof b['name'] === 'string' ? { name: b['name'] } : {}),
      ...(typeof b['goal'] === 'string' ? { goal: b['goal'] } : {}),
      ...(typeof b['note'] === 'string' ? { note: b['note'] } : {}),
      ...(b['blueprint'] !== undefined ? { blueprint: b['blueprint'] } : {}),
    });
    const next = await save(e, l, w);
    await audited(req, w, 'extension.draft.edited', e.extensionId, { designChanged: b['blueprint'] !== undefined });
    return view(next);
  });

  route('delete', `${P}/draft`, async (req, w) => {
    const e = await editor(req, w, 'discard a workflow draft');
    const next = await save(e, discardDraft(lifecycleOf(e), callerIdentityId(req)), w);
    await audited(req, w, 'extension.draft.discarded', e.extensionId);
    return view(next);
  });

  route('post', `${P}/draft/validate`, async (req, w) => {
    const e = await editor(req, w, 'validate a workflow draft');
    const l = lifecycleOf(e);
    const d = l.draft ?? bad('there is no draft');
    const r = validated(l, callerIdentityId(req), needsOf(d.blueprint));
    const next = await save(e, r.lifecycle, w);
    await audited(req, w, 'extension.draft.validated', e.extensionId, {
      passed: r.passed,
      problems: (r.lifecycle.draft?.checks?.problems.length ?? 0) + (r.lifecycle.draft?.checks?.missing.length ?? 0),
    });
    return { ...view(next), passed: r.passed };
  });

  route('post', `${P}/draft/shadow`, async (req, w) => {
    const e = await editor(req, w, 'run a workflow draft in shadow');
    const l = lifecycleOf(e);
    const d = l.draft ?? bad('there is no draft');
    const live = l.versions.find((v) => v.version === l.liveVersion)?.blueprint;
    const report = await shadowCompare(w, dataConfig, d.blueprint, live);
    const next = await save(e, shadowed(l, callerIdentityId(req), report), w);
    await audited(req, w, 'extension.draft.shadowed', e.extensionId, {
      documents: report.documents,
      same: report.same,
      different: report.different.length,
    });
    return view(next);
  });

  route('post', `${P}/draft/approve`, async (req, w) => {
    await requirePermission(req, w, 'review', dataConfig, {
      action: 'approve a workflow draft',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
    });
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const next = await save(e, approved(lifecycleOf(e), callerIdentityId(req), w), w);
    await audited(req, w, 'extension.draft.approved', e.extensionId, { self: next.lifecycle?.draft?.approval?.self === true });
    return view(next);
  });

  /** Publishing installs what the version reads and changes the live design. It waits for a run in progress: that run finishes on its own version. */
  const publish = async (req: ApiRequest, w: WorkspaceRecord, id: string, from?: number) =>
    withExtensionLock(id, async () => {
      const e = await extensionOf(w, id);
      const by = callerIdentityId(req);
      const { lifecycle, version } = published(lifecycleOf(e), by, from);
      const bp = version.blueprint;
      const schemas = documentFieldsStore(w, dataConfig);
      for (const s of bp.schemas) {
        const versions = await schemas.schemaVersions(s.id);
        const last = versions.at(-1);
        const { version: _v, ...content } = s;
        if (last !== undefined) {
          const { version: _lv, ...lastContent } = last;
          if (JSON.stringify(lastContent) === JSON.stringify(content)) continue;
        }
        await schemas.putSchema({ ...s, version: (last?.version ?? 0) + 1 });
      }
      const ledgers = ledgerStore(w, dataConfig);
      const ledger = await ledgers.get(e.ledgerId);
      const def = {
        name: bp.ledger.name,
        policy: bp.ledger.policy,
        intake: bp.ledger.intake,
        ...(bp.ledger.followUp !== undefined ? { followUp: bp.ledger.followUp } : {}),
      };
      if (ledger === undefined) await ledgers.create({ ledgerId: e.ledgerId, ...def, createdAt: new Date().toISOString(), createdBy: by });
      else {
        const { followUp: _f, ...kept } = ledger;
        await ledgers.update({ ...kept, ...def });
      }
      const next = await save(e, lifecycle, w, { name: version.name, digest: version.digest, blueprint: bp });
      await audited(req, w, from !== undefined ? 'extension.version.restored' : 'extension.version.published', id, {
        version: version.version,
        selfApproved: version.selfApproved,
        ...(from !== undefined ? { from } : {}),
      });
      return { ...view(next), version: version.version };
    });

  route('post', `${P}/draft/publish`, async (req, w) => {
    await requirePermission(req, w, 'publish', dataConfig, {
      action: 'publish a workflow version',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
    });
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    return publish(req, w, e.extensionId);
  });

  route('post', `${P}/versions/:version/restore`, async (req, w) => {
    await requirePermission(req, w, 'publish', dataConfig, {
      action: 'publish an earlier workflow version',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
    });
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const n = Number(req.params['version']);
    if (!Number.isInteger(n) || n < 1) bad('the version is a whole number');
    return publish(req, w, e.extensionId, n);
  });

  // ---- state
  const stateChange = (action: 'pause' | 'resume' | 'archive' | 'restore', apply: (l: Lifecycle, by: string) => Lifecycle) =>
    route('post', `${P}/${action}`, async (req, w) => {
      const id = req.params['extensionId'] ?? '';
      if (action === 'archive' || action === 'restore') await ownerOrManager(req, w, `${action} a workflow`);
      else await requirePermission(req, w, 'publish', dataConfig, { action: `${action} a workflow`, target: { kind: 'extension', id } });
      // a run in progress finishes first: pausing or archiving never cuts one off half way
      return withExtensionLock(id, async () => {
        const e = await extensionOf(w, id);
        const before = stateOf(lifecycleOf(e));
        const next = await save(e, apply(lifecycleOf(e), callerIdentityId(req)), w);
        await audited(req, w, `extension.${action}d` as AuditEventType, id, {
          from: before,
          to: stateOf(lifecycleOf(next)),
        });
        return view(next);
      });
    });
  stateChange('pause', paused);
  stateChange('resume', resumed);
  stateChange('archive', archived);
  stateChange('restore', restored);

  route('put', `${P}/people`, async (req, w) => {
    await requirePermission(req, w, 'author', dataConfig, {
      action: 'change who owns and edits a workflow',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
    });
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const id = callerIdentityId(req);
    const role = roleOf(w, id);
    if (!(role !== undefined && roleAllows(role, 'manage')) && lifecycleOf(e).owner !== id)
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, "only this workflow's owner or a manager may change who owns and edits it");
    const b = await body(req);
    const next = await save(e, withPeople(lifecycleOf(e), id, w, { owner: b['owner'], editors: b['editors'] }), w);
    await audited(req, w, 'extension.people.changed', e.extensionId, { editors: next.lifecycle?.editors.length ?? 0 });
    return view(next);
  });

  // ---- runs
  route('get', `${P}/runs`, async (req, w) => {
    await requirePermission(req, w, 'read', dataConfig);
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const runs = await recoveredRuns(runJournal(w, dataConfig), e.extensionId);
    return { runs: runs.slice(-100).reverse(), running: activeRunOf(e.extensionId) ?? null };
  });

  route('post', `${P}/runs/:runId/cancel`, async (req, w) => {
    await requirePermission(req, w, 'author', dataConfig, {
      action: 'cancel a workflow run',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
    });
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const runId = req.params['runId'] ?? '';
    const runs = await runJournal(w, dataConfig).list(e.extensionId);
    if (!runs.some((r) => r.runId === runId)) throw new NotFoundError('no such run');
    if (!requestCancel(runId)) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this run is not in progress');
    await audited(req, w, 'extension.run.cancel_requested', e.extensionId, { runId });
    return { __status: 202, body: { runId, status: 'cancelling' } };
  });

  route('post', `${P}/runs/:runId/retry`, async (req, w) => {
    const id = req.params['extensionId'] ?? '';
    await requirePermission(req, w, 'author', dataConfig, { action: 'run a workflow extension', target: { kind: 'extension', id } });
    const e = await extensionOf(w, id);
    const journal = runJournal(w, dataConfig);
    const runs = await recoveredRuns(journal, id);
    const before =
      runs.find((r) => r.runId === req.params['runId']) ??
      (() => {
        throw new NotFoundError('no such run');
      })();
    if (before.status === 'running' || before.status === 'succeeded')
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'only a failed, cancelled or interrupted run can be run again');
    // a run reads only documents not yet processed, so running again continues where the earlier one stopped
    const { run, result } = await trackedRun(
      journal,
      e,
      { trigger: 'retry', by: callerIdentityId(req), asOf: before.asOf, retryOf: before.runId },
      (shouldStop) =>
        runExtension(
          { workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}), by: callerIdentityId(req), shouldStop },
          id,
          before.asOf,
        ),
      runCounts,
    );
    await audited(req, w, 'extension.ran', id, { runId: run.runId, retryOf: before.runId, version: run.version, read: result.read });
    return { run };
  });

  // ---- duplicates and templates
  /** A new, unpublished workflow from a design: its own ledger, a draft to check, nothing run. */
  const fromDesign = async (
    w: WorkspaceRecord,
    by: string,
    bp: Blueprint,
    name: string,
    origin: NonNullable<Lifecycle['origin']>,
  ): Promise<ExtensionRecord> => {
    const { proven: _p, ...clean } = { ...bp, name };
    const ledgerId = newLedgerId();
    await ledgerStore(w, dataConfig).create({
      ledgerId,
      name: clean.ledger.name,
      policy: clean.ledger.policy,
      intake: clean.ledger.intake,
      ...(clean.ledger.followUp !== undefined ? { followUp: clean.ledger.followUp } : {}),
      createdAt: new Date().toISOString(),
      createdBy: by,
    });
    const at = new Date().toISOString();
    const digest = digestOf(clean);
    const e: ExtensionRecord = {
      extensionId: `ext_${randomBytes(10).toString('hex')}`,
      name,
      digest,
      blueprint: clean,
      ledgerId,
      approvedBy: by,
      approvedAt: at,
      processed: [],
      unrouted: [],
      lifecycle: {
        state: 'unpublished',
        owner: by,
        editors: [],
        versions: [],
        draft: { blueprint: clean, digest, stage: 'draft', editedBy: by, editedAt: at },
        history: [{ at, by, action: origin.kind === 'duplicate' ? 'duplicated' : 'created_from_template', from: 'draft', to: 'draft' }],
        origin,
      },
    };
    await extensionStore(w, dataConfig).put(e);
    return e;
  };
  const nameIn = (b: Record<string, unknown>, fallback: string) => {
    const n = b['name'] === undefined ? fallback : b['name'];
    if (typeof n !== 'string' || n.trim() === '' || n.length > 120) bad('"name" is 1 to 120 characters');
    return (n as string).trim();
  };

  route('post', `${P}/duplicate`, async (req, w) => {
    await requirePermission(req, w, 'author', dataConfig, {
      action: 'duplicate a workflow',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
    });
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const l = lifecycleOf(e);
    const b = await body(req);
    const source =
      b['of'] === 'draft' && l.draft !== undefined
        ? l.draft.blueprint
        : (l.versions.find((v) => v.version === l.liveVersion)?.blueprint ?? e.blueprint);
    const copy = await fromDesign(w, callerIdentityId(req), source, nameIn(b, `${e.name} (copy)`), {
      kind: 'duplicate',
      from: e.extensionId,
      ...(l.liveVersion !== undefined ? { version: l.liveVersion } : {}),
    });
    await audited(req, w, 'extension.duplicated', copy.extensionId, { from: e.extensionId });
    return { __status: 201, body: view(copy) };
  });

  route('post', `${P}/template`, async (req, w) => {
    await requirePermission(req, w, 'author', dataConfig, {
      action: 'save a workflow as a template',
      target: { kind: 'extension', id: req.params['extensionId'] ?? '' },
    });
    const e = await extensionOf(w, req.params['extensionId'] ?? '');
    const b = await body(req);
    if (b['description'] !== undefined && (typeof b['description'] !== 'string' || b['description'].length > 500))
      bad('"description" is at most 500 characters');
    const l = lifecycleOf(e);
    const live = l.versions.find((v) => v.version === l.liveVersion);
    const { proven: _p, ...bp } = live?.blueprint ?? l.draft?.blueprint ?? e.blueprint;
    const t = {
      templateId: newTemplateId(),
      name: nameIn(b, e.name),
      ...(typeof b['description'] === 'string' && b['description'].trim() !== '' ? { description: b['description'].trim() } : {}),
      blueprint: bp,
      from: { extensionId: e.extensionId, ...(live !== undefined ? { version: live.version } : {}) },
      createdBy: callerIdentityId(req),
      createdAt: new Date().toISOString(),
    };
    await templateStore(w, dataConfig).put(t);
    await recordAudit(req, w, dataConfig, {
      event: 'extension.template.saved',
      result: 'succeeded',
      target: { kind: 'template', id: t.templateId },
      detail: { from: e.extensionId },
    });
    const { blueprint: _b, ...out } = t;
    return { __status: 201, body: { template: { ...out, goal: bp.goal, builtIn: false } } };
  });

  route('get', '/workspaces/:workspaceId/extension-templates', async (req, w) => {
    await requirePermission(req, w, 'read', dataConfig);
    const own = (await templateStore(w, dataConfig).list()).map(({ blueprint, ...t }) => ({ ...t, goal: blueprint.goal, builtIn: false }));
    // the instance's proven patterns are templates too; the workspace's own saved patterns are its approved designs, not offered here
    const packs = (await availablePatterns(w, dataConfig)).map((b) => ({
      templateId: `pack:${b.id}`,
      name: b.name,
      goal: b.goal,
      builtIn: true,
      ...(b.proven !== undefined ? { proven: b.proven } : {}),
    }));
    const seen = new Set<string>();
    return {
      templates: [...own, ...packs.filter((p) => (seen.has(p.templateId) ? false : (seen.add(p.templateId), true)))],
    };
  });

  route('post', '/workspaces/:workspaceId/extension-templates/:templateId/use', async (req, w) => {
    await requirePermission(req, w, 'author', dataConfig, { action: 'create a workflow from a template' });
    const tid = req.params['templateId'] ?? '';
    let bp: Blueprint | undefined;
    let fallback = '';
    if (tid.startsWith('pack:')) {
      bp = (await availablePatterns(w, dataConfig)).find((b) => `pack:${b.id}` === tid);
      fallback = bp?.name ?? '';
    } else {
      const t = await templateStore(w, dataConfig).get(tid);
      bp = t?.blueprint;
      fallback = t?.name ?? '';
    }
    if (bp === undefined) throw new NotFoundError('no such template');
    if (checkBlueprint(bp).length > 0) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this template no longer passes the checks');
    const b = await body(req);
    const e = await fromDesign(w, callerIdentityId(req), bp, nameIn(b, fallback), { kind: 'template', from: tid });
    await audited(req, w, 'extension.created_from_template', e.extensionId, { template: tid });
    return { __status: 201, body: view(e) };
  });

  route('delete', '/workspaces/:workspaceId/extension-templates/:templateId', async (req, w) => {
    await requirePermission(req, w, 'author', dataConfig, { action: 'delete a template' });
    const t = await templateStore(w, dataConfig).get(req.params['templateId'] ?? '');
    if (t === undefined) throw new NotFoundError('no such template');
    const role = roleOf(w, callerIdentityId(req));
    if (t.createdBy !== callerIdentityId(req) && !(role !== undefined && roleAllows(role, 'manage')))
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'only who saved a template, or a manager, may delete it');
    await templateStore(w, dataConfig).remove(t.templateId);
    await recordAudit(req, w, dataConfig, {
      event: 'extension.template.deleted',
      result: 'succeeded',
      target: { kind: 'template', id: t.templateId },
      detail: {},
    });
    return { deleted: t.templateId };
  });
}
