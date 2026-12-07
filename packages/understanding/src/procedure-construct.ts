/**
 * Workflow construction, fourth family (ADR 0082): a multi-step procedure read from the goal's own clauses, each bound to an
 * operation XO runs itself. A clause no operation covers is reported as not built; nothing is invented.
 *
 * The steps keep the goal's order, with three rules that make a procedure safe whatever the wording:
 *   - chasers are drafted from a ledger that was brought up to date first (a run comes before a draft);
 *   - something is sent only after a person approves exactly what will be sent: an approval is added before every send, and
 *     the design says it was added;
 *   - nothing is sent that was not drafted in the same procedure.
 */

export type ProcedureOp = 'run' | 'draft_chasers' | 'approve' | 'send_chasers' | 'escalate';

export interface ProcedureStep {
  readonly op: ProcedureOp;
  /** The goal's words this step comes from, or why XO added it. */
  readonly from: string;
  readonly added?: boolean;
  /** For `escalate`: who, in the goal's words. */
  readonly target?: string;
}

export interface ProcedurePlan {
  readonly steps: readonly ProcedureStep[];
  /** Clauses no operation covers: reported, not built. */
  readonly notBuilt: readonly string[];
  readonly warnings: readonly string[];
}

const OPS: readonly [ProcedureOp, RegExp][] = [
  ['escalate', /\b(?:escalat\w*|hand\s+(?:it\s+)?(?:over|to))\b/i],
  ['send_chasers', /\b(?:send|sends|sending|sent|e-?mail\w*|mail\s+them)\b/i],
  ['approve', /\b(?:approv\w*|sign[- ]?off|signs?\s+off|let\s+me\s+(?:see|check|review)|check\s+with\s+me|review\w*|ok(?:ay)?\s+it)\b/i],
  ['draft_chasers', /\b(?:chase\w*|chasers?|remind\w*|follow[- ]?up|draft\w*)\b/i],
  ['run', /\b(?:reconcil\w*|match\w*|compar\w*|check\w*|track\w*|update\w*|bring\s+.*\s+up\s+to\s+date|run\w*|record\w*)\b/i],
];
const VERB = /\b[a-z]{3,}\b/i;

/** Whether a goal describes more than one step (the only goals this constructor builds). */
export const asksForProcedure = (goal: string): boolean => {
  const ops = new Set(clausesOf(goal).flatMap((c) => opsIn(c).map((o) => o.op)));
  return ops.size >= 2;
};

function clausesOf(goal: string): string[] {
  return goal
    .split(
      /[,;.]|\bthen\b|\band\s+then\b|\bafter\s+that\b|\bnext\b|\bfinally\b|\band\b(?=\s+(?:send|chase|draft|approv|escalat|email|remind|let|get|check|reconcil|match|track))/i,
    )
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

function opsIn(clause: string): { op: ProcedureOp; target?: string; clause: string }[] {
  // "A before B" is A then B; "A after B" is B then A
  const before = /^(.*?)\bbefore\b(.*)$/i.exec(clause);
  if (before !== null && before[1]!.trim() !== '' && before[2]!.trim() !== '')
    return [...opsIn(before[1]!.trim()), ...opsIn(before[2]!.trim())];
  const after = /^(.*?)\bafter\b(.*)$/i.exec(clause);
  if (after !== null && after[1]!.trim() !== '' && after[2]!.trim() !== '') return [...opsIn(after[2]!.trim()), ...opsIn(after[1]!.trim())];
  // one clause, one step: the first operation in the order of OPS ("send the chasers" is a send, not also a draft)
  for (const [op, re] of OPS) {
    if (!re.test(clause)) continue;
    const target = op === 'escalate' ? /\bto\s+(?:the\s+|our\s+)?([a-z][a-z .'-]{1,60}?)\s*$/i.exec(clause)?.[1] : undefined;
    return [{ op, clause, ...(target !== undefined ? { target: target.trim() } : {}) }];
  }
  return [];
}

/** The procedure a goal describes, in order, with what XO added for safety and what it could not build. */
export function constructProcedure(goal: string): ProcedurePlan {
  const steps: ProcedureStep[] = [];
  const notBuilt: string[] = [];
  const warnings: string[] = [];
  for (const clause of clausesOf(goal)) {
    const ops = opsIn(clause);
    if (ops.length === 0) {
      if (VERB.test(clause) && clause.split(/\s+/).length >= 2) notBuilt.push(clause);
      continue;
    }
    for (const o of ops)
      if (!steps.some((s) => s.op === o.op))
        steps.push({ op: o.op, from: o.clause, ...(o.target !== undefined ? { target: o.target } : {}) });
  }
  const has = (op: ProcedureOp) => steps.some((s) => s.op === op);
  const at = (op: ProcedureOp) => steps.findIndex((s) => s.op === op);
  // a draft needs the ledger brought up to date first
  if ((has('draft_chasers') || has('send_chasers')) && !has('run'))
    steps.unshift({ op: 'run', from: 'added: chasers are drafted from a ledger brought up to date first', added: true });
  // nothing is sent that was not drafted in the same procedure
  if (has('send_chasers') && !has('draft_chasers'))
    steps.splice(at('send_chasers'), 0, { op: 'draft_chasers', from: 'added: what is sent is drafted first', added: true });
  // a person approves exactly what will be sent, before it is sent
  if (has('send_chasers')) {
    if (!has('approve') || at('approve') > at('send_chasers')) {
      if (has('approve')) {
        const [a] = steps.splice(at('approve'), 1);
        steps.splice(at('send_chasers'), 0, a!);
        warnings.push('the approval was moved before the send: a person approves what is sent before it goes');
      } else {
        steps.splice(at('send_chasers'), 0, {
          op: 'approve',
          from: 'added: a person approves exactly what will be sent before it goes',
          added: true,
        });
        warnings.push('XO added an approval before sending: nothing is sent without a person approving it');
      }
    }
    if (at('draft_chasers') > at('approve')) {
      const [d] = steps.splice(at('draft_chasers'), 1);
      steps.splice(at('approve'), 0, d!);
    }
  }
  if (has('run') && at('run') > 0 && steps.slice(0, at('run')).some((s) => s.op === 'draft_chasers' || s.op === 'send_chasers')) {
    const [r] = steps.splice(at('run'), 1);
    steps.unshift(r!);
  }
  if (has('escalate') && steps.find((s) => s.op === 'escalate')!.target === undefined)
    warnings.push('the goal says to escalate but not to whom: the step hands it to the workspace’s reviewers');
  return { steps, notBuilt, warnings };
}
