/**
 * S8 — the SCIM 2.0 protocol (RFC 7643, RFC 7644) for Users, as Okta, Entra ID, Google Workspace, OneLogin and JumpCloud speak it:
 * resources, list responses, errors, the `eq` filters directories send, and PATCH operations in both the RFC's form and the forms
 * Entra (`"op": "Replace"`, `"value": "False"`) and Okta (`"value": { "active": false }`) actually send. Attributes XO does not
 * keep (the enterprise extension, phone numbers, addresses, ...) are accepted and ignored, so a directory's normal sync never fails
 * on them. Groups are not offered.
 */
import type { ScimUser } from './scim-store.js';

export const SCIM_USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
/** K9: the enterprise extension's department and manager are kept (who leads a team, who a person reports to). */
export const SCIM_ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
export const SCIM_LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
export const SCIM_ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
export const SCIM_PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
export const SCIM_CONTENT_TYPE = 'application/scim+json; charset=utf-8';
export const SCIM_MAX_PAGE = 200;

export type ScimErrorType = 'invalidFilter' | 'invalidValue' | 'invalidSyntax' | 'uniqueness' | 'mutability' | 'noTarget' | 'invalidPath';

/** An answer in SCIM's own error shape. */
export class ScimError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly scimType?: ScimErrorType,
  ) {
    super(message);
  }
}

export function scimErrorBody(e: ScimError): Record<string, unknown> {
  return {
    schemas: [SCIM_ERROR],
    status: String(e.status),
    ...(e.scimType !== undefined ? { scimType: e.scimType } : {}),
    detail: e.message,
  };
}

/** What XO keeps of a user (everything a directory may change). */
export interface UserFields {
  readonly userName: string;
  readonly externalId?: string;
  readonly active: boolean;
  readonly name?: ScimUser['name'];
  readonly displayName?: string;
  readonly emails?: ScimUser['emails'];
  readonly title?: string;
  readonly department?: string;
  readonly managerId?: string;
}

const MAX = 256;
const invalid = (m: string): ScimError => new ScimError(400, m, 'invalidValue');

function text(v: unknown, what: string, max = MAX): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw invalid(`${what} must be a string`);
  const t = v.trim();
  if (t.length > max) throw invalid(`${what} is longer than ${max} characters`);
  return t === '' ? undefined : t;
}

/** SCIM booleans, and the strings Entra sends ("True", "False"). */
export function bool(v: unknown, what: string): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string' && /^(true|false)$/i.test(v.trim())) return v.trim().toLowerCase() === 'true';
  throw invalid(`${what} must be true or false`);
}

function nameOf(v: unknown): ScimUser['name'] | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw invalid('name must be an object');
  const o = v as Record<string, unknown>;
  const givenName = text(o['givenName'], 'name.givenName');
  const familyName = text(o['familyName'], 'name.familyName');
  const formatted = text(o['formatted'], 'name.formatted');
  return givenName === undefined && familyName === undefined && formatted === undefined
    ? undefined
    : {
        ...(givenName !== undefined ? { givenName } : {}),
        ...(familyName !== undefined ? { familyName } : {}),
        ...(formatted !== undefined ? { formatted } : {}),
      };
}

function emailsOf(v: unknown): ScimUser['emails'] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw invalid('emails must be a list');
  if (v.length > 10) throw invalid('at most 10 emails');
  const out = v.map((e, i) => {
    if (typeof e !== 'object' || e === null) throw invalid(`emails[${i}] must be an object`);
    const o = e as Record<string, unknown>;
    const value = text(o['value'], `emails[${i}].value`, 320);
    if (value === undefined) throw invalid(`emails[${i}].value is required`);
    const type = text(o['type'], `emails[${i}].type`, 64);
    return {
      value,
      ...(type !== undefined ? { type } : {}),
      ...(o['primary'] !== undefined ? { primary: bool(o['primary'], `emails[${i}].primary`) } : {}),
    };
  });
  return out.length === 0 ? undefined : out;
}

/** A user as POST or PUT carries it. `active` defaults to true, as the RFC says. */
export function userFields(body: unknown): UserFields {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new ScimError(400, 'the body must be a SCIM User', 'invalidSyntax');
  const o = body as Record<string, unknown>;
  const userName = text(o['userName'], 'userName');
  if (userName === undefined) throw invalid('userName is required');
  const externalId = text(o['externalId'], 'externalId');
  const name = nameOf(o['name']);
  const displayName = text(o['displayName'], 'displayName');
  const emails = emailsOf(o['emails']);
  const title = text(o['title'], 'title');
  const ext = o[SCIM_ENTERPRISE];
  const e = typeof ext === 'object' && ext !== null && !Array.isArray(ext) ? (ext as Record<string, unknown>) : {};
  const department = text(e['department'] ?? o['department'], 'department');
  const manager = e['manager'] ?? o['managerId'];
  const managerId = text(
    typeof manager === 'object' && manager !== null ? (manager as Record<string, unknown>)['value'] : manager,
    'manager',
  );
  return {
    userName,
    active: o['active'] === undefined ? true : bool(o['active'], 'active'),
    ...(externalId !== undefined ? { externalId } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(displayName !== undefined ? { displayName } : {}),
    ...(emails !== undefined ? { emails } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(department !== undefined ? { department } : {}),
    ...(managerId !== undefined ? { managerId } : {}),
  };
}

/** The user's fields with `patch` applied (RFC 7644 §3.5.2, and what directories really send). */
export function applyPatch(user: UserFields, body: unknown): UserFields {
  if (typeof body !== 'object' || body === null) throw new ScimError(400, 'the body must be a PatchOp', 'invalidSyntax');
  const ops = (body as Record<string, unknown>)['Operations'];
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > 100)
    throw new ScimError(400, 'Operations must list 1 to 100 operations', 'invalidSyntax');
  let u: Record<string, unknown> = structuredClone({ ...user }) as Record<string, unknown>;
  for (const [i, raw] of ops.entries()) {
    if (typeof raw !== 'object' || raw === null) throw new ScimError(400, `Operations[${i}] must be an object`, 'invalidSyntax');
    const op = String((raw as Record<string, unknown>)['op'] ?? '').toLowerCase();
    if (op !== 'add' && op !== 'replace' && op !== 'remove')
      throw new ScimError(400, `Operations[${i}].op must be add, replace or remove`, 'invalidSyntax');
    const value = (raw as Record<string, unknown>)['value'];
    const rawPath = (raw as Record<string, unknown>)['path'];
    if (rawPath === undefined || rawPath === null || rawPath === '') {
      if (op === 'remove') throw new ScimError(400, 'remove needs a path', 'noTarget');
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid(`Operations[${i}].value must be an object`);
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) u = setPath(u, k, op, v);
      continue;
    }
    if (typeof rawPath !== 'string' || rawPath.length > 512) throw new ScimError(400, `Operations[${i}].path is not valid`, 'invalidPath');
    u = setPath(u, rawPath, op, op === 'remove' ? undefined : value);
  }
  return userFields(u);
}

/** Sets (or removes) one attribute by its SCIM path; attributes XO does not keep are ignored. */
function setPath(u: Record<string, unknown>, rawPath: string, op: 'add' | 'replace' | 'remove', value: unknown): Record<string, unknown> {
  let path = rawPath.trim();
  if (path.toLowerCase().startsWith(`${SCIM_USER.toLowerCase()}:`)) path = path.slice(SCIM_USER.length + 1);
  const next = { ...u };
  // K9: the enterprise extension's department and manager are kept; any other extension attribute is not
  const ent = `${SCIM_ENTERPRISE.toLowerCase()}:`;
  if (path.toLowerCase().startsWith(ent)) {
    const attr = path.slice(ent.length).toLowerCase();
    if (attr === 'department') {
      if (op === 'remove') delete next['department'];
      else next['department'] = value;
    } else if (attr === 'manager' || attr === 'manager.value') {
      const v = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)['value'] : value;
      if (op === 'remove' || v === undefined || v === null || v === '') delete next['managerId'];
      else next['managerId'] = v;
    }
    return next;
  }
  if (path.toLowerCase() === SCIM_ENTERPRISE.toLowerCase()) {
    if (typeof value === 'object' && value !== null)
      for (const [k, v] of Object.entries(value as Record<string, unknown>))
        Object.assign(next, setPath(next, `${SCIM_ENTERPRISE}:${k}`, op, v));
    return next;
  }
  if (path.startsWith('urn:')) return u; // another extension (a vendor's): not kept here
  const key = path.toLowerCase();
  const simple: Record<string, string> = {
    username: 'userName',
    externalid: 'externalId',
    displayname: 'displayName',
    active: 'active',
    title: 'title',
  };
  if (simple[key] !== undefined) {
    if (op === 'remove') {
      if (key === 'username') throw new ScimError(400, 'userName cannot be removed', 'mutability');
      delete next[simple[key]!];
    } else next[simple[key]!] = key === 'active' ? bool(value, 'active') : value;
    return next;
  }
  if (key === 'name' || key.startsWith('name.')) {
    const current = { ...((next['name'] as Record<string, unknown> | undefined) ?? {}) };
    if (key === 'name') {
      next['name'] =
        op === 'remove'
          ? undefined
          : op === 'add' && typeof value === 'object' && value !== null
            ? { ...current, ...(value as object) }
            : value;
      return next;
    }
    const sub = { givenname: 'givenName', familyname: 'familyName', formatted: 'formatted' }[key.slice(5)];
    if (sub === undefined) return next;
    if (op === 'remove') delete current[sub];
    else current[sub] = value;
    next['name'] = current;
    return next;
  }
  if (key === 'emails') {
    if (op === 'remove') delete next['emails'];
    else {
      const add = Array.isArray(value) ? value : [value];
      next['emails'] = op === 'add' ? [...(((next['emails'] as unknown[]) ?? []) as unknown[]), ...add] : add;
    }
    return next;
  }
  // emails[type eq "work"].value, as Entra writes the work address
  const m = /^emails\[type eq "([^"]{1,64})"\](?:\.value)?$/i.exec(path);
  if (m !== null) {
    const type = m[1]!;
    const others = (((next['emails'] as { type?: string }[] | undefined) ?? []) as { type?: string }[]).filter(
      (e) => (e.type ?? '').toLowerCase() !== type.toLowerCase(),
    );
    next['emails'] = op === 'remove' ? others : [...others, { value, type, primary: others.length === 0 }];
    return next;
  }
  return next; // phoneNumbers, addresses, title, locale, ...: accepted, not kept
}

/** `attribute eq "value"` for the attributes directories look users up by. Anything else is an invalid filter. */
export function parseFilter(filter: string | undefined): ((u: ScimUser) => boolean) | undefined {
  if (filter === undefined || filter.trim() === '') return undefined;
  const m = /^\s*([A-Za-z.:[\]" 0-9-]+?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter);
  if (m === null) throw new ScimError(400, 'only filters of the form attribute eq "value" are supported', 'invalidFilter');
  let attr = m[1]!.trim();
  const value = m[2]!.replace(/\\(.)/g, '$1');
  if (attr.toLowerCase().startsWith(`${SCIM_USER.toLowerCase()}:`)) attr = attr.slice(SCIM_USER.length + 1);
  const v = value.toLowerCase();
  switch (attr.toLowerCase()) {
    case 'username':
      return (u) => u.userName.toLowerCase() === v;
    case 'externalid':
      return (u) => u.externalId === value;
    case 'id':
      return (u) => u.id === value;
    case 'emails.value':
    case 'emails[type eq "work"].value':
    case 'emails':
      return (u) => (u.emails ?? []).some((e) => e.value.toLowerCase() === v);
    default:
      throw new ScimError(400, `filtering by ${attr.slice(0, 64)} is not supported`, 'invalidFilter');
  }
}

export function userResource(u: ScimUser, base: string): Record<string, unknown> {
  return {
    schemas: u.department !== undefined || u.managerId !== undefined ? [SCIM_USER, SCIM_ENTERPRISE] : [SCIM_USER],
    id: u.id,
    ...(u.externalId !== undefined ? { externalId: u.externalId } : {}),
    userName: u.userName,
    ...(u.name !== undefined ? { name: u.name } : {}),
    ...(u.displayName !== undefined ? { displayName: u.displayName } : {}),
    ...(u.emails !== undefined ? { emails: u.emails } : {}),
    ...(u.title !== undefined ? { title: u.title } : {}),
    active: u.active,
    ...(u.department !== undefined || u.managerId !== undefined
      ? {
          [SCIM_ENTERPRISE]: {
            ...(u.department !== undefined ? { department: u.department } : {}),
            ...(u.managerId !== undefined ? { manager: { value: u.managerId } } : {}),
          },
        }
      : {}),
    meta: {
      resourceType: 'User',
      created: u.created,
      lastModified: u.lastModified,
      location: `${base}/Users/${u.id}`,
      version: `W/"${u.version}"`,
    },
  };
}

export function listResponse(resources: readonly unknown[], total: number, startIndex: number): Record<string, unknown> {
  return { schemas: [SCIM_LIST], totalResults: total, startIndex, itemsPerPage: resources.length, Resources: resources };
}

export function serviceProviderConfig(base: string): Record<string, unknown> {
  return {
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: SCIM_MAX_PAGE },
    changePassword: { supported: false },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes: [
      {
        type: 'oauthbearertoken',
        name: 'Provisioning token',
        description: 'A token an owner of the organization creates in XO (Authorization: Bearer xoscim_...)',
        primary: true,
      },
    ],
    meta: { resourceType: 'ServiceProviderConfig', location: `${base}/ServiceProviderConfig` },
  };
}

export function resourceTypes(base: string): Record<string, unknown> {
  return listResponse(
    [
      {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
        id: 'User',
        name: 'User',
        endpoint: '/Users',
        description: 'A person the directory provisions into the organization',
        schema: SCIM_USER,
        meta: { resourceType: 'ResourceType', location: `${base}/ResourceTypes/User` },
      },
    ],
    1,
    1,
  );
}

const attribute = (name: string, type: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name,
  type,
  multiValued: false,
  required: false,
  caseExact: false,
  mutability: 'readWrite',
  returned: 'default',
  uniqueness: 'none',
  ...extra,
});

export function schemas(base: string): Record<string, unknown> {
  return listResponse(
    [
      {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:Schema'],
        id: SCIM_USER,
        name: 'User',
        description: 'The attributes XO keeps; others are accepted and ignored',
        attributes: [
          attribute('userName', 'string', { required: true, uniqueness: 'server' }),
          attribute('externalId', 'string', { caseExact: true }),
          attribute('active', 'boolean'),
          attribute('displayName', 'string'),
          attribute('name', 'complex', {
            subAttributes: [attribute('givenName', 'string'), attribute('familyName', 'string'), attribute('formatted', 'string')],
          }),
          attribute('emails', 'complex', {
            multiValued: true,
            subAttributes: [attribute('value', 'string'), attribute('type', 'string'), attribute('primary', 'boolean')],
          }),
        ],
        meta: { resourceType: 'Schema', location: `${base}/Schemas/${SCIM_USER}` },
      },
    ],
    1,
    1,
  );
}
