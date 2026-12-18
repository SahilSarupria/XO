/**
 * S8 — what an organization's directory (Okta, Entra ID, Google Workspace, OneLogin, JumpCloud, ...) has provisioned through SCIM 2.0,
 * and the tokens it authenticates with. Both live in the organization's own folder, so they go with it when it is exported or erased:
 *
 *   <data>/_orgs/<orgId>/scim/tokens.json   { tokens: [{ tokenId, hash, createdBy, createdAt, lastUsedAt? }] }  (sha-256 of the token)
 *   <data>/_orgs/<orgId>/scim/users.json    { users: [ScimUser] }
 *
 * A token reads `xoscim_<orgId>_<43 random characters>`: the organization is found from the token itself, and the rest compared
 * with its stored hash in constant time. A provisioned user is not yet a member: they join when they first sign in through a
 * domain the organization verified (ADR 0077), and the directory deactivating or deleting them removes them
 * (`organizations/scim.ts`). Changes to one organization are serialised in this process and written atomically; reads are cached
 * against the file's modification time, so another process's change is seen on the next request.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { orgDir } from './organization.js';

export interface ScimToken {
  readonly tokenId: string;
  readonly hash: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
}

export interface ScimUser {
  /** XO's id for the resource (a UUID), the `id` the directory addresses it by. */
  readonly id: string;
  /** As the directory sent it; unique in the organization, compared without case. Usually the work address. */
  readonly userName: string;
  readonly externalId?: string;
  readonly active: boolean;
  readonly name?: { readonly givenName?: string; readonly familyName?: string; readonly formatted?: string };
  readonly displayName?: string;
  readonly emails?: readonly { readonly value: string; readonly type?: string; readonly primary?: boolean }[];
  /** K9: the job title, and the enterprise extension's department and manager (another provisioned user's id). */
  readonly title?: string;
  readonly department?: string;
  readonly managerId?: string;
  /** Set once the person has signed in and joined: the XO identity this user is. */
  readonly identityId?: string;
  readonly created: string;
  readonly lastModified: string;
  /** Counts changes; the resource's weak ETag. */
  readonly version: number;
}

export const MAX_SCIM_TOKENS = 5;
/** Users one organization's directory can provision here. */
export const MAX_SCIM_USERS = 50_000;
const TOKEN = /^xoscim_(org_[0-9a-f]{24})_([A-Za-z0-9_-]{43})$/;

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** The organization a token claims to be for, or undefined when it is not shaped like a provisioning token. */
export function orgOfScimToken(token: string): string | undefined {
  return TOKEN.exec(token)?.[1];
}

/** Every address a user carries, lowercased: the userName when it is an address, and each email value. */
export function addressesOf(u: Pick<ScimUser, 'userName' | 'emails'>): string[] {
  const out = new Set<string>();
  if (u.userName.includes('@')) out.add(u.userName.trim().toLowerCase());
  for (const e of u.emails ?? []) if (e.value.includes('@')) out.add(e.value.trim().toLowerCase());
  return [...out];
}

class JsonFile<T> {
  private cached: { mtimeMs: number; size: number; value: T } | undefined;
  constructor(
    readonly path: string,
    private readonly empty: () => T,
    private readonly valid: (v: unknown) => v is T,
  ) {}

  async read(): Promise<T> {
    let s;
    try {
      s = await stat(this.path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return this.empty();
      throw e;
    }
    if (this.cached !== undefined && this.cached.mtimeMs === s.mtimeMs && this.cached.size === s.size) return this.cached.value;
    const parsed: unknown = JSON.parse(await readFile(this.path, 'utf8'));
    if (!this.valid(parsed)) throw new Error(`${this.path} is not a provisioning file`);
    this.cached = { mtimeMs: s.mtimeMs, size: s.size, value: parsed };
    return parsed;
  }

  async write(value: T): Promise<void> {
    await mkdir(join(this.path, '..'), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
    await rename(tmp, this.path);
    this.cached = undefined;
  }
}

type TokensFile = { readonly tokens: readonly ScimToken[] };
type UsersFile = { readonly users: readonly ScimUser[] };
const isTokens = (v: unknown): v is TokensFile => typeof v === 'object' && v !== null && Array.isArray((v as TokensFile).tokens);
const isUsers = (v: unknown): v is UsersFile => typeof v === 'object' && v !== null && Array.isArray((v as UsersFile).users);

export class ScimStore {
  private readonly tokens: JsonFile<TokensFile>;
  private readonly users: JsonFile<UsersFile>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    dataRootDir: string,
    readonly orgId: string,
  ) {
    const dir = join(orgDir(dataRootDir, orgId), 'scim');
    this.tokens = new JsonFile(join(dir, 'tokens.json'), () => ({ tokens: [] }), isTokens);
    this.users = new JsonFile(join(dir, 'users.json'), () => ({ users: [] }), isUsers);
  }

  private serial<R>(fn: () => Promise<R>): Promise<R> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Provisioning is on while the organization holds at least one token. */
  async enabled(): Promise<boolean> {
    return (await this.tokens.read()).tokens.length > 0;
  }

  async listTokens(): Promise<readonly ScimToken[]> {
    return (await this.tokens.read()).tokens;
  }

  /** A new token, returned once; only its hash is kept. Throws when the organization already holds `MAX_SCIM_TOKENS`. */
  async createToken(createdBy: string, now: string): Promise<{ token: string; record: ScimToken }> {
    return this.serial(async () => {
      const current = (await this.tokens.read()).tokens;
      if (current.length >= MAX_SCIM_TOKENS) throw new ScimLimit(`an organization holds at most ${MAX_SCIM_TOKENS} provisioning tokens`);
      const token = `xoscim_${this.orgId}_${randomBytes(32).toString('base64url')}`;
      const record: ScimToken = { tokenId: `sct_${randomBytes(8).toString('hex')}`, hash: sha256(token), createdBy, createdAt: now };
      await this.tokens.write({ tokens: [...current, record] });
      return { token, record };
    });
  }

  async revokeToken(tokenId: string): Promise<boolean> {
    return this.serial(async () => {
      const current = (await this.tokens.read()).tokens;
      if (!current.some((t) => t.tokenId === tokenId)) return false;
      await this.tokens.write({ tokens: current.filter((t) => t.tokenId !== tokenId) });
      return true;
    });
  }

  /** The token's record when `token` is one of this organization's, compared in constant time. Notes when it was last used (hourly). */
  async authenticate(token: string, now: Date): Promise<ScimToken | undefined> {
    const presented = Buffer.from(sha256(token), 'hex');
    const match = (await this.tokens.read()).tokens.find((t) => {
      const held = Buffer.from(t.hash, 'hex');
      return held.length === presented.length && timingSafeEqual(held, presented);
    });
    if (match === undefined) return undefined;
    if (match.lastUsedAt === undefined || now.getTime() - Date.parse(match.lastUsedAt) > 3_600_000)
      await this.serial(async () => {
        const current = (await this.tokens.read()).tokens;
        await this.tokens.write({
          tokens: current.map((t) => (t.tokenId === match.tokenId ? { ...t, lastUsedAt: now.toISOString() } : t)),
        });
      }).catch(() => undefined);
    return match;
  }

  async listUsers(): Promise<readonly ScimUser[]> {
    return (await this.users.read()).users;
  }

  async getUser(id: string): Promise<ScimUser | undefined> {
    return (await this.users.read()).users.find((u) => u.id === id);
  }

  /** The user whose userName or email is this address (case ignored). */
  async findByAddress(address: string): Promise<ScimUser | undefined> {
    const a = address.trim().toLowerCase();
    return (await this.users.read()).users.find((u) => addressesOf(u).includes(a));
  }

  /**
   * Applies `fn` to the users and writes the result (serialised; atomic). `fn` returns the new list and what to answer; it may
   * throw to change nothing.
   */
  async changeUsers<R>(
    fn: (users: readonly ScimUser[]) => { users: readonly ScimUser[]; result: R } | Promise<{ users: readonly ScimUser[]; result: R }>,
  ): Promise<R> {
    return this.serial(async () => {
      const current = (await this.users.read()).users;
      const { users, result } = await fn(current);
      if (users !== current) {
        if (users.length > MAX_SCIM_USERS) throw new ScimLimit(`an organization can provision at most ${MAX_SCIM_USERS} users here`);
        await this.users.write({ users });
      }
      return result;
    });
  }

  newUserId(): string {
    return randomUUID();
  }
}

export class ScimLimit extends Error {}

const stores = new Map<string, ScimStore>();
export function scimStoreFor(dataRootDir: string, orgId: string): ScimStore {
  const key = `${dataRootDir}\u0000${orgId}`;
  let s = stores.get(key);
  if (s === undefined) stores.set(key, (s = new ScimStore(dataRootDir, orgId)));
  return s;
}

/**
 * The session layer's question (`organizations/domain-join.ts`): with provisioning on, may this verified address join by its
 * domain, and as which provisioned user? `undefined` = provisioning is off (the domain alone decides); `null` = it is on and this
 * address is not a provisioned, active user (no join).
 */
export async function provisionedUserFor(dataRootDir: string, orgId: string, address: string): Promise<ScimUser | null | undefined> {
  const store = scimStoreFor(dataRootDir, orgId);
  if (!(await store.enabled())) return undefined;
  const u = await store.findByAddress(address);
  return u !== undefined && u.active ? u : null;
}

/** Records which XO identity a provisioned user turned out to be, the first time they join. */
export async function linkProvisionedUser(dataRootDir: string, orgId: string, scimUserId: string, identityId: string): Promise<void> {
  await scimStoreFor(dataRootDir, orgId).changeUsers((users) => {
    const u = users.find((x) => x.id === scimUserId);
    if (u === undefined || u.identityId === identityId) return { users, result: undefined };
    return { users: users.map((x) => (x.id === scimUserId ? { ...x, identityId } : x)), result: undefined };
  });
}
