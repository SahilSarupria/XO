/**
 * X8 — a next version of an installed XO, proposed from what people corrected. The corrections are grouped by the outcome of the
 * decision they went against (the end of the tree each reached); where two or more agree, XO looks, at that end only, for the check
 * that separates them from the XO's own test cases there, and proposes it. Everything else in the decision stays as its author wrote
 * it. The proposal says each change in words, and what it does to the XO's own tests and to the corrections, before and after.
 *
 * A proposal ships nothing: it becomes a draft (X1), which its author and a reviewer sign before it is published and installed.
 */
import {
  describeExpression,
  evaluateSafetyRules,
  evaluateTree,
  parseSafetyRules,
  parseTrees,
  validateTree,
  type DecisionTree,
  type SafetyRule,
  type TreeNode,
} from '@xo/capability-layer';
import type { XoCorrection } from '../learning/xo-corrections.js';
import { DRAFT_LIMITS, NOT_DECIDED, typedFacts, type DraftContent, type DraftExample, type PlainValue } from './drafts.js';
import { exprOf, learnTree, predict, treeWords, type InterviewFact, type Learned } from './interview.js';
import { headerOf } from '@xo/capability-registry';
import { cell, type InstalledContent } from '../capabilities/packages.js';

/** The fewest agreeing corrections at one end of the decision for XO to propose a change there. */
export const MIN_CORRECTIONS = 2;

export interface Labelled {
  readonly facts: Readonly<Record<string, PlainValue>>;
  readonly outcome: string;
}

export interface ProposedChange {
  /** The end of the decision the corrections went against. */
  readonly at: string;
  /** How a case reaches it, in words. */
  readonly when: string;
  readonly answered: string;
  readonly corrections: number;
  /** What the corrections said it should be, and how often. */
  readonly saidInstead: Readonly<Record<string, number>>;
  /** The proposed replacement, in words (indented lines), or why there is none. */
  readonly proposal?: readonly { readonly text: string; readonly depth: number }[];
  readonly unresolved?: string;
}

export interface Score {
  readonly passed: number;
  readonly total: number;
}

export interface NextVersionProposal {
  readonly package: string;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly treeId: string;
  readonly corrections: { readonly total: number; readonly used: number; readonly alreadyRight: number };
  readonly changes: readonly ProposedChange[];
  /** The XO's own test cases, with the current decision and with the proposed one. */
  readonly tests: { readonly before: Score; readonly after: Score };
  /** The corrections, as cases: how many the decision gets right, before and after. */
  readonly correctionsRight: { readonly before: Score; readonly after: Score };
  readonly tree?: DecisionTree;
}

/** The knowledge item a version's corrections are kept as; the checks they added rest on it (“Decided by” names it). */
export const correctionsKnowledgeId = (version: string): string => `CORRECTIONS_${version.replace(/[^0-9]+/g, '_')}`;

export const nextVersion = (v: string): string => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m === null ? '0.1.0' : `${m[1]}.${Number(m[2]) + 1}.0`;
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type Leaf = Extract<TreeNode, { type: 'leaf' }>;

/**
 * A decision's answer in words: its `outcome` when it gives one (as XOs written in Studio and the starters do), else every field it
 * answers, as the run's columns show them (“no · too many claims”). Two ends of a decision with the same words are one answer.
 */
export const answerOf = (output: Readonly<Record<string, unknown>>): string =>
  typeof output['outcome'] === 'string' ? output['outcome'] : Object.values(output).map(cell).join(' · ');

/** Every answer a decision can give, in the order its ends are written. */
export const answersOf = (tree: DecisionTree): string[] => [
  ...new Set(Object.values(tree.nodes).flatMap((n) => (n.type === 'leaf' ? [answerOf(n.output)] : []))),
];

/** What a run's row says the decision answered (its columns, by header), as one of the decision's answers. */
export function answerOfColumns(tree: DecisionTree, columns: Readonly<Record<string, string>>): string {
  for (const n of Object.values(tree.nodes)) {
    if (n.type !== 'leaf') continue;
    if (Object.entries(n.output).every(([k, v]) => columns[headerOf(k)] === cell(v))) return answerOf(n.output);
  }
  return Object.values(columns).join(' · ');
}

/** Whether every end of the decision answers in `outcome` (what a draft written in Studio needs). */
export const answersWithOutcome = (tree: DecisionTree): boolean =>
  Object.values(tree.nodes).every(
    (n) => n.type !== 'leaf' || (typeof n.output['outcome'] === 'string' && n.output['outcome'].trim() !== ''),
  );

/** The XO's own test cases: benchmark items with facts and an expected outcome. */
export function testCases(benchmark: unknown, tree: DecisionTree): Labelled[] {
  const items = isObject(benchmark) && Array.isArray(benchmark['items']) ? benchmark['items'] : [];
  return items.flatMap((x) =>
    isObject(x) && isObject(x['input']) && typeof x['expected'] === 'string'
      ? [{ facts: typedFacts(tree, x['input']), outcome: x['expected'] }]
      : [],
  );
}

/** Where a case ends, and what the decision answers there. */
function endOf(
  tree: DecisionTree,
  facts: Readonly<Record<string, PlainValue>>,
): { node: string; outcome: string; path: { test: string; held: boolean }[] } | undefined {
  const r = evaluateTree(tree, facts);
  if (!r.ok) return undefined;
  const last = r.trace[r.trace.length - 1]!;
  return {
    node: last.node,
    outcome: answerOf(r.output),
    path: r.trace.filter((s) => s.test !== undefined).map((s) => ({ test: s.test!, held: s.result === true })),
  };
}

/** What a decision answers for these facts, in words, under its safety rules (`withheld` when one holds it back). No model is asked. */
export const outcomeOf = (tree: DecisionTree, rules: readonly SafetyRule[], facts: Readonly<Record<string, PlainValue>>): string => {
  const r = evaluateTree(tree, facts);
  if (!r.ok) return NOT_DECIDED;
  const gate = evaluateSafetyRules(rules, { output: { ...facts, ...r.output } });
  return gate.allowed ? answerOf(r.output) : 'withheld';
};

export function score(tree: DecisionTree, rules: readonly SafetyRule[], cases: readonly Labelled[]): Score {
  return { passed: cases.filter((c) => outcomeOf(tree, rules, c.facts) === c.outcome).length, total: cases.length };
}

/** The facts as the interview's learner reads them, with the values that make a difference taken from the cases at hand. */
function factsFor(tree: DecisionTree, cases: readonly Labelled[]): InterviewFact[] {
  return tree.inputs.flatMap((i): InterviewFact[] => {
    const seen = cases.map((c) => c.facts[i.name]).filter((v) => v !== undefined);
    if (i.type === 'boolean') return [{ name: i.name, label: i.description || i.name, kind: 'boolean' }];
    if (i.type === 'number') {
      const xs = [...new Set(seen.filter((v): v is number => typeof v === 'number'))].sort((a, b) => a - b);
      if (xs.length < 2) return [];
      // between each pair of neighbouring values, the midpoint, rounded to how the values are written
      const whole = xs.every((x) => Number.isInteger(x));
      const mids = xs.slice(1).map((x, k) => (whole ? Math.floor((x + xs[k]!) / 2) : Math.round(((x + xs[k]!) / 2) * 100) / 100));
      const step = Math.max(1, Math.ceil(mids.length / 8));
      return [
        { name: i.name, label: i.description || i.name, kind: 'number', points: [...new Set(mids.filter((_, k) => k % step === 0))] },
      ];
    }
    const values = i.enum !== undefined ? [...i.enum] : [...new Set(seen.map(String))].slice(0, 12);
    return values.length >= 2 ? [{ name: i.name, label: i.description || i.name, kind: 'choice', values }] : [];
  });
}

export function proposeNextVersion(content: InstalledContent, treeId: string, corrections: readonly XoCorrection[]): NextVersionProposal {
  const trees = parseTrees(content.trees) ?? [];
  const tree = trees.find((t) => t.id === treeId);
  const base = { package: content.name, fromVersion: content.version, toVersion: nextVersion(content.version), treeId };
  const p0 = base;
  if (tree === undefined)
    return {
      ...base,
      corrections: { total: corrections.length, used: 0, alreadyRight: 0 },
      changes: [],
      tests: { before: { passed: 0, total: 0 }, after: { passed: 0, total: 0 } },
      correctionsRight: { before: { passed: 0, total: 0 }, after: { passed: 0, total: 0 } },
    };
  const rules = parseSafetyRules(content.safety).filter((r) => r.applies_to === 'output');
  const tests = testCases(content.benchmark, tree);
  const corrected: (Labelled & { c: XoCorrection })[] = corrections
    .filter((c) => c.treeId === treeId)
    .map((c) => ({ c, facts: typedFacts(tree, c.facts), outcome: c.shouldBe }));
  const alreadyRight = corrected.filter((x) => outcomeOf(tree, rules, x.facts) === x.outcome).length;

  // group what the decision still gets wrong by the end it reaches
  const groups = new Map<string, { end: NonNullable<ReturnType<typeof endOf>>; cases: typeof corrected }>();
  for (const x of corrected) {
    if (outcomeOf(tree, rules, x.facts) === x.outcome) continue;
    const end = endOf(tree, x.facts);
    if (end === undefined) continue;
    const g = groups.get(end.node) ?? { end, cases: [] };
    g.cases.push(x);
    groups.set(end.node, g);
  }

  const nodes: Record<string, TreeNode> = { ...tree.nodes };
  const changes: ProposedChange[] = [];
  let fresh = 0;
  // an end gives one of the decision's own answers, exactly as the decision writes it (every field it answers)
  const leafFor = (outcome: string, like: Leaf): Leaf => {
    if (outcome === answerOf(like.output)) return like;
    const other = Object.values(tree.nodes).find((n): n is Leaf => n.type === 'leaf' && answerOf(n.output) === outcome);
    return other ?? { type: 'leaf', output: { outcome } };
  };
  let used = 0;
  for (const [nodeId, g] of [...groups].sort((a, b) => b[1].cases.length - a[1].cases.length)) {
    const said: Record<string, number> = {};
    for (const x of g.cases) said[x.outcome] = (said[x.outcome] ?? 0) + 1;
    const when =
      g.end.path.length === 0 ? 'every case' : g.end.path.map((p) => `${p.held ? '' : 'not '}${describeExpression(p.test)}`).join(', and ');
    const change: Omit<ProposedChange, 'proposal' | 'unresolved'> = {
      at: nodeId,
      when,
      answered: g.end.outcome,
      corrections: g.cases.length,
      saidInstead: said,
    };
    if (g.cases.length < MIN_CORRECTIONS) {
      changes.push({ ...change, unresolved: `one correction here; XO proposes a change once ${MIN_CORRECTIONS} agree` });
      continue;
    }
    const here = tests.filter((t) => endOf(tree, t.facts)?.node === nodeId);
    // the same facts, and a different answer: the corrections or the XO's own tests are wrong, and XO cannot tell which
    const same = (a: Labelled['facts'], b: Labelled['facts']) => tree.inputs.every((i) => a[i.name] === b[i.name]);
    if (g.cases.some((x) => here.some((t) => same(t.facts, x.facts) && t.outcome !== x.outcome))) {
      changes.push({
        ...change,
        unresolved: 'the corrections and the XO’s own test cases here cannot both be right: a person must decide',
      });
      continue;
    }
    const cases = [...here, ...g.cases].map((x) => ({
      facts: x.facts as Readonly<Record<string, number | boolean | string>>,
      answer: x.outcome,
    }));
    const outcomes = [...new Set([g.end.outcome, ...g.cases.map((x) => x.outcome)])];
    const facts = factsFor(
      tree,
      cases.map((x) => ({ facts: x.facts, outcome: x.answer })),
    );
    const local: Learned = learnTree(facts, outcomes, cases);
    if (local.leaf && local.outcome === g.end.outcome) {
      changes.push({
        ...change,
        unresolved: 'no check on the facts tells these corrections apart from the XO’s own cases here: a person must decide',
      });
      continue;
    }
    if (here.some((t) => predict(local, t.facts as Readonly<Record<string, number | boolean | string>>).outcome !== t.outcome)) {
      changes.push({
        ...change,
        unresolved: 'the corrections and the XO’s own test cases here cannot both be right: a person must decide',
      });
      continue;
    }
    const like = tree.nodes[nodeId] as Leaf;
    const build = (t: Learned): string => {
      const id = `${nodeId}_v${++fresh}`;
      // the new checks name where they came from, as a rule each decision made by them carries (“Decided by”)
      if (t.leaf) nodes[id] = leafFor(t.outcome, like);
      else
        nodes[id] = {
          type: 'branch',
          test: exprOf(t.split),
          then: build(t.yes),
          else: build(t.no),
          rule: `${correctionsKnowledgeId(p0.toVersion)} from ${g.cases.length} corrections`,
        };
      return id;
    };
    const top = build(local);
    nodes[nodeId] = nodes[top]!;
    delete nodes[top];
    used += g.cases.length;
    changes.push({ ...change, proposal: treeWords(local, facts) });
  }

  const proposed: DecisionTree = { ...tree, nodes };
  const valid = validateTree(proposed).length === 0;
  const after = valid ? proposed : tree;
  const asCases = corrected.map((x) => ({ facts: x.facts, outcome: x.outcome }));
  return {
    ...base,
    corrections: { total: corrected.length, used, alreadyRight },
    changes,
    tests: { before: score(tree, rules, tests), after: score(after, rules, tests) },
    correctionsRight: { before: score(tree, rules, asCases), after: score(after, rules, asCases) },
    ...(used > 0 && valid ? { tree: proposed } : {}),
  };
}

/** The proposal as a draft of the next version: the installed content, the proposed decision, and the corrections as examples. */
export function nextVersionDraft(
  content: InstalledContent,
  p: NextVersionProposal,
  corrections: readonly XoCorrection[],
  creatorDid: string,
): DraftContent {
  const trees = parseTrees(content.trees) ?? [];
  const tree = p.tree ?? trees.find((t) => t.id === p.treeId)!;
  const knowledge = isObject(content.knowledge) && Array.isArray(content.knowledge['nodes']) ? content.knowledge['nodes'] : [];
  const safety = parseSafetyRules(content.safety).filter((r) => r.applies_to === 'output');
  const tests: unknown[] = isObject(content.benchmark) && Array.isArray(content.benchmark['items']) ? content.benchmark['items'] : [];
  const title = content.name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  // a published XO's description is “<title>: <description>” (the starter and draft builders write it so)
  const description = content.metadata.description ?? '';
  const cut = description.indexOf(': ');
  return {
    identity: {
      name: content.name,
      version: p.toVersion,
      title: cut > 0 ? description.slice(0, cut).trim().slice(0, 120) || title : title,
      domain: content.metadata.domain ?? '',
      description: (cut > 0 ? description.slice(cut + 2).trim() : description).slice(0, 1000),
      scope: [...(content.metadata.scope ?? [])],
      limitations: [...(content.metadata.limitations ?? [])],
      creatorDid,
      sources: [{ title: `${content.name} ${content.version}, with ${p.corrections.used} corrections people made in this workspace` }],
    },
    knowledge: [
      ...knowledgeOf(knowledge),
      {
        id: correctionsKnowledgeId(p.toVersion),
        label: `What people corrected (${p.toVersion})`,
        text: correctionsText(p),
        source: `${p.corrections.used} corrections people made to ${content.name} ${content.version} in this workspace`,
      },
    ],
    tree,
    safety: safety.map((r) => ({ id: r.id, when: r.when, action: r.action, message: r.message ?? r.description ?? r.id })),
    examples: examplesOf(
      tests,
      tree,
      corrections.filter((c) => c.treeId === p.treeId),
    ),
  };
}

/** The installed version's own test cases, then the corrections (newest last), as many as a draft holds, each with its own id. */
function examplesOf(tests: readonly unknown[], tree: DecisionTree, corrections: readonly XoCorrection[]): DraftExample[] {
  const own = tests
    .filter(
      (x): x is Record<string, unknown> =>
        isObject(x) && isObject(x['input']) && typeof x['expected'] === 'string' && typeof x['id'] === 'string',
    )
    .map((x) => ({
      id: String(x['id'])
        .replace(/[^A-Za-z0-9_-]/g, '_')
        .slice(0, 64),
      input: typedFacts(tree, x['input'] as Record<string, unknown>),
      expected: String(x['expected']),
    }));
  const taken = new Set(own.map((x) => x.id));
  const room = Math.max(0, DRAFT_LIMITS.examples - own.length);
  const fixes = corrections.slice(-room).map((c, k) => {
    let id = `correction_${k + 1}`;
    for (let n = 2; taken.has(id); n++) id = `correction_${k + 1}_${n}`;
    taken.add(id);
    return {
      id,
      input: typedFacts(tree, c.facts),
      expected: c.shouldBe,
      explanation:
        `corrected by a person on ${c.at.slice(0, 10)} (the XO said “${c.was}”)${c.note !== undefined ? `: ${c.note}` : ''}`.slice(0, 2000),
    };
  });
  return [...own.slice(0, DRAFT_LIMITS.examples), ...fixes];
}

function knowledgeOf(nodes: readonly unknown[]): DraftContent['knowledge'] {
  return nodes
    .filter(isObject)
    .filter((k) => typeof k['id'] === 'string' && typeof k['text'] === 'string')
    .map((k) => ({
      id: String(k['id']).slice(0, 64),
      label: String(k['label'] ?? k['id']).slice(0, 200),
      text: String(k['text']).slice(0, 4000),
      source: String(k['source'] ?? 'the installed version').slice(0, 500),
    }));
}

/** The changes the corrections made, in words: what the new checks rest on. */
function correctionsText(p: NextVersionProposal): string {
  const lines = p.changes
    .filter((c) => c.proposal !== undefined)
    .map((c) => {
      const said = Object.entries(c.saidInstead)
        .map(([o, n]) => `${n} said “${o}”`)
        .join(', ');
      return `Where ${c.when}, ${p.package} ${p.fromVersion} answered “${c.answered}”; ${said}. Now: ${c.proposal!.map((l) => l.text).join('; ')}.`;
    });
  return lines.join('\n').slice(0, 4000);
}
