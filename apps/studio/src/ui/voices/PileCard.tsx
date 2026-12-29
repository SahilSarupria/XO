/**
 * ADR 0180 to 0182 — a pile of comments, seen as the people who wrote them. What must not wait stands on top; everybody else stands with those who spoke of the same;
 * a tap on a crowd lets them speak. What is sorted wrong is put right where it stands, and holds for the next ones too.
 */
import { useEffect, useRef, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { DraftWire } from '../../platform/wire-pages';
import type { GroupWire, PileLineWire, PileWire, SaidWire, ToneWire, VoicesLookWire } from '../../platform/wire-voices';
import { PageCard } from '../drafts/PageCard';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { useLast } from '../whole/last';
import { glide } from '../whole/parts';
import { countOf, Crowd, Sample, type Look } from './Crowd';
import { Months, Shifted } from './Then';
import { Quote, Stars } from './Words';
import '../../styles/ways.css';
import '../../styles/placing.css';
import '../../styles/roads.css';
import '../../styles/voices.css';

type Said = { readonly said?: string; readonly quiet?: true } & VoicesLookWire;
/** The pile, small: a few people, as many of each kind as there are. */
export function MiniCrowd(props: { counts: PileWire['counts'] }) {
  const { good, bad, wish, ask } = props.counts;
  const all = Math.max(1, good + bad + wish + ask);
  const l: ToneWire[] = [];
  for (const [t, n] of [['bad', bad], ['wish', wish], ['good', good], ['ask', ask]] as const) for (let i = 0; i < Math.round((n / all) * 7); i++) l.push(t);
  const at = [[14, 16], [29, 12], [21, 28], [36, 26], [10, 33], [29, 40], [16, 44]] as const;
  return (
    <svg className="vc-mini" width="44" height="50" viewBox="0 0 44 50" aria-hidden="true">
      {at.map(([x, y], i) => <Mini key={i} tone={l[i] ?? 'plain'} x={x} y={y} />)}
    </svg>
  );
} // prettier-ignore
const Mini = (p: { tone: ToneWire; x: number; y: number }) => (
  <g className="vc-one" data-tone={p.tone} transform={`translate(${p.x} ${p.y})`}>
    {p.tone === 'bad' ? <rect x="-4.6" y="-4.6" width="9.2" height="9.2" rx="2" transform="rotate(45)" /> : <circle r="5" />}
  </g>
);
export function PileById(props: { pileId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `pile-${props.pileId}`), () => client.pile(ws, props.pileId)).state;
  const p = loadedValue(s);
  const { ref, last } = useLast(props.pileId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” is not kept any more.</p>;
  const { pileId: _i, name: _n, see, ...said } = props;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniCrowd counts={p?.counts ?? { good: 1, bad: 1, wish: 1, ask: 0 }} />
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
        <PileCard pile={p} see={see} {...said} />
      )}
    </div>
  );
}
const LOOKS: readonly { readonly id: Look; readonly name: string; readonly n: (p: PileWire) => number }[] = [
  { id: 'all', name: 'All', n: (p) => p.people },
  { id: 'unhappy', name: 'To improve', n: (p) => p.counts.bad + p.counts.wish },
  // only where somebody asked for just these: the numbers are then those of the answer
  { id: 'bad', name: 'Complaints', n: (p) => p.counts.bad },
  { id: 'wish', name: 'Wishes', n: (p) => p.counts.wish },
  { id: 'good', name: 'Liked', n: (p) => p.counts.good },
  { id: 'ask', name: 'Asked', n: (p) => p.counts.ask },
];
const lookFor = (t: ToneWire | undefined): Look => (t === undefined || t === 'plain' ? 'all' : t);
type View = 'name' | 'more' | 'did' | 'group' | 'join' | 'new';
export function PileCard(props: { pile: PileWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [p, setP] = useState(props.pile);
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [look, setLook] = useState<Look>(lookFor(props.tone));
  const [at, setAt] = useState<string | undefined>();
  const [month, setMonth] = useState<string | undefined>();
  const [all, setAll] = useState(false);
  const [then, setThen] = useState(props.open === 'change');
  const [view, setView] = useState<View | undefined>();
  const [allFirst, setAllFirst] = useState(false);
  const [draft, setDraft] = useState<DraftWire | undefined>();
  const [gone, setGone] = useState(false);
  // an answer shows whom it is about; the whole crowd is one tap away
  const asked = (props.lit?.length ?? 0) > 0;
  // "has the wait got better?", where something was done about it: the two times of that, and nothing else
  const helped = props.open === 'change' && props.groups?.length === 1 ? p.groups.find((g) => g.id === props.groups![0] && g.did.length > 0) : undefined; // prettier-ignore
  const [only, setOnly] = useState(asked || helped !== undefined || props.words !== undefined || props.open === 'serious' || (props.none === true && (props.groups?.length ?? 0) === 0)); // prettier-ignore
  const [found, setFound] = useState<readonly SaidWire[] | undefined>(props.words);
  const lit = !only && props.groups !== undefined && at === undefined && month === undefined ? props.groups.slice(0, 3) : undefined;
  const [words, setWords] = useState<{ readonly said: readonly SaidWire[]; readonly all: number } | undefined>();
  const panel = useRef<HTMLElement>(null);
  const { pileId } = p;
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `pile-${pileId}`);
    const held = () => loadedValue(cache.state<PileWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.pile(ws, pileId));
    return cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setP((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
  }, [client, cache, ws, pileId]);
  const tone = look === 'all' || look === 'unhappy' ? undefined : look;
  const want = at !== undefined || month !== undefined ? `${at ?? ''}|${tone ?? look}|${month ?? ''}` : undefined;
  const [stale, setStale] = useState(0);
  useEffect(() => {
    if (want === undefined) return setWords(undefined);
    let on = true;
    const [g, , m] = want.split('|');
    void client.pileSaid(ws, pileId, { group: g === '' ? undefined : g, tone, month: m === '' ? undefined : m }).then((x) => {
      if (!on) return;
      if (x.ok) setWords(x.value);
      else setProblem(x.problem);
    });
    return () => {
      on = false;
    };
  }, [client, ws, pileId, want, tone, stale]);
  // a conversation keeps whose words they were, and they are fetched as they are now
  const ids = props.lit?.join(',');
  const had = props.words !== undefined;
  useEffect(() => {
    if (ids === undefined || ids === '' || (had && stale === 0)) return;
    void client.pileSaid(ws, pileId, { ids }).then((x) => (x.ok ? setFound(x.value.said) : undefined));
  }, [client, ws, pileId, ids, had, stale]);
  const may = see.canAuthor && !p.ended;
  const changed = () => {
    for (const k of ['piles', `pile-${pileId}`]) cache?.invalidate(wsKey(ws, k));
  };
  async function go(doing: string, f: () => Promise<Result<PileWire>>, say: string | ((x: PileWire) => string) = ''): Promise<boolean> {
    setBusy(doing);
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
      setSaid(typeof say === 'string' ? say : say(x.value));
      setQuiet(false);
      // a group that is not there any more is not looked at any more
      setAt((g) => (g === undefined || g === '-' || x.value.groups.some((y) => y.id === g) ? g : undefined));
      setStale((k) => k + 1);
    });
    return true;
  }
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.pileDo(ws, pileId, what, b);
  const sort = (b: Readonly<Record<string, unknown>>, say: string | ((x: PileWire) => string)) => go('Sorting', () => doIt('sort', b), say);
  async function write(id?: string) {
    setBusy('Writing it');
    setProblem(undefined);
    const x = await client.pileLetter(ws, pileId, id);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    setDraft(x.value);
  }
  async function file() {
    setBusy('Making the file');
    const f = await client.pileFile(ws, pileId);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? 'what-people-say.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function away() {
    setBusy('Taking it away');
    const x = await client.removePile(ws, pileId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'piles'));
    setGone(true);
  }
  if (gone) return <p className="wy-soft">“{p.name}” is not kept.</p>;
  const pick = (id: string | undefined) => {
    glide(() => {
      setAt(id);
      setView(undefined);
      setWords(undefined);
    });
    if (id !== undefined) setTimeout(() => panel.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 80);
  };
  const g = p.groups.find((x) => x.id === at);
  const named = p.groups.map((x) => ({ id: x.id, name: x.name }));
  const waiting = p.serious.filter((s) => !s.seen);
  const open = only && asked && props.open !== 'serious';
  const quotes = (l: readonly SaidWire[]) => (
    <Quotes
      list={l}
      groups={named}
      may={may}
      busy={busy !== undefined}
      onPut={(s, id) => void sort({ do: 'put', said: s.id, group: id }, id === null ? 'It stands alone now.' : `It stands with ${named.find((x) => x.id === id)?.name ?? ''} now, and so does whoever writes the same.`)}
      onTone={(s, t) => void sort({ do: 'put', said: s.id, group: s.group ?? null, tone: t }, 'Counted that way now.')}
      onAnswer={(s) => void write(s.id)}
      onAnswered={(s, on) => void go('One moment', () => doIt('mark', { voice: s.voice, as: 'answered', on }))}
    />
  ); // prettier-ignore
  const grave = (waiting.length > 0 && !open) || (only && props.open === 'serious') ? (
        <section className="vc-first" aria-label="Read this first">
          <p>
            <Icon name="warn" size={17} />
            <b>Read {waiting.length === 1 || p.serious.length === 1 ? 'this' : 'these'} first</b>
          </p>
          <ul className="vc-quotes" data-few="true">
            {(waiting.length > 0 ? waiting : p.serious).slice(0, allFirst ? 40 : 2).map((s) => (
              <li key={s.id} className="vc-quote" data-tone="bad" data-grave="true">
                <blockquote>{s.text}</blockquote>
                <footer>
                  <small>{[s.who, s.day].filter((x) => x !== undefined).join(' · ')}</small>
                  {may ? (
                    <span>
                      <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void write(s.id)}>
                        Answer
                      </button>
                      {!s.seen ? (
                        <button type="button" className="ask-wait-go" disabled={busy !== undefined} onClick={() => void go('One moment', () => doIt('mark', { voice: s.voice, as: 'seen' }))}>
                          I read it
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                </footer>
              </li>
            ))}
          </ul>
          {(waiting.length > 0 ? waiting : p.serious).length > 2 && !allFirst ? (
            <button type="button" className="chat-link" onClick={() => setAllFirst(true)}>
              {(waiting.length > 0 ? waiting : p.serious).length - 2} more
            </button>
          ) : null}
        </section>
      ) : null;
  const time = p.months.length > 1 ? (
    <section className="vc-time" aria-label="Over time">
      <Months months={p.months} at={month} onAt={(k) => { setWords(undefined); setMonth(k); }} />
      {month !== undefined && at === undefined ? (words === undefined ? <Spinner label="Listening" /> : quotes(words.said)) : null}
      {p.overall !== undefined && p.between !== undefined ? (
        <button type="button" className="chat-link" aria-expanded={then} onClick={() => glide(() => setThen((v) => !v))}>
          Better or worse?
        </button>
      ) : null}
      {then && p.overall !== undefined && p.between !== undefined ? <ThenNow p={p} /> : null}
    </section>
  ) : null; // prettier-ignore
  return (
    <article className="wy-card pb-card vc-box" aria-label={`What people say: ${p.name}`} aria-busy={busy !== undefined}>
      <header className="pb-head">
        <MiniCrowd counts={p.counts} />
        <div>
          <h4>{p.name}</h4>
          <small>
            {p.ended ? 'Does not go on · ' : ''}
            {!p.kept && p.handed !== undefined ? `From ${p.handed} · ` : ''}
            {p.people} {p.people === 1 ? 'person' : 'people'}
            {p.from !== undefined ? ` · ${p.from === p.to ? p.from : `${p.from} to ${p.to}`}` : ''}
          </small>
          {p.mark !== undefined ? (
            <small className="vc-mark">
              <Stars mark={p.mark} /> {p.mark}
            </small>
          ) : null}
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

      {props.open !== 'change' || only ? grave : null}
      {only && helped !== undefined ? <Done d={helped.did.at(-1)!} /> : null}
      {open ? found === undefined ? <Spinner label="Listening" /> : quotes(found) : null}

      {!only ? (
        <>
          <div className="pr-tabs vc-looks" role="group" aria-label="Show">
            {LOOKS.filter((x) => x.id === 'all' || (x.n(p) > 0 && ((x.id !== 'bad' && x.id !== 'wish') || x.id === lookFor(props.tone)))).map((x) => (
              <button key={x.id} type="button" aria-pressed={look === x.id} onClick={() => glide(() => setLook(x.id))}>
                {x.id !== 'all' ? <Sample tone={x.id === 'unhappy' ? 'bad' : (x.id as ToneWire)} /> : null}
                {x.name}
              </button>
            ))}
          </div>
          {props.open === 'change' ? (
            <>
              {time}
              {grave}
            </>
          ) : null}
          <Crowd groups={p.groups} alone={p.alone} look={look} at={at} lit={lit} all={all} onAll={() => setAll(true)} onAt={pick} />
          {at !== undefined ? (
            <section className="vc-panel" ref={panel} aria-label={g?.name ?? 'Not sorted'}>
              {g !== undefined ? (
                <GroupHead
                  g={g}
                  p={p}
                  may={may}
                  busy={busy !== undefined}
                  view={view}
                  onView={(v) => setView((x) => (x === v ? undefined : v))}
                  onSort={(b, say) => void sort(b, say).then((ok) => (ok ? setView(undefined) : undefined))}
                />
              ) : (
                <p className="vc-ideas">
                  <span className="wy-soft">Said once, or in words XO could not put with others. Tap the dots on one to say where it belongs.</span>
                  {may
                    ? p.ideas.map((x) => (
                        <button key={x} type="button" className="vc-pick" disabled={busy !== undefined} onClick={() => void sort({ do: 'add', name: x }, `${x} is a group of its own now.`)}>
                          <Icon name="plus" size={14} />
                          {x}
                        </button>
                      ))
                    : null}
                </p>
              )}
              {month !== undefined ? (
                <button type="button" className="vc-pick vc-only" onClick={() => { setWords(undefined); setMonth(undefined); }}>
                  Only {p.months.find((m) => m.key === month)?.words}
                  <Icon name="x" size={14} />
                </button>
              ) : null}
              {words === undefined ? <Spinner label="Listening" /> : quotes(look === 'unhappy' ? words.said.filter((s) => s.tone === 'bad' || s.tone === 'wish') : words.said)}
              {words !== undefined && words.all > words.said.length ? (
                <button
                  type="button"
                  className="chat-link"
                  onClick={() =>
                    void client.pileSaid(ws, pileId, { group: at, tone, month, skip: String(words.said.length) }).then((x) => (x.ok ? setWords({ all: x.value.all, said: [...words.said, ...x.value.said] }) : setProblem(x.problem)))
                  }
                >
                  {words.all - words.said.length} more
                </button>
              ) : null}
            </section>
          ) : null}
          {props.open !== 'change' ? time : null}
          {p.byModel > 0 ? <small className="wy-soft">An AI model sorted {p.byModel} of the things said. The counting is XO’s own.</small> : null}
        </>
      ) : null}

      {view === 'name' ? <Line label="What it is called" value={p.name} go="Call it so" busy={busy !== undefined} onGo={(name) => void go('One moment', () => doIt('name', { name })).then((ok) => (ok ? setView(undefined) : undefined))} /> : null}
      {view === 'more' ? <More busy={busy !== undefined} onGo={(text) => void more(text)} /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}
      {draft !== undefined ? <PageCard key={draft.draftId} draft={draft} see={see} /> : null}

      {only ? (
        <p className="mt-only">
          <button
            type="button"
            className="chat-link"
            onClick={() =>
              glide(() => {
                setOnly(false);
                setLook(lookFor(props.tone));
                if (props.groups?.length === 1) setAt(props.groups[0]);
                if (quiet) setSaid('');
              })
            }
          >
            Show everybody
          </button>
          {!p.kept && may ? <button type="button" className="chat-link" disabled={busy !== undefined} onClick={keep}>Keep it</button> : null}
        </p>
      ) : see.canAuthor ? (
        <div className="wy-go pb-go">
          {!p.kept || p.ended ? (
            <button type="button" className="wy-main" disabled={busy !== undefined} onClick={keep}>
              <Icon name="check" size={17} />
              {p.ended ? 'It goes on' : 'Keep it'}
            </button>
          ) : null}
          {may ? (
            <>
              <button type="button" className="chat-link" aria-expanded={view === 'more'} onClick={() => setView((v) => (v === 'more' ? undefined : 'more'))}>Add more</button>
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void write()}>You said, we did</button>
            </>
          ) : null}
          <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void file()}>As a spreadsheet</button>
          {p.kept && may ? (
            <>
              <button type="button" className="chat-link" aria-expanded={view === 'name'} onClick={() => setView((v) => (v === 'name' ? undefined : 'name'))}>Rename</button>
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void go('One moment', () => doIt('end'), 'It does not go on. You can still read it here.')}>It is over</button>
            </>
          ) : null}
          {!p.kept && p.handed !== undefined && may ? <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>Not this one</button> : null}
        </div>
      ) : (
        <p className="wy-soft">Somebody who may set up work here can keep it.</p>
      )}
    </article>
  );
  function keep() {
    void go('Keeping it', () => doIt('keep'), 'Kept. Drop the next ones in any chat: they join the crowds that are here.');
  }
  async function more(text: string) {
    const before = p.people;
    setBusy('Listening');
    const x = await doIt('add', { text });
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    const n = x.value.people - before;
    changed();
    glide(() => {
      setP(x.value);
      setQuiet(false);
      setSaid(n === 0 ? 'All of these are here already.' : `${n} more ${n === 1 ? 'person' : 'people'}.`);
      setView(undefined);
      setThen(x.value.overall !== undefined && x.value.overall.moved !== 'unsure');
      setStale((k) => k + 1);
    });
  }
} // prettier-ignore
function ThenNow(props: { p: PileWire }) {
  const { p } = props;
  const [a, b] = p.between!;
  const news = p.groups.filter((g) => g.shift !== undefined);
  return (
    <section className="vc-thens" aria-label="Then and now">
      <Shifted name="Not happy with something" shift={p.overall!} before={a} now={b} marks={p.overall!.marks} />
      {news.slice(0, 5).map((g) => (
        <Shifted
          key={g.id}
          name={g.name}
          shift={g.shift!}
          before={a}
          now={b}
          note={g.fresh ? 'New: nobody spoke of it before.' : undefined}
        />
      ))}
      {news.length === 0 ? <small className="wy-soft">In no crowd is the difference larger than chance could make it.</small> : null}
    </section>
  );
}
const Done = (props: { d: GroupWire['did'][number] }) => (
  <Shifted
    name={props.d.note !== undefined ? props.d.note.charAt(0).toUpperCase() + props.d.note.slice(1) : 'You did something'}
    shift={props.d.shift}
    before={`Before ${props.d.words}`}
    now="Since then"
  />
);
function GroupHead(props: { g: GroupWire; p: PileWire; may: boolean; busy: boolean; view: View | undefined; onView: (v: View) => void; onSort: (b: Readonly<Record<string, unknown>>, say: string | ((x: PileWire) => string)) => void }) {
  const { g, p } = props;
  const parts = ([['bad', 'unhappy'], ['good', 'good'], ['wish', 'wish'], ['ask', 'ask']] as const).flatMap(([t]) => { const n = g[t]; return n === 0 ? [] : [{ t, n }]; });
  const others = p.groups.filter((x) => x.id !== g.id);
  return (
    <>
      <header>
        <h5>{g.name}</h5>
        <p>
          {parts.map(({ t, n }) => (
            <span key={t}>
              <Sample tone={t} /> {n} {t === 'bad' ? 'not happy' : t === 'good' ? (n === 1 ? 'likes it' : 'like it') : t === 'wish' ? (n === 1 ? 'wishes for it' : 'wish for it') : n === 1 ? 'asks' : 'ask'}
            </span>
          ))}
          {g.mark !== undefined ? (
            <span>
              <Stars mark={g.mark} /> {g.mark}
              {p.mark !== undefined ? <small> all: {p.mark}</small> : null}
            </span>
          ) : null}
        </p>
        {g.byModel ? <small className="wy-soft">An AI model named this group. Rename it if you like.</small> : null}
      </header>
      {g.did.map((d) => (
        <div key={d.day} className="vc-did">
          <Done d={d} />
          {props.may ? <button type="button" className="chat-link" disabled={props.busy} onClick={() => props.onSort({ do: 'undid', group: g.id, day: d.day }, 'Taken back.')}>Take it back</button> : null}
        </div>
      ))}
      {props.may ? (
        <div className="vc-acts">
          <button type="button" className="chat-link" aria-expanded={props.view === 'did'} onClick={() => props.onView('did')}>We did something about it</button>
          <button type="button" className="chat-link" aria-expanded={props.view === 'group'} onClick={() => props.onView('group')}>Rename</button>
          {others.length > 0 ? <button type="button" className="chat-link" aria-expanded={props.view === 'join'} onClick={() => props.onView('join')}>Join with</button> : null}
        </div>
      ) : null}
      {props.view === 'did' ? <DidIt today={p.today} busy={props.busy} onGo={(day, note) => props.onSort({ do: 'did', group: g.id, day, ...(note !== '' ? { note } : {}) }, 'Noted. From that day on it is held against what was said before.')} /> : null}
      {props.view === 'group' ? <Line label="What this group is called" value={g.name} go="Call it so" busy={props.busy} onGo={(name) => props.onSort({ do: 'name', group: g.id, name }, `It is called ${name} now.`)} /> : null}
      {props.view === 'join' ? (
        <div className="vc-put" role="group" aria-label={`Join ${g.name} with`}>
          {others.map((x) => (
            <button key={x.id} type="button" className="vc-pick" disabled={props.busy} onClick={() => props.onSort({ do: 'join', group: g.id, with: x.id }, (now) => { const n = now.groups.find((y) => y.id === g.id)?.name ?? g.name; return `${n === x.name ? g.name : x.name} is part of ${n} now.`; })}>{x.name}</button>
          ))}
        </div>
      ) : null}
    </>
  );
} // prettier-ignore
function DidIt(props: { today: string; busy: boolean; onGo: (day: string, note: string) => void }) {
  const [note, setNote] = useState('');
  const [day, setDay] = useState(props.today);
  return (
    <form
      className="vc-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (/^20\d\d-\d\d-\d\d$/.test(day)) props.onGo(day, note.trim());
      }}
    >
      <label>
        <span>What did you do?</span>
        <input autoFocus value={note} maxLength={200} placeholder="opened a second till" onChange={(e) => setNote(e.target.value)} />
      </label>
      <label>
        <span>Since</span>
        <input type="date" value={day} max={props.today} onChange={(e) => setDay(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy}>
        Note it
      </button>
    </form>
  );
}
function Line(props: { label: string; value: string; go: string; busy: boolean; onGo: (s: string) => void }) {
  const [v, setV] = useState(props.value);
  return (
    <form
      className="rd-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim().length > 1) props.onGo(v.trim());
      }}
    >
      <label>
        <span className="visually-hidden">{props.label}</span>
        <input autoFocus value={v} maxLength={80} onChange={(e) => setV(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || v.trim().length < 2}>
        {props.go}
      </button>
    </form>
  );
}
function More(props: { busy: boolean; onGo: (text: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form
      className="vc-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim() !== '') props.onGo(v.trim());
      }}
    >
      <label>
        <span>Paste what they wrote, one on each line. A file goes into the chat.</span>
        <textarea autoFocus rows={5} value={v} onChange={(e) => setV(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || v.trim() === ''}>
        Add them
      </button>
    </form>
  );
}
function Quotes(props: {
  list: readonly SaidWire[];
  groups: readonly { readonly id: string; readonly name: string }[];
  may: boolean;
  busy: boolean;
  onPut: (s: SaidWire, group: string | null) => void;
  onTone: (s: SaidWire, tone: ToneWire) => void;
  onAnswer: (s: SaidWire) => void;
  onAnswered: (s: SaidWire, on: boolean) => void;
}) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.list.length === 0) return <p className="wy-soft">Nobody.</p>;
  return (
    <ul className="vc-quotes" data-few={props.list.length === 1} aria-label="Their words">
      {props.list.map((s) => (
        <Quote
          key={s.id}
          said={s}
          open={open === s.id}
          may={props.may}
          busy={props.busy}
          groups={props.groups}
          group={s.group}
          onOpen={() => setOpen((o) => (o === s.id ? undefined : s.id))}
          onPut={(g) => props.onPut(s, g)}
          onTone={(t) => props.onTone(s, t)}
          onAnswer={() => props.onAnswer(s)}
          onAnswered={(on) => props.onAnswered(s, on)}
        />
      ))}
    </ul>
  );
}

// ---- where piles stand beside other things -----------------------------------------------------------------------------------------------

export function usePiles(ws: string, pollMs?: number): readonly PileLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'piles'), () => client.piles(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
const nextWords = (x: PileLineWire): string =>
  x.handed !== undefined && !x.kept
    ? `From ${x.handed}: look it over`
    : x.serious > 0
      ? `${x.serious === 1 ? 'One' : x.serious} to read first`
      : x.news.length > 0
        ? x.news.join(', ')
        : x.sum;
export function Piles(props: { all: readonly PileLineWire[]; see: SeeActions; heading?: string; most?: number; onOpen?: (id: string | undefined) => void }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'What people say'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes vc-lanes">
        {props.all.slice(0, props.most ?? 8).map((x) => (
          <li key={x.pileId} data-late={x.serious > 0}>
            <button
              type="button"
              aria-expanded={open === x.pileId}
              onClick={() => {
                const to = open === x.pileId ? undefined : x.pileId;
                setOpen(to);
                props.onOpen?.(to);
              }}
            >
              <MiniCrowd counts={x.counts} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>{nextWords(x)}</small>
              </span>
            </button>
            {open === x.pileId ? (
              <div className="ask-wait-in">
                <PileById pileId={x.pileId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
} // prettier-ignore
/** On Home: what must be read first, what is said more or less than the month before, and what an assistant handed over. */
export function ToldUs(props: { see: SeeActions }) {
  const [held, setHeld] = useState<string | undefined>();
  const all = usePiles(props.see.workspaceId, 120_000).filter(
    (x) => x.serious > 0 || x.news.length > 0 || (!x.kept && x.handed !== undefined) || x.pileId === held,
  );
  return <Piles all={all} most={3} see={props.see} heading="What people say" onOpen={setHeld} />;
}
export function PilesCard(props: { lines: readonly PileLineWire[]; see: SeeActions }) {
  return (
    <article className="wy-card pb-card" aria-label="What people say">
      <Piles all={props.lines} most={40} see={props.see} />
    </article>
  );
}
export { countOf };
