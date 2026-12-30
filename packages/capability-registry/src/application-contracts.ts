/**
 * C9 — a capability an application defines itself, for what none of XO's contracts says.
 *
 * One capability list stays the authority (ADR 0094): an application only proposes a contract in its manifest. XO builds it here
 * with XO's own rules (a change is approved every run, done once per row through the ledger, checked afterwards, and goes to a
 * person when its outcome is unknown), checks it against the same rules as XO's own contracts, and a manager reviews it before
 * anything may use it. Its id carries the application's name (`records.loyalty_hub_points.award`), so it can never stand in for
 * one of XO's contracts or another application's. An application's own contract never moves money: payments map onto XO's
 * payment contracts, which have authority ceilings.
 */
import { CATALOGUE } from './catalogue.js';
import { contractProblems } from './validate.js';
import { FAMILIES, ROLES, type CapabilityContract, type ContractField, type Family, type Role, type ValueType } from './types.js';

export interface AppContractField {
  readonly name: string;
  readonly type: ValueType;
  readonly role?: Role;
  /** Inputs are required unless they say otherwise; outputs are optional unless they say otherwise. */
  readonly required?: boolean;
  readonly description: string;
  /** A flag output: the words that say yes and no in a goal. */
  readonly says?: { readonly yes: readonly string[]; readonly no: readonly string[] };
}

/** How a manifest declares a contract of its own. */
export interface AppContractDeclaration {
  /** Its name in the manifest, lower case (`award_points`); an operation names it as `own:award_points`. */
  readonly name: string;
  /** Which of XO's families it belongs to (never `data` or `orchestration`, which are XO's own work). */
  readonly family: Family;
  /** What it acts on, in the application's own word (`points`), and what it does (`award`). */
  readonly object: string;
  readonly verb: string;
  readonly title: string;
  /** Verbs and objects a goal would use for it. */
  readonly verbs: readonly string[];
  readonly objects: readonly string[];
  /** `false` for a read; `write` for a change that can be changed again; `irreversible` for one that cannot. */
  readonly changes: false | 'write' | 'irreversible';
  readonly inputs: readonly AppContractField[];
  readonly outputs: readonly AppContractField[];
  /** A change: how XO checks it happened. `using` names one of its own contracts (`own:<name>`) or one of XO's. */
  readonly verification?:
    | { readonly kind: 'receipt'; readonly field: string }
    | { readonly kind: 'read_back'; readonly using: string; readonly compare: readonly string[]; readonly receipt?: string };
  /** A `write`: the contract (`own:<name>` or one of XO's) that undoes it; without one it can only be changed again. */
  readonly undo?: string;
  /** A change: what is true afterwards, in words. */
  readonly postcondition?: string;
}

export const MAX_APP_CONTRACTS = 20;
const NAME = /^[a-z][a-z0-9_]{0,39}$/;
const WORD = /^[a-z][a-z_]{0,29}$/;
const OWN = /^own:([a-z][a-z0-9_]{0,39})$/;

/** The application's name as a contract id carries it: lower-case letters and underscores (`Loyalty Hub 2` → `loyalty_hub`). */
export function applicationSlug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30)
    .replace(/_+$/, '');
  return s === '' ? 'app' : s;
}

/** The id XO gives an application's own contract: `<family>.<application>_<object>.<verb>`. */
export const ownContractId = (slug: string, d: Pick<AppContractDeclaration, 'family' | 'object' | 'verb'>): string =>
  `${d.family}.${slug}_${d.object}.${d.verb}`;

const READ_FAILURE = {
  retryable: ['timeout_before_send', 'rate_limited', 'unavailable'] as const,
  maxAttempts: 3,
  onUnknown: 'escalate' as const,
};
const WRITE_FAILURE = { retryable: ['timeout_before_send', 'rate_limited'] as const, maxAttempts: 2, onUnknown: 'escalate' as const };
const EFFECT_FAILURE = { retryable: ['rate_limited'] as const, maxAttempts: 1, onUnknown: 'escalate' as const };

/**
 * Builds an application's own contracts with XO's rules, and says what is wrong with each. A contract with a problem is not built.
 * `own:<name>` references (verification, undo) resolve to the application's other contracts.
 */
export function applicationContracts(
  app: { readonly name: string; readonly slug?: string },
  decls: readonly AppContractDeclaration[],
): {
  readonly contracts: readonly CapabilityContract[];
  readonly problems: readonly { readonly name: string; readonly problem: string }[];
} {
  const slug = app.slug ?? applicationSlug(app.name);
  const problems: { name: string; problem: string }[] = [];
  const say = (name: string, problem: string) => problems.push({ name, problem });
  if (decls.length > MAX_APP_CONTRACTS) say('', `an application defines at most ${MAX_APP_CONTRACTS} contracts of its own`);
  const byName = new Map<string, AppContractDeclaration>();
  for (const d of decls.slice(0, MAX_APP_CONTRACTS)) {
    if (!NAME.test(d.name ?? '')) say(String(d.name), 'its name uses lower-case letters, digits and underscores');
    else if (byName.has(d.name)) say(d.name, 'it is defined twice');
    else byName.set(d.name, d);
  }
  const idOf = (ref: string): string | undefined => {
    const m = OWN.exec(ref);
    if (m === null) return CATALOGUE.some((c) => c.id === ref) ? ref : undefined;
    const d = byName.get(m[1]!);
    return d !== undefined && WORD.test(d.object ?? '') && WORD.test(d.verb ?? '') && FAMILIES.includes(d.family)
      ? ownContractId(slug, d)
      : undefined;
  };
  const built: CapabilityContract[] = [];
  for (const d of byName.values()) {
    const own: string[] = [];
    if (!FAMILIES.includes(d.family) || d.family === 'data' || d.family === 'orchestration')
      own.push(`“${String(d.family)}” is not a family an application's contract belongs to`);
    if (!WORD.test(d.object ?? '')) own.push('its object is one lower-case word (letters and underscores)');
    if (!WORD.test(d.verb ?? '')) own.push('its verb is one lower-case word (letters and underscores)');
    if (typeof d.title !== 'string' || d.title.trim() === '' || d.title.length > 120) own.push('its title is text of up to 120 characters');
    const words = (v: unknown) =>
      Array.isArray(v) && v.length > 0 && v.length <= 12 && v.every((w) => typeof w === 'string' && w.trim() !== '' && w.length <= 40);
    if (!words(d.verbs)) own.push('it names 1 to 12 verbs a goal would use');
    if (!words(d.objects)) own.push('it names 1 to 12 objects a goal would use');
    if (d.changes !== false && d.changes !== 'write' && d.changes !== 'irreversible')
      own.push('"changes" is false, "write" or "irreversible"');
    const fieldsOk = (fs: unknown, what: string): fs is readonly AppContractField[] => {
      if (!Array.isArray(fs) || fs.length > 30) {
        own.push(`its ${what} are a list of at most 30`);
        return false;
      }
      for (const f of fs as AppContractField[]) {
        if (typeof f?.name !== 'string' || f.name.trim() === '' || f.name.length > 60) own.push(`a field of its ${what} has no name`);
        if (!['string', 'number', 'boolean', 'date', 'file'].includes(f?.type)) own.push(`“${String(f?.name)}” has no type XO knows`);
        if (f?.role !== undefined && !ROLES.includes(f.role)) own.push(`“${f.name}” has the unknown role “${String(f.role)}”`);
        if (typeof f?.description !== 'string' || f.description.length > 200) own.push(`“${String(f?.name)}” needs a description`);
      }
      return true;
    };
    const inputsOk = fieldsOk(d.inputs, 'inputs');
    const outputsOk = fieldsOk(d.outputs, 'outputs');
    if (d.changes !== false && inputsOk && d.inputs.some((i) => i.role === 'money'))
      own.push("an application's own contract does not move money: map a payment onto XO's payment contracts, which have limits");
    if (d.changes === false && (d.verification !== undefined || d.undo !== undefined)) own.push('a read is not verified or undone');
    if (d.changes !== false && d.verification === undefined)
      own.push('a change says how XO checks it happened (a receipt, or reading it back)');
    if (d.changes === 'irreversible' && d.undo !== undefined) own.push('what cannot be taken back has no undo');
    if (d.verification !== undefined && d.verification?.kind !== 'receipt' && d.verification?.kind !== 'read_back')
      own.push('its verification is { "kind": "receipt", "field" } or { "kind": "read_back", "using", "compare" }');
    if (
      d.verification?.kind === 'read_back' &&
      (!Array.isArray(d.verification.compare) || d.verification.compare.some((k) => typeof k !== 'string'))
    )
      own.push('a read-back says which inputs it compares');
    const using = d.verification?.kind === 'read_back' ? idOf(d.verification.using) : undefined;
    if (d.verification?.kind === 'read_back' && using === undefined)
      own.push(`it is read back with “${d.verification.using}”, which is neither one of its own contracts nor one of XO's`);
    const undo = d.undo !== undefined ? idOf(d.undo) : undefined;
    if (d.undo !== undefined && undo === undefined)
      own.push(`it is undone with “${d.undo}”, which is neither one of its own contracts nor one of XO's`);
    if (own.length > 0 || !inputsOk || !outputsOk) {
      for (const p of own) say(d.name, p);
      continue;
    }
    const field = (f: AppContractField, input: boolean): ContractField => ({
      name: f.name.trim(),
      type: f.type,
      ...(f.role !== undefined ? { role: f.role } : {}),
      required: f.required ?? input,
      description: f.description,
      ...(f.says !== undefined ? { says: f.says } : {}),
    });
    const base = {
      id: ownContractId(slug, d),
      version: 1 as const,
      family: d.family,
      title: d.title.trim(),
      verbs: d.verbs.map((v) => v.trim().toLowerCase()),
      objects: d.objects.map((v) => v.trim().toLowerCase()),
      inputs: d.inputs.map((f) => field(f, true)),
      outputs: d.outputs.map((f) => field(f, false)),
      preconditions: [],
      permission: `${d.family}.${d.changes === false ? 'read' : 'write'}`,
      evidence:
        d.changes === false
          ? ['what was asked', 'what came back, by count']
          : ['what was asked, by fingerprint', 'the system’s answer (status and identifier)', 'the check afterwards'],
    };
    const v = d.verification;
    built.push(
      d.changes === false
        ? {
            ...base,
            postconditions: ['nothing changed anywhere'],
            sideEffect: 'none',
            reversibility: { kind: 'none' },
            idempotency: 'natural',
            approval: 'never',
            failure: { ...READ_FAILURE, retryable: [...READ_FAILURE.retryable] },
            verification: { kind: 'none', why: 'a read changes nothing; what it returned is kept with the run' },
          }
        : {
            ...base,
            postconditions: [d.postcondition?.trim() || `${d.title.trim()}, in ${app.name}`],
            sideEffect: d.changes,
            reversibility:
              d.changes === 'irreversible'
                ? { kind: 'irreversible' }
                : undo !== undefined
                  ? { kind: 'reversible', by: undo }
                  : { kind: 'changeable' },
            idempotency: 'ledger+key',
            approval: 'per_run',
            failure:
              d.changes === 'irreversible'
                ? { ...EFFECT_FAILURE, retryable: [...EFFECT_FAILURE.retryable] }
                : { ...WRITE_FAILURE, retryable: [...WRITE_FAILURE.retryable] },
            verification:
              v!.kind === 'receipt'
                ? { kind: 'receipt', field: v!.field }
                : { kind: 'read_back', using: using!, compare: v!.compare, ...(v!.receipt !== undefined ? { receipt: v!.receipt } : {}) },
          },
    );
  }
  // XO's own rules, against everything they may name: XO's catalogue and the application's other contracts
  const all = [...CATALOGUE, ...built];
  const ok: CapabilityContract[] = [];
  for (const c of built) {
    const name = [...byName.values()].find((d) => ownContractId(slug, d) === c.id)!.name;
    const found = contractProblems(c, all).filter((p) => !/no provider/.test(p));
    if (CATALOGUE.some((x) => x.id === c.id)) found.push('its id is one of XO’s own contracts');
    for (const p of found) say(name, p);
    if (found.length === 0) ok.push(c);
  }
  return { contracts: ok, problems };
}
