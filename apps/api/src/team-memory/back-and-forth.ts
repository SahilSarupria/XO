/**
 * ADR 0125 — what passes between the team's memory and the assistants people use, so that neither is told the same thing twice.
 *
 *   team-memory/people.json   for each person: marks of the lines they left out of a download (never the lines), when they last brought
 *                             one and how new its newest chat was, and which copies they took for which assistant
 */
import { ErrorCode, XoError } from '@xo/errors';
import { readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';
import { asFolders, markOfFacts, markOfHowTo, type CopyFile } from './file.js';
import { doubtsOf } from './doubt.js';
import { listFacts, listHowTos, type Fact, type HowTo, type Where } from './service.js';

export const FOR = ['claude', 'chatgpt', 'other'] as const;
export type For = (typeof FOR)[number];
export const BACK_LIMITS = { left: 10_000 } as const;
interface Copy {
  readonly at: string;
  readonly facts: string;
  readonly lines: number;
  readonly howTos: Readonly<Record<string, string>>;
}
export interface Person {
  /** Mixed into every mark, so that the same line has another one for somebody else. */
  readonly salt?: string;
  readonly left?: readonly string[];
  readonly last?: { readonly at: string; readonly from: string; readonly newest?: string };
  readonly copies?: Partial<Readonly<Record<For, Copy>>>;
}
interface PeopleDoc {
  readonly schema: 'xo.team-memory-people.v1';
  readonly people: Readonly<Record<string, Person>>;
}
const KEY = 'team-memory/people.json';
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const personOf = async (c: Where, id: string): Promise<Person> => (await readDoc<PeopleDoc>(store(c), KEY))?.people[id] ?? {};
const change = (c: Where, id: string, next: (p: Person) => Person) =>
  updateDoc<PeopleDoc>(store(c), c.workspace.workspaceId, KEY, (cur) => ({
    schema: 'xo.team-memory-people.v1',
    people: { ...cur?.people, [id]: next(cur?.people[id] ?? {}) },
  }));

/** A download was gone through: what was left out is not offered again, and next time only newer chats are looked at. */
export async function wentThrough(
  c: Where,
  id: string,
  i: { readonly salt: string; readonly left: readonly string[]; readonly from: string; readonly newest?: string },
  now = new Date(),
): Promise<Person> {
  await change(c, id, (p) => {
    if (p.salt !== undefined && p.salt !== i.salt)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this was read in another way than the last one: read it again', {
        context: { reason: 'salt' },
      });
    // the latest are kept, if there are ever too many
    const left = [...new Set([...(p.left ?? []), ...i.left])].slice(-BACK_LIMITS.left);
    const newest = [p.last?.newest, i.newest]
      .filter((x) => x !== undefined)
      .sort()
      .at(-1);
    return { ...p, salt: i.salt, left, last: { at: now.toISOString(), from: i.from, ...(newest !== undefined ? { newest } : {}) } };
  });
  return personOf(c, id);
}
/** Forgets what was left out, so that everything is offered again. */
export const offerAgain = (c: Where, id: string) =>
  change(c, id, (p) => {
    const { left: _l, salt: _s, ...rest } = p;
    return rest;
  });

/** Lines a person has to look at first are not handed to an assistant that cannot be told of the doubt later. */
async function fitToCopy(c: Where, now: Date): Promise<{ facts: Fact[]; held: number; howTos: HowTo[] }> {
  const [all, howTos, doubts] = [await listFacts(c), await listHowTos(c), await doubtsOf(c, now)];
  const facts = all.filter((f) => !['newer', 'other', 'passed'].includes(doubts.get(f.factId)?.why ?? ''));
  return { facts, held: all.length - facts.length, howTos };
}
export async function takeCopy(c: Where, id: string, to: For, now = new Date()): Promise<{ files: CopyFile[]; held: number }> {
  const { facts, held, howTos } = await fitToCopy(c, now);
  const files = asFolders(facts, howTos);
  if (files.length === 0)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'nothing is remembered yet to take along', { context: { reason: 'empty' } });
  const copy: Copy = {
    at: now.toISOString(),
    facts: markOfFacts(facts),
    lines: facts.length,
    howTos: Object.fromEntries(howTos.map((h) => [h.howToId, markOfHowTo(h)])),
  };
  await change(c, id, (p) => ({ ...p, copies: { ...p.copies, [to]: copy } }));
  return { files, held };
}
/** The copies a person took, and what has changed here since. */
export async function copiesOf(
  c: Where,
  id: string,
  now = new Date(),
): Promise<{ for: For; at: string; linesChanged: boolean; changed: string[]; gone: number }[]> {
  const { copies = {} } = await personOf(c, id);
  if (Object.keys(copies).length === 0) return [];
  const { facts, howTos } = await fitToCopy(c, now);
  const mark = markOfFacts(facts);
  return FOR.flatMap((to) => {
    const k = copies[to];
    if (k === undefined) return [];
    return [
      {
        for: to,
        at: k.at,
        linesChanged: k.facts !== mark,
        changed: howTos.filter((h) => k.howTos[h.howToId] !== markOfHowTo(h)).map((h) => h.title),
        gone: Object.keys(k.howTos).filter((x) => !howTos.some((h) => h.howToId === x)).length,
      },
    ];
  });
}
