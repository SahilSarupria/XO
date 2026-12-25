/**
 * C4 — connector recipes: what XO knows about a named system's API (Google Sheets, Zoho, Tally, WhatsApp Business, Razorpay,
 * HubSpot, Salesforce, QuickBooks, Slack, Microsoft Teams), as data in `apps/api/connector-recipes/`.
 *
 * A recipe is never a second way of calling a system. A manager picks one, gives its credentials and options, and XO makes an
 * ordinary declared integration from it (ADR 0092): the same sealed secrets, the same governed connector, and every operation
 * unused until a manager checks it. The recipe only saves writing the address, the sign-in and each operation by hand.
 *
 * - `{{option}}` in a recipe is one of its options, checked against the option's pattern (URL-encoded where it lands in a path or
 *   an address, XML-escaped in an XML document).
 * - An operation's `needs` names options it cannot work without: it is offered only when they are given.
 * - An operation that moves money is taken only with the limits the manager sets for it (the most per call and per run).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contractById, SYSTEM_KINDS, type SystemKind } from '@xo/capability-registry';
import { ErrorCode, XoError } from '@xo/errors';
import { checkOperation, escapeValue, type Integration, type IntegrationOperation } from './integrations.js';

export const RECIPES_DIR = fileURLToPath(new URL('../../connector-recipes/', import.meta.url));

export interface RecipeOption {
  readonly name: string;
  readonly label: string;
  readonly pattern: string;
  readonly example: string;
  readonly default?: string;
  readonly choices?: readonly string[];
  readonly optional?: boolean;
  readonly help?: string;
  /** `url`: the value is (part of) an address and goes in as it is; otherwise it is URL-encoded in an address or a path. */
  readonly kind?: 'url';
}

type RecipeOperation = Omit<IntegrationOperation, 'operationId' | 'verified' | 'maxAmount' | 'maxRunTotal'> & {
  readonly needs?: readonly string[];
  readonly note?: string;
};

export interface Recipe {
  readonly id: string;
  readonly name: string;
  readonly system: SystemKind;
  readonly docs: string;
  /** Steps a person follows on the system's side, in order. */
  readonly connect: readonly string[];
  /** It usually runs on a computer in the office (Tally): reached on a private address, or through a tunnel. */
  readonly local?: boolean;
  readonly url: string;
  readonly auth:
    | { readonly kind: 'bearer' }
    | { readonly kind: 'none' }
    | { readonly kind: 'basic' }
    | { readonly kind: 'header'; readonly header: string }
    | {
        readonly kind: 'oauth2';
        readonly tokenUrl: string;
        readonly scope?: string;
        readonly clientAuth?: 'form' | 'basic';
        readonly headerPrefix?: string;
      };
  /** What each credential is called on the system's side; only those named are asked for. */
  readonly credentials: { readonly username?: string; readonly key?: string; readonly clientId?: string; readonly refreshToken?: string };
  readonly options: readonly RecipeOption[];
  readonly operations: readonly RecipeOperation[];
}

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const OPTION_REF = /\{\{([A-Za-z][A-Za-z0-9]{0,39})\}\}/g;

/** Every problem with one recipe as data; empty when it can be offered. */
export function recipeProblems(r: Recipe): string[] {
  const out: string[] = [];
  const say = (m: string) => out.push(`${r.id ?? '(no id)'}: ${m}`);
  if (typeof r.id !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(r.id)) say('"id" is a short lower-case name');
  if (typeof r.name !== 'string' || r.name.trim() === '' || r.name.length > 60) say('"name" is up to 60 characters');
  if (!SYSTEM_KINDS.includes(r.system) || r.system === 'native') say('"system" is a kind of system other than native');
  if (typeof r.docs !== 'string' || !r.docs.startsWith('https://')) say('"docs" is the https address of the system’s API reference');
  if (!Array.isArray(r.connect) || r.connect.length === 0 || r.connect.some((s) => typeof s !== 'string' || s.length > 400))
    say('"connect" lists the steps to take on the system’s side');
  const names = new Set<string>();
  for (const o of r.options ?? []) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(o.name)) say(`option “${o.name}” is not a name`);
    if (names.has(o.name)) say(`option “${o.name}” is listed twice`);
    names.add(o.name);
    let re: RegExp | undefined;
    try {
      re = new RegExp(o.pattern);
    } catch {
      say(`option “${o.name}” has a pattern that is not a regular expression`);
    }
    if (!o.pattern.startsWith('^') || !o.pattern.endsWith('$')) say(`option “${o.name}”’s pattern must match the whole value`);
    if (re !== undefined) {
      if (!re.test(o.example)) say(`option “${o.name}”’s example does not match its pattern`);
      if (o.default !== undefined && !re.test(o.default)) say(`option “${o.name}”’s default does not match its pattern`);
      for (const c of o.choices ?? []) if (!re.test(c)) say(`option “${o.name}”’s choice “${c}” does not match its pattern`);
    }
  }
  const used = (t: string) => [...t.matchAll(OPTION_REF)].map((m) => m[1]!);
  const everyTemplate = JSON.stringify([r.url, r.auth, r.operations]);
  for (const n of used(everyTemplate)) if (!names.has(n)) say(`{{${n}}} is not one of its options`);
  // with every option at its example, each operation must be one XO would take from a manager by hand
  const sample = Object.fromEntries((r.options ?? []).map((o) => [o.name, o.example]));
  try {
    const made = makeRecipe(r, { options: sample, take: undefined, limits: moneyLimitsForAll(r) });
    if (made.operations.length !== r.operations.length)
      say(`only ${made.operations.length} of ${r.operations.length} operations can be made: ${made.skipped.map((x) => x.why).join('; ')}`);
  } catch (e) {
    say(e instanceof Error ? e.message : String(e));
  }
  return out;
}

const moneyLimitsForAll = (r: Recipe) =>
  Object.fromEntries(
    r.operations
      .filter((o) => contractById(o.capability)?.moneyInput !== undefined)
      .map((o) => [o.label, { maxAmount: 1, maxRunTotal: 1 }]),
  );

let cache: { readonly at: string; readonly recipes: readonly Recipe[] } | undefined;

/** The recipes this build ships, each checked: one with a problem is left out (and its test fails). */
export function listRecipes(dir: string = RECIPES_DIR): readonly Recipe[] {
  if (cache !== undefined && cache.at === dir) return cache.recipes;
  const recipes: Recipe[] = [];
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    files = [];
  }
  for (const f of files.sort()) {
    try {
      const r = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Recipe;
      if (recipeProblems(r).length === 0) recipes.push(r);
    } catch {
      // a recipe that does not read is not offered
    }
  }
  cache = { at: dir, recipes };
  return recipes;
}

export const recipeById = (id: string): Recipe | undefined => listRecipes().find((r) => r.id === id);

/** How a recipe is shown to a person choosing it: never a secret, and what each operation does. */
export function recipeView(r: Recipe) {
  return {
    id: r.id,
    name: r.name,
    system: r.system,
    docs: r.docs,
    connect: r.connect,
    ...(r.local === true ? { local: true } : {}),
    auth: r.auth.kind,
    credentials: r.credentials,
    options: r.options.map((o) => ({
      name: o.name,
      label: o.label,
      pattern: o.pattern,
      example: o.example,
      ...(o.default !== undefined ? { default: o.default } : {}),
      ...(o.choices !== undefined ? { choices: o.choices } : {}),
      ...(o.optional === true ? { optional: true } : {}),
      ...(o.help !== undefined ? { help: o.help } : {}),
    })),
    operations: r.operations.map((o) => {
      const c = contractById(o.capability)!;
      return {
        label: o.label,
        capability: o.capability,
        does: c.title,
        changes: c.sideEffect !== 'none',
        ...(c.moneyInput !== undefined ? { movesMoney: true } : {}),
        ...(o.needs !== undefined ? { needs: o.needs } : {}),
        ...(o.note !== undefined ? { note: o.note } : {}),
      };
    }),
  };
}

export interface MadeFromRecipe {
  readonly name: string;
  readonly system: SystemKind;
  readonly url: string;
  readonly auth: Integration['auth'];
  readonly operations: readonly Omit<IntegrationOperation, 'operationId' | 'verified'>[];
  /** Operations not made, and why (an option they need was not given, money limits not set, not chosen). */
  readonly skipped: readonly { readonly label: string; readonly why: string }[];
}

/**
 * The integration a recipe makes for these options: its address, its sign-in and the operations offered. `take` limits it to
 * those labels; `limits` gives each money operation its most per call and per run. Credentials are the caller's to pass on.
 */
export function makeRecipe(
  r: Recipe,
  input: {
    readonly options: Readonly<Record<string, unknown>>;
    readonly take: readonly string[] | undefined;
    readonly limits: Readonly<Record<string, { readonly maxAmount?: unknown; readonly maxRunTotal?: unknown }>>;
    readonly clientId?: string;
    readonly username?: string;
  },
): MadeFromRecipe {
  const values: Record<string, string> = {};
  for (const o of r.options) {
    const given = input.options[o.name];
    const v = typeof given === 'string' && given.trim() !== '' ? given.trim() : o.default;
    if (given !== undefined && typeof given !== 'string') bad(`“${o.label}” is text`);
    if (v === undefined) {
      if (o.optional !== true) bad(`“${o.label}” is needed`);
      continue;
    }
    if (!new RegExp(o.pattern).test(v) || (o.choices !== undefined && !o.choices.includes(v)))
      bad(`“${o.label}” is not one XO can use${o.choices !== undefined ? ` (one of ${o.choices.join(', ')})` : ''}`);
    values[o.name] = v;
  }
  for (const k of Object.keys(input.options)) if (!r.options.some((o) => o.name === k)) bad(`“${k}” is not an option of ${r.name}`);
  const kindOf = new Map(r.options.map((o) => [o.name, o.kind]));
  type Where = 'address' | 'path' | 'raw' | 'xml';
  const sub = (t: string, where: Where): string =>
    t.replace(OPTION_REF, (_m, n: string) => {
      const v = values[n];
      if (v === undefined) throw new MissingOption(n);
      if (where === 'xml') return escapeValue(v, 'xml');
      if ((where === 'address' || where === 'path') && kindOf.get(n) !== 'url') return encodeURIComponent(v);
      return v;
    });

  const url = sub(r.url, 'address');
  const auth = ((): MadeFromRecipe['auth'] => {
    const a = r.auth;
    if (a.kind === 'oauth2')
      return {
        kind: 'oauth2',
        tokenUrl: sub(a.tokenUrl, 'address'),
        clientId: input.clientId ?? '',
        ...(a.scope !== undefined ? { scope: sub(a.scope, 'raw') } : {}),
        ...(a.clientAuth !== undefined ? { clientAuth: a.clientAuth } : {}),
        ...(a.headerPrefix !== undefined ? { headerPrefix: a.headerPrefix } : {}),
      };
    if (a.kind === 'basic') return { kind: 'basic', username: input.username ?? '' };
    return a;
  })();

  const labels = new Set(r.operations.map((o) => o.label));
  for (const t of input.take ?? []) if (!labels.has(t)) bad(`${r.name} has no operation “${t}”`);
  const operations: Omit<IntegrationOperation, 'operationId' | 'verified'>[] = [];
  const skipped: { label: string; why: string }[] = [];
  for (const o of r.operations) {
    if (input.take !== undefined && !input.take.includes(o.label)) {
      skipped.push({ label: o.label, why: 'not chosen' });
      continue;
    }
    const missing = (o.needs ?? []).filter((n) => values[n] === undefined);
    if (missing.length > 0) {
      const named = missing.map((n) => `“${r.options.find((x) => x.name === n)?.label ?? n}”`).join(' and ');
      skipped.push({ label: o.label, why: `it needs ${named}` });
      continue;
    }
    const contract = contractById(o.capability);
    if (contract === undefined) bad(`${r.id}: “${o.capability}” is not a capability XO knows`);
    let money: { maxAmount: number; maxRunTotal: number } | undefined;
    if (contract!.moneyInput !== undefined) {
      const l = input.limits[o.label];
      const maxAmount = typeof l?.maxAmount === 'number' ? l.maxAmount : undefined;
      const maxRunTotal = typeof l?.maxRunTotal === 'number' ? l.maxRunTotal : undefined;
      if (maxAmount === undefined || maxRunTotal === undefined) {
        skipped.push({ label: o.label, why: 'it moves money: set the most one call and one run may move' });
        continue;
      }
      money = { maxAmount, maxRunTotal };
    }
    try {
      const { needs: _n, note: _note, ...plain } = o;
      const body: Record<string, string> = {};
      for (const [k, t] of Object.entries(plain.body ?? {})) {
        const key = sub(k, 'raw');
        // two fields that come out the same (the reference held in the email property, say): the first one is kept
        if (!(key in body)) body[key] = sub(t, 'raw');
      }
      const query = Object.fromEntries(Object.entries(plain.query ?? {}).map(([k, t]) => [k, sub(t, 'raw')]));
      const outputs = Object.fromEntries(Object.entries(plain.outputs).map(([k, p]) => [k, sub(p, 'raw')]));
      const made = checkOperation({
        ...plain,
        path: sub(plain.path, 'path'),
        ...(plain.query !== undefined ? { query } : {}),
        ...(plain.body !== undefined ? { body } : {}),
        ...(plain.xmlBody !== undefined ? { xmlBody: sub(plain.xmlBody, 'xml') } : {}),
        ...(plain.succeedsWhen !== undefined
          ? { succeedsWhen: { field: sub(plain.succeedsWhen.field, 'raw'), equals: plain.succeedsWhen.equals } }
          : {}),
        outputs,
        ...(money !== undefined ? money : {}),
      });
      operations.push(made);
    } catch (e) {
      if (e instanceof MissingOption) {
        skipped.push({ label: o.label, why: `it needs “${r.options.find((x) => x.name === e.option)?.label ?? e.option}”` });
        continue;
      }
      throw new XoError(
        ErrorCode.UNKNOWN,
        `the ${r.name} recipe’s “${o.label}” is not one XO can take: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return { name: r.name, system: r.system, url, auth, operations, skipped };
}

class MissingOption extends Error {
  constructor(readonly option: string) {
    super(`the option “${option}” is not given`);
  }
}
