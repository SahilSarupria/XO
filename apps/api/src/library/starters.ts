/**
 * X14 — starter XOs: ready-made Experience Objects shipped as plain data folders (`apps/api/starter-xos/<collection>/<id>/`), so a
 * practising professional can read, correct and sign each one off without touching code. This module reads them, checks every
 * part the same way an uploaded package is checked (trees that parse, safety rules of the executable form, a benchmark of cases
 * with expected answers), and builds each into an ordinary `.xo` package with the package SDK. Nothing here knows what any starter
 * is about: the words live in the folders.
 *
 * A starter folder holds `xo.json` (identity, scope, limitations, sources, review status), `knowledge.json`, `decisions.json`,
 * `safety.json`, `traces.jsonl`, `prompts.json`, `benchmark.json`, `REVIEW.md` (the reviewer's checklist) and, once a professional
 * has signed it, `signatures.json` (detached signatures over the built manifest, see `scripts/starter-xos.ts`). A starter is built
 * deterministically, so its package id (the manifest's Merkle root) is the same on every server until its files change.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSafetyRules, parseTrees, validateTree, type DecisionTree } from '@xo/capability-layer';
import { decodeLoraContainer, ManifestBuilder, MAX_ADAPTER_BYTES, packBundle, type PackageBundle } from '@xo/package-sdk';

export const STARTERS_DIR = fileURLToPath(new URL('../../starter-xos/', import.meta.url));

/** The files a starter folder must have. */
const REQUIRED_FILES = ['xo.json', 'knowledge.json', 'decisions.json', 'safety.json', 'benchmark.json', 'REVIEW.md'] as const;
const NAME = /^[a-z][a-z0-9_]{2,63}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const MAX_FILE_BYTES = 512 * 1024;
/** X13: the one file that may be larger: an XO's weight adapters (`weights.xolora`, an XO adapter container). */
const WEIGHTS_FILE = 'weights.xolora';
const maxBytesOf = (file: string) => (file === WEIGHTS_FILE ? MAX_ADAPTER_BYTES + 1024 * 1024 : MAX_FILE_BYTES);

export interface StarterSource {
  readonly title: string;
  readonly url?: string;
}

export interface StarterSignature {
  readonly signerDid: string;
  readonly role: 'creator' | 'reviewer';
  readonly signature: string;
}

export interface StarterBenchmarkCase {
  readonly id: string;
  readonly category: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly expected: string;
}

export interface Starter {
  /** `<collection>/<name>`: unique across collections. */
  readonly id: string;
  readonly collection: string;
  readonly name: string;
  readonly version: string;
  readonly title: string;
  readonly domain: string;
  readonly description: string;
  readonly scope: readonly string[];
  readonly limitations: readonly string[];
  readonly tags: readonly string[];
  readonly creatorDid: string;
  /** What the folder says about review; `signedOff` is true only when a reviewer's signature is attached. */
  readonly review: { readonly status: string; readonly by: string; readonly signedOff: boolean };
  readonly sources: readonly StarterSource[];
  /** The checklist a reviewer works through (the `- [ ]` lines of REVIEW.md). */
  readonly checklist: readonly string[];
  readonly knowledge: { readonly count: number };
  readonly decision: DecisionTree;
  readonly judgment?: { readonly id: string; readonly name: string; readonly description: string };
  readonly benchmark: readonly StarterBenchmarkCase[];
  readonly signatures: readonly StarterSignature[];
  /** The component bytes, in package order (knowledge carries the starter's provenance). */
  readonly files: {
    readonly knowledge: Uint8Array;
    readonly decisions: Uint8Array;
    readonly safety: Uint8Array;
    readonly benchmark: Uint8Array;
    readonly traces?: Uint8Array;
    readonly prompts?: Uint8Array;
    /** X13: weight adapters for local models (an XO adapter container). */
    readonly weights?: Uint8Array;
  };
}

export interface StarterCollection {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly starters: readonly Starter[];
}

export interface StarterProblem {
  readonly id: string;
  readonly why: string;
}

export interface StarterCatalogue {
  readonly collections: readonly StarterCollection[];
  /** Folders that could not be read as a starter, and why: never silently dropped. */
  readonly problems: readonly StarterProblem[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim().length > 0);
const plainValue = (v: unknown): boolean => v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** Where a starter's files come from: a folder on disk, or (X1) an XO drafted in Studio. */
export interface StarterFiles {
  has(file: string): boolean;
  bytes(file: string): Uint8Array;
}

/** The files of a folder, each at most 512 KB. */
export function folderFiles(dir: string): StarterFiles {
  return {
    has: (file) => existsSync(join(dir, file)),
    bytes: (file) => {
      const path = join(dir, file);
      const size = statSync(path).size;
      if (size > maxBytesOf(file)) throw new Error(`${file} is larger than ${maxBytesOf(file) / 1024} KB`);
      return new Uint8Array(readFileSync(path));
    },
  };
}

/** Files held in memory, each at most 512 KB. */
export function memoryFiles(files: ReadonlyMap<string, Uint8Array>): StarterFiles {
  return {
    has: (file) => files.has(file),
    bytes: (file) => {
      const b = files.get(file);
      if (b === undefined) throw new Error(`missing ${file}`);
      if (b.length > maxBytesOf(file)) throw new Error(`${file} is larger than ${maxBytesOf(file) / 1024} KB`);
      return b;
    },
  };
}

function readJson(files: StarterFiles, file: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(files.bytes(file)));
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
}

function sourcesOf(v: unknown): StarterSource[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error('xo.json: "sources" must list where the starter was drafted from');
  return v.map((s, i) => {
    if (!isObject(s) || typeof s['title'] !== 'string' || s['title'].trim() === '')
      throw new Error(`xo.json: source ${i + 1} needs a "title"`);
    const url = s['url'];
    if (url !== undefined && (typeof url !== 'string' || !/^https:\/\/[^\s]+$/.test(url)))
      throw new Error(`xo.json: source ${i + 1}'s "url" must be an https address`);
    return { title: s['title'], ...(typeof url === 'string' ? { url } : {}) };
  });
}

function signaturesOf(files: StarterFiles): StarterSignature[] {
  if (!files.has('signatures.json')) return [];
  const raw = readJson(files, 'signatures.json');
  const list = isObject(raw) ? raw['signatures'] : undefined;
  if (!Array.isArray(list)) throw new Error('signatures.json: needs a "signatures" list');
  return list.map((s, i) => {
    if (
      !isObject(s) ||
      typeof s['signerDid'] !== 'string' ||
      (s['role'] !== 'creator' && s['role'] !== 'reviewer') ||
      typeof s['signature'] !== 'string'
    )
      throw new Error(`signatures.json: signature ${i + 1} needs "signerDid", "role" (creator or reviewer) and "signature"`);
    return { signerDid: s['signerDid'], role: s['role'], signature: s['signature'] };
  });
}

function benchmarkOf(raw: unknown, tree: DecisionTree, min: number): StarterBenchmarkCase[] {
  const items = isObject(raw) ? raw['items'] : undefined;
  if (!Array.isArray(items) || items.length < min) throw new Error(`benchmark.json: needs an "items" list of at least ${min} cases`);
  if (!isObject(raw) || typeof raw['methodology'] !== 'string') throw new Error('benchmark.json: needs a "methodology"');
  const declared = new Set(tree.inputs.map((i) => i.name));
  const seen = new Set<string>();
  return items.map((c, i) => {
    if (!isObject(c) || typeof c['id'] !== 'string' || typeof c['category'] !== 'string' || typeof c['expected'] !== 'string')
      throw new Error(`benchmark.json: case ${i + 1} needs "id", "category" and an "expected" answer`);
    if (seen.has(c['id'])) throw new Error(`benchmark.json: case id ${c['id']} is used twice`);
    seen.add(c['id']);
    const input = c['input'];
    if (!isObject(input) || !Object.values(input).every(plainValue))
      throw new Error(`benchmark.json: case ${c['id']}'s "input" must be an object of plain values`);
    const unknown = Object.keys(input).filter((k) => !declared.has(k));
    if (unknown.length > 0)
      throw new Error(`benchmark.json: case ${c['id']} gives facts the decision does not take: ${unknown.join(', ')}`);
    return { id: c['id'], category: c['category'], input, expected: c['expected'] };
  });
}

function checklistOf(text: string): string[] {
  const lines = text
    .split('\n')
    .map((l) => /^- \[ \] (.+)$/.exec(l.trim())?.[1]?.trim())
    .filter((l): l is string => l !== undefined && l.length > 0);
  if (lines.length === 0) throw new Error('REVIEW.md: needs a checklist of "- [ ]" lines');
  return lines;
}

/** Reads one starter folder, or throws the first thing wrong with it. */
export function readStarter(collection: string, dir: string, name: string): Starter {
  return starterFromFiles(collection, name, folderFiles(dir));
}

export interface StarterRules {
  /** Fewest test cases the benchmark holds: 8 for a shipped starter; an XO drafted in Studio may publish with fewer. */
  readonly minCases?: number;
  /** Whether a reviewer's checklist (REVIEW.md) is required: always for a shipped starter. */
  readonly checklist?: boolean;
}

/** One starter from its files, or throws the first thing wrong with it. The same checks whether the files are a folder or a draft. */
export function starterFromFiles(collection: string, name: string, files: StarterFiles, rules: StarterRules = {}): Starter {
  const required = rules.checklist === false ? REQUIRED_FILES.filter((f) => f !== 'REVIEW.md') : REQUIRED_FILES;
  for (const f of required) if (!files.has(f)) throw new Error(`missing ${f}`);
  const meta = readJson(files, 'xo.json');
  if (!isObject(meta)) throw new Error('xo.json must be an object');
  if (meta['name'] !== name) throw new Error(`xo.json: "name" must be the folder's name, ${name}`);
  if (!NAME.test(name)) throw new Error('the folder name must be lower-case letters, digits and underscores');
  const version = meta['version'];
  if (typeof version !== 'string' || !VERSION.test(version)) throw new Error('xo.json: "version" must be like 1.0.0');
  for (const k of ['title', 'domain', 'description', 'creatorDid', 'decision'] as const)
    if (typeof meta[k] !== 'string' || (meta[k] as string).trim() === '') throw new Error(`xo.json: "${k}" is required`);
  for (const k of ['scope', 'limitations'] as const)
    if (!strings(meta[k]) || (meta[k] as string[]).length === 0) throw new Error(`xo.json: "${k}" must be a list of sentences`);
  if (!(meta['creatorDid'] as string).startsWith('did:')) throw new Error('xo.json: "creatorDid" must be a DID');
  const review = meta['review'];
  if (!isObject(review) || typeof review['status'] !== 'string' || typeof review['by'] !== 'string')
    throw new Error('xo.json: "review" needs a "status" and who reviews it ("by")');

  const knowledge = readJson(files, 'knowledge.json');
  const nodes = isObject(knowledge) ? knowledge['nodes'] : undefined;
  if (!Array.isArray(nodes) || nodes.length === 0) throw new Error('knowledge.json: needs "nodes"');
  for (const [i, n] of nodes.entries())
    if (!isObject(n) || typeof n['id'] !== 'string' || typeof n['text'] !== 'string' || typeof n['source'] !== 'string')
      throw new Error(`knowledge.json: node ${i + 1} needs "id", "text" and where it comes from ("source")`);

  const decisionsBytes = files.bytes('decisions.json');
  const decisionsRaw = readJson(files, 'decisions.json');
  const rawTrees = isObject(decisionsRaw) && Array.isArray(decisionsRaw['trees']) ? decisionsRaw['trees'] : [];
  for (const t of rawTrees) {
    const problems = isObject(t) ? validateTree(t as unknown as DecisionTree) : ['a tree must be an object'];
    if (problems.length > 0) throw new Error(`decisions.json: ${problems.join('; ')}`);
  }
  const trees = parseTrees(decisionsRaw);
  if (trees === undefined || trees.length === 0) throw new Error('decisions.json: needs "trees" in the executable form');
  const decision = trees.find((t) => t.id === meta['decision']);
  if (decision === undefined) throw new Error(`decisions.json: no tree "${meta['decision'] as string}" (named by xo.json "decision")`);

  const safetyBytes = files.bytes('safety.json');
  const safetyRaw = readJson(files, 'safety.json');
  const declaredRules = isObject(safetyRaw) && Array.isArray(safetyRaw['rules']) ? safetyRaw['rules'].length : -1;
  if (declaredRules <= 0) throw new Error('safety.json: needs "rules"');
  if (parseSafetyRules(safetyRaw).length !== declaredRules)
    throw new Error('safety.json: every rule needs "id", "applies_to" (input or output), "when" and "action" (block or warn)');

  const benchmarkBytes = files.bytes('benchmark.json');
  const benchmark = benchmarkOf(readJson(files, 'benchmark.json'), decision, rules.minCases ?? 8);

  let judgment: Starter['judgment'];
  const j = meta['judgment'];
  if (j !== undefined) {
    if (!isObject(j) || typeof j['id'] !== 'string' || typeof j['name'] !== 'string' || typeof j['description'] !== 'string')
      throw new Error('xo.json: "judgment" needs "id", "name" and "description"');
    judgment = { id: j['id'], name: j['name'], description: j['description'] };
  }
  const traces = files.has('traces.jsonl') ? files.bytes('traces.jsonl') : undefined;
  if (traces !== undefined)
    for (const [i, line] of new TextDecoder().decode(traces).split('\n').entries()) {
      if (line.trim() === '') continue;
      try {
        JSON.parse(line);
      } catch {
        throw new Error(`traces.jsonl: line ${i + 1} is not JSON`);
      }
    }
  const prompts = files.has('prompts.json') ? files.bytes('prompts.json') : undefined;
  if (prompts !== undefined) readJson(files, 'prompts.json');
  // X13: weight adapters for local models, checked as a package's are
  const weights = files.has(WEIGHTS_FILE) ? files.bytes(WEIGHTS_FILE) : undefined;
  if (weights !== undefined) {
    const box = decodeLoraContainer(weights);
    if (!box.ok) throw new Error(`${WEIGHTS_FILE}: ${box.problems.slice(0, 3).join('; ')}`);
  }
  const signatures = signaturesOf(files);
  const sources = sourcesOf(meta['sources']);
  // The knowledge component carries where the starter came from and its review status, so both travel inside the package and a
  // new version (or a new review status) is new content with its own package id (the Merkle root covers components only).
  const provenance = { name, version, review: { status: review['status'], by: review['by'] }, sources };
  const knowledgeBytes = new TextEncoder().encode(JSON.stringify({ ...(knowledge as Record<string, unknown>), provenance }, null, 2));

  return {
    id: `${collection}/${name}`,
    collection,
    name,
    version,
    title: meta['title'] as string,
    domain: meta['domain'] as string,
    description: meta['description'] as string,
    scope: meta['scope'] as string[],
    limitations: meta['limitations'] as string[],
    tags: strings(meta['tags']) ? meta['tags'] : [],
    creatorDid: meta['creatorDid'] as string,
    review: { status: review['status'], by: review['by'], signedOff: signatures.some((s) => s.role === 'reviewer') },
    sources,
    checklist: files.has('REVIEW.md') ? checklistOf(new TextDecoder().decode(files.bytes('REVIEW.md'))) : [],
    knowledge: { count: nodes.length },
    decision,
    ...(judgment !== undefined ? { judgment } : {}),
    benchmark,
    signatures,
    files: {
      knowledge: knowledgeBytes,
      decisions: decisionsBytes,
      safety: safetyBytes,
      benchmark: benchmarkBytes,
      ...(traces !== undefined ? { traces } : {}),
      ...(prompts !== undefined ? { prompts } : {}),
      ...(weights !== undefined ? { weights } : {}),
    },
  };
}

const dirsIn = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => !f.startsWith('.') && statSync(join(dir, f)).isDirectory())
        .sort()
    : [];

const cache = new Map<string, StarterCatalogue>();

/** Every collection and its starters, read once per directory (the folders ship with the server and do not change while it runs). */
export function starterCatalogue(dir: string = STARTERS_DIR): StarterCatalogue {
  const hit = cache.get(dir);
  if (hit !== undefined) return hit;
  const collections: StarterCollection[] = [];
  const problems: StarterProblem[] = [];
  for (const c of dirsIn(dir)) {
    const cdir = join(dir, c);
    let title = c;
    let description = '';
    let order: string[] = [];
    try {
      const meta = existsSync(join(cdir, 'collection.json')) ? readJson(folderFiles(cdir), 'collection.json') : {};
      if (isObject(meta)) {
        if (typeof meta['title'] === 'string') title = meta['title'];
        if (typeof meta['description'] === 'string') description = meta['description'];
        if (strings(meta['order'])) order = meta['order'];
      }
    } catch (e) {
      problems.push({ id: c, why: (e as Error).message });
    }
    const starters: Starter[] = [];
    for (const name of dirsIn(cdir)) {
      try {
        starters.push(readStarter(c, join(cdir, name), name));
      } catch (e) {
        problems.push({ id: `${c}/${name}`, why: (e as Error).message });
      }
    }
    const rank = (s: Starter) => (order.includes(s.name) ? order.indexOf(s.name) : order.length);
    starters.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    if (starters.length > 0) collections.push({ id: c, title, description, starters });
  }
  const out = { collections, problems };
  cache.set(dir, out);
  return out;
}

export function starterById(id: string, dir: string = STARTERS_DIR): Starter | undefined {
  for (const c of starterCatalogue(dir).collections) for (const s of c.starters) if (s.id === id) return s;
  return undefined;
}

const MODEL_FAMILIES = ['claude', 'gpt', 'gemini', 'generic'] as const;

const bundles = new WeakMap<Starter, PackageBundle>();

/** The starter as a package bundle (unsigned unless its folder carries signatures). Deterministic: the same files give the same id. */
export function starterBundle(s: Starter): PackageBundle {
  const hit = bundles.get(s);
  if (hit !== undefined) return hit;
  const out = buildBundle(s);
  bundles.set(s, out);
  return out;
}

function buildBundle(s: Starter): PackageBundle {
  const consumes = ['knowledge_graph', 'decision_trees', 'safety_rules'] as const;
  let b = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: s.name, version: s.version, creatorDid: s.creatorDid })
    .setCompatibility({
      modelFamilies: MODEL_FAMILIES.map((family) => ({
        family: family as 'claude',
        minCapability: ['chat'],
        consumes: [
          ...consumes,
          ...(s.files.traces !== undefined ? ['reasoning_traces' as const] : []),
          ...(s.files.prompts !== undefined ? ['prompt_strategies' as const] : []),
          // X13: offered to every family; a model that does not load weights, or runs another base model, is told why it skips it
          ...(s.files.weights !== undefined ? ['lora' as const] : []),
        ],
      })),
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({
      domain: s.domain,
      description: `${s.title}: ${s.description}`,
      scope: [...s.scope],
      limitations: [...s.limitations],
      tags: [...new Set([...s.tags, 'starter'])],
    });
  if (s.judgment !== undefined)
    b = b.setCapabilities([
      {
        id: s.judgment.id,
        name: s.judgment.name,
        description: s.judgment.description,
        providerCompatibility: [...MODEL_FAMILIES],
        requiredComponents: ['knowledge_graph'],
        estimatedCost: { currency: 'USD', amount: 0.002 },
        estimatedLatencyMs: 2000,
        confidence: { score: 0.6, basis: 'self_reported' },
        execution: {
          mode: 'model',
          inputSchema: {
            type: 'object',
            properties: Object.fromEntries(s.decision.inputs.map((i) => [i.name, { type: i.type }])),
            required: [],
          },
        },
      } as never,
    ]);
  b = b
    .addComponent({ kind: 'knowledge_graph', path: 'knowledge/graph.json', data: s.files.knowledge, required: true })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: s.files.decisions, required: true });
  if (s.files.traces !== undefined)
    b = b.addComponent({ kind: 'reasoning_traces', path: 'traces/traces.jsonl', data: s.files.traces, required: false });
  if (s.files.prompts !== undefined)
    b = b.addComponent({ kind: 'prompt_strategies', path: 'prompts/strategies.json', data: s.files.prompts, required: false });
  if (s.files.weights !== undefined) b = b.addComponent({ kind: 'lora', path: 'weights/lora/', data: s.files.weights, required: false });
  const built = b
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: s.files.safety, required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: s.files.benchmark, required: true })
    .build();
  if (!built.ok) throw new Error(`the starter ${s.id} did not build: ${built.error.message}`);
  if (s.signatures.length === 0) return built.value;
  return { ...built.value, manifest: { ...built.value.manifest, signatures: s.signatures.map((x) => ({ ...x })) } };
}

/** The starter as `.xo` archive bytes. */
export async function starterArchive(s: Starter): Promise<Uint8Array> {
  return packBundle(starterBundle(s));
}
