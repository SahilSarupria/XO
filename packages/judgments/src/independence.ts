/**
 * What would happen to the business's work if a model, or every model, went away tomorrow. Worked out from what each workflow asked
 * in its last run, what is remembered and ruled now, and which other models have passed the business's own exam.
 */
export interface ModelRef {
  readonly provider: string;
  readonly model: string;
}
export interface WorkflowUse {
  readonly workflowId: string;
  readonly name: string;
  /** Questions its last run put to judgment steps, and how many of them would be decided now with no model. None: it has no such step. */
  readonly questions: number;
  readonly withoutModel: number;
  /** It has judgment steps, but no run yet to say how many questions they ask. */
  readonly notRunYet?: boolean;
  /** An installed XO in it judges with a model. That XO has a test suite of its own; this exam does not cover it. */
  readonly expertJudges?: boolean;
}
export type Standing =
  /** Nothing in it asks a model. */
  | 'no_model'
  /** Its last run's questions would all be decided from what people settled. */
  | 'decided_by_you'
  /** Another provider's model has passed the exam and can take over. */
  | 'can_move'
  /** The questions left would wait for a person. */
  | 'would_wait';

export interface WorkflowStanding extends WorkflowUse {
  readonly standing: Standing;
  readonly say: string;
}
export interface Independence {
  readonly headline: string;
  readonly keepsRunning: number;
  readonly of: number;
  readonly workflows: readonly WorkflowStanding[];
  /** Models that passed and are from another provider than the one in use. */
  readonly standIns: readonly ModelRef[];
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function independenceOf(i: {
  readonly workflows: readonly WorkflowUse[];
  /** The model doing the work now, if any. */
  readonly inUse?: ModelRef;
  readonly passed: readonly ModelRef[];
}): Independence {
  const standIns = i.passed.filter((m) => i.inUse === undefined || m.provider !== i.inUse.provider);
  const to = standIns[0];
  const workflows = i.workflows.map((w): WorkflowStanding => {
    if (w.expertJudges === true)
      return {
        ...w,
        standing: 'would_wait',
        say: 'An installed XO in it judges with an AI model, which this exam does not cover: run that XO’s own test suite on another model.',
      };
    const left = w.questions - w.withoutModel;
    if (w.questions === 0 && w.notRunYet !== true) return { ...w, standing: 'no_model', say: 'Uses no AI model.' };
    if (w.notRunYet !== true && left === 0)
      return {
        ...w,
        standing: 'decided_by_you',
        say: `All ${count(w.questions, 'judgment', 'judgments')} in its last run would come from answers and rules you approved.`,
      };
    const what = w.notRunYet === true ? 'Its judgments' : `${left} of the ${count(w.questions, 'judgment', 'judgments')} in its last run`;
    return to !== undefined
      ? { ...w, standing: 'can_move', say: `${what} would move to ${to.model}, which passed your exam.` }
      : { ...w, standing: 'would_wait', say: `${what} would wait for a person: no model from another provider has passed your exam.` };
  });
  const keeps = workflows.filter((w) => w.standing !== 'would_wait').length;
  const who = i.inUse !== undefined ? `If ${i.inUse.provider} stopped tomorrow` : 'With no AI model at all';
  return {
    headline:
      workflows.length === 0
        ? 'No workflow is in use yet, so there is nothing to lose if a model goes away.'
        : keeps === workflows.length
          ? `${who}, ${workflows.length === 1 ? 'your workflow keeps' : `all ${workflows.length} of your workflows keep`} running.`
          : `${who}, ${keeps} of your ${count(workflows.length, 'workflow', 'workflows')} ${keeps === 1 ? 'keeps' : 'keep'} running.`,
    keepsRunning: keeps,
    of: workflows.length,
    workflows,
    standIns,
  };
}
