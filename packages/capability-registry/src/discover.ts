/**
 * ADR 0092 — from a need to the means: which contracts could meet it, whether the rows can supply what each takes, which of them
 * this workspace may use now, and what the alternatives cost in accuracy, reliability, risk, cost and time. The business's needs
 * come first; a means is chosen only among contracts, and only an authorized means may run. When nothing in the catalogue meets a
 * need, the need is named as a proposed capability, never invented as a step.
 */
import type { Need } from './needs.js';
import { providerById } from './providers.js';
import { usableMeans } from './resolve.js';
import type { CapabilityContract, ContractField, Means, ResolvedCapability, Role, WorkspaceMeans } from './types.js';

/** What each row offers: its columns and their roles (the organisation model's, ADR 0091), and whether rows have their files. */
export interface RowShape {
  readonly columns: readonly { readonly header: string; readonly role: Role }[];
  readonly files?: boolean;
}

export interface InputFit {
  readonly input: string;
  readonly required: boolean;
  /** The column that fills it, or `goal` when the goal's own words do (a subject, a message), or none. */
  readonly from?: { readonly column: string } | { readonly goal: true } | { readonly files: true };
  /** 0 to 1: how well the column's role fits the input's. */
  readonly quality: number;
}

export interface Scores {
  /** How well the contract and the rows fit the need (0 to 1). */
  readonly accuracy: number;
  /** How far the means has been proved (production 1 … untested 0). */
  readonly reliability: number;
  /** What could go wrong: none for a read, more for changes, most for money (0 to 1). */
  readonly risk: number;
  /** Relative cost per row: nothing for XO's own work, more for a model or a call out (0 to 1). */
  readonly cost: number;
  /** Relative time per row (0 to 1). */
  readonly latency: number;
}

export interface Candidate {
  readonly capability: ResolvedCapability;
  /** What matched: the verb, the object, the system the clause named, the business's own name for an operation. */
  readonly matched: readonly ('verb' | 'object' | 'system' | 'own words')[];
  readonly inputs: readonly InputFit[];
  readonly means?: Means;
  readonly scores: Scores;
  /** What stands between this candidate and running: inputs the rows lack, a means not yet authorized. */
  readonly gaps: readonly string[];
  readonly score: number;
}

export interface Discovery {
  readonly need: Need;
  /** The candidate a plan uses: authorized, every required input filled. */
  readonly chosen?: Candidate;
  /** Other candidates, best first (including ones that could run after something is connected or checked). */
  readonly candidates: readonly Candidate[];
  /** An authorized capability that meets the need another way when the best match cannot run here. */
  readonly alternative?: Candidate;
  /** Nothing in the catalogue meets the need: what it would take, in words. */
  readonly proposed?: string;
}

const singular = (w: string) =>
  w.length > 3 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
const wordsOf = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2)
    .map(singular);

/** How well a column's role fills an input's role. */
const FIT: Readonly<Partial<Record<Role, Partial<Record<Role, number>>>>> = {
  identifier: { identifier: 1, reference: 1, email: 0.6, name: 0.5 },
  email: { email: 1 },
  phone: { phone: 1 },
  money: { money: 1, quantity: 0.5 },
  quantity: { quantity: 1, money: 0.5 },
  date: { date: 1 },
  status: { status: 1, category: 0.8, flag: 0.6, text: 0.4 },
  name: { name: 1, text: 0.5, identifier: 0.4 },
  url: { url: 1 },
};

function fitInputs(c: CapabilityContract, rows: RowShape): InputFit[] {
  const used = new Set<string>();
  return c.inputs.map((input: ContractField): InputFit => {
    const base = { input: input.name, required: input.required };
    if (input.role === undefined) return { ...base, from: { goal: true }, quality: 1 };
    if (input.role === 'document') return rows.files === true ? { ...base, from: { files: true }, quality: 1 } : { ...base, quality: 0 };
    const table = FIT[input.role] ?? { [input.role]: 1 };
    const best = rows.columns
      .filter((col) => !used.has(col.header))
      .map((col) => {
        const q = table[col.role] ?? 0;
        // a header that says the input's own name is the better fill among equals ("Status" for status)
        const named = wordsOf(col.header).some((w) => wordsOf(input.name).includes(w)) ? 0.05 : 0;
        return { col, q: q === 0 ? 0 : Math.min(1, q + named) };
      })
      .filter((x) => x.q > 0)
      .sort((a, b) => b.q - a.q)[0];
    if (best === undefined) return { ...base, quality: 0 };
    used.add(best.col.header);
    return { ...base, from: { column: best.col.header }, quality: best.q };
  });
}

const PROOF: Readonly<Record<Means['evidence'], number>> = { production: 1, sandbox: 0.8, fake_server: 0.6, none: 0 };

function scoresOf(c: CapabilityContract, m: Means | undefined, inputs: readonly InputFit[], matched: number): Scores {
  const req = inputs.filter((i) => i.required);
  const fill = req.length === 0 ? 1 : req.reduce((n, i) => n + i.quality, 0) / req.length;
  const native = m?.via === 'xo';
  const model = c.permission === 'model.use';
  return {
    accuracy: Math.round(fill * Math.min(1, matched / 2) * 100) / 100,
    reliability: m === undefined ? 0 : PROOF[m.evidence],
    risk: c.moneyInput !== undefined ? 1 : c.sideEffect === 'irreversible' ? 0.7 : c.sideEffect === 'write' ? 0.4 : 0,
    cost: native ? 0 : model ? 0.6 : 0.3,
    latency: native ? 0.1 : model ? 0.6 : 0.4,
  };
}

const STATE_POINTS = { authorized: 2, unverified: 1, available: 0.5, unavailable: 0 } as const;

/** Candidates for one need, best first. */
export function candidatesFor(need: Need, resolved: readonly ResolvedCapability[], rows: RowShape, means?: WorkspaceMeans): Candidate[] {
  const object = new Set(wordsOf(need.object));
  const verb = need.verb.toLowerCase();
  const system = need.system !== undefined ? new Set(wordsOf(need.system.words)) : undefined;
  const out: Candidate[] = [];
  for (const r of resolved) {
    const c = r.contract;
    const matched: Candidate['matched'][number][] = [];
    if (c.verbs.some((v) => v.toLowerCase() === verb)) matched.push('verb');
    if (c.objects.some((o) => wordsOf(o).some((w) => object.has(w)))) matched.push('object');
    // the business's own name for an operation it declared ("Raise a bill") counts as the contract's words
    const own = (means?.integrations ?? []).flatMap((i) =>
      i.operations.filter((o) => o.capability === c.id).map((o) => ({ i, words: wordsOf(`${o.label ?? ''}`) })),
    );
    if (own.some((x) => x.words.some((w) => object.has(w)) && x.words.some((w) => wordsOf(verb).includes(w)))) matched.push('own words');
    const sysMatch =
      system !== undefined &&
      (r.means.some((m) => m.integrationId !== undefined && wordsOf(m.providerName).some((w) => system.has(w))) ||
        (need.system?.kind !== undefined && r.means.some((m) => m.via !== 'xo' && systemOfMeans(m, means) === need.system!.kind)));
    if (sysMatch) matched.push('system');
    const hasVerb = matched.includes('verb') || matched.includes('own words');
    const hasObject = matched.includes('object') || matched.includes('own words');
    if (!(hasVerb && (hasObject || sysMatch))) continue;
    // a clause naming another system is not met by XO's own work
    if (need.system !== undefined && !sysMatch && r.means.every((m) => m.via === 'xo')) continue;
    const inputs = fitInputs(c, rows);
    const usable = usableMeans(r);
    // prefer the means in the system the clause named
    const named = sysMatch
      ? r.means.find((m) => m.state === 'authorized' && system !== undefined && wordsOf(m.providerName).some((w) => system.has(w)))
      : undefined;
    const m = named ?? usable ?? r.means[0];
    const gaps: string[] = [];
    for (const i of inputs) if (i.required && i.quality === 0) gaps.push(`nothing in the rows can be its “${i.input}”`);
    if (m === undefined || m.state !== 'authorized') gaps.push(m === undefined ? 'nothing here can do it' : m.why);
    const scores = scoresOf(c, m, inputs, matched.length);
    out.push({
      capability: r,
      matched,
      inputs,
      ...(m !== undefined ? { means: m } : {}),
      scores,
      gaps,
      score:
        matched.length * 2 + STATE_POINTS[m?.state ?? 'unavailable'] * 2 + scores.accuracy * 2 + scores.reliability - scores.risk * 0.2,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.capability.contract.id.localeCompare(b.capability.contract.id));
}

function systemOfMeans(m: Means, w: WorkspaceMeans | undefined): string | undefined {
  if (m.integrationId !== undefined) return w?.integrations.find((i) => i.integrationId === m.integrationId)?.system;
  return providerById(m.providerId)?.system;
}

/** Each need's means: the best runnable candidate, the rest, an alternative when the best cannot run, or the gap. */
export function discover(
  needs: readonly Need[],
  resolved: readonly ResolvedCapability[],
  rows: RowShape,
  means?: WorkspaceMeans,
): Discovery[] {
  return needs.map((need): Discovery => {
    const candidates = candidatesFor(need, resolved, rows, means);
    const chosen = candidates.find((c) => c.gaps.length === 0);
    if (candidates.length === 0)
      return {
        need,
        candidates,
        proposed: `XO has no capability for “${need.clause}”${need.system !== undefined ? ` in ${need.system.words}` : ''}: it would need a contract (what it takes, what it changes, how it is checked) and a system that does it`,
      };
    if (chosen !== undefined) return { need, chosen, candidates };
    // the best match cannot run here: an authorized capability of the same kind that the rows can feed, never a riskier one
    const best = candidates[0]!;
    const alternative = resolved
      .filter((r) => r.contract.id !== best.capability.contract.id)
      .filter((r) => r.contract.family === best.capability.contract.family || sharesObject(r.contract, best.capability.contract))
      .filter((r) => (r.contract.sideEffect === 'none') === (best.capability.contract.sideEffect === 'none'))
      .filter((r) => (r.contract.moneyInput !== undefined) === (best.capability.contract.moneyInput !== undefined))
      .filter((r) => usableMeans(r) !== undefined)
      .map((r) => {
        const inputs = fitInputs(r.contract, rows);
        const m = usableMeans(r)!;
        const scores = scoresOf(r.contract, m, inputs, 1);
        return {
          capability: r,
          matched: [] as Candidate['matched'],
          inputs,
          means: m,
          scores,
          gaps: [] as string[],
          score: scores.accuracy + scores.reliability,
        };
      })
      .filter((c) => c.inputs.every((i) => !i.required || i.quality > 0))
      .sort((a, b) => b.score - a.score)[0];
    return { need, candidates, ...(alternative !== undefined ? { alternative } : {}) };
  });
}

function sharesObject(a: CapabilityContract, b: CapabilityContract): boolean {
  const aw = new Set(a.objects.flatMap(wordsOf));
  return b.objects.flatMap(wordsOf).some((w) => aw.has(w));
}
