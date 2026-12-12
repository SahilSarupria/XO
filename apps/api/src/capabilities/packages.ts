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
import { evaluateSafetyRules, evaluateTree, parseSafetyRules, parseTrees, type DecisionTree, type SafetyRule } from '@xo/capability-layer';
import { headerOf, packageCapabilities, type DecisionShape, type JudgmentShape, type PackageCapabilities } from '@xo/capability-registry';
import { ConnectorError } from '@xo/connectors';
import { factsOfRow, policyStops, type Policy } from '../organisation/policies.js';
import { PackageInstaller } from '@xo/package-sdk';
import type { CapabilityDeclaration, ComponentKind } from '@xo/types';
import { workspacePackagesStore, workspacePackageValidator, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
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
 */
function judgmentsOf(declared: readonly CapabilityDeclaration[]): JudgmentShape[] {
  const out: JudgmentShape[] = [];
  for (const d of declared.slice(0, 50)) {
    const schema = d.execution?.inputSchema;
    if (d.execution?.mode !== 'model' || schema === undefined || !ID.test(d.id)) continue;
    const inputs = Object.entries(schema.properties)
      .filter(([k, p]) => /^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(k) && ['number', 'string', 'boolean'].includes(p.type))
      .slice(0, 20)
      .map(([name, p]) => ({ name, type: p.type, description: headerOf(name).toLowerCase() }));
    if (inputs.length === 0) continue;
    out.push({ id: d.id, name: d.name.slice(0, 80), description: d.description.slice(0, 300), inputs });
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
  const out: LoadedPackage[] = [];
  for (const r of latest.values()) {
    const key = `${c.workspace.workspaceId}:${r.name}@${r.version}:${r.manifestHash}`;
    let loaded = cache.get(key);
    if (loaded === undefined) {
      loaded = null;
      const v = await installer.loadVerified(r.name, r.version);
      const judgments = v.ok ? judgmentsOf(v.value.manifest.capabilities ?? []) : [];
      if (v.ok && (v.value.manifest.components['decision_trees'] !== undefined || judgments.length > 0)) {
        const trees =
          v.value.manifest.components['decision_trees'] !== undefined
            ? (parseTrees(await component(installer, r.name, r.version, 'decision_trees')) ?? [])
            : [];
        const rules =
          v.value.manifest.components['safety_rules'] !== undefined
            ? parseSafetyRules(await component(installer, r.name, r.version, 'safety_rules'))
            : [];
        if (trees.length > 0 || judgments.length > 0)
          loaded = {
            name: r.name,
            version: r.version,
            judgments,
            trees,
            rules,
            capabilities: packageCapabilities({
              name: r.name,
              version: r.version,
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
      if (cache.size > 500) cache.clear();
      cache.set(key, loaded);
    }
    if (loaded !== null) out.push(loaded);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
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
}

const cell = (v: unknown): string =>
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
  const r = evaluateTree(tree, facts);
  if (!r.ok) {
    const why =
      r.error === 'missing_facts'
        ? `not decided: ${r.missing.map((m) => headerOf(m.name).toLowerCase()).join(', ')} missing`
        : r.error === 'invalid_facts'
          ? `not decided: ${r.problems.join('; ')}`
          : `not decided: ${r.message}`;
    return { outputs: { 'Decided by': why }, decided: false, withheld: why };
  }
  // the organisation's rules first: they outrank every installed XO's (ADR 0094)
  const capability = pkg.capabilities.contracts.find((c) => pkg.capabilities.trees[c.id] === treeId)?.id ?? '';
  const stop = policyStops(
    opts.policies ?? [],
    { capability, family: 'decisions' },
    { ...factsOfRow(opts.row ?? {}), ...facts, ...r.output },
    opts.today,
  );
  if (stop !== undefined) {
    const why = `withheld by ${stop.why}`;
    return { outputs: { 'Decided by': why }, decided: false, withheld: why };
  }
  const gate = evaluateSafetyRules(pkg.rules, { output: { ...facts, ...r.output } });
  const warnings = gate.violations.filter((v) => v.action === 'warn').map((v) => v.message);
  if (!gate.allowed) {
    const blocked = gate.violations.filter((v) => v.action === 'block').map((v) => v.message);
    const why = `withheld by ${pkg.name}’s safety rules: ${blocked.join('; ')}`;
    if (gate.override === undefined) return { outputs: { 'Decided by': why }, decided: false, withheld: why };
    return { outputs: { ...outputsByHeader(gate.override), 'Decided by': why }, decided: true, withheld: why };
  }
  return {
    outputs: {
      ...outputsByHeader(r.output),
      'Decided by': [`${pkg.name} ${pkg.version}`, ...r.rules, ...warnings.map((w) => `warning: ${w}`)].join('; '),
    },
    decided: true,
  };
}

const outputsByHeader = (o: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [headerOf(k), cell(v)]));

/** The installed package a design's decision names, at the version the design was made with, or a refusal that says why. */
export async function pinnedPackage(c: Ctx, ref: { readonly name: string; readonly version: string }): Promise<LoadedPackage> {
  const pkg = (await installedPackages(c)).find((p) => p.name === ref.name);
  if (pkg === undefined) throw new ConnectorError('DENIED', `the XO “${ref.name}” is no longer installed`, 'none');
  if (pkg.version !== ref.version)
    throw new ConnectorError(
      'DENIED',
      `the XO “${ref.name}” is now ${pkg.version}, not the ${ref.version} this workflow was approved with; design it again to use the new version`,
      'none',
    );
  return pkg;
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
