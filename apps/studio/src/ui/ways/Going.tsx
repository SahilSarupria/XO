/** ADR 0135 — everything XO keeps going, and what it finished: to be seen at a glance, not read. */
import { useMemo, useState } from 'react';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { RecentPlanRunView } from '../../platform/wire-constructed';
import type { DoneWire } from '../../platform/wire-ways';
import { Icon, type IconName } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { ART } from '../pictures/art';
import { formatAgo, loadedValue, Spinner } from '../primitives';
import { useSession } from '../session';
import { EveryTime } from '../lists/EveryTime';
import { Growing } from '../papers/Growing';
import { NewsCard } from './Told';
import { Lane, useWholeJobs } from '../whole/Lanes';
import { Gatherings, useGatherings } from '../gather/PeopleCard';
import { Plans, usePlacings } from '../placing/PlacingCard';
import { Roads, useRoads } from '../roads/RoadCard';
import { Choices, useOpenChoices } from '../choices/ChoiceCard';
import { Sums, useSums } from '../sums/SumCard';
import { Meetings, useMeetings } from '../meetings/MeetingCard';
import { Routines, useRoutines } from '../routines/RoutineCard';
import { Prints, usePrints } from '../prints/PrintCard';
import { Piles, usePiles } from '../voices/PileCard';
import { Tracks, useTracks } from '../tracks/TrackCard';
import '../../styles/ways.css';

const FINE = new Set(['completed', 'succeeded']);
const BAD = new Set(['failed']);
const toneOf = (r: RecentPlanRunView) => (r.waiting > 0 ? 'wait' : FINE.has(r.state) ? 'ok' : BAD.has(r.state) ? 'bad' : 'off');
const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;

export function GoingCard(props: { see: SeeActions }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const flows = useQuery(wsKey(ws, 'constructed-workflows'), () => client.constructedWorkflows(ws));
  const runs = loadedValue(useQuery(wsKey(ws, 'constructed-runs-recent'), () => client.recentPlanRuns(ws)).state) ?? [];
  const goals = loadedValue(useQuery(wsKey(ws, 'kept-goals'), () => client.keptGoals(ws)).state) ?? [];
  const watches = loadedValue(useQuery(wsKey(ws, 'watches'), () => client.watches(ws)).state) ?? [];
  const recipes = loadedValue(useQuery(wsKey(ws, 'list-recipes'), () => client.listRecipes(ws)).state) ?? [];
  // tables that take in the next paper by themselves
  const piles = (loadedValue(useQuery(wsKey(ws, 'papers'), () => client.papers(ws)).state) ?? []).filter((p) => p.every);
  const all = useWholeJobs(ws);
  const asked = useGatherings(ws).filter((g) => !g.over);
  // the letters of those who are asked for something are seen there, not as a job of their own
  const jobs = all.filter((j) => j.gather === undefined && j.board === undefined);
  const plans = usePlacings(ws).filter((x) => !x.over);
  const roads = useRoads(ws);
  const choices = useOpenChoices(ws);
  const sums = useSums(ws);
  const meetings = useMeetings(ws);
  const routines = useRoutines(ws);
  const tracks = useTracks(ws);
  const prints = usePrints(ws);
  const voices = usePiles(ws);
  if (flows.state.phase === 'loading') return <Spinner label="Looking at what is going on" />;
  const on = (loadedValue(flows.state) ?? []).filter((w) => w.replacedBy === undefined && w.partOf === undefined);
  const open = goals.filter((g) => g.open);
  const waiting = see.plans.length;
  if (
    sums.length +
      meetings.length +
      routines.length +
      tracks.length +
      prints.length +
      voices.length +
      choices.length +
      roads.length +
      plans.length +
      on.length +
      jobs.length +
      asked.length +
      open.length +
      watches.length +
      recipes.length +
      piles.length ===
    0
  )
    return (
      <div className="ask-clear">
        {ART.work}
        <p>Nothing is going yet. Say what you want done, and XO shows you the ways.</p>
      </div>
    );
  return (
    <div className="wy-going">
      <ul className="wy-sum" aria-label="In all">
        {(
          [
            ['split', jobs.length, 'job', 'jobs'],
            ['tasks', plans.length + roads.length, 'plan', 'plans'],
            ['split', choices.length, 'choice', 'choices'],
            ['chart', sums.length, 'calculator', 'calculators'],
            ['inbox', meetings.length, 'meeting', 'meetings'],
            ['pin', tracks.length, 'thing kept track of', 'things kept track of'],
            ['file', prints.length, 'letter or contract', 'letters and contracts'],
            ['text', voices.length, 'pile of comments', 'piles of comments'],
            ['check', routines.length, 'list', 'lists'],
            [
              'user',
              asked.reduce((k, g) => k + (g.mode === 'list' ? g.count.people - g.count.done - g.count.off : 0), 0),
              'still to answer',
              'still to answer',
            ],
            ['work', on.length, 'workflow', 'workflows'],
            ['goal', open.length, 'goal', 'goals'],
            ['eye', watches.length, 'thing watched', 'things watched'],
            ['table', recipes.length, 'kind of file', 'kinds of files'],
            ['file', piles.length, 'table of papers', 'tables of papers'],
            ['hand', waiting, 'waiting for you', 'waiting for you'],
          ] as const
        )
          .filter(([, k]) => k > 0)
          .map(([icon, k, one, many]) => (
            <li key={one} data-wait={icon === 'hand'}>
              <Icon name={icon as IconName} size={18} />
              <b>{k}</b>
              <span>{k === 1 ? one : many}</span>
            </li>
          ))}
      </ul>
      {jobs.length > 0 ? (
        <ul className="wj-lanes bare-list" aria-label="Jobs">
          {jobs.slice(0, 12).map((j) => (
            <li key={j.jobId}>
              <Lane job={j} onOpen={() => see.ask(j.name)} />
            </li>
          ))}
        </ul>
      ) : null}
      {roads.length > 0 ? <Roads all={roads} see={see} /> : null}
      {choices.length > 0 ? <Choices all={choices} see={see} /> : null}
      {meetings.length > 0 ? <Meetings all={meetings} see={see} /> : null}
      {prints.length > 0 ? <Prints all={prints} see={see} heading="Letters and contracts" /> : null}
      {voices.length > 0 ? <Piles all={voices} see={see} heading="What people say" /> : null}
      {tracks.length > 0 ? <Tracks all={tracks} see={see} heading="Kept track of" /> : null}
      {routines.length > 0 ? <Routines all={routines} see={see} heading="Lists people go through" /> : null}
      {sums.length > 0 ? <Sums all={sums} see={see} /> : null}
      {plans.length > 0 ? <Plans all={plans} see={see} /> : null}
      {asked.length > 0 ? <Gatherings all={asked} see={see} /> : null}
      {on.length > 0 ? (
        <ul className="wy-lanes" aria-label="Workflows">
          {on.slice(0, 12).map((w) => {
            const mine = runs
              .filter((r) => r.workflowId === w.workflowId)
              .slice(0, 12)
              .reverse();
            const last = mine.at(-1);
            const wait = see.plans.some((p) => p.workflowId === w.workflowId);
            return (
              <li key={w.workflowId}>
                <button type="button" onClick={() => see.open(wait ? 'tasks' : 'work')}>
                  <span className="wy-lane-icon">
                    <Icon name={w.runsOnItsOwn === true ? 'clock' : 'work'} size={18} />
                  </span>
                  <span className="wy-lane-name">
                    <b>{w.name}</b>
                    <small>
                      {wait
                        ? 'Waiting for you'
                        : last !== undefined
                          ? `Last ${formatAgo(last.at)}`
                          : w.runsOnItsOwn === true
                            ? 'Runs by itself'
                            : 'Not run yet'}
                    </small>
                  </span>
                  <span
                    className="wy-runs"
                    role="img"
                    aria-label={
                      mine.length === 0
                        ? 'No runs yet'
                        : `${n(mine.length, 'run')}, ${mine.filter((r) => toneOf(r) === 'ok').length} finished well`
                    }
                  >
                    {mine.map((r) => (
                      <i key={r.runId} data-tone={toneOf(r)} />
                    ))}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {open.length > 0 ? (
        <ul className="wy-rings" aria-label="Goals">
          {open.slice(0, 8).map((g) => (
            <li key={g.goalId}>
              <button type="button" onClick={() => see.open('goals')}>
                <Ring share={g.progress} />
                <b>{g.title}</b>
                <small>{Math.round(g.progress * 100)}% there</small>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {recipes.length > 0 ? <EveryTime recipes={recipes} see={see} /> : null}
      {piles.length > 0 ? <Growing piles={piles} see={see} /> : null}
      {watches.length > 0 ? (
        <section className="wy-noticed" aria-label="Watched for you">
          {watches.slice(0, 8).map((w) => (
            <NewsCard key={w.watchId} watch={w} see={see} onChanged={() => cache?.invalidate(wsKey(ws, 'watches'))} />
          ))}
        </section>
      ) : null}
    </div>
  );
}
function Ring(props: { share: number }) {
  const s = Math.max(0, Math.min(1, props.share));
  const c = 2 * Math.PI * 20;
  return (
    <svg className="wy-ring" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="20" />
      {s > 0 ? <circle data-on="true" cx="24" cy="24" r="20" strokeDasharray={`${c * s} ${c}`} transform="rotate(-90 24 24)" /> : null}
    </svg>
  );
}

const PIECE: Readonly<Record<string, { readonly icon: IconName; readonly one: string; readonly many: string }>> = {
  email: { icon: 'mail', one: 'email sent', many: 'emails sent' },
  change: { icon: 'pen', one: 'change made', many: 'changes made' },
  row: { icon: 'out', one: 'row handed over', many: 'rows handed over' },
  list: { icon: 'table', one: 'list made', many: 'lists made' },
  reminder: { icon: 'clock', one: 'reminder sent', many: 'reminders sent' },
  told: { icon: 'bell', one: 'thing noticed', many: 'things noticed' },
  page: { icon: 'pen', one: 'page written', many: 'pages written' },
  paper: { icon: 'file', one: 'paper read', many: 'papers read' },
  person: { icon: 'user', one: 'person gave everything', many: 'people gave everything' },
  calculator: { icon: 'chart', one: 'calculator kept for the team', many: 'calculators kept for the team' },
  enquiry: { icon: 'mail', one: 'price asked for on your page', many: 'prices asked for on your page' },
  meeting: { icon: 'inbox', one: 'meeting kept and followed', many: 'meetings kept and followed' },
  routine: { icon: 'check', one: 'month a list was gone through', many: 'months lists were gone through' },
  print: { icon: 'file', one: 'letter or contract kept', many: 'letters and contracts kept' },
  voices: { icon: 'text', one: 'month what people told you was sorted', many: 'months what people told you was sorted' },
  track: { icon: 'pin', one: 'month something was kept track of', many: 'months things were kept track of' },
  decision: { icon: 'split', one: 'decision made, with its reasons', many: 'decisions made, with their reasons' },
  plan: { icon: 'clock', one: 'plan made', many: 'plans made' },
};
const monthName = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const before = (m: string) => {
  const t = new Date(`${m}-01T00:00:00Z`);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
};
const timeOf = (min: number) => (min < 60 ? `${min} minutes` : `${(Math.round(min / 6) / 10).toLocaleString('en-GB')} hours`);

/** What XO finished in a month: counted when it was done and stayed done. */
export function DidCard(props: { done: DoneWire; see: SeeActions }) {
  const { client } = useSession();
  const [d, setD] = useState(props.done);
  const [busy, setBusy] = useState(false);
  const first = props.done.month;
  const days = useMemo(() => {
    const last = new Date(Date.UTC(Number(d.month.slice(0, 4)), Number(d.month.slice(5, 7)), 0)).getUTCDate();
    const by = new Map(d.days.map((x) => [x.day, x.count]));
    return Array.from({ length: last }, (_, i) => {
      const day = `${d.month}-${String(i + 1).padStart(2, '0')}`;
      return { day, count: by.get(day) ?? 0 };
    });
  }, [d]);
  const top = Math.max(1, ...days.map((x) => x.count));
  const most = Math.max(1, ...d.from.map((x) => x.count));
  async function go(month: string) {
    setBusy(true);
    const r = await client.workDone(props.see.workspaceId, month);
    setBusy(false);
    if (r.ok) setD(r.value);
  }
  return (
    <article className="wy-card wy-did" aria-label={`What XO did in ${monthName(d.month)}`} aria-busy={busy}>
      <header className="wy-did-head">
        <button type="button" aria-label="The month before" disabled={busy} onClick={() => void go(before(d.month))}>
          <Icon name="back" size={16} />
        </button>
        <h4>{monthName(d.month)}</h4>
        <button type="button" disabled={busy || d.month === first} onClick={() => void go(first)}>
          {d.month === first ? 'Now' : 'Back'}
        </button>
      </header>
      {d.total === 0 ? (
        <div className="ask-clear">
          {ART.work}
          <p>Nothing finished in this month.</p>
        </div>
      ) : (
        <>
          <p className="wy-big">
            <b>{d.total.toLocaleString('en-GB')}</b> {d.total === 1 ? 'piece of work' : 'pieces of work'}
          </p>
          <ul className="wy-pieces">
            {d.by.map((b) => {
              const p = PIECE[b.kind];
              return p === undefined ? null : (
                <li key={b.kind}>
                  <Icon name={p.icon} size={20} />
                  <b>{b.count.toLocaleString('en-GB')}</b>
                  <span>{b.count === 1 ? p.one : p.many}</span>
                </li>
              );
            })}
          </ul>
          <div
            className="wy-days"
            role="img"
            aria-label={`Day by day: most on ${days
              .find((x) => x.count === top)
              ?.day.slice(8)
              .replace(/^0/, '')} ${monthName(d.month)}, ${top}`}
          >
            {days.map((x) => (
              <i key={x.day} data-none={x.count === 0} style={{ height: `${x.count === 0 ? 4 : Math.max(10, (x.count / top) * 100)}%` }} />
            ))}
          </div>
          <ul className="wy-from" aria-label="What did it">
            {d.from.slice(0, 6).map((f) => (
              <li key={f.workflowId ?? f.name}>
                <span>{f.name}</span>
                <i style={{ width: `${(f.count / most) * 100}%` }} aria-hidden="true" />
                <b>{f.count.toLocaleString('en-GB')}</b>
              </li>
            ))}
          </ul>
          <p className="wy-soft">
            About {timeOf(d.minutes)} by hand, at 3 minutes an email or a paper, 6 for somebody asked and typed in, 2 a change and 1 a row.
            What failed, came back or was undone is not counted.
          </p>
        </>
      )}
    </article>
  );
}
