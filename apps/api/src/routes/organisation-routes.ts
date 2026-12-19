import { policyInWords, simulatePolicy } from '../organisation/policy-simulation.js';
import type { Policy } from '../organisation/policies.js';
const withWords = (ps: readonly Policy[]) => ps.map((p) => ({ ...p, inWords: policyInWords(p) }));
/**
 * ADR 0091 — how XO understands the organisation, and how the organisation corrects it.
 *
 *   GET    /workspaces/:ws/organisation                          the model: things it keeps, how they relate, kinds of documents
 *                                                                and whose, the words it uses, what XO could not tell (questions),
 *                                                                and every statement the organisation made
 *   POST   /workspaces/:ws/organisation/answers                  an answer: what a list's rows are (name, aliases), what a kind
 *                                                                of document is and whose (or shared), whether two lists relate
 *   DELETE /workspaces/:ws/organisation/statements/:claimId      forget a statement (retired in a new change set)
 *   POST   /workspaces/:ws/organisation/guesses                  ask the workspace's model what unnamed lists hold (headers only)
 *
 * Reading needs `read`; answering, forgetting and asking the model need `author`. Every change is audited with ids and counts.
 */
import { NotFoundError, XoError, ErrorCode } from '@xo/errors';
import { describeOrganisation } from '@xo/understanding';
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { exportOrganisation, importOrganisation, listSnapshots, readSnapshot } from '../organisation/snapshot.js';
import { checkPolicy, listPolicies, retirePolicy, statePolicy } from '../organisation/policies.js';
import { policyOverlaps } from '../organisation/policy-overlaps.js';
import { workspaceCapabilities } from '../capabilities/means.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import { planMembers } from '../goals/members.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  AnswerProblem,
  forgetStatement,
  guessListNames,
  isFormRecord,
  rememberAnswer,
  workspaceOrganisation,
  type OrgAnswer,
} from '../organisation/organisation.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const ID = { entity: /^et_[0-9a-f]{16}$/, kind: /^dk_[0-9a-f]{16}$/, rel: /^rel_[0-9a-f]{16}$/ };
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const strs = (v: unknown, what: string): string[] | undefined => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string') || v.length > 20) bad(`"${what}" is a list of up to 20 words`);
  return v as string[];
};

/** A body as an answer, refusing anything else. */
export function answerOf(b: Readonly<Record<string, unknown>>): OrgAnswer {
  const about = b['about'];
  if (about === 'entity-type') {
    const id = str(b['entityTypeId']);
    if (id === undefined || !ID.entity.test(id)) bad('"entityTypeId" is the id of a list, as GET …/organisation gives it');
    const name = str(b['name']);
    const aliases = strs(b['aliases'], 'aliases');
    return { about, entityTypeId: id!, ...(name !== undefined ? { name } : {}), ...(aliases !== undefined ? { aliases } : {}) };
  }
  if (about === 'document-kind') {
    const id = str(b['documentKindId']);
    if (id === undefined || !ID.kind.test(id)) bad('"documentKindId" is the id of a kind of document, as GET …/organisation gives it');
    const name = str(b['name']);
    const aliases = strs(b['aliases'], 'aliases');
    const o = b['owner'];
    let owner: { entityTypeId: string; columns?: string[] } | undefined;
    if (o !== undefined) {
      if (typeof o !== 'object' || o === null) bad('"owner" is { entityTypeId, columns? }');
      const r = o as Record<string, unknown>;
      const eid = str(r['entityTypeId']);
      if (eid === undefined || !ID.entity.test(eid)) bad('"owner.entityTypeId" is the id of a list');
      const columns = strs(r['columns'], 'owner.columns');
      owner = { entityTypeId: eid!, ...(columns !== undefined ? { columns } : {}) };
    }
    const shared = b['shared'];
    if (shared !== undefined && typeof shared !== 'boolean') bad('"shared" is true or false');
    if (shared === true && owner !== undefined) bad('files are either shared or someone’s own, not both');
    return {
      about,
      documentKindId: id!,
      ...(name !== undefined ? { name } : {}),
      ...(aliases !== undefined ? { aliases } : {}),
      ...(owner !== undefined ? { owner } : {}),
      ...(shared !== undefined ? { shared: shared as boolean } : {}),
    };
  }
  if (about === 'relationship') {
    const id = str(b['relationshipId']);
    if (id === undefined || !ID.rel.test(id)) bad('"relationshipId" is the id of a relationship, as GET …/organisation gives it');
    const status = b['status'];
    if (status !== 'confirmed' && status !== 'rejected') bad('"status" is "confirmed" or "rejected"');
    return { about, relationshipId: id!, status: status as 'confirmed' | 'rejected' };
  }
  if (about === 'key') {
    const id = str(b['entityTypeId']);
    if (id === undefined || !ID.entity.test(id)) bad('"entityTypeId" is the id of a list, as GET …/organisation gives it');
    const column = b['column'];
    if (column !== null && (typeof column !== 'string' || column.trim() === '' || column.length > 200))
      bad('"column" is the column that tells one row from another, or null when no single column does');
    return { about, entityTypeId: id!, column: column === null ? null : (column as string).trim() };
  }
  if (about === 'same-things') {
    const id = str(b['entityTypeId']);
    const other = str(b['otherEntityTypeId']);
    if (id === undefined || !ID.entity.test(id) || other === undefined || !ID.entity.test(other))
      bad('"entityTypeId" and "otherEntityTypeId" are the ids of two lists, as GET …/organisation gives them');
    if (typeof b['same'] !== 'boolean') bad('"same" is true (the same things) or false (different things)');
    return { about, entityTypeId: id!, otherEntityTypeId: other!, same: b['same'] as boolean };
  }
  return bad('"about" is "entity-type", "document-kind", "relationship", "key" or "same-things"');
}

export function registerOrganisationRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly providerFactory?: ProviderFactory; readonly residency?: ResidencyPolicy } = {},
): void {
  const residency = options.residency ?? resolveResidency(process.env);
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  const body = async (req: ApiRequest) => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) bad('the body must be an object');
    return b.value;
  };
  const view = async (w: WorkspaceRecord, req: ApiRequest) =>
    workspaceOrganisation(w, dataConfig, { members: await planMembers(w, callerIdentityId(req)) });
  const shown = (v: Awaited<ReturnType<typeof view>>) => ({
    organisation: v.model,
    said: describeOrganisation(v.model),
    // K1: a kind's recorded form is how XO finds it again, not something a person said
    statements: v.statements.filter((s) => !isFormRecord(s.predicate)),
  });

  // V10: what kind of work each capability here is, so a rule about a kind and one about a capability of it are seen to meet
  const familyOfHere = async (w: WorkspaceRecord, by: string) => {
    const { resolved } = await workspaceCapabilities({ workspace: w, dataConfig, env }, by);
    const family = new Map(resolved.map((r) => [r.contract.id, r.contract.family]));
    return (cap: string) => family.get(cap);
  };
  // the rules in the order they are applied in, each in words, and (V10) where two of them overlap and which one decides there
  const rulesView = async (w: WorkspaceRecord, by: string) => {
    const policies = await listPolicies(w, dataConfig);
    return { policies: withWords(policies), overlaps: policyOverlaps(policies, await familyOfHere(w, by)) };
  };

  // ADR 0094: the organisation's own rules over what XO decides and does; they outrank every installed XO's
  router.get('/workspaces/:workspaceId/organisation/policies', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, await rulesView(w, requirePrincipal(req).id));
  });
  // V6: a rule tried on last month's runs before it is stated; nothing is changed
  router.post('/workspaces/:workspaceId/organisation/policies/simulate', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'try a rule on past work' });
    const input = checkPolicy(await body(req));
    const days = Math.min(Math.max(Number(req.query.get('days') ?? 30) || 30, 1), 365);
    const actor = requirePrincipal(req);
    const { resolved } = await workspaceCapabilities({ workspace: w, dataConfig, env }, actor.id);
    const family = new Map(resolved.map((r) => [r.contract.id, r.contract.family]));
    const { constructedWorkflowsStore } = await import('./constructed-workflow-routes.js');
    const workflows = await constructedWorkflowsStore(w, dataConfig).list();
    const sim = await simulatePolicy({ workspace: w, dataConfig, env, by: actor.id }, input, workflows, (cap) => family.get(cap) ?? '', {
      days,
    });
    await recordAudit(req, w, dataConfig, {
      event: 'organisation.policy_simulated',
      result: 'succeeded',
      target: { kind: 'organisation-policy', id: 'simulation' },
      detail: {
        days,
        workflows: sim.workflows.length,
        checked: sim.totals.checked,
        wouldStop: sim.totals.wouldStop,
        wouldReview: sim.totals.wouldReview,
      },
    });
    return json(200, sim);
  });
  router.post('/workspaces/:workspaceId/organisation/policies', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'set a rule for the organisation' });
    const input = checkPolicy(await body(req));
    const actor = requirePrincipal(req);
    // what it applies to must be something XO knows here, so a rule is never silently about nothing
    if (input.applies.kind !== 'any') {
      const { resolved } = await workspaceCapabilities({ workspace: w, dataConfig, env }, actor.id);
      const known =
        input.applies.kind === 'capability'
          ? resolved.some((r) => r.contract.id === input.applies.id)
          : resolved.some((r) => r.contract.family === input.applies.id);
      if (!known) bad(`XO has no ${input.applies.kind} “${input.applies.id}” here`);
    }
    const r = await statePolicy(w, dataConfig, { id: actor.id, kind: actor.kind }, input);
    await recordAudit(req, w, dataConfig, {
      event: 'organisation.policy_set',
      result: 'succeeded',
      target: { kind: 'organisation-policy', id: r.policyId, label: input.name },
      detail: {
        applies: input.applies.kind,
        effect: input.effect,
        ...(input.order !== undefined ? { order: input.order } : {}),
        ...(r.changeSetId !== undefined ? { changeSetId: r.changeSetId } : {}),
      },
    });
    const view = await rulesView(w, actor.id);
    return json(201, {
      policyId: r.policyId,
      inWords: policyInWords(input),
      ...view,
      // V10: what the rule just stated meets, so the person stating it sees at once where it overlaps
      overlapsWithIt: view.overlaps.filter((o) => o.policyIds.includes(r.policyId)),
    });
  });
  router.delete('/workspaces/:workspaceId/organisation/policies/:policyId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'retire a rule of the organisation' });
    const id = req.params['policyId'] ?? '';
    const actor = requirePrincipal(req);
    if (!(await retirePolicy(w, dataConfig, { id: actor.id, kind: actor.kind }, id, `retired by ${actor.id}`)))
      throw new NotFoundError('no such rule');
    await recordAudit(req, w, dataConfig, {
      event: 'organisation.policy_retired',
      result: 'succeeded',
      target: { kind: 'organisation-policy', id },
    });
    return json(200, await rulesView(w, actor.id));
  });

  // ADR 0093: the organisation as a private, versioned, signed package
  const sctx = (w: WorkspaceRecord) => ({ workspace: w, dataConfig, env });
  router.get('/workspaces/:workspaceId/organisation/snapshots', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { snapshots: await listSnapshots(sctx(w)) });
  });
  router.post('/workspaces/:workspaceId/organisation/snapshots', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'take a snapshot of the organisation' });
    const snapshot = await exportOrganisation(sctx(w), callerIdentityId(req));
    await recordAudit(req, w, dataConfig, {
      event: 'organisation.exported',
      result: 'succeeded',
      target: { kind: 'organisation-snapshot', id: `${snapshot.name}@${snapshot.version}` },
      detail: { ...snapshot.contents, bytes: snapshot.bytes },
    });
    return json(201, { snapshot });
  });
  router.get('/workspaces/:workspaceId/organisation/snapshots/:version', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'download a snapshot of the organisation' });
    const { summary, bytes } = await readSnapshot(sctx(w), req.params['version'] ?? '');
    return json(200, { snapshot: summary, archive: Buffer.from(bytes).toString('base64') });
  });
  router.post('/workspaces/:workspaceId/organisation/snapshots/import', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'import a snapshot of an organisation' });
    await requireRecentAuthentication(req, w, dataConfig, 'import a snapshot of an organisation');
    const b = await body(req);
    const archive = typeof b['archive'] === 'string' ? Buffer.from(b['archive'], 'base64') : bad('"archive" is the snapshot, base64');
    const key =
      b['publicKeyPem'] === undefined
        ? undefined
        : typeof b['publicKeyPem'] === 'string'
          ? b['publicKeyPem']
          : bad('"publicKeyPem" is a PEM key');
    const actor = requirePrincipal(req);
    const outcome = await importOrganisation(sctx(w), { id: actor.id, kind: actor.kind }, new Uint8Array(archive), key);
    await recordAudit(req, w, dataConfig, {
      event: 'organisation.imported',
      result: 'succeeded',
      target: { kind: 'organisation-snapshot', id: `${outcome.name}@${outcome.version}` },
      detail: {
        signature: outcome.signature,
        proposed: outcome.proposed,
        alreadyHeld: outcome.alreadyHeld,
        refused: outcome.refused,
        ...(outcome.changeSetId !== undefined ? { changeSetId: outcome.changeSetId } : {}),
      },
    });
    return json(200, {
      import: outcome,
      note: 'Nothing was approved: review the change set under Knowledge. Integrations and applications are attached again by a manager, with their own keys; packages are installed from the Library.',
    });
  });

  router.get('/workspaces/:workspaceId/organisation', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const v = await view(w, req);
    // K16: one picture: the processes the business map read, with what each works on and who does it, in the organisation's terms
    const { businessMapOf } = await import('./business-map-routes.js');
    const map = await businessMapOf(w, dataConfig, await planMembers(w, callerIdentityId(req)), { organisation: v.model }).catch(
      () => undefined,
    );
    const processes = (map?.processes ?? []).map((p) => ({
      processId: p.processId,
      title: p.title,
      sourceId: p.sourceId,
      lists: p.lists.map((l) => ({ entityTypeId: l.entityTypeId, name: l.name, words: l.words, from: l.from })),
      documentKinds: p.documentKinds.map((d) => ({ documentKindId: d.documentKindId, name: d.name, words: d.words, from: d.from })),
      people: [
        ...new Map(
          p.steps
            .flatMap((x) => (x.who === null ? [] : [x.who]))
            .map((who) => [who.role, { role: who.role, ...(who.inOrganisation !== undefined ? { in: who.inOrganisation } : {}) }]),
        ).values(),
      ],
    }));
    const said = [
      ...describeOrganisation(v.model),
      ...processes
        .filter((p) => p.lists.length > 0 || p.documentKinds.length > 0 || p.people.some((x) => x.in !== undefined))
        .map((p) => {
          const on = [...p.lists.map((l) => l.name), ...p.documentKinds.map((d) => d.name)];
          const who = p.people
            .filter((x) => x.in !== undefined)
            .map((x) => `${x.role} (${x.in!.value !== undefined ? `${x.in!.people} of ${x.in!.list} by “${x.in!.column}”` : x.in!.list})`);
          return `“${p.title}” works on ${on.length > 0 ? on.join(' and ') : 'nothing XO can name yet'}${who.length > 0 ? `; done by ${who.join(', ')}` : ''}`;
        }),
    ];
    return json(200, { ...shown(v), said, processes });
  });

  router.post('/workspaces/:workspaceId/organisation/answers', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'tell XO about the organisation' });
    const answer = answerOf(await body(req));
    const actor = requirePrincipal(req);
    const before = await view(w, req);
    let r: Awaited<ReturnType<typeof rememberAnswer>>;
    try {
      r = await rememberAnswer(w, dataConfig, { id: actor.id, kind: actor.kind }, answer, before);
    } catch (e) {
      if (e instanceof AnswerProblem) bad(e.message);
      throw e;
    }
    await recordAudit(req, w, dataConfig, {
      event: 'organisation.answered',
      result: 'succeeded',
      target: { kind: 'knowledge-claim', id: r!.claimId },
      detail: { about: answer.about, ...(r!.changeSetId !== undefined ? { changeSetId: r!.changeSetId } : {}) },
    });
    return json(201, { claimId: r!.claimId, ...shown(await view(w, req)) });
  });

  router.delete('/workspaces/:workspaceId/organisation/statements/:claimId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'make XO forget what it was told' });
    const claimId = req.params['claimId'] ?? '';
    const actor = requirePrincipal(req);
    const r = await forgetStatement(w, dataConfig, { id: actor.id, kind: actor.kind }, claimId, `forgotten by ${actor.id}`);
    if (r === undefined) throw new NotFoundError('no such statement about the organisation');
    await recordAudit(req, w, dataConfig, {
      event: 'organisation.forgotten',
      result: 'succeeded',
      target: { kind: 'knowledge-claim', id: claimId },
      detail: { changeSetId: r.changeSetId },
    });
    return json(200, { forgotten: claimId, ...shown(await view(w, req)) });
  });

  router.post('/workspaces/:workspaceId/organisation/guesses', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'ask the model what lists hold' });
    const before = await view(w, req);
    const named = await guessListNames({ workspace: w, dataConfig, env, providerFor }, before.model);
    return json(200, { named, ...shown(await view(w, req)) });
  });
}
