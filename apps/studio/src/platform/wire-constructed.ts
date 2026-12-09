/**
 * ADR 0082 — what Studio reads about workflows XO constructs on the engine: designs (approvals and procedures) with their steps,
 * evidence and warnings; installed constructed workflows; a run with what waits for a person; an approval workflow's register.
 */
import { arr, obj, optStr, str, strArr } from './wire';

export type ConstructedKind = 'approval' | 'procedure' | 'plan';

/** One email a plan would draft (ADR 0089), as shown before approving. */
export interface PlanEmailView {
  readonly label: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly attachments: readonly string[];
}

export interface WorkflowDesignView {
  readonly designId: string;
  readonly digest: string;
  readonly name: string;
  readonly kind: ConstructedKind;
  readonly steps: readonly string[];
  readonly evidence: readonly string[];
  readonly warnings: readonly string[];
  readonly notBuilt: readonly string[];
  /** Plans (ADR 0089). */
  readonly origin?: 'goal' | 'model';
  readonly dropped?: readonly string[];
  readonly preview?: readonly PlanEmailView[];
  readonly modelNote?: string;
  readonly email?: { readonly subject: string; readonly body: string; readonly sends: boolean };
  readonly keepsTable?: boolean;
}
export interface ConstructedWorkflowView {
  readonly workflowId: string;
  readonly name: string;
  readonly kind: ConstructedKind;
  readonly approvedAt: string;
  readonly sends?: boolean;
  readonly keepsTable?: boolean;
}
export interface ConstructedRunView {
  readonly runId: string;
  readonly state: string;
  readonly escalation?: string;
  /** What the run's steps reported (records read, drafted, sent, the send's outcome). */
  readonly outputs?: Readonly<Record<string, unknown>>;
  readonly waitingFor: readonly { readonly runId: string; readonly approvalId: string; readonly summary: string }[];
}
export interface DecisionView {
  readonly id: string;
  readonly outcome: string;
  readonly approver?: string;
}

const kindOf = (v: unknown, at: string): ConstructedKind => {
  const k = str(v, at);
  if (k !== 'approval' && k !== 'procedure' && k !== 'plan') throw new Error(`${at} is approval, procedure or plan`);
  return k;
};

function previewOf(v: unknown, at: string): PlanEmailView[] {
  return arr(v ?? [], at).map((x, i) => {
    const m = obj(x, `${at}[${i}]`);
    return {
      label: str(m['label'], `${at}[${i}].label`),
      to: strArr(m['to'] ?? [], `${at}[${i}].to`),
      subject: str(m['subject'], `${at}[${i}].subject`),
      body: str(m['body'], `${at}[${i}].body`),
      attachments: arr(m['attachments'] ?? [], `${at}[${i}].attachments`).map((a, j) =>
        str(obj(a, `${at}[${i}].attachments[${j}]`)['name'], `${at}[${i}].attachments[${j}].name`),
      ),
    };
  });
}

/** One design from its wire form. */
export function parseDesign(x: unknown, at = 'design'): WorkflowDesignView {
  const d = obj(x, at);
  const t = obj(d['trace'], `${at}.trace`);
  const plan = t['plan'] === undefined ? undefined : obj(t['plan'], `${at}.trace.plan`);
  const message = plan?.['message'] === undefined ? undefined : obj(plan['message'], `${at}.trace.plan.message`);
  const origin = t['origin'];
  const modelNote = optStr(t['modelNote'], `${at}.trace.modelNote`);
  return {
    designId: str(d['designId'], `${at}.designId`),
    digest: str(d['digest'], `${at}.digest`),
    name: str(d['name'], `${at}.name`),
    kind: kindOf(t['kind'], `${at}.trace.kind`),
    steps: strArr(t['steps'] ?? [], `${at}.trace.steps`),
    evidence: strArr(t['evidence'] ?? [], `${at}.trace.evidence`),
    warnings: strArr(t['warnings'] ?? [], `${at}.trace.warnings`),
    notBuilt: strArr(t['notBuilt'] ?? [], `${at}.trace.notBuilt`),
    ...(origin === 'goal' || origin === 'model' ? { origin } : {}),
    ...(t['dropped'] !== undefined ? { dropped: strArr(t['dropped'], `${at}.trace.dropped`) } : {}),
    ...(t['preview'] !== undefined ? { preview: previewOf(t['preview'], `${at}.trace.preview`) } : {}),
    ...(modelNote !== undefined ? { modelNote } : {}),
    ...(message !== undefined
      ? {
          email: {
            subject: str(message['subject'], `${at}.trace.plan.message.subject`),
            body: str(message['body'], `${at}.trace.plan.message.body`),
            sends: message['send'] === true,
          },
        }
      : {}),
    ...(plan !== undefined ? { keepsTable: plan['report'] !== undefined } : {}),
  };
}

export function parseDesigns(v: unknown): WorkflowDesignView[] {
  return arr(obj(v, 'body')['designs'], 'designs').map((x, i) => parseDesign(x, `designs[${i}]`));
}

export function parseConstructedWorkflows(v: unknown): ConstructedWorkflowView[] {
  return arr(obj(v, 'body')['workflows'], 'workflows').map((x, i) => {
    const w = obj(x, `workflows[${i}]`);
    const t = obj(w['trace'], `workflows[${i}].trace`);
    const plan = t['plan'] === undefined ? undefined : obj(t['plan'], `workflows[${i}].trace.plan`);
    const message = plan?.['message'] === undefined ? undefined : obj(plan['message'], `workflows[${i}].trace.plan.message`);
    return {
      workflowId: str(w['workflowId'], `workflows[${i}].workflowId`),
      name: str(w['name'], `workflows[${i}].name`),
      kind: kindOf(t['kind'], `workflows[${i}].trace.kind`),
      approvedAt: str(w['approvedAt'], `workflows[${i}].approvedAt`),
      ...(message !== undefined ? { sends: message['send'] === true } : {}),
      ...(plan !== undefined ? { keepsTable: plan['report'] !== undefined } : {}),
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
      ...(r['outputs'] !== undefined && typeof r['outputs'] === 'object' && r['outputs'] !== null
        ? { outputs: r['outputs'] as Record<string, unknown> }
        : {}),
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

/** One email of a plan's run (ADR 0089), with what happened to it. */
export interface PlanRunEmailView extends PlanEmailView {
  readonly draftId: string;
  readonly status: 'drafted' | 'sent' | 'in_doubt' | 'failed' | 'uncertain';
  readonly why?: string;
}
export interface PlanRunView {
  readonly records: number;
  readonly read: number;
  readonly drafts: readonly PlanRunEmailView[];
  readonly notDrafted: readonly { readonly label: string; readonly why: string }[];
  readonly alreadySent: number;
  readonly sending: { readonly state: 'on' | 'off'; readonly credentialId?: string };
}

const STATUSES = ['drafted', 'sent', 'in_doubt', 'failed', 'uncertain'] as const;

export function parsePlanRun(v: unknown): PlanRunView {
  const b = obj(v, 'body');
  const m = obj(b['messages'], 'messages');
  const s = obj(b['sending'] ?? { state: 'off' }, 'sending');
  const credentialId = optStr(s['credentialId'], 'sending.credentialId');
  return {
    records: Number(m['records'] ?? 0),
    read: Number(m['read'] ?? 0),
    drafts: arr(m['drafts'] ?? [], 'messages.drafts').map((x, i) => {
      const d = obj(x, `drafts[${i}]`);
      const status = str(d['status'], `drafts[${i}].status`);
      const why = optStr(d['why'], `drafts[${i}].why`);
      return {
        draftId: str(d['draftId'], `drafts[${i}].draftId`),
        label: str(d['label'], `drafts[${i}].label`),
        to: strArr(d['to'] ?? [], `drafts[${i}].to`),
        subject: str(d['subject'], `drafts[${i}].subject`),
        body: str(d['body'], `drafts[${i}].body`),
        attachments: arr(d['attachments'] ?? [], `drafts[${i}].attachments`).map((a, j) =>
          str(obj(a, `drafts[${i}].attachments[${j}]`)['name'], 'name'),
        ),
        status: (STATUSES as readonly string[]).includes(status) ? (status as PlanRunEmailView['status']) : 'drafted',
        ...(why !== undefined ? { why } : {}),
      };
    }),
    notDrafted: arr(m['notDrafted'] ?? [], 'messages.notDrafted').map((x, i) => {
      const n = obj(x, `notDrafted[${i}]`);
      return { label: str(n['label'], 'label'), why: str(n['why'], 'why') };
    }),
    alreadySent: arr(m['alreadySent'] ?? [], 'messages.alreadySent').length,
    sending: { state: s['state'] === 'on' ? 'on' : 'off', ...(credentialId !== undefined ? { credentialId } : {}) },
  };
}
