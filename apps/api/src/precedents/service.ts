/**
 * ADR 0115 — a rule of the business asks for a person (`review`, ADR 0094). The person says go ahead or no, and why. Both are kept:
 *
 *   precedents/decisions/<pd_…>.json   the rule, the facts it read, the row (as a digest, with its label), what was said, why, by whom
 *
 * A go-ahead covers exactly the row it was given for, with the same values, until its day. XO then does what the workflow would do
 * with it, under the workflow's own approval like everything else. A rule that forbids cannot be set aside for one row (ADR 0094: a
 * prohibition is final); the rule itself is changed instead.
 */
import { createHash, randomBytes } from 'node:crypto';
import { factsNamed } from '@xo/capability-layer';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { better, closest, trackRecord, type Better, type Decision, type Fact, type Near, type TrackRecord } from '@xo/precedents';
import { companyIn, knownCompanies, type Here } from '../companies/known.js';
import { factName, FOR_A_PERSON, listPolicies, statePolicy, type Policy, type PolicyOutcome } from '../organisation/policies.js';
import { listDocs, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';

const store = (c: Here) => workspaceStateStore(c.workspace, c.dataConfig);
const ID = /^pd_[0-9a-f]{20}$/;
const FOLDER = 'precedents/decisions';
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
export const PRECEDENT_LIMITS = { days: 90, maxDays: 365, lookBackDays: 30, decisions: 20_000 } as const;

/** What a rule asked about one row, kept with the run that left it for a person. */
export interface AskedOfRow {
  readonly policyId: string;
  readonly rule: string;
  readonly when: string;
  readonly facts: Readonly<Record<string, Fact>>;
  readonly row: string;
  readonly company?: { readonly fact: string; readonly name: string };
}
export interface KeptDecision extends Decision {
  readonly schema: 'xo.precedent.v1';
  readonly policyId: string;
  readonly rule: string;
  readonly when: string;
  readonly row: string;
  readonly label: string;
  readonly workflowId: string;
  readonly workflow: string;
  readonly runId: string;
  /** What the step would do with it. */
  readonly step: string;
  /** A go-ahead covers the row until this day. */
  readonly until?: string;
  readonly takenBack?: { readonly at: string; readonly by: string };
}

const canon = (o: Readonly<Record<string, unknown>>) => JSON.stringify(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
/** A row as its source gives it. Anything in it changed makes it another row. */
export const rowDigest = (values: Readonly<Record<string, string>>): string =>
  createHash('sha256').update(canon(values)).digest('hex').slice(0, 32);
const ruleKey = (name: string) => name.trim().toLowerCase();
const sameFacts = (a: Readonly<Record<string, Fact>>, b: Readonly<Record<string, Fact>>) => canon(a) === canon(b);

export const allDecisions = async (c: Here): Promise<KeptDecision[]> =>
  (await listDocs<KeptDecision>(store(c), FOLDER)).sort((a, b) => b.at.localeCompare(a.at));
const live = (d: KeptDecision, today: string) => d.takenBack === undefined && (d.until === undefined || today <= d.until);

// ---- in a run -------------------------------------------------------------------------------------------------------------------

export interface RowExceptions {
  /** Whether a person said go ahead for this row under this rule, with the facts as they are now. */
  readonly setAside: (p: Policy, facts: Readonly<Record<string, unknown>>) => boolean;
  /** The person's no, when there is one: the row is not asked about again. */
  readonly refusal: (p: Policy, facts: Readonly<Record<string, unknown>>) => KeptDecision | undefined;
  readonly asked: (p: Policy, facts: Readonly<Record<string, unknown>>) => AskedOfRow;
}
const factsFor = (p: Pick<Policy, 'when'>, facts: Readonly<Record<string, unknown>>): Record<string, Fact> =>
  Object.fromEntries(
    factsNamed(p.when).flatMap((n) => {
      const v = facts[n];
      return typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' ? [[n, v] as const] : [];
    }),
  );
/** For one run: what was decided before, held against each row. */
export async function exceptionsFor(c: Here, now = new Date()): Promise<(values: Readonly<Record<string, string>>) => RowExceptions> {
  const today = now.toISOString().slice(0, 10);
  const all = (await allDecisions(c)).filter((d) => live(d, today));
  const known = await knownCompanies(c);
  const by = new Map<string, KeptDecision[]>();
  for (const d of all) by.set(`${ruleKey(d.rule)}|${d.row}`, [...(by.get(`${ruleKey(d.rule)}|${d.row}`) ?? []), d]);
  return (values) => {
    const row = rowDigest(values);
    // the latest word on this row under this rule, for the rule as it is now
    const find = (p: Policy, facts: Readonly<Record<string, unknown>>) =>
      by.get(`${ruleKey(p.name)}|${row}`)?.find((d) => d.when === p.when && sameFacts(d.facts, factsFor(p, facts)));
    return {
      setAside: (p, facts) => p.effect === 'review' && find(p, facts)?.said === 'go_ahead',
      refusal: (p, facts) => {
        const d = find(p, facts);
        return d?.said === 'no' ? d : undefined;
      },
      asked: (p, facts) => {
        const who = companyIn(values, known);
        return {
          policyId: p.policyId,
          rule: p.name,
          when: p.when,
          facts: factsFor(p, facts),
          row,
          ...(who !== undefined ? { company: { fact: factName(who.column), name: who.name } } : {}),
        };
      },
    };
  };
}

const saidNo = (d: KeptDecision) => `a person looked at it on ${d.at.slice(0, 10)} and said no: ${d.why}`;
/** Whether a reason kept with a row is a person's no. */
export const saysNo = (why: string): boolean => /: a person looked at it on \d{4}-\d{2}-\d{2} and said no: /.test(why);
/** What a stopped decision says for itself: for a person to look at, or, where somebody already said no, that and why. */
export function stopSaid(stop: PolicyOutcome, facts: Readonly<Record<string, unknown>>, ex: RowExceptions | undefined): string {
  if (stop.outcome !== 'review') return `withheld by ${stop.why}`;
  const no = ex?.refusal(stop.policy, facts);
  return no === undefined ? `${FOR_A_PERSON}${stop.why}` : `withheld by the organisation’s rule “${stop.policy.name}”: ${saidNo(no)}`;
}

// ---- what waits for a person -----------------------------------------------------------------------------------------------------

export interface WaitingRow extends AskedOfRow {
  readonly workflowId: string;
  readonly workflow: string;
  readonly runId: string;
  readonly at: string;
  readonly use: string;
  readonly step: string;
  readonly label: string;
}
/** The rows the rules left for a person in the last month and nobody has decided, the latest run's word on each. */
export async function waitingRows(c: Here, by: string, now = new Date()): Promise<WaitingRow[]> {
  const { constructedWorkflowsStore, planContextOf } = await import('../routes/constructed-workflow-routes.js');
  const { listRunBatches } = await import('../goals/operations.js');
  const { readCapabilityRun } = await import('../capabilities/operations.js');
  const today = now.toISOString().slice(0, 10);
  const decided = (await allDecisions(c)).filter((d) => live(d, today));
  const rules = new Map((await listPolicies(c.workspace, c.dataConfig)).map((p) => [ruleKey(p.name), p]));
  const since = new Date(now.getTime() - PRECEDENT_LIMITS.lookBackDays * 86_400_000).toISOString();
  const pc = planContextOf({ dataConfig: c.dataConfig, env: c.env }, c.workspace, by);
  const out: WaitingRow[] = [];
  for (const wf of (await constructedWorkflowsStore(c.workspace, c.dataConfig).list()).slice(0, 200)) {
    const uses = wf.trace.capabilities?.uses ?? [];
    if (uses.length === 0) continue;
    const seen = new Set<string>();
    for (const b of (await listRunBatches(pc, wf.workflowId, since)).slice(0, 20)) {
      const run = await readCapabilityRun(pc, wf.workflowId, b.runId);
      const left = (run.left ?? []).filter((l) => l.asked !== undefined);
      for (const l of left) {
        const a = l.asked!;
        const k = `${ruleKey(a.rule)}|${a.row}|${l.use}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const rule = rules.get(ruleKey(a.rule));
        // a rule retired or reworded since asks for itself, in the next run
        if (rule === undefined || rule.effect !== 'review' || rule.when !== a.when) continue;
        if (decided.some((d) => ruleKey(d.rule) === ruleKey(a.rule) && d.row === a.row && d.when === a.when && sameFacts(d.facts, a.facts)))
          continue;
        out.push({
          ...a,
          policyId: rule.policyId,
          workflowId: wf.workflowId,
          workflow: wf.name,
          runId: b.runId,
          at: b.at,
          use: l.use,
          step: uses.find((u) => u.id === l.use)?.title ?? 'its next step',
          label: l.label,
        });
      }
      // a later run that did not leave a row settled it, or no longer has it: older runs say nothing new about any row of this one
      for (const item of b.batch.items)
        for (const u of uses) for (const p of rules.values()) seen.add(`${ruleKey(p.name)}|${rowDigest(item.values)}|${u.id}`);
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export interface WaitingView extends WaitingRow {
  readonly before: readonly Near[];
  readonly record: TrackRecord;
}
export async function waiting(c: Here, by: string, now = new Date()): Promise<WaitingView[]> {
  const rows = await waitingRows(c, by, now);
  if (rows.length === 0) return [];
  const all = (await allDecisions(c)).filter((d) => d.takenBack === undefined);
  return rows.map((r) => {
    const mine = all.filter((d) => ruleKey(d.rule) === ruleKey(r.rule));
    return {
      ...r,
      before: closest({ facts: r.facts, ...(r.company !== undefined ? { company: r.company } : {}) }, mine),
      record: trackRecord(mine),
    };
  });
}

export async function decide(
  c: Here,
  i: {
    readonly rule: string;
    readonly row: string;
    readonly runId: string;
    readonly said: Decision['said'];
    readonly why: string;
    readonly days?: number;
  },
  by: string,
  now = new Date(),
): Promise<KeptDecision> {
  const r = (await waitingRows(c, by, now)).find((x) => ruleKey(x.rule) === ruleKey(i.rule) && x.row === i.row && x.runId === i.runId);
  if (r === undefined) throw new NotFoundError('this row does not wait for a person any more: it was decided, or a later run changed it');
  const d: KeptDecision = {
    schema: 'xo.precedent.v1',
    decisionId: `pd_${randomBytes(10).toString('hex')}`,
    said: i.said,
    why: i.why,
    by,
    at: now.toISOString(),
    facts: r.facts,
    ...(r.company !== undefined ? { company: r.company } : {}),
    policyId: r.policyId,
    rule: r.rule,
    when: r.when,
    row: r.row,
    label: r.label,
    workflowId: r.workflowId,
    workflow: r.workflow,
    runId: r.runId,
    step: r.step,
    ...(i.said === 'go_ahead'
      ? { until: new Date(now.getTime() + (i.days ?? PRECEDENT_LIMITS.days) * 86_400_000).toISOString().slice(0, 10) }
      : {}),
  };
  await updateDoc<KeptDecision>(store(c), c.workspace.workspaceId, `${FOLDER}/${d.decisionId}.json`, () => d);
  return d;
}
/** Takes a decision back: the rule asks again from the next run on. It stays on record as taken back. */
export async function takeBack(c: Here, id: string, by: string, now = new Date()): Promise<KeptDecision> {
  if (!ID.test(id)) throw new NotFoundError('no such decision');
  const next = await updateDoc<KeptDecision>(store(c), c.workspace.workspaceId, `${FOLDER}/${id}.json`, (cur) => {
    if (cur === undefined) throw new NotFoundError('no such decision');
    return cur.takenBack !== undefined ? undefined : { ...cur, takenBack: { at: now.toISOString(), by } };
  });
  return next!;
}

// ---- the rules, by what people did with them ------------------------------------------------------------------------------------

export interface RuleRecord {
  readonly policy: Policy;
  readonly record: TrackRecord;
  readonly better?: Better;
}
/** Every rule that asks for a person, with what people said since it was last worded, and a better one where they show it. */
export async function ruleRecords(c: Here): Promise<RuleRecord[]> {
  const all = (await allDecisions(c)).filter((d) => d.takenBack === undefined);
  return (await listPolicies(c.workspace, c.dataConfig))
    .filter((p) => p.effect === 'review')
    .map((policy) => {
      const mine = all.filter((d) => ruleKey(d.rule) === ruleKey(policy.name) && d.when === policy.when);
      const b = better(policy.when, mine);
      return { policy, record: trackRecord(mine), ...(b !== undefined ? { better: b } : {}) };
    });
}
/** A manager takes the better rule: the same rule, with the condition the decisions show. */
export async function takeBetter(
  c: Here,
  policyId: string,
  when: string,
  actor: { readonly id: string; readonly kind: string },
): Promise<{ readonly policyId: string }> {
  const r = (await ruleRecords(c)).find((x) => x.policy.policyId === policyId);
  if (r === undefined) throw new NotFoundError('no such rule');
  if (r.better?.when !== when) return refuse('this is not what the decisions show any more: look at it again', 'changed');
  const { policyId: _p, statedAt: _s, basis: _b, ...input } = r.policy;
  return statePolicy(c.workspace, c.dataConfig, actor, { ...input, when });
}
