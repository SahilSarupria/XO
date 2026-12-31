/**
 * ADR 0095 §WS2A — when no installed XO covers the judgment a goal needs, XO may propose one; it never makes one by itself.
 *
 * A proposal moves through stages, each its own step taken by a person (and each re-checked when it is taken), so a proposal is
 * never an authorization and nothing is published silently:
 *
 *   detected   XO saw a goal whose judgment no installed XO gives (the design's classification, ADR 0095). Seen again in another
 *              goal, the same gap (same signature) is the same proposal, seen twice: a pattern, not a duplicate.
 *   proposed   a person asked for an XO for it (author role)
 *   knowledge  a person chose the approved knowledge it may rest on (claims approved in the knowledge base, still in force) and
 *              gave worked examples: cases with the answer the business expects. Nothing unapproved is ever taken.
 *   drafted    XO built a draft package with the package SDK from exactly that: knowledge, guidance, examples, a model-run
 *              judgment, safety rules, a benchmark set; provenance in its manifest
 *   validated  the draft passed the package validator, its examples cover more than one answer, and, where a model is reachable,
 *              it was run on its benchmark (the score is recorded; it is not a pass mark)
 *   reviewed   safety and provenance checked: every piece of knowledge still approved and in force, the package judges and never
 *              acts, and no protected value of the workspace is in it
 *   approved   a manager approved this exact draft (by its digest)
 *   installed  published to the workspace's registry and installed: the only step that changes what XO can do
 *
 * `rejected` ends a proposal at any stage. The draft is kept with the proposal; the registry sees it only at `installed`.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ManifestBuilder, PackageInstaller, packBundle, unpackArchive } from '@xo/package-sdk';
import { RegistryClient } from '@xo/registry';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { JudgmentShape } from '@xo/capability-registry';
import { LocalFsBlobStore } from '@xo/storage';
import { executableKnowledge, type ClaimRecord } from '@xo/knowledge-base';
import { WorkspaceEvidenceSources } from '../knowledge/evidence-sources.js';
import { workspaceKnowledgeBase } from '../routes/knowledge-routes.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { recordPublisher, retainArchive } from '../library/package-meta.js';
import { buildDictionary } from '../protection/data-protection.js';
import {
  workspaceArchivesStore,
  workspacePackagesStore,
  workspacePackageValidator,
  workspaceRegistryStore,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import type { GovernedDeps } from '../chat/governed.js';
import { gapSignature, type GoalClassification } from './classify.js';
import type { PackageBundle } from '@xo/package-sdk';
import { judgeOnModels, judgingModels } from './judgments.js';
import { fitOf } from './portability.js';
import { installedPackages } from './packages.js';

export const PROPOSAL_STAGES = ['detected', 'proposed', 'knowledge', 'drafted', 'validated', 'reviewed', 'approved', 'installed'] as const;
export type ProposalStage = (typeof PROPOSAL_STAGES)[number] | 'rejected';

export interface WorkedExample {
  readonly facts: Readonly<Record<string, string>>;
  readonly expected: 'yes' | 'no' | 'unsure';
  readonly reasoning?: string;
}

export interface XoProposal {
  readonly proposalId: string;
  readonly signature: string;
  /** The part of a goal that needs the judgment, and what it needs, in the design's words. */
  readonly clause: string;
  readonly needs: string;
  /** The package name a draft is built under (snake case, from the gap's words). */
  readonly name: string;
  readonly stage: ProposalStage;
  /** Each goal this gap was seen in: the evidence of a pattern. */
  readonly seenIn: readonly { readonly designId: string; readonly goal: string; readonly at: string }[];
  readonly history: readonly { readonly stage: ProposalStage; readonly at: string; readonly by: string; readonly note?: string }[];
  readonly knowledge?: readonly { readonly claimId: string; readonly text: string; readonly recordedAt: string }[];
  readonly examples?: readonly WorkedExample[];
  readonly draft?: { readonly version: string; readonly digest: string; readonly components: readonly string[]; readonly bytes: number };
  readonly validation?: {
    readonly valid: boolean;
    readonly issues: readonly string[];
    readonly benchmark:
      | { readonly cases: number; readonly answers: readonly string[]; readonly run: false; readonly why: string }
      | {
          readonly cases: number;
          readonly answers: readonly string[];
          readonly run: true;
          readonly agreed: number;
          readonly results: readonly { readonly expected: string; readonly got: string }[];
        };
  };
  readonly review?: { readonly provenance: readonly string[]; readonly safety: readonly string[] };
  readonly approval?: { readonly by: string; readonly at: string; readonly digest: string };
  readonly installed?: { readonly packageId: string; readonly version: string };
  readonly rejected?: { readonly why: string };
}

interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}

const ID = /^xop_[0-9a-f]{24}$/;
/** Proposals change stage, so their store is a plain keyed one (not the append-only record store), one write at a time. */
const writes = new Map<string, Promise<unknown>>();
const store = (c: Ctx) => {
  const blobs = new LocalFsBlobStore(join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'xo-proposals'));
  return {
    async get(id: string): Promise<XoProposal> {
      if (!ID.test(id)) throw new NotFoundError(`XO proposal "${id.slice(0, 40)}"`);
      const raw = await blobs.get(`${id}.json`);
      if (!raw.ok) throw new NotFoundError(`XO proposal "${id}"`);
      return JSON.parse(new TextDecoder().decode(raw.value)) as XoProposal;
    },
    async put(id: string, p: XoProposal): Promise<void> {
      if (!ID.test(id)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'malformed XO proposal id');
      const k = `${c.workspace.workspaceId}/${id}`;
      const run = (writes.get(k) ?? Promise.resolve()).then(async () => {
        const put = await blobs.put(`${id}.json`, JSON.stringify(p), { contentType: 'application/json' });
        if (!put.ok) throw put.error;
      });
      writes.set(
        k,
        run.catch(() => undefined),
      );
      await run;
    },
    async list(): Promise<XoProposal[]> {
      const listed = await blobs.list();
      if (!listed.ok) return [];
      const out: XoProposal[] = [];
      for (const key of listed.value) {
        if (!/^xop_[0-9a-f]{24}\.json$/.test(key)) continue;
        const raw = await blobs.get(key);
        if (raw.ok) out.push(JSON.parse(new TextDecoder().decode(raw.value)) as XoProposal);
      }
      return out;
    },
  };
};
const draftFile = (c: Ctx, id: string) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'xo-proposals', 'drafts', `${id}.xo`);

/**
 * The workspace's knowledge that may be relied on: claims (either polarity: "shall not" is knowledge too) approved, active and
 * resolving to their evidence, by the knowledge base's own gate. `ids` narrows it to those.
 */
async function approvedClaims(c: Ctx, ids?: readonly string[]): Promise<ClaimRecord[]> {
  const kb = await workspaceKnowledgeBase(c.workspace, c.dataConfig);
  const head = await kb.head();
  const claims: ClaimRecord[] = [];
  for (const { record } of await kb.records(head.stateId, { kind: 'claim' })) {
    const x = record as ClaimRecord;
    if (ids === undefined || ids.includes(x.id)) claims.push(x);
  }
  if (claims.length === 0) return [];
  const gate = await executableKnowledge(
    kb,
    head.stateId,
    new WorkspaceEvidenceSources(
      workspaceSourcesStore(c.workspace, c.dataConfig),
      join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'generated-runs'),
    ),
    { recordIds: claims.map((x) => x.id) },
  );
  const ok = new Set(gate.executable);
  return claims.filter((x) => ok.has(x.id));
}

const open = (p: XoProposal) => p.stage !== 'rejected' && p.stage !== 'installed';
const bad = (m: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m);
};

export async function listProposals(c: Ctx): Promise<readonly XoProposal[]> {
  return [...(await store(c).list())].sort((a, b) => (b.history.at(-1)?.at ?? '').localeCompare(a.history.at(-1)?.at ?? ''));
}
export async function getProposal(c: Ctx, id: string): Promise<XoProposal> {
  return store(c).get(id);
}

/**
 * The approved knowledge a proposal may rest on: claims approved and still in force, those sharing most of the gap's words first.
 * Only candidates: a person chooses.
 */
export async function knowledgeCandidates(c: Ctx, p: XoProposal): Promise<{ claimId: string; text: string; recordedAt: string }[]> {
  const claims = await approvedClaims(c);
  return claims
    .map((x) => ({ claimId: x.id, text: x.text.slice(0, 600), recordedAt: x.recordedAt, score: overlap(p.signature, x.text) }))
    .sort((a, b) => b.score - a.score || b.recordedAt.localeCompare(a.recordedAt))
    .slice(0, 50)
    .map(({ score: _s, ...x }) => x);
}

/** Share of a gap's words that an installed XO's own description uses: how far it may already cover the gap. */
function overlap(signature: string, text: string): number {
  const want = signature.split(' ').filter((w) => w !== '');
  const have = new Set(gapSignature(text).split(' '));
  return want.length === 0 ? 0 : want.filter((w) => have.has(w)).length / want.length;
}

const nameOf = (topic: string): string =>
  (
    topic
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => /^[a-z][a-z0-9]*$/.test(w))
      .slice(0, 4)
      .join('_') || 'expertise'
  ).slice(0, 50);

/**
 * A design whose goal needs judgment no installed XO gives: the same gap seen before is one proposal seen again (never a
 * duplicate); a new one is `detected`. Gaps an installed XO's own description already covers are not proposed.
 */
export async function observeGap(
  c: Ctx,
  classification: GoalClassification,
  design: { readonly designId: string; readonly goal: string },
  by: string,
): Promise<XoProposal | undefined> {
  if (classification.situation !== 'no_xo' || classification.gap === undefined) return undefined;
  const { signature, clause, needs } = classification.gap;
  if (signature === '') return undefined;
  const at = new Date().toISOString();
  const s = store(c);
  const same = (await s.list()).find((p) => p.signature === signature && p.stage !== 'rejected');
  if (same !== undefined) {
    if (same.seenIn.some((x) => x.designId === design.designId)) return same;
    const seen: XoProposal = { ...same, seenIn: [...same.seenIn, { designId: design.designId, goal: design.goal, at }].slice(-20) };
    await s.put(same.proposalId, seen);
    return seen;
  }
  for (const pkg of await installedPackages(c))
    for (const contract of pkg.capabilities.contracts)
      if (overlap(signature, `${contract.title} ${contract.objects.join(' ')}`) >= 0.6) return undefined;
  const p: XoProposal = {
    proposalId: `xop_${randomBytes(12).toString('hex')}`,
    signature,
    clause,
    needs,
    name: nameOf(classification.gap.topic),
    stage: 'detected',
    seenIn: [{ designId: design.designId, goal: design.goal, at }],
    history: [{ stage: 'detected', at, by, note: 'seen in a goal no installed XO covers' }],
  };
  await s.put(p.proposalId, p);
  return p;
}

export interface AdvanceInput {
  readonly to: ProposalStage;
  readonly by: string;
  readonly role: 'author' | 'manage';
  readonly name?: unknown;
  readonly claimIds?: unknown;
  readonly examples?: unknown;
  readonly digest?: unknown;
  readonly why?: unknown;
}

function parseExamples(v: unknown): WorkedExample[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 50)
    return bad('"examples" are 1 to 50 worked cases: { facts, expected, reasoning? }');
  return v.map((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const facts = o['facts'];
    if (facts === null || typeof facts !== 'object' || Array.isArray(facts)) return bad(`examples[${i}].facts is an object of fact: value`);
    const f: Record<string, string> = {};
    for (const [k, val] of Object.entries(facts as Record<string, unknown>).slice(0, 20)) {
      if (!/^[a-z_][a-z0-9_]{0,59}$/.test(k))
        bad(`examples[${i}].facts: "${k.slice(0, 30)}" is not a plain fact name (lower case, underscores)`);
      if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean')
        bad(`examples[${i}].facts.${k} is text, a number or yes/no`);
      f[k] = String(val).slice(0, 2000);
    }
    const expected = o['expected'];
    if (expected !== 'yes' && expected !== 'no' && expected !== 'unsure') return bad(`examples[${i}].expected is "yes", "no" or "unsure"`);
    const reasoning = typeof o['reasoning'] === 'string' ? o['reasoning'].slice(0, 2000) : undefined;
    return { facts: f, expected, ...(reasoning !== undefined ? { reasoning } : {}) };
  });
}

/** The draft package: built with the package SDK from the approved knowledge and the worked examples, nothing else. */
async function buildDraft(c: Ctx, p: XoProposal, version: string): Promise<Buffer> {
  const knowledge = {
    nodes: (p.knowledge ?? []).map((k) => ({ id: k.claimId, label: k.text.slice(0, 80), text: k.text })),
    edges: [],
  };
  const strategies = {
    persona: `You are a careful specialist for this business. Your task: ${p.needs}. Decide only from the reference knowledge and the facts of the case; say "unsure" when they do not settle it.`,
    fragments: [{ text: 'Cite the reference knowledge you used, by its id.' }],
  };
  const examples = p.examples ?? [];
  const traces = examples.map((e, i) => ({
    id: `T${i + 1}`,
    task_type: 'judge',
    input: Object.entries(e.facts)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; '),
    reasoning: e.reasoning ?? '',
    output: e.expected,
  }));
  const keys = [...new Set(examples.flatMap((e) => Object.keys(e.facts)))].slice(0, 20);
  const numeric = (k: string) => examples.every((e) => e.facts[k] === undefined || /^-?\d+(?:\.\d+)?$/.test(e.facts[k]!.trim()));
  const benchmark = {
    methodology: 'Worked cases a person of the business gave with the answer they expect (ADR 0095).',
    items: examples.map((e, i) => ({ id: `B${i + 1}`, category: e.expected, input: JSON.stringify(e.facts), expected: e.expected })),
  };
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 2));
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: p.name, version, creatorDid: `did:xo:workspace:${c.workspace.workspaceId}` })
    .setCompatibility({
      modelFamilies: (['claude', 'gpt', 'gemini', 'generic'] as const).map((family) => ({
        family,
        minCapability: ['chat'],
        consumes: ['knowledge_graph', 'prompt_strategies', 'reasoning_traces', 'safety_rules'],
      })),
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({
      domain: p.needs.slice(0, 120),
      description: `Drafted by XO from this workspace's approved knowledge: ${p.needs}`.slice(0, 300),
      scope: [p.clause.slice(0, 120)],
      limitations: [
        'drafted from the approved knowledge and worked examples listed in its proposal, nothing else',
        'it judges; it never changes anything',
      ],
      tags: ['drafted', 'workspace'],
    })
    .setCapabilities([
      {
        id: 'judge',
        name: (p.clause.charAt(0).toUpperCase() + p.clause.slice(1)).slice(0, 80),
        description: p.needs.slice(0, 300),
        providerCompatibility: ['claude', 'gpt', 'gemini', 'generic'],
        requiredComponents: ['knowledge_graph'],
        estimatedCost: { currency: 'USD', amount: 0.002 },
        estimatedLatencyMs: 2000,
        confidence: { score: 0.5, basis: 'self_reported' },
        execution: {
          mode: 'model',
          inputSchema: {
            type: 'object',
            properties: Object.fromEntries(keys.map((k) => [k, { type: numeric(k) ? 'number' : 'string' }])),
            required: keys,
          },
        },
      } as never,
    ])
    .addComponent({ kind: 'knowledge_graph', path: 'knowledge/graph.json', data: enc(knowledge), required: true })
    .addComponent({ kind: 'prompt_strategies', path: 'prompts/strategies.json', data: enc(strategies), required: false })
    .addComponent({
      kind: 'reasoning_traces',
      path: 'traces/traces.jsonl',
      data: new TextEncoder().encode(traces.map((t) => JSON.stringify(t)).join('\n')),
      required: false,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc(benchmark), required: true })
    .build();
  if (!built.ok) return bad(`the draft did not build: ${JSON.stringify(built.error).slice(0, 300)}`);
  return Buffer.from(await packBundle(built.value));
}

const digestOf = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

/** The next stage a proposal may move to from where it is (rejected aside). */
export function nextStage(p: XoProposal): ProposalStage | undefined {
  const i = PROPOSAL_STAGES.indexOf(p.stage as (typeof PROPOSAL_STAGES)[number]);
  return i < 0 || i === PROPOSAL_STAGES.length - 1 ? undefined : PROPOSAL_STAGES[i + 1];
}

/** One step, by a person. Every step re-checks what it rests on; none can be skipped. */
export async function advanceProposal(deps: GovernedDeps, id: string, input: AdvanceInput): Promise<XoProposal> {
  const c: Ctx = deps;
  const s = store(c);
  const p = await s.get(id);
  if (!open(p)) bad(`this proposal is ${p.stage}; nothing more can be done with it`);
  const at = new Date().toISOString();
  const step = (next: XoProposal, note?: string): XoProposal => ({
    ...next,
    history: [...p.history, { stage: next.stage, at, by: input.by, ...(note !== undefined ? { note } : {}) }],
  });

  if (input.to === 'rejected') {
    const why = typeof input.why === 'string' && input.why.trim() !== '' ? input.why.trim().slice(0, 300) : 'not wanted';
    const out = step({ ...p, stage: 'rejected', rejected: { why } }, why);
    await s.put(id, out);
    return out;
  }
  const want = nextStage(p);
  if (input.to !== want) bad(`a proposal at “${p.stage}” moves to “${want}” next, not “${input.to}”: no step is skipped`);

  let out: XoProposal;
  switch (input.to) {
    case 'proposed': {
      const name = typeof input.name === 'string' && /^[a-z][a-z0-9_]{2,49}$/.test(input.name) ? input.name : p.name;
      for (const other of await s.list())
        if (other.proposalId !== id && open(other) && other.name === name) bad(`another open proposal is already named “${name}”`);
      if ((await installedPackages(c)).some((x) => x.name === name)) bad(`an installed XO is already named “${name}”: choose another name`);
      out = step({ ...p, stage: 'proposed', name }, 'a person asked for an XO for this');
      break;
    }
    case 'knowledge': {
      const ids = Array.isArray(input.claimIds) ? input.claimIds.filter((x): x is string => typeof x === 'string').slice(0, 100) : [];
      if (ids.length === 0) bad('"claimIds": choose the approved knowledge this XO may rest on (at least one claim)');
      const approved = new Map((await approvedClaims(c, ids)).map((x) => [x.id, x]));
      const missing = ids.filter((x) => !approved.has(x));
      if (missing.length > 0) bad(`only approved knowledge still in force can be used; not: ${missing.slice(0, 5).join(', ')}`);
      const examples = parseExamples(input.examples);
      out = step(
        {
          ...p,
          stage: 'knowledge',
          knowledge: ids.map((x) => ({ claimId: x, text: approved.get(x)!.text.slice(0, 4000), recordedAt: approved.get(x)!.recordedAt })),
          examples,
        },
        `${ids.length} approved claim(s), ${examples.length} worked example(s)`,
      );
      break;
    }
    case 'drafted': {
      const version = `0.1.${p.history.filter((h) => h.stage === 'drafted').length}`;
      const bytes = await buildDraft(c, p, version);
      await mkdir(join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'xo-proposals', 'drafts'), { recursive: true });
      await writeFile(draftFile(c, id), bytes);
      const bundle = await unpackArchive(new Uint8Array(bytes));
      if (!bundle.ok) bad('the draft could not be read back');
      out = step({
        ...p,
        stage: 'drafted',
        draft: {
          version,
          digest: digestOf(bytes),
          components: Object.keys(bundle.ok ? bundle.value.manifest.components : {}),
          bytes: bytes.length,
        },
      });
      break;
    }
    case 'validated': {
      const bytes = await readFile(draftFile(c, id));
      if (digestOf(bytes) !== p.draft?.digest) bad('the draft on disk is not the one recorded; draft it again');
      const bundle = await unpackArchive(new Uint8Array(bytes));
      if (!bundle.ok) return bad('the draft could not be read');
      const report = workspacePackageValidator(c.dataConfig).validateAll(bundle.value);
      const issues = report.issues.filter((x) => x.severity === 'error').map((x) => `${x.code}: ${x.message}`);
      const examples = p.examples ?? [];
      const answers = [...new Set(examples.map((e) => e.expected))];
      if (examples.length < 3 || answers.length < 2)
        issues.push(
          `the worked examples must be at least three and cover more than one answer (have ${examples.length}, answers: ${answers.join(', ') || 'none'})`,
        );
      const benchmark = await runBenchmark(deps, bundle.value, examples, p);
      out = step(
        { ...p, stage: issues.length === 0 ? 'validated' : 'drafted', validation: { valid: issues.length === 0, issues, benchmark } },
        issues.length === 0
          ? benchmark.run
            ? `benchmark: ${benchmark.agreed} of ${benchmark.cases} as expected`
            : benchmark.why
          : 'not valid yet',
      );
      if (issues.length > 0) {
        await s.put(id, out);
        bad(`the draft is not valid yet: ${issues.join('; ')}`);
      }
      break;
    }
    case 'reviewed': {
      const provenance: string[] = [];
      const ids = (p.knowledge ?? []).map((k) => k.claimId);
      const still = new Set((await approvedClaims(c, ids)).map((x) => x.id));
      const gone = ids.filter((x) => !still.has(x));
      if (gone.length > 0) bad(`knowledge it rests on is no longer approved or in force: ${gone.join(', ')}; collect its knowledge again`);
      provenance.push(`rests on ${ids.length} approved claim(s), each still in force: ${ids.join(', ')}`);
      provenance.push(`built by XO for this workspace (did:xo:workspace:${c.workspace.workspaceId}), version ${p.draft?.version}`);
      const bytes = await readFile(draftFile(c, id));
      if (digestOf(bytes) !== p.draft?.digest) bad('the draft on disk is not the one recorded; draft it again');
      const bundle = await unpackArchive(new Uint8Array(bytes));
      if (!bundle.ok) return bad('the draft could not be read');
      const safety: string[] = [];
      const caps = bundle.value.manifest.capabilities ?? [];
      if (caps.some((x) => x.execution?.mode !== 'model')) bad('the draft declares a capability that is not a judgment');
      safety.push('it judges and never acts: its only capability is a model-run judgment; anything it informs is approved by a person');
      // no protected value of the workspace (a name, an id, an email the workspace keeps) may leave inside the package
      const { scanner } = await buildDictionary(c.workspace, c.dataConfig);
      const text = bundle.value.components.map((x) => new TextDecoder().decode(x.data)).join('\n');
      const hits = scanner.scan(text);
      if (hits.length > 0)
        bad(
          `the draft carries ${hits.length} protected value(s) (${[...new Set(hits.map((h) => h.entity))].join(', ')}): reword its knowledge or examples without them`,
        );
      safety.push('no protected value of the workspace is in it');
      out = step({ ...p, stage: 'reviewed', review: { provenance, safety } });
      break;
    }
    case 'approved': {
      if (input.role !== 'manage') bad('approving an XO needs the manage role');
      if (input.digest !== p.draft?.digest) bad('"digest" must be the digest of the draft you reviewed');
      out = step({ ...p, stage: 'approved', approval: { by: input.by, at, digest: p.draft!.digest } }, 'approved by a manager');
      break;
    }
    case 'installed': {
      if (input.role !== 'manage') bad('installing an XO needs the manage role');
      const bytes = await readFile(draftFile(c, id));
      if (digestOf(bytes) !== p.approval?.digest) bad('the draft is not the one that was approved');
      if ((await installedPackages(c)).some((x) => x.name === p.name)) bad(`an XO named “${p.name}” is already installed`);
      const bundle = await unpackArchive(new Uint8Array(bytes));
      if (!bundle.ok) return bad('the draft could not be read');
      const registry = new RegistryClient(workspaceRegistryStore(c.workspace, c.dataConfig), {
        validator: workspacePackageValidator(c.dataConfig),
      });
      const published = await registry.publish(bundle.value);
      if (!published.ok) return bad(`the registry did not take it: ${published.error.message}`);
      await retainArchive(workspaceArchivesStore(c.workspace, c.dataConfig), published.value.id, new Uint8Array(bytes));
      await recordPublisher(workspaceStateStore(c.workspace, c.dataConfig), c.workspace.workspaceId, published.value.id, input.by);
      const installer = new PackageInstaller(workspacePackagesStore(c.workspace, c.dataConfig), {
        validator: workspacePackageValidator(c.dataConfig),
      });
      const installed = await installer.install(bundle.value);
      if (!installed.ok) return bad(`it could not be installed: ${installed.error.message}`);
      out = step(
        { ...p, stage: 'installed', installed: { packageId: published.value.id, version: bundle.value.manifest.version } },
        'published to the workspace’s registry and installed',
      );
      break;
    }
    default:
      return bad('unknown stage');
  }
  await s.put(id, out);
  return out;
}

/** The draft run on its own worked examples with the workspace's model, when one is reachable; said plainly when not. */
async function runBenchmark(
  deps: GovernedDeps,
  bundle: PackageBundle,
  examples: readonly WorkedExample[],
  p: XoProposal,
): Promise<NonNullable<XoProposal['validation']>['benchmark']> {
  const answers = [...new Set(examples.map((e) => e.expected))];
  const cap = (bundle.manifest.capabilities ?? [])[0];
  if (cap === undefined) return { cases: examples.length, answers, run: false, why: 'the draft has no judgment to run' };
  // L7: each of the workspace's models is given what the draft declares for its family; one it cannot be used with is not asked
  const models = await judgingModels(deps, async (c) => fitOf(bundle, c, deps.env));
  if (models.groups.length === 0)
    return {
      cases: examples.length,
      answers,
      run: false,
      why: `not run: ${(models.why ?? models.refused.map((f) => f.refused).join('; ')).slice(0, 300) || 'no model this workspace can reach'}`,
    };
  const props = cap.execution?.inputSchema?.properties ?? {};
  const j: JudgmentShape = {
    id: cap.id,
    name: cap.name,
    description: cap.description,
    inputs: Object.entries(props).map(([name, x]) => ({
      name,
      type: (x as { type: 'number' | 'string' | 'boolean' }).type,
      description: name,
    })),
  };
  const results: { expected: string; got: string }[] = [];
  for (const e of examples.slice(0, 20)) {
    const r = await judgeOnModels(deps, models, { name: p.name, version: p.draft?.version ?? '0.1.0' }, j, 'draft', e.facts).catch(
      (x: unknown) => ({ outputs: {}, judged: false, why: (x as Error).message }),
    );
    const why = r.why ?? '';
    if (!r.judged && /no model|choose one in Settings|not judged: .*model|residency|not sent/i.test(why))
      return { cases: examples.length, answers, run: false, why: `not run: ${why.slice(0, 200)}` };
    const got = r.judged ? (Object.values(r.outputs)[0] ?? '') : 'unsure';
    results.push({ expected: e.expected, got: got === 'yes' || got === 'no' ? got : 'unsure' });
  }
  return { cases: examples.length, answers, run: true, agreed: results.filter((x) => x.expected === x.got).length, results };
}
