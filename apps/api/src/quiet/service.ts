/**
 * ADR 0120 — companies whose work usually comes and has stopped. A customer who leaves seldom says so.
 *
 *   quiet/<co_…>.json   what a person said happened, each time it was asked: they left and why, a pause, the season, or something else
 *
 * How often work comes from a company is read from the days of its lines in each ledger; nothing else is kept. Nothing is said about a
 * company with no rhythm, and nothing is missing from a stretch the ledger does not reach yet. It is no score, and XO writes to nobody.
 */
import { partyKey } from '@xo/agreements';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { rhythmOf, type Rhythm } from '@xo/rhythm';
import type { Here } from '../companies/known.js';
import { companySubject } from '../know-how/service.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';

export const WHY = ['left', 'paused', 'season', 'other'] as const;
export type Why = (typeof WHY)[number];
/** Asked again after so many days when nothing came: a pause or a season ends, a company that left does not. */
export const ASK_AGAIN: Readonly<Record<Why, number | undefined>> = { left: undefined, paused: 90, season: 180, other: 90 };
const BACK_FOR = 60;

export interface SaidWhy {
  readonly at: string;
  readonly by: string;
  readonly ledgerId: string;
  readonly why: Why;
  readonly text: string;
  /** The last day anything had come when this was said: anything later means they came back. */
  readonly last: string;
  readonly until?: string;
}
interface QuietDoc {
  readonly schema: 'xo.quiet.v1';
  readonly companyId: string;
  readonly company: string;
  readonly said: readonly SaidWhy[];
}
const store = (c: Here) => workspaceStateStore(c.workspace, c.dataConfig);
const docs = (c: Here) => listDocs<QuietDoc>(store(c), 'quiet');
const DAY = 86_400_000;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[s.length >> 1]! : (s[(s.length >> 1) - 1]! + s[s.length >> 1]!) / 2;
};

export interface CompanyRhythm {
  readonly companyId: string;
  readonly company: string;
  readonly ledgerId: string;
  readonly ledger: string;
  readonly currency: string;
  readonly rhythm: Rhythm;
  /** What usually comes at a time. */
  readonly each: number;
  readonly said?: SaidWhy;
  /** `quiet`: nobody has said why; `explained`: somebody has; `back`: something came after that. */
  readonly state: Rhythm['state'] | 'explained' | 'back';
}
/** How work comes from every company, in every ledger. */
export async function rhythms(c: Here, now = new Date()): Promise<CompanyRhythm[]> {
  const today = now.toISOString().slice(0, 10);
  const said = new Map((await docs(c)).map((d) => [d.companyId, d.said]));
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const out: CompanyRhythm[] = [];
  for (const d of await ledgers.list()) {
    const st = await ledgers.stateAt(d.ledgerId, d.policy, today);
    const by = new Map<string, { company: string; days: Map<string, number> }>();
    for (const x of st.expected) {
      const on = x.dueDate ?? (x.period !== undefined && /^\d{4}-\d{2}$/.test(x.period) ? `${x.period}-01` : undefined);
      if (on === undefined || x.status === 'reversed') continue;
      const k = by.get(partyKey(x.party)) ?? { company: x.party, days: new Map<string, number>() };
      k.days.set(on, (k.days.get(on) ?? 0) + x.amount);
      by.set(partyKey(x.party), k);
    }
    if (by.size === 0) continue;
    // how far the records reach: the second latest day any company has, so one line far ahead moves nothing; with a single company,
    // the day the ledger last took anything in
    const lasts = [...by.values()]
      .map(
        (k) =>
          [...k.days.keys()]
            .filter((x) => x <= today)
            .sort()
            .at(-1) ?? '',
      )
      .sort();
    const recorded = (await ledgers.events(d.ledgerId)).reduce((m, e) => (e.type === 'expected.recorded' && e.at > m ? e.at : m), '');
    const reach = lasts.length > 1 ? lasts.at(-2)! : recorded.slice(0, 10);
    const front = reach < today ? reach : today;
    for (const k of by.values()) {
      // its own latest counts, also where it is past what the others reach
      const latest =
        [...k.days.keys()]
          .filter((x) => x <= today)
          .sort()
          .at(-1) ?? '';
      const rhythm = rhythmOf([...k.days.keys()], latest > front ? latest : front);
      if (rhythm === undefined) continue;
      const companyId = companySubject(k.company).id;
      const last = (said.get(companyId) ?? []).filter((s) => s.ledgerId === d.ledgerId).at(-1);
      const back = last !== undefined && rhythm.last > last.last;
      const holds = last !== undefined && !back && (last.until === undefined || today <= last.until);
      out.push({
        companyId,
        company: k.company,
        ledgerId: d.ledgerId,
        ledger: d.name,
        currency: d.policy.currency,
        rhythm,
        each: r2(median([...k.days.values()])),
        ...(last !== undefined ? { said: last } : {}),
        state:
          rhythm.state === 'quiet' && !back
            ? holds
              ? 'explained'
              : 'quiet'
            : back && rhythm.last > plus(today, -BACK_FOR)
              ? 'back'
              : rhythm.state,
      });
    }
  }
  const lost = (x: CompanyRhythm) => x.each * (x.rhythm.missed ?? 0);
  return out.sort((a, b) => lost(b) - lost(a) || a.company.localeCompare(b.company));
}
export const goneQuiet = async (c: Here, now = new Date()): Promise<CompanyRhythm[]> =>
  (await rhythms(c, now)).filter((x) => x.state === 'quiet');

/** A person says what happened. It is kept: over the years it is why companies leave. */
export async function sayWhy(
  c: Here,
  companyId: string,
  i: { readonly ledgerId: string; readonly why: Why; readonly text: string; readonly until?: string },
  by: string,
  now = new Date(),
): Promise<CompanyRhythm> {
  const find = async () => (await rhythms(c, now)).find((x) => x.companyId === companyId && x.ledgerId === i.ledgerId);
  const x = await find();
  if (x === undefined) throw new NotFoundError('nothing is known of how work comes from this company there');
  if (x.rhythm.state !== 'quiet')
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `${x.company} is not quiet: something came as usual`, {
      context: { reason: 'not_quiet' },
    });
  const days = ASK_AGAIN[i.why];
  const until = i.until ?? (days !== undefined ? plus(now.toISOString().slice(0, 10), days) : undefined);
  const said: SaidWhy = {
    at: now.toISOString(),
    by,
    ledgerId: i.ledgerId,
    why: i.why,
    text: i.text,
    last: x.rhythm.last,
    ...(until !== undefined ? { until } : {}),
  };
  await updateDoc<QuietDoc>(store(c), c.workspace.workspaceId, `quiet/${companyId}.json`, (cur) => ({
    schema: 'xo.quiet.v1',
    companyId,
    company: cur?.company ?? x.company,
    said: [...(cur?.said ?? []), said].slice(-50),
  }));
  return (await find())!;
}
/** Every reason ever given, the latest first. */
export const allWhy = async (c: Here): Promise<(SaidWhy & { readonly companyId: string; readonly company: string })[]> =>
  (await docs(c))
    .flatMap((d) => d.said.map((s) => ({ ...s, companyId: d.companyId, company: d.company })))
    .sort((a, b) => b.at.localeCompare(a.at));
