/**
 * ADR 0082 — what Studio reads about workflows XO constructs on the engine: designs (approvals and procedures) with their steps,
 * evidence and warnings; installed constructed workflows; a run with what waits for a person; an approval workflow's register.
 */
import { arr, bool, num, obj, optStr, str, strArr, WireParseError } from './wire';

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
  /** ADR 0090: the first rows it would work on today, an alert it would send, where rows would go. */
  readonly table?: TableView;
  readonly alertPreview?: { readonly subject: string; readonly body: string };
  readonly destination?: string;
  /**
   * ADR 0093/0094: who does each part that is not XO's own step: an installed XO (with the version the design pins), an
   * application or another system; whether it changes anything; the rows it is for; and other XOs that must agree.
   */
  readonly parts?: readonly DesignPartView[];
  /** G2d: parts that run at the same time (none waits for another), as groups of their titles. */
  readonly together?: readonly (readonly string[])[];
  /** ADR 0095: a job for an installed XO, a workflow alone, or judgment no installed XO gives; and why. */
  readonly classification?: ClassificationView;
  /** G6: an earlier design changed, and what that changed. */
  readonly edit?: DesignEditView;
  /** G2j: the kinds of goal it is, whether each has passed its release test here, and whether it may be approved. */
  readonly release?: DesignReleaseView;
  /** The workflow it was approved as. */
  readonly approvedAs?: string;
}
export interface DesignReleaseView {
  readonly gate: 'off' | 'warn' | 'enforce';
  readonly released: boolean;
  readonly approvable: boolean;
  readonly kinds: readonly { readonly kind: string; readonly released: boolean; readonly why: string }[];
}
/** G6: what a change of a design changed: each step, the email and the schedule, and today's rows. */
export interface DesignEditView {
  readonly from: string;
  readonly read: 'words' | 'model' | 'editor';
  readonly instruction?: string;
  readonly understood: readonly string[];
  readonly changes: readonly {
    readonly kind: 'added' | 'removed' | 'changed';
    readonly what: string;
    readonly before?: string;
    readonly after?: string;
  }[];
  readonly rows: {
    readonly before: number;
    readonly after: number;
    readonly left: number;
    readonly added: number;
    readonly leftExamples: readonly string[];
    readonly addedExamples: readonly string[];
    readonly emails?: { readonly before: number; readonly after: number };
  };
  /** The workflow in use that approving this replaces. */
  readonly replaces?: string;
}
/** G6: what can be changed in a plan design, field by field. */
export interface DesignEditorView {
  readonly steps: readonly {
    readonly at: number;
    readonly op: string;
    readonly words: string;
    readonly removable: boolean;
    readonly filter?: { readonly column: string; readonly test: string; readonly value?: string | number; readonly days?: number };
    readonly sort?: { readonly column: string; readonly descending: boolean; readonly limit?: number };
  }[];
  readonly columns: readonly { readonly column: string; readonly holds: 'amount' | 'date' | 'text'; readonly values?: readonly string[] }[];
  readonly email?: {
    readonly subject: string;
    readonly body: string;
    readonly send: boolean;
    readonly attach: boolean;
    readonly canAttach: boolean;
  };
  readonly schedule: {
    readonly every: string;
    readonly at?: string;
    readonly weekday?: number;
    readonly day?: number;
    readonly timezone?: string;
  } | null;
  readonly wait: { readonly days?: number; readonly workingDays?: number } | null;
  readonly followUp: { readonly days?: number; readonly workingDays?: number } | null;
  readonly canWait: boolean;
  readonly canFollowUp: boolean;
}
/** G6: one change made in the editor, as the API reads it. */
export type DesignChange =
  | {
      readonly op: 'add_filter';
      readonly filter: { readonly column: string; readonly test: string; readonly value?: string | number; readonly days?: number };
    }
  | {
      readonly op: 'change_filter';
      readonly at: number;
      readonly filter: { readonly column: string; readonly test: string; readonly value?: string | number; readonly days?: number };
    }
  | { readonly op: 'remove_step'; readonly at: number }
  | { readonly op: 'sort'; readonly column: string; readonly descending: boolean; readonly limit?: number }
  | {
      readonly op: 'schedule';
      readonly schedule: {
        readonly every: string;
        readonly at?: string;
        readonly weekday?: number;
        readonly day?: number;
        readonly timezone?: string;
      } | null;
    }
  | { readonly op: 'sending'; readonly send: boolean }
  | { readonly op: 'attach'; readonly attach: boolean }
  | { readonly op: 'wording'; readonly subject?: string; readonly body?: string }
  | { readonly op: 'wait'; readonly wait: { readonly days?: number; readonly workingDays?: number } | null }
  | { readonly op: 'follow_up'; readonly followUp: { readonly days?: number; readonly workingDays?: number } | null };
export interface DesignPartView {
  readonly title: string;
  readonly by: string;
  readonly version?: string;
  readonly changes: boolean;
  readonly when?: string;
  readonly agreeWith: readonly string[];
}
export interface TableView {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly total: number;
}
export interface ConstructedWorkflowView {
  readonly workflowId: string;
  readonly name: string;
  readonly kind: ConstructedKind;
  readonly approvedAt: string;
  readonly sends?: boolean;
  readonly keepsTable?: boolean;
  /** ADR 0090: emails its own people (needs the sending switch too). */
  readonly alerts?: boolean;
  /** ADR 0090: sends rows to a destination (after approval). */
  readonly destination?: string;
  /** ADR 0090: runs on its own (in words), when it does. */
  readonly runsOnItsOwn?: boolean;
  /** G6: the design it was approved from (a change starts there). */
  readonly designId?: string;
  /** G6: a changed version took its place; it starts no more runs. */
  readonly replacedBy?: string;
  /** G6: the version it replaced. */
  readonly replaces?: string;
}
/** One approval a run waits for: what it says, and the digest of what the person is shown (sent back with their decision). */
export interface WaitingApproval {
  readonly runId: string;
  readonly approvalId: string;
  /** The step that waits (X9: `confirm_<use>` is a person confirming answers a model drafted). */
  readonly step?: string;
  readonly summary: string;
  readonly digest: string;
}
export interface ConstructedRunView {
  readonly runId: string;
  readonly state: string;
  readonly escalation?: string;
  /** What the run's steps reported (records read, drafted, sent, the send's outcome). */
  readonly outputs?: Readonly<Record<string, unknown>>;
  readonly waitingFor: readonly WaitingApproval[];
  /** ADR 0097: a cancel asked for (applied once the run acted on it). */
  readonly cancellation?: { readonly by: string; readonly at: string; readonly reason?: string; readonly applied: boolean };
  /** ADR 0097: XO found the run stopped in the middle of a step and picked it up again. */
  readonly interrupted?: { readonly at: string; readonly steps: readonly string[]; readonly outcome?: string; readonly reason?: string };
  /** ADR 0097: why a failed run failed. */
  readonly failure?: { readonly step: string; readonly code: string; readonly message: string };
  /** ADR 0097: how a batch's items ended. */
  readonly items?: {
    readonly total: number;
    readonly completed: number;
    readonly failed: number;
    readonly escalated: number;
    readonly cancelled: number;
    readonly notStarted: number;
  };
  /** ADR 0097: how a plan's sends and changes ended. */
  readonly delivery?: { readonly sent: number; readonly notSent: number; readonly inDoubt: number; readonly outcome: string };
  readonly retryOf?: string;
  readonly retries?: readonly string[];
  /** How many things a retry would run again (only on a finished run). */
  readonly retriable?: number;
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
    ...(t['table'] !== undefined ? { table: tableOf(t['table'], `${at}.trace.table`) } : {}),
    ...(t['alertPreview'] !== undefined
      ? (() => {
          const a = obj(t['alertPreview'], `${at}.trace.alertPreview`);
          return { alertPreview: { subject: str(a['subject'], 'alertPreview.subject'), body: str(a['body'], 'alertPreview.body') } };
        })()
      : {}),
    ...(plan?.['destination'] !== undefined
      ? { destination: str(obj(plan['destination'], 'destination')['name'], 'destination.name') }
      : {}),
    ...(t['capabilities'] !== undefined ? { parts: partsOf(t['capabilities'], `${at}.trace.capabilities`) } : {}),
    ...(t['capabilities'] !== undefined ? togetherOf(t['capabilities'], `${at}.trace.capabilities`) : {}),
    ...(t['classification'] !== undefined
      ? { classification: parseClassification(t['classification'], `${at}.trace.classification`) }
      : {}),
    ...(d['edit'] !== undefined ? { edit: parseDesignEdit(d['edit'], `${at}.edit`) } : {}),
    ...(t['release'] !== undefined ? { release: parseRelease(t['release'], `${at}.trace.release`) } : {}),
    ...(d['approved'] !== undefined
      ? { approvedAs: str(obj(d['approved'], `${at}.approved`)['workflowId'], `${at}.approved.workflowId`) }
      : {}),
  };
}

const GATES = ['off', 'warn', 'enforce'] as const;
function parseRelease(v: unknown, at: string): DesignReleaseView {
  const r = obj(v, at);
  const gate = GATES.find((g) => g === r['gate']) ?? 'warn';
  return {
    gate,
    released: r['released'] === true,
    approvable: r['approvable'] !== false,
    kinds: arr(r['kinds'] ?? [], `${at}.kinds`).map((k, i) => {
      const o = obj(k, `${at}.kinds[${i}]`);
      return {
        kind: str(o['kind'], `${at}.kinds[${i}].kind`),
        released: o['released'] === true,
        why: str(o['why'] ?? '', `${at}.kinds[${i}].why`),
      };
    }),
  };
}

const READS = ['words', 'model', 'editor'] as const;
const KINDS = ['added', 'removed', 'changed'] as const;
export function parseDesignEdit(v: unknown, at = 'edit'): DesignEditView {
  const e = obj(v, at);
  const read = str(e['read'], `${at}.read`);
  if (!(READS as readonly string[]).includes(read)) throw new WireParseError(`${at}.read`, READS.join(' | '));
  const r = obj(e['rows'], `${at}.rows`);
  const emails = r['emails'] === undefined ? undefined : obj(r['emails'], `${at}.rows.emails`);
  const instruction = optStr(e['instruction'], `${at}.instruction`);
  const replaces = optStr(e['replaces'], `${at}.replaces`);
  return {
    from: str(e['from'], `${at}.from`),
    read: read as DesignEditView['read'],
    ...(instruction !== undefined ? { instruction } : {}),
    understood: strArr(e['understood'] ?? [], `${at}.understood`),
    changes: arr(e['changes'] ?? [], `${at}.changes`).map((x, i) => {
      const c = obj(x, `${at}.changes[${i}]`);
      const kind = str(c['kind'], `${at}.changes[${i}].kind`);
      if (!(KINDS as readonly string[]).includes(kind)) throw new WireParseError(`${at}.changes[${i}].kind`, KINDS.join(' | '));
      const before = optStr(c['before'], `${at}.changes[${i}].before`);
      const after = optStr(c['after'], `${at}.changes[${i}].after`);
      return {
        kind: kind as DesignEditView['changes'][number]['kind'],
        what: str(c['what'], `${at}.changes[${i}].what`),
        ...(before !== undefined ? { before } : {}),
        ...(after !== undefined ? { after } : {}),
      };
    }),
    rows: {
      before: num(r['before'], `${at}.rows.before`),
      after: num(r['after'], `${at}.rows.after`),
      left: num(r['left'], `${at}.rows.left`),
      added: num(r['added'], `${at}.rows.added`),
      leftExamples: strArr(r['leftExamples'] ?? [], `${at}.rows.leftExamples`),
      addedExamples: strArr(r['addedExamples'] ?? [], `${at}.rows.addedExamples`),
      ...(emails !== undefined
        ? { emails: { before: num(emails['before'], 'emails.before'), after: num(emails['after'], 'emails.after') } }
        : {}),
    },
    ...(replaces !== undefined ? { replaces } : {}),
  };
}

const HOLDS = ['amount', 'date', 'text'] as const;
export function parseDesignEditor(v: unknown): DesignEditorView {
  const b = obj(v, 'body');
  const period = (x: unknown, at: string) => {
    if (x === null || x === undefined) return null;
    const o = obj(x, at);
    return {
      ...(typeof o['days'] === 'number' ? { days: o['days'] } : {}),
      ...(typeof o['workingDays'] === 'number' ? { workingDays: o['workingDays'] } : {}),
    };
  };
  const email = b['email'] === undefined ? undefined : obj(b['email'], 'email');
  const schedule = b['schedule'] === null || b['schedule'] === undefined ? null : obj(b['schedule'], 'schedule');
  return {
    steps: arr(b['steps'], 'steps').map((x, i) => {
      const s = obj(x, `steps[${i}]`);
      const f = s['filter'] === undefined ? undefined : obj(s['filter'], `steps[${i}].filter`);
      const o = s['sort'] === undefined ? undefined : obj(s['sort'], `steps[${i}].sort`);
      return {
        at: num(s['at'], `steps[${i}].at`),
        op: str(s['op'], `steps[${i}].op`),
        words: str(s['words'], `steps[${i}].words`),
        removable: bool(s['removable'], `steps[${i}].removable`),
        ...(f !== undefined
          ? {
              filter: {
                column: str(f['column'], 'filter.column'),
                test: str(f['test'], 'filter.test'),
                ...(typeof f['value'] === 'string' || typeof f['value'] === 'number' ? { value: f['value'] } : {}),
                ...(typeof f['days'] === 'number' ? { days: f['days'] } : {}),
              },
            }
          : {}),
        ...(o !== undefined
          ? {
              sort: {
                column: str(o['column'], 'sort.column'),
                descending: o['descending'] === true,
                ...(typeof o['limit'] === 'number' ? { limit: o['limit'] } : {}),
              },
            }
          : {}),
      };
    }),
    columns: arr(b['columns'], 'columns').map((x, i) => {
      const c = obj(x, `columns[${i}]`);
      const holds = str(c['holds'], `columns[${i}].holds`);
      if (!(HOLDS as readonly string[]).includes(holds)) throw new WireParseError(`columns[${i}].holds`, HOLDS.join(' | '));
      return {
        column: str(c['column'], `columns[${i}].column`),
        holds: holds as DesignEditorView['columns'][number]['holds'],
        ...(c['values'] !== undefined ? { values: strArr(c['values'], `columns[${i}].values`) } : {}),
      };
    }),
    ...(email !== undefined
      ? {
          email: {
            subject: str(email['subject'], 'email.subject'),
            body: str(email['body'], 'email.body'),
            send: bool(email['send'], 'email.send'),
            attach: email['attach'] === true,
            canAttach: email['canAttach'] === true,
          },
        }
      : {}),
    schedule:
      schedule === null
        ? null
        : {
            every: str(schedule['every'], 'schedule.every'),
            ...(typeof schedule['at'] === 'string' ? { at: schedule['at'] } : {}),
            ...(typeof schedule['weekday'] === 'number' ? { weekday: schedule['weekday'] } : {}),
            ...(typeof schedule['day'] === 'number' ? { day: schedule['day'] } : {}),
            ...(typeof schedule['timezone'] === 'string' ? { timezone: schedule['timezone'] } : {}),
          },
    wait: period(b['wait'], 'wait'),
    followUp: period(b['followUp'], 'followUp'),
    canWait: b['canWait'] === true,
    canFollowUp: b['canFollowUp'] === true,
  };
}

export interface ClassificationView {
  readonly situation: 'workflow' | 'xo' | 'no_xo';
  readonly headline: string;
  readonly factors: readonly { readonly factor: string; readonly says: string }[];
  readonly xos: readonly { readonly name: string; readonly version: string }[];
  readonly gap?: { readonly needs: string };
  readonly proposalId?: string;
  readonly proposalStage?: string;
  readonly seen?: number;
}
function parseClassification(v: unknown, at: string): ClassificationView {
  const c = obj(v, at);
  const situation = str(c['situation'], `${at}.situation`);
  if (situation !== 'workflow' && situation !== 'xo' && situation !== 'no_xo')
    throw new WireParseError(`${at}.situation`, 'workflow | xo | no_xo');
  const gap = c['gap'] === undefined ? undefined : obj(c['gap'], `${at}.gap`);
  return {
    situation,
    headline: str(c['headline'], `${at}.headline`),
    factors: arr(c['factors'] ?? [], `${at}.factors`).map((x, i) => {
      const f = obj(x, `${at}.factors[${i}]`);
      return { factor: str(f['factor'], 'factor'), says: str(f['says'], 'says') };
    }),
    xos: arr(c['xos'] ?? [], `${at}.xos`).map((x, i) => {
      const o = obj(x, `${at}.xos[${i}]`);
      return { name: str(o['name'], 'name'), version: str(o['version'], 'version') };
    }),
    ...(gap !== undefined ? { gap: { needs: str(gap['needs'], 'needs') } } : {}),
    ...(typeof c['proposalId'] === 'string' ? { proposalId: c['proposalId'] } : {}),
    ...(typeof c['proposalStage'] === 'string' ? { proposalStage: c['proposalStage'] } : {}),
    ...(typeof c['seen'] === 'number' ? { seen: c['seen'] } : {}),
  };
}

/** ADR 0095: a proposal for an XO no installed one covers, at its stage. */
export interface XoProposalView {
  readonly proposalId: string;
  readonly name: string;
  readonly clause: string;
  readonly needs: string;
  readonly stage: string;
  readonly seenIn: readonly { readonly goal: string; readonly at: string }[];
  readonly history: readonly { readonly stage: string; readonly at: string; readonly note?: string }[];
  readonly knowledge?: readonly { readonly claimId: string; readonly text: string }[];
  readonly examples?: number;
  readonly draft?: { readonly version: string; readonly digest: string; readonly components: readonly string[] };
  readonly validation?: { readonly valid: boolean; readonly issues: readonly string[]; readonly benchmark: string };
  readonly review?: { readonly provenance: readonly string[]; readonly safety: readonly string[] };
  readonly installed?: { readonly version: string };
  readonly rejected?: string;
}
export function parseXoProposal(v: unknown, at = 'proposal'): XoProposalView {
  const p = obj(v, at);
  const draft = p['draft'] === undefined ? undefined : obj(p['draft'], `${at}.draft`);
  const val = p['validation'] === undefined ? undefined : obj(p['validation'], `${at}.validation`);
  const bench = val === undefined ? undefined : obj(val['benchmark'], `${at}.validation.benchmark`);
  const review = p['review'] === undefined ? undefined : obj(p['review'], `${at}.review`);
  return {
    proposalId: str(p['proposalId'], `${at}.proposalId`),
    name: str(p['name'], `${at}.name`),
    clause: str(p['clause'], `${at}.clause`),
    needs: str(p['needs'], `${at}.needs`),
    stage: str(p['stage'], `${at}.stage`),
    seenIn: arr(p['seenIn'] ?? [], `${at}.seenIn`).map((x) => {
      const o = obj(x, 'seenIn');
      return { goal: str(o['goal'], 'goal'), at: str(o['at'], 'at') };
    }),
    history: arr(p['history'] ?? [], `${at}.history`).map((x) => {
      const o = obj(x, 'history');
      return { stage: str(o['stage'], 'stage'), at: str(o['at'], 'at'), ...(typeof o['note'] === 'string' ? { note: o['note'] } : {}) };
    }),
    ...(Array.isArray(p['knowledge'])
      ? {
          knowledge: arr(p['knowledge'], 'knowledge').map((x) => {
            const o = obj(x, 'knowledge');
            return { claimId: str(o['claimId'], 'claimId'), text: str(o['text'], 'text') };
          }),
        }
      : {}),
    ...(Array.isArray(p['examples']) ? { examples: (p['examples'] as unknown[]).length } : {}),
    ...(draft !== undefined
      ? {
          draft: {
            version: str(draft['version'], 'version'),
            digest: str(draft['digest'], 'digest'),
            components: strArr(draft['components'] ?? [], 'components'),
          },
        }
      : {}),
    ...(val !== undefined && bench !== undefined
      ? {
          validation: {
            valid: val['valid'] === true,
            issues: strArr(val['issues'] ?? [], 'issues'),
            benchmark:
              bench['run'] === true
                ? `run on its ${Number(bench['cases'])} worked examples: ${Number(bench['agreed'])} answered as expected`
                : `not run: ${String(bench['why'] ?? '')}`,
          },
        }
      : {}),
    ...(review !== undefined
      ? { review: { provenance: strArr(review['provenance'] ?? [], 'provenance'), safety: strArr(review['safety'] ?? [], 'safety') } }
      : {}),
    ...(p['installed'] !== undefined ? { installed: { version: str(obj(p['installed'], 'installed')['version'], 'version') } } : {}),
    ...(p['rejected'] !== undefined ? { rejected: str(obj(p['rejected'], 'rejected')['why'], 'why') } : {}),
  };
}
export const parseXoProposals = (v: unknown): XoProposalView[] =>
  arr(obj(v, 'body')['proposals'] ?? [], 'proposals').map((x, i) => parseXoProposal(x, `proposals[${i}]`));
export function parseXoProposalDetail(v: unknown): { proposal: XoProposalView; knowledge: { claimId: string; text: string }[] } {
  const b = obj(v, 'body');
  return {
    proposal: parseXoProposal(b['proposal']),
    knowledge: arr(b['knowledge'] ?? [], 'knowledge').map((x) => {
      const o = obj(x, 'knowledge');
      return { claimId: str(o['claimId'], 'claimId'), text: str(o['text'], 'text') };
    }),
  };
}

/** G2d: the groups of parts that run at the same time, by their titles (use ids the parts do not name are left out). */
function togetherOf(v: unknown, at: string): { together?: string[][] } {
  const c = obj(v, at);
  if (c['together'] === undefined) return {};
  const titles = new Map(
    arr(c['uses'] ?? [], `${at}.uses`).map((x, i) => {
      const u = obj(x, `${at}.uses[${i}]`);
      return [str(u['id'], `${at}.uses[${i}].id`), str(u['title'], `${at}.uses[${i}].title`)] as const;
    }),
  );
  const together = arr(c['together'], `${at}.together`)
    .map((g, i) => strArr(g, `${at}.together[${i}]`).flatMap((id) => (titles.has(id) ? [titles.get(id)!] : [])))
    .filter((g) => g.length > 1);
  return together.length > 0 ? { together } : {};
}

function partsOf(v: unknown, at: string): DesignPartView[] {
  const c = obj(v, at);
  return arr(c['uses'] ?? [], `${at}.uses`).map((x, i) => {
    const u = obj(x, `${at}.uses[${i}]`);
    const m = obj(u['means'] ?? {}, `${at}.uses[${i}].means`);
    const pkg = m['package'] === undefined ? undefined : obj(m['package'], 'package');
    const when = u['when'] === undefined ? undefined : obj(u['when'], 'when');
    return {
      title: str(u['title'], 'title'),
      by: str(m['name'] ?? '', 'name'),
      ...(pkg !== undefined ? { version: str(pkg['version'], 'version') } : {}),
      changes: u['kind'] === 'effect',
      ...(when !== undefined ? { when: `${str(when['column'], 'column')} is ${str(when['is'], 'is')}` } : {}),
      agreeWith: arr(u['agree'] ?? [], 'agree').map((a) => str(obj(a, 'agree')['by'], 'by')),
    };
  });
}

function tableOf(v: unknown, at: string): TableView {
  const t = obj(v, at);
  return {
    headers: strArr(t['headers'] ?? [], `${at}.headers`),
    rows: arr(t['rows'] ?? [], `${at}.rows`).map((r, i) => strArr(r, `${at}.rows[${i}]`)),
    total: Number(t['total'] ?? 0),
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
      ...(plan?.['alert'] !== undefined ? { alerts: true } : {}),
      ...(plan?.['destination'] !== undefined
        ? { destination: str(obj(plan['destination'], 'destination')['name'], 'destination.name') }
        : {}),
      ...(plan?.['triggers'] !== undefined ? { runsOnItsOwn: true } : {}),
      ...(typeof w['designId'] === 'string' ? { designId: w['designId'] } : {}),
      ...(w['replacedBy'] !== undefined
        ? { replacedBy: str(obj(w['replacedBy'], `workflows[${i}].replacedBy`)['workflowId'], `workflows[${i}].replacedBy.workflowId`) }
        : {}),
      ...(typeof w['replaces'] === 'string' ? { replaces: w['replaces'] } : {}),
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
        const step = optStr(a['step'], `run.waitingFor[${i}].step`);
        return {
          runId: str(a['runId'], `run.waitingFor[${i}].runId`),
          approvalId: str(a['approvalId'], `run.waitingFor[${i}].approvalId`),
          ...(step !== undefined ? { step } : {}),
          summary: str(a['summary'], `run.waitingFor[${i}].summary`),
          digest: str(a['digest'], `run.waitingFor[${i}].digest`),
        };
      }),
      ...runControlOf(r),
    },
  };
}

/** ADR 0097: what a run says about a cancel, an interruption, a failure, its items and its retries. */
function runControlOf(r: Record<string, unknown>): Partial<ConstructedRunView> {
  const out: { -readonly [K in keyof ConstructedRunView]?: ConstructedRunView[K] } = {};
  if (r['cancellation'] !== undefined) {
    const c = obj(r['cancellation'], 'run.cancellation');
    const reason = optStr(c['reason'], 'run.cancellation.reason');
    out.cancellation = {
      by: str(c['by'], 'run.cancellation.by'),
      at: str(c['at'], 'run.cancellation.at'),
      ...(reason !== undefined ? { reason } : {}),
      applied: bool(c['applied'], 'run.cancellation.applied'),
    };
  }
  if (r['interrupted'] !== undefined) {
    const x = obj(r['interrupted'], 'run.interrupted');
    const outcome = optStr(x['outcome'], 'run.interrupted.outcome');
    const reason = optStr(x['reason'], 'run.interrupted.reason');
    out.interrupted = {
      at: str(x['at'], 'run.interrupted.at'),
      steps: strArr(x['steps'] ?? [], 'run.interrupted.steps'),
      ...(outcome !== undefined ? { outcome } : {}),
      ...(reason !== undefined ? { reason } : {}),
    };
  }
  if (r['failure'] !== undefined) {
    const f = obj(r['failure'], 'run.failure');
    out.failure = {
      step: str(f['step'], 'run.failure.step'),
      code: str(f['code'], 'run.failure.code'),
      message: str(f['message'], 'run.failure.message'),
    };
  }
  if (r['items'] !== undefined) {
    const n = obj(r['items'], 'run.items');
    const k = (name: string) => num(n[name] ?? 0, `run.items.${name}`);
    out.items = {
      total: k('total'),
      completed: k('completed'),
      failed: k('failed'),
      escalated: k('escalated'),
      cancelled: k('cancelled'),
      notStarted: k('notStarted'),
    };
  }
  if (r['delivery'] !== undefined) {
    const d = obj(r['delivery'], 'run.delivery');
    out.delivery = {
      sent: num(d['sent'], 'run.delivery.sent'),
      notSent: num(d['notSent'], 'run.delivery.notSent'),
      inDoubt: num(d['inDoubt'], 'run.delivery.inDoubt'),
      outcome: str(d['outcome'], 'run.delivery.outcome'),
    };
  }
  const retryOf = optStr(r['retryOf'], 'run.retryOf');
  if (retryOf !== undefined) out.retryOf = retryOf;
  if (r['retries'] !== undefined) out.retries = strArr(r['retries'], 'run.retries');
  if (r['retriable'] !== undefined) out.retriable = num(r['retriable'], 'run.retriable');
  return out;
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
  readonly table?: TableView;
  readonly calls: readonly { readonly label: string; readonly status: string; readonly why?: string }[];
  readonly alert?: string;
  readonly filed?: number;
  /** G2g: the documents this run files into a person's own drive, and what happened to each. */
  readonly filing?: PlanRunFilingView;
}

export interface PlanRunFilingView {
  /** "Google Drive of ops@acme.example". */
  readonly drive: string;
  readonly provider: string;
  /** Filed into the same folder before, so not prepared again. */
  readonly alreadyFiled: number;
  readonly notPrepared: readonly { readonly name: string; readonly why: string }[];
  readonly summary?: string;
  readonly files: readonly {
    readonly name: string;
    readonly folder: string;
    readonly size: number;
    /** prepared (waiting for the approval), filed, failed, unknown, or in_doubt (stopped while it was being filed). */
    readonly status: string;
    /** The name it has in the drive, once filed. */
    readonly filedAs?: string;
    /** What reading it back compared. */
    readonly checked?: string;
    readonly link?: string;
    readonly why?: string;
  }[];
}

const STATUSES = ['drafted', 'sent', 'in_doubt', 'failed', 'uncertain'] as const;

function filingOf(v: unknown): PlanRunFilingView {
  const f = obj(v, 'messages.filing');
  const summary = optStr(f['summary'], 'filing.summary');
  return {
    drive: str(f['drive'], 'filing.drive'),
    provider: str(f['provider'], 'filing.provider'),
    alreadyFiled: Number(f['alreadyFiled'] ?? 0),
    notPrepared: arr(f['notPrepared'] ?? [], 'filing.notPrepared').map((x, i) => {
      const n = obj(x, `filing.notPrepared[${i}]`);
      return { name: str(n['name'], 'name'), why: str(n['why'], 'why') };
    }),
    ...(summary !== undefined ? { summary } : {}),
    files: arr(f['files'] ?? [], 'filing.files').map((x, i) => {
      const d = obj(x, `filing.files[${i}]`);
      const filedAs = optStr(d['filedAs'], 'filedAs');
      const checked = optStr(d['checked'], 'checked');
      const link = optStr(d['link'], 'link');
      const why = optStr(d['why'], 'why');
      return {
        name: str(d['name'], 'name'),
        folder: str(d['folder'], 'folder'),
        size: Number(d['size'] ?? 0),
        status: str(d['status'], 'status'),
        ...(filedAs !== undefined ? { filedAs } : {}),
        ...(checked !== undefined ? { checked } : {}),
        // a link opens only on the drive's own https address
        ...(link !== undefined && link.startsWith('https://') ? { link } : {}),
        ...(why !== undefined ? { why } : {}),
      };
    }),
  };
}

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
    ...(m['table'] !== undefined ? { table: tableOf(m['table'], 'messages.table') } : {}),
    calls: arr(m['calls'] ?? [], 'messages.calls').map((x, i) => {
      const c = obj(x, `calls[${i}]`);
      const why = optStr(c['why'], `calls[${i}].why`);
      return { label: str(c['label'], 'label'), status: str(c['status'], 'status'), ...(why !== undefined ? { why } : {}) };
    }),
    ...(typeof m['alert'] === 'string' ? { alert: m['alert'] } : {}),
    ...(typeof m['filed'] === 'number' ? { filed: m['filed'] } : {}),
    ...(m['filing'] !== undefined ? { filing: filingOf(m['filing']) } : {}),
    sending: { state: s['state'] === 'on' ? 'on' : 'off', ...(credentialId !== undefined ? { credentialId } : {}) },
  };
}

/** ADR 0090: when a plan runs on its own. */
export interface PlanTriggersView {
  readonly words?: string;
  readonly onNew: boolean;
  readonly paused: boolean;
  readonly lastFiredAt?: string;
  readonly lastOutcome?: string;
}
export function parsePlanTriggers(v: unknown): PlanTriggersView {
  const t = obj(obj(v, 'body')['triggers'], 'triggers');
  const words = optStr(t['words'], 'triggers.words');
  const lastFiredAt = optStr(t['lastFiredAt'], 'triggers.lastFiredAt');
  const lastOutcome = optStr(t['lastOutcome'], 'triggers.lastOutcome');
  return {
    ...(words !== undefined ? { words } : {}),
    onNew: t['onNew'] === true,
    paused: t['paused'] === true,
    ...(lastFiredAt !== undefined ? { lastFiredAt } : {}),
    ...(lastOutcome !== undefined ? { lastOutcome } : {}),
  };
}

export interface PlanRunListItem {
  readonly runId: string;
  readonly state: string;
  readonly at: string;
  readonly trigger: string;
  readonly waiting: boolean;
}
/** G10: a run of any workflow built from a goal, for Home and Activity. */
export interface RecentPlanRunView {
  readonly workflowId: string;
  readonly name: string;
  readonly runId: string;
  readonly at: string;
  readonly trigger: string;
  readonly state: string;
  readonly waiting: number;
}
export function parseRecentPlanRuns(v: unknown): RecentPlanRunView[] {
  return arr(obj(v, 'body')['runs'] ?? [], 'runs').map((x, i) => {
    const r = obj(x, `runs[${i}]`);
    return {
      workflowId: str(r['workflowId'], `runs[${i}].workflowId`),
      name: str(r['name'], `runs[${i}].name`),
      runId: str(r['runId'], `runs[${i}].runId`),
      at: str(r['at'], `runs[${i}].at`),
      trigger: str(r['trigger'] ?? 'manual', `runs[${i}].trigger`),
      state: str(r['state'], `runs[${i}].state`),
      waiting: typeof r['waiting'] === 'number' ? r['waiting'] : 0,
    };
  });
}

export function parsePlanRuns(v: unknown): PlanRunListItem[] {
  return arr(obj(v, 'body')['runs'] ?? [], 'runs').map((x, i) => {
    const r = obj(x, `runs[${i}]`);
    return {
      runId: str(r['runId'], 'runId'),
      state: str(r['state'], 'state'),
      at: str(r['at'], 'at'),
      trigger: str(r['trigger'], 'trigger'),
      waiting: arr(r['waitingFor'] ?? [], 'waitingFor').length > 0,
    };
  });
}

/** ADR 0095: a run of a workflow built from a goal that waits for a person, from anywhere in the workspace. */
export interface PlanWaitingView {
  readonly workflowId: string;
  readonly name: string;
  readonly runId: string;
  readonly approvalId: string;
  readonly at: string;
  readonly summary: string;
  /** The digest of what a person deciding it is shown (ADR 0097). */
  readonly digest: string;
}
export function parsePlanWaiting(v: unknown): PlanWaitingView[] {
  return arr(obj(v, 'body')['waiting'] ?? [], 'waiting').map((x, i) => {
    const r = obj(x, `waiting[${i}]`);
    return {
      workflowId: str(r['workflowId'], 'workflowId'),
      name: str(r['name'], 'name'),
      runId: str(r['runId'], 'runId'),
      approvalId: str(r['approvalId'], 'approvalId'),
      at: str(r['at'], 'at'),
      summary: str(r['summary'], 'summary'),
      digest: str(r['digest'], 'digest'),
    };
  });
}

/** ADR 0090: a place outside XO rows may be sent to. */
export interface DestinationView {
  readonly destinationId: string;
  readonly name: string;
  readonly kind: 'webhook' | 'chat';
  readonly host: string;
}
export function parseDestinations(v: unknown): DestinationView[] {
  return arr(obj(v, 'body')['destinations'] ?? [], 'destinations').map((x, i) => {
    const d = obj(x, `destinations[${i}]`);
    return {
      destinationId: str(d['destinationId'], 'destinationId'),
      name: str(d['name'], 'name'),
      kind: d['kind'] === 'chat' ? 'chat' : 'webhook',
      host: str(d['host'], 'host'),
    };
  });
}

/** V7: what runs set aside, grouped by why. */
export interface SetAsideGroupView {
  readonly reason: string;
  readonly kind: 'row' | 'message' | 'change';
  readonly count: number;
  readonly items: readonly {
    readonly workflowId: string;
    readonly name: string;
    readonly runId: string;
    readonly at: string;
    readonly label: string;
  }[];
}
export interface SetAsideView {
  readonly days: number;
  readonly total: number;
  readonly groups: readonly SetAsideGroupView[];
}
const SET_ASIDE_KINDS = ['row', 'message', 'change'] as const;
export function parseSetAside(v: unknown): SetAsideView {
  const o = obj(v, 'body');
  return {
    days: typeof o['days'] === 'number' ? o['days'] : 30,
    total: typeof o['total'] === 'number' ? o['total'] : 0,
    groups: arr(o['groups'] ?? [], 'groups').map((g, i) => {
      const x = obj(g, `groups[${i}]`);
      const kind = SET_ASIDE_KINDS.find((k) => k === x['kind']) ?? 'row';
      return {
        reason: str(x['reason'], `groups[${i}].reason`),
        kind,
        count: typeof x['count'] === 'number' ? x['count'] : 0,
        items: arr(x['items'] ?? [], `groups[${i}].items`).map((it, j) => {
          const y = obj(it, `groups[${i}].items[${j}]`);
          return {
            workflowId: str(y['workflowId'], `groups[${i}].items[${j}].workflowId`),
            name: str(y['name'], `groups[${i}].items[${j}].name`),
            runId: str(y['runId'], `groups[${i}].items[${j}].runId`),
            at: str(y['at'], `groups[${i}].items[${j}].at`),
            label: str(y['label'], `groups[${i}].items[${j}].label`),
          };
        }),
      };
    }),
  };
}

/** V9: one approval the caller may decide now, with who has it and when it is due. */
export interface TaskView {
  readonly workflowId: string;
  readonly workflow: string;
  readonly runId: string;
  readonly approvalId: string;
  readonly summary: string;
  readonly requestedAt: string;
  readonly dueAt?: string;
  readonly overdue: boolean;
  readonly assignedTo?: string;
  readonly escalated: boolean;
  /** K9: assigned to the person the rule's words mean, by the people directory. */
  readonly byDirectory: boolean;
  /** Assigned to the caller, or to nobody in particular. */
  readonly mine: boolean;
}

export function parseTasks(v: unknown): TaskView[] {
  return arr(obj(v, 'body')['tasks'] ?? [], 'tasks').map((x, i) => {
    const t = obj(x, `tasks[${i}]`);
    const opt = (k: string) => (typeof t[k] === 'string' ? (t[k] as string) : undefined);
    const dueAt = opt('dueAt');
    const assignedTo = opt('assignedTo');
    return {
      workflowId: str(t['workflowId'], `tasks[${i}].workflowId`),
      workflow: typeof t['workflow'] === 'string' ? t['workflow'] : str(t['workflowId'], `tasks[${i}].workflowId`),
      runId: str(t['runId'], `tasks[${i}].runId`),
      approvalId: str(t['approvalId'], `tasks[${i}].approvalId`),
      summary: typeof t['summary'] === 'string' ? t['summary'] : '',
      requestedAt: str(t['requestedAt'], `tasks[${i}].requestedAt`),
      ...(dueAt !== undefined ? { dueAt } : {}),
      overdue: t['overdue'] === true,
      ...(assignedTo !== undefined ? { assignedTo } : {}),
      escalated: t['escalated'] === true,
      byDirectory: t['byDirectory'] === true,
      mine: t['mine'] === true,
    };
  });
}

/** V9: a task in words, for its row: who has it and when it is due. */
export function taskWords(t: TaskView, now: number = Date.now()): string {
  const parts: string[] = [];
  if (t.assignedTo !== undefined) parts.push(t.mine ? 'Assigned to you' : `Assigned to ${t.assignedTo}`);
  if (t.escalated) parts.push('escalated');
  if (t.dueAt !== undefined) {
    const ms = Date.parse(t.dueAt) - now;
    const hours = Math.round(Math.abs(ms) / 3_600_000);
    const span = hours < 1 ? 'under an hour' : hours < 48 ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : `${Math.round(hours / 24)} days`;
    parts.push(t.overdue || ms < 0 ? `overdue by ${span}` : `due in ${span}`);
  }
  return parts.join(' · ');
}
