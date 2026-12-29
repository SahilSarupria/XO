/**
 * ADR 0176 to 0179 — a letter or a contract somebody else wrote, to look at and to touch: its days on a line, what one has to do as things to tick off, five tiles for
 * what everybody looks for, and the paper itself with those places lit. A question is answered with the spot it stands at; a second version with a ribbon for each change.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { DraftWire } from '../../platform/wire-pages';
import type { PlaceWire, PointWire, PrintLineWire, PrintLookWire, PrintWire, TopicWire } from '../../platform/wire-prints';
import { PageCard } from '../drafts/PageCard';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { useLast } from '../whole/last';
import { glide } from '../whole/parts';
import { Days, shownDays } from './Days';
import { PaperMap, ROWS, rowsOf, Spot, WholePaper } from './Paper';
import { MiniPaper, TOPIC_NAME, toneOf, TopicSign, type Lit, type Tone } from './parts';
import { ChangeCard, inWords, Outcome, Ribbons } from './Ribbons';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/placing.css';
import '../../styles/roads.css';
import '../../styles/prints.css';

type Said = { readonly said?: string; readonly quiet?: true } & PrintLookWire;
export function PrintById(props: { printId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `print-${props.printId}`), () => client.print(ws, props.printId)).state;
  const p = loadedValue(s);
  const { ref, last } = useLast(props.printId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” is not kept any more.</p>;
  const { printId: _i, name: _n, see, ...said } = props;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniPaper kind={p?.kind ?? 'letter'} days={p?.flags ?? []} />
          <p>
            <b>{p?.name ?? props.name}</b>
            <small>{props.said !== undefined && props.said !== '' ? props.said : 'It stands further down, as it is now.'}</small>
          </p>
          <button type="button" className="chat-link" onClick={() => setHere(true)}>
            Open
          </button>
        </div>
      ) : p === undefined ? (
        <Spinner label={`Opening “${props.name}”`} />
      ) : (
        <PrintCard print={p} see={see} {...said} />
      )}
    </div>
  );
}

type Part = 'us' | 'open' | 'cost' | 'not' | 'else' | 'may' | 'them' | 'day';
const PARTS: readonly { readonly id: Part; readonly name: string; readonly has: (p: PointWire) => boolean }[] = [
  { id: 'us', name: 'For you', has: (p) => p.kind === 'do' && (p.who === 'us' || p.who === 'both') },
  { id: 'open', name: 'For whom?', has: (p) => p.kind === 'do' && p.who === 'open' },
  { id: 'cost', name: 'Costs', has: (p) => p.kind === 'cost' },
  { id: 'not', name: 'Not allowed', has: (p) => p.kind === 'not' && p.who !== 'them' },
  { id: 'else', name: 'If not', has: (p) => p.kind === 'else' },
  { id: 'may', name: 'You may', has: (p) => p.kind === 'may' && p.who !== 'them' },
  { id: 'them', name: 'They', has: (p) => p.who === 'them' && (p.kind === 'do' || p.kind === 'may' || p.kind === 'not') },
  { id: 'day', name: 'Happens', has: (p) => p.kind === 'day' },
];
type View = 'asks' | 'name' | 'paper';
export function PrintCard(props: { print: PrintWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const uid = useId().replace(/[^a-z0-9]/gi, '');
  const [p, setP] = useState(props.print);
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [view, setView] = useState<View | undefined>(props.open === 'asks' ? 'asks' : props.open === 'paper' ? 'paper' : undefined);
  // an answer to a question shows what it is about, and nothing else, until all of it is wanted
  const [only, setOnly] = useState(
    props.none === true || (props.open === undefined && ((props.lit?.length ?? 0) > 0 || (props.places?.length ?? 0) > 0)),
  );
  const [compare, setCompare] = useState(props.open === 'changes' || (props.print.against !== undefined && !props.print.kept));
  const [change, setChange] = useState<string | undefined>();
  const [talk, setTalk] = useState<readonly string[]>([]);
  const [topic, setTopic] = useState<TopicWire | undefined>();
  const [part, setPart] = useState<Part | undefined>();
  const [open, setOpen] = useState<string | undefined>();
  const [spot, setSpot] = useState<number | undefined>();
  const [draft, setDraft] = useState<DraftWire | undefined>();
  const [gone, setGone] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const { printId } = p;
  // the same paper may stand in several places: each shows it as it is now
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `print-${printId}`);
    const held = () => loadedValue(cache.state<PrintWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.print(ws, printId));
    return cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setP((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
  }, [client, cache, ws, printId]);
  const lit = useMemo<readonly Lit[]>(
    () => [...p.points.map((x) => ({ ...x.at, tone: toneOf(x), id: x.id })), ...p.left.map((x) => ({ ...x.at, tone: 'left' as Tone }))],
    [p],
  );
  const may = see.canAuthor && !p.ended;
  const changed = () => {
    for (const k of ['prints', `print-${printId}`]) cache?.invalidate(wsKey(ws, k));
  };
  async function go(words: string, f: () => Promise<Result<PrintWire>>, say = ''): Promise<boolean> {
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
      setP(x.value);
      setSaid(say);
      setQuiet(false);
    });
    return true;
  }
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.printDo(ws, printId, what, b);
  const done = (point: string, on: boolean) => void go('One moment', () => doIt('done', { point, on }));
  async function write(kind: 'ask' | 'notice' | 'yes', more: { asks?: readonly string[]; changes?: readonly string[] } = {}) {
    setBusy('Writing the letter');
    setProblem(undefined);
    const x = await client.printLetter(ws, printId, { kind, ...more });
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    setDraft(x.value);
    setView(undefined);
    setTalk([]);
  }
  async function calendar() {
    setBusy('Making the file');
    const f = await client.printDays(ws, printId);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? 'days.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function away() {
    setBusy('Taking it away');
    const x = await client.removePrint(ws, printId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'prints'));
    setGone(true);
  }
  if (gone) return <p className="wy-soft">“{p.name}” is not kept.</p>;

  const pointOf = (id: string): PointWire | undefined => p.points.find((x) => x.id === id);
  /** Goes to where a point stands, in the list it belongs to. */
  const look = (id: string) => {
    const x = pointOf(id);
    if (x === undefined) return;
    setPart(PARTS.find((g) => g.has(x))?.id);
    setOpen(id);
    setTopic(undefined);
    setTimeout(() => list.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 60);
  };
  const g = p.against;
  const both = compare && g !== undefined && !only;
  // what has a day comes first, in the order of the days, and what is done last
  const byDay = (l: readonly PointWire[]): readonly PointWire[] =>
    [...l].sort((a, b) => Number(a.done !== undefined) - Number(b.done !== undefined) || (a.day ?? '9').localeCompare(b.day ?? '9'));
  const parts = PARTS.map((x) => ({
    ...x,
    points: x.id === 'us' || x.id === 'day' ? byDay(p.points.filter(x.has)) : p.points.filter(x.has),
  })).filter((x) => x.points.length > 0);
  const now = parts.find((x) => x.id === part) ?? parts[0];
  const tile = p.tiles.find((t) => t.topic === topic);
  const days = shownDays(p);
  const agreement = p.kind === 'contract' || p.kind === 'terms';
  const canEnd = agreement && p.tiles.some((t) => t.topic === 'out' && !t.silent) && !p.ended;
  const asks = p.opens;
  const keep = () =>
    void go(
      'Keeping it',
      () => doIt('keep'),
      days.some((f) => !f.past)
        ? `Kept${g !== undefined ? ' in place of the older one' : ''}. Its days come up on Home in time.`
        : 'Kept. Ask about it in any chat.',
    );
  const row = (x: PointWire) => (
    <Row
      key={x.id}
      point={x}
      blocks={p.blocks}
      open={open === x.id}
      busy={busy !== undefined}
      may={may}
      onOpen={() => setOpen((o) => (o === x.id ? undefined : x.id))}
      onDone={(on) => done(x.id, on)}
    />
  );
  return (
    <article className="wy-card pb-card pr-box" aria-label={`Paper: ${p.name}`} aria-busy={busy !== undefined}>
      <header className="pb-head">
        <MiniPaper kind={p.kind} days={p.flags} />
        <div>
          <h4>{p.name}</h4>
          <small>
            {p.ended ? 'Does not count any more · ' : p.replaced ? 'There is a newer one · ' : ''}
            {!p.kept && p.handed !== undefined ? `From ${p.handed} · ` : ''}
            {both ? sumOf(g.changes.filter((c) => !c.small).length) : p.sum}
          </small>
        </div>
        {p.kept && !p.ended ? (
          <span className="pb-state" data-state="full">
            <Icon name="check" size={15} />
            Kept
          </span>
        ) : null}
      </header>

      {said !== '' ? (
        <p className="pb-said" role="status" data-quiet={quiet}>
          <Icon name={quiet ? (props.none === true ? 'search' : 'eye') : 'check'} size={16} />
          <span>{said}</span>
        </p>
      ) : null}
      {p.guessed && !only && may ? (
        <p className="pr-who">
          <span>
            Read for you as the <b>{p.us.called}</b>
          </span>
          <button
            type="button"
            className="chat-link"
            disabled={busy !== undefined}
            onClick={() => void go('Turning it round', () => doIt('turn', { other: true }), 'Turned round.')}
          >
            We are the {p.them.called}
          </button>
        </p>
      ) : null}
      {p.ocr && !only ? <p className="wy-soft">Read from a picture: compare the figures with the paper.</p> : null}
      {p.cut && !only ? <p className="wy-soft">It is very long. XO read the first part.</p> : null}

      {only ? (
        (props.places?.length ?? 0) === 0 && (props.lit?.length ?? 0) > 1 ? (
          // several things at once are a list to go through; one thing is shown where it stands
          <Few of={byDay((props.lit ?? []).flatMap((id) => pointOf(id) ?? [])).map(row)} />
        ) : (
          <Found p={p} lit={props.lit ?? []} places={props.places ?? []} />
        )
      ) : (
        <>
          {g !== undefined ? (
            <div className="pr-by" role="group" aria-label="Look at">
              <button type="button" aria-pressed={compare} onClick={() => setCompare(true)}>
                What changed
              </button>
              <button type="button" aria-pressed={!compare} onClick={() => setCompare(false)}>
                What it says now
              </button>
            </div>
          ) : null}
          {both ? (
            <Changes
              p={p}
              at={change}
              onAt={setChange}
              talk={talk}
              onTalk={may ? (id) => setTalk((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])) : undefined}
            />
          ) : (
            <>
              <Days
                print={p}
                may={may}
                busy={busy !== undefined}
                onDone={done}
                onLook={look}
                onStart={(start) => void go('Counting anew', () => doIt('turn', { start }), 'The days are counted from there.')}
              />
              {parts.length > 0 ? (
                <section className="pr-list" ref={list} aria-label="What it says">
                  <div className="pr-tabs" role="group" aria-label="Show">
                    {parts.map((x) => (
                      <button
                        key={x.id}
                        type="button"
                        aria-pressed={x.id === now?.id}
                        data-tone={toneOf(x.points[0]!)}
                        onClick={() => {
                          setPart(x.id);
                          setOpen(undefined);
                        }}
                      >
                        {x.name}
                        <i>{x.id === 'us' ? x.points.filter((y) => y.done === undefined).length : x.points.length}</i>
                      </button>
                    ))}
                  </div>
                  <Few key={now?.id} of={now?.points.map(row) ?? []} />
                </section>
              ) : null}
              {p.tiles.length > 0 ? (
                <section className="pr-tiles" aria-label="At a glance">
                  {p.tiles.map((t) => (
                    <button
                      key={t.topic}
                      type="button"
                      data-silent={t.silent}
                      aria-expanded={t.silent ? undefined : topic === t.topic}
                      disabled={t.silent || t.points.length + t.places.length === 0}
                      onClick={() => setTopic((x) => (x === t.topic ? undefined : t.topic))}
                    >
                      <TopicSign topic={t.topic} />
                      <small>{TOPIC_NAME[t.topic]}</small>
                      <b>{t.big}</b>
                      {t.small !== undefined ? <span>{t.small}</span> : null}
                    </button>
                  ))}
                  {tile !== undefined ? (
                    <div className="pr-tile-open">
                      {[
                        ...new Map(
                          [...tile.places, ...tile.points.flatMap((id) => pointOf(id)?.at ?? [])].map((x) => [`${x.b}-${x.from}`, x]),
                        ).values(),
                      ]
                        .slice(0, 5)
                        .map((x) => (
                          <Spot key={`${x.b}-${x.from}`} blocks={p.blocks} at={x} />
                        ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
              <section className="pr-paper" aria-label="The paper" data-one={rowsOf(p.blocks).length <= ROWS}>
                <PaperMap
                  blocks={p.blocks}
                  lit={lit}
                  at={spot}
                  onAt={(b) => {
                    setSpot(b);
                    setView('paper');
                  }}
                />
                <p>
                  <button
                    type="button"
                    className="chat-link"
                    aria-expanded={view === 'paper'}
                    onClick={() => {
                      setSpot(undefined);
                      setView((v) => (v === 'paper' ? undefined : 'paper'));
                    }}
                  >
                    {view === 'paper' ? 'Close the paper' : 'Read the paper'}
                  </button>
                  <small data-tone="us">
                    <i /> for you
                  </small>
                  <small data-tone="them">
                    <i /> for them, or good to know
                  </small>
                  {p.left.length > 0 ? (
                    <small data-tone="left">
                      <i /> {p.left.length === 1 ? 'one sentence' : `${p.left.length} sentences`} XO read nothing from
                    </small>
                  ) : null}
                </p>
                {view === 'paper' ? <WholePaper blocks={p.blocks} lit={lit} at={spot} id={`pr${uid}`} /> : null}
              </section>
            </>
          )}
        </>
      )}

      {view === 'asks' ? (
        <Asks print={p} busy={busy !== undefined} picked={talk.length} onWrite={(ids) => void write('ask', { asks: ids, ...picked() })} />
      ) : null}
      {view === 'name' ? (
        <NameIt
          name={p.name}
          busy={busy !== undefined}
          onName={(name) => void go('One moment', () => doIt('name', { name })).then((ok) => (ok ? setView(undefined) : undefined))}
        />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}
      {draft !== undefined ? <PageCard key={draft.draftId} draft={draft} see={see} /> : null}

      {only ? (
        <p className="mt-only">
          <button
            type="button"
            className="chat-link"
            onClick={() => {
              setOnly(false);
              setCompare(false);
              if (quiet) setSaid('');
            }}
          >
            Show all of it
          </button>
          {!p.kept && may ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={keep}>
              Keep it
            </button>
          ) : null}
        </p>
      ) : see.canAuthor ? (
        <div className="wy-go pb-go">
          {talk.length > 0 && both ? (
            <button
              type="button"
              className="wy-main"
              disabled={busy !== undefined}
              onClick={() => void write('ask', { asks: [], ...picked() })}
            >
              <Icon name="mail" size={17} />
              Write to them about {talk.length === 1 ? 'it' : `these ${talk.length}`}
            </button>
          ) : !p.kept || p.ended ? (
            <button type="button" className="wy-main" disabled={busy !== undefined} onClick={keep}>
              <Icon name="check" size={17} />
              {p.ended ? 'It counts again' : g !== undefined ? 'Keep this one' : 'Keep it'}
            </button>
          ) : null}
          {p.kept && !p.ended && days.some((f) => !f.past && !f.done) ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void calendar()}>
              Into my calendar
            </button>
          ) : null}
          {may && !both ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'asks'}
              onClick={() => setView((v) => (v === 'asks' ? undefined : 'asks'))}
            >
              Ask them{asks.length > 0 ? ` (${asks.length})` : ''}
            </button>
          ) : null}
          {may && p.kind === 'letter' && !both ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void write('yes')}>
              Answer it
            </button>
          ) : null}
          {may && canEnd && p.kept ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void write('notice')}>
              Give notice
            </button>
          ) : null}
          {p.kept && may ? (
            <>
              <button
                type="button"
                className="chat-link"
                aria-expanded={view === 'name'}
                onClick={() => setView((v) => (v === 'name' ? undefined : 'name'))}
              >
                Rename
              </button>
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('One moment', () => doIt('end'), 'It does not come up any more. You can still read it here.')}
              >
                It is over
              </button>
            </>
          ) : null}
          {!p.kept && p.handed !== undefined && may ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>
              Not this one
            </button>
          ) : null}
        </div>
      ) : (
        <p className="wy-soft">Somebody who may set up work here can keep it.</p>
      )}
    </article>
  );
  function picked(): { changes?: readonly string[] } {
    const l = (g?.changes ?? []).filter((c) => talk.includes(c.id)).map(inWords);
    return l.length > 0 ? { changes: l } : {};
  }
}
const sumOf = (n: number): string =>
  n === 0 ? 'Nothing that counts was changed' : `${n} ${n === 1 ? 'thing was' : 'things were'} changed`;

/** What answers a question: each spot once, as it stands in the paper. */
function Found(props: { p: PrintWire; lit: readonly string[]; places: readonly PlaceWire[] }) {
  const { p } = props;
  const spots = new Map<string, PlaceWire>();
  const put = (x: PlaceWire): void => {
    // two readings of one sentence are one spot
    if ([...spots.values()].some((y) => y.b === x.b && x.from < y.to && x.to > y.from)) return;
    spots.set(`${x.b}-${x.from}`, x);
  };
  props.places.forEach(put);
  props.lit.forEach((id) => p.points.filter((x) => x.id === id).forEach((x) => put(x.at)));
  const l = [...spots.values()];
  const [all, setAll] = useState(false);
  if (l.length === 0) return null;
  const list = all ? l : l.slice(0, 3);
  return (
    <div className="pr-found">
      {list.map((x) => (
        <Spot key={`${x.b}-${x.from}`} blocks={p.blocks} at={x} />
      ))}
      {l.length > list.length ? (
        <button type="button" className="chat-link" onClick={() => setAll(true)}>
          {l.length - list.length} more places
        </button>
      ) : null}
    </div>
  );
}
function Few(props: { of: readonly React.ReactNode[] }) {
  const [all, setAll] = useState(false);
  const l = all || props.of.length <= 5 ? props.of : props.of.slice(0, 4);
  return (
    <>
      <ul className="pr-points">{l}</ul>
      {props.of.length > l.length ? (
        <button type="button" className="chat-link" onClick={() => setAll(true)}>
          {props.of.length - l.length} more
        </button>
      ) : null}
    </>
  );
}
function Row(props: {
  point: PointWire;
  blocks: PrintWire['blocks'];
  open: boolean;
  busy: boolean;
  may: boolean;
  onOpen: () => void;
  onDone: (on: boolean) => void;
}) {
  const { point: x } = props;
  const mine = x.kind === 'do' && x.who !== 'them';
  // "within 30 days" is said once
  const span = x.rule
    ?.replace(/^(?:within|at least|by) /, '')
    .split(' ')
    .slice(0, 3)
    .join(' ');
  const when =
    x.days !== undefined
      ? `${x.by ? 'by ' : ''}${x.days}`
      : span !== undefined && x.what.toLowerCase().includes(span.split(' ').slice(0, 2).join(' ').toLowerCase())
        ? undefined
        : x.rule;
  return (
    <li data-tone={toneOf(x)} data-done={x.done !== undefined} data-open={props.open}>
      {mine ? (
        <button
          type="button"
          className="pr-ring"
          aria-pressed={x.done !== undefined}
          aria-label={`${x.done !== undefined ? 'Not done after all' : 'Done'}: ${x.what}`}
          disabled={props.busy || !props.may}
          onClick={() => props.onDone(x.done === undefined)}
        >
          <Icon name="check" size={15} />
        </button>
      ) : (
        <i className="pr-dot" aria-hidden="true" />
      )}
      <button type="button" className="pr-what" aria-expanded={props.open} onClick={props.onOpen}>
        {x.cond !== undefined ? <small>{x.cond}</small> : null}
        <span>{x.what}</span>
        {x.items.length > 0 ? (
          <ul>
            {x.items.slice(0, props.open ? 40 : 4).map((y) => (
              <li key={y}>{y}</li>
            ))}
            {!props.open && x.items.length > 4 ? <li>and {x.items.length - 4} more</li> : null}
          </ul>
        ) : null}
        {when !== undefined || x.money.length > 0 || x.how !== undefined || x.done !== undefined ? (
          <span className="pr-chips">
            {when !== undefined ? (
              <em data-late={x.late}>
                {when}
                {x.away !== undefined ? <i>{x.away}</i> : null}
              </em>
            ) : null}
            {x.clock !== undefined ? <em>{x.clock}</em> : null}
            {x.money.map((m) => (
              <em key={m} data-money="true">
                {m}
              </em>
            ))}
            {x.how !== undefined && !x.what.toLowerCase().includes(x.how.toLowerCase()) ? <em>{x.how}</em> : null}
            {x.done !== undefined ? <em data-done="true">done{x.done.by !== '' ? ` by ${x.done.by}` : ''}</em> : null}
          </span>
        ) : null}
      </button>
      {props.open ? (
        <div className="pr-in">
          <Spot blocks={props.blocks} at={x.at} />
          {x.counted !== undefined ? (
            <small className="pr-how">
              <Icon name="clock" size={14} />
              {x.counted}
            </small>
          ) : null}
          {x.byModel ? <small className="pr-how">The AI model pointed at this sentence.</small> : null}
        </div>
      ) : null}
    </li>
  );
}
function Changes(props: {
  p: PrintWire;
  at: string | undefined;
  onAt: (id: string | undefined) => void;
  talk: readonly string[];
  onTalk: ((id: string) => void) | undefined;
}) {
  const g = props.p.against!;
  const box = useRef<HTMLUListElement>(null);
  const [small, setSmall] = useState(false);
  const big = g.changes.filter((c) => !c.small);
  const rest = g.changes.filter((c) => c.small);
  const go = (id: string) => {
    if (rest.some((c) => c.id === id)) setSmall(true);
    props.onAt(id);
    setTimeout(() => box.current?.querySelector(`#pr-${id}`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 60);
  };
  const card = (c: (typeof big)[number]) => (
    <ChangeCard
      key={c.id}
      change={c}
      on={props.at === c.id}
      ticked={props.talk.includes(c.id)}
      {...(props.onTalk !== undefined ? { onTick: () => props.onTalk!(c.id) } : {})}
      onOpen={() => props.onAt(props.at === c.id ? undefined : c.id)}
    />
  );
  return (
    <section className="pr-changes" aria-label="What changed">
      {g.far ? <p className="wy-soft">Hardly anything is alike. These may be two different papers.</p> : null}
      <Ribbons against={g} blocks={props.p.blocks} at={props.at} onAt={go} />
      <Outcome against={g} />
      <ul className="pr-cards" ref={box}>
        {big.map(card)}
        {small ? rest.map(card) : null}
      </ul>
      {rest.length > 0 ? (
        <button type="button" className="chat-link" aria-expanded={small} onClick={() => setSmall((x) => !x)}>
          {small
            ? 'Hide the small ones'
            : `${rest.length} small ${rest.length === 1 ? 'one' : 'ones'}: numbers of paragraphs, commas, places`}
        </button>
      ) : null}
      <small className="wy-soft">
        Compared word by word with “{g.name}”. {g.same} {g.same === 1 ? 'paragraph is' : 'paragraphs are'} the same.
      </small>
    </section>
  );
}
function Asks(props: { print: PrintWire; busy: boolean; picked: number; onWrite: (asks: readonly string[]) => void }) {
  const l = props.print.opens;
  const [on, setOn] = useState<readonly string[]>(l.map((x) => x.id));
  const [own, setOwn] = useState('');
  const n = on.length + (own.trim() === '' ? 0 : 1) + props.picked;
  return (
    <section className="pr-asks" aria-label="Ask them">
      {l.length > 0 ? <p>It leaves these open:</p> : null}
      <ul>
        {l.map((x) => (
          <li key={x.id}>
            <label>
              <input
                type="checkbox"
                checked={on.includes(x.id)}
                onChange={() => setOn((o) => (o.includes(x.id) ? o.filter((y) => y !== x.id) : [...o, x.id]))}
              />
              <span>
                {x.ask}
                <small>{x.why}</small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <label className="pr-own">
        <span className="visually-hidden">A question of your own</span>
        <input value={own} maxLength={300} placeholder="A question of your own" onChange={(e) => setOwn(e.target.value)} />
      </label>
      <button
        type="button"
        className="ask-wait-go"
        disabled={props.busy || n === 0}
        onClick={() => props.onWrite([...on, ...(own.trim() === '' ? [] : [own.trim()])])}
      >
        Write the letter
      </button>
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
        <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || name.trim().length < 2}>
        Call it so
      </button>
    </form>
  );
}

// ---- where papers stand beside other things ----------------------------------------------------------------------------------------------

export function usePrints(ws: string, pollMs?: number): readonly PrintLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'prints'), () => client.prints(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
const nextWords = (x: PrintLineWire): string =>
  x.handed !== undefined && !x.kept
    ? `From ${x.handed}: look it over`
    : x.next === undefined
      ? x.sum
      : `${x.next.words}, ${x.next.away}: ${x.next.kind === 'tell' ? 'last day to say that you end it' : x.next.what}`;
export function Prints(props: {
  all: readonly PrintLineWire[];
  see: SeeActions;
  heading?: string;
  most?: number;
  onOpen?: (id: string | undefined) => void;
}) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Letters and contracts'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes pr-lanes">
        {props.all.slice(0, props.most ?? 8).map((x) => (
          <li key={x.printId} data-near={x.next?.near === true} data-late={x.next?.late === true}>
            <button
              type="button"
              aria-expanded={open === x.printId}
              onClick={() => {
                const to = open === x.printId ? undefined : x.printId;
                setOpen(to);
                props.onOpen?.(to);
              }}
            >
              <MiniPaper kind={x.kind} days={x.flags} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>{nextWords(x)}</small>
              </span>
            </button>
            {open === x.printId ? (
              <div className="ask-wait-in">
                <PrintById printId={x.printId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: a day that comes near, one that went by, and what an assistant handed over. */
export function KeptPaper(props: { see: SeeActions }) {
  // what somebody has open stays there when its nearest day is ticked off, so that the tick can be taken back
  const [held, setHeld] = useState<string | undefined>();
  const all = usePrints(props.see.workspaceId, 120_000).filter(
    (x) => x.next?.near === true || x.next?.late === true || (!x.kept && x.handed !== undefined) || x.printId === held,
  );
  return <Prints all={all} most={3} see={props.see} heading="Letters and contracts" onOpen={setHeld} />;
}
/** All that are kept, in the order of their next day. */
export function PrintsCard(props: { lines: readonly PrintLineWire[]; see: SeeActions }) {
  return (
    <article className="wy-card pb-card" aria-label="Letters and contracts">
      <p>
        <b>{props.lines.length === 1 ? 'One paper is kept' : `${props.lines.length} papers are kept`}, the one with the next day first.</b>
      </p>
      <Prints all={props.lines} most={40} see={props.see} />
    </article>
  );
}
