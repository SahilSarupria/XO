/**
 * ADR 0092 — from what was discovered to the capability steps of a workflow: reads that add columns to each row (whether a
 * payment arrived, a record's id in another system), then changes that happen only for the rows their condition picks ("a
 * receipt to those who paid, a reminder to the rest"), each with the column or words that fill every input. Only authorized means
 * become steps; everything else is said as a gap with what would close it. Lowering to Workflow IR is the host's (one engine).
 */
import { describeDerivation, type Derivation } from './derive.js';
import type { Candidate, Discovery, RowShape } from './discover.js';
import type { Need } from './needs.js';
import type { CapabilityContract, Means, SideEffect } from './types.js';

export type UseInput =
  | { readonly column: string }
  | { readonly text: string }
  | { readonly files: true }
  | { readonly row: true }
  /** X16: computed for each row from its columns and the run's date */
  | { readonly derived: Derivation };

export interface CapabilityUse {
  readonly id: string;
  readonly capability: string;
  readonly title: string;
  readonly clause: string;
  readonly means: {
    readonly via: Means['via'];
    readonly providerId: string;
    readonly name: string;
    readonly integrationId?: string;
    readonly operationId?: string;
    readonly destinationId?: string;
    /** ADR 0093: the installed package that decides it, pinned to the version the design was made with. */
    readonly package?: { readonly name: string; readonly version: string; readonly tree: string };
  };
  readonly inputs: Readonly<Record<string, UseInput>>;
  /** A read's outputs, as the columns they add to each row. */
  readonly outputs: Readonly<Record<string, string>>;
  /** Only the rows where a column (usually a read's flag) says yes, or no. */
  readonly when?: { readonly column: string; readonly is: 'yes' | 'no' };
  /**
   * ADR 0094: other answers to the same question, from other installed XOs or systems. The change happens only for rows where
   * every one of them agrees with `when`; a row where they disagree is never settled by XO: it is left out for a person.
   */
  readonly agree?: readonly { readonly column: string; readonly is: 'yes' | 'no'; readonly by: string }[];
  readonly kind: 'read' | 'effect';
  readonly sideEffect: SideEffect;
  readonly approval: 'never' | 'per_run';
  /** The input whose sum is held to the integration's run ceiling. */
  readonly moneyInput?: string;
  /** The capability that undoes it, when the contract has one and the same means implements it. */
  readonly undo?: { readonly capability: string; readonly operationId?: string };
  readonly verification: CapabilityContract['verification'];
}

export interface CapabilityPlan {
  readonly uses: readonly CapabilityUse[];
  /** Needs XO's own plan steps already cover (lists, filters, emails to every row, reports): said, not repeated. */
  readonly native: readonly { readonly need: Need; readonly capability: string }[];
  /** What stands between a need and running, and what would close it. */
  readonly gaps: readonly { readonly need: Need; readonly capability?: string; readonly why: string; readonly alternative?: string }[];
  /** Needs nothing in the catalogue meets. */
  readonly proposed: readonly { readonly need: Need; readonly why: string }[];
  /** Every choice in words, for a person reading the design. */
  readonly said: readonly string[];
}

const NATIVE_FAMILIES = new Set(['data', 'monitoring', 'orchestration', 'people', 'decisions']);

/**
 * Builds capability steps from discoveries. `undoOf` says whether the same means also implements a contract's undo (for a
 * declared integration: whether that operation was declared and checked too).
 */
export function synthesize(
  discoveries: readonly Discovery[],
  rows: RowShape,
  opts: {
    readonly undoOf?: (use: { readonly capability: string; readonly undo: string; readonly means: Means }) => string | undefined;
    /** Needs the host's own plan steps already meet (emails to every row, reports): not turned into capability steps. */
    readonly nativeHandled?: (need: Need, c: CapabilityContract) => boolean;
  } = {},
): CapabilityPlan {
  const uses: CapabilityUse[] = [];
  const native: { need: Need; capability: string }[] = [];
  const gaps: { need: Need; capability?: string; why: string; alternative?: string }[] = [];
  const proposed: { need: Need; why: string }[] = [];
  const said: string[] = [];
  const columns = new Set(rows.columns.map((c) => c.header));
  // flags a read adds, with the words that say yes and no, so a later clause's condition can name them
  const flags: { column: string; yes: readonly string[]; no: readonly string[]; by: string }[] = [];

  // reads first, whatever order the goal said them in, so a later clause's condition can name what they add
  const isRead = (d: Discovery) => (d.chosen ?? d.alternative)?.capability.contract.sideEffect === 'none';
  // ADR 0094: a question several installed XOs can answer is put to every one of them that can run here, so their answers can be
  // composed (a later change acts only where they agree), never one picked silently over the others
  const consulted = discoveries.flatMap((d): Discovery[] => {
    const c = d.chosen;
    if (c?.means?.via !== 'package' || c.capability.contract.sideEffect !== 'none') return [d];
    const others = d.candidates.filter(
      (x) =>
        x !== c &&
        x.means?.via === 'package' &&
        x.means.providerId !== c.means!.providerId &&
        x.gaps.length === 0 &&
        x.capability.contract.family === c.capability.contract.family,
    );
    return [
      d,
      ...others.map((x, i) => ({
        need: { ...d.need, id: `${d.need.id}_${i + 2}` },
        chosen: x,
        candidates: [x, ...d.candidates.filter((y) => y !== x)],
      })),
    ];
  });
  const ordered0 = [...consulted.filter(isRead), ...consulted.filter((d) => !isRead(d))];
  for (const d of ordered0) {
    if (d.proposed !== undefined) {
      proposed.push({ need: d.need, why: d.proposed });
      said.push(`Not possible yet: ${d.proposed}`);
      continue;
    }
    const pick: Candidate | undefined = d.chosen ?? d.alternative;
    const best = d.candidates[0]!;
    if (d.chosen === undefined) {
      const why = best.gaps.join('; ');
      gaps.push({
        need: d.need,
        capability: best.capability.contract.id,
        why,
        ...(d.alternative !== undefined ? { alternative: d.alternative.capability.contract.title } : {}),
      });
      said.push(
        `“${d.need.clause}” needs ${lower(best.capability.contract.title)}: ${why}${
          d.alternative !== undefined
            ? `. Instead, XO can ${lower(d.alternative.capability.contract.title)} (${d.alternative.means!.providerName})`
            : ''
        }`,
      );
      if (d.alternative === undefined) continue;
    }
    const c = pick!.capability.contract;
    const m = pick!.means!;
    if (m.via === 'xo' && NATIVE_FAMILIES.has(c.family)) {
      native.push({ need: d.need, capability: c.id });
      continue;
    }
    if (opts.nativeHandled?.(d.need, c) === true && d.need.condition === undefined) {
      native.push({ need: d.need, capability: c.id });
      continue;
    }
    // the rows this is for: a condition on a flag an earlier read adds ("those who paid")
    let when: CapabilityUse['when'];
    let agree: CapabilityUse['agree'];
    if (d.need.condition !== undefined) {
      // a model-proposed condition may name a flag's own word for the goal's ("settled up" as "paid")
      const words = `${d.need.condition.words} ${d.need.condition.means ?? ''}`.toLowerCase();
      const matching = [...flags].reverse().filter((f) => [...f.yes, ...f.no].some((w) => words.includes(w.toLowerCase())));
      const flag = matching[0];
      if (flag === undefined) {
        gaps.push({ need: d.need, capability: c.id, why: `XO cannot tell which rows “${d.need.condition.words}” means` });
        said.push(`“${d.need.clause}”: XO cannot tell which rows “${d.need.condition.words}” means, so it is left out`);
        continue;
      }
      const isOf = (f: (typeof flags)[number]): 'yes' | 'no' => {
        const saysNo = f.no.some((w) => words.includes(w.toLowerCase()) && !f.yes.some((y) => y.length > w.length && words.includes(y)));
        return (saysNo ? d.need.condition!.polarity === 'no' : d.need.condition!.polarity === 'yes') ? 'yes' : 'no';
      };
      when = { column: flag.column, is: isOf(flag) };
      // ADR 0094: the same question answered by several XOs: act only where every answer agrees
      const others = matching.slice(1).filter((f) => f.by !== flag.by);
      if (others.length > 0) {
        agree = others.map((f) => ({ column: f.column, is: isOf(f), by: f.by }));
        said.push(
          `“${d.need.clause}”: ${[flag.by, ...others.map((f) => f.by)].join(' and ')} each answer which rows this is for; XO acts only where they agree, and a row where they disagree is left for a person`,
        );
      }
    }
    if (d.need.proposed !== undefined)
      said.push(
        `“${d.need.clause}” is not worded like anything XO reads by itself; the workspace’s model read it as “${lower(c.title)}”, and XO checked that against the goal’s words, the rows and what this workspace may use`,
      );
    const id = `u${uses.length + 1}`;
    const inputs: Record<string, UseInput> = {};
    for (const i of pick!.inputs) {
      if (i.from === undefined) continue;
      if ('column' in i.from) inputs[i.input] = { column: i.from.column };
      else if ('derived' in i.from) inputs[i.input] = { derived: i.from.derived };
      else if ('files' in i.from) inputs[i.input] = { files: true };
      else if (i.input === 'row') inputs[i.input] = { row: true };
      else inputs[i.input] = { text: defaultText(i.input, d.need, rows) };
    }
    const outputs: Record<string, string> = {};
    if (c.sideEffect === 'none')
      for (const o of c.outputs) {
        // a column the rows already have keeps its name; the new one is told apart
        const name = columns.has(o.name) ? `${o.name} (${m.providerName})` : o.name;
        outputs[o.name] = name;
        columns.add(name);
        if (o.role === 'flag' && o.says !== undefined) flags.push({ column: name, yes: o.says.yes, no: o.says.no, by: m.providerName });
      }
    const undoId =
      c.reversibility.kind === 'reversible' && opts.undoOf !== undefined
        ? opts.undoOf({ capability: c.id, undo: c.reversibility.by, means: m })
        : undefined;
    uses.push({
      id,
      capability: c.id,
      title: c.title,
      clause: d.need.clause,
      means: {
        via: m.via,
        providerId: m.providerId,
        name: m.providerName,
        ...(m.integrationId !== undefined ? { integrationId: m.integrationId } : {}),
        ...(m.operationId !== undefined ? { operationId: m.operationId } : {}),
        ...(m.destinationId !== undefined ? { destinationId: m.destinationId } : {}),
        ...(m.package !== undefined ? { package: m.package } : {}),
      },
      inputs,
      outputs,
      ...(when !== undefined ? { when } : {}),
      ...(agree !== undefined ? { agree } : {}),
      kind: c.sideEffect === 'none' ? 'read' : 'effect',
      sideEffect: c.sideEffect,
      approval: c.approval,
      ...(c.moneyInput !== undefined ? { moneyInput: c.moneyInput } : {}),
      ...(c.reversibility.kind === 'reversible' && undoId !== undefined
        ? { undo: { capability: c.reversibility.by, operationId: undoId } }
        : {}),
      verification: c.verification,
    });
    const filled = Object.entries(inputs)
      .map(([k, v]) =>
        'column' in v
          ? `${k} from “${v.column}”`
          : 'derived' in v
            ? `${k} ${describeDerivation(v.derived)}`
            : 'files' in v
              ? `${k}: each row’s files`
              : 'row' in v
                ? `${k}: the whole row`
                : `${k}: “${v.text}”`,
      )
      .join(', ');
    said.push(
      `${c.sideEffect === 'none' ? 'Read' : 'Then'}: ${lower(c.title)} through ${m.providerName}${when !== undefined ? `, only for rows where “${when.column}” is ${when.is}` : ''}${filled !== '' ? ` (${filled})` : ''}${
        c.sideEffect === 'none'
          ? `; adds ${Object.values(outputs)
              .map((x) => `“${x}”`)
              .join(', ')}`
          : '; a person approves exactly what it will do first'
      }`,
    );
  }
  // reads run before changes, whatever order the goal said them in
  const ordered = [...uses.filter((u) => u.kind === 'read'), ...uses.filter((u) => u.kind === 'effect')];
  return { uses: ordered, native, gaps, proposed, said };
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Wording for an input the goal fills ("a receipt"): a person reads and can change it on the design. Columns go in braces. */
function defaultText(input: string, need: Need, rows: RowShape): string {
  const object = need.object.trim() === '' ? 'an update' : need.object.trim();
  const cap = object.charAt(0).toUpperCase() + object.slice(1);
  const name = rows.columns.find((c) => c.role === 'name')?.header;
  if (input === 'subject') return cap;
  if (input === 'body' || input === 'text') return `${name !== undefined ? `Hello {${name}},` : 'Hello,'}\n\n${cap}.\n`;
  return cap;
}
