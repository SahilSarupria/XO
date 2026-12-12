/**
 * ADR 0092 — what Studio reads about the capabilities XO has for a workspace and the integrations a manager declared. Only what
 * the screen shows is read; an integration's address and key are never sent to Studio.
 */
import { arr, obj, str } from './wire';

export type CapabilityState = 'authorized' | 'unverified' | 'available' | 'unavailable';
const STATES: readonly CapabilityState[] = ['authorized', 'unverified', 'available', 'unavailable'];

export interface CapabilityView {
  readonly id: string;
  readonly family: string;
  readonly title: string;
  readonly state: CapabilityState;
  readonly sideEffect: 'none' | 'write' | 'irreversible';
  readonly approval: 'never' | 'per_run';
  readonly inputs: readonly { readonly name: string; readonly required: boolean }[];
  readonly outputs: readonly string[];
  /** The best way it could be done here, and why it is in its state. */
  readonly best?: { readonly providerName: string; readonly why: string };
}
export interface CapabilitiesView {
  readonly capabilities: readonly CapabilityView[];
  readonly counts: Readonly<Record<CapabilityState, number>>;
}

const state = (v: unknown): CapabilityState => (STATES.includes(v as CapabilityState) ? (v as CapabilityState) : 'unavailable');

export function parseCapabilities(v: unknown): CapabilitiesView {
  const b = obj(v, 'body');
  const capabilities = arr(b['capabilities'] ?? [], 'capabilities').map((x, i): CapabilityView => {
    const c = obj(x, `capabilities[${i}]`);
    const means = arr(c['means'] ?? [], 'means');
    const best = means.length > 0 ? obj(means[0], 'means[0]') : undefined;
    const se = c['sideEffect'];
    return {
      id: str(c['id'], 'id'),
      family: str(c['family'], 'family'),
      title: str(c['title'], 'title'),
      state: state(c['state']),
      sideEffect: se === 'write' || se === 'irreversible' ? se : 'none',
      approval: c['approval'] === 'per_run' ? 'per_run' : 'never',
      inputs: arr(c['inputs'] ?? [], 'inputs').map((f, j) => {
        const o = obj(f, `inputs[${j}]`);
        return { name: str(o['name'], 'inputs.name'), required: o['required'] === true };
      }),
      outputs: arr(c['outputs'] ?? [], 'outputs').map((f, j) => str(obj(f, `outputs[${j}]`)['name'], 'outputs.name')),
      ...(best !== undefined ? { best: { providerName: str(best['providerName'], 'providerName'), why: str(best['why'], 'why') } } : {}),
    };
  });
  const counts = obj(b['counts'] ?? {}, 'counts');
  const n = (k: string) => (typeof counts[k] === 'number' ? (counts[k] as number) : capabilities.filter((c) => c.state === k).length);
  return {
    capabilities,
    counts: { authorized: n('authorized'), unverified: n('unverified'), available: n('available'), unavailable: n('unavailable') },
  };
}

export interface IntegrationOperationView {
  readonly operationId: string;
  readonly capability: string;
  readonly label: string;
  readonly method: string;
  readonly path: string;
  readonly checked?: { readonly by: string; readonly at: string; readonly how: string };
}
export interface IntegrationView {
  readonly integrationId: string;
  readonly name: string;
  readonly system: string;
  readonly host: string;
  readonly operations: readonly IntegrationOperationView[];
}

export function parseIntegrations(v: unknown): IntegrationView[] {
  return arr(obj(v, 'body')['integrations'] ?? [], 'integrations').map((x, i) => parseIntegration(x, `integrations[${i}]`));
}

export function parseIntegration(x: unknown, at = 'integration'): IntegrationView {
  const o = obj(x, at);
  return {
    integrationId: str(o['integrationId'], `${at}.integrationId`),
    name: str(o['name'], `${at}.name`),
    system: str(o['system'], `${at}.system`),
    host: str(o['host'], `${at}.host`),
    operations: arr(o['operations'] ?? [], `${at}.operations`).map((y, j) => {
      const p = obj(y, `${at}.operations[${j}]`);
      const v = p['verified'] !== undefined ? obj(p['verified'], 'verified') : undefined;
      return {
        operationId: str(p['operationId'], 'operationId'),
        capability: str(p['capability'], 'capability'),
        label: str(p['label'], 'label'),
        method: str(p['method'], 'method'),
        path: str(p['path'], 'path'),
        ...(v !== undefined ? { checked: { by: str(v['by'], 'by'), at: str(v['at'], 'at'), how: str(v['how'], 'how') } } : {}),
      };
    }),
  };
}

/** The answer to checking an operation: checked, or (for a change) the exact request to confirm by its digest. */
export type CheckOutcome =
  | { readonly verified: true; readonly outputs?: Readonly<Record<string, string>> }
  | { readonly verified: false; readonly digest: string; readonly request: string; readonly why: string };

export function parseCheck(v: unknown): CheckOutcome {
  const b = obj(v, 'body');
  if (b['verified'] === true) {
    const r = b['result'] !== undefined ? obj(b['result'], 'result') : undefined;
    const outputs = r !== undefined && r['outputs'] !== undefined ? (obj(r['outputs'], 'outputs') as Record<string, string>) : undefined;
    return { verified: true, ...(outputs !== undefined ? { outputs } : {}) };
  }
  return {
    verified: false,
    digest: str(b['digest'], 'digest'),
    request: JSON.stringify(b['request'] ?? {}, null, 2),
    why: str(b['why'] ?? '', 'why'),
  };
}
