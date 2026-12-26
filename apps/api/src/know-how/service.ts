/**
 * ADR 0110 — what this business knows that only one person here knows, and handing it over.
 *
 *   know-how/notes.json              the note on each subject (a company, a kind of question), with the ones before it
 *   know-how/handovers/<id>.json     a person's handover: what rests on them, who takes it, what is done
 *
 * It is worked out from what people settled in the ledgers, the cases and the judgments, all of which is kept already. Nobody's name
 * is shown to anybody but themselves and whoever manages the workspace; for everyone else a subject only says that it rests on one
 * person. Nothing here counts mistakes, speed or hours.
 */
import { createHash, randomBytes } from 'node:crypto';
import { partyKey } from '@xo/agreements';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { KNOW_HOW, merge, restingOn, standings, type HandoverItem, type Note, type Settled, type Standing } from '@xo/know-how';
import { heldDuties, keepDuty } from '../duties/service.js';
import { heldWords, keepWord } from '../own-word/service.js';
import { end, listPermissions } from '../earned-trust/service.js';
import { judgedRuns, knownSteps } from '../judgments/store.js';
import { heldGoals, takeGoal } from '../kept-goals/holder.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
const store = (c: Pick<Where, 'workspace' | 'dataConfig'>) => workspaceStateStore(c.workspace, c.dataConfig);
const NOTES = 'know-how/notes.json';

interface KeptNote extends Note {
  readonly label: string;
  /** The notes before it, the latest first. */
  readonly was: readonly Omit<Note, 'subjectId'>[];
}
interface NotesDoc {
  readonly schema: 'xo.know-how-notes.v1';
  readonly notes: Readonly<Record<string, KeptNote>>;
}

// ---- who settled what -----------------------------------------------------------------------------------------------------------

export const companySubject = (party: string) =>
  ({ kind: 'company', id: `co_${createHash('sha256').update(partyKey(party)).digest('hex').slice(0, 20)}`, label: party.trim() }) as const;

/** Everyone in the workspace now, support engineers let in for a while left out. */
export function here(w: WorkspaceRecord): Set<string> {
  return new Set([
    w.identityId,
    ...(w.members ?? []).filter((m) => m.support === undefined && roleOf(w, m.identityId) !== undefined).map((m) => m.identityId),
  ]);
}
export function nameOf(w: WorkspaceRecord, id: string): string | undefined {
  const m = w.members?.find((x) => x.identityId === id);
  return m?.displayName ?? m?.email;
}

/** Everything a person settled by hand, by what it was about. What XO did by itself, or sent under a permission, is nobody's know-how. */
export async function settledHere(c: Where): Promise<Settled[]> {
  const out: Settled[] = [];
  const add = (party: string | undefined, by: string, at: string) => {
    if (party !== undefined && party.trim() !== '' && by !== 'xo' && !by.startsWith('trust:'))
      out.push({ subject: companySubject(party), by, at });
  };
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  for (const d of await ledgers.list()) {
    const events = await ledgers.events(d.ledgerId);
    const party = new Map<string, string>();
    const matched = new Map<string, string>();
    for (const e of events) {
      if (e.type === 'expected.recorded') party.set(e.item.id, e.item.party);
      else if (e.type === 'match.made') {
        const p = party.get(e.allocations[0]?.expectedId ?? '');
        if (p !== undefined) matched.set(e.matchId, p);
        if (e.by.kind === 'person') add(p, e.by.id, e.at);
      } else if (e.type === 'match.undone') add(matched.get(e.matchId), e.by, e.at);
      else if (e.type === 'expected.marked') add(party.get(e.expectedId), e.by, e.at);
      else if (e.type === 'expected.promised' && e.via === 'person') add(party.get(e.expectedId), e.by, e.at);
    }
    const of = new Map<string, string>();
    for (const e of await ledgers.caseEvents(d.ledgerId)) {
      if (e.type === 'case.opened') of.set(e.caseId, e.party);
      else if (e.type === 'chaser.sent' || e.type === 'case.resolved' || e.type === 'case.told' || e.type === 'chaser.reported_wrong')
        add(of.get(e.caseId), e.by, e.at);
    }
  }
  const runs = await judgedRuns(c);
  const steps = await knownSteps(c, runs);
  for (const r of runs)
    for (const x of r.cases)
      if ((x.state === 'checked' || x.state === 'corrected') && x.settledBy !== undefined && x.settledAt !== undefined)
        out.push({
          subject: { kind: 'question', id: `qu_${x.step.slice(3)}`, label: steps.get(x.step)?.instruction ?? 'a judgment' },
          by: x.settledBy,
          at: x.settledAt,
        });
  return out;
}

const notesDoc = async (c: Pick<Where, 'workspace' | 'dataConfig'>): Promise<Readonly<Record<string, KeptNote>>> =>
  (await readDoc<NotesDoc>(store(c), NOTES))?.notes ?? {};
export async function book(c: Where, now = new Date()): Promise<Standing[]> {
  const notes = Object.values(await notesDoc(c));
  return standings(await settledHere(c), here(c.workspace), notes, now.toISOString().slice(0, 10));
}
export const allNotes = async (c: Pick<Where, 'workspace' | 'dataConfig'>) => Object.values(await notesDoc(c));
export const noteOn = async (c: Where, subjectId: string): Promise<KeptNote | undefined> => (await notesDoc(c))[subjectId];

/** The note for whoever comes next. The ones before it are kept: what was true once can explain what was done then. */
export async function writeNote(
  c: Where,
  i: { readonly subjectId: string; readonly label: string; readonly text: string },
  by: string,
  now = new Date(),
): Promise<KeptNote> {
  const at = now.toISOString();
  const next = await updateDoc<NotesDoc>(store(c), c.workspace.workspaceId, NOTES, (cur) => {
    const had = cur?.notes[i.subjectId];
    const note: KeptNote = {
      subjectId: i.subjectId,
      label: i.label,
      text: i.text,
      by,
      at,
      was: had === undefined ? [] : [{ text: had.text, by: had.by, at: had.at }, ...had.was].slice(0, 20),
    };
    return { schema: 'xo.know-how-notes.v1', notes: { ...(cur?.notes ?? {}), [i.subjectId]: note } };
  });
  for (const h of await listHandovers(c)) if (h.closedAt === undefined) await refresh(c, h.handoverId, now);
  return next!.notes[i.subjectId]!;
}

// ---- handing over ---------------------------------------------------------------------------------------------------------------

export interface Handover {
  readonly schema: 'xo.handover.v1';
  readonly handoverId: string;
  readonly person: string;
  /** As they were called here, kept because their account may be gone when this is read. */
  readonly name?: string;
  readonly lastDay?: string;
  readonly startedAt: string;
  readonly startedBy: string;
  readonly items: readonly HandoverItem[];
  readonly closedAt?: string;
  readonly closedBy?: string;
}
const RECENT_NOTE_DAYS = 90;
const HANDOVER_ID = /^ho_[0-9a-f]{20}$/;
const keyOf = (id: string) => {
  if (!HANDOVER_ID.test(id)) throw new NotFoundError('no such handover');
  return `know-how/handovers/${id}.json`;
};
export const listHandovers = async (c: Where): Promise<Handover[]> =>
  (await listDocs<Handover>(store(c), 'know-how/handovers')).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
export const readHandover = (c: Where, id: string) => readDoc<Handover>(store(c), keyOf(id));

/** What rests on this person now. */
async function itemsOf(c: Where, person: string, now: Date): Promise<HandoverItem[]> {
  const about = (s: Standing) =>
    s.subject.kind === 'company'
      ? 'Nobody else here has dealt with them in the last year.'
      : 'Nobody else here has settled one of these in the last year.';
  const subjects = restingOn(await book(c, now), person).map((s): HandoverItem => ({
    id: s.subject.id,
    kind: 'know_how',
    label: s.subject.label,
    why: about(s),
  }));
  const names = new Map((await ledgerStore(c.workspace, c.dataConfig).list()).map((d) => [d.ledgerId, d.name]));
  const permissions = (await listPermissions(c))
    .filter((p) => p.ended === undefined && p.given.by === person && p.given.terms.until >= now.toISOString().slice(0, 10))
    .map((p): HandoverItem => ({
      id: p.given.permissionId,
      kind: 'permission',
      label: `XO sends reminders from “${names.get(p.given.ledgerId) ?? 'a ledger'}” on their word`,
      why: 'It stops when they leave, until somebody here gives it again.',
    }));
  const goals = (await heldGoals(c, person)).map((g): HandoverItem => ({
    id: g.goalId,
    kind: 'goal',
    label: g.title,
    why: 'They keep this goal.',
  }));
  const dates = (await heldDuties(c, person)).map((d): HandoverItem => ({
    id: d.dutyId,
    kind: 'due_date',
    label: d.terms.title,
    why: 'They keep this due date.',
  }));
  const words = (await heldWords(c, person)).map((w): HandoverItem => ({
    id: w.wordId,
    kind: 'own_word',
    label: `${w.what} (${w.company}, by ${w.by})`,
    why: 'They said it would be done, and keep it.',
  }));
  return [...subjects, ...permissions, ...goals, ...dates, ...words];
}

export async function startHandover(
  c: Where,
  i: { readonly person: string; readonly lastDay?: string },
  by: string,
  now = new Date(),
): Promise<Handover> {
  if (!here(c.workspace).has(i.person)) throw new NotFoundError('nobody with this id is in the workspace');
  const open = (await listHandovers(c)).find((h) => h.person === i.person && h.closedAt === undefined);
  if (open !== undefined) return refresh(c, open.handoverId, now);
  const name = nameOf(c.workspace, i.person);
  const h: Handover = {
    schema: 'xo.handover.v1',
    handoverId: `ho_${randomBytes(10).toString('hex')}`,
    person: i.person,
    ...(name !== undefined ? { name } : {}),
    ...(i.lastDay !== undefined ? { lastDay: i.lastDay } : {}),
    startedAt: now.toISOString(),
    startedBy: by,
    items: await itemsOf(c, i.person, now),
  };
  await updateDoc<Handover>(store(c), c.workspace.workspaceId, keyOf(h.handoverId), () => h);
  return h;
}

/** Brings the list up to date: what rests on them now, and what a note, another person or an ended permission has settled since. */
export async function refresh(c: Where, id: string, now = new Date()): Promise<Handover> {
  const was = await readHandover(c, id);
  if (was === undefined) throw new NotFoundError('no such handover');
  if (was.closedAt !== undefined) return was;
  // once they have left, nothing rests on them any more: the list stays as it was
  const present = here(c.workspace).has(was.person) ? await itemsOf(c, was.person, now) : was.items.filter((x) => x.done === undefined);
  const notes = await notesDoc(c);
  const live = (await listPermissions(c)).filter((p) => p.ended === undefined);
  const settled = (x: HandoverItem): HandoverItem => {
    if (x.done !== undefined) return x;
    const note = notes[x.id];
    // one written shortly before says what there is to say already
    if (
      x.kind === 'know_how' &&
      note !== undefined &&
      note.at >= new Date(Date.parse(was.startedAt) - RECENT_NOTE_DAYS * 86_400_000).toISOString()
    )
      return { ...x, done: { at: note.at, by: note.by, how: 'note' } };
    if (x.kind === 'permission' && !live.some((p) => p.given.permissionId === x.id))
      return { ...x, done: { at: now.toISOString(), by: 'xo', how: 'ended' } };
    return x;
  };
  const known = merge(was.items, present);
  // a permission that ended is no longer on the fresh list, and is done rather than gone
  const ended = was.items.filter((x) => x.kind === 'permission' && x.done === undefined && !known.some((y) => y.id === x.id));
  const items = [...known, ...ended].map(settled);
  const next = await updateDoc<Handover>(store(c), c.workspace.workspaceId, keyOf(id), (cur) =>
    cur === undefined || JSON.stringify(cur.items) === JSON.stringify(items) ? undefined : { ...cur, items: merge(cur.items, items) },
  );
  return next!;
}

export async function settleItem(
  c: Where,
  id: string,
  itemId: string,
  act: 'take' | 'end' | 'not_needed',
  by: string,
  now = new Date(),
): Promise<Handover> {
  const h = await refresh(c, id, now);
  const x = h.items.find((y) => y.id === itemId);
  if (x === undefined) throw new NotFoundError('nothing like this is on the list');
  const refuse = (m: string, reason: string): never => {
    throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
  };
  if (h.closedAt !== undefined) return refuse('this handover is closed', 'closed');
  if (x.done !== undefined) return h;
  if (act === 'take' && by === h.person) return refuse('somebody else takes it: that is what a handover is', 'same_person');
  if (act === 'take' && x.kind === 'permission')
    return refuse('a permission is not taken over: end it, and give it again yourself if you want it', 'permission');
  if (act === 'end' && x.kind !== 'permission') return refuse('only a permission is ended here', 'not_a_permission');
  if (act === 'take' && x.kind === 'goal') await takeGoal(c, x.id, by);
  if (act === 'take' && x.kind === 'due_date') await keepDuty(c, x.id, by);
  if (act === 'take' && x.kind === 'own_word') await keepWord(c, x.id, by);
  if (act === 'end') await end(c, x.id, by, 'the person who gave it is leaving', now);
  const how = act === 'take' ? 'taken' : act === 'end' ? 'ended' : 'not_needed';
  const next = await updateDoc<Handover>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => ({
    ...cur!,
    items: cur!.items.map((y) =>
      y.id === itemId ? { ...y, ...(act === 'take' ? { takenBy: by } : {}), done: { at: now.toISOString(), by, how } } : y,
    ),
  }));
  return next!;
}

export async function closeHandover(c: Where, id: string, by: string, now = new Date()): Promise<Handover> {
  await refresh(c, id, now);
  const next = await updateDoc<Handover>(store(c), c.workspace.workspaceId, keyOf(id), (cur) =>
    cur!.closedAt !== undefined ? undefined : { ...cur!, closedAt: now.toISOString(), closedBy: by },
  );
  return next!;
}
export { KNOW_HOW };
