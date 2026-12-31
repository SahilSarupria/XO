/**
 * ADR 0093 — installed XO packages are capability providers. Each decision tree a package ships becomes a decision capability
 * (packages/capability-registry/src/packages.ts) that goals are read against like any other; XO runs the tree itself, row by row,
 * and the package's safety rules are applied to every decision through the capability layer's own gate
 * (`evaluateSafetyRules`), so a rule means the same thing wherever the package is used.
 *
 * Every read of a package goes through the installer's verified load: the manifest is checked, and each component's bytes are
 * hashed against it on every read. A design records the package version it was made with; a run refuses to decide with any other
 * version, so what a person approved is what runs.
 */
import {
  describeExpression,
  evaluateSafetyRules,
  evaluateTree,
  parseSafetyRules,
  parseTrees,
  type DecisionTree,
  type SafetyRule,
} from '@xo/capability-layer';
import { headerOf, packageCapabilities, type DecisionShape, type JudgmentShape, type PackageCapabilities } from '@xo/capability-registry';
import { ConnectorError } from '@xo/connectors';
import { factsOfRow, FOR_A_PERSON, policyStops, type Policy } from '../organisation/policies.js';
import { PackageInstaller } from '@xo/package-sdk';
import type { CapabilityDeclaration, ComponentKind, XoManifest } from '@xo/types';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { authorAndReviewer, effectiveSigningKeys } from './signing-keys.js';
import {
  workspacePackagesStore,
  workspacePackageValidator,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}

export interface LoadedPackage {
  readonly name: string;
  readonly version: string;
  /** ADR 0094: the package's model-run capabilities, as judgments: their id, what they are, the facts they take. */
  readonly judgments: readonly JudgmentShape[];
  readonly trees: readonly DecisionTree[];
  readonly rules: readonly SafetyRule[];
  readonly capabilities: PackageCapabilities;
}

const installerOf = (c: Ctx) =>
  new PackageInstaller(workspacePackagesStore(c.workspace, c.dataConfig), { validator: workspacePackageValidator(c.dataConfig) });

/** Every field a tree's leaves answer with, and its kind (an expression's kind is not known, so it is text). */
function outputsOf(tree: DecisionTree): DecisionShape['outputs'] {
  const out = new Map<string, 'boolean' | 'number' | 'string'>();
  for (const node of Object.values(tree.nodes)) {
    if (node.type !== 'leaf') continue;
    for (const [k, v] of Object.entries(node.output)) {
      const t = typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : 'string';
      const had = out.get(k);
      out.set(k, had === undefined || had === t ? t : 'string');
    }
  }
  return [...out].map(([name, type]) => ({ name, type }));
}

const cache = new Map<string, LoadedPackage | null>();

const ID = /^[A-Za-z][A-Za-z0-9_.-]{0,59}$/;
/**
 * ADR 0094: a package's model-run capabilities: manifest declarations whose execution mode is `model` and that say what facts
 * they take (an input schema of numbers, text or yes/no). A declaration without one cannot be filled from rows, so it is not one.
 * X9: a declaration whose mode is `human_in_the_loop` is the same judgment, drafted by the model and confirmed by a person.
 */
function judgmentsOf(declared: readonly CapabilityDeclaration[]): JudgmentShape[] {
  const out: JudgmentShape[] = [];
  for (const d of declared.slice(0, 50)) {
    const schema = d.execution?.inputSchema;
    const mode = d.execution?.mode;
    if ((mode !== 'model' && mode !== 'human_in_the_loop') || schema === undefined || !ID.test(d.id)) continue;
    const inputs = Object.entries(schema.properties)
      .filter(([k, p]) => /^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(k) && ['number', 'string', 'boolean'].includes(p.type))
      .slice(0, 20)
      .map(([name, p]) => ({ name, type: p.type, description: headerOf(name).toLowerCase() }));
    if (inputs.length === 0) continue;
    out.push({
      id: d.id,
      name: d.name.slice(0, 80),
      description: d.description.slice(0, 300),
      inputs,
      ...(mode === 'human_in_the_loop' ? { confirmedBy: 'person' as const } : {}),
    });
  }
  return out;
}

async function component(i: PackageInstaller, name: string, version: string, kind: ComponentKind): Promise<unknown> {
  const r = await i.getComponent(name, version, kind);
  if (!r.ok) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(r.value)) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The installed packages that decide something, newest install of each name. A package whose manifest does not verify, or
 * whose trees do not parse, contributes nothing (and is said by the Library, not here).
 */
export async function installedPackages(c: Ctx): Promise<LoadedPackage[]> {
  const installer = installerOf(c);
  const records = await installer.listInstalled().catch(() => []);
  const latest = new Map<string, (typeof records)[number]>();
  for (const r of records) if ((latest.get(r.name)?.installedAt ?? '') <= r.installedAt) latest.set(r.name, r);
  const gate = await signingGate(c);
  const out: LoadedPackage[] = [];
  for (const r of latest.values()) {
    const loaded = await loadInstalled(c, installer, r);
    if (loaded !== null && (await gate(r))) out.push(loaded);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const manifests = new Map<string, XoManifest>();
const cacheKey = (c: Ctx, r: { readonly name: string; readonly version: string; readonly manifestHash: string }) =>
  `${c.workspace.workspaceId}:${r.name}@${r.version}:${r.manifestHash}`;

/**
 * X12: with the workspace's `requireAuthorAndReviewer` on, a package decides only while its author's and a different reviewer's
 * signatures verify under the workspace's keys in force now (a key revoked since the install stops it at once).
 */
async function signingGate(
  c: Ctx,
): Promise<
  (r: { readonly name: string; readonly version: string; readonly manifestHash: string; readonly installedAt?: string }) => Promise<boolean>
> {
  const settings = await new FsSettingsStore(workspaceStateStore(c.workspace, c.dataConfig), c.workspace.workspaceId)
    .get()
    .catch(() => undefined);
  if (settings?.trust.requireAuthorAndReviewer !== true) return async () => true;
  // L6: with the keys of the fresh trust lists this workspace relies on; a key retired after the install still verifies it
  const keys = await effectiveSigningKeys(c.workspace, c.dataConfig);
  const now = new Date();
  return async (r) => {
    let m = manifests.get(cacheKey(c, r));
    if (m === undefined) {
      const v = await installerOf(c).loadVerified(r.name, r.version);
      if (!v.ok) return false;
      m = v.value.manifest;
    }
    return authorAndReviewer(m, keys, now, r.installedAt !== undefined ? new Date(r.installedAt) : undefined).acceptable;
  };
}

/** X10: one installed version of a package, verified, or nothing (not installed, not verifying, or deciding nothing). */
export async function installedVersion(c: Ctx, name: string, version: string): Promise<LoadedPackage | undefined> {
  const installer = installerOf(c);
  const r = (await installer.listAllInstalledRecords().catch(() => [])).find((x) => x.name === name && x.version === version);
  if (r === undefined) return undefined;
  const loaded = await loadInstalled(c, installer, r);
  return loaded !== null && (await (await signingGate(c))(r)) ? loaded : undefined;
}

/** X10: every installed version of each package name, oldest first. */
export async function installedVersions(c: Ctx): Promise<Map<string, string[]>> {
  const records = await installerOf(c)
    .listAllInstalledRecords()
    .catch(() => []);
  const out = new Map<string, { v: string; at: string }[]>();
  for (const r of records) out.set(r.name, [...(out.get(r.name) ?? []), { v: r.version, at: r.installedAt }]);
  return new Map([...out].map(([n, vs]) => [n, vs.sort((a, b) => a.at.localeCompare(b.at)).map((x) => x.v)]));
}

async function loadInstalled(
  c: Ctx,
  installer: PackageInstaller,
  r: { readonly name: string; readonly version: string; readonly manifestHash: string },
): Promise<LoadedPackage | null> {
  const key = cacheKey(c, r);
  let loaded = cache.get(key);
  if (loaded === undefined) {
    loaded = null;
    const v = await installer.loadVerified(r.name, r.version);
    if (v.ok) {
      if (manifests.size > 500) manifests.clear();
      manifests.set(key, v.value.manifest);
      const has = (k: ComponentKind) => v.value.manifest.components[k] !== undefined;
      loaded = buildLoaded(
        r.name,
        r.version,
        v.value.manifest.capabilities ?? [],
        has('decision_trees') ? await component(installer, r.name, r.version, 'decision_trees') : undefined,
        has('safety_rules') ? await component(installer, r.name, r.version, 'safety_rules') : undefined,
      );
    }
    if (cache.size > 500) cache.clear();
    cache.set(key, loaded);
  }
  return loaded;
}

/** X8: what an installed version holds, for writing its next version: its metadata and each component's JSON. */
export interface InstalledContent {
  readonly name: string;
  readonly version: string;
  readonly creatorDid: string;
  readonly metadata: {
    readonly domain?: string;
    readonly description?: string;
    readonly scope?: readonly string[];
    readonly limitations?: readonly string[];
  };
  readonly knowledge?: unknown;
  readonly trees?: unknown;
  readonly safety?: unknown;
  readonly benchmark?: unknown;
}

export async function installedContent(c: Ctx, name: string, version: string): Promise<InstalledContent | undefined> {
  const installer = installerOf(c);
  const v = await installer.loadVerified(name, version);
  if (!v.ok) return undefined;
  const m = v.value.manifest;
  const has = (k: ComponentKind) => m.components[k] !== undefined;
  const get = async (k: ComponentKind) => (has(k) ? await component(installer, name, version, k) : undefined);
  const md = await installer.getMetadata(name, version);
  const meta = md.ok ? md.value : undefined;
  return {
    name,
    version,
    creatorDid: m.creatorDid,
    metadata: {
      ...(meta?.domain !== undefined ? { domain: meta.domain } : {}),
      ...(meta?.description !== undefined ? { description: meta.description } : {}),
      ...(meta?.scope !== undefined ? { scope: [...meta.scope] } : {}),
      ...(meta?.limitations !== undefined ? { limitations: [...meta.limitations] } : {}),
    },
    knowledge: await get('knowledge_graph'),
    trees: await get('decision_trees'),
    safety: await get('safety_rules'),
    benchmark: await get('benchmark_suite'),
  };
}

/** X10: a package not installed yet (a candidate upgrade), from its bundle, as it would decide once installed. */
export function bundlePackage(bundle: {
  readonly manifest: { readonly name: string; readonly version: string; readonly capabilities?: readonly CapabilityDeclaration[] };
  readonly components: readonly { readonly kind: ComponentKind; readonly data: Uint8Array }[];
}): LoadedPackage | undefined {
  const json = (k: ComponentKind): unknown => {
    const c = bundle.components.find((x) => x.kind === k);
    if (c === undefined) return undefined;
    try {
      return JSON.parse(new TextDecoder().decode(c.data)) as unknown;
    } catch {
      return undefined;
    }
  };
  return (
    buildLoaded(
      bundle.manifest.name,
      bundle.manifest.version,
      bundle.manifest.capabilities ?? [],
      json('decision_trees'),
      json('safety_rules'),
    ) ?? undefined
  );
}

function buildLoaded(
  name: string,
  version: string,
  declared: readonly CapabilityDeclaration[],
  treesRaw: unknown,
  rulesRaw: unknown,
): LoadedPackage | null {
  const judgments = judgmentsOf(declared);
  const trees = treesRaw !== undefined ? (parseTrees(treesRaw) ?? []) : [];
  const rules = rulesRaw !== undefined ? parseSafetyRules(rulesRaw) : [];
  if (trees.length === 0 && judgments.length === 0) return null;
  return {
    name,
    version,
    judgments,
    trees,
    rules,
    capabilities: packageCapabilities({
      name,
      version,
      safetyRules: rules.length,
      judgments,
      decisions: trees.map((t) => ({
        id: t.id,
        description: t.description,
        inputs: t.inputs.map((x) => ({
          name: x.name,
          type: x.type,
          description: x.description,
          ...(x.enum !== undefined ? { enum: x.enum } : {}),
          ...(x.evidenceCues !== undefined ? { evidenceCues: x.evidenceCues } : {}),
        })),
        outputs: outputsOf(t),
      })),
    }),
  };
}

const YES = new Set(['yes', 'y', 'true', '1']);
const NO = new Set(['no', 'n', 'false', '0']);

/** A row's facts for a tree, typed as the tree declares them; a blank cell is a missing fact, never a zero. */
function factsOf(tree: DecisionTree, inputs: Readonly<Record<string, string>>): Record<string, unknown> {
  const facts: Record<string, unknown> = {};
  for (const i of tree.inputs) {
    const raw = (inputs[i.name] ?? '').trim();
    if (raw === '') continue;
    if (i.type === 'boolean') {
      const l = raw.toLowerCase();
      facts[i.name] = YES.has(l) ? true : NO.has(l) ? false : raw;
    } else if (i.type === 'number') {
      // typed here, so the package's safety rules compare numbers, not text ("-3" < 0)
      const n = Number(raw.replace(/[\s,]/g, '').replace(/^[^\d.+-]+|[^\d.]+$/g, ''));
      facts[i.name] = Number.isFinite(n) && /\d/.test(raw) ? n : raw;
    } else facts[i.name] = raw;
  }
  return facts;
}

export interface DecisionResult {
  /** The decision's fields, by the contract's output names (flags as yes/no); blank when no decision was given. */
  readonly outputs: Readonly<Record<string, string>>;
  readonly decided: boolean;
  /** Withheld by a safety rule, or a fact missing. */
  readonly withheld?: string;
  /** V3: why, in plain words: each condition the decision went through and whether it held. */
  readonly because?: readonly string[];
  /** V3: the facts it read, as the row gave them. */
  readonly facts?: Readonly<Record<string, string>>;
  /** V3: the XO's rules it went by, and the organisation's rule that withheld it. */
  readonly rules?: readonly string[];
  readonly policy?: string;
}

/** V3: the path through a decision, as a person reads it. */
function becauseOf(
  trace: readonly { readonly test?: string; readonly result?: boolean; readonly rule?: string; readonly detail: string }[],
): string[] {
  return trace.map((t) => {
    if (t.test === undefined) return t.detail;
    let said: string;
    try {
      said = describeExpression(t.test);
    } catch {
      said = t.test;
    }
    return `${said}: ${t.result === true ? 'yes' : 'no'}${t.rule !== undefined ? ` (${t.rule})` : ''}`;
  });
}

export const cell = (v: unknown): string =>
  v === undefined || v === null ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'object' ? JSON.stringify(v) : String(v);

/**
 * One decision over one row's facts, then the package's safety rules over the facts and the answer. A blocking rule withholds the
 * decision (or replaces it with the safe answer the rule gives); a warning is kept with it.
 */
export function decide(
  pkg: LoadedPackage,
  treeId: string,
  inputs: Readonly<Record<string, string>>,
  opts: {
    /** ADR 0094: the organisation's rules, which outrank the package's own. */
    readonly policies?: readonly Policy[];
    /** The whole row, so a rule may name any of its columns. */
    readonly row?: Readonly<Record<string, string>>;
    readonly today?: string;
  } = {},
): DecisionResult {
  const tree = pkg.trees.find((t) => t.id === treeId);
  if (tree === undefined) throw new ConnectorError('DENIED', `“${pkg.name}” no longer has this decision`, 'none');
  const facts = factsOf(tree, inputs);
  const read = Object.fromEntries(tree.inputs.map((i) => [headerOf(i.name), inputs[i.name] ?? '']));
  const r = evaluateTree(tree, facts);
  if (!r.ok) {
    const why =
      r.error === 'missing_facts'
        ? `not decided: ${r.missing.map((m) => headerOf(m.name).toLowerCase()).join(', ')} missing`
        : r.error === 'invalid_facts'
          ? `not decided: ${r.problems.join('; ')}`
          : `not decided: ${r.message}`;
    return { outputs: { 'Decided by': why }, decided: false, withheld: why, because: [why], facts: read };
  }
  // the organisation's rules first: they outrank every installed XO's (ADR 0094)
  const capability = pkg.capabilities.contracts.find((c) => pkg.capabilities.trees[c.id] === treeId)?.id ?? '';
  const stop = policyStops(
    opts.policies ?? [],
    { capability, family: 'decisions' },
    { ...factsOfRow(opts.row ?? {}), ...facts, ...r.output },
    opts.today,
  );
  const because = becauseOf(r.trace);
  if (stop !== undefined) {
    // V10: a rule asking for a person's check holds the decision back for a person (the run names the row for one)
    const why = stop.outcome === 'review' ? `${FOR_A_PERSON}${stop.why}` : `withheld by ${stop.why}`;
    return {
      outputs: { 'Decided by': why },
      decided: false,
      withheld: why,
      because: [...because, why],
      facts: read,
      rules: r.rules,
      policy: stop.policy.policyId,
    };
  }
  const gate = evaluateSafetyRules(pkg.rules, { output: { ...facts, ...r.output } });
  const warnings = gate.violations.filter((v) => v.action === 'warn').map((v) => v.message);
  if (!gate.allowed) {
    const blocked = gate.violations.filter((v) => v.action === 'block').map((v) => v.message);
    const why = `withheld by ${pkg.name}’s safety rules: ${blocked.join('; ')}`;
    if (gate.override === undefined)
      return { outputs: { 'Decided by': why }, decided: false, withheld: why, because: [...because, why], facts: read, rules: r.rules };
    return {
      outputs: { ...outputsByHeader(gate.override), 'Decided by': why },
      decided: true,
      withheld: why,
      because: [...because, why],
      facts: read,
      rules: r.rules,
    };
  }
  return {
    outputs: {
      ...outputsByHeader(r.output),
      'Decided by': [`${pkg.name} ${pkg.version}`, ...r.rules, ...warnings.map((w) => `warning: ${w}`)].join('; '),
    },
    decided: true,
    because: [...because, ...warnings.map((w) => `warning: ${w}`)],
    facts: read,
    rules: r.rules,
  };
}

const outputsByHeader = (o: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [headerOf(k), cell(v)]));

/** The installed package a design's decision names, at the version the design was made with, or a refusal that says why. */
export async function pinnedPackage(c: Ctx, ref: { readonly name: string; readonly version: string }): Promise<LoadedPackage> {
  const pkg = (await installedPackages(c)).find((p) => p.name === ref.name);
  if (pkg === undefined) {
    // X12: installed, but not signed by an author and a reviewer this workspace trusts (or a key was revoked since)
    const there = (
      await installerOf(c)
        .listAllInstalledRecords()
        .catch(() => [])
    ).some((r) => r.name === ref.name);
    throw new ConnectorError(
      'DENIED',
      there
        ? `the XO “${ref.name}” is not signed by its author and a reviewer with keys this workspace holds in force`
        : `the XO “${ref.name}” is no longer installed`,
      'none',
    );
  }
  if (pkg.version === ref.version) return pkg;
  // X10: a newer version installed beside it: the workflow keeps deciding with the version it was approved with until a person
  // upgrades it (after seeing what changes); once that version is uninstalled, it stops and says so
  const pinned = await installedVersion(c, ref.name, ref.version);
  if (pinned !== undefined) return pinned;
  throw new ConnectorError(
    'DENIED',
    `the XO “${ref.name}” ${ref.version} this workflow was approved with is no longer installed (${pkg.version} is); upgrade the workflow to ${pkg.version} after looking at what changes`,
    'none',
  );
}

export interface DecisionAnswer {
  readonly decision: string;
  readonly package: string;
  readonly version: string;
  readonly decided: boolean;
  readonly answer: Readonly<Record<string, string>>;
  readonly withheld?: string;
}
export interface ComposedDecisions {
  readonly results: readonly DecisionAnswer[];
  /**
   * ADR 0094: for every yes/no answer two or more of the decisions give (the same answer name), whether they agree. A disagreement
   * is reported, never settled: the caller (a person, or the application's own screen) decides.
   */
  readonly agreement: readonly { readonly answer: string; readonly values: Readonly<Record<string, string>>; readonly agree: boolean }[];
}

/**
 * One or more installed XOs' decisions over the same facts, each under the organisation's rules and its own safety rules, with
 * where their yes/no answers agree.
 */
export async function decideMany(
  c: Ctx,
  wanted: readonly string[],
  facts: Readonly<Record<string, string>>,
  policies: readonly Policy[],
): Promise<ComposedDecisions> {
  const pkgs = await installedPackages(c);
  const results: DecisionAnswer[] = [];
  for (const id of wanted) {
    const pkg = pkgs.find((p) => p.capabilities.contracts.some((x) => x.id === id));
    if (pkg === undefined) throw new ConnectorError('DENIED', `no installed XO decides “${id}”`, 'none');
    const r = decide(pkg, pkg.capabilities.trees[id]!, facts, { policies, row: facts });
    results.push({
      decision: id,
      package: pkg.name,
      version: pkg.version,
      decided: r.decided && r.withheld === undefined,
      answer: r.outputs,
      ...(r.withheld !== undefined ? { withheld: r.withheld } : {}),
    });
  }
  const yn = new Map<string, Record<string, string>>();
  for (const r of results)
    for (const [k, v] of Object.entries(r.answer)) if (v === 'yes' || v === 'no') yn.set(k, { ...(yn.get(k) ?? {}), [r.package]: v });
  const agreement = [...yn]
    .filter(([, v]) => Object.keys(v).length > 1)
    .map(([answer, values]) => ({ answer, values, agree: new Set(Object.values(values)).size === 1 }));
  return { results, agreement };
}
