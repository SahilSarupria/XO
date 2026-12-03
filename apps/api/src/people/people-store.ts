/**
 * What XO remembers about a person for the workspace screen, under `<dataRootDir>/_people/`:
 *
 *  - the email address a sign-in method VERIFIED for them (shown as who is signed in, and the only way an invitation addressed
 *    to an email reaches them);
 *  - when they last opened each workspace;
 *  - an index from an invited address to the invitations made for it. The invitation itself stays in its workspace's own state;
 *    the index only says where to look. Addresses appear in file names only as a SHA-256.
 *
 * Writes are atomic (temp + rename) and serialized per file inside one API process.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Person {
  readonly email?: string;
  /** workspaceId -> ISO time the person last opened it. */
  readonly opened?: Readonly<Record<string, string>>;
}

export interface InvitationPointer {
  readonly workspaceId: string;
  readonly invitationId: string;
}

const INVITATION_ID = /^inv_[0-9a-f]{12}$/;
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export class FsPeopleStore {
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(private readonly dataRootDir: string) {}

  private personFile(identityId: string): string {
    return join(this.dataRootDir, '_people', 'by-identity', `${sha256(identityId)}.json`);
  }
  private inviteDir(email: string): string {
    return join(this.dataRootDir, '_people', 'invited', sha256(email.toLowerCase()));
  }

  async get(identityId: string): Promise<Person> {
    try {
      return JSON.parse(await readFile(this.personFile(identityId), 'utf8')) as Person;
    } catch {
      return {};
    }
  }

  private async write(path: string, value: unknown): Promise<void> {
    await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
    await rename(tmp, path);
  }

  private update(identityId: string, change: (p: Person) => Person): Promise<void> {
    const run = (this.queues.get(identityId) ?? Promise.resolve()).then(async () => {
      await this.write(this.personFile(identityId), change(await this.get(identityId)));
    });
    this.queues.set(
      identityId,
      run.catch(() => undefined),
    );
    return run;
  }

  /** Only for an address the sign-in method itself verified. */
  setVerifiedEmail(identityId: string, email: string): Promise<void> {
    return this.update(identityId, (p) => ({ ...p, email: email.trim().toLowerCase() }));
  }

  markOpened(identityId: string, workspaceId: string, at: string): Promise<void> {
    return this.update(identityId, (p) => ({ ...p, opened: { ...p.opened, [workspaceId]: at } }));
  }

  async addInvitation(email: string, pointer: InvitationPointer): Promise<void> {
    await this.write(join(this.inviteDir(email), `${pointer.invitationId}.json`), pointer);
  }

  async removeInvitation(email: string, invitationId: string): Promise<void> {
    if (INVITATION_ID.test(invitationId)) await rm(join(this.inviteDir(email), `${invitationId}.json`), { force: true });
  }

  async invitationsFor(email: string): Promise<InvitationPointer[]> {
    const dir = this.inviteDir(email);
    const names = await readdir(dir).catch(() => [] as string[]);
    const out: InvitationPointer[] = [];
    for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
      try {
        out.push(JSON.parse(await readFile(join(dir, name), 'utf8')) as InvitationPointer);
      } catch {
        /* an unreadable pointer is not an invitation */
      }
    }
    return out;
  }
}

const stores = new Map<string, FsPeopleStore>();
/** One store per data root, so writes about one person are serialized across routes in this process. */
export function peopleStoreFor(dataRootDir: string): FsPeopleStore {
  let s = stores.get(dataRootDir);
  if (s === undefined) stores.set(dataRootDir, (s = new FsPeopleStore(dataRootDir)));
  return s;
}
