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
  /** C11: a database's operation: the statement it runs. */
  readonly statement?: string;
  readonly checked?: { readonly by: string; readonly at: string; readonly how: string };
}
export interface IntegrationView {
  readonly integrationId: string;
  readonly name: string;
  readonly system: string;
  readonly host: string;
  /** C11: the business's own database (its engine, and the host and database or the file's name). */
  readonly database?: { readonly engine: 'postgres' | 'sqlite'; readonly where: string };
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
    ...(o['database'] !== undefined
      ? ((d) => ({
          database: {
            engine: d['engine'] === 'postgres' ? ('postgres' as const) : ('sqlite' as const),
            where: str(d['where'], `${at}.database.where`),
          },
        }))(obj(o['database'], `${at}.database`))
      : {}),
    operations: arr(o['operations'] ?? [], `${at}.operations`).map((y, j) => {
      const p = obj(y, `${at}.operations[${j}]`);
      const v = p['verified'] !== undefined ? obj(p['verified'], 'verified') : undefined;
      return {
        operationId: str(p['operationId'], 'operationId'),
        capability: str(p['capability'], 'capability'),
        label: str(p['label'], 'label'),
        method: str(p['method'], 'method'),
        path: str(p['path'], 'path'),
        ...(p['statement'] !== undefined ? { statement: str(obj(p['statement'], 'statement')['sql'], 'statement.sql') } : {}),
        ...(v !== undefined ? { checked: { by: str(v['by'], 'by'), at: str(v['at'], 'at'), how: str(v['how'], 'how') } } : {}),
      };
    }),
  };
}

/** C11: what a database change would do with the sample, run and rolled back. */
export interface CheckPreview {
  readonly ok: boolean;
  readonly words: string;
  readonly rows?: number;
  readonly returned?: Readonly<Record<string, unknown>>;
}

/** The answer to checking an operation: checked, or (for a change) the exact request to confirm by its digest. */
export type CheckOutcome =
  | { readonly verified: true; readonly outputs?: Readonly<Record<string, string>> }
  | { readonly verified: false; readonly digest: string; readonly request: string; readonly why: string; readonly preview?: CheckPreview };

export function parseCheck(v: unknown): CheckOutcome {
  const b = obj(v, 'body');
  if (b['verified'] === true) {
    const r = b['result'] !== undefined ? obj(b['result'], 'result') : undefined;
    const outputs = r !== undefined && r['outputs'] !== undefined ? (obj(r['outputs'], 'outputs') as Record<string, string>) : undefined;
    return { verified: true, ...(outputs !== undefined ? { outputs } : {}) };
  }
  const pv = b['preview'] !== undefined ? obj(b['preview'], 'preview') : undefined;
  const req = b['request'] !== undefined ? obj(b['request'], 'request') : {};
  const body = req['body'] !== undefined && typeof req['body'] === 'object' ? obj(req['body'], 'request.body') : undefined;
  return {
    verified: false,
    digest: str(b['digest'], 'digest'),
    // C11: a database's request reads as its statement and the values bound to it
    request:
      body !== undefined && typeof body['statement'] === 'string'
        ? `${body['statement']}\n\nvalues: ${JSON.stringify(body['values'] ?? [])}`
        : JSON.stringify(b['request'] ?? {}, null, 2),
    why: str(b['why'] ?? '', 'why'),
    ...(pv !== undefined
      ? {
          preview: {
            ok: pv['ok'] === true,
            words: str(pv['words'] ?? '', 'preview.words'),
            ...(typeof pv['rows'] === 'number' ? { rows: pv['rows'] } : {}),
            ...(pv['returned'] !== undefined ? { returned: obj(pv['returned'], 'preview.returned') } : {}),
          },
        }
      : {}),
  };
}

// ------------------------------------------------------------------ C4: connector recipes
export interface RecipeOptionView {
  readonly name: string;
  readonly label: string;
  readonly pattern: string;
  readonly example: string;
  readonly default?: string;
  readonly choices?: readonly string[];
  readonly optional?: boolean;
  readonly help?: string;
}
export interface RecipeOperationView {
  readonly label: string;
  readonly capability: string;
  readonly does: string;
  readonly changes: boolean;
  readonly movesMoney?: boolean;
  readonly needs?: readonly string[];
  readonly note?: string;
}
export interface RecipeView {
  readonly id: string;
  readonly name: string;
  readonly system: string;
  readonly docs: string;
  readonly connect: readonly string[];
  readonly local?: boolean;
  /** What each credential is called on the system's side; only those named are asked for. */
  readonly credentials: Readonly<Partial<Record<'username' | 'key' | 'clientId' | 'refreshToken', string>>>;
  readonly options: readonly RecipeOptionView[];
  readonly operations: readonly RecipeOperationView[];
  readonly connected: boolean;
}
export interface RecipeList {
  readonly recipes: readonly RecipeView[];
  /** Whether this XO may reach addresses on a private network (an office computer running Tally, say). */
  readonly privateAddresses: boolean;
}

const optStrList = (v: unknown, at: string): readonly string[] | undefined =>
  v === undefined ? undefined : arr(v, at).map((x, i) => str(x, `${at}[${i}]`));

export function parseRecipes(v: unknown): RecipeList {
  const b = obj(v, 'body');
  return {
    privateAddresses: b['privateAddresses'] === true,
    recipes: arr(b['recipes'] ?? [], 'recipes').map((x, i) => {
      const at = `recipes[${i}]`;
      const o = obj(x, at);
      const creds = obj(o['credentials'] ?? {}, `${at}.credentials`);
      return {
        id: str(o['id'], `${at}.id`),
        name: str(o['name'], `${at}.name`),
        system: str(o['system'], `${at}.system`),
        docs: str(o['docs'], `${at}.docs`),
        connect: arr(o['connect'] ?? [], `${at}.connect`).map((s, j) => str(s, `${at}.connect[${j}]`)),
        ...(o['local'] === true ? { local: true } : {}),
        credentials: Object.fromEntries(
          (['username', 'key', 'clientId', 'refreshToken'] as const).flatMap((k) =>
            typeof creds[k] === 'string' ? [[k, creds[k] as string]] : [],
          ),
        ),
        options: arr(o['options'] ?? [], `${at}.options`).map((y, j) => {
          const p = obj(y, `${at}.options[${j}]`);
          const choices = optStrList(p['choices'], `${at}.options[${j}].choices`);
          return {
            name: str(p['name'], 'name'),
            label: str(p['label'], 'label'),
            pattern: str(p['pattern'], 'pattern'),
            example: str(p['example'], 'example'),
            ...(typeof p['default'] === 'string' ? { default: p['default'] } : {}),
            ...(choices !== undefined ? { choices } : {}),
            ...(p['optional'] === true ? { optional: true } : {}),
            ...(typeof p['help'] === 'string' ? { help: p['help'] } : {}),
          };
        }),
        operations: arr(o['operations'] ?? [], `${at}.operations`).map((y, j) => {
          const p = obj(y, `${at}.operations[${j}]`);
          const needs = optStrList(p['needs'], `${at}.operations[${j}].needs`);
          return {
            label: str(p['label'], 'label'),
            capability: str(p['capability'], 'capability'),
            does: str(p['does'], 'does'),
            changes: p['changes'] === true,
            ...(p['movesMoney'] === true ? { movesMoney: true } : {}),
            ...(needs !== undefined ? { needs } : {}),
            ...(typeof p['note'] === 'string' ? { note: p['note'] } : {}),
          };
        }),
        connected: o['connected'] === true,
      };
    }),
  };
}

export interface RecipeConnected {
  readonly integration: IntegrationView;
  readonly added: number;
  readonly skipped: readonly { readonly label: string; readonly why: string }[];
}
export function parseRecipeConnected(v: unknown): RecipeConnected {
  const b = obj(v, 'body');
  return {
    integration: parseIntegration(b['integration']),
    added: arr(b['operations'] ?? [], 'operations').length,
    skipped: arr(b['skipped'] ?? [], 'skipped').map((x, i) => {
      const s = obj(x, `skipped[${i}]`);
      return { label: str(s['label'], 'label'), why: str(s['why'], 'why') };
    }),
  };
}

// ---- C10: an OpenAPI document read into proposals

export interface OpenApiOperationView {
  /** `GET /contacts/{id}`: what a manager takes. */
  readonly key: string;
  readonly summary: string;
  /** Whether XO can declare it as it is (a contract fits and every input it needs is mapped). */
  readonly takeable: boolean;
  readonly contract?: string;
  readonly why: string;
  readonly missing: readonly string[];
}

export interface OpenApiProposalsView {
  readonly title: string;
  readonly url: string;
  readonly auth: 'bearer' | 'header' | 'oauth2' | 'none';
  readonly header?: string;
  readonly tokenUrl?: string;
  readonly operations: readonly OpenApiOperationView[];
}

const AUTHS = ['bearer', 'header', 'oauth2', 'none'] as const;

export function parseOpenApiProposals(v: unknown): OpenApiProposalsView {
  const p = obj(obj(v, 'body')['proposals'], 'proposals');
  const auth = str(p['auth'], 'proposals.auth') as OpenApiProposalsView['auth'];
  return {
    title: str(p['title'], 'proposals.title'),
    url: str(p['url'], 'proposals.url'),
    auth: AUTHS.includes(auth) ? auth : 'none',
    ...(typeof p['header'] === 'string' ? { header: p['header'] } : {}),
    ...(typeof p['tokenUrl'] === 'string' ? { tokenUrl: p['tokenUrl'] } : {}),
    operations: arr(p['operations'], 'proposals.operations').map((x, i) => {
      const o = obj(x, `proposals.operations[${i}]`);
      const c = o['contract'] === undefined ? undefined : obj(o['contract'], `proposals.operations[${i}].contract`);
      return {
        key: str(o['key'], `proposals.operations[${i}].key`),
        summary: typeof o['summary'] === 'string' ? o['summary'] : '',
        takeable: o['proposed'] !== undefined && o['proposed'] !== null,
        ...(c !== undefined ? { contract: str(c['title'], `proposals.operations[${i}].contract.title`) } : {}),
        why: str(o['why'], `proposals.operations[${i}].why`),
        missing: arr(o['missing'] ?? [], `proposals.operations[${i}].missing`).map((m, j) =>
          str(m, `proposals.operations[${i}].missing[${j}]`),
        ),
      };
    }),
  };
}
