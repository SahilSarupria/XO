/**
 * ADR 0092 — a design's capability steps: what the goal needs, read from its own clauses; the means this workspace may use for
 * each, found among the capability contracts; and what stands in the way of the rest. The rows a design reads (their columns and
 * roles, from the organisation model where it knows them) decide which inputs can be filled.
 */
import {
  discover,
  readNeeds,
  synthesize,
  type CapabilityPlan,
  type Need,
  type ResolvedCapability,
  type Role,
  type RowShape,
  type WorkspaceMeans,
} from '@xo/capability-registry';
import { asPipeline, layoutSimilarity, type AnyBoundPlan, type OrganisationModel } from '@xo/understanding';

/** The rows a plan ends with, as the registry reads them: each column's role, and whether rows carry their files. */
export function rowShapeOf(plan: AnyBoundPlan, headers: readonly string[], org?: OrganisationModel): RowShape {
  const p = asPipeline(plan);
  const records = p.stages.find((s) => s.op === 'records');
  const layout = records !== undefined && 'layout' in records ? (records.layout as readonly string[]) : undefined;
  const entity =
    org !== undefined && layout !== undefined
      ? [...org.entityTypes]
          .map((e) => ({ e, s: layoutSimilarity(e.layout, layout) }))
          .filter((x) => x.s >= 0.8)
          .sort((a, b) => b.s - a.s)[0]?.e
      : undefined;
  const roles = new Map<string, Role>((entity?.attributes ?? []).map((a) => [a.header, a.role as Role]));
  // when the organisation model does not know a column, its name is the only clue left; a goal's wording never sets a role
  const guess = (h: string): Role =>
    /e-?mail/i.test(h) ? 'email' : /phone|mobile/i.test(h) ? 'phone' : /\b(?:id|no|number|code|ref)\b/i.test(h) ? 'identifier' : 'text';
  const label = entity?.name ?? (records !== undefined && 'label' in records ? (records.label as string) : undefined);
  return {
    columns: headers.map((h) => ({ header: h, role: roles.get(h) ?? guess(h) })),
    files: p.stages.some((s) => s.op === 'match_files'),
    ...(label !== undefined ? { label } : {}),
  };
}

/**
 * The capability plan for a design. Needs XO's own plan steps already meet (an email to every row, a report, a destination,
 * an alert) stay with those steps; only what they cannot do becomes a capability step.
 */
export function capabilityPlanFor(i: {
  readonly goal: string;
  readonly plan: AnyBoundPlan;
  readonly headers: readonly string[];
  readonly org?: OrganisationModel;
  readonly means: WorkspaceMeans;
  readonly resolved: readonly ResolvedCapability[];
  /** The goal's needs when a model already proposed some (ADR 0093, propose.ts); otherwise read from the goal's own words. */
  readonly needs?: readonly Need[];
}): CapabilityPlan & { readonly rows: RowShape } {
  const p = asPipeline(i.plan);
  const rows = rowShapeOf(i.plan, i.headers, i.org);
  const discoveries = discover(
    i.needs ??
      readNeeds(
        i.goal,
        i.resolved.map((r) => r.contract),
      ).needs,
    i.resolved,
    rows,
    i.means,
  );
  const plan = synthesize(discoveries, rows, {
    nativeHandled: (_need, c) =>
      (c.id === 'communication.email.send' && p.message !== undefined) ||
      (c.id === 'communication.alert.send' && p.alert !== undefined) ||
      ((c.id === 'communication.webhook.post' || c.id === 'communication.chat.post') && p.destination !== undefined) ||
      (c.id === 'monitoring.report.write' && p.report !== undefined) ||
      (c.id === 'documents.file.archive' && p.filing !== undefined),
    // a change is undone only by an operation the same integration declared and a manager checked
    undoOf: ({ undo, means }) =>
      means.integrationId === undefined
        ? undefined
        : i.means.integrations
            .find((x) => x.integrationId === means.integrationId)
            ?.operations.find((o) => o.capability === undo && o.verified)?.operationId,
  });
  return { ...plan, rows };
}
