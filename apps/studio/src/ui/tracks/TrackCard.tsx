/**
 * ADR 0172 to 0175 — things that are kept track of, to look at and to touch: stations with a dot for each line, one tap or a swipe takes a line on, and one box in
 * which a new line and the news of one are said the way they come to mind.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type {
  LineWire,
  OpenedWire,
  TrackChangedWire,
  TrackLineWire,
  TrackLinkWire,
  TrackLookWire,
  TrackWire,
} from '../../platform/wire-tracks';
import { OpenLink } from '../gather/PeopleCard';
import { Phone } from '../gather/parts';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { useLast } from '../whole/last';
import { glide } from '../whole/parts';
import { LineCard, LineOpen, WordFrom, type LineDo, type LineProps } from './LineCard';
import { MiniTrack } from './parts';
import { byDay, Rail, stationsOf, type Station } from './Rail';
import { ShapeOf } from './Shape';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/placing.css';
import '../../styles/roads.css';
import '../../styles/gather.css';
import '../../styles/routines.css';
import '../../styles/tracks.css';

type Said = { readonly said?: string; readonly quiet?: true } & TrackLookWire;
export function TrackById(props: { trackId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `track-${props.trackId}`), () => client.track(ws, props.trackId)).state;
  const t = loadedValue(s);
  const { ref, last } = useLast(props.trackId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” cannot be found any more.</p>;
  const { trackId: _i, name: _n, see, ...said } = props;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniTrack stages={t?.stages ?? []} />
          <p>
            <b>{t?.name ?? props.name}</b>
            <small>{props.said !== undefined && props.said !== '' ? props.said : 'It stands further down, as it is now.'}</small>
          </p>
          <button type="button" className="chat-link" onClick={() => setHere(true)}>
            Open
          </button>
        </div>
      ) : t === undefined ? (
        <Spinner label={`Opening “${props.name}”`} />
      ) : (
        <TrackCard track={t} see={see} {...said} />
      )}
    </div>
  );
}

/** "3 loans open: Projector (Tom), …": where the lines stand under it, how many there are is enough. */
const brief = (s: string): string => s.replace(/^((?:\d[\d,]*|One) [^:]+?): .+$/s, '$1.');
const IS = /^(?:being |in |on |under |ready|waiting|done|finished|fixed|out|back|here|over|\p{L}+(?:ed|en|sent|ught|old)\b)/iu;
type View = 'shape' | 'link' | 'name';
/** Is there room for every station with its cards under it? */
function useRoom(at: number): { readonly ref: RefObject<HTMLElement>; readonly wide: boolean } {
  const ref = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const see = new ResizeObserver(([e]) => (e === undefined ? undefined : setWide(e.contentRect.width >= at)));
    see.observe(el);
    return () => see.disconnect();
  }, [at]);
  return { ref, wide };
}
export function TrackCard(props: { track: TrackWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [t, setT] = useState(props.track);
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [look, setLook] = useState<TrackLookWire>(props);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [view, setView] = useState<View | undefined>(props.open === 'link' ? 'link' : undefined);
  const [days, setDays] = useState(false);
  const [station, setStation] = useState<string | undefined>(() => props.track.lines.find((l) => l.id === props.line)?.stage);
  const [open, setOpen] = useState<string | undefined>(props.quiet === true && props.where === undefined ? props.line : undefined);
  const [opened, setOpened] = useState<OpenedWire | undefined>(props.opened);
  // what was asked for, and nothing else, until all of it is wanted
  const [only, setOnly] = useState<readonly string[] | undefined>(
    props.only ?? (props.quiet === true && props.line !== undefined ? [props.line] : undefined),
  );
  const [gone, setGone] = useState(false);
  const [most, setMost] = useState(12);
  const { trackId } = t;
  const room = useRoom(640);
  // the same tracker may stand in several places, and people outside add to it: each place shows it as it is now
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `track-${trackId}`);
    const held = () => loadedValue(cache.state<TrackWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.track(ws, trackId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setT((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 20_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, trackId]);
  // what was said of the line that is open
  useEffect(() => {
    if (open === undefined || opened?.id === open) return;
    let live = true;
    void client.trackLine(ws, trackId, open).then((x) => {
      if (live && x.ok) setOpened(x.value);
    });
    return () => {
      live = false;
    };
  }, [client, ws, trackId, open, opened?.id]);

  const may = see.canAuthor && !t.ended;
  const go = async (words: string, f: () => Promise<Result<TrackChangedWire>>, stay = false): Promise<boolean> => {
    setBusy(words);
    setProblem(undefined);
    const x = await f();
    setBusy(undefined);
    if (!x.ok) {
      setProblem(x.problem);
      return false;
    }
    for (const k of ['tracks', `track-${trackId}`, `track-link-${trackId}`]) cache?.invalidate(wsKey(ws, k));
    glide(() => {
      const v = x.value;
      setT(v.track);
      setSaid(v.said);
      setQuiet(v.quiet);
      setLook(v);
      if (v.opened !== undefined) setOpened(v.opened);
      if (v.open === 'link') setView('link');
      if (!stay) {
        setOnly(v.only ?? (v.quiet && v.line !== undefined ? [v.line] : undefined));
        setOpen(v.quiet && v.where === undefined ? v.line : undefined);
      }
      // where it went is where one looks next
      const at = v.track.lines.find((l) => l.id === v.line)?.stage;
      if (!stay && !days) setStation(at);
    });
    if (x.value.open === 'file') void file();
    return true;
  };
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.trackDo(ws, trackId, what, b);
  const line: LineDo = {
    turn: (id, b, words = 'One moment') => go(words, () => client.turnTrackLine(ws, trackId, id, b), open === id && b['off'] === undefined),
    tell: (id, text) => go('Passing it on', () => client.turnTrackLine(ws, trackId, id, { text }, true), open === id),
    write: (l) => {
      const stage = t.stages.find((s) => s.id === l.stage)?.name.toLowerCase();
      const what = l.sub === undefined ? '' : l.title.toLowerCase();
      // "write to Tom Reed that the toaster is ready", where the stage can be said so
      if (what !== '' && stage !== undefined && l.stage !== t.stages[0]?.id && IS.test(stage))
        see.ask(`Write to ${l.sub} that the ${what} is ${stage}`);
      else see.ask(`Write a message to ${l.sub ?? l.title}${what === '' ? '' : ` about the ${what}`}`);
    },
  };
  async function file() {
    setBusy('Making the file');
    const f = await client.trackFile(ws, trackId);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? `${t.name}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function away() {
    setBusy('Taking it away');
    const x = await client.removeTrack(ws, trackId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'tracks'));
    setGone(true);
  }
  if (gone) return <p className="wy-soft">“{t.name}” is not kept.</p>;

  const lineOf = (id: string): LineWire | undefined => t.lines.find((l) => l.id === id);
  const dated = t.fields.some((f) => f.due) && t.lines.some((l) => l.due !== undefined && l.stand !== 'over');
  const stations: readonly Station[] = days ? byDay(t.lines, t.today) : stationsOf(t.stages, t.lines);
  // what is open first: the station with something late, or the first that holds anything
  const at =
    stations.find((s) => s.id === station) ??
    stations.find((s) => !s.end && s.lines.some((l) => l.stand === 'late')) ??
    stations.find((s) => !s.end && s.count > 0) ??
    stations[0];
  const shownLines = only !== undefined ? only.flatMap((id) => lineOf(id) ?? []) : at !== undefined ? at.lines : t.lines;
  const words = only === undefined ? t.lines.filter((l) => l.word !== undefined && l.id !== open) : [];
  const stills = only === undefined && !days ? t.lines.filter((l) => l.still !== undefined) : [];
  const fresh = t.lines.filter((l) => l.fresh).length;
  // one that was brought is looked at first: its lines where they are
  const shown = !t.kept && t.brought !== undefined && t.lines.length > 0;
  const wide = room.wide && only === undefined && stations.length > 1;
  const lineProps = (l: LineWire, showStage: boolean): LineProps => ({
    line: l,
    stages: t.stages,
    fields: t.fields,
    one: t.one,
    may: may && t.kept,
    busy: busy !== undefined,
    lit: (!quiet && look.line === l.id) || (look.lit ?? []).includes(l.id),
    open: open === l.id,
    opened: opened?.id === l.id ? opened : undefined,
    showStage,
    ...(wide ? { apart: true } : {}),
    onOpen: () => setOpen((o) => (o === l.id ? undefined : l.id)),
    do: line,
  });
  const card = (l: LineWire, showStage: boolean) => <LineCard key={l.id} {...lineProps(l, showStage)} />;
  const beside = wide && open !== undefined ? lineOf(open) : undefined;
  return (
    <article
      ref={room.ref}
      className="wy-card pb-card tk-box"
      data-wide={wide}
      aria-label={`Kept track of: ${t.name}`}
      aria-busy={busy !== undefined}
    >
      <header className="pb-head">
        <MiniTrack stages={t.stages} />
        <div>
          <h4>{t.name}</h4>
          <small>
            {t.ended ? 'Over · ' : !t.kept && t.handed !== undefined ? `From ${t.handed} · ` : ''}
            {t.kept || t.lines.length > 0 ? t.sum : `one line for each ${t.one}`}
          </small>
        </div>
        {t.kept && !t.ended && (words.length + fresh > 0 || t.counts.late > 0) ? (
          <span className="pb-state" data-state="open">
            <Icon name={words.length + fresh > 0 ? 'bell' : 'clock'} size={15} />
            {words.length + fresh > 0 ? `${words.length + fresh} new` : `${t.counts.late} late`}
          </span>
        ) : null}
      </header>

      {said !== '' && said !== `${t.sum}.` ? (
        <p className="pb-said" role="status" data-quiet={quiet}>
          <Icon name={quiet ? 'eye' : 'check'} size={16} />
          <span>{only !== undefined && only.length > 0 ? brief(said) : said}</span>
          {t.undo && may && !quiet ? (
            <button
              type="button"
              className="chat-link"
              disabled={busy !== undefined}
              onClick={() => void go('Taking it back', () => doIt('undo'))}
            >
              Undo
            </button>
          ) : null}
        </p>
      ) : null}
      {!t.kept && t.brought !== undefined ? (
        <p className="wy-soft">
          {t.brought.lines.toLocaleString('en-GB')} {t.brought.lines === 1 ? 'line' : 'lines'} from {t.brought.from}; nothing there is
          changed.
          {t.brought.odd > 0 ? ` ${t.brought.odd} ${t.brought.odd === 1 ? 'cell' : 'cells'} could not be read and are left empty.` : ''}
        </p>
      ) : null}

      {/* which one, or where to */}
      {look.which !== undefined ? (
        <ul className="tk-which" aria-label="Which one">
          {look.which.lines
            .flatMap((id) => lineOf(id) ?? [])
            .map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  disabled={busy !== undefined || !may}
                  onClick={() =>
                    Object.keys(look.which!.turn).length === 0
                      ? (setLook({}), setSaid(''), setOnly([l.id]), setOpen(l.id))
                      : void line.turn(l.id, look.which!.turn)
                  }
                >
                  <b>{l.title}</b>
                  <span>{[l.sub, t.stages.find((s) => s.id === l.stage)?.name].filter((x) => x !== undefined).join(' · ')}</span>
                </button>
              </li>
            ))}
        </ul>
      ) : look.where !== undefined && may ? (
        <div className="tk-where">
          <div className="rd-chips" role="group" aria-label="Where it is now">
            {t.stages.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={busy !== undefined}
                onClick={() => void go('One moment', () => doIt('means', { said: look.where!.said, stage: s.id, line: look.where!.line }))}
              >
                {s.name}
              </button>
            ))}
          </div>
          <small>Next time XO knows what “{look.where.said}” means here.</small>
        </div>
      ) : null}

      {words.slice(0, 3).map((l) => (
        <WordFrom key={l.id} line={l} named busy={busy !== undefined || !may} onTell={(x) => line.tell(l.id, x)} />
      ))}

      {(!t.kept && !shown) || view === 'shape' ? (
        <ShapeOf t={t} may={may} busy={busy !== undefined} onDo={(w, c) => go(w, () => doIt('shape', { change: c }))} />
      ) : null}

      {/* where everything is */}
      {only === undefined && look.which === undefined && t.lines.length > 0 ? (
        <>
          {stations.length > 0 ? (
            <Rail
              stations={stations}
              at={at?.id}
              onAt={(id) => {
                setStation(id);
                setMost(12);
              }}
              label={days ? 'By the day they are due' : 'Where they are'}
            />
          ) : null}
          {dated && t.stages.length > 0 ? (
            <div className="tk-by" role="group" aria-label="Laid out by">
              <button
                type="button"
                aria-pressed={!days}
                onClick={() => {
                  setDays(false);
                  setStation(undefined);
                }}
              >
                By stage
              </button>
              <button
                type="button"
                aria-pressed={days}
                onClick={() => {
                  setDays(true);
                  setStation(undefined);
                }}
              >
                By day
              </button>
            </div>
          ) : null}
        </>
      ) : null}
      {look.which === undefined && t.lines.length > 0 && (t.kept || only !== undefined || shown) ? (
        only === undefined && stations.length > 0 ? (
          <>
            <div className="tk-cols" data-many={stations.length > 4}>
              {(wide ? stations : at === undefined ? [] : [at]).map((s) => {
                const k = s.end || wide ? Math.min(most, 6) + (most - 12) : most;
                return (
                  <section key={s.id} aria-label={s.name}>
                    <ul className="tk-lines">{s.lines.slice(0, k).map((l) => card(l, days))}</ul>
                    {s.lines.length === 0 && !wide ? <p className="wy-soft">Nothing here.</p> : null}
                    {s.lines.length > k ? (
                      <button type="button" className="chat-link" onClick={() => setMost((x) => x + 24)}>
                        {(s.count - k).toLocaleString('en-GB')} more
                      </button>
                    ) : null}
                  </section>
                );
              })}
            </div>
            {beside !== undefined ? (
              <section className="tk-beside" aria-label={beside.title}>
                <header>
                  <b>{beside.title}</b>
                  {beside.sub !== undefined ? <span>{beside.sub}</span> : null}
                  <button type="button" aria-label={`Close ${beside.title}`} onClick={() => setOpen(undefined)}>
                    <Icon name="x" size={17} />
                  </button>
                </header>
                <LineOpen {...lineProps(beside, days)} />
              </section>
            ) : null}
          </>
        ) : (
          <ul className="tk-lines">{shownLines.slice(0, most).map((l) => card(l, true))}</ul>
        )
      ) : null}
      {stills.length > 0 && t.kept ? (
        <section className="tk-still" aria-label="Not a word for long">
          <p>{stills.length === 1 ? 'One has' : `${stills.length} have`} not moved for three weeks or more. Still true?</p>
          <ul>
            {stills.slice(0, 3).map((l) => (
              <li key={l.id}>
                <span>
                  {l.title}
                  <small>{l.still!.days} days</small>
                </span>
                <button
                  type="button"
                  disabled={busy !== undefined || !may}
                  aria-label={`Still true: ${l.title}`}
                  onClick={() => void line.turn(l.id, { still: true })}
                >
                  Yes
                </button>
                <button
                  type="button"
                  className="chat-link"
                  aria-label={`Open ${l.title}`}
                  onClick={() => {
                    setDays(false);
                    setStation(l.stage);
                    setOpen(l.id);
                  }}
                >
                  Look
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {t.kept && may && only === undefined && look.which === undefined ? (
        <SayIt
          t={t}
          busy={busy !== undefined}
          onSay={(text) => go('Reading it', () => doIt('say', { text, ...(open !== undefined ? { line: open } : {}) }))}
          onFill={(values) => go('Putting it in', () => doIt('lines', { values }))}
        />
      ) : null}
      {t.kept && view === 'link' && !t.ended && see.canAuthor ? <Door ws={ws} t={t} /> : null}
      {view === 'name' ? (
        <NameIt
          name={t.name}
          busy={busy !== undefined}
          onName={(name) =>
            void go('One moment', () => doIt('shape', { change: { kind: 'name', name } })).then((ok) =>
              ok ? setView(undefined) : undefined,
            )
          }
        />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}

      {only !== undefined || look.which !== undefined ? (
        <p className="mt-only">
          <button
            type="button"
            className="chat-link"
            onClick={() => {
              setOnly(undefined);
              setLook({});
              setOpen(undefined);
              if (quiet) setSaid('');
            }}
          >
            Show all of it
          </button>
        </p>
      ) : see.canAuthor ? (
        <div className="wy-go pb-go">
          {!t.kept || t.ended ? (
            <button
              type="button"
              className="wy-main"
              disabled={busy !== undefined || t.fields.length === 0}
              onClick={() => void go('Opening it', () => doIt('keep'))}
            >
              <Icon name="check" size={17} />
              {t.ended ? 'Use it again' : 'Use it'}
            </button>
          ) : !t.ended && view !== 'link' && (t.door || t.wantsDoor) ? (
            <button type="button" className="wy-main" onClick={() => setView('link')}>
              <Icon name="link" size={17} />
              The link to add one
            </button>
          ) : t.kept && !t.ended ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'link'}
              onClick={() => setView((v) => (v === 'link' ? undefined : 'link'))}
            >
              Let others add
            </button>
          ) : null}
          {t.kept || shown ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'shape'}
              onClick={() => setView((v) => (v === 'shape' ? undefined : 'shape'))}
            >
              Stages and columns
            </button>
          ) : null}
          <button
            type="button"
            className="chat-link"
            aria-expanded={view === 'name'}
            onClick={() => setView((v) => (v === 'name' ? undefined : 'name'))}
          >
            Rename
          </button>
          {t.kept && t.lines.length > 0 ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void file()}>
              Excel
            </button>
          ) : null}
          {may && t.undo && (said === '' || quiet) ? (
            <button
              type="button"
              className="chat-link"
              disabled={busy !== undefined}
              onClick={() => void go('Taking it back', () => doIt('undo'))}
            >
              Undo
            </button>
          ) : null}
          {may && !t.kept && t.handed !== undefined ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>
              Not this one
            </button>
          ) : null}
          {may && t.kept ? (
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
      {!t.kept && t.wantsDoor ? (
        <p className="wy-soft">Once you use it, people can add one through a link, and see where theirs stands.</p>
      ) : null}
    </article>
  );
}

/** One box for a new line and for the news of one; or a field for each thing, for whoever likes that better. */
function SayIt(props: {
  t: TrackWire;
  busy: boolean;
  onSay: (text: string) => Promise<boolean>;
  onFill: (values: Readonly<Record<string, string>>) => Promise<boolean>;
}) {
  const { t, busy } = props;
  const [text, setText] = useState('');
  const [fill, setFill] = useState(false);
  const [v, setV] = useState<Readonly<Record<string, string>>>({});
  const names = t.fields
    .filter((f) => f.kind !== 'yes_no')
    .slice(0, 3)
    .map((f) => f.name.toLowerCase());
  return (
    <section className="tk-say" aria-label="Say something">
      {!fill ? (
        <form
          className="rd-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() !== '') void props.onSay(text.trim()).then((ok) => (ok ? setText('') : undefined));
          }}
        >
          <label>
            <span className="visually-hidden">A new {t.one}, or news of one</span>
            <input
              value={text}
              maxLength={2000}
              placeholder={t.lines.length === 0 ? `The first ${t.one}: ${names.join(', ')}` : `New ${t.one}, or news of one`}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button type="submit" className="ask-wait-go" disabled={busy || text.trim() === ''}>
            Note it
          </button>
        </form>
      ) : (
        <form
          className="tk-fill"
          onSubmit={(e) => {
            e.preventDefault();
            void props
              .onFill(Object.fromEntries(Object.entries(v).filter(([, x]) => x.trim() !== '')))
              .then((ok) => (ok ? setV({}) : undefined));
          }}
        >
          {t.fields.map((f) => (
            <label key={f.id}>
              <span>{f.name}</span>
              {f.kind === 'choice' || f.kind === 'yes_no' ? (
                <select value={v[f.id] ?? ''} onChange={(e) => setV((x) => ({ ...x, [f.id]: e.target.value }))}>
                  <option value="" />
                  {(f.kind === 'yes_no' ? ['Yes', 'No'] : (f.choices ?? [])).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={f.kind === 'date' ? 'date' : 'text'}
                  inputMode={f.kind === 'number' ? 'decimal' : undefined}
                  value={v[f.id] ?? ''}
                  maxLength={400}
                  onChange={(e) => setV((x) => ({ ...x, [f.id]: e.target.value }))}
                />
              )}
            </label>
          ))}
          <button type="submit" className="ask-wait-go" disabled={busy || Object.values(v).every((x) => x.trim() === '')}>
            Add it
          </button>
        </form>
      )}
      <button type="button" className="chat-link" onClick={() => setFill((x) => !x)}>
        {fill ? 'Say it instead' : 'Fill it in instead'}
      </button>
    </section>
  );
}
const whole = (u: string) => (/^https?:/.test(u) ? u : `${window.location.origin}/api${u}`);
/** The page on which people outside add one, and the page they get. */
function Door(props: { ws: string; t: TrackWire }) {
  const { client } = useSession();
  const { ws, t } = props;
  const cache = useQueryCache();
  const s = useQuery(wsKey(ws, `track-link-${t.trackId}`), () => client.trackLink(ws, t.trackId)).state;
  const [now, setNow] = useState<TrackLinkWire | undefined>();
  const [fresh, setFresh] = useState(false);
  const l = now ?? loadedValue(s);
  if (l === undefined) return <Spinner label="Getting the link" />;
  const change = (b: { open?: boolean; fresh?: boolean }) =>
    void client.changeTrackLink(ws, t.trackId, b).then((x) => {
      if (!x.ok) return;
      setNow(x.value);
      setFresh(b.fresh === true);
      for (const k of [`track-link-${t.trackId}`, `track-${t.trackId}`]) cache?.invalidate(wsKey(ws, k));
    });
  const url = l.url === undefined ? undefined : whole(l.url);
  return (
    <section className="ro-link" aria-label="Let others add">
      <div>
        {url !== undefined ? (
          <>
            <OpenLink address={url} name={t.name} place={/^https?:/.test(l.url!)} />
            <p>
              <a className="ask-wait-go" href={url} target="_blank" rel="noreferrer">
                Open it here
              </a>
              <button type="button" className="chat-link" onClick={() => change({ open: false })}>
                Close the page
              </button>
              <button type="button" className="chat-link" onClick={() => change({ fresh: true })}>
                New links
              </button>
            </p>
            <small className="wy-soft">
              {fresh
                ? 'The old links open nothing any more.'
                : 'No account, no app. Whoever adds one gets a page that shows where it stands.'}
            </small>
          </>
        ) : (
          <>
            <p>People add a {t.one} on a page of their own and see there where it stands. You are not asked how far it is any more.</p>
            <button type="button" className="ask-wait-go" onClick={() => change({ open: true })}>
              Open the page
            </button>
          </>
        )}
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
        <span className="visually-hidden">What it is called</span>
        <input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || name.trim().length < 2}>
        Call it so
      </button>
    </form>
  );
}

// ---- where trackers stand beside other things --------------------------------------------------------------------------------------------

export function useTracks(ws: string, pollMs?: number): readonly TrackLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'tracks'), () => client.tracks(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
export function Tracks(props: { all: readonly TrackLineWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Kept track of'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 8).map((x) => (
          <li key={x.trackId}>
            <button
              type="button"
              aria-expanded={open === x.trackId}
              onClick={() => setOpen((o) => (o === x.trackId ? undefined : x.trackId))}
            >
              <MiniTrack stages={x.stages} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>
                  {x.handed !== undefined && !x.kept ? `From ${x.handed}: look it over · ` : ''}
                  {x.fresh > 0 ? `${x.fresh} new · ` : ''}
                  {x.sum}
                </small>
              </span>
            </button>
            {open === x.trackId ? (
              <div className="ask-wait-in">
                <TrackById trackId={x.trackId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: what came in from outside, what is late, and what is due today. */
export function KeptTrackOf(props: { see: SeeActions }) {
  const all = useTracks(props.see.workspaceId, 60_000).filter(
    (x) => x.fresh > 0 || x.late > 0 || x.today > 0 || (!x.kept && x.handed !== undefined),
  );
  return <Tracks all={all.slice(0, 3)} see={props.see} heading="Kept track of" />;
}
