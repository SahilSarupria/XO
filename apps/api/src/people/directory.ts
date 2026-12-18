/**
 * K9 — the people of a business as its directory knows them (Google Workspace, Microsoft Entra ID, or what the organization's SCIM
 * provisioning sends), so an approval rule that names a relationship ("the team lead", "their manager", "the head of Finance")
 * reaches the right person without a sentence naming them.
 *
 * Who approves is still only what a sentence says (ADR 0082): the directory never invents an approver, it only answers WHO the
 * sentence's words mean for one request. When it cannot tell (no such team, two candidates, nobody joined XO), the request waits for
 * any reviewer, as before, and the reason is kept.
 *
 * Stored per workspace, replaced whole at each sync: `<data>/<workspaceId>/directory/people.json`.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface DirectoryPerson {
  /** Stable within its source: `google:<id>`, `microsoft:<id>`, `scim:<id>`. */
  readonly key: string;
  /** Lowercase work address. */
  readonly email: string;
  readonly name?: string;
  readonly title?: string;
  /** The team: the directory's department. */
  readonly team?: string;
  readonly managerKey?: string;
  /** Out of office, as the directory says (Microsoft: the calendar's free/busy "oof"); ISO times. */
  readonly away?: readonly { readonly from: string; readonly until: string }[];
}

export type DirectorySource = 'google' | 'microsoft' | 'scim';

export interface DirectorySnapshot {
  readonly source: DirectorySource;
  readonly syncedAt: string;
  /** Active accounts only: a suspended or disabled account is not a person anyone can route to. */
  readonly people: readonly DirectoryPerson[];
  /** How many accounts the source listed and were left out as not active. */
  readonly inactive: number;
  /** Whether out-of-office was read (Microsoft), and for whom. */
  readonly awayChecked?: { readonly from: string; readonly until: string; readonly people: number };
}

export const directoryDir = (dataRootDir: string, workspaceId: string): string => join(dataRootDir, workspaceId, 'directory');

export async function readDirectory(dataRootDir: string, workspaceId: string): Promise<DirectorySnapshot | undefined> {
  try {
    return JSON.parse(await readFile(join(directoryDir(dataRootDir, workspaceId), 'people.json'), 'utf8')) as DirectorySnapshot;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

export async function writeDirectory(dataRootDir: string, workspaceId: string, s: DirectorySnapshot): Promise<void> {
  const dir = directoryDir(dataRootDir, workspaceId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'people.json');
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(s), { mode: 0o600 });
  await rename(tmp, path);
}

export async function removeDirectory(dataRootDir: string, workspaceId: string): Promise<void> {
  await rm(directoryDir(dataRootDir, workspaceId), { recursive: true, force: true });
}

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const bare = (s: string): string => norm(s).replace(/^(?:the|our|a|an|their|his|her|its)\s+/, '');

/** An index over one snapshot: people by key and address, teams and their leads. */
export class Directory {
  readonly byKey = new Map<string, DirectoryPerson>();
  readonly byEmail = new Map<string, DirectoryPerson>();
  readonly teams = new Map<string, { readonly name: string; readonly members: DirectoryPerson[] }>();

  constructor(readonly snapshot: DirectorySnapshot) {
    for (const p of snapshot.people) {
      this.byKey.set(p.key, p);
      this.byEmail.set(p.email.toLowerCase(), p);
      if (p.team !== undefined && p.team.trim() !== '') {
        const k = norm(p.team);
        const t = this.teams.get(k) ?? { name: p.team.trim(), members: [] };
        t.members.push(p);
        this.teams.set(k, t);
      }
    }
  }

  team(name: string): { readonly name: string; readonly members: DirectoryPerson[] } | undefined {
    return this.teams.get(norm(name));
  }

  managerOf(p: DirectoryPerson): DirectoryPerson | undefined {
    return p.managerKey === undefined ? undefined : this.byKey.get(p.managerKey);
  }

  /**
   * The lead of a team: the person most of its members report to. A tie is broken in favour of a candidate who is in the team;
   * still tied, there is no lead (the directory does not say). The lead's own report line does not count.
   */
  leadOf(teamName: string): { lead: DirectoryPerson } | { unresolved: string } {
    const t = this.team(teamName);
    if (t === undefined) return { unresolved: `the directory has no team “${teamName}”` };
    // the people others in the team report to are the candidates; their own report lines (to whom a lead reports) do not vote,
    // unless everyone in the team leads someone in it
    const leads = new Set(t.members.map((m) => m.managerKey).filter((k): k is string => k !== undefined));
    const voters = t.members.filter((m) => !leads.has(m.key));
    const votes = new Map<string, number>();
    for (const m of voters.length > 0 ? voters : t.members)
      if (m.managerKey !== undefined && this.byKey.has(m.managerKey)) votes.set(m.managerKey, (votes.get(m.managerKey) ?? 0) + 1);
    if (votes.size === 0) return { unresolved: `the directory names no manager for anyone in ${t.name}` };
    const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
    const top = ranked.filter(([, n]) => n === ranked[0]![1]).map(([k]) => this.byKey.get(k)!);
    const inTeam = top.filter((p) => p.team !== undefined && norm(p.team) === norm(t.name));
    const pick = top.length === 1 ? top : inTeam;
    if (pick.length !== 1) return { unresolved: `${t.name} has no single lead in the directory (${top.length} people share its reports)` };
    return { lead: pick[0]! };
  }

  /** People whose title is exactly these words (articles aside): "the director" → title "Director". */
  withTitle(words: string): DirectoryPerson[] {
    const w = bare(words);
    return this.snapshot.people.filter((p) => p.title !== undefined && bare(p.title) === w);
  }

  /** The person a request names (an address, or a name the directory holds exactly once). */
  person(ref: string): DirectoryPerson | undefined {
    const r = ref.trim().toLowerCase();
    if (r.includes('@')) return this.byEmail.get(r);
    const named = this.snapshot.people.filter((p) => p.name !== undefined && norm(p.name) === norm(ref));
    return named.length === 1 ? named[0] : undefined;
  }

  awayAt(p: DirectoryPerson, at: Date): boolean {
    const t = at.getTime();
    return (p.away ?? []).some((a) => Date.parse(a.from) <= t && t < Date.parse(a.until));
  }
}

/** What an approver phrase means for one request. */
export type ApproverRoute =
  | {
      readonly person: DirectoryPerson;
      readonly how: 'team_lead' | 'manager' | 'title';
      /** Everyone it passed over because they are away now, nearest first. */
      readonly passedOver: readonly DirectoryPerson[];
    }
  | { readonly unresolved: string };

const RELATIVE_LEAD =
  /^(?:(?:their|the|his|her|its)\s+)?(?:team\s+lead(?:er)?|team\s+head|head\s+of\s+(?:their|the)\s+team|lead|team\s+manager|supervisor)$/;
const RELATIVE_MANAGER =
  /^(?:(?:their|the|his|her)\s+)?(?:(?:line|direct|reporting)\s+)?manager$|^(?:the\s+)?(?:requester|requestor|employee|submitter)['’]?s?\s+(?:line\s+)?manager$/;
const NAMED_HEAD = /^(?:the\s+)?(?:head|lead|leader|manager|director)\s+of\s+(?:the\s+)?(.+)$/;
const NAMED_LEAD = /^(?:the\s+)?(.+?)\s+(?:team\s+)?(?:lead|leader|head|manager)$/;

/**
 * Who an approver phrase means for a request from `requester` (an address or a name) in `team` (the request's team column), at
 * `at`. A person away at `at` is passed over to their own manager, up to five levels.
 */
export function routeApprover(
  dir: Directory,
  phrase: string,
  request: { readonly team?: string; readonly requester?: string },
  at: Date,
): ApproverRoute {
  const p = norm(phrase);
  const requester = request.requester !== undefined && request.requester.trim() !== '' ? dir.person(request.requester) : undefined;
  let found: { person: DirectoryPerson; how: 'team_lead' | 'manager' | 'title' } | { unresolved: string };

  if (RELATIVE_MANAGER.test(p)) {
    if (requester === undefined)
      found = {
        unresolved:
          request.requester === undefined
            ? 'the request names nobody whose manager it could be'
            : `the directory does not know ${request.requester}`,
      };
    else {
      const m = dir.managerOf(requester);
      found =
        m === undefined
          ? { unresolved: `the directory names no manager for ${requester.name ?? requester.email}` }
          : { person: m, how: 'manager' };
    }
  } else if (RELATIVE_LEAD.test(p)) {
    const team = request.team ?? requester?.team;
    if (team === undefined) found = { unresolved: 'the request has no team, and its requester none in the directory' };
    else {
      const l = dir.leadOf(team);
      if ('unresolved' in l) found = l;
      // the lead's own request goes to whom the lead reports to
      else if (requester !== undefined && l.lead.key === requester.key) {
        const m = dir.managerOf(requester);
        found =
          m === undefined
            ? { unresolved: `the request is from ${team}'s own lead, whose manager the directory does not name` }
            : { person: m, how: 'manager' };
      } else found = { person: l.lead, how: 'team_lead' };
    }
  } else {
    const titled = dir.withTitle(p);
    const named = NAMED_HEAD.exec(p)?.[1] ?? NAMED_LEAD.exec(p)?.[1];
    if (titled.length === 1) found = { person: titled[0]!, how: 'title' };
    else if (titled.length > 1) found = { unresolved: `${titled.length} people in the directory are “${phrase}”` };
    else if (named !== undefined && dir.team(named) !== undefined) {
      const l = dir.leadOf(named);
      found = 'unresolved' in l ? l : { person: l.lead, how: 'team_lead' };
    } else found = { unresolved: `the directory has nobody who is “${phrase}”` };
  }
  if ('unresolved' in found) return found;

  const passedOver: DirectoryPerson[] = [];
  let person = found.person;
  while (dir.awayAt(person, at)) {
    passedOver.push(person);
    const up = dir.managerOf(person);
    if (up === undefined || passedOver.length >= 5 || passedOver.some((x) => x.key === up.key))
      return { unresolved: `${found.person.name ?? found.person.email} is away, and nobody above them is in` };
    person = up;
  }
  return { person, how: found.how, passedOver };
}
