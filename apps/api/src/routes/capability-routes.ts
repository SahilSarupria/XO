/**
 * ADR 0092 — what XO can do for a workspace, and the systems a manager declares for it.
 *
 *   GET    /workspaces/:ws/capabilities                                 every capability contract, its state here, and every way
 *                                                                        it could be done (read role)
 *   POST   /workspaces/:ws/capabilities/discover                        a goal's needs and the means for each, nothing built
 *                                                                        (read role)
 *   GET    /workspaces/:ws/integrations                                 declared integrations: names, hosts, operations, checks
 *                                                                        (read role; never an address or a key)
 *   POST   /workspaces/:ws/integrations                                 declare one (manage role, recently signed in)
 *   DELETE /workspaces/:ws/integrations/:id                             remove one (manage role)
 *   PUT    /workspaces/:ws/integrations/:id/operations                  add or replace an operation (manage, recently signed in)
 *   DELETE /workspaces/:ws/integrations/:id/operations/:op              remove an operation (manage role)
 *   POST   /workspaces/:ws/integrations/:id/operations/:op/verify       check an operation before XO uses it (manage, recently
 *                                                                        signed in): a read is called once with a sample, a
 *                                                                        change is confirmed by the digest of its exact request
 *
 * Every change is audited with ids and counts only.
 */
import { proposeFromOpenApi, readOpenApi } from '../capabilities/openapi-import.js';
import { listRecipes, makeRecipe, recipeById, recipeView } from '../capabilities/recipes.js';
import { discover, packageProviders, PROVIDERS, readNeeds, type Candidate, type RowShape } from '@xo/capability-registry';
import { NotFoundError, XoError, ErrorCode } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { listApplications } from '../capabilities/applications.js';
import { workspaceCapabilities } from '../capabilities/means.js';
import { proposeNeeds } from '../capabilities/propose.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { planMembers } from '../goals/members.js';
import { workspaceOrganisation } from '../organisation/organisation.js';
import { resolveEntityType, wordsOfGoal } from '@xo/understanding';
import {
  addDatabaseIntegration,
  addIntegration,
  getIntegration,
  listIntegrations,
  putOperation,
  removeIntegration,
  removeOperation,
  verifyOperation,
  type IntegrationOperation,
  type Method,
} from '../capabilities/integrations.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import type { EgressPolicy } from '@xo/connectors';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const record = (v: unknown, what: string): Record<string, string> | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.values(v).some((x) => typeof x !== 'string'))
    bad(`"${what}" is an object of text values`);
  return v as Record<string, string>;
};

export function registerCapabilityRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  options: {
    readonly egress?: Partial<EgressPolicy>;
    readonly providerFactory?: ProviderFactory;
    readonly residency?: ResidencyPolicy;
  } = {},
): void {
  const residency = options.residency ?? resolveResidency(process.env);
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  const ctx = (w: Parameters<typeof listIntegrations>[0]['workspace']) => ({ workspace: w, dataConfig, env });
  const body = async (req: ApiRequest) => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) bad('the body must be an object');
    return b.value;
  };

  router.get('/workspaces/:workspaceId/capabilities', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const { resolved, means } = await workspaceCapabilities(ctx(w), callerIdentityId(req));
    return json(200, {
      capabilities: resolved.map((r) => ({ ...r.contract, state: r.state, means: r.means })),
      // ADR 0093: installed XO packages are providers like any other
      providers: [...PROVIDERS, ...packageProviders(means)].map((p) => ({
        id: p.id,
        name: p.name,
        via: p.via,
        system: p.system,
        connect: p.connect,
        bindings: p.bindings,
      })),
      counts: {
        total: resolved.length,
        authorized: resolved.filter((r) => r.state === 'authorized').length,
        unverified: resolved.filter((r) => r.state === 'unverified').length,
        available: resolved.filter((r) => r.state === 'available').length,
        unavailable: resolved.filter((r) => r.state === 'unavailable').length,
      },
    });
  });

  router.post('/workspaces/:workspaceId/capabilities/discover', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const b = await body(req);
    const goal = typeof b['goal'] === 'string' ? b['goal'].trim() : '';
    if (goal.length < 3 || goal.length > 2000) bad('"goal" is what you want done, in your own words');
    // the rows the goal is about: the list the organisation's words name, or the largest one (ADR 0091)
    const org = (await workspaceOrganisation(w, dataConfig, { members: await planMembers(w, callerIdentityId(req)) })).model;
    const named = resolveEntityType(org, wordsOfGoal(goal));
    const list = named?.element ?? [...org.entityTypes].sort((a, b) => b.records - a.records)[0];
    const rows: RowShape = {
      columns: (list?.attributes ?? []).map((a) => ({ header: a.header, role: a.role as RowShape['columns'][number]['role'] })),
      files: list !== undefined && org.documentKinds.some((k) => k.belongsTo?.entityTypeId === list.id),
      ...(list !== undefined ? { label: list.name } : {}),
    };
    const { means, resolved } = await workspaceCapabilities(ctx(w), callerIdentityId(req));
    const reading = readNeeds(goal);
    // ADR 0093: clauses XO's own words cannot read are proposed by the workspace's model (when one is reachable) and checked
    const proposal = await proposeNeeds({ workspace: w, dataConfig, env, providerFor }, { goal, rows, means, resolved });
    const found = discover(proposal.needs, resolved, rows, means);
    return json(200, {
      ...(list !== undefined ? { rows: { list: list.name, columns: rows.columns } } : {}),
      needs: found.map((d) => ({
        need: d.need,
        ...(d.chosen !== undefined ? { chosen: summary(d.chosen) } : {}),
        ...(d.alternative !== undefined ? { alternative: summary(d.alternative) } : {}),
        candidates: d.candidates.slice(0, 5).map(summary),
        ...(d.proposed !== undefined ? { proposed: d.proposed } : {}),
      })),
      unread: reading.unread.filter((c) => !proposal.proposed.some((p) => p.clause === c)),
      proposedByModel: proposal.proposed,
      refused: proposal.refused,
    });
  });

  router.get('/workspaces/:workspaceId/integrations', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { integrations: await listIntegrations(ctx(w)) });
  });

  router.post('/workspaces/:workspaceId/integrations', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'declare an integration' });
    await requireRecentAuthentication(req, w, dataConfig, 'declare an integration');
    const b = await body(req);
    // C11: a database of the business's own, written by declared statements
    if (b['database'] !== undefined) {
      const d = (typeof b['database'] === 'object' && b['database'] !== null ? b['database'] : {}) as Record<string, unknown>;
      const i = await addDatabaseIntegration(ctx(w), {
        name: typeof b['name'] === 'string' ? b['name'] : '',
        system: typeof b['system'] === 'string' ? b['system'] : '',
        engine: d['engine'],
        connection: d['connection'],
        by: callerIdentityId(req),
        allowPrivate: options.egress?.allowPrivateNetwork === true,
      });
      await recordAudit(req, w, dataConfig, {
        event: 'integration.added',
        result: 'succeeded',
        target: { kind: 'integration', id: i.integrationId },
        detail: { system: i.system, database: i.database!.engine },
      });
      return json(201, { integration: i });
    }
    const auth = b['auth'] as
      | {
          kind?: unknown;
          header?: unknown;
          tokenUrl?: unknown;
          clientId?: unknown;
          scope?: unknown;
          clientAuth?: unknown;
          headerPrefix?: unknown;
          username?: unknown;
        }
      | undefined;
    const kind = auth?.kind ?? 'bearer';
    if (kind !== 'bearer' && kind !== 'header' && kind !== 'none' && kind !== 'oauth2' && kind !== 'basic')
      bad('"auth.kind" is bearer, header, basic, oauth2 or none');
    if (typeof b['url'] !== 'string' || b['url'].length > 2000) bad('"url" is the https address its operations’ paths go under');
    const i = await addIntegration(ctx(w), {
      name: typeof b['name'] === 'string' ? b['name'] : '',
      system: typeof b['system'] === 'string' ? b['system'] : '',
      url: b['url'] as string,
      auth:
        kind === 'header'
          ? { kind: 'header', header: typeof auth?.header === 'string' ? auth.header : '' }
          : kind === 'oauth2'
            ? {
                kind: 'oauth2',
                tokenUrl: typeof auth?.tokenUrl === 'string' ? auth.tokenUrl : '',
                clientId: typeof auth?.clientId === 'string' ? auth.clientId : '',
                ...(typeof auth?.scope === 'string' ? { scope: auth.scope } : {}),
                ...(auth?.clientAuth === 'basic' || auth?.clientAuth === 'form' ? { clientAuth: auth.clientAuth } : {}),
                ...(typeof auth?.headerPrefix === 'string' ? { headerPrefix: auth.headerPrefix } : {}),
              }
            : kind === 'basic'
              ? { kind: 'basic', username: typeof auth?.username === 'string' ? auth.username : '' }
              : { kind: kind as 'bearer' | 'none' },
      ...(typeof b['key'] === 'string' ? { key: b['key'] } : {}),
      ...(typeof b['refreshToken'] === 'string' ? { refreshToken: b['refreshToken'] } : {}),
      by: callerIdentityId(req),
      allowPrivate: options.egress?.allowPrivateNetwork === true,
    });
    await recordAudit(req, w, dataConfig, {
      event: 'integration.added',
      result: 'succeeded',
      target: { kind: 'integration', id: i.integrationId },
      detail: { system: i.system },
    });
    return json(201, { integration: i });
  });

  // C10: an OpenAPI document read into proposals: each operation as one of XO's contracts, or why none fits (nothing kept)
  router.post('/workspaces/:workspaceId/integrations/openapi/proposals', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'read an OpenAPI document' });
    const b = await body(req);
    const allowPrivate = options.egress?.allowPrivateNetwork === true;
    return json(200, {
      proposals: proposeFromOpenApi(readOpenApi(typeof b['document'] === 'string' ? b['document'] : ''), { allowPrivate }),
    });
  });
  // C10: the proposals a manager takes become an integration's operations; each is still checked before XO uses it
  router.post('/workspaces/:workspaceId/integrations/openapi', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'declare an integration' });
    await requireRecentAuthentication(req, w, dataConfig, 'declare an integration');
    const b = await body(req);
    const p = proposeFromOpenApi(readOpenApi(typeof b['document'] === 'string' ? b['document'] : ''), {
      allowPrivate: options.egress?.allowPrivateNetwork === true,
    });
    const take = Array.isArray(b['take'])
      ? b['take'].filter((k): k is string => typeof k === 'string')
      : bad('"take" lists the operations to declare, as "GET /path"');
    if (take.length === 0) bad('"take" lists at least one operation');
    const chosen = take.map((k) => p.operations.find((o) => o.key === k) ?? bad(`the document has no operation “${k}”`));
    const unusable = chosen.filter((o) => o.proposed === undefined);
    if (unusable.length > 0) bad(`these cannot be taken as they are: ${unusable.map((o) => `${o.key} (${o.why})`).join('; ')}`);
    const i = await addIntegration(ctx(w), {
      name: typeof b['name'] === 'string' && b['name'].trim() !== '' ? b['name'] : p.title,
      // the kind of system, when the manager says; a document does not say it, so otherwise "any"
      system: typeof b['system'] === 'string' && b['system'] !== '' ? b['system'] : 'any',
      url: p.url,
      auth:
        p.auth === 'header'
          ? { kind: 'header', header: p.header ?? 'X-API-Key' }
          : p.auth === 'oauth2'
            ? {
                kind: 'oauth2',
                tokenUrl: p.tokenUrl ?? bad('the document’s OAuth has no https token address; declare the integration by hand'),
                clientId: typeof b['clientId'] === 'string' ? b['clientId'] : bad('"clientId" is the client id this system gave you'),
              }
            : { kind: p.auth },
      ...(typeof b['key'] === 'string' ? { key: b['key'] } : {}),
      ...(typeof b['refreshToken'] === 'string' ? { refreshToken: b['refreshToken'] } : {}),
      by: callerIdentityId(req),
      allowPrivate: options.egress?.allowPrivateNetwork === true,
    });
    const operations = [];
    for (const o of chosen) operations.push(await putOperation(ctx(w), i.integrationId, o.proposed!));
    await recordAudit(req, w, dataConfig, {
      event: 'integration.added',
      result: 'succeeded',
      target: { kind: 'integration', id: i.integrationId },
      detail: { system: i.system, fromOpenApi: true, operations: operations.length },
    });
    return json(201, { integration: (await getIntegration(ctx(w), i.integrationId)) ?? i, operations });
  });

  // C4: the named systems XO knows how to reach, as a person chooses them (no secrets, what each operation does)
  router.get('/workspaces/:workspaceId/integrations/recipes', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const inUse = new Set((await listIntegrations(ctx(w))).flatMap((i) => (i.recipe !== undefined ? [i.recipe] : [])));
    return json(200, {
      recipes: listRecipes().map((r) => ({ ...recipeView(r), connected: inUse.has(r.id) })),
      privateAddresses: options.egress?.allowPrivateNetwork === true,
    });
  });
  // C4: a recipe made into an ordinary integration: its address, sign-in and operations, each still checked before XO uses it
  router.post('/workspaces/:workspaceId/integrations/recipes/:recipeId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'declare an integration' });
    await requireRecentAuthentication(req, w, dataConfig, 'declare an integration');
    const recipe = recipeById(req.params['recipeId'] ?? '');
    if (recipe === undefined) throw new NotFoundError('XO has no recipe for that system');
    const b = await body(req);
    const extra = Object.keys(b).filter((k) => !['name', 'options', 'credentials', 'take', 'limits'].includes(k));
    if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
    const creds = record(b['credentials'], 'credentials') ?? {};
    for (const k of Object.keys(creds))
      if (!(k in recipe.credentials))
        bad(`${recipe.name} does not take “${k}” (it asks for ${Object.keys(recipe.credentials).join(', ') || 'nothing'})`);
    for (const [k, label] of Object.entries(recipe.credentials))
      if (typeof creds[k] !== 'string' || creds[k]!.trim() === '') bad(`“${label}” is needed`);
    const take =
      b['take'] === undefined
        ? undefined
        : Array.isArray(b['take']) && b['take'].every((x) => typeof x === 'string') && b['take'].length > 0
          ? (b['take'] as string[])
          : bad('"take" lists the operations to add, by their labels');
    const limits = (b['limits'] ?? {}) as Record<string, { maxAmount?: unknown; maxRunTotal?: unknown }>;
    if (typeof limits !== 'object' || limits === null || Array.isArray(limits))
      bad('"limits" is, per money operation, { maxAmount, maxRunTotal }');
    const made = makeRecipe(recipe, {
      options: (record(b['options'], 'options') ?? {}) as Record<string, unknown>,
      take,
      limits,
      ...(creds['clientId'] !== undefined ? { clientId: creds['clientId'] } : {}),
      ...(creds['username'] !== undefined ? { username: creds['username'] } : {}),
    });
    if (made.operations.length === 0)
      bad(`nothing of ${recipe.name} can be added as asked: ${made.skipped.map((x) => `${x.label} (${x.why})`).join('; ')}`);
    const i = await addIntegration(ctx(w), {
      name: typeof b['name'] === 'string' && b['name'].trim() !== '' ? b['name'] : recipe.name,
      system: made.system,
      url: made.url,
      auth: made.auth,
      ...(creds['key'] !== undefined ? { key: creds['key'] } : {}),
      ...(creds['refreshToken'] !== undefined ? { refreshToken: creds['refreshToken'] } : {}),
      by: callerIdentityId(req),
      allowPrivate: options.egress?.allowPrivateNetwork === true,
      recipe: recipe.id,
    });
    const operations = [];
    for (const o of made.operations) operations.push(await putOperation(ctx(w), i.integrationId, o));
    await recordAudit(req, w, dataConfig, {
      event: 'integration.added',
      result: 'succeeded',
      target: { kind: 'integration', id: i.integrationId },
      detail: { system: i.system, recipe: recipe.id, operations: operations.length, skipped: made.skipped.length },
    });
    return json(201, { integration: (await getIntegration(ctx(w), i.integrationId)) ?? i, operations, skipped: made.skipped });
  });

  router.delete('/workspaces/:workspaceId/integrations/:integrationId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'remove an integration' });
    const id = req.params['integrationId'] ?? '';
    // ADR 0093: an attached application's operations go with the application
    if ((await listApplications(ctx(w))).some((a) => a.integrationId === id))
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'this integration belongs to an attached application; detach the application instead',
      );
    if (!(await removeIntegration(ctx(w), id))) throw new NotFoundError('no such integration');
    await recordAudit(req, w, dataConfig, {
      event: 'integration.removed',
      result: 'succeeded',
      target: { kind: 'integration', id },
      detail: {},
    });
    return json(200, { removed: id });
  });

  router.put('/workspaces/:workspaceId/integrations/:integrationId/operations', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'declare an integration operation' });
    await requireRecentAuthentication(req, w, dataConfig, 'declare an integration operation');
    const id = req.params['integrationId'] ?? '';
    const b = await body(req);
    const num = (k: string) => (b[k] === undefined ? undefined : typeof b[k] === 'number' ? (b[k] as number) : bad(`"${k}" is a number`));
    const maxAmount = num('maxAmount');
    const maxRunTotal = num('maxRunTotal');
    const query = record(b['query'], 'query');
    const reqBody = record(b['body'], 'body');
    const op = await putOperation(ctx(w), id, {
      capability: typeof b['capability'] === 'string' ? b['capability'] : '',
      label: typeof b['label'] === 'string' ? b['label'] : '',
      method: (typeof b['method'] === 'string' ? b['method'].toUpperCase() : '') as Method,
      path: typeof b['path'] === 'string' ? b['path'] : '',
      ...(query !== undefined ? { query } : {}),
      ...(reqBody !== undefined ? { body: reqBody } : {}),
      ...(b['bodyFormat'] !== undefined ? { bodyFormat: b['bodyFormat'] as 'json' } : {}),
      ...(record(b['files'], 'files') !== undefined ? { files: record(b['files'], 'files')! } : {}),
      ...(b['responseFormat'] !== undefined ? { responseFormat: b['responseFormat'] as 'json' } : {}),
      ...(b['pagination'] !== undefined ? { pagination: b['pagination'] as never } : {}),
      // C4: an XML document, a success check, "nothing found", the system's own idempotency header, empty fields left out
      ...(typeof b['xmlBody'] === 'string' ? { xmlBody: b['xmlBody'] } : {}),
      ...(b['succeedsWhen'] !== undefined ? { succeedsWhen: b['succeedsWhen'] as never } : {}),
      ...(b['notFoundStatus'] !== undefined ? { notFoundStatus: b['notFoundStatus'] as never } : {}),
      ...(typeof b['idempotencyHeader'] === 'string' ? { idempotencyHeader: b['idempotencyHeader'] } : {}),
      ...(b['omitEmpty'] === true ? { omitEmpty: true } : {}),
      outputs: record(b['outputs'], 'outputs') ?? {},
      ...(maxAmount !== undefined ? { maxAmount } : {}),
      ...(maxRunTotal !== undefined ? { maxRunTotal } : {}),
      // C11: a database integration's operation is a statement
      ...(b['statement'] !== undefined ? { statement: b['statement'] as never } : {}),
    } as Omit<IntegrationOperation, 'operationId' | 'verified'>);
    await recordAudit(req, w, dataConfig, {
      event: 'integration.operation_set',
      result: 'succeeded',
      target: { kind: 'integration', id },
      detail: { operationId: op.operationId, capability: op.capability },
    });
    return json(201, { operation: op });
  });

  router.delete('/workspaces/:workspaceId/integrations/:integrationId/operations/:operationId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'remove an integration operation' });
    const id = req.params['integrationId'] ?? '';
    const op = req.params['operationId'] ?? '';
    if (!(await removeOperation(ctx(w), id, op))) throw new NotFoundError('no such operation');
    await recordAudit(req, w, dataConfig, {
      event: 'integration.operation_removed',
      result: 'succeeded',
      target: { kind: 'integration', id },
      detail: { operationId: op },
    });
    return json(200, { removed: op });
  });

  router.post('/workspaces/:workspaceId/integrations/:integrationId/operations/:operationId/verify', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'check an integration operation' });
    await requireRecentAuthentication(req, w, dataConfig, 'check an integration operation');
    const id = req.params['integrationId'] ?? '';
    const op = req.params['operationId'] ?? '';
    const b = await body(req);
    const sample = record(b['sample'], 'sample') ?? {};
    const r = await verifyOperation(ctx(w), id, op, {
      sample,
      by: callerIdentityId(req),
      ...(typeof b['confirm'] === 'string' ? { confirm: b['confirm'] } : {}),
      ...(options.egress !== undefined ? { egress: options.egress } : {}),
    });
    if (r.verified)
      await recordAudit(req, w, dataConfig, {
        event: 'integration.operation_verified',
        result: 'succeeded',
        target: { kind: 'integration', id },
        detail: { operationId: op, how: r.operation.verified!.how },
      });
    return json(200, r);
  });
}

function summary(c: Candidate) {
  return {
    capability: c.capability.contract.id,
    title: c.capability.contract.title,
    state: c.means?.state ?? c.capability.state,
    ...(c.means !== undefined ? { means: { providerName: c.means.providerName, via: c.means.via, why: c.means.why } } : {}),
    matched: c.matched,
    inputs: c.inputs,
    scores: c.scores,
    gaps: c.gaps,
  };
}
