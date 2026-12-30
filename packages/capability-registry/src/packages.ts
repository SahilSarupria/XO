/**
 * ADR 0093 — an installed XO package's decisions as capability contracts. A decision tree reads facts and answers (eligible or
 * not, which tier, what next); as a contract it is a read: it changes nothing, its inputs are the specific facts its tree needs
 * (filled only by columns whose headers say them), and its outputs become columns a later change can be conditioned on ("for
 * those who are eligible"). The package's safety rules are applied by the host to every decision; nothing here runs a tree.
 */
import type { CapabilityContract, ContractField, PackageCapabilities, Role } from './types.js';

/** What the registry needs of a decision tree: its id, what it decides, its inputs, and the fields its answers carry. */
export interface DecisionShape {
  readonly id: string;
  readonly description: string;
  readonly inputs: readonly {
    readonly name: string;
    readonly type: 'number' | 'string' | 'boolean';
    readonly description: string;
    readonly enum?: readonly string[];
    readonly evidenceCues?: readonly string[];
  }[];
  /** Every field its leaves answer with, and what kind of value it is. */
  readonly outputs: readonly { readonly name: string; readonly type: 'boolean' | 'number' | 'string' }[];
}

const STOP = new Set([
  'the',
  'a',
  'an',
  'of',
  'to',
  'for',
  'and',
  'or',
  'is',
  'are',
  'be',
  'was',
  'were',
  'whether',
  'which',
  'what',
  'how',
  'it',
  'its',
  'this',
  'that',
  'on',
  'in',
  'by',
  'with',
  'from',
  'at',
  'as',
  'decide',
  'decides',
  'determine',
  'determines',
  'tree',
  'rule',
  'rules',
]);
const words = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'x';
/** A field name as a column header: `claims_last_year` → `Claims last year`. */
export const headerOf = (name: string): string => {
  const w = words(name).join(' ');
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** The contract id a package's decision has: `decisions.<package>_<tree>.decide` (letters and underscores only). */
export const decisionCapabilityId = (pkg: string, tree: string): string => `decisions.${slug(pkg)}__${slug(tree)}.decide`;

const roleOf = (t: 'number' | 'string' | 'boolean', e?: readonly string[]): Role =>
  t === 'number' ? 'quantity' : t === 'boolean' ? 'flag' : e !== undefined ? 'category' : 'text';

/** One decision as a contract. */
export function decisionContract(pkg: { readonly name: string; readonly title?: string }, tree: DecisionShape): CapabilityContract {
  const inputs: ContractField[] = tree.inputs.map((i) => ({
    name: i.name,
    type: i.type === 'boolean' ? 'boolean' : i.type === 'number' ? 'number' : 'string',
    role: roleOf(i.type, i.enum),
    required: true,
    description: i.description,
    // only a column whose header says the fact fills it: the tree's own name for it, and the words its package says mark it
    match: [...new Set([...words(i.name), ...(i.evidenceCues ?? []).flatMap(words)].filter((w) => !STOP.has(w)))],
  }));
  const outputs: ContractField[] = [
    ...tree.outputs.map((o): ContractField => {
      const w = words(o.name).filter((x) => !STOP.has(x));
      const name = headerOf(o.name);
      return o.type === 'boolean'
        ? {
            name,
            type: 'boolean',
            role: 'flag',
            required: false,
            description: `what “${tree.description}” answered`,
            says: { yes: [w.join(' ')], no: [`not ${w.join(' ')}`, ...(w.length === 1 ? [`in${w[0]}`, `un${w[0]}`] : [])] },
          }
        : {
            name,
            type: o.type === 'number' ? 'number' : 'string',
            role: o.type === 'number' ? 'quantity' : 'text',
            required: false,
            description: name,
          };
    }),
    // which of the package's rules applied, or why no decision was given (a fact missing, a safety rule withheld it)
    {
      name: 'Decided by',
      type: 'string',
      role: 'text',
      required: false,
      description: 'the rules that applied, or why there is no decision',
    },
  ];
  const objects = [...new Set([...words(tree.id), ...words(tree.description)].filter((w) => !STOP.has(w)))].slice(0, 12);
  return {
    id: decisionCapabilityId(pkg.name, tree.id),
    version: 1,
    family: 'decisions',
    title: tree.description.trim().slice(0, 160) || `Decide ${words(tree.id).join(' ')}`,
    verbs: ['decide', 'determine', 'assess', 'evaluate', 'work out', 'check', 'check whether', 'see whether', 'see which', 'identify'],
    objects,
    inputs,
    outputs,
    preconditions: [],
    postconditions: [],
    permission: 'package.decide',
    sideEffect: 'none',
    reversibility: { kind: 'none' },
    idempotency: 'natural',
    approval: 'never',
    failure: { retryable: [], maxAttempts: 1, onUnknown: 'escalate' },
    verification: { kind: 'none', why: 'a decision changes nothing; the rules that applied are kept with it' },
    evidence: ['the package, its version and the decision', 'the rules that applied', 'any safety rule that withheld it'],
  };
}

/**
 * ADR 0094: what the registry needs of a package's model-run capability (a manifest capability declaration whose execution mode is
 * `model`): its id, what it is, and the facts it takes (its input schema's properties).
 */
export interface JudgmentShape {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly inputs: readonly { readonly name: string; readonly type: 'number' | 'string' | 'boolean'; readonly description: string }[];
  /**
   * X9: the package declares it `human_in_the_loop`: the model drafts each answer and a person confirms it (or changes it) before
   * anything uses it. Its contract asks for a person every run, and both the draft and the confirmation are kept with the answer.
   */
  readonly confirmedBy?: 'person';
}

/** The contract id a package's judgment has: `judgments.<package>_<capability>.judge`. */
export const judgmentCapabilityId = (pkg: string, id: string): string => `judgments.${slug(pkg)}__${slug(id)}.judge`;

/**
 * One model-run capability as a contract: a read whose answer is a verdict (yes, no, or not sure, which is left blank), the answer
 * in words and its basis. It runs on the workspace's own model with the package's knowledge, worked examples and guidance.
 */
export function judgmentContract(pkg: { readonly name: string }, j: JudgmentShape): CapabilityContract {
  const nameWords = words(j.name).filter((w) => !STOP.has(w));
  const said = nameWords.join(' ');
  return {
    id: judgmentCapabilityId(pkg.name, j.id),
    version: 1,
    family: 'decisions',
    title: (j.description.trim() || j.name).slice(0, 160),
    verbs: ['judge', 'assess', 'evaluate', 'review', 'check', 'check whether', 'see whether', 'work out', 'decide', 'determine'],
    objects: [...new Set([...nameWords, ...words(j.description).filter((w) => !STOP.has(w))])].slice(0, 12),
    inputs: j.inputs.map((i) => ({
      name: i.name,
      type: i.type,
      role: roleOf(i.type),
      required: true,
      description: i.description,
      match: [...new Set(words(i.name).filter((w) => !STOP.has(w)))],
    })),
    outputs: [
      {
        name: headerOf(j.name),
        type: 'boolean',
        role: 'flag',
        required: false,
        description: `the verdict of “${j.name}”`,
        says: { yes: [said, ...(nameWords.length > 1 ? [nameWords[nameWords.length - 1]!] : [])], no: [`not ${said}`] },
      },
      { name: `${headerOf(j.name)} answer`, type: 'string', role: 'text', required: false, description: 'the answer in words' },
      { name: `${headerOf(j.name)} basis`, type: 'string', role: 'text', required: false, description: 'what the answer rests on' },
      { name: 'Judged by', type: 'string', role: 'text', required: false, description: 'the package, its version and the model' },
      ...(j.confirmedBy === 'person'
        ? [
            {
              name: 'Confirmed by',
              type: 'string' as const,
              role: 'text' as const,
              required: false,
              description: 'the person who confirmed the answer, and whether they changed the draft',
            },
          ]
        : []),
    ],
    preconditions: [],
    postconditions: [],
    permission: 'package.judge',
    sideEffect: 'none',
    reversibility: { kind: 'none' },
    idempotency: 'natural',
    // X9: drafted by the model, confirmed by a person every run before any later step uses it
    approval: j.confirmedBy === 'person' ? 'per_run' : 'never',
    failure: { retryable: ['rate_limited', 'unavailable'], maxAttempts: 2, onUnknown: 'escalate' },
    verification: {
      kind: 'none',
      why:
        j.confirmedBy === 'person'
          ? 'a person confirms each drafted answer before it is used; the draft, its basis and the confirmation are kept with it'
          : 'a judgment changes nothing; its basis and the model that gave it are kept with it',
    },
    evidence: [
      'the package, its version and the capability',
      'the model that answered',
      'the basis the answer gave',
      ...(j.confirmedBy === 'person' ? ['who confirmed it, and what they changed'] : []),
    ],
  };
}

/** A package's decisions and judgments as the registry reasons over them. */
export function packageCapabilities(pkg: {
  readonly name: string;
  readonly version: string;
  readonly decisions: readonly DecisionShape[];
  readonly judgments?: readonly JudgmentShape[];
  readonly safetyRules: number;
}): PackageCapabilities {
  const contracts = pkg.decisions.map((t) => decisionContract(pkg, t));
  const judged = (pkg.judgments ?? []).map((j) => judgmentContract(pkg, j));
  return {
    name: pkg.name,
    version: pkg.version,
    contracts: [...contracts, ...judged],
    trees: Object.fromEntries(pkg.decisions.map((t, i) => [contracts[i]!.id, t.id])),
    judgments: Object.fromEntries((pkg.judgments ?? []).map((j, i) => [judged[i]!.id, j.id])),
    safetyRules: pkg.safetyRules,
  };
}
