/**
 * ADR 0152 to 0155 — a plan that leads to a day, as a picture that is touched: a rope that shows how much time is left, the steps on one line of
 * time, one question at a time for what nobody said, and what still makes the day when something slips.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { MessageWire } from '../../platform/wire-gather';
import type { RoadChangedWire, RoadLetterWire, RoadLineWire, RoadShowWire, RoadWire } from '../../platform/wire-roads';
import { Phone } from '../gather/parts';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { dayShort, Disc, initials, n } from '../placing/parts';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { Letter } from '../ways/Letter';
import { useLast } from '../whole/last';
import { Decide } from '../whole/LineCard';
import { glide } from '../whole/parts';
import { dayIn, MiniRope, Rope, spareWords } from './Rope';
import { Steps, type Change } from './Steps';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/placing.css';
import '../../styles/roads.css';

interface Said {
  readonly said?: string;
  readonly quiet?: true;
  readonly step?: string;
  readonly who?: string;
  readonly open?: RoadShowWire;
  readonly ask?: readonly string[];
}
export function RoadById(props: { roadId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `road-${props.roadId}`), () => client.road(ws, props.roadId)).state;
  const r = loadedValue(s);
  const { ref, last } = useLast(props.roadId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” cannot be found any more.</p>;
  const { roadId: _i, name: _n, see, ...said } = props;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniRope spare={r?.spare ?? 3} day={r === undefined ? 'x' : r.day} />
          <p>
            <b>{props.name}</b>
            <small>{props.said !== undefined && props.said !== '' ? props.said : 'It stands further down, as it is now.'}</small>
          </p>
          <button type="button" className="chat-link" onClick={() => setHere(true)}>
            Open
          </button>
        </div>
      ) : r === undefined ? (
        <Spinner label={`Opening “${props.name}”`} />
      ) : (
        <RoadCard road={r} see={see} {...said} />
      )}
    </div>
  );
}

type View = 'letters' | 'ways' | 'again' | 'more';
export function RoadCard(props: { road: RoadWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [r, setR] = useState(props.road);
  const [open, setOpen] = useState<string | undefined>(props.step);
  const [who, setWho] = useState<string | undefined>(props.who);
  const [tight, setTight] = useState(props.open === 'tight');
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [view, setView] = useState<View | undefined>(props.open === 'letters' || props.open === 'ways' ? props.open : undefined);
  const [next, setNext] = useState<RoadWire | undefined>();
  const [gone, setGone] = useState(false);
  const { roadId } = r;
  // the same plan may stand in several places: each shows it as it is now, and what people say on their pages comes in by itself
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `road-${roadId}`);
    const held = () => loadedValue(cache.state<RoadWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.road(ws, roadId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setR((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 45_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, roadId]);

  const may = see.canAuthor && !r.ended;
  const changed = () => {
    for (const k of ['roads', `road-${roadId}`, 'whole-jobs']) cache?.invalidate(wsKey(ws, k));
  };
  async function go(words: string, f: () => Promise<Result<RoadChangedWire>>, keep = true): Promise<boolean> {
    setBusy(words);
    setProblem(undefined);
    const x = await f();
    setBusy(undefined);
    if (!x.ok) {
      setProblem(x.problem);
      return false;
    }
    changed();
    glide(() => {
      setR(x.value.road);
      setSaid(x.value.said);
      setQuiet(x.value.quiet);
      if (!keep) setOpen(x.value.step);
      if (x.value.road.spare >= 0) setView((v) => (v === 'ways' ? undefined : v));
    });
    return true;
  }
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.roadDo(ws, roadId, what, b);
  const change = (words: string, c: Change) => void go(words, () => doIt('do', { change: c }), c['kind'] !== 'done');
  async function file() {
    setBusy('Making the file');
    const f = await client.roadFile(ws, roadId);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? `${r.name}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function again(day: string | undefined) {
    setBusy('Making the next one');
    setProblem(undefined);
    const x = await doIt('again', day !== undefined ? { day } : {});
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    changed();
    setView(undefined);
    glide(() => setNext(x.value.road));
  }
  async function away() {
    setBusy('Taking it away');
    const x = await client.removeRoad(ws, roadId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'roads'));
    setGone(true);
  }
  async function sentNow() {
    if (r.sent?.jobId === undefined) return;
    setBusy('Going on');
    const x = await client.wholeDo(ws, r.sent.jobId, 'go-on');
    const now = await client.road(ws, roadId);
    setBusy(undefined);
    if (!x.ok) setProblem(x.problem);
    if (now.ok) glide(() => setR(now.value));
    changed();
    see.onDecided();
  }

  const waits = r.sent?.waits ?? [];
  const empty = r.steps.length === 0;
  const late = r.day !== undefined && r.spare < 0;
  const ways = view === 'ways' || (late && may);
  const mail = r.people.filter((p) => p.open > 0).length;
  const fresh = r.news.filter((x) => x.fresh);
  // those who were asked last, and have said something since
  const asked = r.sent !== undefined && waits.length === 0 && r.used && !r.ended ? r.sent : undefined;
  const told = asked === undefined ? 0 : new Set(r.news.filter((x) => x.at > asked.at).map((x) => x.who)).size;
  const lately = asked !== undefined && Date.parse(`${r.today}T00:00:00Z`) - Date.parse(asked.at) < 3 * 86_400_000;
  const noted = [
    ...(r.guessed.includes('day') ? ['the day is the last one in it'] : []),
    ...(r.guessed.includes('order') ? ['the steps follow one another as they stand'] : []),
    ...(r.guessed.includes('links') ? ['what waits for what, where nobody said so'] : []),
  ];
  if (gone) return <p className="wy-soft">“{r.name}” is not kept.</p>;
  return (
    <>
      <article className="wy-card pb-card rd-card" aria-label={`Plan: ${r.name}`} aria-busy={busy !== undefined}>
        <header className="pb-head">
          <span className="rd-ring" aria-hidden="true">
            <Ring of={r.count.of} done={r.count.done} />
          </span>
          <div>
            <h4>{r.name}</h4>
            <small>
              {r.ended ? 'Closed · ' : !r.used && r.handed !== undefined ? `From ${r.handed} · ` : ''}
              {empty ? 'No steps yet' : `${r.count.done} of ${n(r.count.of, 'step')} done`}
            </small>
          </div>
          {r.count.stuck + r.count.due > 0 ? (
            <span className="pb-state" data-state="open">
              <Icon name="hand" size={15} />
              {r.count.stuck > 0 ? `${r.count.stuck} stuck` : `${r.count.due} to ask about`}
            </span>
          ) : null}
        </header>

        {said !== '' ? (
          <p className="pb-said" role="status" data-quiet={quiet}>
            <Icon name={quiet ? 'eye' : 'check'} size={16} />
            <span>{said}</span>
            {r.undo && may && !quiet ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => change('Taking it back', { kind: 'undo' })}
              >
                Undo
              </button>
            ) : null}
          </p>
        ) : null}

        {empty ? null : <Rope r={r} lit={open} />}
        {empty && may ? <Empty r={r} busy={busy !== undefined} go={go} doIt={doIt} /> : null}
        {may && !empty ? <Question r={r} busy={busy !== undefined} onDo={change} /> : null}

        {fresh.length > 0 ? (
          <section className="rd-news" aria-label="New from them">
            <ul>
              {fresh.slice(0, 4).map((x) => (
                <li key={`${x.at}${x.step}`} data-did={x.did}>
                  <Disc text={initials(x.who)} size={26} />
                  <span>
                    <b>{x.who.split(/\s+/)[0]}</b> · {x.title}: {newsWords(x)}
                  </span>
                </li>
              ))}
            </ul>
            {may ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('Putting it away', () => doIt('seen'))}
              >
                Seen
              </button>
            ) : null}
          </section>
        ) : null}

        {ways && r.ways.length > 0 ? (
          <section className="rd-ways" aria-label="What still makes the day">
            <h5>What still makes the day</h5>
            <ul>
              {r.ways.slice(0, view === 'ways' ? 6 : 3).map((w) => (
                <li key={w.words}>
                  <span>{w.words}</span>
                  {may ? (
                    <button
                      type="button"
                      className="ask-wait-go"
                      aria-label={`Do this: ${w.words}`}
                      disabled={busy !== undefined}
                      onClick={() => void go('Working it out again', () => doIt('way', { turns: w.turns }))}
                    >
                      Do this
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {r.ways.length > 3 && view !== 'ways' ? (
              <button type="button" className="chat-link" onClick={() => setView('ways')}>
                Other ways
              </button>
            ) : null}
          </section>
        ) : null}

        {!empty ? (
          <>
            {r.people.length > 0 ? (
              <div className="rd-people" role="group" aria-label="Whose steps">
                {r.people.slice(0, 12).map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    aria-pressed={who === p.name}
                    aria-label={`${p.name}: ${n(p.open, 'open step')}`}
                    data-none={p.open === 0}
                    onClick={() => setWho((w) => (w === p.name ? undefined : p.name))}
                  >
                    <Disc text={initials(p.name)} mark={who === p.name ? 'on' : undefined} size={34} />
                    <small>{p.open === 0 ? '✓' : p.open}</small>
                  </button>
                ))}
                {r.string.length > 1 && r.day !== undefined && r.string.length < r.count.of - r.count.done ? (
                  <button type="button" className="rd-tight" aria-pressed={tight} onClick={() => setTight((t) => !t)}>
                    What holds the day
                  </button>
                ) : null}
              </div>
            ) : null}
            <Steps r={r} see={see} may={may} busy={busy !== undefined} open={open} who={who} tight={tight} onOpen={setOpen} onDo={change} />
          </>
        ) : null}

        {!r.used && (noted.length > 0 || r.skipped.length > 0 || r.unknown.length > 0 || r.byModel) && !empty ? (
          <details className="rd-notes">
            <summary>How XO read it</summary>
            <ul>
              {r.byModel ? (
                <li>
                  {r.how === 'brought'
                    ? 'Your AI model put it into a table. XO took only names and days that stand in your text.'
                    : 'Your AI model suggested these steps. Nobody has checked them yet: change what does not fit.'}
                </li>
              ) : null}
              {noted.length > 0 ? <li>Taken for granted: {noted.join('; ')}.</li> : null}
              {r.skipped.length > 0 ? <li>Not steps: {r.skipped.join(', ')}.</li> : null}
              {r.unknown.length > 0 ? <li>Waited for, but not in the plan: {r.unknown.map((x) => `“${x}”`).join(', ')}.</li> : null}
            </ul>
          </details>
        ) : null}

        {waits.length > 0 ? (
          <section className="ga-wait" aria-label="Waits for your yes">
            {waits.map((l) => (
              <div key={`${l.workflowId}/${l.runId}`}>
                <p>
                  <Icon name="mail" size={17} />
                  <b>{n(l.count, 'letter')}</b> {l.count === 1 ? 'waits' : 'wait'} for your yes
                </p>
                <Decide wait={l} see={see} busy={busy !== undefined} onDecided={() => void sentNow()} />
              </div>
            ))}
          </section>
        ) : null}
        {asked !== undefined ? (
          <p className="rd-asked">
            <Icon name="mail" size={16} />
            {n(asked.people, 'person', 'people')} asked on {dayShort(asked.at.slice(0, 10))}.{' '}
            {told === 0 ? 'Nobody has said anything yet.' : `${told} ${told === 1 ? 'has' : 'have'} said how far they are.`}
          </p>
        ) : null}
        {r.sent?.held !== undefined ? (
          <p className="pic-left" role="note">
            <Icon name="warn" size={14} />
            The letters are held up: {r.sent.held}
          </p>
        ) : null}

        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        {busy !== undefined ? <Spinner label={busy} /> : null}

        {view === 'letters' && waits.length === 0 ? (
          r.used ? (
            <Letters
              r={r}
              see={see}
              only={props.ask}
              onClose={() => setView(undefined)}
              onSent={(x) => glide(() => (setR(x), setView(undefined), changed()))}
            />
          ) : (
            <p className="wy-soft">Use the plan first: then everybody hears of the same one.</p>
          )
        ) : null}
        {view === 'again' ? <Again r={r} busy={busy !== undefined} onGo={(d) => void again(d)} /> : null}

        {/* what happened here before, and no word on what will */}
        {r.factor !== undefined && r.steps.some((s) => s.state !== 'done' && !s.off) ? (
          <p className="rd-took wy-soft">
            <Icon name="clock" size={15} />
            <span>
              Here, steps took <b>{r.factor.times} times</b> as long as planned ({r.factor.steps} so far).
            </span>
          </p>
        ) : null}

        {see.canAuthor ? (
          <div className="wy-go pb-go">
            {empty ? null : !r.used ? (
              <button
                type="button"
                className="wy-main"
                disabled={busy !== undefined}
                onClick={() => void go('Keeping it', () => doIt('use'))}
              >
                <Icon name="check" size={17} />
                Use this plan
              </button>
            ) : !r.ended && mail > 0 && waits.length === 0 && view !== 'letters' ? (
              <button
                type="button"
                className={lately ? 'chat-link' : 'wy-main'}
                disabled={busy !== undefined}
                onClick={() => setView('letters')}
              >
                {lately ? null : <Icon name="hand" size={17} />}
                {lately ? 'Ask again' : 'Ask how far they are'}
              </button>
            ) : null}
            {!empty && r.used ? (
              <button
                type="button"
                className="chat-link"
                aria-expanded={view === 'again'}
                onClick={() => setView((v) => (v === 'again' ? undefined : 'again'))}
              >
                The same again
              </button>
            ) : null}
            {may && r.steps.some((s) => s.took !== undefined && s.state !== 'done') ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('Working it out again', () => doIt('times'))}
              >
                Use the times it really took
              </button>
            ) : null}
            {may && !empty ? <AddStep busy={busy !== undefined} onDo={change} /> : null}
            {!empty ? (
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void file()}>
                Excel
              </button>
            ) : null}
            {may && r.undo && (said === '' || quiet) ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => change('Taking it back', { kind: 'undo' })}
              >
                Undo
              </button>
            ) : null}
            {may && !r.used && r.handed !== undefined ? (
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>
                Not this one
              </button>
            ) : null}
            {may && r.used ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('Closing it', () => doIt('end'))}
              >
                Close it
              </button>
            ) : null}
          </div>
        ) : (
          <p className="wy-soft">Somebody who may set up work here can change it.</p>
        )}
      </article>
      {next !== undefined ? (
        <RoadCard key={next.roadId} road={next} see={see} said="The same steps again, with nothing done yet." quiet />
      ) : null}
    </>
  );
}
const newsWords = (x: RoadWire['news'][number]): string =>
  x.did === 'done'
    ? 'done'
    : x.did === 'ok'
      ? 'on track'
      : x.did === 'undone'
        ? 'not done after all'
        : x.did === 'until'
          ? `needs until ${dayShort(x.until ?? x.at.slice(0, 10))}`
          : `stuck${x.why !== undefined ? `, “${x.why}”` : ''}`;

/** How much is done, as a ring that closes. */
export function Ring(props: { of: number; done: number }) {
  const c = 2 * Math.PI * 15;
  const p = props.of === 0 ? 0 : props.done / props.of;
  return (
    <svg width="42" height="42" viewBox="0 0 42 42">
      <circle className="rd-ring-0" cx="21" cy="21" r="15" />
      {p > 0 ? (
        <circle className="rd-ring-1" cx="21" cy="21" r="15" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 21 21)" />
      ) : null}
      <path className="rd-ring-f" d="M18 28V14h8l-2 3 2 3h-8" />
    </svg>
  );
}

/** What nobody said, one thing after the other, each with one tap. */
function Question(props: { r: RoadWire; busy: boolean; onDo: (words: string, c: Change) => void }) {
  const { r, busy, onDo } = props;
  const [skip, setSkip] = useState<readonly string[]>([]);
  const [day, setDay] = useState('');
  const left = r.asks.filter((a) => !skip.includes(`${a.kind}${a.step ?? ''}`));
  const a = left[0];
  if (a === undefined) return null;
  const pass = () => setSkip((x) => [...x, `${a.kind}${a.step ?? ''}`]);
  const step = r.steps.find((s) => s.id === a.step);
  const pick = (kind: 'day' | 'start', words: string) => (
    <form
      className="rd-date"
      onSubmit={(e) => {
        e.preventDefault();
        if (day !== '') onDo('Working it out', { kind, day });
        setDay('');
      }}
    >
      <label>
        <span className="visually-hidden">{words}</span>
        <input type="date" value={day} min={r.today} onChange={(e) => setDay(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={busy || day === ''}>
        This day
      </button>
    </form>
  );
  return (
    <section className="rd-ask" aria-label="One question">
      {a.kind === 'day' ? (
        <>
          <p>When does it all have to be done?</p>
          {pick('day', 'The day')}
        </>
      ) : a.kind === 'start' ? (
        <>
          <p>
            Week 1 is the one of <b>{dayShort(r.start)}</b>. Is that right?
          </p>
          <div className="rd-chips">
            <button type="button" disabled={busy} onClick={pass}>
              Yes
            </button>
            {pick('start', 'The first day')}
          </div>
        </>
      ) : a.kind === 'long' && step !== undefined ? (
        <>
          <p>
            How long does “<b>{step.title}</b>” take?
          </p>
          <div className="rd-chips" role="group" aria-label="How long">
            {(
              [
                [1, '1 day'],
                [2, '2 days'],
                [3, '3 days'],
                [5, 'a week'],
                [10, '2 weeks'],
                [20, 'a month'],
              ] as const
            ).map(([days, words]) => (
              <button
                key={days}
                type="button"
                disabled={busy}
                onClick={() => onDo('Working it out', { kind: 'long', step: step.id, days })}
              >
                {words}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <footer>
        <small>{left.length > 1 ? `${left.length} questions left. Each makes the days truer.` : 'The last question.'}</small>
        <button type="button" className="chat-link" onClick={pass}>
          Not now
        </button>
      </footer>
    </section>
  );
}

/** Steps for a plan that has none: written one on each line, or those of an earlier plan. */
function Empty(props: {
  r: RoadWire;
  busy: boolean;
  go: (words: string, f: () => Promise<Result<RoadChangedWire>>) => Promise<boolean>;
  doIt: (what: string, b?: Readonly<Record<string, unknown>>) => Promise<Result<RoadChangedWire>>;
}) {
  const [text, setText] = useState('');
  const lines = text.split('\n').filter((l) => l.trim() !== '').length;
  return (
    <section className="rd-empty" aria-label="The steps">
      <label>
        What has to be done{props.r.day !== undefined ? ` before ${dayShort(props.r.day)}` : ''}? One step on each line, or paste a plan.
        <textarea
          rows={5}
          value={text}
          maxLength={20_000}
          placeholder={'Book the hall, 2 days, Ana\nPrint the posters, 1 week\n…'}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="wy-go">
        <button
          type="button"
          className="wy-main"
          disabled={props.busy || lines < 2}
          onClick={() => void props.go('Reading them', () => props.doIt('steps', { text }))}
        >
          {lines < 2 ? 'Lay them out' : `Lay out ${lines} steps`}
        </button>
      </div>
      {props.r.earlier.length > 0 ? (
        <div className="rd-chips" role="group" aria-label="From an earlier plan">
          <small>or take them from</small>
          {props.r.earlier.map((e) => (
            <button
              key={e.roadId}
              type="button"
              disabled={props.busy}
              onClick={() => void props.go('Taking them over', () => props.doIt('steps', { from: e.roadId }))}
            >
              {e.name} <small>{n(e.steps, 'step')}</small>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
function AddStep(props: { busy: boolean; onDo: (words: string, c: Change) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  if (!open)
    return (
      <button type="button" className="chat-link" onClick={() => setOpen(true)}>
        Add a step
      </button>
    );
  return (
    <form
      className="rd-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim().length < 2) return;
        props.onDo('Adding it', { kind: 'add', title: title.trim() });
        setTitle('');
        setOpen(false);
      }}
    >
      <label>
        <span className="visually-hidden">The new step</span>
        <input autoFocus value={title} maxLength={120} placeholder="What else has to be done" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || title.trim().length < 2}>
        Add
      </button>
    </form>
  );
}
function Again(props: { r: RoadWire; busy: boolean; onGo: (day: string | undefined) => void }) {
  const [day, setDay] = useState('');
  return (
    <form
      className="rd-ask"
      aria-label="The same again"
      onSubmit={(e) => {
        e.preventDefault();
        props.onGo(day === '' ? undefined : day);
      }}
    >
      <p>The same steps, as many weeks before the new day.</p>
      <div className="rd-date">
        <label>
          <span className="visually-hidden">The new day</span>
          <input type="date" value={day} min={props.r.today} onChange={(e) => setDay(e.target.value)} />
        </label>
        <button type="submit" className="ask-wait-go" disabled={props.busy}>
          {day === '' ? (props.r.day !== undefined ? 'A year on' : 'From today') : 'For this day'}
        </button>
      </div>
    </form>
  );
}

/** What each of them is told, and the page they answer on, seen before anybody is. */
function Letters(props: {
  r: RoadWire;
  see: SeeActions;
  only: readonly string[] | undefined;
  onClose: () => void;
  onSent: (r: RoadWire) => void;
}) {
  const { client } = useSession();
  const { r, see } = props;
  const ws = see.workspaceId;
  const [l, setL] = useState<RoadLetterWire | undefined>();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [words, setWords] = useState<MessageWire | undefined>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const { roadId } = r;
  const only = props.only;
  useEffect(() => {
    let on = true;
    void client.roadLetter(ws, roadId).then((x) => {
      if (!on) return;
      if (!x.ok) return setProblem(x.problem);
      setL(x.value);
      if (only !== undefined && only.length > 0) setOff(new Set(x.value.to.filter((t) => !only.includes(t.name)).map((t) => t.name)));
    });
    return () => {
      on = false;
    };
  }, [client, ws, roadId, only]);
  const to = useMemo(() => (l?.to ?? []).filter((t) => !off.has(t.name)), [l, off]);
  if (l === undefined) return problem !== undefined ? <ProblemNotice problem={problem} /> : <Spinner label="Writing what each is told" />;
  async function send() {
    setBusy(true);
    setProblem(undefined);
    const accounts = await client.emailAccounts(ws);
    const sendFrom = accounts.ok ? accounts.value.find((x) => x.state === 'active')?.credentialId : undefined;
    const x = await client.sendRoad(ws, roadId, {
      ...(sendFrom !== undefined ? { sendFrom } : {}),
      ...(words !== undefined ? { message: words } : {}),
      ...(off.size > 0 ? { to: to.map((t) => t.name) } : {}),
    });
    setBusy(false);
    if (!x.ok) return setProblem(x.problem);
    see.onDecided();
    props.onSent(x.value.road);
  }
  const alone = l.links.filter((x) => l.noAddress || l.without.includes(x.name));
  return (
    <section className="pb-letters" aria-label="What they are asked">
      {l.page !== undefined ? (
        <Phone pages={[l.page.html]} who={`What ${l.page.who.split(/\s+/)[0]} sees: only their own steps, one tap for each`} />
      ) : null}
      {l.to.length > 0 && !l.noAddress ? (
        <>
          <div className="rd-chips" role="group" aria-label="Who is asked">
            {l.to.map((t) => (
              <button
                key={t.name}
                type="button"
                aria-pressed={!off.has(t.name)}
                onClick={() =>
                  setOff((x) => {
                    const y = new Set(x);
                    if (!y.delete(t.name)) y.add(t.name);
                    return y;
                  })
                }
              >
                {t.label}
              </button>
            ))}
          </div>
          {l.like !== undefined ? (
            <Letter
              wording={words ?? l.message}
              headers={l.like.headers}
              row={l.like.row}
              columns={[]}
              many={to.length}
              {...(see.canManage ? { onChange: setWords } : {})}
            />
          ) : null}
        </>
      ) : null}
      {alone.length > 0 ? (
        <div className="rd-alone">
          <p className="wy-soft">
            {l.noAddress
              ? 'XO has no address on the internet here, so these links open only where XO runs.'
              : 'Not on a list with an email address: give them their link.'}
          </p>
          <div className="rd-chips">
            {alone.map((x) => (
              <button
                key={x.name}
                type="button"
                onClick={() =>
                  void navigator.clipboard?.writeText(x.url).then(
                    () => setCopied(x.name),
                    () => undefined,
                  )
                }
              >
                <Icon name="link" size={14} /> {copied === x.name ? 'Copied' : x.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="wy-go">
        {l.to.length > 0 && !l.noAddress ? (
          <button type="button" className="wy-main" disabled={busy || !see.canManage || to.length === 0} onClick={() => void send()}>
            <Icon name="mail" size={17} />
            {to.length === 1 ? 'Get the letter ready' : `Get ${to.length} letters ready`}
          </button>
        ) : null}
        <button type="button" className="chat-link" onClick={props.onClose}>
          Not now
        </button>
        {l.to.length > 0 && !l.noAddress ? (
          <span className="wy-soft">
            {see.canManage ? 'You read them before any goes.' : 'Somebody who manages this workspace sends them.'}
          </span>
        ) : null}
      </div>
    </section>
  );
}

// ---- where plans stand beside other things ----------------------------------------------------------------------------------------------

export function useRoads(ws: string, pollMs?: number): readonly RoadLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'roads'), () => client.roads(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
export function Roads(props: { all: readonly RoadLineWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Plans to a day'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 6).map((x) => (
          <li key={x.roadId}>
            <button type="button" aria-expanded={open === x.roadId} onClick={() => setOpen((o) => (o === x.roadId ? undefined : x.roadId))}>
              <MiniRope spare={x.spare} day={x.day} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>
                  {x.handed !== undefined ? `From ${x.handed}: take it up? · ` : ''}
                  {x.day !== undefined
                    ? `${dayIn(x.day, x.today)} · ${x.ready ? 'ready for the day' : spareWords(x.spare).toLowerCase()}`
                    : `${x.count.done} of ${x.count.of} done`}
                  {x.next !== undefined ? ` · next: ${x.next.title}` : ''}
                </small>
              </span>
            </button>
            {open === x.roadId ? (
              <div className="ask-wait-in">
                <RoadById roadId={x.roadId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: the plans that lead to a day, the one with the least time first. */
export function OnTheWay(props: { see: SeeActions }) {
  const all = [...useRoads(props.see.workspaceId, 120_000)].sort((a, b) => a.spare - b.spare);
  return <Roads all={all.slice(0, 3)} see={props.see} heading="On the way to a day" />;
}
