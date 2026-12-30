/**
 * @xo/app-sdk — for an application that plugs into XO (ADR 0093, ADR 0094).
 *
 * 1. Describe the application: publish an `xo.application/1` manifest at `<your API address>/.well-known/xo-application.json`.
 *    `checkManifest` says, before XO does, what XO would refuse: each operation must name one of XO's capability contracts, a read
 *    is a GET and a change is not, every required input of the contract must be sent, and money needs its limits. XO checks the
 *    same again when the application is attached; nothing here is trusted by XO.
 * 2. Use XO: `XoAppClient` calls the app-facing API with the key XO gave the application when a manager attached it.
 *
 * What XO does with the manifest is in docs/adr/0093: operations arrive NOT checked, a manager checks each one, and a changed
 * manifest is proposed to a manager as an upgrade, never applied on its own.
 *
 * C9: an application may define contracts of its own (`contracts`) for what none of XO's contracts says, and map operations to them
 * with `"capability": "own:<name>"`. XO builds each with its own rules (a change is approved every run, done once per row, checked
 * afterwards, and never moves money), under an id carrying the application's name, and a manager reviews each before anything uses
 * it. `checkManifest` says what XO would refuse in them too. The same checks, and a client, exist for Python, Java and Go
 * (sdks/app), each tested against the same cases (sdks/app/conformance).
 */
import {
  applicationContracts,
  applicationSlug,
  CATALOGUE,
  contractById,
  ownContractId,
  type AppContractDeclaration,
  type CapabilityContract,
  type Role,
} from '@xo/capability-registry';

export type { AppContractDeclaration, AppContractField } from '@xo/capability-registry';

export const MANIFEST_PATH = '/.well-known/xo-application.json';
export const MANIFEST_FORMAT = 'xo.application/1';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApplicationManifest {
  readonly format: typeof MANIFEST_FORMAT;
  readonly name: string;
  /** A semantic version; XO proposes an upgrade when it changes. */
  readonly version: string;
  /** The kind of system: crm, accounting, payments, documents, messaging, signing, storage, webhook, chat or any. */
  readonly system: string;
  readonly description?: string;
  /** What the application keeps, with each field's role; XO maps an entity onto the business's own list. */
  readonly entities?: readonly {
    readonly name: string;
    readonly plural?: string;
    /** The field that tells one record from another; an event's `data` carrying it focuses a run on that record. */
    readonly key?: string;
    readonly fields: readonly { readonly name: string; readonly role: Role }[];
  }[];
  /** C9: contracts it defines itself, for what none of XO's contracts says; each is reviewed by a manager before anything uses it. */
  readonly contracts?: readonly AppContractDeclaration[];
  /** What it can do, each as one of XO's capability contracts with its exact request (paths relative to the API address). */
  readonly operations: readonly {
    readonly id: string;
    /** One of XO's contracts (`records.record.create`), or one of its own (`own:award_points`). */
    readonly capability: string;
    readonly label: string;
    readonly method: Method;
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    readonly body?: Readonly<Record<string, string>>;
    readonly bodyFormat?: 'json' | 'form';
    /** Contract output name → JSON pointer into the answer (or `status`). */
    readonly outputs: Readonly<Record<string, string>>;
    readonly maxAmount?: number;
    readonly maxRunTotal?: number;
  }[];
  /** What it tells XO; a workflow a manager subscribes to an event starts when the application sends it. */
  readonly events?: readonly { readonly name: string; readonly entity?: string; readonly description?: string }[];
}

/** Permissions of what XO does itself, never another system's. */
const XO_OWN: readonly string[] = ['workspace.read', 'workspace.write', 'workspace.author', 'model.use', 'workspace.review'];

/** `{name}` or `{name|escape}`, as XO reads them. */
const TEMPLATE = /\{([^{}]{1,60})\}/g;
const nameIn = (inner: string): string => (inner.lastIndexOf('|') < 0 ? inner : inner.slice(0, inner.lastIndexOf('|')));

/**
 * What XO would refuse in a manifest, each said in words; empty when it would accept it. A check of the shape and of each
 * operation against its contract: it cannot tell whether the application's API really answers as declared (a manager checks that).
 */
export function checkManifest(m: ApplicationManifest): string[] {
  const out: string[] = [];
  if (m.format !== MANIFEST_FORMAT) out.push(`"format" is "${MANIFEST_FORMAT}"`);
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/.test(m.name ?? ''))
    out.push('"name" uses letters, digits, spaces, dots, dashes and underscores');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]{1,30})?$/.test(m.version ?? '')) out.push('"version" is a semantic version (2.1.0)');
  // C9: its own contracts, built with XO's rules (the very code XO runs when the application is attached)
  const slug = applicationSlug(m.name ?? '');
  const decls = m.contracts ?? [];
  if (!Array.isArray(decls) || decls.length > 20) out.push('"contracts" is a list of at most 20');
  const own = applicationContracts({ name: m.name ?? '', slug }, Array.isArray(decls) ? decls : []);
  for (const p of own.problems) out.push(p.name !== '' ? `contract “${p.name}”: ${p.problem}` : p.problem);
  const ownByName = new Map<string, CapabilityContract>();
  for (const d of Array.isArray(decls) ? decls : []) {
    const c = own.contracts.find((x) => x.id === ownContractId(slug, d));
    if (c !== undefined) ownByName.set(d.name, c);
  }
  const ids = new Set<string>();
  for (const o of m.operations ?? []) {
    const at = `operation “${o.id}”`;
    if (!/^[a-z][a-z0-9_.-]{0,59}$/.test(o.id)) out.push(`${at}: its id uses lower-case letters, digits, dots, dashes and underscores`);
    if (ids.has(o.id)) out.push(`${at} is declared twice`);
    ids.add(o.id);
    const ownName = o.capability.startsWith('own:') ? o.capability.slice(4) : undefined;
    const c = ownName !== undefined ? ownByName.get(ownName) : contractById(o.capability);
    if (c === undefined) {
      out.push(
        ownName !== undefined
          ? (decls as readonly AppContractDeclaration[]).some((d) => d.name === ownName)
            ? `${at}: its contract “${ownName}” has problems (above)`
            : `${at}: “${o.capability}” is not one of the manifest's "contracts"`
          : `${at}: “${o.capability}” is not one of XO's capability contracts (${CATALOGUE.length} exist)`,
      );
      continue;
    }
    if (c.family === 'orchestration' || XO_OWN.includes(c.permission)) out.push(`${at}: “${o.capability}” is something XO does itself`);
    if (c.sideEffect === 'none' && o.method !== 'GET') out.push(`${at}: a read is a GET`);
    if (c.sideEffect !== 'none' && o.method === 'GET') out.push(`${at}: a change is not a GET`);
    const sent = new Set(
      [o.path, ...Object.values(o.query ?? {}), ...Object.values(o.body ?? {})].flatMap((t) =>
        [...t.matchAll(TEMPLATE)].map((x) => nameIn(x[1]!)),
      ),
    );
    for (const i of c.inputs)
      if (i.required && !sent.has(i.name)) out.push(`${at}: it never sends “${i.name}”, which ${o.capability} needs`);
    for (const k of sent) if (!c.inputs.some((i) => i.name === k)) out.push(`${at}: “{${k}}” is not an input of ${o.capability}`);
    for (const k of Object.keys(o.outputs ?? {}))
      if (!c.outputs.some((x) => x.name === k)) out.push(`${at}: “${k}” is not an output of ${o.capability}`);
    if (c.moneyInput !== undefined && (o.maxAmount === undefined || o.maxRunTotal === undefined))
      out.push(`${at}: it moves money, so it needs "maxAmount" and "maxRunTotal"`);
    if (c.verification.kind === 'receipt' && (o.outputs ?? {})[c.verification.field] === undefined)
      out.push(`${at}: say where “${c.verification.field}” is in the answer: XO checks it to know the change happened`);
    if (!o.path.startsWith('/')) out.push(`${at}: its path starts with /`);
    else if (/[?#\s\\]|\.\./.test(o.path)) out.push(`${at}: its path holds no query, spaces or ..`);
  }
  const events = new Set<string>();
  for (const e of m.events ?? []) {
    if (!/^[a-z][a-z0-9_.-]{0,79}$/.test(e.name))
      out.push(`event “${e.name}”: its name uses lower-case letters, digits, dots, dashes and underscores`);
    if (events.has(e.name)) out.push(`event “${e.name}” is declared twice`);
    events.add(e.name);
    if (e.entity !== undefined && !(m.entities ?? []).some((x) => x.name === e.entity))
      out.push(`event “${e.name}”: no entity is named “${e.entity}”`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------

export class XoAppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'XoAppError';
  }
}

export interface DecisionResult {
  readonly decision: string;
  readonly package: string;
  readonly version: string;
  readonly decided: boolean;
  /** The decision's answers by name (yes/no for a flag), and "Decided by": the rules that applied, or why there is none. */
  readonly answer: Readonly<Record<string, string>>;
  readonly withheld?: string;
}
export interface Agreement {
  readonly answer: string;
  readonly values: Readonly<Record<string, string>>;
  readonly agree: boolean;
}

/**
 * XO's app-facing API, with the application's own key (`xoapp.…`, shown once when a manager attached the application; a manager
 * can give it a new one). `baseUrl` is XO's API address.
 */
export class XoAppClient {
  private readonly base: string;
  constructor(
    baseUrl: string,
    private readonly key: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!/^xoapp\./.test(key)) throw new Error('that is not a key XO gives an application (it starts with "xoapp.")');
    this.base = baseUrl.replace(/\/+$/, '');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const r = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    let parsed: unknown;
    try {
      parsed = text === '' ? {} : JSON.parse(text);
    } catch {
      throw new XoAppError(r.status, 'XO_BAD_RESPONSE', 'XO answered with something that is not JSON');
    }
    if (!r.ok) {
      const e = (parsed as { error?: { code?: string; message?: string } }).error;
      throw new XoAppError(r.status, e?.code ?? 'XO_ERROR', e?.message ?? `XO answered ${r.status}`);
    }
    return parsed as T;
  }

  /** What XO knows of this application (and, C9, whether a manager accepted each contract it defined), and the decisions it may ask for. */
  me(): Promise<{
    application: {
      name: string;
      version: string;
      events: readonly { name: string }[];
      contracts: readonly {
        name: string;
        capability: string;
        title: string;
        digest: string;
        review: 'proposed' | 'accepted' | 'rejected';
        reviewedAt?: string;
      }[];
      syncEveryMinutes: number;
    };
    decisions: readonly {
      decision: string;
      package: string;
      version: string;
      title: string;
      facts: readonly { name: string; type: string }[];
    }[];
  }> {
    return this.call('GET', '/apps/v1/me');
  }

  /** One decision over the facts given, under the organisation's rules and the deciding XO's safety rules. */
  decide(
    decision: string,
    facts: Readonly<Record<string, string | number | boolean>>,
  ): Promise<DecisionResult & { agreement: readonly Agreement[] }> {
    return this.call('POST', '/apps/v1/decide', { decision, facts });
  }

  /** Several decisions over the same facts, and where their yes/no answers agree (a disagreement is reported, never settled). */
  decideAll(
    decisions: readonly string[],
    facts: Readonly<Record<string, string | number | boolean>>,
  ): Promise<{ results: readonly DecisionResult[]; agreement: readonly Agreement[] }> {
    return this.call('POST', '/apps/v1/decide', { decisions, facts });
  }

  /**
   * An event the manifest declares. `id` makes a retry safe (the same id twice starts nothing more); `data` carrying the event's
   * entity key focuses the run on that record.
   */
  event(
    event: string,
    opts: { readonly id?: string; readonly data?: Readonly<Record<string, string | number | boolean>> } = {},
  ): Promise<{
    accepted: boolean;
    duplicate?: boolean;
    started: readonly { workflowId: string; runId: string; state: string }[];
    skipped: readonly { workflowId: string; why: string }[];
    focus?: string;
  }> {
    return this.call('POST', '/apps/v1/events', {
      event,
      ...(opts.id !== undefined ? { id: opts.id } : {}),
      ...(opts.data !== undefined ? { data: opts.data } : {}),
    });
  }

  /** V4: how decisions XO gave turned out (`confirmed` or `corrected`), by the decision ids XO returned. */
  outcomes(
    outcomes: readonly { readonly decisionId: string; readonly outcome: 'confirmed' | 'corrected' }[],
  ): Promise<{ recorded: number; unknown: readonly string[] }> {
    return this.call('POST', '/apps/v1/outcomes', { outcomes });
  }

  /** Tell XO the manifest changed; XO fetches it and proposes any change to a manager. */
  changed(): Promise<{ changed: boolean; note: string }> {
    return this.call('POST', '/apps/v1/changed');
  }
}
