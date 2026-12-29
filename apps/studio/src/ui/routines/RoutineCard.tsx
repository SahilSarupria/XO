/**
 * ADR 0168 to 0171 — the way something is done here, to look at and to touch: one short question where XO is not sure, a square to be scanned, a wall with a tile
 * for each day, a line for each reading, and what people raised with an answer that stands on their page next time.
 */
import { useEffect, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type {
  RaisedWire,
  RoutineChangedWire,
  RoutineLineWire,
  RoutineLinkWire,
  RoutineShowWire,
  RoutineWire,
} from '../../platform/wire-routines';
import { OpenLink, Share } from '../gather/PeopleCard';
import { Phone } from '../gather/parts';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { Disc, initials, n } from '../placing/parts';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { useLast } from '../whole/last';
import { glide } from '../whole/parts';
import { MiniWall } from './parts';
import { Ideas, StepAsk, Steps, WhenAsk, type Change } from './Steps';
import { Legend, Readings, RunView, Wall } from './Wall';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/placing.css';
import '../../styles/roads.css';
import '../../styles/gather.css';
import '../../styles/meetings.css';
import '../../styles/routines.css';

interface Said {
  readonly said?: string;
  readonly quiet?: true;
  readonly step?: string;
  readonly run?: string;
  readonly open?: RoutineShowWire;
  readonly lit?: readonly string[];
}
export function RoutineById(props: { routineId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `routine-${props.routineId}`), () => client.routine(ws, props.routineId)).state;
  const r = loadedValue(s);
  const { ref, last } = useLast(props.routineId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” cannot be found any more.</p>;
  const { routineId: _i, name: _n, see, ...said } = props;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniWall cells={r?.wall.cells.map((c) => c.stand) ?? []} kept={r?.kept ?? false} done={0} of={r?.steps.length ?? 4} />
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
        <RoutineCard routine={r} see={see} {...said} />
      )}
    </div>
  );
}

type View = 'steps' | 'link' | 'when' | 'name' | 'left';
export function RoutineCard(props: { routine: RoutineWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [r, setR] = useState(props.routine);
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [view, setView] = useState<View | undefined>(props.open === 'steps' || props.open === 'link' ? props.open : undefined);
  const [step, setStep] = useState<string | undefined>(props.open === 'steps' || props.quiet !== true ? props.step : undefined);
  const [cell, setCell] = useState<string | undefined>();
  const [run, setRun] = useState<string | undefined>(props.run);
  // what was asked for, and nothing else, until all of it is wanted
  const [only, setOnly] = useState<RoutineShowWire | undefined>(props.quiet === true && props.open !== 'link' ? props.open : undefined);
  const [copied, setCopied] = useState(false);
  const [gone, setGone] = useState(false);
  const { routineId } = r;
  // the same list may stand in several places, and people go through it on their phones: each place shows it as it is now
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `routine-${routineId}`);
    const held = () => loadedValue(cache.state<RoutineWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.routine(ws, routineId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setR((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 20_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, routineId]);

  const may = see.canAuthor && !r.ended;
  const changed = () => {
    for (const k of ['routines', `routine-${routineId}`, `routine-link-${routineId}`]) cache?.invalidate(wsKey(ws, k));
  };
  const go = async (words: string, f: () => Promise<Result<RoutineChangedWire>>): Promise<boolean> => {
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
      setR(x.value.routine);
      setSaid(x.value.said);
      setQuiet(x.value.quiet);
      if (x.value.show === 'link') setView('link');
      if (x.value.run !== undefined) setRun(x.value.run);
    });
    return true;
  };
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.routineDo(ws, routineId, what, b);
  const change = (words: string, c: Change) => go(words, () => doIt('do', { change: c }));
  async function file() {
    setBusy('Making the file');
    const f = await client.routineFile(ws, routineId);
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
  async function away() {
    setBusy('Taking it away');
    const x = await client.removeRoutine(ws, routineId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'routines'));
    setGone(true);
  }
  if (gone) return <p className="wy-soft">“{r.name}” is not kept.</p>;

  const asks = r.steps.filter((s) => s.ask !== undefined);
  const raised = r.matters.filter((m) => m.answer === undefined && !m.settled);
  const answered = r.matters.filter((m) => m.answer !== undefined);
  const whenOpen = may && !r.kept && r.steps.length > 0 && asks.length === 0 && (r.whenever || r.often !== undefined);
  const asking = may && !r.kept && (asks.length > 0 || whenOpen);
  const reads = r.steps.filter((s) => s.kind === 'number' && s.reads.length >= 2);
  // those with something outside first, then those that have a limit
  const drawn = [...reads].sort(
    (a, b) =>
      Number(b.reads.some((x) => x.odd)) - Number(a.reads.some((x) => x.odd)) ||
      Number(b.min !== undefined || b.max !== undefined) - Number(a.min !== undefined || a.max !== undefined),
  );
  const at = cell === undefined ? undefined : r.wall.cells.find((c) => `${c.day}/${c.slot ?? 0}` === cell);
  const opened = at !== undefined ? r.runs.find((x) => x.id === at.run) : r.runs.find((x) => x.id === run);
  const brief = only !== undefined;
  const show = (what: RoutineShowWire) => !brief || only === what;
  const each = r.when.kind === 'each';
  const state = r.now?.state;
  return (
    <article className="wy-card pb-card ro-card" aria-label={`List: ${r.name}`} aria-busy={busy !== undefined}>
      <header className="pb-head">
        <MiniWall cells={r.wall.cells.map((c) => c.stand)} kept={r.kept} done={r.now?.done ?? 0} of={r.steps.length} />
        <div>
          <h4>{r.name}</h4>
          <small>
            {r.ended ? 'Over · ' : !r.kept && r.handed !== undefined ? `From ${r.handed} · ` : ''}
            {r.whenever ? '' : `${r.whenSays} · `}
            {r.steps.length === 0 ? 'nothing on it yet' : n(r.steps.length, 'step')}
          </small>
        </div>
        {r.kept && !r.ended && (state === 'late' || raised.length > 0) ? (
          <span className="pb-state" data-state="open">
            <Icon name={raised.length > 0 ? 'bell' : 'clock'} size={15} />
            {raised.length > 0 ? `${raised.length} raised` : 'left'}
          </span>
        ) : null}
      </header>

      {said !== '' ? (
        <p className="pb-said" role="status" data-quiet={quiet}>
          <Icon name={quiet ? 'eye' : 'check'} size={16} />
          <span>{said}</span>
          {r.back && may && !quiet ? (
            <button
              type="button"
              className="chat-link"
              disabled={busy !== undefined}
              onClick={() => void change('Taking it back', { kind: 'undo' })}
            >
              Undo
            </button>
          ) : null}
        </p>
      ) : null}

      {may && !r.kept && asks.length > 0 ? (
        <StepAsk key={asks[0]!.id} step={asks[0]!} left={asks.length} busy={busy !== undefined} onDo={change} />
      ) : whenOpen || (may && view === 'when') ? (
        <WhenAsk
          key={JSON.stringify(r.when.raw)}
          r={r}
          busy={busy !== undefined}
          onDo={change}
          {...(view === 'when' ? { onClose: () => setView(undefined) } : {})}
        />
      ) : null}

      {/* the days */}
      {r.kept && show('days') && r.wall.cells.length > 0 ? (
        <section className="ro-block" aria-label="How the days went">
          <p className="ro-now" data-state={state}>
            <b>{r.now?.says ?? ''}</b>
            {r.sum !== undefined ? <small>{r.sum.says}</small> : null}
          </p>
          <Wall
            r={r}
            at={
              cell ??
              (opened === undefined ? undefined : r.wall.cells.filter((c) => c.run === opened.id).map((c) => `${c.day}/${c.slot ?? 0}`)[0])
            }
            onAt={(k) => {
              setRun(undefined);
              setCell((c) => (c === k ? undefined : k));
            }}
          />
          <Legend r={r} />
          {opened !== undefined ? (
            <RunView key={opened.id} ws={ws} run={opened} lit={props.step} />
          ) : at !== undefined ? (
            <p className="wy-soft">{at.says}.</p>
          ) : null}
        </section>
      ) : null}
      {r.kept && show('days') && (each || r.when.kind === 'any') ? (
        <Each
          r={r}
          ws={ws}
          may={may}
          busy={busy !== undefined}
          at={run}
          onAt={setRun}
          onBegin={(who) => go('Beginning it', () => doIt('begin', { for: who }))}
        />
      ) : null}

      {/* what was raised */}
      {r.kept && show('raised') && raised.length + answered.length > 0 ? (
        <Raised
          open={raised}
          done={answered}
          may={may}
          busy={busy !== undefined}
          onAnswer={(id, text) => go('Passing it on', () => client.routineAnswer(ws, routineId, id, text))}
        />
      ) : null}

      {/* the readings */}
      {r.kept && show('reads')
        ? (brief && props.step !== undefined ? drawn.filter((s) => s.id === props.step) : drawn.slice(0, brief ? 6 : 1)).map((s) => (
            <Readings key={s.id} step={s} />
          ))
        : null}

      {/* what could be better */}
      {may && show('better') && r.better.length > 0 && !asking ? (
        <section className="ro-better" aria-label="What could be better">
          {r.better.slice(0, 1).map((b) => (
            <div key={b.key}>
              <p>{b.says}</p>
              <div className="rd-chips">
                <button
                  type="button"
                  aria-pressed="true"
                  disabled={busy !== undefined}
                  onClick={() => {
                    if (b.kind === 'limit' || b.kind === 'long') {
                      setOnly(undefined);
                      setView('steps');
                      setStep(b.step);
                    } else void change('One moment', { kind: 'improve', key: b.key, yes: true });
                  }}
                >
                  {b.does}
                </button>
                <button
                  type="button"
                  disabled={busy !== undefined}
                  onClick={() => void change('One moment', { kind: 'improve', key: b.key, yes: false })}
                >
                  Leave it as it is
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {(!r.kept && r.steps.length > 0) || view === 'steps' || only === 'steps' ? (
        <Steps r={r} may={may} busy={busy !== undefined} open={step} lit={props.lit ?? []} onOpen={setStep} onDo={change} />
      ) : null}
      {may && !r.kept ? <Ideas r={r} busy={busy !== undefined} onDo={change} /> : null}
      {may && !r.kept && r.left.length > 0 && !brief ? (
        <div className="mt-left">
          <button
            type="button"
            className="chat-link"
            aria-expanded={view === 'left'}
            onClick={() => setView((v) => (v === 'left' ? undefined : 'left'))}
          >
            {n(r.left.length, 'line')} left out
          </button>
          {view === 'left' ? (
            <ul aria-label="Left out">
              {r.left.map((l) => (
                <li key={l}>
                  <span>{l}</span>
                  <div>
                    <button
                      type="button"
                      disabled={busy !== undefined}
                      aria-label={`A step: ${l.slice(0, 80)}`}
                      onClick={() => void change('Putting it in', { kind: 'take', line: l })}
                    >
                      A step
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {r.kept && view === 'link' && !r.ended && see.canAuthor ? <LinkView ws={ws} r={r} /> : null}
      {view === 'name' ? (
        <NameIt
          name={r.unnamed ? '' : r.name}
          busy={busy !== undefined}
          onName={(name) => void change('One moment', { kind: 'name', name }).then((ok) => (ok ? setView(undefined) : undefined))}
        />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}

      {brief ? (
        <p className="mt-only">
          <button type="button" className="chat-link" onClick={() => setOnly(undefined)}>
            Show all of it
          </button>
        </p>
      ) : see.canAuthor ? (
        <div className="wy-go pb-go">
          {!r.kept && !asking && r.steps.length > 0 ? (
            <button
              type="button"
              className="wy-main"
              disabled={busy !== undefined}
              onClick={() => void go('Opening it', () => doIt('keep'))}
            >
              <Icon name="check" size={17} />
              Use this list
            </button>
          ) : r.kept && !r.ended && view !== 'link' ? (
            <button type="button" className="wy-main" onClick={() => setView('link')}>
              <Icon name="link" size={17} />
              Go through it
            </button>
          ) : null}
          {r.kept ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'steps'}
              onClick={() => setView((v) => (v === 'steps' ? undefined : 'steps'))}
            >
              The steps
            </button>
          ) : null}
          {may && !asking && r.steps.length > 0 ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'when'}
              onClick={() => setView((v) => (v === 'when' ? undefined : 'when'))}
            >
              When
            </button>
          ) : null}
          {may && !asking && r.steps.length > 0 ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'name'}
              onClick={() => setView((v) => (v === 'name' ? undefined : 'name'))}
            >
              {r.unnamed ? 'Name it' : 'Rename'}
            </button>
          ) : null}
          {r.kept && r.runs.length > 0 ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void file()}>
              Excel
            </button>
          ) : r.steps.length > 0 && !asking ? (
            <button
              type="button"
              className="chat-link"
              onClick={() =>
                void navigator.clipboard?.writeText(r.text).then(
                  () => setCopied(true),
                  () => undefined,
                )
              }
            >
              {copied ? 'Copied' : 'Copy it'}
            </button>
          ) : null}
          {may && r.back && (said === '' || quiet) ? (
            <button
              type="button"
              className="chat-link"
              disabled={busy !== undefined}
              onClick={() => void change('Taking it back', { kind: 'undo' })}
            >
              Undo
            </button>
          ) : null}
          {may && !r.kept && r.handed !== undefined ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>
              Not this one
            </button>
          ) : null}
          {may && r.kept ? (
            <button
              type="button"
              className="chat-link"
              disabled={busy !== undefined}
              onClick={() => void go('Ending it', () => doIt('end'))}
            >
              End it
            </button>
          ) : null}
        </div>
      ) : (
        <p className="wy-soft">Somebody who may set up work here can change it.</p>
      )}
    </article>
  );
}

/** Each new one as a ring that closes: whoever is meant, and how far their list is. */
function Each(props: {
  r: RoutineWire;
  ws: string;
  may: boolean;
  busy: boolean;
  at: string | undefined;
  onAt: (id: string | undefined) => void;
  onBegin: (who: string) => Promise<boolean>;
}) {
  const { r } = props;
  const [who, setWho] = useState('');
  const each = r.when.kind === 'each';
  const past = r.runs.filter((x) => !r.open.some((o) => o.run === x.id)).slice(0, 8);
  const opened = r.runs.find((x) => x.id === props.at);
  const ring = (done: number, of: number) => {
    const c = 2 * Math.PI * 22;
    return (
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r="22" />
        <circle
          className="ro-on"
          cx="28"
          cy="28"
          r="22"
          strokeDasharray={`${(done / Math.max(1, of)) * c} ${c}`}
          transform="rotate(-90 28 28)"
        />
      </svg>
    );
  };
  return (
    <section className="ro-block" aria-label={each ? 'Each of them' : 'The last times'}>
      {r.open.length > 0 ? (
        <div className="ro-each">
          {r.open.map((o) => (
            <button
              key={o.run}
              type="button"
              aria-pressed={props.at === o.run}
              aria-label={`${o.for}: ${o.done} of ${o.of} done`}
              onClick={() => props.onAt(props.at === o.run ? undefined : o.run)}
            >
              <span>
                {ring(o.done, o.of)}
                <b>{o.done}</b>
              </span>
              <small>{o.for}</small>
            </button>
          ))}
        </div>
      ) : null}
      {past.length > 0 ? (
        <ul className="ro-past">
          {past.map((x) => (
            <li key={x.id}>
              <button type="button" aria-expanded={props.at === x.id} onClick={() => props.onAt(props.at === x.id ? undefined : x.id)}>
                <Icon name={x.done !== undefined ? 'check' : 'clock'} size={15} />
                <span>{x.for ?? x.when}</span>
                <small>{x.done === undefined ? `${x.count.done} of ${x.count.of}` : x.count.odd > 0 ? `${x.count.odd} odd` : 'done'}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {opened !== undefined ? <RunView key={opened.id} ws={props.ws} run={opened} /> : null}
      {opened !== undefined && opened.done === undefined && opened.for !== undefined && props.may ? (
        <RunLink ws={props.ws} routineId={r.routineId} run={opened.id} who={opened.for} />
      ) : null}
      {each && props.may ? (
        <form
          className="rd-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (who.trim().length > 0) void props.onBegin(who.trim()).then((ok) => (ok ? setWho('') : undefined));
          }}
        >
          <label>
            <span className="visually-hidden">For whom or what</span>
            <input
              value={who}
              maxLength={60}
              placeholder={r.when.of !== undefined ? `Next ${r.when.of.replace(/^new\s+/i, '')}` : 'For whom'}
              onChange={(e) => setWho(e.target.value)}
            />
          </label>
          <button type="submit" className="ask-wait-go" disabled={props.busy || who.trim() === ''}>
            Begin
          </button>
        </form>
      ) : null}
    </section>
  );
}
const whole = (u: string) => (/^https?:/.test(u) ? u : `${window.location.origin}/api${u}`);
/** The link that opens the list of this one, and of nobody else. */
function RunLink(props: { ws: string; routineId: string; run: string; who: string }) {
  const { client } = useSession();
  const { ws, routineId, run, who } = props;
  const l = loadedValue(useQuery(wsKey(ws, `routine-link-${routineId}`), () => client.routineLink(ws, routineId)).state);
  const url = l?.runs.find((x) => x.run === run)?.url;
  return url === undefined ? null : <Share address={whole(url)} words={`The link for ${who}`} text={`Copy the link for ${who}`} />;
}
/** What people raised, and what came of it: the answer stands on their page. */
function Raised(props: {
  open: readonly RaisedWire[];
  done: readonly RaisedWire[];
  may: boolean;
  busy: boolean;
  onAnswer: (id: string, text?: string) => Promise<boolean>;
}) {
  const [text, setText] = useState<Readonly<Record<string, string>>>({});
  const [most, setMost] = useState(3);
  const all = [...props.open, ...props.done];
  return (
    <section className="ro-raised" aria-label="What was raised">
      <ul>
        {all.slice(0, most).map((m) => (
          <li key={m.id}>
            <Disc text={initials(m.who ?? '?')} size={30} />
            <div>
              <small>
                {[m.who?.split(/\s+/)[0], m.when, m.times === 2 ? 'twice' : m.times > 2 ? `${m.times} times` : '']
                  .filter((s) => s !== undefined && s !== '')
                  .join(' · ')}
              </small>
              <p>
                {m.about !== undefined ? <small>{m.about}</small> : null}
                {m.shown !== undefined ? <b>{m.shown.charAt(0).toUpperCase() + m.shown.slice(1)}</b> : null}
                {m.text}
              </p>
              {m.answer !== undefined ? (
                <p className="ro-answer">
                  {m.answer.text}
                  <small>{m.answer.by}</small>
                </p>
              ) : props.may ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const t = (text[m.id] ?? '').trim();
                    if (t !== '') void props.onAnswer(m.id, t);
                  }}
                >
                  <input
                    aria-label={`What comes of it: ${m.text || (m.shown ?? '')}`}
                    placeholder="What comes of it?"
                    value={text[m.id] ?? ''}
                    maxLength={400}
                    onChange={(e) => setText((x) => ({ ...x, [m.id]: e.target.value }))}
                  />
                  <button type="submit" className="ask-wait-go" disabled={props.busy || (text[m.id] ?? '').trim() === ''}>
                    Answer
                  </button>
                  <button
                    type="button"
                    className="chat-link"
                    disabled={props.busy}
                    aria-label={`Nothing needed: ${m.text || (m.shown ?? '')}`}
                    onClick={() => void props.onAnswer(m.id)}
                  >
                    Nothing needed
                  </button>
                </form>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {all.length > most ? (
        <button type="button" className="chat-link" onClick={() => setMost((k) => k + 10)}>
          {all.length - most} more
        </button>
      ) : null}
    </section>
  );
}
/** The square, the link, and the page in a phone. */
function LinkView(props: { ws: string; r: RoutineWire }) {
  const { client } = useSession();
  const { ws, r } = props;
  const cache = useQueryCache();
  const s = useQuery(wsKey(ws, `routine-link-${r.routineId}`), () => client.routineLink(ws, r.routineId)).state;
  const [fresh, setFresh] = useState<RoutineLinkWire | undefined>();
  const l = fresh ?? loadedValue(s);
  if (l === undefined) return <Spinner label="Getting the link" />;
  if (l.url === undefined) return null;
  const url = whole(l.url);
  return (
    <section className="ro-link" aria-label="Go through it">
      <div>
        <OpenLink address={url} name={r.name} place={/^https?:/.test(l.url)} />
        {l.runs.length > 0 ? (
          <ul>
            {l.runs.map((x) => (
              <li key={x.run}>
                <span>{x.for}</span>
                <Share address={whole(x.url)} words={`The link for ${x.for}`} text="Copy" />
              </li>
            ))}
          </ul>
        ) : null}
        <p>
          <a className="ask-wait-go" href={url} target="_blank" rel="noreferrer">
            Open it here
          </a>
          <button
            type="button"
            className="chat-link"
            onClick={() =>
              void client.newRoutineLink(ws, r.routineId).then((x) => {
                if (x.ok) setFresh(x.value);
                cache?.invalidate(wsKey(ws, `routine-link-${r.routineId}`));
              })
            }
          >
            New link
          </button>
        </p>
        <small className="wy-soft">
          {fresh !== undefined ? 'The old link opens nothing any more.' : 'No account, no app. Whoever has the link can go through it.'}
        </small>
      </div>
      <Phone pages={l.pages} who="The page, as they see it" />
    </section>
  );
}
function NameIt(props: { name: string; busy: boolean; onName: (name: string) => void }) {
  const [name, setName] = useState(props.name);
  return (
    <form
      className="rd-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length > 1) props.onName(name.trim());
      }}
    >
      <label>
        <span className="visually-hidden">What the list is called</span>
        <input autoFocus value={name} maxLength={80} placeholder="Closing" onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || name.trim().length < 2}>
        Call it so
      </button>
    </form>
  );
}

// ---- where lists stand beside other things -----------------------------------------------------------------------------------------------

export function useRoutines(ws: string, pollMs?: number): readonly RoutineLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'routines'), () => client.routines(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
export function Routines(props: { all: readonly RoutineLineWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Lists people go through'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 8).map((x) => (
          <li key={x.routineId}>
            <button
              type="button"
              aria-expanded={open === x.routineId}
              onClick={() => setOpen((o) => (o === x.routineId ? undefined : x.routineId))}
            >
              <MiniWall cells={x.cells} kept={x.kept} done={x.done} of={x.of} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>
                  {x.handed !== undefined && !x.kept ? `From ${x.handed}: look it over · ` : ''}
                  {x.raised > 0 ? `${x.raised} raised · ` : ''}
                  {x.says}
                </small>
              </span>
            </button>
            {open === x.routineId ? (
              <div className="ask-wait-in">
                <RoutineById routineId={x.routineId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: what was raised, what was left, and what is to be done today. */
export function ToGoThrough(props: { see: SeeActions }) {
  const all = useRoutines(props.see.workspaceId, 60_000).filter(
    (x) => x.raised > 0 || x.under > 0 || x.state === 'due' || x.state === 'late' || (!x.kept && x.handed !== undefined),
  );
  return <Routines all={all.slice(0, 3)} see={props.see} heading="To go through" />;
}
