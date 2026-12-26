/**
 * ADR 0121 — what the team knows, a line at a time: written by a person, brought over from an assistant they used before, or suggested
 * through the assistant they use now and accepted by a person. Every line says who added it, where it came from and when.
 *
 *   team-memory/facts.json          the lines, and the ones suggested that wait for a person
 *   team-memory/how-to/<ht_…>.json  a way of doing something, whole, with the versions before it
 *
 * XO writes no line itself. A line that says something else than one already here is not put beside it in silence: the person who adds it
 * sees both and chooses.
 */
import { randomBytes } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { differsFrom, sameLine } from './lines.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export const FROM = ['claude', 'chatgpt', 'file', 'assistant', 'person'] as const;
export type From = (typeof FROM)[number];
export interface Fact {
  readonly factId: string;
  readonly text: string;
  readonly topic?: string;
  readonly from: { readonly kind: From; readonly label?: string };
  readonly by: string;
  readonly at: string;
  /** Set while nobody has accepted it. */
  readonly suggested?: true;
  /** Who suggested it, once somebody else accepted it. */
  readonly suggestedBy?: string;
  /** The day a person last said it still holds. */
  readonly holds?: string;
  /** What it said before, the latest first (ADR 0126). */
  readonly was?: readonly { readonly text: string; readonly by: string; readonly at: string }[];
}
interface FactsDoc {
  readonly schema: 'xo.team-memory.v1';
  readonly facts: readonly Fact[];
}
export interface HowTo {
  readonly schema: 'xo.how-to.v1';
  readonly howToId: string;
  readonly title: string;
  /** When to use it, in a sentence: what an assistant chooses by. */
  readonly when: string;
  readonly body: string;
  readonly from: { readonly kind: From; readonly label?: string };
  readonly by: string;
  readonly at: string;
  readonly before?: readonly { readonly body: string; readonly by: string; readonly at: string }[];
  readonly ended?: { readonly by: string; readonly at: string };
}
export const TEAM_MEMORY_LIMITS = { facts: 3000, waiting: 200, text: 1000, howTos: 200, body: 60_000, atOnce: 500, versions: 10 } as const;
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const FACTS = 'team-memory/facts.json';
const HOW = 'team-memory/how-to';
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const newId = (p: string) => `${p}_${randomBytes(10).toString('hex')}`;

const all = async (c: Where): Promise<readonly Fact[]> => (await readDoc<FactsDoc>(store(c), FACTS))?.facts ?? [];
export const listFacts = async (c: Where): Promise<Fact[]> => (await all(c)).filter((f) => f.suggested === undefined);
export const listSuggested = async (c: Where): Promise<Fact[]> => (await all(c)).filter((f) => f.suggested !== undefined);

export interface NewFact {
  readonly text: string;
  readonly topic?: string;
  readonly from: Fact['from'];
}
/** What became of each line: added, here already, or left for the person because it says something else than a line that is here. */
export type Added =
  | { readonly text: string; readonly state: 'added'; readonly factId: string }
  | { readonly text: string; readonly state: 'here'; readonly factId: string }
  | { readonly text: string; readonly state: 'differs'; readonly from: { readonly factId: string; readonly text: string } };
/** `anyway`: the person has seen what differs and wants both. */
export async function addFacts(c: Where, news: readonly NewFact[], by: string, anyway = false, now = new Date()): Promise<Added[]> {
  if (news.length > TEAM_MEMORY_LIMITS.atOnce)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `up to ${TEAM_MEMORY_LIMITS.atOnce} lines are added at once`);
  let out: Added[] = [];
  await updateDoc<FactsDoc>(store(c), c.workspace.workspaceId, FACTS, (cur) => {
    const facts = [...(cur?.facts ?? [])];
    out = news.map((n): Added => {
      const kept = facts.filter((f) => f.suggested === undefined);
      const same = kept.find((f) => sameLine(f.text, n.text));
      if (same !== undefined) return { text: n.text, state: 'here', factId: same.factId };
      const other = anyway ? undefined : kept.find((f) => differsFrom(f.text, n.text));
      if (other !== undefined) return { text: n.text, state: 'differs', from: { factId: other.factId, text: other.text } };
      if (kept.length >= TEAM_MEMORY_LIMITS.facts) return refuse(`the team’s memory holds up to ${TEAM_MEMORY_LIMITS.facts} lines`, 'full');
      const f: Fact = {
        factId: newId('tm'),
        text: n.text,
        ...(n.topic !== undefined ? { topic: n.topic } : {}),
        from: n.from,
        by,
        at: now.toISOString(),
      };
      facts.push(f);
      return { text: n.text, state: 'added', factId: f.factId };
    });
    return out.some((x) => x.state === 'added') ? { schema: 'xo.team-memory.v1', facts } : undefined;
  });
  return out;
}
/** A line somebody's assistant wants remembered. It is used by nobody until a person accepts it. */
export async function suggestFact(c: Where, n: NewFact, by: string, now = new Date()): Promise<'suggested' | 'here'> {
  let state: 'suggested' | 'here' = 'suggested';
  await updateDoc<FactsDoc>(store(c), c.workspace.workspaceId, FACTS, (cur) => {
    const facts = cur?.facts ?? [];
    if (facts.some((f) => sameLine(f.text, n.text))) {
      state = 'here';
      return undefined;
    }
    if (facts.filter((f) => f.suggested !== undefined).length >= TEAM_MEMORY_LIMITS.waiting)
      return refuse('enough suggestions wait for a person already: they are looked at first', 'too_many');
    const f: Fact = {
      factId: newId('tm'),
      text: n.text,
      ...(n.topic !== undefined ? { topic: n.topic } : {}),
      from: n.from,
      by,
      at: now.toISOString(),
      suggested: true,
    };
    return { schema: 'xo.team-memory.v1', facts: [...facts, f] };
  });
  return state;
}
const change = (c: Where, id: string, compute: (f: Fact, all: readonly Fact[]) => Fact | undefined) =>
  updateDoc<FactsDoc>(store(c), c.workspace.workspaceId, FACTS, (cur) => {
    const f = cur?.facts.find((x) => x.factId === id);
    if (cur === undefined || f === undefined) throw new NotFoundError('no such line');
    const next = compute(f, cur.facts);
    return { ...cur, facts: next === undefined ? cur.facts.filter((x) => x !== f) : cur.facts.map((x) => (x === f ? next : x)) };
  });
/** A person takes a suggestion in, in its own words or theirs. What it replaces goes. */
export const acceptFact = (
  c: Where,
  id: string,
  by: string,
  o: { readonly text?: string; readonly instead?: string } = {},
  now = new Date(),
) =>
  updateDoc<FactsDoc>(store(c), c.workspace.workspaceId, FACTS, (cur) => {
    const f = cur?.facts.find((x) => x.factId === id);
    if (cur === undefined || f === undefined || f.suggested === undefined) throw new NotFoundError('no such suggestion');
    const { suggested: _s, ...rest } = f;
    const next: Fact = { ...rest, text: o.text ?? f.text, by, at: now.toISOString(), ...(f.by !== by ? { suggestedBy: f.by } : {}) };
    return { ...cur, facts: cur.facts.filter((x) => x.factId !== o.instead).map((x) => (x === f ? next : x)) };
  });
/** Said in other words, or said again to hold. The line is then this person's; what it said before is kept with it. */
export const sayFact = (c: Where, id: string, text: string | undefined, by: string, from?: Fact['from'], now = new Date()) =>
  change(c, id, (f) => {
    if (text === undefined || text === f.text) return { ...f, holds: now.toISOString() };
    const { holds: _h, ...rest } = f;
    return {
      ...rest,
      text,
      ...(from !== undefined ? { from } : {}),
      by,
      at: now.toISOString(),
      was: [{ text: f.text, by: f.by, at: f.at }, ...(f.was ?? [])].slice(0, TEAM_MEMORY_LIMITS.versions),
    };
  });
export const dropFact = (c: Where, id: string) => change(c, id, () => undefined);

// ---- ways of doing something ----------------------------------------------------------------------------------------------------

const howKey = (id: string) => {
  if (!/^ht_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('nothing like this is kept here');
  return `${HOW}/${id}.json`;
};
export const listHowTos = async (c: Where): Promise<HowTo[]> =>
  (await listDocs<HowTo>(store(c), HOW)).filter((h) => h.ended === undefined).sort((a, b) => a.title.localeCompare(b.title));
/** A new one, or a new version of the one with the same title: the one before is kept. */
export async function keepHowTo(
  c: Where,
  i: { readonly title: string; readonly when: string; readonly body: string; readonly from: HowTo['from'] },
  by: string,
  now = new Date(),
): Promise<{ readonly howTo: HowTo; readonly state: 'added' | 'changed' | 'here' }> {
  const live = await listHowTos(c);
  const was = live.find((h) => h.title.trim().toLowerCase() === i.title.trim().toLowerCase());
  if (was === undefined && live.length >= TEAM_MEMORY_LIMITS.howTos)
    refuse(`up to ${TEAM_MEMORY_LIMITS.howTos} ways of doing things are kept`, 'full');
  if (was !== undefined && was.body === i.body && was.when === i.when) return { howTo: was, state: 'here' };
  const id = was?.howToId ?? newId('ht');
  const next = await updateDoc<HowTo>(store(c), c.workspace.workspaceId, howKey(id), (cur) => ({
    schema: 'xo.how-to.v1',
    howToId: id,
    title: cur?.title ?? i.title,
    when: i.when,
    body: i.body,
    from: i.from,
    by,
    at: now.toISOString(),
    ...(cur !== undefined
      ? { before: [{ body: cur.body, by: cur.by, at: cur.at }, ...(cur.before ?? [])].slice(0, TEAM_MEMORY_LIMITS.versions) }
      : {}),
  }));
  return { howTo: next!, state: was === undefined ? 'added' : 'changed' };
}
export const endHowTo = (c: Where, id: string, by: string, now = new Date()) =>
  updateDoc<HowTo>(store(c), c.workspace.workspaceId, howKey(id), (cur) => {
    if (cur === undefined || cur.ended !== undefined) throw new NotFoundError('nothing like this is kept here');
    return { ...cur, ended: { by, at: now.toISOString() } };
  });
