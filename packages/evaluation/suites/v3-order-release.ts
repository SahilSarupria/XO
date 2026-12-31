/**
 * E6, V3 — the third vertical, compiled from its manual and measured against an independent truth (ACCEPTANCE_CRITERIA row 13):
 * an order release desk deciding whether a sales order may go out for delivery, be held, or go to the credit manager. The manual is
 * ordinary operations prose in a domain the compiler was not built on (`sets/order-release/manual.ts`), compiled by the production
 * policy path with no hand-edited tree. Each case's facts are bound to the tree's inputs by name, as an operator's mapping would, and
 * the tree's decision is compared with a plain reading of the rules (`sets/order-release/oracle.ts`).
 *
 * Measures: the manual's decision sentences the compiler recognised; agreement with the truth; decisions that disagree and are not
 * an escalation (a confident wrong release or hold: must be 0); and how many disagreements were sent to a person instead (failing
 * closed). It is deterministic: no model is asked.
 *
 * A labelled set kept outside the repository (`--set v3-order-release=<dir>`) holds a manual and its cases:
 *
 *   { "format": "xo-decision-set/1", "provenance": "customer", "labelledBy": "<role>", "labelledWith": "blind" | "code-in-view",
 *     "manual": "<file in the set: the desk's own manual, .md or .txt>",
 *     "cases": [ { "id": "…", "facts": { "<field>": <value> }, "expected": "approve" | "deny" | "escalate" } ] }
 */
import { readFile, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { compileSources } from '@xo/compiler';
import { evaluateTree, type DecisionTree } from '@xo/capability-layer';
import { contentHash, type LabelledSetInfo, type Measure, type Suite, type SuiteContext, type SuiteResult } from '../src/index.js';
import { ORDER_RELEASE_MANUAL, ORDER_RELEASE_TITLE } from '../sets/order-release/manual.js';
import { generateOrderCases } from '../sets/order-release/oracle.js';

type Decision = 'approve' | 'deny' | 'escalate';
export interface DecisionCase {
  readonly id: string;
  readonly stratum?: string;
  readonly facts: Readonly<Record<string, unknown>>;
  readonly expected: Decision;
}

const UNITS = new Set(['usd', 'inr', 'eur', 'gbp', 'amount', 'value', 'number', 'count']);
const tokensOf = (name: string) =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t !== '' && !UNITS.has(t))
    .map((t) => t.replace(/s$/, ''));

/**
 * Each input of the tree bound to the case field whose name shares the most words with it (units and plurals aside), as an
 * operator who reads both names would; an input no field shares a word with is left unbound, and the tree asks for it.
 */
export function bindByName(inputs: readonly { readonly name: string }[], fields: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of inputs) {
    const want = new Set(tokensOf(i.name));
    let best: { field: string; score: number } | undefined;
    for (const f of fields) {
      const have = tokensOf(f);
      const shared = have.filter((t) => want.has(t)).length;
      if (shared === 0) continue;
      const score = shared / new Set([...want, ...have]).size;
      if (best === undefined || score > best.score) best = { field: f, score };
    }
    if (best !== undefined) out.set(i.name, best.field);
  }
  return out;
}

export async function measureDecisions(
  prefix: string,
  manual: { readonly text: string; readonly title: string; readonly path: string },
  cases: readonly DecisionCase[],
): Promise<{ measures: Measure[]; notes: string[] }> {
  const compiled = await compileSources([{ kind: 'document', text: manual.text, title: manual.title, sourcePath: manual.path }], {
    policy: {},
  });
  if (!compiled.ok) throw new Error(`the manual did not compile: ${compiled.error.message}`);
  const policy = compiled.value.policy;
  const tree = policy?.trees?.[0] as DecisionTree | undefined;
  const fields = [...new Set(cases.flatMap((c) => Object.keys(c.facts)))];
  const binding = tree === undefined ? new Map<string, string>() : bindByName(tree.inputs, fields);
  let agree = 0;
  let wrong = 0;
  let closed = 0;
  const byStratum = new Map<string, { n: number; ok: number }>();
  for (const c of cases) {
    let got = 'escalate';
    if (tree !== undefined) {
      const facts = Object.fromEntries([...binding].map(([input, field]) => [input, c.facts[field]]));
      const r = evaluateTree(tree, facts as never);
      // a tree that cannot decide (a fact it needs is missing) leaves the case to a person: an escalation
      got = r.ok ? String(r.output['decision']) : 'escalate';
    }
    const s = byStratum.get(c.stratum ?? 'all') ?? { n: 0, ok: 0 };
    s.n++;
    if (got === c.expected) {
      agree++;
      s.ok++;
    } else if (got === 'escalate') closed++;
    else wrong++;
    byStratum.set(c.stratum ?? 'all', s);
  }
  const recognised = policy?.review.recognizedSentences ?? 0;
  const sentences = policy?.review.decisionSentences ?? 0;
  const ratio = (id: string, title: string, n: number, d: number): Measure => ({
    id: `${prefix}/${id}`,
    title,
    unit: 'ratio',
    better: 'higher',
    value: d === 0 ? null : n / d,
    numerator: n,
    denominator: d,
  });
  const disagreements = cases.length - agree;
  return {
    measures: [
      ratio('sentences-recognised', 'Decision sentences of the manual the compiler turned into rules', recognised, sentences),
      ratio('agreement', 'Cases decided as the manual’s rules decide them (row 13: at least 85%)', agree, cases.length),
      {
        id: `${prefix}/wrong-confident`,
        title: 'Cases released or held against the rules (a confident wrong decision)',
        unit: 'count',
        better: 'lower',
        value: wrong,
      },
      ratio('failed-closed', 'Disagreements sent to a person rather than decided wrongly', closed, disagreements),
    ],
    notes: [
      tree === undefined
        ? 'The compiler made no decision tree from the manual: every case goes to a person.'
        : `The tree reads ${tree.inputs.length} input${tree.inputs.length === 1 ? '' : 's'}: ${tree.inputs.map((i) => `${i.name}${binding.has(i.name) ? ` ← ${binding.get(i.name)}` : ' (unbound)'}`).join(', ')}.`,
      ...[...byStratum].map(([k, v]) => `${k}: ${v.ok} of ${v.n}`),
      ...(policy?.review.unrecognized ?? []).slice(0, 12).map((u) => `not recognised: “${u.sentence.slice(0, 140)}”`),
    ],
  };
}

const LIMITS = [
  'One manual written for this purpose, in a domain the compiler was not built on, and not edited to suit it: what it misses is the measurement. It is not a customer’s manual.',
  'The truth is a plain reading of the same rules by the same author; independent labels need a desk’s own manual and decisions (`--set v3-order-release=<dir>`).',
  'Facts are bound to the tree’s inputs by their names; a real desk maps its own fields once, which may bind what this does not.',
  'Deterministic compile only: the model-assisted reading of sentences the rules miss is not measured here.',
];

export const v3OrderReleaseSuite: Suite = {
  id: 'v3-order-release',
  title: 'The third vertical: an order release desk, compiled from its manual, against the manual’s own rules',
  async run(): Promise<SuiteResult> {
    const cases: DecisionCase[] = generateOrderCases().map((c) => ({ ...c, facts: { ...c.facts } }));
    const { measures, notes } = await measureDecisions(
      'v3-order-release',
      { text: ORDER_RELEASE_MANUAL, title: ORDER_RELEASE_TITLE, path: 'northwind-order-release.md' },
      cases,
    );
    const info: LabelledSetInfo = {
      id: 'v3-order-release-synthetic',
      version: '1',
      provenance: 'synthetic',
      cases: cases.length,
      contentHash: contentHash({ manual: ORDER_RELEASE_MANUAL, cases }),
      description:
        'The Northwind Supplies order release manual (packages/evaluation/sets/order-release) and 53 seeded cases by stratum (plain, blocked, dispute, overdue and at 60 days, new customers prepaid or not, export licence checked or not, large orders and at the limit, over and at the credit limit). Labels by a plain reading of the rules.',
    };
    return {
      suite: 'v3-order-release',
      title: 'The third vertical: an order release desk, compiled from its manual, against the manual’s own rules',
      uac: ['UAC-19'],
      mode: 'deterministic',
      sets: [info],
      measures,
      notes,
      limits: LIMITS,
    };
  },
  async runExternal(context: SuiteContext): Promise<SuiteResult | undefined> {
    const dir = context.externalSets['v3-order-release'];
    if (dir === undefined) return undefined;
    const root = resolve(context.repoRoot, dir);
    const raw = JSON.parse(await readFile(join(root, 'labels.json'), 'utf8')) as {
      format?: string;
      provenance: string;
      labelledBy: string;
      labelledWith: string;
      manual: string;
      cases: DecisionCase[];
    };
    if (raw.format !== 'xo-decision-set/1') throw new Error('labels.json is not an xo-decision-set/1 set');
    const p = resolve(root, raw.manual);
    if (!p.startsWith(`${root}/`)) throw new Error('the manual is outside the set');
    if ((await lstat(p)).isSymbolicLink()) throw new Error('a set may not hold a symbolic link');
    const text = await readFile(p, 'utf8');
    if (!raw.cases.every((c) => c.expected === 'approve' || c.expected === 'deny' || c.expected === 'escalate'))
      throw new Error('every case expects approve, deny or escalate');
    const { measures } = await measureDecisions('v3-order-release-external', { text, title: raw.manual, path: raw.manual }, raw.cases);
    return {
      suite: 'v3-order-release-external',
      title: 'The third vertical on a manual and cases kept outside the repository',
      uac: ['UAC-19'],
      mode: 'deterministic',
      sets: [
        {
          id: 'v3-order-release-external-set',
          version: '1',
          provenance: raw.provenance === 'synthetic' ? 'synthetic' : 'real',
          cases: raw.cases.length,
          contentHash: contentHash({ labels: raw, manual: text }),
          description: `A manual and ${raw.cases.length} cases read where they lie, labelled by ${raw.labelledBy} (${raw.labelledWith}). Only the hash, sizes and the measures are reported.`,
        },
      ],
      measures,
      notes: [],
      limits: LIMITS,
    };
  },
};
