/**
 * ADR 0082 — what Studio reads about workflows XO constructs on the engine: designs (approvals and procedures) with their steps,
 * evidence and warnings; installed constructed workflows; a run with what waits for a person; an approval workflow's register.
 */
import { arr, obj, optStr, str, strArr } from './wire';

export interface WorkflowDesignView {
  readonly designId: string;
  readonly digest: string;
  readonly name: string;
  readonly kind: 'approval' | 'procedure';
  readonly steps: readonly string[];
  readonly evidence: readonly string[];
  readonly warnings: readonly string[];
  readonly notBuilt: readonly string[];
}
export interface ConstructedWorkflowView {
  readonly workflowId: string;
  readonly name: string;
  readonly kind: 'approval' | 'procedure';
  readonly approvedAt: string;
}
export interface ConstructedRunView {
  readonly runId: string;
  readonly state: string;
  readonly escalation?: string;
  readonly waitingFor: readonly { readonly runId: string; readonly approvalId: string; readonly summary: string }[];
}
export interface DecisionView {
  readonly id: string;
  readonly outcome: string;
  readonly approver?: string;
}

const kindOf = (v: unknown, at: string): 'approval' | 'procedure' => {
  const k = str(v, at);
  if (k !== 'approval' && k !== 'procedure') throw new Error(`${at} is approval or procedure`);
  return k;
};

export function parseDesigns(v: unknown): WorkflowDesignView[] {
  return arr(obj(v, 'body')['designs'], 'designs').map((x, i) => {
    const d = obj(x, `designs[${i}]`);
    const t = obj(d['trace'], `designs[${i}].trace`);
    return {
      designId: str(d['designId'], `designs[${i}].designId`),
      digest: str(d['digest'], `designs[${i}].digest`),
      name: str(d['name'], `designs[${i}].name`),
      kind: kindOf(t['kind'], `designs[${i}].trace.kind`),
      steps: strArr(t['steps'] ?? [], `designs[${i}].trace.steps`),
      evidence: strArr(t['evidence'] ?? [], `designs[${i}].trace.evidence`),
      warnings: strArr(t['warnings'] ?? [], `designs[${i}].trace.warnings`),
      notBuilt: strArr(t['notBuilt'] ?? [], `designs[${i}].trace.notBuilt`),
    };
  });
}

export function parseConstructedWorkflows(v: unknown): ConstructedWorkflowView[] {
  return arr(obj(v, 'body')['workflows'], 'workflows').map((x, i) => {
    const w = obj(x, `workflows[${i}]`);
    return {
      workflowId: str(w['workflowId'], `workflows[${i}].workflowId`),
      name: str(w['name'], `workflows[${i}].name`),
      kind: kindOf(obj(w['trace'], `workflows[${i}].trace`)['kind'], `workflows[${i}].trace.kind`),
      approvedAt: str(w['approvedAt'], `workflows[${i}].approvedAt`),
    };
  });
}

/** A run, or undefined when there was nothing to run (an approval workflow with no undecided requests), with why. */
export function parseConstructedRun(v: unknown): { run?: ConstructedRunView; why?: string } {
  const b = obj(v, 'body');
  if (b['run'] === null || b['run'] === undefined) {
    const why = optStr(b['why'], 'why');
    return why !== undefined ? { why } : {};
  }
  const r = obj(b['run'], 'run');
  const e = r['escalation'] === undefined ? undefined : obj(r['escalation'], 'run.escalation');
  return {
    run: {
      runId: str(r['runId'], 'run.runId'),
      state: str(r['state'], 'run.state'),
      ...(e !== undefined ? { escalation: `${str(e['code'], 'run.escalation.code')}: ${str(e['reason'], 'run.escalation.reason')}` } : {}),
      waitingFor: arr(r['waitingFor'] ?? [], 'run.waitingFor').map((x, i) => {
        const a = obj(x, `run.waitingFor[${i}]`);
        return {
          runId: str(a['runId'], `run.waitingFor[${i}].runId`),
          approvalId: str(a['approvalId'], `run.waitingFor[${i}].approvalId`),
          summary: str(a['summary'], `run.waitingFor[${i}].summary`),
        };
      }),
    },
  };
}

export function parseRegister(v: unknown): DecisionView[] {
  return arr(obj(v, 'body')['decisions'], 'decisions').map((x, i) => {
    const d = obj(x, `decisions[${i}]`);
    const approver = optStr(d['approver'], `decisions[${i}].approver`);
    return {
      id: str(d['id'], `decisions[${i}].id`),
      outcome: str(d['outcome'], `decisions[${i}].outcome`),
      ...(approver !== undefined ? { approver } : {}),
    };
  });
}
