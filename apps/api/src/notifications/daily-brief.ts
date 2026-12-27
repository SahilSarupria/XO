/**
 * A9 — the daily brief: once a day, by mail, what needs the person, what XO did since the last brief, and what is at risk. It is
 * written from what the platform already records (the person's own tasks, the runs of workflows built from goals and what they
 * sent, the audit log, what runs set aside, the stops and the plan's limits); nothing in it is a new figure.
 *
 * What it promises:
 *  - Opt-in, per person and per workspace, at the hour they choose in their own time zone; at most one a day.
 *  - Only what that person may see: their tasks are the approvals they may decide; the rest is the workspace's activity, which any
 *    member may read. No row, value, address or message body is put in the mail: names of workflows, counts and reasons only.
 *  - A day with nothing to say sends nothing (and says so in the settings).
 *  - Best effort: a mail that cannot go is tried again at the next sweep that day, then left; the brief is never a gate on work.
 */

export interface BriefTask {
  readonly workflow: string;
  readonly summary: string;
  readonly dueAt?: string;
  readonly overdue?: boolean;
  readonly mine?: boolean;
  /** Where it is decided. */
  readonly workflowId?: string;
  readonly runId?: string;
  readonly approvalId?: string;
}
export interface BriefPlanActivity {
  readonly name: string;
  readonly runs: number;
  readonly sent: number;
  readonly records: number;
}
export interface BriefAuditLine {
  readonly event: string;
  /** The id of what it is about. */
  readonly target?: string;
  readonly result: string;
  readonly detail?: Readonly<Record<string, unknown>>;
}
export interface BriefInput {
  readonly now: Date;
  readonly since: Date;
  readonly tasks: readonly BriefTask[];
  readonly plans: readonly BriefPlanActivity[];
  readonly audit: readonly BriefAuditLine[];
  readonly setAside: { readonly total: number; readonly groups: readonly { readonly reason: string; readonly count: number }[] };
  readonly stops: { readonly instance: boolean; readonly workspacePaused: boolean; readonly named: number };
  /** ADR 0112: due dates that are late, or due in the next three days; and, for a firm, the same across its clients (ADR 0113). */
  readonly due?: {
    readonly late: readonly string[];
    readonly soon: readonly string[];
    readonly clients?: { readonly late: number; readonly soon: number; readonly clients: number };
  };
  /** ADR 0116: accounts papers named that nobody has confirmed. ADR 0115: rows a rule left for a person. */
  readonly accounts?: readonly { readonly company: string; readonly shown: string; readonly was: string | null }[];
  readonly ruleRows?: number;
  /** ADR 0118 to 0120: companies that asked a person here, what we said we would do, and whose work stopped. */
  readonly asked?: readonly string[];
  readonly ownWord?: { readonly late: readonly string[]; readonly soon: readonly string[] };
  readonly quiet?: readonly string[];
  /** ADR 0121: lines assistants suggested the team remember, for whoever may accept them. */
  readonly toRemember?: number;
  /** ADR 0126: lines of the team's memory that something here says otherwise than, or whose day has passed. */
  readonly inDoubt?: number;
  /** ADR 0124: work XO has been right in as often as was asked for, and work where somebody has to say which result was right. */
  readonly sides?: { readonly ready: readonly string[]; readonly toSay: readonly string[] };
  /** ADR 0127: finished documents with figures that are not true any more, and how many an assistant handed over that wait. */
  readonly finished?: { readonly wrong: readonly { readonly title: string; readonly figures: number }[]; readonly waiting: number };
  /** ADR 0128: yearly subscriptions to decide about soon, and how much on the moving list is still done there. */
  readonly renewing?: readonly { readonly name: string; readonly decideBy: string; readonly still: number }[];
  /** ADR 0134: what this person asked to be told about and has not looked at yet. */
  readonly news?: readonly {
    readonly watchId: string;
    readonly name: string;
    readonly line: string;
    readonly blind: boolean;
    readonly draftId?: string;
  }[];
  /** ADR 0140: files that came, of a shape that is always done the same way, with something new to ask this person. */
  readonly lists?: readonly { readonly name: string; readonly file: string; readonly asks: number; readonly jobId: string }[];
  /** ADR 0147: people they asked for something: answers to look at, and how many are done since they last looked. */
  readonly gathered?: readonly {
    readonly gatherId: string;
    readonly name: string;
    readonly look: number;
    readonly done: number;
    readonly of: number;
    readonly fresh: number;
    /** Anybody may answer: it is never done, and what is new counts. */
    readonly open?: true;
  }[];
  /** ADR 0145: papers that went into a table of theirs by themselves, and how many values XO wants looked at. */
  readonly papers?: readonly { readonly tableId: string; readonly name: string; readonly added: number; readonly asks: number }[];
  /** ADR 0143: what whole jobs told this person, not looked at yet; and those that wait for a word from whoever started them. */
  readonly jobs?: readonly {
    readonly name: string;
    readonly line: string;
    readonly jobId: string;
    readonly draftId?: string;
    readonly blind?: true;
    readonly asks?: true;
  }[];
  /** The plan's limits near or at their end, in words (U7). */
  readonly limits: readonly string[];
}

export interface DailyBrief {
  readonly since: string;
  readonly until: string;
  readonly needsYou: readonly string[];
  readonly xoDid: readonly string[];
  readonly atRisk: readonly string[];
  readonly empty: boolean;
}

const RUN_EVENTS: ReadonlySet<string> = new Set(['workflow.started', 'workflow.resumed', 'execution.created']);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The first sentence of a summary, without its "Do these?" opening, at most 140 characters. */
const firstSentence = (s: string) => {
  const t = s.replace(/^Do these\?\s*/, '').trim();
  // "…, where “Eligible” is yes: 4 rows: Anika Rao (…" — the rows that follow are detail: say how many, not the first of them
  const rows = /:\s*(\d+)\s+rows?\b/.exec(t);
  if (rows !== null) return `${t.slice(0, rows.index).trim()} (${rows[1]} ${rows[1] === '1' ? 'row' : 'rows'})`.slice(0, 160);
  const end = t.search(/[.?!](\s|$)/);
  return (end > 0 ? t.slice(0, end) : t).slice(0, 140);
};
/** A workflow's name as a lead-in: without a trailing comma or colon of its own. */
const lead = (name: string) => name.trim().replace(/[\s,;:]+$/, '');
const hoursUntil = (iso: string, now: Date) => (Date.parse(iso) - now.getTime()) / 3_600_000;

function whenDue(t: BriefTask, now: Date, timeZone: string): string {
  if (t.overdue === true) return ' (overdue)';
  if (t.dueAt === undefined) return '';
  const h = hoursUntil(t.dueAt, now);
  if (h <= 24) return ` (due ${new Date(t.dueAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone })})`;
  return ` (due ${new Date(t.dueAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone })})`;
}

export function composeBrief(input: BriefInput, timeZone = 'UTC'): DailyBrief {
  const { now } = input;
  const needsYou: string[] = [];
  if (input.tasks.length > 0) {
    const mine = input.tasks.filter((t) => t.mine === true).length;
    needsYou.push(
      `${plural(input.tasks.length, 'approval')} ${input.tasks.length === 1 ? 'waits' : 'wait'} for a decision you may take${mine > 0 ? `, ${mine} of them handed to you` : ''}:`,
    );
    for (const t of input.tasks.slice(0, 5))
      needsYou.push(`  - ${lead(t.workflow)}: ${firstSentence(t.summary)}${whenDue(t, now, timeZone)}`);
    if (input.tasks.length > 5) needsYou.push(`  - and ${input.tasks.length - 5} more`);
  }

  // ADR 0101: another company answered what this workspace asked; its answers wait for a person
  const answered = new Set(input.audit.filter((e) => e.event === 'both_sides.answered').map((e) => e.target)).size;
  if (answered > 0)
    needsYou.push(
      `${plural(answered, 'request')} to another company ${answered === 1 ? 'was' : 'were'} answered: read the answers and take them in.`,
    );

  // ADR 0107: something was settled that shows past answers to be wrong, and nobody has looked back since (the log is newest first)
  const looked = input.audit.findIndex((e) => e.event === 'judgment.past_settled');
  const past = input.audit
    .slice(0, looked < 0 ? undefined : looked)
    .filter((e) => e.event === 'judgment.settled' || e.event === 'judgment.rule_decided')
    .reduce((n, e) => n + Number(e.detail?.['before'] ?? 0), 0);
  if (past > 0)
    needsYou.push(
      `${plural(past, 'past answer')} ${past === 1 ? 'disagrees' : 'disagree'} with what was settled since: look back, and put ${past === 1 ? 'it' : 'them'} right.`,
    );

  // ADR 0104: a test ended, and what it showed waits to be read
  const tests = input.audit.filter((e) => e.event === 'fair_test.finished');
  if (tests.length > 0)
    needsYou.push(`${plural(tests.length, 'fair test')} ended: read what works better, and say whether XO should use it.`);

  // ADR 0111: last month's results wait for a person
  if (input.audit.some((e) => e.event === 'results.ready'))
    needsYou.push('Last month’s results are ready: accept or strike out each line of what XO says it brought in.');

  // ADR 0116, 0115: money that could go to the wrong place comes before everything else
  const accounts = input.accounts ?? [];
  if (accounts.length > 0)
    needsYou.unshift(
      `Confirm before anybody pays: ${accounts
        .slice(0, 5)
        .map(
          (a) => `a paper of ${a.company} names an account ending ${a.shown}${a.was !== null ? `, not the usual one ending ${a.was}` : ''}`,
        )
        .join('; ')}${accounts.length > 5 ? `; and ${accounts.length - 5} more` : ''}.`,
    );
  if ((input.ruleRows ?? 0) > 0)
    needsYou.push(
      `${plural(input.ruleRows!, 'row')} ${input.ruleRows === 1 ? 'waits' : 'wait'} because a rule asks a person: open Exceptions.`,
    );
  const some = (xs: readonly string[]) => `${xs.slice(0, 5).join('; ')}${xs.length > 5 ? `; and ${xs.length - 5} more` : ''}`;
  // ADR 0134: the names of what is watched for, never the rows that were news
  const news = input.news ?? [];
  const fresh = [...new Set(news.filter((x) => !x.blind).map((x) => x.name))];
  if (fresh.length > 0) needsYou.push(`You asked to be told, and there is news: ${some(fresh)}.`);
  const blind = [...new Set(news.filter((x) => x.blind).map((x) => x.name))];
  if (blind.length > 0) needsYou.push(`XO cannot look any more at: ${some(blind)}. Open Home to see why.`);
  const lists = input.lists ?? [];
  if (lists.length > 0)
    needsYou.push(`Done like the last time but for a question: ${some([...new Set(lists.map((x) => x.file))])}. Open XO to answer it.`);
  const gathered = input.gathered ?? [];
  if (gathered.length > 0)
    needsYou.push(
      `Answers from people: ${some(gathered.map((x) => `${x.name}, ${x.open === true ? `${x.fresh} new` : `${x.done} of ${x.of} done`}${x.look > 0 ? `, ${x.look} to look at` : ''}`))}.`,
    );
  const papers = input.papers ?? [];
  if (papers.length > 0)
    needsYou.push(`New papers read: ${some(papers.map((x) => `${x.added} in ${x.name}${x.asks > 0 ? `, ${x.asks} to look at` : ''}`))}.`);
  const jobs = input.jobs ?? [];
  if (jobs.some((x) => x.asks !== true))
    needsYou.push(`From your jobs: ${some(jobs.filter((x) => x.asks !== true).map((x) => `${x.name}: ${x.line}`))}.`);
  if (jobs.some((x) => x.asks === true))
    needsYou.push(`Waiting for a word from you: ${some(jobs.filter((x) => x.asks === true).map((x) => `${x.name}: ${x.line}`))}.`);
  if ((input.asked ?? []).length > 0) needsYou.push(`Asked from outside and waiting for a person: ${some(input.asked!)}.`);
  if ((input.ownWord?.soon ?? []).length > 0) needsYou.push(`We said we would, in the next three days: ${some(input.ownWord!.soon)}.`);
  if ((input.toRemember ?? 0) > 0)
    needsYou.push(
      `${plural(input.toRemember!, 'thing')} an assistant suggested the team remember ${input.toRemember === 1 ? 'waits' : 'wait'}: open Team memory.`,
    );
  if ((input.inDoubt ?? 0) > 0)
    needsYou.push(`${plural(input.inDoubt!, 'line')} of the team’s memory may not be true any more: open Team memory and say.`);
  for (const d of (input.finished?.wrong ?? []).slice(0, 5))
    needsYou.push(
      `“${d.title}” has ${plural(d.figures, 'figure')} that ${d.figures === 1 ? 'is' : 'are'} not true any more: put it right under Finished documents.`,
    );
  if ((input.finished?.waiting ?? 0) > 0)
    needsYou.push(
      `${plural(input.finished!.waiting, 'document')} an assistant handed over ${input.finished!.waiting === 1 ? 'waits' : 'wait'} to be kept.`,
    );
  if ((input.sides?.ready ?? []).length > 0)
    needsYou.push(`XO has matched often enough to take over: ${some(input.sides!.ready)}. You decide, under Work, Side by side.`);
  if ((input.sides?.toSay ?? []).length > 0)
    needsYou.push(`Two results differ, and a person says which was right: ${some(input.sides!.toSay)}.`);
  // ADR 0112, 0113: work that comes back
  const due = input.due;
  if (due !== undefined && due.soon.length > 0)
    needsYou.push(
      `Due in the next three days: ${due.soon.slice(0, 5).join('; ')}${due.soon.length > 5 ? `; and ${due.soon.length - 5} more` : ''}.`,
    );
  if (due?.clients !== undefined && due.clients.soon > 0)
    needsYou.push(
      `Across your clients, ${plural(due.clients.soon, 'due date')} ${due.clients.soon === 1 ? 'falls' : 'fall'} in the next three days.`,
    );

  const xoDid: string[] = [];
  for (const p of [...input.plans].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name))) {
    if (p.runs === 0) continue;
    const parts = [`ran ${p.runs === 1 ? 'once' : `${p.runs} times`}`];
    if (p.records > 0) parts.push(`went through ${plural(p.records, 'row')}`);
    if (p.sent > 0) parts.push(`sent ${plural(p.sent, 'message')}`);
    xoDid.push(`${p.name}: ${parts.join(', ')}.`);
  }
  // ADR 0105: what XO sent under a permission it earned
  const trusted = input.audit.filter((e) => e.event === 'earned_trust.used').reduce((n, e) => n + Number(e.detail?.['sent'] ?? 0), 0);
  if (trusted > 0) xoDid.push(`Sent ${plural(trusted, 'reminder')} under the permission you gave it.`);
  const finished = input.audit.filter(
    (e) =>
      RUN_EVENTS.has(e.event) && e.result === 'succeeded' && (e.detail?.['status'] === 'succeeded' || e.detail?.['status'] === 'completed'),
  ).length;
  if (finished > 0) xoDid.push(`${plural(finished, 'other workflow run')} finished.`);
  const desks = input.audit.filter((e) => e.event === 'extension.ran').length;
  if (desks > 0) xoDid.push(`Workflows set up from a goal were brought up to date ${desks === 1 ? 'once' : `${desks} times`}.`);
  const decided = input.audit.filter((e) => e.event === 'constructed_workflow.decided').length;
  if (decided > 0) xoDid.push(`${plural(decided, 'decision')} ${decided === 1 ? 'was' : 'were'} recorded on waiting steps.`);

  // ADR 0102: goals whose course changed since the last brief, by where each stands now
  const course = new Map<string, string>();
  for (const e of [...input.audit].reverse())
    if (e.event === 'kept_goal.course_changed') course.set(e.target ?? '', String(e.detail?.['is'] ?? ''));
  const goals = (...states: string[]) => [...course.values()].filter((x) => states.includes(x)).length;
  if (goals('reached') > 0) xoDid.push(`${plural(goals('reached'), 'goal')} ${goals('reached') === 1 ? 'was' : 'were'} reached.`);

  const atRisk: string[] = [];
  const off = goals('behind', 'not_moving', 'missed', 'slipped');
  if (off > 0)
    atRisk.push(
      `${plural(off, 'goal')} ${off === 1 ? 'is' : 'are'} off course: open Goals to see what is holding ${off === 1 ? 'it' : 'them'} back.`,
    );
  const lost = input.audit.filter((e) => e.event === 'earned_trust.ended' && e.detail?.['byMistake'] === true).length;
  if (lost > 0) atRisk.push('A reminder XO sent by itself was wrong or bounced: it asks before every one again.');
  // ADR 0110: a permission is a person's word, and ends with them
  if (input.audit.some((e) => e.event === 'earned_trust.ended' && e.detail?.['left'] === true))
    atRisk.push('XO stopped sending reminders by itself: the person who allowed it is no longer here. Somebody else can allow it again.');
  if (due !== undefined && due.late.length > 0)
    atRisk.push(`Late: ${due.late.slice(0, 5).join('; ')}${due.late.length > 5 ? `; and ${due.late.length - 5} more` : ''}.`);
  if (due?.clients !== undefined && due.clients.late > 0)
    atRisk.push(
      `${plural(due.clients.late, 'due date')} ${due.clients.late === 1 ? 'is' : 'are'} late at ${plural(due.clients.clients, 'client')}: open Clients.`,
    );
  for (const p of (input.renewing ?? []).slice(0, 5))
    atRisk.push(
      `${p.name} renews unless somebody says so by ${p.decideBy}. ${p.still === 0 ? 'Nothing on the moving list is done there any more.' : `${plural(p.still, 'piece')} of work on the moving list ${p.still === 1 ? 'is' : 'are'} still done there.`}`,
    );
  if ((input.ownWord?.late ?? []).length > 0) atRisk.push(`We said we would, and the day has passed: ${some(input.ownWord!.late)}.`);
  if ((input.quiet ?? []).length > 0) atRisk.push(`Gone quiet: ${some(input.quiet!)}.`);
  const overdue = input.tasks.filter((t) => t.overdue === true).length;
  const dueSoon = input.tasks.filter((t) => t.overdue !== true && t.dueAt !== undefined && hoursUntil(t.dueAt, now) <= 24).length;
  if (overdue > 0)
    atRisk.push(
      `${plural(overdue, 'approval')} ${overdue === 1 ? 'is' : 'are'} overdue; ${overdue === 1 ? 'it goes' : 'they go'} to the person your workspace names for overdue approvals.`,
    );
  if (dueSoon > 0) atRisk.push(`${plural(dueSoon, 'approval')} ${dueSoon === 1 ? 'is' : 'are'} due in the next day.`);
  const failed = input.audit.filter((e) => RUN_EVENTS.has(e.event) && e.result === 'failed').length;
  if (failed > 0) atRisk.push(`${plural(failed, 'run')} failed.`);
  if (input.setAside.total > 0) {
    const top = input.setAside.groups
      .slice(0, 3)
      .map((g) => `${g.reason} (${g.count})`)
      .join('; ');
    atRisk.push(`${plural(input.setAside.total, 'item')} ${input.setAside.total === 1 ? 'was' : 'were'} set aside by runs: ${top}.`);
  }
  if (input.stops.instance) atRisk.push('Everything on this XO is stopped: nothing can start until whoever runs it releases it.');
  else if (input.stops.workspacePaused)
    atRisk.push('This workspace is paused: nothing starts, by hand or on a schedule, until someone resumes it.');
  else if (input.stops.named > 0)
    atRisk.push(`${plural(input.stops.named, 'emergency stop')} ${input.stops.named === 1 ? 'is' : 'are'} on.`);
  atRisk.push(...input.limits);

  return {
    since: input.since.toISOString(),
    until: now.toISOString(),
    needsYou,
    xoDid,
    atRisk,
    empty: needsYou.length === 0 && xoDid.length === 0 && atRisk.length === 0,
  };
}

/** The mail: a subject that says the most pressing thing, and plain text in three parts. */
export function briefMail(b: DailyBrief, workspaceName: string, link: string | undefined): { subject: string; text: string } {
  const where = workspaceName.replace(/[\r\n]+/g, ' ').slice(0, 120);
  const waiting = b.needsYou.length > 0 ? b.needsYou[0]!.replace(/:$/, '') : undefined;
  const subject =
    waiting !== undefined
      ? `${where}: ${waiting.split(' for a decision')[0]!}`
      : b.atRisk.length > 0
        ? `${where}: ${plural(b.atRisk.length, 'thing')} to look at`
        : `${where}: what XO did`;
  const section = (title: string, lines: readonly string[], none: string) => [title, ...(lines.length > 0 ? lines : [none]), ''];
  const text = [
    `Your daily brief for "${where}".`,
    '',
    ...section('What needs you', b.needsYou, 'Nothing waits for you.'),
    ...section('What XO did since the last brief', b.xoDid, 'Nothing ran.'),
    ...section('What is at risk', b.atRisk, 'Nothing XO can see.'),
    link !== undefined ? `Open XO: ${link}` : 'Open XO to see more.',
    '',
    'You get this because you asked for a daily brief in this workspace. Turn it off in Settings, Notifications.',
  ].join('\n');
  return { subject: subject.slice(0, 160), text };
}

// ---- the person's choice

export interface BriefPreference {
  readonly on: boolean;
  /** The hour of the day it is sent, 0–23, in `timeZone`. */
  readonly hour: number;
  readonly timeZone: string;
  /** The local day (YYYY-MM-DD) of the last brief sent or passed over as empty. */
  readonly lastDay?: string;
  /** When the last brief was sent, for "since the last brief". */
  readonly lastSentAt?: string;
}

export const DEFAULT_BRIEF: BriefPreference = { on: false, hour: 8, timeZone: 'Asia/Kolkata' };

export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz.length > 0 && tz.length <= 64;
  } catch {
    return false;
  }
}

/** The local day and hour at `now` in `timeZone`. */
export function localDayHour(now: Date, timeZone: string): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** A brief is due when it is on, the chosen hour has come in the person's time zone, and none went (or was passed over) today. */
export function briefDue(p: BriefPreference, now: Date): { due: boolean; day: string } {
  const { day, hour } = localDayHour(now, p.timeZone);
  return { due: p.on && hour >= p.hour && p.lastDay !== day, day };
}

/**
 * A choice turned on (or moved) after today's hour has passed starts tomorrow: the first brief is never a surprise at an odd hour.
 */
export function startingDay(p: BriefPreference, now: Date): string | undefined {
  const { day, hour } = localDayHour(now, p.timeZone);
  return hour >= p.hour ? day : undefined;
}
