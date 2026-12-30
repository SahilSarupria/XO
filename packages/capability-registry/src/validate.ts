/**
 * ADR 0092 — the rules a contract and the registry must keep. A contract that could do harm without a person seeing it first, or
 * do the same thing twice, or fail without anyone knowing, is refused here, so nothing downstream has to trust it.
 */
import { CATALOGUE } from './catalogue.js';
import { PROVIDERS } from './providers.js';
import { FAMILIES, ROLES, type CapabilityContract, type Provider } from './types.js';

export interface ContractProblem {
  readonly id: string;
  readonly problem: string;
}

const ID = /^[a-z]+\.[a-z_]+\.[a-z_]+$/;

export function contractProblems(c: CapabilityContract, all: readonly CapabilityContract[] = CATALOGUE): string[] {
  const out: string[] = [];
  if (!ID.test(c.id)) out.push('its id is not <family>.<object>.<verb>');
  else if (c.id.split('.')[0] !== c.family) out.push('its id does not start with its family');
  if (!FAMILIES.includes(c.family)) out.push(`“${c.family}” is not a family`);
  if (c.verbs.length === 0) out.push('it names no verb a goal would use');
  if (c.title.trim() === '') out.push('it has no title');
  const names = new Set<string>();
  for (const field of [...c.inputs, ...c.outputs]) {
    if (field.role !== undefined && !ROLES.includes(field.role)) out.push(`“${field.name}” has the unknown role “${field.role}”`);
    if (field.says !== undefined && field.role !== 'flag') out.push(`“${field.name}” has yes/no words but is not a flag`);
  }
  for (const field of c.inputs) {
    if (names.has(field.name)) out.push(`the input “${field.name}” is declared twice`);
    names.add(field.name);
  }
  for (const p of c.preconditions)
    if (!c.inputs.some((i) => i.name === p.input)) out.push(`a precondition checks “${p.input}”, which is not an input`);
  if (c.sideEffect === 'none') {
    if (c.reversibility.kind !== 'none') out.push('a read cannot be reversible or irreversible');
    if (c.idempotency !== 'natural') out.push('a read is naturally idempotent');
  } else {
    // anything that changes something is done once per row, checked afterwards, and fails loudly
    if (c.idempotency === 'natural') out.push('a change needs XO’s ledger so it is never done twice');
    if (c.verification.kind === 'none') out.push('a change needs a way to check it happened');
    if (c.failure.onUnknown !== 'escalate') out.push('an unknown outcome must go to a person');
    if (c.postconditions.length === 0) out.push('a change must say what is true afterwards');
    if (c.reversibility.kind === 'none') out.push('a change must say whether it can be undone');
  }
  if (c.sideEffect === 'irreversible') {
    if (c.reversibility.kind !== 'irreversible') out.push('an irreversible effect cannot be reversible');
    // only a refusal that proves nothing happened (the provider said slow down) may be tried again
    if (c.failure.retryable.some((r) => r !== 'rate_limited'))
      out.push('an irreversible effect is tried again only when the provider refused it outright');
  }
  // what leaves the workspace or changes another system is approved, except the workspace's own alerts to its own people
  if (c.sideEffect !== 'none' && c.approval !== 'per_run' && c.id !== 'communication.alert.send')
    out.push('a change to the outside world is approved by a person every run');
  if (c.reversibility.kind === 'reversible') {
    const by = c.reversibility.by;
    const undo = all.find((x) => x.id === by);
    if (undo === undefined) out.push(`it is undone by “${by}”, which is not in the catalogue`);
    else if (undo.sideEffect === 'none') out.push(`it is undone by “${by}”, which changes nothing`);
  }
  if (c.verification.kind === 'read_back') {
    const using = all.find((x) => x.id === (c.verification.kind === 'read_back' ? c.verification.using : ''));
    if (using === undefined) out.push(`it is checked with “${c.verification.using}”, which is not in the catalogue`);
    else if (using.sideEffect !== 'none') out.push('a read-back must itself be a read');
    for (const k of c.verification.compare)
      if (!c.inputs.some((i) => i.name === k)) out.push(`the read-back compares “${k}”, which is not an input`);
    const receipt = c.verification.receipt;
    if (receipt !== undefined && !c.outputs.some((o) => o.name === receipt)) out.push(`its receipt “${receipt}” is not an output`);
  }
  if (c.verification.kind === 'receipt') {
    const field = c.verification.field;
    if (!c.outputs.some((o) => o.name === field)) out.push(`its receipt “${field}” is not an output`);
  }
  if (c.moneyInput !== undefined) {
    const m = c.inputs.find((i) => i.name === c.moneyInput);
    if (m === undefined || m.role !== 'money') out.push('the money it moves must be a money input');
    if (c.sideEffect !== 'irreversible') out.push('moving money is irreversible');
  }
  return out;
}

export function providerProblems(p: Provider, all: readonly CapabilityContract[] = CATALOGUE): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of p.bindings) {
    if (!all.some((c) => c.id === x.capability)) out.push(`it implements “${x.capability}”, which is not in the catalogue`);
    if (seen.has(x.capability)) out.push(`it binds “${x.capability}” twice`);
    seen.add(x.capability);
    if (x.status === 'planned' && x.evidence !== 'none') out.push(`“${x.capability}” is planned, so nothing proves it yet`);
  }
  if (p.via === 'vendor' && p.bindings.some((x) => x.status === 'implemented'))
    out.push('a named vendor’s capability is implemented only with an adapter (via is not vendor then)');
  return out;
}

/**
 * Every problem in the catalogue and the providers; empty when the registry keeps its rules. ADR 0093: with an installed
 * package's contracts and provider, the same rules hold for them, against the whole list.
 */
export function registryProblems(
  extra: { readonly contracts?: readonly CapabilityContract[]; readonly providers?: readonly Provider[] } = {},
): ContractProblem[] {
  const all = [...CATALOGUE, ...(extra.contracts ?? [])];
  const providers = [...PROVIDERS, ...(extra.providers ?? [])];
  const ids = new Set<string>();
  const out: ContractProblem[] = [];
  for (const c of all) {
    if (ids.has(c.id)) out.push({ id: c.id, problem: 'declared twice' });
    ids.add(c.id);
    for (const p of contractProblems(c, all)) out.push({ id: c.id, problem: p });
  }
  const pids = new Set<string>();
  for (const p of providers) {
    if (pids.has(p.id)) out.push({ id: p.id, problem: 'provider declared twice' });
    pids.add(p.id);
    for (const x of providerProblems(p, all)) out.push({ id: p.id, problem: x });
  }
  for (const c of all)
    if (!providers.some((p) => p.bindings.some((x) => x.capability === c.id)))
      out.push({ id: c.id, problem: 'no provider implements or plans it' });
  return out;
}
