/** ADR 0132 — what waits for this person, as cards: what it is, how much of it, and where it is decided. The same reading as the brief. */
import type { BriefInput, BriefTask } from '../notifications/daily-brief.js';

export type WaitingKind =
  | 'news'
  | 'approval'
  | 'account'
  | 'rows'
  | 'question'
  | 'promise'
  | 'due'
  | 'document'
  | 'side'
  | 'memory'
  | 'renewal'
  | 'list'
  | 'papers'
  | 'people'
  | 'job';
export interface WaitingCard {
  readonly kind: WaitingKind;
  readonly title: string;
  readonly line?: string;
  readonly count?: number;
  readonly late?: true;
  readonly dueAt?: string;
  readonly mine?: true;
  readonly workflowId?: string;
  readonly runId?: string;
  readonly approvalId?: string;
  readonly watchId?: string;
  readonly draftId?: string;
  readonly jobId?: string;
  readonly tableId?: string;
  readonly gatherId?: string;
}
export const WAITING_SHOWN = 12;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lead = (s: string) => s.trim().replace(/[\s,;:]+$/, '');
const some = (xs: readonly string[]) => `${xs.slice(0, 3).join('; ')}${xs.length > 3 ? `; and ${xs.length - 3} more` : ''}`;
function approval(t: BriefTask): WaitingCard {
  const s = t.summary
    .replace(/^Do these\?\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    kind: 'approval',
    title: lead(t.workflow),
    line: s.length > 180 ? `${s.slice(0, 177)}…` : s,
    ...(t.overdue === true ? { late: true as const } : {}),
    ...(t.dueAt !== undefined ? { dueAt: t.dueAt } : {}),
    ...(t.mine === true ? { mine: true as const } : {}),
    ...(t.workflowId !== undefined ? { workflowId: t.workflowId } : {}),
    ...(t.runId !== undefined ? { runId: t.runId } : {}),
    ...(t.approvalId !== undefined ? { approvalId: t.approvalId } : {}),
  };
}
/** What could go wrong first, then what is late, then the rest in the order the brief has it. */
export function waitingCards(b: BriefInput): WaitingCard[] {
  const out: WaitingCard[] = [];
  for (const a of b.accounts ?? [])
    out.push({
      kind: 'account',
      title: a.company,
      line: `A paper names an account ending ${a.shown}${a.was !== null ? `, not the usual one ending ${a.was}` : ''}. Confirm it before anybody pays.`,
      late: true,
    });
  out.push(...b.tasks.map(approval).sort((x, y) => Number(y.late ?? false) - Number(x.late ?? false)));
  // ADR 0134: one card for each thing somebody asked to be told, with the latest of it
  const watched = new Set<string>();
  for (const x of b.news ?? []) {
    if (watched.has(x.watchId)) continue;
    watched.add(x.watchId);
    out.push({
      kind: 'news',
      title: x.name,
      line: x.line,
      watchId: x.watchId,
      ...(x.draftId !== undefined ? { draftId: x.draftId } : {}),
      ...(x.blind ? { late: true as const } : {}),
    });
  }
  // ADR 0140: a file done like the last one, but for what no file before it had
  for (const x of b.lists ?? [])
    out.push({
      kind: 'list',
      title: x.file,
      line: `Done like the last time. ${plural(x.asks, 'thing')} to ask.`,
      count: x.asks,
      jobId: x.jobId,
    });
  // ADR 0145: papers that came by themselves and are in their table already
  for (const x of b.papers ?? [])
    out.push({
      kind: 'papers',
      title: x.name,
      line: `${plural(x.added, 'new paper')} read. ${x.asks > 0 ? `${plural(x.asks, 'value')} to look at.` : 'Nothing to ask.'}`,
      count: x.added,
      tableId: x.tableId,
    });
  // ADR 0147: people they asked, where an answer is odd or everybody is done
  for (const x of b.gathered ?? [])
    out.push({
      kind: 'people',
      title: x.name,
      line: `${x.open === true ? `${plural(x.fresh, 'new answer')}.` : x.done === x.of ? 'Everybody is done.' : `${x.done} of ${x.of} done.`}${x.look > 0 ? ` ${plural(x.look, 'answer')} to look at.` : ''}`,
      count: x.look > 0 ? x.look : x.fresh,
      gatherId: x.gatherId,
    });
  // ADR 0143: what a job told them, or what it waits to hear
  for (const x of b.jobs ?? [])
    out.push({
      kind: 'job',
      title: x.name,
      line: x.line,
      jobId: x.jobId,
      ...(x.draftId !== undefined ? { draftId: x.draftId } : {}),
      ...(x.blind === true ? { late: true as const } : {}),
    });
  const late = b.due?.late ?? [];
  if (late.length > 0)
    out.push({
      kind: 'due',
      title: plural(late.length, 'due date is late', 'due dates are late'),
      line: some(late),
      count: late.length,
      late: true,
    });
  const word = b.ownWord;
  if ((word?.late ?? []).length > 0)
    out.push({ kind: 'promise', title: 'We said we would, and are late', line: some(word!.late), count: word!.late.length, late: true });
  if ((b.ruleRows ?? 0) > 0)
    out.push({
      kind: 'rows',
      title: plural(b.ruleRows!, 'row needs a person', 'rows need a person'),
      line: 'A rule left them for you to say.',
      count: b.ruleRows!,
    });
  if ((b.asked ?? []).length > 0)
    out.push({ kind: 'question', title: plural(b.asked!.length, 'question from outside'), line: some(b.asked!), count: b.asked!.length });
  if ((b.due?.soon ?? []).length > 0)
    out.push({ kind: 'due', title: 'Due in three days', line: some(b.due!.soon), count: b.due!.soon.length });
  if ((word?.soon ?? []).length > 0)
    out.push({ kind: 'promise', title: 'We said we would, soon', line: some(word!.soon), count: word!.soon.length });
  for (const d of b.finished?.wrong ?? [])
    out.push({
      kind: 'document',
      title: d.title,
      line: `${plural(d.figures, 'figure')} in it ${d.figures === 1 ? 'is' : 'are'} not true any more.`,
      count: d.figures,
    });
  if ((b.finished?.waiting ?? 0) > 0)
    out.push({
      kind: 'document',
      title: plural(b.finished!.waiting, 'document to keep', 'documents to keep'),
      line: 'An assistant handed them over.',
      count: b.finished!.waiting,
    });
  if ((b.sides?.ready ?? []).length > 0)
    out.push({ kind: 'side', title: 'XO could take over', line: some(b.sides!.ready), count: b.sides!.ready.length });
  if ((b.sides?.toSay ?? []).length > 0)
    out.push({ kind: 'side', title: 'Two results differ', line: some(b.sides!.toSay), count: b.sides!.toSay.length });
  const memory = (b.toRemember ?? 0) + (b.inDoubt ?? 0);
  if (memory > 0)
    out.push({
      kind: 'memory',
      title: plural(memory, 'thing to check in the team’s memory', 'things to check in the team’s memory'),
      count: memory,
    });
  for (const r of b.renewing ?? []) out.push({ kind: 'renewal', title: r.name, line: `Renews soon: decide by ${r.decideBy}.` });
  return out;
}
