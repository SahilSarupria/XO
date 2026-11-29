import { assertExpressionParses } from '@xo/capability-layer';
import type { Extraction, UnrecognizedClause } from './extract.js';
import { synthesizeTree } from './synthesize.js';
import { identifiersIn, type FactType, type PolicyFact, type PolicyProgram, type Step } from './program.js';

/**
 * Model-assisted clause extraction with strict deterministic checks.
 *
 * A model is asked, for ONE sentence the pattern extractor did not recognise, to propose a fact/step. The proposal is
 * never trusted: `checkProposal` accepts it only if
 *   - its quote is verbatim in the sentence,
 *   - every number in its expressions appears in the quote (as a digit or a number word),
 *   - every expression parses and reads only declared facts or earlier-defined quantities,
 *   - its outcome uses a permitted decision, and an escalation names a target found in the quote,
 *   - adding it does not introduce a new problem into the synthesized tree.
 * Anything else goes to a review list with the reasons. Nothing here knows any industry; the model supplies names.
 */

/**
 * Provider-neutral port: prompt in, text out. Adapt an `@xo/ai-core` ModelProvider with `providerClauseModel`. The second argument
 * carries the same request as data (G-3b), for a host that must send the document's words through a typed boundary instead of as
 * one prompt string.
 */
export type ClauseModel = (prompt: string, request?: ClauseRequest) => Promise<string>;

export interface ClauseRequest {
  readonly sentence: string;
  readonly section: string;
  readonly context: string;
  readonly facts: string;
  readonly defined: string;
}

export interface ProposedFact {
  readonly name: string;
  readonly type: FactType;
  readonly description: string;
  readonly enum?: readonly string[];
}
export type ProposedStep =
  | { readonly kind: 'gate'; readonly when: string; readonly decision: string; readonly target?: string; readonly reason: string }
  /** `when`, on an assignment, may only name kinds of case ("claim_type == 'loss' || claim_type == 'temperature'"): it scopes it */
  | { readonly kind: 'assign'; readonly set: Readonly<Record<string, string>>; readonly when?: string }
  | { readonly kind: 'finish'; readonly when?: string; readonly decision: string; readonly amount?: string; readonly reason: string };
export interface ClauseProposal {
  readonly quote: string;
  readonly facts: readonly ProposedFact[];
  readonly step: ProposedStep;
  /**
   * G-3: further rules the same sentence states ("lodge within 9 days; if noted on the POD, 30 days"), in order. Every one is
   * checked against the same quote, and the sentence is accepted only if all of them pass.
   */
  readonly more?: readonly ProposedStep[];
}

/** Every step a proposal makes, in order. */
export const proposalSteps = (p: ClauseProposal): readonly ProposedStep[] => [p.step, ...(p.more ?? [])];
const MAX_STEPS_PER_SENTENCE = 6;

export interface ReviewItem {
  readonly sentence: string;
  readonly rule: string;
  readonly section: string;
  readonly reasons: readonly string[];
  /** the rejected proposal, when the model produced a parseable one — a reviewer can edit and accept it */
  readonly proposal?: ClauseProposal;
}

export interface ModelExtractionResult {
  readonly extraction: Extraction;
  readonly accepted: number;
  /** G-3b: what was accepted, by sentence, in order, so a host can replay it without asking the model again */
  readonly acceptedProposals?: readonly { readonly sentence: string; readonly proposal: ClauseProposal }[];
  readonly review: readonly ReviewItem[];
}

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  ninety: 90,
  hundred: 100,
};
const BASE_DECISIONS = ['approve', 'deny', 'escalate', 'pay', 'partial'];
const IDENT = /^[a-z][a-z0-9_]*$/;
const OPERATORS = new Set(['and', 'or', 'not']);

function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) out.add(Number(m[0].replace(/,/g, '')));
  for (const w of norm(text).split(' ')) if (w in NUMBER_WORDS) out.add(NUMBER_WORDS[w] as number);
  // "15%" is written 0.15 in expressions
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent)/gi)) out.add(Number(m[1]) / 100);
  // a percentage is a share of 100: "loss = base value x damage percentage" divides by 100 without writing it
  if (/%|\bpercent(?:age)?s?\b/i.test(text)) out.add(100);
  return out;
}
function numberLiterals(expr: string): number[] {
  const stripped = expr.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, ' ').replace(/[A-Za-z_][A-Za-z0-9_]*/g, ' ');
  return [...stripped.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}
const stringLiterals = (expr: string): string[] =>
  [...expr.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? m[2]) as string);

export function stepExpressions(step: ProposedStep): string[] {
  if (step.kind === 'assign') return [...Object.values(step.set), ...(step.when !== undefined ? [step.when] : [])];
  if (step.kind === 'gate') return [step.when];
  return [step.when, step.amount].filter((x): x is string => x !== undefined);
}

function definedNames(steps: readonly Step[]): Set<string> {
  const out = new Set<string>();
  for (const s of steps) if (s.kind === 'assign') for (const k of Object.keys(s.set)) out.add(k);
  return out;
}

/** Returns the list of reasons the proposal is not acceptable; empty means it passed every deterministic check. */
export function checkProposal(p: ClauseProposal, sentence: string, program: PolicyProgram, documentText?: string): string[] {
  const reasons: string[] = [];
  if (typeof p.quote !== 'string' || norm(p.quote).length < 8) reasons.push('quote missing or too short');
  else if (!norm(sentence).includes(norm(p.quote))) reasons.push('quote is not verbatim in the source sentence');
  const quoteNorm = norm(typeof p.quote === 'string' ? p.quote : '');
  const evidence = numbersIn(typeof p.quote === 'string' ? p.quote : '');

  const declared = new Map(program.facts.map((f) => [f.name, f] as const));
  for (const f of p.facts ?? []) {
    if (!IDENT.test(f.name)) reasons.push(`fact name "${f.name}" is not a lower_snake identifier`);
    if (!['number', 'boolean', 'string'].includes(f.type)) reasons.push(`fact "${f.name}" has invalid type`);
    const prior = declared.get(f.name);
    if (prior !== undefined && prior.type !== f.type) reasons.push(`fact "${f.name}" conflicts with existing type ${prior.type}`);
    if (f.enum !== undefined && f.type !== 'string') reasons.push(`fact "${f.name}": enum only applies to strings`);
    if (prior === undefined)
      declared.set(f.name, {
        name: f.name,
        type: f.type,
        description: f.description ?? '',
        ...(Array.isArray(f.enum) ? { enum: f.enum } : {}),
      });
  }
  // G-3: a closed set's values are grounded when the document states them, so a later rule may name one ("deny unless the claim
  // type is 'delay'") without quoting it again. Without the document text, only the quote grounds a string.
  const docNorm = documentText !== undefined ? norm(documentText) : undefined;
  const grounded = new Set<string>();
  for (const f of declared.values())
    for (const v of f.enum ?? []) {
      if (docNorm !== undefined && (docNorm.includes(norm(v)) || docNorm.includes(norm(v.replace(/_/g, ' '))))) grounded.add(v);
      else if (docNorm !== undefined && (p.facts ?? []).some((pf) => pf.name === f.name))
        reasons.push(`fact "${f.name}": value "${v}" does not appear in the document`);
    }
  const defined = definedNames(program.steps);
  if (p.step === undefined || p.step === null || typeof p.step !== 'object') return [...reasons, 'no step proposed'];
  if (p.more !== undefined && (!Array.isArray(p.more) || p.more.length > MAX_STEPS_PER_SENTENCE - 1))
    return [...reasons, `a sentence may state at most ${MAX_STEPS_PER_SENTENCE} rules`];
  const decisions = new Set([...BASE_DECISIONS, ...program.steps.flatMap((s) => (s.kind === 'assign' ? [] : [s.outcome.decision]))]);
  for (const step of proposalSteps(p)) {
    if (step === null || typeof step !== 'object' || !['gate', 'assign', 'finish'].includes((step as { kind?: unknown }).kind as string)) {
      reasons.push('a proposed step has no valid kind');
      continue;
    }
    reasons.push(...checkStep(step, declared, defined, evidence, quoteNorm, decisions, grounded));
    // an assignment defines names for the steps after it (in this proposal and later ones), never for itself
    if (step.kind === 'assign') for (const k of Object.keys(step.set ?? {})) defined.add(k);
  }
  return reasons;
}

function checkStep(
  step: ProposedStep,
  declared: ReadonlyMap<string, PolicyFact>,
  defined: ReadonlySet<string>,
  evidence: ReadonlySet<number>,
  quoteNorm: string,
  allowed: ReadonlySet<string>,
  grounded: ReadonlySet<string>,
): string[] {
  const reasons: string[] = [];
  // an assignment's names are defined in the order written, so a later one may read an earlier one ("cap = weight x rate")
  const names = new Set(defined);
  const exprs: [string | undefined, unknown][] =
    step.kind === 'assign'
      ? [...Object.entries(step.set ?? {}), ...(step.when !== undefined ? ([[undefined, step.when]] as [undefined, string][]) : [])]
      : stepExpressions(step).map((e) => [undefined, e]);
  for (const [name, expr] of exprs) {
    if (typeof expr !== 'string') {
      reasons.push('an expression is not text');
      continue;
    }
    try {
      assertExpressionParses(expr);
    } catch {
      reasons.push(`expression does not parse: ${expr}`);
      continue;
    }
    for (const id of identifiersIn(expr)) {
      if (OPERATORS.has(id)) continue;
      if (!declared.has(id) && !names.has(id)) reasons.push(`expression reads undeclared name "${id}"`);
    }
    // 0 and 1 are structural ("otherwise nothing", unit factors), not figures the document states
    for (const n of numberLiterals(expr))
      if (n !== 0 && n !== 1 && !evidence.has(n)) reasons.push(`number ${n} in "${expr}" does not appear in the quoted text`);
    for (const lit of stringLiterals(expr))
      if (quoteNorm !== '' && !quoteNorm.includes(norm(lit))) {
        // a label value may be a snake_case rendering of words in the quote
        if (!quoteNorm.includes(norm(lit.replace(/_/g, ' '))) && !grounded.has(lit))
          reasons.push(`string "${lit}" in "${expr}" does not appear in the quoted text`);
      }
    if (name !== undefined) names.add(name);
  }
  if (step.kind === 'assign') {
    for (const k of Object.keys(step.set)) if (!IDENT.test(k)) reasons.push(`assigned name "${k}" is not a lower_snake identifier`);
    if (step.when !== undefined && kindScope(step.when, declared) === undefined)
      reasons.push("an assignment's condition may only name kinds of case (one closed-set fact, == or ||, or a single !=)");
  }
  if (step.kind !== 'assign') {
    if (!allowed.has(step.decision)) reasons.push(`decision "${step.decision}" is not one of: ${[...allowed].join(', ')}`);
    if (typeof step.reason !== 'string' || step.reason.trim() === '') reasons.push('reason missing');
    if (step.kind === 'gate' && step.decision === 'escalate') {
      if (step.target === undefined || step.target.trim() === '') reasons.push('escalation has no target');
      else if (!quoteNorm.includes(norm(step.target)))
        reasons.push(`escalation target "${step.target}" does not appear in the quoted text`);
    }
  }
  return reasons;
}

/** The kinds an assignment's condition names, or undefined when it says anything else. */
export function kindScope(
  when: string,
  facts: ReadonlyMap<string, { readonly enum?: readonly string[] }>,
): { var: string; values: string[] } | undefined {
  const ne = /^\s*([a-z][a-z0-9_]*)\s*!=\s*'([^']*)'\s*$/.exec(when);
  if (ne !== null) {
    const all = facts.get(ne[1]!)?.enum;
    return all !== undefined && all.includes(ne[2]!) ? { var: ne[1]!, values: all.filter((v) => v !== ne[2]) } : undefined;
  }
  let v: string | undefined;
  const values: string[] = [];
  for (const part of when.split('||')) {
    const eq = /^\s*\(?\s*([a-z][a-z0-9_]*)\s*==\s*'([^']*)'\s*\)?\s*$/.exec(part);
    if (eq === null || (v !== undefined && eq[1] !== v)) return undefined;
    v = eq[1]!;
    if (!(facts.get(v)?.enum ?? []).includes(eq[2]!)) return undefined;
    values.push(eq[2]!);
  }
  return v === undefined ? undefined : { var: v, values };
}

const stepFromProposal = (
  p: ClauseProposal,
  s: ProposedStep,
  c: UnrecognizedClause,
  id: string,
  order: number,
  origin: 'model' | 'operator',
  facts: ReadonlyMap<string, { readonly enum?: readonly string[] }> = new Map(),
): Step => {
  const source = { rule: c.rule, section: c.section, sentence: c.sentence };
  const base = { id, order, note: p.quote, source, origin } as const;
  if (s.kind === 'assign') {
    const scope = s.when !== undefined ? kindScope(s.when, facts) : undefined;
    return { ...base, kind: 'assign', set: s.set, ...(scope !== undefined ? { scope } : {}) };
  }
  if (s.kind === 'gate')
    return {
      ...base,
      kind: 'gate',
      when: s.when,
      outcome: { decision: s.decision, ...(s.target ? { target: s.target } : {}), reason: s.reason },
    };
  return {
    ...base,
    kind: 'finish',
    ...(s.when ? { when: s.when } : {}),
    ...(s.amount ? { amount: s.amount.startsWith('=') ? s.amount : `=round(${s.amount}, 2)` } : {}),
    outcome: { decision: s.decision, reason: s.reason },
  };
};

/** Adds a checked proposal to the program; returns the new program or the reasons it could not be added. */
export function addProposal(
  program: PolicyProgram,
  p: ClauseProposal,
  c: UnrecognizedClause,
  origin: 'model' | 'operator',
  index: number,
  documentText?: string,
): { readonly program: PolicyProgram } | { readonly reasons: string[] } {
  const reasons = checkProposal(p, c.sentence, program, documentText);
  if (reasons.length > 0) return { reasons };
  const known = new Set(program.facts.map((f) => f.name));
  const newFacts: PolicyFact[] = p.facts
    .filter((f) => !known.has(f.name))
    .map((f) => ({ name: f.name, type: f.type, description: f.description, ...(f.enum ? { enum: f.enum } : {}) }));
  const order = (c.order ?? 1000) + index / 10000;
  const factMap = new Map([...program.facts, ...newFacts].map((f) => [f.name, f] as const));
  const steps: Step[] = [];
  let program1 = program;
  let standInUsed = false;
  proposalSteps(p).forEach((ps, k) => {
    const id = k === 0 ? `${origin}${index}` : `${origin}${index}_${k + 1}`;
    // the steps of one sentence keep their written order
    steps.push(stepFromProposal(p, ps, c, id, order + k / 1_000_000, origin, factMap));
    if (ps.kind === 'finish' && ps.amount !== undefined) {
      // a finish step that pays an amount needs an output field to put it in, when the document gave none
      if (program1.amountField === undefined) program1 = { ...program1, amountField: 'amount_usd' };
      // a settlement step that computes the amount also defines the stand-in input a threshold reads
      const standIn = program.facts.find((f) => f.standsForAmount === true);
      if (standIn !== undefined && !standInUsed) {
        standInUsed = true;
        steps.push({
          id: `${id}_amount`,
          order: order + k / 1_000_000,
          kind: 'assign',
          set: { [standIn.name]: ps.amount.replace(/^=/, '') },
          note: p.quote,
          source: { rule: c.rule, section: c.section, sentence: c.sentence },
          origin,
        });
      }
    }
  });
  const standIn = standInUsed ? program.facts.find((f) => f.standsForAmount === true) : undefined;
  const candidate: PolicyProgram = {
    ...program1,
    facts: [...program.facts.filter((f) => f !== standIn), ...newFacts],
    steps: [...program.steps, ...steps],
  };
  // the synthesized tree must not get worse: every problem it has now, it had before
  const before = new Set(synthesizeTree(program).treeProblems);
  const fresh = synthesizeTree(candidate).treeProblems.filter((x) => !before.has(x));
  if (fresh.length > 0) return { reasons: fresh.map((x) => `would break the tree: ${x}`) };
  return { program: candidate };
}

export function clausePrompt(c: UnrecognizedClause, program: PolicyProgram, context = ''): string {
  const facts = program.facts.map((f) => `${f.name}:${f.type}${f.enum ? `(${f.enum.join('|')})` : ''}`).join(', ');
  const defined = [...definedNames(program.steps)].join(', ');
  const step =
    '{"kind":"gate","when":"<expr>","decision":"deny|escalate|approve","target":"<who, if escalate>","reason":"..."}' +
    ' | {"kind":"assign","set":{"name":"<expr>"}} | {"kind":"finish","when":"<expr>","decision":"approve|pay|partial","amount":"<expr>","reason":"..."}';
  return [
    'You turn ONE policy sentence into machine-checkable rules. Reply with JSON only.',
    'Shape: {"skip":true} if the sentence states no decision rule, else',
    `{"quote":"<exact words copied from the sentence>","facts":[{"name":"lower_snake","type":"number|boolean|string","description":"...","enum":["only for strings"]}],"step":${step},"more":[<further steps the SAME sentence states, in order>]}`,
    'Expressions: numbers, names, single-quoted strings, comparisons (== != < <= > >=), && || !, ( ), cond ? a : b, min(a, b), max(a, b), round(x, 2). Not "and", "or", "not" or "in".',
    'Steps run in document order and the first gate or finish that matches decides. A rule that applies to one kind of case must say so in its condition.',
    'Rules: copy the quote verbatim; every number in an expression must appear in the quote; an escalation target must appear in the quote; use only the facts listed, names defined earlier, or facts you declare in "facts".',
    `Facts already declared: ${facts || '(none)'}`,
    `Names defined by earlier steps: ${defined || '(none)'}`,
    ...(context !== '' ? [`The rest of its section, for context only (do not turn these into rules): ${context}`] : []),
    `Section: ${c.section}`,
    `Sentence: ${c.sentence}`,
  ].join('\n');
}

export function parseProposal(text: string): ClauseProposal | 'skip' | undefined {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return undefined;
  try {
    const j = JSON.parse(m[0]) as Record<string, unknown>;
    if (j['skip'] === true) return 'skip';
    if (typeof j['quote'] !== 'string' || typeof j['step'] !== 'object' || j['step'] === null) return undefined;
    const more = Array.isArray(j['more']) && j['more'].length > 0 ? { more: j['more'] as ProposedStep[] } : {};
    return {
      quote: j['quote'],
      facts: Array.isArray(j['facts']) ? (j['facts'] as ProposedFact[]) : [],
      step: j['step'] as ProposedStep,
      ...more,
    };
  } catch {
    return undefined;
  }
}

/** The other sentences of a clause's section, as context for the model (bounded). */
export function sectionContext(
  c: UnrecognizedClause,
  entries: readonly { readonly section: string; readonly sentences: readonly string[] }[],
): string {
  const others = entries.filter((e) => e.section === c.section).flatMap((e) => e.sentences.filter((x) => x !== c.sentence));
  return others.join(' ').slice(0, 1500);
}

/** Runs the model over every unrecognised clause; accepted proposals extend the program, the rest become review items. */
export async function extendWithModel(
  extraction: Extraction,
  model: ClauseModel,
  entries: readonly { readonly section: string; readonly sentences: readonly string[] }[] = [],
): Promise<ModelExtractionResult> {
  const documentText = entries.length > 0 ? entries.flatMap((e) => e.sentences).join(' ') : undefined;
  let program = extraction.program;
  const review: ReviewItem[] = [];
  const stillUnrecognized: UnrecognizedClause[] = [];
  const acceptedProposals: { sentence: string; proposal: ClauseProposal }[] = [];
  let accepted = 0;
  let i = 0;
  for (const c of extraction.unrecognized) {
    i += 1;
    let reply: string;
    try {
      const context = sectionContext(c, entries);
      reply = await model(clausePrompt(c, program, context), {
        sentence: c.sentence,
        section: c.section,
        context,
        facts: program.facts.map((f) => `${f.name}:${f.type}${f.enum ? `(${f.enum.join('|')})` : ''}`).join(', '),
        defined: [...definedNames(program.steps)].join(', '),
      });
    } catch (e) {
      review.push({ ...c, reasons: [`model call failed: ${(e as Error).message}`] });
      stillUnrecognized.push(c);
      continue;
    }
    const proposal = parseProposal(reply);
    if (proposal === 'skip') {
      // the model says no rule here; that is a claim, so it stays visible to a reviewer
      review.push({ ...c, reasons: ['model judged the sentence not to state a decision rule'] });
      stillUnrecognized.push(c);
      continue;
    }
    if (proposal === undefined) {
      review.push({ ...c, reasons: ['model reply was not a valid proposal'] });
      stillUnrecognized.push(c);
      continue;
    }
    const res = addProposal(program, proposal, c, 'model', i, documentText);
    if ('reasons' in res) {
      review.push({ ...c, reasons: res.reasons, proposal });
      stillUnrecognized.push(c);
    } else {
      program = res.program;
      accepted += 1;
      acceptedProposals.push({ sentence: c.sentence, proposal });
    }
  }
  return {
    extraction: { ...extraction, program: scopeByKind(program), unrecognized: stillUnrecognized },
    accepted,
    review,
    acceptedProposals,
  };
}

/**
 * G-3: the scope a model's step states in its own condition. A rule written "claim_type == 'delay' && days_late < 2" applies only to
 * delay claims, so the synthesizer can leave out, for every other kind, the facts and quantities only delay claims need (a damage
 * claim is never asked whether weather caused a delay). The condition is kept as written; the scope only makes it explicit. The
 * kind variable is the closed-set fact most model steps lead with, unless the pattern extractor already chose one.
 */
export function scopeByKind(program: PolicyProgram): PolicyProgram {
  const enums = new Map(program.facts.filter((f) => f.type === 'string' && f.enum !== undefined).map((f) => [f.name, f.enum!] as const));
  const lead = (s: Step): { readonly var: string; readonly values: readonly string[] } | undefined => {
    if (s.origin !== 'model' || s.kind === 'assign' || s.scope !== undefined || s.when === undefined) return undefined;
    const first = /^\s*\(?\s*([a-z][a-z0-9_]*)\s*(==|!=)\s*'([^']*)'\s*(?:&&|\)?\s*$)/.exec(
      s.when.split('&&')[0]! + (s.when.includes('&&') ? '&&' : ''),
    );
    if (first === null) return undefined;
    const values = enums.get(first[1]!);
    if (values === undefined || !values.includes(first[3]!)) return undefined;
    return { var: first[1]!, values: first[2] === '==' ? [first[3]!] : values.filter((v) => v !== first[3]) };
  };
  let kindVar = program.kindVar;
  if (kindVar === undefined) {
    const counts = new Map<string, number>();
    for (const s of program.steps) {
      const l = lead(s);
      if (l !== undefined) counts.set(l.var, (counts.get(l.var) ?? 0) + 1);
    }
    kindVar = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  if (kindVar === undefined) return program;
  const steps = program.steps.map((s) => {
    const l = lead(s);
    return l !== undefined && l.var === kindVar ? ({ ...s, scope: { var: l.var, values: l.values } } as Step) : s;
  });
  return { ...program, kindVar, kinds: program.kinds.length > 0 ? program.kinds : [...(enums.get(kindVar) ?? [])], steps };
}
