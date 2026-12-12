/**
 * ADR 0094 — the installed XOs as the organisation uses them.
 *
 *   GET  /workspaces/:ws/xos            each installed XO that decides or judges something here: its decisions (the facts they
 *                                       take, the answers they give), its judgments, its safety rules, and the approved
 *                                       workflows using it with the version each was approved with (read role)
 *   POST /workspaces/:ws/xos/decide     a person tries one or several decisions over facts they type, under the organisation's
 *                                       rules and each XO's safety rules, with where the XOs agree; nothing is kept but ids and
 *                                       counts (read role: it changes nothing)
 */
import { decideMany, installedPackages } from '../capabilities/packages.js';
import { workflowsUsingPackage } from '../capabilities/usage.js';
import { recordAudit } from '../audit/record.js';
import { NotFoundError, XoError, ErrorCode } from '@xo/errors';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { listPolicies } from '../organisation/policies.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { factsOf, wantedDecisions } from './application-routes.js';

export function registerXoRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  _env: Readonly<Record<string, string | undefined>>,
): void {
  const body = async (req: ApiRequest) => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be an object');
    return b.value as Record<string, unknown>;
  };

  router.get('/workspaces/:workspaceId/xos', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const pkgs = await installedPackages({ workspace: w, dataConfig });
    const xos = [];
    for (const p of pkgs) {
      const using = await workflowsUsingPackage(w, dataConfig, p.name);
      xos.push({
        name: p.name,
        version: p.version,
        safetyRules: p.rules.length,
        decisions: p.capabilities.contracts
          .filter((c) => c.id.startsWith('decisions.'))
          .map((c) => ({
            decision: c.id,
            title: c.title,
            facts: c.inputs.map((i) => ({ name: i.name, type: i.type, description: i.description })),
            answers: c.outputs.map((o) => o.name),
          })),
        judgments: p.capabilities.contracts
          .filter((c) => c.id.startsWith('judgments.'))
          .map((c) => ({ judgment: c.id, title: c.title, facts: c.inputs.map((i) => ({ name: i.name, type: i.type })) })),
        workflows: using.map((u) => {
          const pinned = u.uses.find((x) => x.means.package?.name === p.name)?.means.package?.version ?? '';
          return { workflowId: u.workflowId, name: u.name, approvedWith: pinned, current: pinned === p.version };
        }),
      });
    }
    return json(200, { xos });
  });

  router.post('/workspaces/:workspaceId/xos/decide', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const b = await body(req);
    const wanted = wantedDecisions(b);
    const facts = factsOf(b);
    let composed;
    try {
      composed = await decideMany({ workspace: w, dataConfig }, wanted, facts, await listPolicies(w, dataConfig));
    } catch (e) {
      throw new NotFoundError((e as Error).message);
    }
    await recordAudit(req, w, dataConfig, {
      event: 'xo.decided',
      result: 'succeeded',
      target: { kind: 'xo-decision', id: wanted.join(',') },
      detail: {
        decided: composed.results.filter((r) => r.decided).length,
        withheld: composed.results.filter((r) => r.withheld !== undefined).length,
        disagreements: composed.agreement.filter((x) => !x.agree).length,
        facts: Object.keys(facts).length,
      },
    });
    return json(200, composed);
  });
}
