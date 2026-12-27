/**
 * ADR 0143 — the same line while the job goes. Everybody is a dot at the stop they are at; whoever needs nothing more moves to the green
 * platform and is written to no more; what waits for a person is decided on its stop. The bar at the end always holds all of them.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { PersonWire, StationWire, WholeLineWire, WholeNowWire } from '../../platform/wire-whole';
import { PageById } from '../drafts/PageCard';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { Glance } from '../pictures/Picture';
import { formatAgo, loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { PlanApproval } from '../TasksSection';
import { AccountBar, Dots, glide, n, Stop, STOP_ICON, type Dot, type Tone } from './parts';
import '../../styles/ways.css';
import '../../styles/whole.css';

const dayWords = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
/** They have every step behind them and still need it: XO only looks whether they are done. */
export const behindIn = (j: WholeLineWire): number => j.account?.at['end'] ?? 0;
export function stateWords(j: WholeLineWire): string {
  switch (j.state) {
    case 'yes':
      return 'Needs your yes';
    case 'asked':
      return 'Waits for your word';
    case 'held':
      return 'Held up';
    case 'blind':
      return 'Cannot see the list';
    case 'between':
      return j.start.replace(/ \(.*\)$/, '').replace(/^./, (c) => c.toUpperCase());
    case 'finished':
      return 'Finished';
    case 'going':
      return j.next !== undefined
        ? `Next: ${dayWords(j.next.day)}`
        : behindIn(j) > 0 && j.stops.every((s) => s.here === 0)
          ? `${behindIn(j).toLocaleString('en-GB')} ${j.open ?? 'still open'}`
          : 'Going';
  }
}
const MISSED: Readonly<Record<string, string>> = {
  no_address: 'no address',
  came_back: 'the email came back',
  not_sent: 'the email was not sent',
  said_no: 'you did not send it',
};
const toneOf = (p: PersonWire): Tone =>
  p.waits ? 'wait' : p.missed !== undefined ? 'missed' : p.end === 'done' ? 'done' : p.end !== undefined || p.at === 'end' ? 'left' : 'on';

/** One from an earlier conversation, as it stands now. */
export function LineById(props: { jobId: string; name: string; again?: boolean; see: SeeActions; onSeen?: () => void }) {
  const { client } = useSession();
  const s = useQuery(wsKey(props.see.workspaceId, `whole-job-${props.jobId}`), () =>
    client.wholeJob(props.see.workspaceId, props.jobId),
  ).state;
  const j = loadedValue(s);
  if (j !== undefined)
    return (
      <LineCard job={j} see={props.see} again={props.again === true} {...(props.onSeen !== undefined ? { onSeen: props.onSeen } : {})} />
    );
  return s.phase === 'error' ? <p className="wy-soft">“{props.name}” was ended.</p> : <Spinner label={`Opening “${props.name}”`} />;
}

export function LineCard(props: { job: WholeNowWire; see: SeeActions; again?: boolean; onSeen?: () => void }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const named = useId().replace(/[^a-z0-9]/gi, '');
  const [j, setJ] = useState(props.job);
  const [open, setOpen] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [naming, setNaming] = useState<string | undefined>();
  const [ended, setEnded] = useState(false);
  const fresh = props.job.news.some((x) => !x.seen);
  const { jobId } = j;
  const { onSeen } = props;
  // a job goes on by itself: every card of it shows where it stands now, whichever was asked for first
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `whole-job-${jobId}`);
    const held = () => loadedValue(cache.state<WholeNowWire>(key));
    // what was read before this card was here is older than what it was given
    const before = held();
    cache.setFetcher(key, () => client.wholeJob(ws, jobId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setJ((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 60_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, jobId]);
  // what they were told is in front of them now
  const told = useRef(false);
  useEffect(() => {
    if (!fresh || told.current) return;
    told.current = true;
    void client.wholeEnd(ws, jobId, 'seen').then((r) => {
      if (!r.ok) return;
      cache?.invalidate(wsKey(ws, 'whole-jobs'));
      onSeen?.();
    });
  }, [client, cache, ws, jobId, fresh, onSeen]);

  async function go(words: string, what: Parameters<typeof client.wholeDo>[2], b: Readonly<Record<string, unknown>> = {}) {
    setBusy(words);
    setProblem(undefined);
    const r = await client.wholeDo(ws, jobId, what, b);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    for (const k of ['whole-jobs', `whole-job-${jobId}`, 'constructed-workflows', 'constructed-runs-recent'])
      cache?.invalidate(wsKey(ws, k));
    glide(() => setJ(r.value));
  }
  async function end() {
    setBusy('Ending it');
    const r = await client.wholeEnd(ws, jobId, 'end');
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    for (const k of ['whole-jobs', `whole-job-${jobId}`]) cache?.invalidate(wsKey(ws, k));
    see.onDecided();
    setEnded(true);
  }
  async function take(news: string) {
    setBusy('Making the file');
    const f = await client.wholeFile(ws, jobId, news);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? `${j.name}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (ended)
    return (
      <p className="wy-soft" role="status">
        “{j.name}” is ended. Nobody is written to any more.
      </p>
    );
  const at = (id: string) => j.people.filter((p) => p.end === undefined && p.at === id);
  const dots = (ps: readonly PersonWire[]): readonly Dot[] => ps.map((p) => ({ key: p.key, tone: toneOf(p) }));
  const main = j.stops.filter((s) => s.who !== 'done');
  const side = j.stops.filter((s) => s.who === 'done');
  const settled = j.people.filter((p) => p.end === 'done');
  const still = j.people.filter((p) => p.end === 'left' || p.at === 'end');
  const a = j.account;
  /** Done, though a thank-you is still on its way to them. */
  const off = side.reduce((k, s) => k + s.here, 0);
  const behind = behindIn(j);
  const over = j.state === 'finished' || j.state === 'between';
  const mayGo = see.canAuthor;
  /** Nobody is on their way to it and the round has begun: it is behind them. */
  const past = (i: number) => a !== undefined && main.slice(0, i + 1).every((s) => s.here === 0);

  const station = (s: StationWire, i: number) => {
    const here = at(s.id);
    const wait = s.waits.reduce((k, x) => k + x.count, 0);
    return (
      <Stop
        key={s.id}
        icon={STOP_ICON[s.do] ?? 'dots'}
        when={s.day !== undefined ? `${s.when} · ${dayWords(s.day)}` : s.when}
        title={s.title}
        state={wait > 0 || s.ask !== undefined ? 'wait' : s.here > 0 ? 'here' : s.who !== 'done' && past(i) ? 'past' : undefined}
        {...(here.length > 0 ? { open: open === s.id, onOpen: () => setOpen((o) => (o === s.id ? undefined : s.id)) } : {})}
        aside={j.list !== undefined && s.here > 0 ? <span className="wj-count">{s.here.toLocaleString('en-GB')}</span> : undefined}
        dots={<Dots dots={dots(here)} more={Math.max(0, s.here - here.length)} named={named} />}
      >
        {s.waits.map((w) => (
          <Decide
            key={w.runId}
            wait={w}
            see={see}
            busy={busy !== undefined}
            onDecided={() => void go('Going on', 'go-on').then(see.onDecided)}
          />
        ))}
        {s.ask !== undefined && mayGo ? (
          <div className="wj-ask">
            <p>{s.ask.replace(/^./, (c) => c.toUpperCase())}?</p>
            <button
              type="button"
              className="ask-wait-go"
              disabled={busy !== undefined}
              onClick={() => void go('Going on', 'time', { stop: s.id })}
            >
              Yes, go on
            </button>
          </div>
        ) : null}
        {s.picture !== undefined ? (
          <div className="wj-glance">
            <Glance picture={s.picture} />
            <small>{s.picture.says ?? s.picture.title}</small>
          </div>
        ) : null}
        {s.draftId !== undefined ? <PageById draftId={s.draftId} title={s.title} see={see} /> : null}
        {open === s.id ? (
          <People
            people={here}
            busy={busy !== undefined}
            {...(mayGo && j.done !== undefined ? { onOff: (k: string) => void go('Taking them off', 'off', { who: [k] }) } : {})}
          />
        ) : null}
      </Stop>
    );
  };

  return (
    <article className="wy-card wj-card" aria-label={`Job: ${j.name}`} aria-busy={busy !== undefined}>
      <header className="wj-head">
        <span className="wj-badge" aria-hidden="true">
          <Icon name="split" size={18} />
        </span>
        {naming !== undefined ? (
          <form
            className="wj-naming"
            onSubmit={(e) => {
              e.preventDefault();
              const name = naming.trim();
              setNaming(undefined);
              if (name !== '' && name !== j.name) void go('Naming it', 'name', { name });
            }}
          >
            <input aria-label="Its name" value={naming} maxLength={80} autoFocus onChange={(e) => setNaming(e.target.value)} />
            <button type="submit" className="chat-link">
              Keep
            </button>
          </form>
        ) : (
          <h4>{j.name}</h4>
        )}
        <span className="wj-state" data-state={j.state}>
          {stateWords(j)}
        </span>
      </header>
      {j.held !== undefined || j.blind !== undefined ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          {j.blind !== undefined
            ? `XO cannot read the list: ${j.blind}. Everybody stays where they are.`
            : `Not yet: ${j.held}. XO tries again.`}
        </p>
      ) : null}
      {a === undefined ? (
        <p className="wy-soft">It has not begun yet: {j.start}.</p>
      ) : a.all === 0 && j.list !== undefined ? (
        <p className="wy-soft">{over ? 'Nobody was on it this time.' : 'Nobody yet: each one comes on as their time comes.'}</p>
      ) : null}
      <ol className="wj-line" aria-label="Where everybody is" data-over={over}>
        {main.map(station)}
        {j.done !== undefined || side.length > 0 ? (
          <Stop
            of="off"
            icon="check"
            title={j.done !== undefined ? j.done.replace(/^./, (c) => c.toUpperCase()) : 'Done'}
            when="Off the line"
            aside={
              a !== undefined ? (
                <span className="wj-count" data-tone="done">
                  {a.done + off}
                </span>
              ) : undefined
            }
            dots={
              <Dots
                dots={settled.map((p) => ({ key: p.key, tone: 'done' }))}
                more={Math.max(0, (a?.done ?? 0) - settled.length)}
                named={named}
              />
            }
          >
            {side.length > 0 ? <ol className="wj-line wj-side">{side.map((s) => station(s, 0))}</ol> : null}
          </Stop>
        ) : null}
        <Stop
          of="end"
          icon="goal"
          title={
            j.list === undefined ? 'Done' : over && a !== undefined ? 'Everybody accounted for' : 'Done when everybody is accounted for'
          }
          state={over && a !== undefined ? 'here' : undefined}
          {...(still.length > 0 ? { open: open === 'end', onOpen: () => setOpen((o) => (o === 'end' ? undefined : 'end')) } : {})}
          dots={<Dots dots={dots(still)} more={Math.max(0, (a?.left ?? 0) + behind - still.length)} named={named} />}
        >
          {a !== undefined && j.list !== undefined && a.all > 0 ? (
            <AccountBar
              all={a.all}
              parts={[
                { tone: 'done', count: a.done + off, words: j.done ?? 'done' },
                { tone: 'on', count: a.through, words: 'to the end' },
                { tone: 'wait', count: Object.values(a.at).reduce((x, y) => x + y, 0) - off - behind, words: 'on the way' },
                { tone: 'left', count: a.left + behind, words: j.open ?? 'still open' },
                { tone: 'off', count: a.gone, words: 'not on the list any more' },
              ]}
            />
          ) : null}
          {open === 'end' && still.length > 0 ? (
            <People
              people={still}
              busy={busy !== undefined}
              {...(mayGo && !over ? { onOff: (k: string) => void go('Taking them off', 'off', { who: [k] }) } : {})}
            />
          ) : null}
          {behind > 0 && side[0] !== undefined ? (
            <p className="wy-soft">
              XO still looks for them. {side[0].when}: {side[0].title.replace(/^./, (c) => c.toLowerCase())}.
            </p>
          ) : null}
          <Missed people={j.people} />
        </Stop>
      </ol>
      {j.news.length > 0 ? (
        <ul className="wj-news" aria-label="What came of it">
          {j.news.slice(0, 5).map((x) => (
            <li key={x.id} data-seen={x.seen}>
              <Icon name={x.kind === 'finished' ? 'goal' : (STOP_ICON[x.kind] ?? 'bell')} size={16} />
              <span>
                {x.line}
                <small>{formatAgo(x.at)}</small>
              </span>
              {x.kind === 'file' || x.kind === 'call' || (x.kind === 'tell' && j.list !== undefined && x.count > 0) ? (
                <button type="button" className="wj-take" disabled={busy !== undefined} onClick={() => void take(x.id)}>
                  Excel
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}
      {mayGo ? (
        <div className="wy-go">
          {over ? (
            <button
              type="button"
              className={props.again === true ? 'wy-main' : 'ask-wait-go'}
              disabled={busy !== undefined}
              onClick={() => void go('Starting it again', 'again')}
            >
              {j.state === 'between' ? 'Do it now as well' : 'Do it again now'}
            </button>
          ) : null}
          {naming === undefined ? (
            <button type="button" className="chat-link" onClick={() => setNaming(j.name)}>
              Rename
            </button>
          ) : null}
          <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void end()}>
            {over ? 'Forget it' : 'End it'}
          </button>
        </div>
      ) : null}
      {over && mayGo ? <p className="wy-soft">Kept. Say “do {j.name.toLowerCase()}” any time.</p> : null}
    </article>
  );
}

/** Letters that wait: opened and decided on their own stop. */
export function Decide(props: { wait: StationWire['waits'][number]; see: SeeActions; busy: boolean; onDecided: () => void }) {
  const [open, setOpen] = useState(false);
  const { wait: w, see } = props;
  return (
    <div className="wj-decide">
      <button type="button" className="ask-wait-go" aria-expanded={open} disabled={props.busy} onClick={() => setOpen((o) => !o)}>
        {open ? 'Close' : `Read and send ${w.count === 1 ? 'it' : `the ${w.count.toLocaleString('en-GB')}`}`}
      </button>
      {open ? (
        <PlanApproval
          workspaceId={see.workspaceId}
          plan={{ workflowId: w.workflowId, runId: w.runId, name: '', approvalId: '', at: '', summary: '', digest: '' }}
          canManage={see.canManage}
          role={see.role}
          onDecided={() => {
            setOpen(false);
            props.onDecided();
          }}
        />
      ) : null}
    </div>
  );
}
/** Who is at a stop, by name; one tap for somebody who is settled, whatever the list says. */
function People(props: { people: readonly PersonWire[]; busy: boolean; onOff?: (key: string) => void }) {
  return (
    <ul className="wj-people" aria-label="Who is here">
      {props.people.slice(0, 60).map((p) => (
        <li key={p.key}>
          <i data-tone={toneOf(p)} aria-hidden="true" />
          <span>
            {p.label}
            {p.missed !== undefined ? (
              <small>{MISSED[p.missed] ?? p.missed}</small>
            ) : p.day !== undefined ? (
              <small>{dayWords(p.day)}</small>
            ) : null}
            {p.phone !== undefined ? <a href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}>{p.phone}</a> : null}
          </span>
          {props.onOff !== undefined ? (
            <button
              type="button"
              className="chat-link"
              aria-label={`Settled: ${p.label}`}
              disabled={props.busy}
              onClick={() => props.onOff!(p.key)}
            >
              Settled
            </button>
          ) : null}
        </li>
      ))}
      {props.people.length > 60 ? <li>and {props.people.length - 60} more</li> : null}
    </ul>
  );
}
/** Whom an email did not reach is never passed over. */
function Missed(props: { people: readonly PersonWire[] }) {
  const by = new Map<string, PersonWire[]>();
  for (const p of props.people) if (p.missed !== undefined) by.set(p.missed, [...(by.get(p.missed) ?? []), p]);
  if (by.size === 0) return null;
  return (
    <ul className="wj-missed" aria-label="Not reached by email">
      {[...by].map(([why, ps]) => (
        <li key={why}>
          <Icon name="warn" size={14} />
          <span>
            {n(ps.length, 'person', 'people')}: {MISSED[why] ?? why}.{' '}
            {ps.slice(0, 5).map((p, i) => (
              <span key={p.key}>
                {i > 0 ? ', ' : ''}
                {p.label}
                {p.phone !== undefined ? (
                  <>
                    {' '}
                    <a href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}>{p.phone}</a>
                  </>
                ) : null}
              </span>
            ))}
            {ps.length > 5 ? ` and ${ps.length - 5} more` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}
