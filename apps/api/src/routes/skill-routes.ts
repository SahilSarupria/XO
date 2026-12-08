/**
 * ADR 0085 — skill packages.
 *
 *   POST /workspaces/:ws/extensions/:id/skill-package     export what this workflow learned as a signed package (manage role)
 *   GET  /workspaces/:ws/skill-packages                    packages proposed, installed or retired here (read role)
 *   POST /workspaces/:ws/skill-packages                    propose installing a package: verified, and replayed against this
 *                                                          workspace's documents (manage role). Nothing is used yet
 *   GET  /workspaces/:ws/skill-packages/:id/replay         the replay again (read role)
 *   POST /workspaces/:ws/skill-packages/:id/approve        install it: its layouts are used behind the workspace's own; the
 *                                                          workflow is set up from its design if none here uses it (manage role)
 *   POST /workspaces/:ws/skill-packages/:id/retire         stop using it (manage role)
 *
 * Audit carries ids and counts only.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Blueprint } from '@xo/blueprints';
import { replay, type Case } from '@xo/decision-ledger';
import { SkillPackageError } from '@xo/skill-package';
import { matchLayout, profileDocument, type DocumentProfile } from '@xo/understanding';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { readableSource } from '../document-fields/input.js';
import { extensionStore, withExtensionLock, type ExtensionRecord } from '../extensions/extensions.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { decisionLedger, placementCases, SET_ASIDE } from '../learning/decisions.js';
import { exportSkill, getSkill, layoutOf, listSkills, proposeSkill, putSkill, type InstalledSkill } from '../skills/skill-packages.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { installBlueprint, runExtension } from './composition-routes.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

export function registerSkillRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) bad('the body must be an object');
    return b.value;
  };
  const skill = async (w: WorkspaceRecord, id: string): Promise<InstalledSkill> => {
    const s = await getSkill(w, dataConfig, id);
    if (s === undefined) throw new NotFoundError('no such skill package here');
    return s;
  };
  const viewOf = (s: InstalledSkill) => {
    const c = s.package.content;
    return {
      id: s.id,
      status: s.status,
      name: c.name,
      goal: c.workflow.goal,
      blueprintId: c.workflow.blueprintId,
      digest: s.package.digest,
      publisher: { keyId: s.package.publisher.keyId },
      layouts: c.knowledge.layouts.map((l) => ({ id: l.id, schemaId: l.schemaId, record: l.record })),
      relationship: c.knowledge.relationship,
      tolerance: c.knowledge.tolerance,
      discloses: c.discloses,
      proposedBy: s.proposedBy,
      proposedAt: s.proposedAt,
      ...(s.approvedBy !== undefined ? { approvedBy: s.approvedBy, approvedAt: s.approvedAt } : {}),
      ...(s.retiredBy !== undefined ? { retiredBy: s.retiredBy, retiredAt: s.retiredAt } : {}),
      ...(s.extensionId !== undefined ? { extensionId: s.extensionId } : {}),
    };
  };
  const profiles = async (
    w: WorkspaceRecord,
  ): Promise<{ profileOf: (id: string) => Promise<DocumentProfile | undefined>; sources: string[] }> => {
    const store = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
    const listed = await store.list();
    const cache = new Map<string, DocumentProfile | undefined>();
    return {
      sources: (listed.ok ? listed.value : []).filter((r) => r.retired === undefined).map((r) => r.sourceId),
      profileOf: async (id: string) => {
        if (cache.has(id)) return cache.get(id);
        const rec = await store.get(id);
        const bytes = await store.getContent(id);
        let p: DocumentProfile | undefined;
        if (rec.ok && bytes.ok) {
          const opened = readableSource(rec.value.extension, bytes.value, rec.value.originalFilename);
          p = 'problem' in opened ? undefined : profileDocument(opened.input);
        }
        cache.set(id, p);
        return p;
      },
    };
  };

  /**
   * What the package's layouts would do here: for each workflow using its design, the past documents they agree or conflict
   * with, and the waiting ones they would place; and for the workspace, how many of its documents they recognise at all.
   */
  const replayOf = async (w: WorkspaceRecord, s: InstalledSkill) => {
    const layouts = s.package.content.knowledge.layouts.map(layoutOf);
    const { profileOf, sources } = await profiles(w);
    const decide = async (id: string): Promise<string | undefined> => {
      const p = await profileOf(id);
      if (p === undefined) return undefined;
      return layouts.find((l) => matchLayout(l, p).decision === 'apply')?.schemaId;
    };
    const { records } = await decisionLedger(w, dataConfig).read();
    const workflows = [];
    for (const e of await extensionStore(w, dataConfig).list()) {
      if (e.blueprint.id !== s.package.content.workflow.blueprintId) continue;
      const cases: Case[] = placementCases(records, e.extensionId);
      const known = new Set(cases.map((c) => c.subject));
      for (const [id, p] of Object.entries(e.placedAs ?? {}))
        if (!known.has(id))
          cases.push({
            subject: id,
            fingerprint: 'unrecorded',
            answer: p.schemaId,
            confirmed: p.how === 'person',
            tier: p.how === 'person' ? 'person' : p.how === 'layout' ? 'knowledge' : 'rule',
          });
      for (const d of e.dismissed ?? [])
        if (!known.has(d.sourceId))
          cases.push({ subject: d.sourceId, fingerprint: 'unrecorded', answer: SET_ASIDE, confirmed: true, tier: 'person' });
      const would = new Map<string, string>();
      for (const c of cases) {
        const x = await decide(c.subject);
        if (x !== undefined) would.set(c.subject, x);
      }
      const r = replay((c) => would.get(c.subject), cases);
      const alsoPlaces: string[] = [];
      for (const q of e.questions ?? []) if ((await decide(q.sourceId)) !== undefined) alsoPlaces.push(q.sourceId);
      workflows.push({ extensionId: e.extensionId, ...r, alsoPlaces });
    }
    let recognised = 0;
    for (const id of sources) if ((await decide(id)) !== undefined) recognised++;
    return { documents: sources.length, recognised, workflows, safe: workflows.every((x) => x.safe) };
  };

  router.post('/workspaces/:workspaceId/extensions/:extensionId/skill-package', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'export what a workflow learned' });
    const b = await body(req);
    if (b['name'] !== undefined && (typeof b['name'] !== 'string' || b['name'].trim() === '' || b['name'].length > 120))
      bad('"name" is one short line');
    const e = await extensionStore(w, dataConfig).get(req.params['extensionId'] ?? '');
    if (e === undefined) throw new NotFoundError('no such extension');
    const out = await exportSkill(w, dataConfig, env, e, b['name'] as string | undefined, new Date().toISOString());
    await recordAudit(req, w, dataConfig, {
      event: 'skill_package.exported',
      result: 'succeeded',
      target: { kind: 'extension', id: e.extensionId },
      detail: { layouts: out.package.content.knowledge.layouts.length, leftOut: out.leftOut },
    });
    return json(200, { package: out.package, leftOut: out.leftOut, discloses: out.package.content.discloses });
  });

  router.get('/workspaces/:workspaceId/skill-packages', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { skills: (await listSkills(w, dataConfig)).map(viewOf) });
  });

  router.post('/workspaces/:workspaceId/skill-packages', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'propose installing a skill package' });
    const b = await body(req);
    let s: InstalledSkill;
    try {
      s = proposeSkill(b['package'], callerIdentityId(req), new Date().toISOString());
    } catch (e) {
      if (e instanceof SkillPackageError) throw new XoError(ErrorCode.INVALID_ARGUMENT, `this package cannot be installed: ${e.message}`);
      throw e;
    }
    const existing = (await listSkills(w, dataConfig)).find((x) => x.package.digest === s.package.digest && x.status !== 'retired');
    if (existing !== undefined) throw new XoError(ErrorCode.ALREADY_EXISTS, `this package is already here (${existing.id})`);
    await putSkill(w, dataConfig, s);
    await recordAudit(req, w, dataConfig, {
      event: 'skill_package.proposed',
      result: 'succeeded',
      target: { kind: 'skill-package', id: s.id },
      detail: { layouts: s.package.content.knowledge.layouts.length },
    });
    return json(201, { skill: viewOf(s), replay: await replayOf(w, s) });
  });

  router.get('/workspaces/:workspaceId/skill-packages/:skillId/replay', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { replay: await replayOf(w, await skill(w, req.params['skillId'] ?? '')) });
  });

  router.post('/workspaces/:workspaceId/skill-packages/:skillId/approve', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'install a skill package' });
    const b = await body(req);
    const s = await skill(w, req.params['skillId'] ?? '');
    if (s.status !== 'proposed') throw new XoError(ErrorCode.PRECONDITION_FAILED, `this package is ${s.status}`);
    const r = await replayOf(w, s);
    // a package that contradicts a person here is installed only when the person approving says they have seen it
    if (!r.safe && b['acknowledgeConflicts'] !== true)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'its layouts would place documents differently from how a person here did; check the replay, then approve with acknowledgeConflicts: true',
      );
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const c = s.package.content;
    let ext: ExtensionRecord | undefined = (await extensionStore(w, dataConfig).list()).find(
      (e) => e.blueprint.id === c.workflow.blueprintId,
    );
    if (ext === undefined)
      ext = await installBlueprint(w, dataConfig, c.workflow.blueprint as Blueprint, {
        by,
        digest: s.package.digest,
        name: c.name,
        ...(c.knowledge.relationship !== undefined ? { relationship: c.knowledge.relationship } : {}),
        ...(c.knowledge.tolerance !== undefined ? { tolerance: c.knowledge.tolerance } : {}),
      });
    const installed: InstalledSkill = { ...s, status: 'installed', approvedBy: by, approvedAt: at, extensionId: ext.extensionId };
    await putSkill(w, dataConfig, installed);
    await recordAudit(req, w, dataConfig, {
      event: 'skill_package.approved',
      result: 'succeeded',
      target: { kind: 'skill-package', id: s.id },
      detail: { extensionId: ext.extensionId, layouts: c.knowledge.layouts.length, conflictsAcknowledged: r.safe ? 0 : 1 },
    });
    // documents still waiting are looked at again: those the package recognises are placed by it, visibly
    const extensionId = ext.extensionId;
    await withExtensionLock(extensionId, async () => {
      const e = await extensionStore(w, dataConfig).get(extensionId);
      if (e === undefined) return;
      const waiting = new Set((e.questions ?? []).map((x) => x.sourceId));
      await extensionStore(w, dataConfig).put({
        ...e,
        questions: [],
        processed: e.processed.filter((id) => !waiting.has(id)),
        unrouted: e.unrouted.filter((id) => !waiting.has(id)),
      });
    });
    const run = await runExtension(
      { workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}), by },
      extensionId,
      new Date().toISOString().slice(0, 10),
    );
    return json(200, {
      skill: viewOf(installed),
      extensionId,
      run: { read: run.read, questions: run.questions.length, appliedLayouts: run.appliedLayouts.length },
    });
  });

  router.post('/workspaces/:workspaceId/skill-packages/:skillId/retire', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'stop using a skill package' });
    const s = await skill(w, req.params['skillId'] ?? '');
    if (s.status === 'retired') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this package is already retired');
    const retired: InstalledSkill = { ...s, status: 'retired', retiredBy: callerIdentityId(req), retiredAt: new Date().toISOString() };
    await putSkill(w, dataConfig, retired);
    await recordAudit(req, w, dataConfig, {
      event: 'skill_package.retired',
      result: 'succeeded',
      target: { kind: 'skill-package', id: s.id },
      detail: {},
    });
    return json(200, { skill: viewOf(retired) });
  });
}
