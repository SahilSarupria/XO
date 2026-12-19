/**
 * C10 — a connector from an OpenAPI document: each operation the document describes is proposed as one of XO's capability
 * contracts (or said not to fit any), with the request and the answer mapped onto the contract's inputs and outputs. Nothing is
 * stored or called by reading a document. A manager then takes the proposals they want: they become operations of a declared
 * integration (ADR 0092), each unused until the manager has checked it, exactly as an operation written by hand.
 *
 * One authority: a document cannot add a contract of its own. An operation is proposed only for a contract XO already has, and
 * only when its words (operation id, summary, tags, path) name what the contract does and what it is about, and its method agrees
 * with whether the contract changes anything. Everything is checked again by `checkOperation` when it is taken.
 */
import { parse as parseYaml } from 'yaml';
import { CATALOGUE, type CapabilityContract } from '@xo/capability-registry';
import { ErrorCode, XoError } from '@xo/errors';
import type { IntegrationOperation, Method } from './integrations.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = Record<string, Json>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface OpenApiOperationProposal {
  /** `GET /contacts/{id}`: how a manager names the operations they take. */
  readonly key: string;
  readonly method: Method;
  readonly path: string;
  readonly summary: string;
  /** The operation as XO would declare it, when a contract fits and every input it needs is mapped. */
  readonly proposed?: Omit<IntegrationOperation, 'operationId' | 'verified'>;
  /** The contract it would fulfil, in words. */
  readonly contract?: { readonly id: string; readonly title: string };
  /** Why it fits, or why it does not. */
  readonly why: string;
  /** What the contract needs that the operation does not send (then nothing is proposed). */
  readonly missing?: readonly string[];
}

export interface OpenApiProposals {
  readonly title: string;
  /** The https address its paths go under (its first server). */
  readonly url: string;
  readonly auth: 'bearer' | 'header' | 'oauth2' | 'none';
  readonly header?: string;
  /** For OAuth: the token address of its client-credentials or authorization-code flow. */
  readonly tokenUrl?: string;
  readonly operations: readonly OpenApiOperationProposal[];
}

const METHODS: readonly Method[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const MAX_BYTES = 2_000_000;
const MAX_OPERATIONS = 200;

/** Reads the document (JSON or YAML) and checks it is OpenAPI 3. */
export function readOpenApi(text: string): Obj {
  if (typeof text !== 'string' || text.trim() === '') bad('"document" is the OpenAPI document, as JSON or YAML');
  if (Buffer.byteLength(text) > MAX_BYTES) bad('the document is larger than 2 MB');
  let doc: unknown;
  try {
    doc = text.trimStart().startsWith('{') ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50 });
  } catch (e) {
    bad(`the document could not be read: ${(e as Error).message.slice(0, 200)}`);
  }
  if (!isObj(doc)) bad('the document is not an object');
  const d = doc as Obj;
  if (typeof d['openapi'] !== 'string' || !/^3\./.test(d['openapi'])) bad('only OpenAPI 3 documents are read ("openapi": "3.x")');
  if (!isObj(d['paths'])) bad('the document has no paths');
  return d;
}

const words = (s: string): string[] =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);
/** "contacts" → "contact", "entries" → "entry", "statuses" → "status". */
const singular = (w: string) =>
  w.endsWith('ies')
    ? `${w.slice(0, -3)}y`
    : w.endsWith('sses') || w.endsWith('uses')
      ? w.slice(0, -2)
      : w.endsWith('s') && !w.endsWith('ss')
        ? w.slice(0, -1)
        : w;

/** A `$ref` into the document's components, followed (at most 10 deep). */
function deref(doc: Obj, v: Json | undefined, depth = 0): Json | undefined {
  if (!isObj(v) || typeof v['$ref'] !== 'string' || depth > 10) return v;
  const ref = v['$ref'];
  if (!ref.startsWith('#/')) return undefined;
  let cur: Json | undefined = doc;
  for (const part of ref
    .slice(2)
    .split('/')
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~')))
    cur = isObj(cur) ? cur[part] : undefined;
  return deref(doc, cur, depth + 1);
}

/** The properties of a JSON schema (following refs and allOf), each with the pointer to it. */
function properties(doc: Obj, schema: Json | undefined, prefix = '', depth = 0): { name: string; pointer: string; type?: string }[] {
  const s = deref(doc, schema);
  if (!isObj(s) || depth > 3) return [];
  const out: { name: string; pointer: string; type?: string }[] = [];
  for (const part of Array.isArray(s['allOf']) ? s['allOf'] : []) out.push(...properties(doc, part, prefix, depth + 1));
  if (isObj(s['properties']))
    for (const [k, v] of Object.entries(s['properties'])) {
      const p = deref(doc, v);
      const type = isObj(p) && typeof p['type'] === 'string' ? p['type'] : undefined;
      out.push({ name: k, pointer: `${prefix}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`, ...(type !== undefined ? { type } : {}) });
      // an answer wrapped in "data" (or one object field) is read inside it
      if (type === 'object' && ['data', 'result', 'item', 'record'].includes(k.toLowerCase()))
        out.push(...properties(doc, p, `${prefix}/${k}`, depth + 1));
    }
  return out;
}

/** The fields a request sends: path and query parameters, and the JSON body's properties. */
function requestFields(doc: Obj, op: Obj, pathItem: Obj) {
  const params = [
    ...(Array.isArray(pathItem['parameters']) ? pathItem['parameters'] : []),
    ...(Array.isArray(op['parameters']) ? op['parameters'] : []),
  ]
    .map((p) => deref(doc, p))
    .filter(isObj);
  const path = params.filter((p) => p['in'] === 'path' && typeof p['name'] === 'string').map((p) => p['name'] as string);
  const query = params.filter((p) => p['in'] === 'query' && typeof p['name'] === 'string').map((p) => p['name'] as string);
  const rb = deref(doc, op['requestBody']);
  const content = isObj(rb) && isObj(rb['content']) ? rb['content'] : {};
  const json = isObj(content['application/json']) ? content['application/json'] : undefined;
  const form = isObj(content['application/x-www-form-urlencoded']) ? content['application/x-www-form-urlencoded'] : undefined;
  const bodySchema = (json ?? form)?.['schema'];
  return {
    path,
    query,
    body: properties(doc, bodySchema).map((p) => p.name),
    bodyFormat: json !== undefined ? 'json' : form !== undefined ? 'form' : undefined,
  };
}

/** The answer's properties: of the first 2xx response with JSON. */
function answerFields(doc: Obj, op: Obj): { name: string; pointer: string; type?: string }[] {
  const rs = isObj(op['responses']) ? op['responses'] : {};
  for (const code of Object.keys(rs).sort()) {
    if (!/^2\d\d$/.test(code)) continue;
    const r = deref(doc, rs[code]);
    const content = isObj(r) && isObj(r['content']) ? r['content'] : {};
    const json = isObj(content['application/json']) ? content['application/json'] : undefined;
    if (json !== undefined) return properties(doc, json['schema']);
  }
  return [];
}

/** Which of a contract's inputs or outputs a field name is, by the role it plays. */
const ROLE_NAMES: Readonly<Record<string, RegExp>> = {
  identifier: /^(?:id|ref|reference|number|code|key|external_?id|uuid|[a-z]+_?id|[a-z]+_?(?:number|code|ref))$/i,
  name: /^(?:name|full_?name|display_?name|title|first_?name)$/i,
  email: /e-?mail/i,
  money: /^(?:amount|total|value|price|sum|balance|amount_?due|grand_?total)$/i,
  date: /^(?:due|due_?date|date|due_?on|expires?_?at)$/i,
  status: /^(?:status|state|stage)$/i,
  flag: /^(?:found|exists|ok|success|updated|deleted|voided|done)$/i,
};
const roleOf = (f: { readonly name: string; readonly role?: string; readonly type: string }): string | undefined =>
  f.role ?? (f.type === 'number' ? 'money' : f.type === 'boolean' ? 'flag' : undefined);

const XO_OWN = new Set(['workspace.read', 'workspace.author', 'model.use', 'workspace.review']);
const EXCLUDED_FAMILIES = new Set(['data', 'decisions', 'orchestration', 'monitoring', 'people']);

/** The contracts another system can fulfil, with their verbs and objects. */
function candidates(): readonly CapabilityContract[] {
  return CATALOGUE.filter((c) => !XO_OWN.has(c.permission) && !EXCLUDED_FAMILIES.has(c.family));
}

function methodFits(c: CapabilityContract, m: Method): boolean {
  if (c.sideEffect === 'none') return m === 'GET';
  if (m === 'GET') return false;
  const deletes = c.verification?.kind === 'receipt' && /delete|void/.test(c.id);
  if (m === 'DELETE') return deletes;
  if (deletes) return false;
  return true;
}
const methodPrior = (c: CapabilityContract, m: Method): number =>
  (m === 'GET' && c.sideEffect === 'none') ||
  (m === 'POST' && /\.(?:create|send|post|initiate|request|raise)$/.test(c.id)) ||
  ((m === 'PUT' || m === 'PATCH') && /\.update$/.test(c.id)) ||
  (m === 'DELETE' && /\.(?:delete|void)$/.test(c.id))
    ? 1
    : 0;

function score(
  c: CapabilityContract,
  m: Method,
  said: ReadonlySet<string>,
  nouns: ReadonlySet<string>,
): { score: number; verb?: string; object?: string } {
  if (!methodFits(c, m)) return { score: 0 };
  const verb = (c.verbs ?? []).find((v) => v.split(' ').every((w) => said.has(w)));
  const object = (c.objects ?? []).find((o) => o.split(' ').every((w) => nouns.has(singular(w)) || said.has(w)));
  return {
    score: (verb !== undefined ? 2 : 0) + (object !== undefined ? 3 : 0) + methodPrior(c, m),
    ...(verb !== undefined ? { verb } : {}),
    ...(object !== undefined ? { object } : {}),
  };
}

/** Every operation of the document, each proposed as a contract or said not to fit. */
export function proposeFromOpenApi(doc: Obj, opts: { readonly allowPrivate?: boolean } = {}): OpenApiProposals {
  const info = isObj(doc['info']) ? doc['info'] : {};
  const title = (typeof info['title'] === 'string' ? info['title'] : 'Imported system').slice(0, 80);
  const servers = Array.isArray(doc['servers']) ? doc['servers'].filter(isObj) : [];
  const url = typeof servers[0]?.['url'] === 'string' ? (servers[0]['url'] as string) : '';
  // (an instance that may reach private addresses, a test or a lab, may also use one served over http)
  if (!/^https:\/\//.test(url) && !(opts.allowPrivate === true && /^http:\/\//.test(url)))
    bad('the document’s first server must be an https address (its "servers")');
  // how it is signed in to: the first security scheme the document declares
  const schemes =
    isObj(doc['components']) && isObj((doc['components'] as Obj)['securitySchemes'])
      ? ((doc['components'] as Obj)['securitySchemes'] as Obj)
      : {};
  const first = Object.values(schemes)
    .map((s) => deref(doc, s))
    .find(isObj);
  const auth: OpenApiProposals['auth'] =
    first === undefined
      ? 'none'
      : first['type'] === 'oauth2'
        ? 'oauth2'
        : first['type'] === 'apiKey' && first['in'] === 'header'
          ? 'header'
          : first['type'] === 'http'
            ? 'bearer'
            : 'none';
  const header = first?.['type'] === 'apiKey' && typeof first['name'] === 'string' ? first['name'] : undefined;
  const flows = first?.['type'] === 'oauth2' && isObj(first['flows']) ? first['flows'] : {};
  const flow = [flows['clientCredentials'], flows['authorizationCode']].find(isObj);
  const tokenUrl = typeof flow?.['tokenUrl'] === 'string' && /^https:\/\//.test(flow['tokenUrl']) ? flow['tokenUrl'] : undefined;

  const out: OpenApiOperationProposal[] = [];
  const contracts = candidates();
  for (const [path, item] of Object.entries(doc['paths'] as Obj)) {
    const pathItem = deref(doc, item);
    if (!isObj(pathItem)) continue;
    for (const m of METHODS) {
      const op = deref(doc, pathItem[m.toLowerCase()]);
      if (!isObj(op)) continue;
      if (out.length >= MAX_OPERATIONS) bad(`the document has more than ${MAX_OPERATIONS} operations; import a part of it`);
      const summary = [op['summary'], op['operationId']].find((x) => typeof x === 'string') as string | undefined;
      const key = `${m} ${path}`;
      const literal = path.split('/').filter((s) => s !== '' && !s.startsWith('{'));
      const said = new Set([
        ...words(typeof op['operationId'] === 'string' ? op['operationId'] : ''),
        ...words(typeof op['summary'] === 'string' ? op['summary'] : ''),
        ...(Array.isArray(op['tags']) ? op['tags'].filter((t): t is string => typeof t === 'string').flatMap(words) : []),
      ]);
      const nouns = new Set([...literal.flatMap(words), ...said].map(singular));
      const ranked = contracts
        .map((c) => ({ c, ...score(c, m, said, nouns) }))
        .filter((r) => r.score >= 4 && r.object !== undefined)
        .sort((a, b) => b.score - a.score || a.c.id.localeCompare(b.c.id));
      const best = ranked[0];
      const base = { key, method: m, path, summary: summary ?? key };
      if (best === undefined) {
        out.push({ ...base, why: 'no contract XO has fits what this operation does; declare it by hand if it is needed' });
        continue;
      }
      // a tie between two contracts is not settled by guessing
      if (ranked[1] !== undefined && ranked[1].score === best.score) {
        out.push({ ...base, why: `it could be “${best.c.title}” or “${ranked[1].c.title}”; declare it by hand` });
        continue;
      }
      out.push({ ...base, ...map(doc, best.c, m, path, op, pathItem, summary ?? key, best.verb, best.object) });
    }
  }
  return {
    title,
    url: url.replace(/\/+$/, ''),
    auth,
    ...(header !== undefined ? { header } : {}),
    ...(tokenUrl !== undefined ? { tokenUrl } : {}),
    operations: out,
  };
}

function map(
  doc: Obj,
  c: CapabilityContract,
  m: Method,
  path: string,
  op: Obj,
  pathItem: Obj,
  label: string,
  verb: string | undefined,
  object: string | undefined,
): Omit<OpenApiOperationProposal, 'key' | 'method' | 'path' | 'summary'> {
  const req = requestFields(doc, op, pathItem);
  const answer = answerFields(doc, op);
  const missing: string[] = [];
  let xoPath = path;
  const query: Record<string, string> = {};
  const body: Record<string, string> = {};
  const usedFields = new Set<string>();
  for (const input of c.inputs) {
    const role = roleOf(input);
    const re = role !== undefined ? ROLE_NAMES[role] : undefined;
    const pick = (names: readonly string[]) =>
      names.find((n) => !usedFields.has(n) && (n === input.name || (re !== undefined && re.test(n))));
    // what identifies the record goes in its place in the path, when the path has one
    const inPath = role === 'identifier' ? req.path.find((n) => !usedFields.has(n)) : undefined;
    if (inPath !== undefined) {
      xoPath = xoPath.replace(`{${inPath}}`, `{${input.name}}`);
      usedFields.add(inPath);
      continue;
    }
    const q = m === 'GET' ? pick(req.query) : undefined;
    if (q !== undefined) {
      query[q] = `{${input.name}}`;
      usedFields.add(q);
      continue;
    }
    const b = m !== 'GET' ? pick(req.body) : undefined;
    if (b !== undefined) {
      body[b] = `{${input.name}}`;
      usedFields.add(b);
      continue;
    }
    if (input.required) missing.push(input.name);
  }
  // a path parameter left over cannot be sent, so the operation cannot be used as it stands
  for (const p of req.path) if (!usedFields.has(p)) missing.push(`the path’s {${p}}`);
  const outputs: Record<string, string> = {};
  for (const o of c.outputs) {
    const role = roleOf(o);
    if (role === 'flag' && (c.sideEffect !== 'none' || /found/i.test(o.name))) {
      outputs[o.name] = 'status';
      continue;
    }
    const re = role !== undefined ? ROLE_NAMES[role] : undefined;
    const f = answer.find((a) => a.name === o.name || (re !== undefined && re.test(a.name)));
    if (f !== undefined) outputs[o.name] = f.pointer;
  }
  const contract = { id: c.id, title: c.title };
  if (missing.length > 0) return { contract, missing, why: `it looks like “${c.title}”, but it does not send ${missing.join(', ')}` };
  const required = c.outputs.filter((o) => o.required && outputs[o.name] === undefined).map((o) => o.name);
  if (required.length > 0)
    return {
      contract,
      missing: required.map((r) => `the answer’s ${r}`),
      why: `it looks like “${c.title}”, but its answer has no ${required.join(', ')}`,
    };
  return {
    contract,
    proposed: {
      capability: c.id,
      label: label.slice(0, 80),
      method: m,
      path: xoPath,
      ...(Object.keys(query).length > 0 ? { query } : {}),
      ...(Object.keys(body).length > 0 ? { body } : {}),
      ...(req.bodyFormat === 'form' ? { bodyFormat: 'form' as const } : {}),
      outputs,
    },
    why: `it ${verb ?? (m === 'GET' ? 'reads' : 'changes')} ${object !== undefined ? `a ${object}` : 'something'}, as “${c.title}” does`,
  };
}
