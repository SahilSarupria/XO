/**
 * X1 — an XO written in Studio by an expert, without code or a command line: its identity, the knowledge it rests on, one decision
 * tree, safety rules, and worked examples that are also its test cases. A draft is checked exactly as a shipped starter is (the
 * same files, read by the same reader: `starterFromFiles`), previewed on sample rows, signed by its author and a reviewer in their
 * own browsers, and published as an ordinary `.xo` package.
 *
 * A draft is built deterministically, so its package id (the manifest's Merkle root) changes exactly when its content does. Any
 * edit drops the signatures, which were over the content before it.
 */
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  describeExpression,
  evaluateSafetyRules,
  evaluateTree,
  expressionNames,
  validateTree,
  type DecisionTree,
  type SafetyRule,
  type TreeInput,
  type TreeNode,
} from '@xo/capability-layer';
import {
  encodeLoraContainer,
  inspectAdapter,
  MAX_ADAPTER_BYTES,
  MAX_ADAPTERS,
  signableManifestBytes,
  sniffAdapterFormat,
  type AdapterFormat,
} from '@xo/package-sdk';
import { ErrorCode, XoError } from '@xo/errors';
import { memoryFiles, starterBundle, starterFromFiles, type Starter } from '../library/starters.js';

export type PlainValue = string | number | boolean;

export interface DraftIdentity {
  /** The package name: lower case letters, digits and underscores. */
  readonly name: string;
  readonly version: string;
  readonly title: string;
  readonly domain: string;
  readonly description: string;
  readonly scope: readonly string[];
  readonly limitations: readonly string[];
  /** Who wrote it, as signers know them: the author's signature must be by this identity. */
  readonly creatorDid: string;
  readonly sources: readonly { readonly title: string; readonly url?: string }[];
}

export interface DraftKnowledge {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly source: string;
}

/** A safety rule over what the decision answered (and the facts it was given): blocked or warned, with the words a person reads. */
export interface DraftSafetyRule {
  readonly id: string;
  readonly when: string;
  readonly action: 'block' | 'warn';
  readonly message: string;
}

/** A worked example, which is also a test case: these facts give this outcome, and (optionally) why. */
export interface DraftExample {
  readonly id: string;
  readonly input: Readonly<Record<string, PlainValue>>;
  readonly expected: string;
  readonly explanation?: string;
}

export interface DraftSignature {
  readonly signerDid: string;
  readonly role: 'creator' | 'reviewer';
  readonly signature: string;
  /** The package id the signature is over: a signature over older content is never kept. */
  readonly packageId: string;
  readonly by: string;
  readonly at: string;
}

/**
 * X13: a weight adapter added to a draft: a LoRA adapter for one local base model, checked when it was added (safetensors or GGUF
 * only). Its bytes are kept beside the draft, by their SHA-256.
 */
export interface DraftAdapter {
  readonly id: string;
  readonly baseModel: string;
  readonly architecture: string;
  readonly format: AdapterFormat;
  readonly sha256: string;
  readonly bytes: number;
  readonly tensors: number;
  readonly parameters: number;
  readonly rank?: number;
  readonly alpha?: number;
  readonly description?: string;
  readonly addedBy: string;
  readonly addedAt: string;
}

export interface XoDraft {
  readonly draftId: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly identity: DraftIdentity;
  readonly knowledge: readonly DraftKnowledge[];
  readonly tree: DecisionTree;
  readonly safety: readonly DraftSafetyRule[];
  readonly examples: readonly DraftExample[];
  readonly signatures: readonly DraftSignature[];
  readonly published?: { readonly packageId: string; readonly version: string; readonly at: string; readonly by: string };
  /** X13: weight adapters for local models, in the order they were added. */
  readonly adapters?: readonly DraftAdapter[];
}

/**
 * The parts a person edits, and (X13) the draft's weight adapters as the container its package carries: part of its content, so a
 * changed adapter is a new package id and any signature over the old one goes.
 */
export type DraftContent = Pick<XoDraft, 'identity' | 'knowledge' | 'tree' | 'safety' | 'examples'> & { readonly weights?: Uint8Array };

export const DRAFT_LIMITS = Object.freeze({
  knowledge: 200,
  nodes: 300,
  inputs: 60,
  safety: 50,
  examples: 500,
  text: 4000,
  previewRows: 500,
  minExamples: 3,
});

/** The leaf field that is the decision's answer: what an example's `expected` is compared with. */
export const OUTCOME_FIELD = 'outcome';
/** What an example expects when a fact it leaves out is one the decision needs: no decision, and the fact asked for. */
export const NOT_DECIDED = 'not decided';

const NAME = /^[a-z][a-z0-9_]{2,63}$/;
const IDENT = /^[a-z][a-z0-9_]{0,63}$/;
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const DID = /^did:[a-z0-9]+:[A-Za-z0-9._:%@-]{1,200}$/;
const RESERVED = new Set(['true', 'false', 'null', 'abs', 'min', 'max', 'round', 'floor', 'ceil', 'input_text']);

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, what: string, max = 300, required = true): string => {
  if (v === undefined && !required) return '';
  if (typeof v !== 'string' || (required && v.trim() === '') || v.length > max) bad(`${what} is text of at most ${max} characters`);
  return (v as string).trim();
};
const list = (v: unknown, what: string, max: number): unknown[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) bad(`${what} is a list of at most ${max}`);
  return v as unknown[];
};
const sentences = (v: unknown, what: string): string[] => list(v, what, 30).map((x, i) => text(x, `${what} ${i + 1}`, 500));
const plain = (v: unknown): v is PlainValue =>
  typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** Reads what a person sends for a draft's content. Shape only: whether it hangs together is `checkDraft`'s to say. */
export function parseDraftContent(v: unknown): DraftContent {
  if (!isObject(v)) return bad('a draft is an object');
  const id = v['identity'];
  if (!isObject(id)) return bad('"identity" is required');
  const name = text(id['name'], 'identity.name', 64);
  if (!NAME.test(name)) bad('identity.name is lower case letters, digits and underscores, starting with a letter (3 to 64)');
  const version = text(id['version'], 'identity.version', 20);
  if (!VERSION.test(version)) bad('identity.version is like 1.0.0');
  const creatorDid = text(id['creatorDid'], 'identity.creatorDid', 256);
  if (!DID.test(creatorDid)) bad('identity.creatorDid is an identity such as did:xo:…');
  const sources = list(id['sources'], 'identity.sources', 30).map((s, i) => {
    if (!isObject(s)) return bad(`identity.sources ${i + 1} is { title, url? }`);
    const url = s['url'];
    if (url !== undefined && (typeof url !== 'string' || !/^https:\/\/\S{3,2000}$/.test(url)))
      bad(`identity.sources ${i + 1}: the address is an https address`);
    return { title: text(s['title'], `identity.sources ${i + 1} title`, 300), ...(typeof url === 'string' ? { url } : {}) };
  });
  const identity: DraftIdentity = {
    name,
    version,
    title: text(id['title'], 'identity.title', 120),
    // a draft may be saved half written: what it still needs is checkDraft's to say
    domain: text(id['domain'], 'identity.domain', 200, false),
    description: text(id['description'], 'identity.description', 1000, false),
    scope: sentences(id['scope'], 'identity.scope'),
    limitations: sentences(id['limitations'], 'identity.limitations'),
    creatorDid,
    sources,
  };

  const knowledge = list(v['knowledge'], 'knowledge', DRAFT_LIMITS.knowledge).map((k, i) => {
    if (!isObject(k)) return bad(`knowledge ${i + 1} is { id, label, text, source }`);
    const kid = text(k['id'], `knowledge ${i + 1} id`, 64);
    if (!ID.test(kid)) bad(`knowledge ${i + 1}: the id is letters, digits, - and _`);
    return {
      id: kid,
      label: text(k['label'], `knowledge ${i + 1} label`, 200),
      text: text(k['text'], `knowledge ${i + 1} text`, DRAFT_LIMITS.text),
      source: text(k['source'], `knowledge ${i + 1} source`, 500),
    };
  });

  const t = v['tree'];
  if (!isObject(t)) return bad('"tree" is required');
  const inputs = list(t['inputs'], 'tree.inputs', DRAFT_LIMITS.inputs).map((x, i): TreeInput => {
    if (!isObject(x)) return bad(`tree input ${i + 1} is { name, type, description }`);
    const n = text(x['name'], `tree input ${i + 1} name`, 64);
    if (!IDENT.test(n) || RESERVED.has(n)) bad(`tree input ${i + 1}: “${n}” is not a usable name (lower case, digits and _)`);
    const type = x['type'];
    if (type !== 'number' && type !== 'string' && type !== 'boolean') bad(`tree input ${n}: the type is number, string or boolean`);
    const e = x['enum'];
    const values =
      e === undefined ? undefined : list(e, `tree input ${n} values`, 50).map((y, j) => text(y, `tree input ${n} value ${j + 1}`, 100));
    if (values !== undefined && type !== 'string') bad(`tree input ${n}: only text can have a list of values`);
    return {
      name: n,
      type: type as TreeInput['type'],
      description: text(x['description'], `tree input ${n} description`, 500),
      ...(values !== undefined && values.length > 0 ? { enum: values } : {}),
    };
  });
  const rawNodes = t['nodes'];
  if (!isObject(rawNodes) || Object.keys(rawNodes).length === 0 || Object.keys(rawNodes).length > DRAFT_LIMITS.nodes)
    return bad(`tree.nodes is an object of 1 to ${DRAFT_LIMITS.nodes} steps`);
  const nodes: Record<string, TreeNode> = {};
  for (const [nid, raw] of Object.entries(rawNodes)) {
    if (!ID.test(nid)) bad(`tree step “${nid}”: an id is letters, digits, - and _`);
    if (!isObject(raw)) return bad(`tree step ${nid} is an object`);
    const rule = raw['rule'] === undefined ? undefined : text(raw['rule'], `tree step ${nid} rule`, 200);
    const note = raw['note'] === undefined ? undefined : text(raw['note'], `tree step ${nid} note`, 500);
    const extra = { ...(rule !== undefined ? { rule } : {}), ...(note !== undefined ? { note } : {}) };
    if (raw['type'] === 'branch')
      nodes[nid] = {
        type: 'branch',
        test: text(raw['test'], `tree step ${nid} test`, 1000),
        then: text(raw['then'], `tree step ${nid} then`, 64),
        else: text(raw['else'], `tree step ${nid} else`, 64),
        ...extra,
      };
    else if (raw['type'] === 'compute') {
      const set = raw['set'];
      if (!isObject(set) || Object.keys(set).length === 0) return bad(`tree step ${nid}: a calculation sets at least one value`);
      const out: Record<string, string> = {};
      for (const [k, e] of Object.entries(set)) {
        if (!IDENT.test(k) || RESERVED.has(k)) bad(`tree step ${nid}: “${k}” is not a usable name`);
        out[k] = text(e, `tree step ${nid} ${k}`, 1000);
      }
      nodes[nid] = { type: 'compute', set: out, next: text(raw['next'], `tree step ${nid} next`, 64), ...extra };
    } else if (raw['type'] === 'leaf') {
      const output = raw['output'];
      if (!isObject(output) || Object.keys(output).length === 0 || Object.keys(output).length > 30)
        return bad(`tree step ${nid}: an outcome says at least one thing`);
      const o: Record<string, PlainValue> = {};
      for (const [k, val] of Object.entries(output)) {
        if (!IDENT.test(k)) bad(`tree step ${nid}: “${k}” is not a usable name`);
        if (!plain(val) || (typeof val === 'string' && val.length > 1000)) bad(`tree step ${nid}: ${k} is text, a number or yes/no`);
        o[k] = val as PlainValue;
      }
      nodes[nid] = { type: 'leaf', output: o, ...extra };
    } else bad(`tree step ${nid}: the type is branch, compute or leaf`);
  }
  const tid = text(t['id'], 'tree.id', 64);
  if (!IDENT.test(tid)) bad('tree.id is lower case letters, digits and _');
  const tree: DecisionTree = {
    id: tid,
    description: text(t['description'], 'tree.description', 1000),
    inputs,
    start: text(t['start'], 'tree.start', 64),
    nodes,
  };

  const safety = list(v['safety'], 'safety', DRAFT_LIMITS.safety).map((r, i) => {
    if (!isObject(r)) return bad(`safety rule ${i + 1} is { id, when, action, message }`);
    const sid = text(r['id'], `safety rule ${i + 1} id`, 64);
    if (!ID.test(sid)) bad(`safety rule ${i + 1}: the id is letters, digits, - and _`);
    if (r['action'] !== 'block' && r['action'] !== 'warn') bad(`safety rule ${sid}: the action is block or warn`);
    return {
      id: sid,
      when: text(r['when'], `safety rule ${sid} condition`, 1000),
      action: r['action'] as 'block' | 'warn',
      message: text(r['message'], `safety rule ${sid} message`, 500),
    };
  });

  const examples = list(v['examples'], 'examples', DRAFT_LIMITS.examples).map((x, i) => {
    if (!isObject(x)) return bad(`example ${i + 1} is { id, input, expected }`);
    const eid = text(x['id'], `example ${i + 1} id`, 64);
    if (!ID.test(eid)) bad(`example ${i + 1}: the id is letters, digits, - and _`);
    const input = x['input'];
    if (!isObject(input) || Object.keys(input).length > DRAFT_LIMITS.inputs) return bad(`example ${eid}: the facts are an object`);
    const facts: Record<string, PlainValue> = {};
    for (const [k, val] of Object.entries(input)) {
      if (val === null || val === '') continue;
      if (!plain(val) || (typeof val === 'string' && val.length > 1000)) bad(`example ${eid}: ${k} is text, a number or yes/no`);
      facts[k] = val as PlainValue;
    }
    const explanation =
      x['explanation'] === undefined || x['explanation'] === '' ? undefined : text(x['explanation'], `example ${eid} explanation`, 2000);
    return {
      id: eid,
      input: facts,
      expected: text(x['expected'], `example ${eid} expected outcome`, 300),
      ...(explanation !== undefined ? { explanation } : {}),
    };
  });
  return { identity, knowledge, tree, safety, examples };
}

// ------------------------------------------------------------------------------------------------------------ checking

export interface DraftProblem {
  /** Where: `identity`, `knowledge`, `tree`, `tree:<step>`, `safety:<id>`, `example:<id>`. */
  readonly where: string;
  readonly message: string;
}

export interface ExampleResult {
  readonly id: string;
  readonly passed: boolean;
  readonly got?: string;
  readonly why?: string;
  readonly blockedBy?: readonly string[];
}

export interface DraftCheck {
  readonly problems: readonly DraftProblem[];
  readonly examples: readonly ExampleResult[];
  /** Every branch's test and every safety rule, in words. */
  readonly words: { readonly steps: Readonly<Record<string, string>>; readonly safety: Readonly<Record<string, string>> };
  /** The package id the draft builds to, when it builds. */
  readonly packageId?: string;
  readonly ready: boolean;
}

const leaves = (t: DecisionTree) =>
  Object.entries(t.nodes).filter((e): e is [string, Extract<TreeNode, { type: 'leaf' }>] => e[1].type === 'leaf');

/** The names a safety rule may read: the tree's inputs, what its calculations set, and what its outcomes say. */
function knownNames(t: DecisionTree): Set<string> {
  const names = new Set(t.inputs.map((i) => i.name));
  for (const n of Object.values(t.nodes)) {
    if (n.type === 'compute') for (const k of Object.keys(n.set)) names.add(k);
    if (n.type === 'leaf') for (const k of Object.keys(n.output)) names.add(k);
  }
  return names;
}

const safe = <T>(f: () => T): T | undefined => {
  try {
    return f();
  } catch {
    return undefined;
  }
};

/** What a draft needs before it can be signed and published, and how its examples fare. Never throws. */
export function checkDraft(c: DraftContent): DraftCheck {
  const problems: DraftProblem[] = [];
  const add = (where: string, message: string) => problems.push({ where, message });
  const t = c.tree;
  for (const p of validateTree(t)) add('tree', p);
  const reachable = new Set<string>();
  const walk = (id: string) => {
    if (reachable.has(id) || t.nodes[id] === undefined) return;
    reachable.add(id);
    const n = t.nodes[id]!;
    if (n.type === 'branch') [n.then, n.else].forEach(walk);
    if (n.type === 'compute') walk(n.next);
  };
  walk(t.start);
  for (const id of Object.keys(t.nodes)) if (!reachable.has(id)) add(`tree:${id}`, 'no path reaches this step');
  const declared = new Set(t.inputs.map((i) => i.name));
  if (new Set(t.inputs.map((i) => i.name)).size !== t.inputs.length) add('tree', 'two facts have the same name');
  const computed = new Set(Object.values(t.nodes).flatMap((n) => (n.type === 'compute' ? Object.keys(n.set) : [])));
  for (const [id, n] of Object.entries(t.nodes)) {
    const exprs =
      n.type === 'branch'
        ? [n.test]
        : n.type === 'compute'
          ? Object.values(n.set)
          : Object.values(n.output)
              .filter((x): x is string => typeof x === 'string' && x.startsWith('='))
              .map((x) => x.slice(1));
    for (const e of exprs) {
      const names = safe(() => expressionNames(e));
      if (names === undefined) continue; // validateTree said why
      const unknown = names.filter((x) => !declared.has(x) && !computed.has(x));
      if (unknown.length > 0)
        add(
          `tree:${id}`,
          `reads ${unknown.join(', ')}, which ${unknown.length === 1 ? 'is not a fact the decision takes' : 'are not facts the decision takes'}`,
        );
    }
  }
  if (t.inputs.length === 0) add('tree', 'the decision takes no facts: say what it looks at');
  const outcomes = leaves(t);
  for (const [id, n] of outcomes) {
    const o = n.output[OUTCOME_FIELD];
    if (typeof o !== 'string' || o.trim() === '') add(`tree:${id}`, `every outcome says its answer in “${OUTCOME_FIELD}”`);
  }
  if (c.knowledge.length === 0) add('knowledge', 'say what the decision rests on: at least one piece of knowledge');
  if (new Set(c.knowledge.map((k) => k.id)).size !== c.knowledge.length) add('knowledge', 'two pieces of knowledge have the same id');
  const kids = new Set(c.knowledge.map((k) => k.id));
  for (const [id, n] of Object.entries(t.nodes))
    if (n.rule !== undefined && !kids.has(n.rule.split(' ')[0]!) && !kids.has(n.rule))
      add(`tree:${id}`, `rests on “${n.rule}”, which is not in the knowledge`);
  if (c.identity.domain === '') add('identity', 'say what field of work it is for (its domain)');
  if (c.identity.description === '') add('identity', 'say in a sentence what it decides (its description)');
  if (c.identity.scope.length === 0) add('identity', 'say what it is for (its scope)');
  if (c.identity.limitations.length === 0) add('identity', 'say at least one thing it does not do (its limitations)');

  const names = knownNames(t);
  const words: { steps: Record<string, string>; safety: Record<string, string> } = { steps: {}, safety: {} };
  for (const [id, n] of Object.entries(t.nodes))
    if (n.type === 'branch') {
      const w = safe(() => describeExpression(n.test));
      if (w !== undefined) words.steps[id] = w;
    }
  if (new Set(c.safety.map((r) => r.id)).size !== c.safety.length) add('safety', 'two safety rules have the same id');
  for (const r of c.safety) {
    const ns = safe(() => expressionNames(r.when));
    if (ns === undefined) {
      add(`safety:${r.id}`, 'the condition is not one XO can read');
      continue;
    }
    words.safety[r.id] = describeExpression(r.when);
    const unknown = ns.filter((x) => !names.has(x));
    if (unknown.length > 0) add(`safety:${r.id}`, `reads ${unknown.join(', ')}, which the decision neither takes nor answers`);
  }

  const rules: SafetyRule[] = c.safety.map((r) => ({ id: r.id, applies_to: 'output', when: r.when, action: r.action, message: r.message }));
  const examples: ExampleResult[] = c.examples.map((x) => {
    const unknown = Object.keys(x.input).filter((k) => !declared.has(k));
    if (unknown.length > 0) return { id: x.id, passed: false, why: `gives facts the decision does not take: ${unknown.join(', ')}` };
    const r = safe(() => evaluateTree(t, x.input));
    if (r === undefined) return { id: x.id, passed: false, why: 'the decision could not run' };
    if (!r.ok) {
      if (r.error === 'missing_facts' && x.expected === NOT_DECIDED) return { id: x.id, passed: true, got: NOT_DECIDED };
      return {
        id: x.id,
        passed: false,
        why:
          r.error === 'missing_facts'
            ? `needs ${r.missing.map((m) => m.name).join(', ')}`
            : r.error === 'invalid_facts'
              ? r.problems.join('; ')
              : r.message,
      };
    }
    const got = String(r.output[OUTCOME_FIELD] ?? '');
    const gate = evaluateSafetyRules(rules, { output: { ...x.input, ...r.output } });
    const blockedBy = gate.violations.filter((v) => v.action === 'block').map((v) => v.ruleId);
    const passed = got === x.expected && blockedBy.length === 0;
    return {
      id: x.id,
      passed,
      got,
      ...(got !== x.expected
        ? { why: `the decision answers “${got}”` }
        : blockedBy.length > 0
          ? { why: `a safety rule blocks it (${blockedBy.join(', ')})` }
          : {}),
      ...(blockedBy.length > 0 ? { blockedBy } : {}),
    };
  });
  if (new Set(c.examples.map((x) => x.id)).size !== c.examples.length) add('examples', 'two examples have the same id');
  if (c.examples.length < DRAFT_LIMITS.minExamples)
    add('examples', `give at least ${DRAFT_LIMITS.minExamples} worked examples: they are also its tests`);
  for (const e of examples) if (!e.passed) add(`example:${e.id}`, e.why ?? 'does not give its expected outcome');
  const expected = new Set(c.examples.map((x) => x.expected));
  for (const [id, n] of outcomes) {
    const o = n.output[OUTCOME_FIELD];
    if (typeof o === 'string' && !expected.has(o)) add(`tree:${id}`, `no example shows the outcome “${o}”`);
  }

  let packageId: string | undefined;
  if (problems.length === 0) {
    try {
      packageId = draftBundle(c, []).manifest.merkleRoot as string;
    } catch (e) {
      add('package', (e as Error).message);
    }
  }
  return {
    problems,
    examples,
    words,
    ...(packageId !== undefined ? { packageId } : {}),
    ready: problems.length === 0 && packageId !== undefined,
  };
}

// ------------------------------------------------------------------------------------------------------------ building

/** The draft as a starter's files: the same reader then checks and builds it, so a drafted XO is held to a starter's rules. */
function draftFiles(
  c: DraftContent,
  signatures: readonly Pick<DraftSignature, 'signerDid' | 'role' | 'signature'>[],
): Map<string, Uint8Array> {
  const enc = (v: unknown) => new TextEncoder().encode(`${JSON.stringify(v, null, 2)}\n`);
  const files = new Map<string, Uint8Array>();
  files.set(
    'xo.json',
    enc({
      name: c.identity.name,
      version: c.identity.version,
      creatorDid: c.identity.creatorDid,
      title: c.identity.title,
      domain: c.identity.domain,
      description: c.identity.description,
      scope: c.identity.scope,
      limitations: c.identity.limitations,
      tags: ['authored'],
      // fixed words: review status is the signatures' to show, and must not change the package's content
      review: { status: 'written in XO Studio', by: 'a reviewer who signs it' },
      sources: c.identity.sources.length > 0 ? c.identity.sources : [{ title: 'written by its author in XO Studio' }],
      decision: c.tree.id,
    }),
  );
  files.set('knowledge.json', enc({ nodes: c.knowledge }));
  files.set('decisions.json', enc({ trees: [c.tree] }));
  files.set(
    'safety.json',
    enc({ rules: c.safety.map((r) => ({ id: r.id, applies_to: 'output', when: r.when, action: r.action, message: r.message })) }),
  );
  files.set(
    'benchmark.json',
    enc({
      methodology: 'The worked examples its author wrote in XO Studio: each gives the facts and the outcome the author expects.',
      items: c.examples.map((x) => ({ id: x.id, category: x.expected, input: x.input, expected: x.expected })),
    }),
  );
  const traces = c.examples.filter((x) => x.explanation !== undefined);
  if (traces.length > 0)
    files.set(
      'traces.jsonl',
      new TextEncoder().encode(
        `${traces.map((x) => JSON.stringify({ id: x.id, task_type: c.tree.id, input: x.input, reasoning: x.explanation, output: x.expected })).join('\n')}\n`,
      ),
    );
  if (c.weights !== undefined) files.set('weights.xolora', c.weights);
  if (signatures.length > 0)
    files.set(
      'signatures.json',
      enc({ signatures: signatures.map((s) => ({ signerDid: s.signerDid, role: s.role, signature: s.signature })) }),
    );
  return files;
}

export function draftStarter(
  c: DraftContent,
  signatures: readonly Pick<DraftSignature, 'signerDid' | 'role' | 'signature'>[] = [],
): Starter {
  return starterFromFiles('drafts', c.identity.name, memoryFiles(draftFiles(c, signatures)), {
    minCases: DRAFT_LIMITS.minExamples,
    checklist: false,
  });
}

export function draftBundle(c: DraftContent, signatures: readonly Pick<DraftSignature, 'signerDid' | 'role' | 'signature'>[]) {
  return starterBundle(draftStarter(c, signatures));
}

/** What a signer signs: the draft's manifest without signatures, and the package id it is. */
export function signable(c: DraftContent): { readonly packageId: string; readonly bytes: Uint8Array } {
  const b = draftBundle(c, []);
  return { packageId: b.manifest.merkleRoot as string, bytes: signableManifestBytes(b.manifest) };
}

// ------------------------------------------------------------------------------------------------------------ preview

export interface PreviewRow {
  readonly row: number;
  readonly facts: Readonly<Record<string, PlainValue>>;
  readonly ok: boolean;
  readonly outcome?: string;
  readonly output?: Readonly<Record<string, unknown>>;
  /** Each check the decision made, in words, and whether it held. */
  readonly steps?: readonly { readonly words: string; readonly held: boolean; readonly rests?: string }[];
  readonly blocked?: readonly { readonly rule: string; readonly message: string }[];
  readonly warned?: readonly { readonly rule: string; readonly message: string }[];
  readonly problem?: string;
}

/** Facts typed by the decision's inputs, from what a person pasted ("yes", "12,500", "Yes"). */
export function typedFacts(t: DecisionTree, raw: Readonly<Record<string, unknown>>): Record<string, PlainValue> {
  const out: Record<string, PlainValue> = {};
  for (const i of t.inputs) {
    const v = raw[i.name];
    if (v === undefined || v === null || v === '') continue;
    if (i.type === 'number') {
      const n =
        typeof v === 'number'
          ? v
          : Number(
              String(v)
                .replace(/[,₹\s]/g, '')
                .replace(/^rs\.?/i, ''),
            );
      out[i.name] = Number.isFinite(n) ? n : String(v);
    } else if (i.type === 'boolean') {
      const s = String(v).trim().toLowerCase();
      out[i.name] =
        typeof v === 'boolean'
          ? v
          : ['yes', 'y', 'true', '1', 'haan', 'हाँ'].includes(s)
            ? true
            : ['no', 'n', 'false', '0', 'nahin', 'nahi', 'नहीं'].includes(s)
              ? false
              : String(v);
    } else out[i.name] = String(v);
  }
  return out;
}

/** Rows from pasted CSV whose header names the decision's facts. */
export function rowsFromCsv(t: DecisionTree, csv: string): Record<string, string>[] {
  const lines = csv
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => l.trim() !== '');
  if (lines.length < 2) return bad('the rows are a header line and at least one row');
  const cells = (l: string) => {
    const out: string[] = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]!;
      if (q) {
        if (ch === '"' && l[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const key = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
  const header = cells(lines[0]!).map((h) => t.inputs.find((i) => i.name === key(h) || key(i.description) === key(h))?.name);
  if (!header.some((h) => h !== undefined)) return bad(`the header names none of the facts (${t.inputs.map((i) => i.name).join(', ')})`);
  if (lines.length - 1 > DRAFT_LIMITS.previewRows) return bad(`at most ${DRAFT_LIMITS.previewRows} rows at a time`);
  return lines.slice(1).map((l) => {
    const row: Record<string, string> = {};
    cells(l).forEach((v, i) => {
      const n = header[i];
      if (n !== undefined) row[n] = v;
    });
    return row;
  });
}

export function previewDraft(c: DraftContent, rows: readonly Readonly<Record<string, unknown>>[]): PreviewRow[] {
  const t = c.tree;
  const rules: SafetyRule[] = c.safety.map((r) => ({ id: r.id, applies_to: 'output', when: r.when, action: r.action, message: r.message }));
  const label = new Map(c.knowledge.map((k) => [k.id, k.label]));
  return rows.slice(0, DRAFT_LIMITS.previewRows).map((raw, i) => {
    const facts = typedFacts(t, raw);
    const r = safe(() => evaluateTree(t, facts));
    if (r === undefined) return { row: i + 1, facts, ok: false, problem: 'the decision could not run' };
    if (!r.ok)
      return {
        row: i + 1,
        facts,
        ok: false,
        problem:
          r.error === 'missing_facts'
            ? `needs ${r.missing.map((m) => m.description || m.name).join(', ')}`
            : r.error === 'invalid_facts'
              ? r.problems.join('; ')
              : r.message,
      };
    const gate = evaluateSafetyRules(rules, { output: { ...facts, ...r.output } });
    const steps = r.trace
      .filter((s) => s.test !== undefined)
      .map((s) => {
        const rests = s.rule !== undefined ? (label.get(s.rule) ?? label.get(s.rule.split(' ')[0]!) ?? s.rule) : undefined;
        return {
          words: safe(() => describeExpression(s.test!)) ?? s.test!,
          held: s.result === true,
          ...(rests !== undefined ? { rests } : {}),
        };
      });
    const blocked = gate.violations.filter((v) => v.action === 'block').map((v) => ({ rule: v.ruleId, message: v.message }));
    const warned = gate.violations.filter((v) => v.action === 'warn').map((v) => ({ rule: v.ruleId, message: v.message }));
    return {
      row: i + 1,
      facts,
      ok: true,
      outcome: String(r.output[OUTCOME_FIELD] ?? ''),
      output: r.output,
      steps,
      ...(blocked.length > 0 ? { blocked } : {}),
      ...(warned.length > 0 ? { warned } : {}),
    };
  });
}

// ------------------------------------------------------------------------------------------------------------ store

/** A new draft's content: one fact, one check, two outcomes, so the editor opens on something that runs. */
export function blankDraft(name: string, title: string, creatorDid: string): DraftContent {
  return {
    identity: {
      name,
      version: '0.1.0',
      title,
      domain: '',
      description: '',
      scope: [],
      limitations: [],
      creatorDid,
      sources: [],
    },
    knowledge: [],
    tree: {
      id: 'decision',
      description: `What ${title} decides`,
      inputs: [{ name: 'amount', type: 'number', description: 'the amount' }],
      start: 'check_1',
      nodes: {
        check_1: { type: 'branch', test: 'amount > 10000', then: 'outcome_1', else: 'outcome_2' },
        outcome_1: { type: 'leaf', output: { [OUTCOME_FIELD]: 'needs a person', needs_person: true } },
        outcome_2: { type: 'leaf', output: { [OUTCOME_FIELD]: 'approved', needs_person: false } },
      },
    },
    safety: [],
    examples: [],
  };
}

export class DraftStore {
  private readonly dir: string;
  private static queue = new Map<string, Promise<unknown>>();

  constructor(workspaceDir: string) {
    this.dir = join(workspaceDir, 'authoring', 'drafts');
  }

  private file(id: string): string {
    if (!/^drf_[a-f0-9]{24}$/.test(id)) throw new XoError(ErrorCode.NOT_FOUND, 'no such draft');
    return join(this.dir, `${id}.json`);
  }

  private serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const key = `${this.dir}/${id}`;
    const run = (DraftStore.queue.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
    DraftStore.queue.set(key, run);
    return run;
  }

  async list(): Promise<XoDraft[]> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    const out: XoDraft[] = [];
    for (const f of files.filter((x) => /^drf_[a-f0-9]{24}\.json$/.test(x)))
      out.push(JSON.parse(await readFile(join(this.dir, f), 'utf8')) as XoDraft);
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(id: string): Promise<XoDraft> {
    try {
      return JSON.parse(await readFile(this.file(id), 'utf8')) as XoDraft;
    } catch (e) {
      if (e instanceof XoError) throw e;
      throw new XoError(ErrorCode.NOT_FOUND, 'no such draft');
    }
  }

  private async write(d: XoDraft): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file(d.draftId)}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(d));
    await rename(tmp, this.file(d.draftId));
  }

  async create(content: DraftContent, by: string, now = new Date()): Promise<XoDraft> {
    const d: XoDraft = {
      draftId: `drf_${randomBytes(12).toString('hex')}`,
      revision: 1,
      createdAt: now.toISOString(),
      createdBy: by,
      updatedAt: now.toISOString(),
      updatedBy: by,
      ...content,
      signatures: [],
    };
    await this.write(d);
    return d;
  }

  /** Applies `fn` to the draft at `expectedRevision`; a draft changed since is refused (412), never overwritten. */
  async change(id: string, expectedRevision: number | undefined, fn: (d: XoDraft) => Omit<XoDraft, 'revision'>): Promise<XoDraft> {
    return this.serial(id, async () => {
      const cur = await this.get(id);
      if (expectedRevision !== undefined && expectedRevision !== cur.revision)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the draft changed since you opened it (now revision ${cur.revision}); reload it first`,
        );
      const next = { ...fn(cur), revision: cur.revision + 1 } as XoDraft;
      await this.write(next);
      return next;
    });
  }

  async remove(id: string): Promise<void> {
    await this.serial(id, async () => {
      await this.get(id);
      await unlink(this.file(id));
      await rm(this.adapterDir(id), { recursive: true, force: true });
    });
  }

  // ---- X13: weight adapters

  private adapterDir(id: string): string {
    return join(this.dir, `${id}.adapters`);
  }

  /** Built containers, by draft and adapters (a draft's adapters change only through this store). */
  private static containers = new Map<string, Uint8Array>();

  /** The draft's adapters as the container its package carries, or undefined when it has none. */
  async weights(d: XoDraft): Promise<Uint8Array | undefined> {
    const list = d.adapters ?? [];
    if (list.length === 0) return undefined;
    const key = `${this.dir}/${d.draftId}:${JSON.stringify(list.map(({ addedAt: _a, addedBy: _b, ...rest }) => rest))}`;
    const hit = DraftStore.containers.get(key);
    if (hit !== undefined) return hit;
    const files = await Promise.all(
      list.map(async (a) => {
        const bytes = new Uint8Array(await readFile(join(this.adapterDir(d.draftId), a.sha256)));
        if (createHash('sha256').update(bytes).digest('hex') !== a.sha256)
          throw new XoError(ErrorCode.CRYPTO_HASH_MISMATCH, `the stored file of weight adapter ${a.id} has changed; add it again`);
        return {
          id: a.id,
          baseModel: a.baseModel,
          architecture: a.architecture,
          format: a.format,
          bytes,
          ...(a.rank !== undefined ? { rank: a.rank } : {}),
          ...(a.alpha !== undefined ? { alpha: a.alpha } : {}),
          ...(a.description !== undefined ? { description: a.description } : {}),
        };
      }),
    );
    const box = encodeLoraContainer(files);
    if (DraftStore.containers.size >= 8) DraftStore.containers.delete(DraftStore.containers.keys().next().value!);
    DraftStore.containers.set(key, box);
    return box;
  }

  /**
   * Adds (or replaces, by id) a weight adapter, guarded by `expectedRevision`. The file is checked first: safetensors or GGUF only,
   * a LoRA adapter, its structure and values sound. Any signature goes: the content changed.
   */
  async putAdapter(
    id: string,
    expectedRevision: number,
    input: {
      readonly adapterId: string;
      readonly baseModel: string;
      readonly architecture: string;
      readonly rank?: number;
      readonly alpha?: number;
      readonly description?: string;
    },
    bytes: Uint8Array,
    by: string,
    now = new Date(),
  ): Promise<XoDraft> {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.adapterId)) bad('an adapter id is lower case letters, digits, ".", "_" or "-"');
    const baseModel = input.baseModel.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._/-]{0,127}(:[a-z0-9][a-z0-9._-]{0,63})?$/.test(baseModel))
      bad('"baseModel" names the model it was trained on as your local model server names it (e.g. llama3.2:3b)');
    if (!/^[a-z0-9_]{1,32}$/.test(input.architecture)) bad('"architecture" is the base model’s architecture (e.g. llama, qwen2)');
    if (input.rank !== undefined && !(Number.isInteger(input.rank) && input.rank >= 1 && input.rank <= 4096))
      bad('"rank" is from 1 to 4096');
    if (input.alpha !== undefined && !(Number.isFinite(input.alpha) && input.alpha > 0)) bad('"alpha" is a positive number');
    if (bytes.byteLength === 0) bad('send the adapter file as the request body');
    const sniffed = sniffAdapterFormat(bytes);
    if ('refused' in sniffed) bad(`this file cannot be an adapter: ${sniffed.refused}`);
    const format = (sniffed as { format: AdapterFormat }).format;
    const seen = inspectAdapter(bytes, format, input.architecture);
    if (!seen.ok) bad(`this adapter does not check out: ${seen.problems.slice(0, 3).join('; ')}`);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return this.serial(id, async () => {
      const cur = await this.get(id);
      if (expectedRevision !== cur.revision)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the draft changed since you opened it (now revision ${cur.revision}); reload it first`,
        );
      const others = (cur.adapters ?? []).filter((a) => a.id !== input.adapterId);
      if (others.length >= MAX_ADAPTERS) bad(`an XO carries at most ${MAX_ADAPTERS} weight adapters`);
      if (others.some((a) => a.baseModel === baseModel)) bad(`another of its adapters is already for ${baseModel}`);
      if (others.reduce((n, a) => n + a.bytes, 0) + bytes.byteLength > MAX_ADAPTER_BYTES)
        bad(`its adapters together are at most ${MAX_ADAPTER_BYTES / 1024 / 1024} MiB`);
      await mkdir(this.adapterDir(id), { recursive: true });
      const tmp = join(this.adapterDir(id), `${sha256}.${randomBytes(6).toString('hex')}.tmp`);
      await writeFile(tmp, bytes);
      await rename(tmp, join(this.adapterDir(id), sha256));
      const seenOk = seen as { tensors: number; parameters: number };
      const description = input.description?.trim().slice(0, 300);
      const entry: DraftAdapter = {
        id: input.adapterId,
        baseModel,
        architecture: input.architecture,
        format,
        sha256,
        bytes: bytes.byteLength,
        tensors: seenOk.tensors,
        parameters: seenOk.parameters,
        ...(input.rank !== undefined ? { rank: input.rank } : {}),
        ...(input.alpha !== undefined ? { alpha: input.alpha } : {}),
        ...(description !== undefined && description !== '' ? { description } : {}),
        addedBy: by,
        addedAt: now.toISOString(),
      };
      const replaced = (cur.adapters ?? []).some((a) => a.id === input.adapterId);
      const adapters = replaced
        ? (cur.adapters ?? []).map((a) => (a.id === input.adapterId ? entry : a))
        : [...(cur.adapters ?? []), entry];
      const next: XoDraft = { ...cur, adapters, signatures: [], updatedAt: now.toISOString(), updatedBy: by, revision: cur.revision + 1 };
      await this.write(next);
      await this.sweep(next);
      return next;
    });
  }

  /** Removes a weight adapter, guarded by `expectedRevision`. */
  async removeAdapter(id: string, expectedRevision: number, adapterId: string, by: string, now = new Date()): Promise<XoDraft> {
    return this.serial(id, async () => {
      const cur = await this.get(id);
      if (expectedRevision !== cur.revision)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the draft changed since you opened it (now revision ${cur.revision}); reload it first`,
        );
      if (!(cur.adapters ?? []).some((a) => a.id === adapterId)) throw new XoError(ErrorCode.NOT_FOUND, `no weight adapter "${adapterId}"`);
      const next: XoDraft = {
        ...cur,
        adapters: (cur.adapters ?? []).filter((a) => a.id !== adapterId),
        signatures: [],
        updatedAt: now.toISOString(),
        updatedBy: by,
        revision: cur.revision + 1,
      };
      await this.write(next);
      await this.sweep(next);
      return next;
    });
  }

  /** Files of adapters the draft no longer has. */
  private async sweep(d: XoDraft): Promise<void> {
    const keep = new Set((d.adapters ?? []).map((a) => a.sha256));
    for (const f of await readdir(this.adapterDir(d.draftId)).catch(() => [] as string[]))
      if (!keep.has(f)) await rm(join(this.adapterDir(d.draftId), f), { force: true });
  }
}
