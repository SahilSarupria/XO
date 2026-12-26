/**
 * ADR 0115 — rows a rule left for a person, what was decided before and why, and the rules by what people did with them.
 *
 *   GET  /workspaces/:ws/precedents                     what waits, each with the nearest earlier decisions; the decisions; the rules
 *   POST /workspaces/:ws/precedents                     { rule, row, runId, say: "go_ahead" | "no", why, days? }
 *   POST /workspaces/:ws/precedents/:decisionId/undo    the rule asks again from the next run on
 *   POST /workspaces/:ws/precedents/rules/:policyId     { when }   takes the better rule the decisions show
 */
import { ErrorCode, XoError } from '@xo/errors';
import { describeExpression, factsNamed } from '@xo/capability-layer';
import type { Decision } from '@xo/precedents';
import { recordAudit } from '../audit/record.js';
import { text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { here, nameOf } from '../know-how/service.js';
import {
  allDecisions,
  decide,
  PRECEDENT_LIMITS,
  ruleRecords,
  takeBack,
  takeBetter,
  waiting,
  type KeptDecision,
} from '../precedents/service.js';
import type { Here } from '../companies/known.js';
import { roleAllows, type WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceStore } from '../workspace/workspace.js';

/** When a rule asks for a person, in words. What it is held against is a matter for the rules page. */
const asksInWords = (p: { readonly when: string; readonly because: string }, when = p.when): string => {
  let said: string;
  try {
    said = describeExpression(when);
  } catch {
    said = when;
  }
  return `Asks for a person when ${said}, because ${p.because}.`;
};

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
export const readBody = async (req: ApiRequest): Promise<Record<string, unknown>> => {
  if ((await req.rawBody()).length === 0) return {};
  const b = await req.json<Record<string, unknown>>();
  if (!b.ok) throw b.error;
  if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
  return b.value;
};
/** Who a person is to the reader: themselves, a name for whoever manages the workspace, or nobody in particular (ADR 0110). */
export function calledBy(c: Here, me: string) {
  const manages = roleAllows(roleOf(c.workspace, me) ?? 'viewer', 'manage');
  const people = here(c.workspace);
  return (id: string) => ({
    me: id === me,
    here: people.has(id),
    name: id !== me && manages ? (nameOf(c.workspace, id) ?? (id === c.workspace.identityId ? 'The owner' : null)) : null,
  });
}
export const decisionView = (d: KeptDecision | Decision, called: ReturnType<typeof calledBy>) => ({
  decisionId: d.decisionId,
  said: d.said,
  why: d.why,
  at: d.at,
  by: called(d.by),
  facts: d.facts,
  company: d.company?.name ?? null,
  ...('rule' in d
    ? { rule: d.rule, label: d.label, workflow: d.workflow, step: d.step, until: d.until ?? null, takenBack: d.takenBack?.at ?? null }
    : {}),
});

export function registerPrecedentRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/precedents';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Here> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig, env };
  };
  const shown = async (c: Here, me: string) => {
    const called = calledBy(c, me);
    const [rows, all, rules] = [await waiting(c, me), await allDecisions(c), await ruleRecords(c)];
    return {
      days: PRECEDENT_LIMITS.days,
      waiting: rows.map((r) => ({
        rule: r.rule,
        because: rules.find((x) => x.policy.policyId === r.policyId)?.policy.because ?? '',
        row: r.row,
        runId: r.runId,
        at: r.at,
        label: r.label,
        workflowId: r.workflowId,
        workflow: r.workflow,
        step: r.step,
        facts: r.facts,
        // what the rule needs and the row does not say: it asks then too, because XO could not check it
        missing: factsNamed(r.when).filter((n) => r.facts[n] === undefined),
        company: r.company?.name ?? null,
        record: r.record,
        before: r.before.map((n) => ({ ...decisionView(n.decision, called), sameCompany: n.sameCompany })),
      })),
      decisions: all.slice(0, 200).map((d) => decisionView(d, called)),
      rules: rules.map((r) => ({
        policyId: r.policy.policyId,
        name: r.policy.name,
        inWords: asksInWords(r.policy),
        record: r.record,
        better: r.better === undefined ? null : { ...r.better, inWords: asksInWords(r.policy, r.better.when) },
      })),
    };
  };

  router.get(base, async (req) => json(200, await shown(await may(req, 'read'), callerIdentityId(req))));
  router.post(base, async (req) => {
    const c = await may(req, 'review', 'decide on a row a rule left for a person');
    const b = await readBody(req);
    const said = b['say'] === 'go_ahead' || b['say'] === 'no' ? b['say'] : bad('"say" is go_ahead or no');
    const days = b['days'];
    if (days !== undefined && (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > PRECEDENT_LIMITS.maxDays))
      bad(`"days" is from 1 to ${PRECEDENT_LIMITS.maxDays}`);
    const d = await decide(
      c,
      {
        rule: text(b['rule'], 'rule', 80),
        row: text(b['row'], 'row', 64),
        runId: text(b['runId'], 'runId', 120),
        said: said as Decision['said'],
        why: text(b['why'], 'why', 500),
        ...(days !== undefined ? { days: days as number } : {}),
      },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'rule.decided',
      result: 'succeeded',
      target: { kind: 'precedent', id: d.decisionId },
      detail: { said: d.said, policyId: d.policyId, workflowId: d.workflowId, runId: d.runId },
    });
    return json(201, await shown(c, callerIdentityId(req)));
  });
  router.post(`${base}/:decisionId/undo`, async (req) => {
    const c = await may(req, 'review', 'take a decision back');
    const d = await takeBack(c, req.params['decisionId'] ?? '', callerIdentityId(req));
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'rule.decision_undone',
      result: 'succeeded',
      target: { kind: 'precedent', id: d.decisionId },
    });
    return json(200, await shown(c, callerIdentityId(req)));
  });
  router.post(`${base}/rules/:policyId`, async (req) => {
    const c = await may(req, 'manage', 'change a rule of the organisation');
    const actor = requirePrincipal(req);
    const r = await takeBetter(c, req.params['policyId'] ?? '', text((await readBody(req))['when'], 'when', 500), {
      id: actor.id,
      kind: actor.kind,
    });
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'organisation.policy_set',
      result: 'succeeded',
      target: { kind: 'organisation-policy', id: r.policyId },
      detail: { from: 'precedents' },
    });
    return json(200, await shown(c, callerIdentityId(req)));
  });
}
