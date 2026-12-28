/**
 * ADR 0156 to 0159 — choosing between options as a picture that is touched: a tower for each, built of what counts; one question at a time; what would change
 * the answer; and once it is decided, the reasons for whoever asks later. Every number comes from XO, and only a person decides.
 */
import { useEffect, useRef, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { ChangeWire, ChoiceChangedWire, ChoiceLineWire, ChoiceOpenWire, ChoiceWire } from '../../platform/wire-choices';
import type { DraftWire } from '../../platform/wire-pages';
import { PageCard } from '../drafts/PageCard';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { n } from '../placing/parts';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { dayIn } from '../roads/Rope';
import { useSession } from '../session';
import { useLast } from '../whole/last';
import { Decide } from '../whole/LineCard';
import { Counts } from './Counts';
import { Kept, Why } from './Decide';
import { OptionPanel, SeenSheet, type Seen } from './OptionPanel';
import { AskOthers, Views } from './Others';
import { needAsk, Question } from './Question';
import { SideBySide } from './SideBySide';
import { MiniTowers, painted, Towers, type Paint } from './Towers';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/placing.css';
import '../../styles/roads.css';
import '../../styles/papers.css';
import '../../styles/choices.css';

interface Said {
  readonly said?: string;
  readonly quiet?: true;
  readonly option?: string;
  readonly aspect?: string;
  readonly open?: ChoiceOpenWire;
}
export function ChoiceById(props: { choiceId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `choice-${props.choiceId}`), () => client.choice(ws, props.choiceId)).state;
  const r = loadedValue(s);
  const { ref, last } = useLast(props.choiceId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” cannot be found any more.</p>;
  const { choiceId: _i, name: _n, see, ...said } = props;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniTowers state={r?.decided !== undefined ? 'decided' : 'open'} />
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
        <ChoiceCard choice={r} see={see} {...said} />
      )}
    </div>
  );
}

type View = 'others' | 'table' | 'needs';
export function ChoiceCard(props: { choice: ChoiceWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [r, setR] = useState(props.choice);
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [open, setOpen] = useState<string | undefined>(props.open === 'cost' ? (props.option ?? props.choice.first) : undefined);
  const [lit, setLit] = useState<string | undefined>(props.aspect);
  const [view, setView] = useState<View | undefined>(props.open === 'people' ? 'others' : undefined);
  const [taking, setTaking] = useState<string | undefined>();
  const [seen, setSeen] = useState<Seen | undefined>();
  const [draft, setDraft] = useState<DraftWire | undefined>();
  const [next, setNext] = useState<ChoiceWire | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [gone, setGone] = useState(false);
  const colours = useRef<Paint>(new Map());
  const card = useRef<HTMLElement>(null);
  const { choiceId } = r;
  // the same choice may stand in several places: each shows it as it is now, and what colleagues say on their pages comes in by itself
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `choice-${choiceId}`);
    const held = () => loadedValue(cache.state<ChoiceWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.choice(ws, choiceId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setR((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 45_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, choiceId]);
  const paint = painted(colours.current, r.aspects);
  colours.current = paint;

  const decided = r.decided !== undefined;
  const may = see.canAuthor && !decided;
  const named = r.options.length > 0 && r.aspects.length === 0;
  const changed = () => {
    for (const k of ['choices', `choice-${choiceId}`]) cache?.invalidate(wsKey(ws, k));
  };
  async function go(words: string, f: () => Promise<Result<ChoiceChangedWire>>): Promise<boolean> {
    setBusy(words);
    setProblem(undefined);
    const x = await f();
    setBusy(undefined);
    if (!x.ok) {
      setProblem(x.problem);
      return false;
    }
    changed();
    setR(x.value.choice);
    setSaid(x.value.said);
    setQuiet(x.value.quiet);
    return true;
  }
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.choiceDo(ws, choiceId, what, b);
  const change = (words: string, c: ChangeWire) => void go(words, () => doIt('do', { change: c }));
  async function write(option: string, more: { about?: string; price?: boolean }) {
    setBusy('Writing to them');
    setProblem(undefined);
    const x = await client.choiceWrite(ws, choiceId, { option, ...more });
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    setDraft(x.value);
  }
  async function file() {
    setBusy('Making the file');
    const f = await client.choiceFile(ws, choiceId);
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
  async function again() {
    setBusy('Asking it again');
    setProblem(undefined);
    const x = await doIt('again');
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    changed();
    setNext(x.value.choice);
  }
  async function away() {
    setBusy('Taking it away');
    const x = await client.removeChoice(ws, choiceId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'choices'));
    setGone(true);
  }
  async function sentNow() {
    if (r.sent?.jobId === undefined) return;
    setBusy('Going on');
    const x = await client.wholeDo(ws, r.sent.jobId, 'go-on');
    const now = await client.choice(ws, choiceId);
    setBusy(undefined);
    if (!x.ok) setProblem(x.problem);
    if (now.ok) setR(now.value);
    changed();
    see.onDecided();
  }
  async function take(option: string, why: string) {
    if (await go('Keeping it', () => doIt('decide', { option, ...(why !== '' ? { why } : {}) }))) {
      setTaking(undefined);
      setOpen(undefined);
      setLit(undefined);
      setView(undefined);
      setSaid('');
      card.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
  }
  if (gone) return <p className="wy-soft">“{r.name}” is not kept.</p>;
  const o = r.options.find((x) => x.id === open);
  const first = r.options.find((x) => x.id === r.first);
  // where two are as good as level, neither is put forward
  const best =
    r.people || r.asks.some((a) => a.kind === 'need')
      ? []
      : r.options.filter((x) => x.id === r.first || r.level.includes(x.id)).slice(0, 3);
  const waits = r.sent?.waits ?? [];
  const spot = (option: string, aspect: string) => {
    const x = r.options.find((y) => y.id === option);
    const at = x?.cells[aspect]?.at;
    if (at !== undefined) setSeen({ option, what: r.aspects.find((a) => a.id === aspect)?.name ?? '', spot: at });
  };
  const turns = r.turns.filter((t) => t.words !== '');
  // what the head line says already is not said again above it
  const known =
    first === undefined ? [] : [`Now ${first.name} comes first.`, `${first.name} stays first.`, `${first.name} comes first.`, r.says];
  // and what was decided stands below with its reason
  const line = decided
    ? quiet && r.decided !== undefined && said.startsWith(`${r.decided.name} was chosen`)
      ? ''
      : said
    : known.reduce((t, x) => (t.endsWith(x) ? t.slice(0, -x.length).trim() : t), said);
  return (
    <>
      <article ref={card} className="wy-card pb-card ch-card" aria-label={`Choice: ${r.name}`} aria-busy={busy !== undefined}>
        <header className="pb-head">
          <MiniTowers state={decided ? 'decided' : 'open'} />
          <div>
            <h4>{r.name}</h4>
            <small>
              {r.handed !== undefined ? `From ${r.handed} · ` : ''}
              {n(r.options.length, 'option')}
              {!named && r.for !== '' ? (
                <>
                  {' · '}
                  {may ? (
                    <button
                      type="button"
                      className="chat-link"
                      aria-expanded={view === 'needs'}
                      onClick={() => setView((v) => (v === 'needs' ? undefined : 'needs'))}
                    >
                      {r.for}
                    </button>
                  ) : (
                    r.for
                  )}
                </>
              ) : null}
            </small>
          </div>
        </header>
        {line !== '' ? (
          <p className="pb-said" role="status" data-quiet={quiet}>
            <Icon name={quiet ? 'eye' : 'check'} size={16} />
            <span>{line}</span>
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
        {view === 'needs' && may ? <Needs r={r} busy={busy !== undefined} onDo={change} /> : null}

        {decided ? (
          <Kept
            r={r}
            may={see.canAuthor}
            busy={busy !== undefined}
            onLook={(on) => void go('Noting it', () => doIt('look', on !== undefined ? { on } : {}))}
            onWent={(how, note) => void go('Noting it', () => doIt('went', { how, ...(note !== '' ? { note } : {}) }))}
            onWhy={() => setTaking(r.decided!.option)}
          />
        ) : null}
        {named ? (
          <Named r={r} see={see} />
        ) : (
          <>
            {!decided && !r.people && r.says !== '' ? <p className="ch-says">{r.says}</p> : null}
            {r.people && !decided ? (
              <p className="ch-people">
                <Icon name="user" size={16} />
                People: XO lays them side by side and puts nobody first. You look and decide.
              </p>
            ) : null}
            <Towers
              r={r}
              paint={paint}
              lit={lit}
              open={open}
              onOpen={(id) => {
                setLit(undefined);
                setTaking(undefined);
                setOpen((x) => (x === id ? undefined : id));
              }}
            />
            {taking !== undefined ? (
              <Why
                key={taking}
                r={r}
                paint={paint}
                option={taking}
                busy={busy !== undefined}
                onDecide={(w) => void take(taking, w)}
                onClose={() => setTaking(undefined)}
              />
            ) : o !== undefined ? (
              <OptionPanel
                key={o.id}
                o={o}
                r={r}
                paint={paint}
                may={may}
                busy={busy !== undefined}
                onDo={change}
                onSee={setSeen}
                onWrite={(price) => void write(o.id, price ? { price } : {})}
                onTake={() => setTaking(o.id)}
              />
            ) : null}
            {r.people ? <SideBySide r={r} paint={paint} onSpot={spot} /> : null}
            {!r.people && !decided ? (
              <Counts
                r={r}
                paint={paint}
                lit={lit}
                may={may}
                busy={busy !== undefined}
                onLit={(id) => {
                  setOpen(undefined);
                  setLit(id);
                }}
                onDo={change}
                onSpot={spot}
              />
            ) : null}
          </>
        )}
        {r.other && !decided ? (
          <p className="ch-why">
            <Icon name="eye" size={15} />
            Something else counts for you. Add it under “more”, and it can be weighed.
          </p>
        ) : null}
        {may && !named && !r.people && view !== 'others' && taking === undefined && o === undefined ? (
          <Question r={r} paint={paint} busy={busy !== undefined} onDo={change} onWrite={(id, about) => void write(id, { about })} />
        ) : null}
        <Views r={r} paint={paint} />

        {turns.length > 0 && !decided && taking === undefined ? (
          <details className="ch-turns" open={props.open === 'turns'}>
            <summary>What would change it</summary>
            <ul>
              {turns.slice(0, 4).map((t) => (
                <li key={t.words}>
                  <span>{t.words}</span>
                  {may && t.change !== undefined ? (
                    <button
                      type="button"
                      className="chat-link"
                      aria-label={`Try it: ${t.words}`}
                      disabled={busy !== undefined}
                      onClick={() => change('Trying it', t.change!)}
                    >
                      Try it
                    </button>
                  ) : may && t.kind === 'price' && t.option !== undefined ? (
                    <button
                      type="button"
                      className="chat-link"
                      aria-label={`Ask them: ${t.words}`}
                      disabled={busy !== undefined}
                      onClick={() => void write(t.option!, { price: true })}
                    >
                      Ask them
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {view === 'table' && !r.people ? <SideBySide r={r} paint={paint} onSpot={spot} /> : null}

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
        {r.sent?.held !== undefined ? (
          <p className="pic-left" role="note">
            <Icon name="warn" size={14} />
            The letters are held up: {r.sent.held}
          </p>
        ) : null}
        {view === 'others' && may && waits.length === 0 ? (
          <AskOthers
            r={r}
            see={see}
            onClose={() => setView(undefined)}
            onChanged={(x) => {
              setR(x);
              changed();
            }}
          />
        ) : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        {busy !== undefined ? <Spinner label={busy} /> : null}

        {see.canAuthor ? (
          <div className="wy-go pb-go">
            {may && !named && taking === undefined && o === undefined && view !== 'others'
              ? best.map((x, i) => (
                  <button
                    key={x.id}
                    type="button"
                    className={best.length === 1 ? 'wy-main' : 'ask-wait-go'}
                    disabled={busy !== undefined}
                    onClick={() => setTaking(x.id)}
                  >
                    {i === 0 && best.length === 1 ? <Icon name="check" size={17} /> : null}
                    Take {x.name}
                  </button>
                ))
              : null}
            {may && !named && view !== 'others' && waits.length === 0 ? (
              <button type="button" className="chat-link" onClick={() => setView('others')}>
                Ask the others
              </button>
            ) : null}
            {!named && !r.people ? (
              <button
                type="button"
                className="chat-link"
                aria-expanded={view === 'table'}
                onClick={() => setView((v) => (v === 'table' ? undefined : 'table'))}
              >
                Side by side
              </button>
            ) : null}
            {!named ? (
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void file()}>
                Excel
              </button>
            ) : null}
            {decided ? (
              <>
                <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void again()}>
                  Ask it again
                </button>
                <button
                  type="button"
                  className="chat-link"
                  disabled={busy !== undefined}
                  onClick={() => void go('Opening it', () => doIt('open')).then((ok) => ok && setSaid('It is open again.'))}
                >
                  Not decided after all
                </button>
              </>
            ) : null}
            {may && r.handed !== undefined ? (
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>
                Not this one
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
      {draft !== undefined ? <PageCard key={draft.draftId} draft={draft} see={see} /> : null}
      {next !== undefined ? (
        <ChoiceCard
          key={next.choiceId}
          choice={next}
          see={see}
          said="The same question again, with what counted then. Bring what is new."
          quiet
        />
      ) : null}
      {seen !== undefined ? <SeenSheet ws={ws} r={r} seen={seen} onClose={() => setSeen(undefined)} /> : null}
    </>
  );
}

/** For how many, how long, and whether tax is counted. */
function Needs(props: { r: ChoiceWire; busy: boolean; onDo: (words: string, c: ChangeWire) => void }) {
  const { r, busy, onDo } = props;
  const keys = ['head', 'unit', 'sum', 'hour', 'day', 'month'].filter((k) => typeof r.need[k] === 'number');
  return (
    <section className="ch-needs" aria-label="What it is worked out for">
      {keys.map((k) => (
        <Need
          key={k}
          k={k}
          {...(r.thing !== undefined ? { thing: r.thing } : {})}
          {...(typeof r.need['each'] === 'string' ? { every: r.need['each'] } : {})}
          now={r.need[k] as number}
          guess={r.guess.includes(k)}
          busy={busy}
          onSet={(v) => onDo('Working it out', { kind: 'need', need: { [k]: v } })}
        />
      ))}
      {r.taxed ? (
        <div className="rd-chips" role="group" aria-label="Tax">
          <small>Tax</small>
          {(['with', 'without'] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={r.withTax === (t === 'with')}
              disabled={busy}
              onClick={() => onDo('Working it out', { kind: 'need', need: { tax: t } })}
            >
              {t === 'with' ? 'counted in' : 'left out: we get it back'}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
function Need(props: {
  k: string;
  thing?: string;
  every?: string;
  now: number;
  guess: boolean;
  busy: boolean;
  onSet: (n: number) => void;
}) {
  const q = needAsk(props.k, props.thing, props.every);
  const [v, setV] = useState('');
  return (
    <div className="rd-chips" role="group" aria-label={q.ask}>
      <small>{q.ask}</small>
      {q.quick.map(([x, w]) => (
        <button key={x} type="button" aria-pressed={props.now === x} disabled={props.busy} onClick={() => props.onSet(x)}>
          {w}
        </button>
      ))}
      <form
        className="ch-limit"
        onSubmit={(e) => {
          e.preventDefault();
          if (Number(v) > 0) props.onSet(Number(v));
          setV('');
        }}
      >
        <label>
          <span className="visually-hidden">{q.ask}</span>
          <input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            placeholder={String(props.now)}
            value={v}
            onChange={(e) => setV(e.target.value)}
          />
        </label>
        <button type="submit" className="ask-wait-go" disabled={props.busy || !(Number(v) > 0)}>
          Set
        </button>
      </form>
      {props.guess ? <small>A year is taken for granted: nobody said how long.</small> : null}
    </div>
  );
}
/** Options with nothing known of them: said in the chat, as one would to anybody. */
function Named(props: { r: ChoiceWire; see: SeeActions }) {
  const { r } = props;
  const [text, setText] = useState('');
  return (
    <section className="ch-named" aria-label="What you know of them">
      <ul className="ch-blank" aria-hidden="true">
        {r.options.slice(0, 6).map((o) => (
          <li key={o.id}>
            <i />
            <b>{o.name}</b>
          </li>
        ))}
      </ul>
      <label>
        What do you know of each? Any words will do. Or drop their offers into the chat.
        <textarea
          rows={5}
          value={text}
          maxLength={1_200}
          placeholder={r.options
            .slice(0, 3)
            .map((o, i) => `${o.name}: ${['£900, 20 minutes away, parking', '£700, 45 minutes away', '£1,100, 5 minutes away'][i]!}`)
            .join('\n')}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="wy-go">
        <button type="button" className="wy-main" disabled={text.trim().length < 8} onClick={() => props.see.ask(text.trim())}>
          Put them side by side
        </button>
      </div>
    </section>
  );
}

// ---- where choices stand beside other things ----------------------------------------------------------------------------------------------

export function useChoices(ws: string, pollMs?: number): readonly ChoiceLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'choices'), () => client.choices(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
/** Those still to be decided or to be looked at again. One that is decided here stays until one leaves: its next step is on it. */
export function useOpenChoices(ws: string, pollMs?: number): readonly ChoiceLineWire[] {
  const here = useRef(new Set<string>());
  const all = useChoices(ws, pollMs).filter((x) => x.due || x.decided === undefined || here.current.has(x.choiceId));
  useEffect(() => {
    for (const x of all) here.current.add(x.choiceId);
  });
  return all;
}
export function Choices(props: { all: readonly ChoiceLineWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Choices'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 6).map((x) => (
          <li key={x.choiceId}>
            <button
              type="button"
              aria-expanded={open === x.choiceId}
              onClick={() => setOpen((o) => (o === x.choiceId ? undefined : x.choiceId))}
            >
              <MiniTowers state={x.due ? 'due' : x.decided !== undefined ? 'decided' : 'open'} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>
                  {x.due && x.decided !== undefined
                    ? `You took ${x.decided.name}. How did it go?`
                    : x.decided !== undefined
                      ? `${x.decided.name}, ${dayIn(x.decided.at.slice(0, 10), x.today)}`
                      : `${x.handed !== undefined ? `From ${x.handed} · ` : ''}${n(x.options, 'option')}${x.asked > 0 ? ` · ${x.views} of ${x.asked} said what counts` : ` · ${x.says}`}`}
                </small>
              </span>
            </button>
            {open === x.choiceId ? (
              <div className="ask-wait-in">
                <ChoiceById choiceId={x.choiceId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: what is to be looked at again first, and then what is still to be decided. */
export function ToDecide(props: { see: SeeActions }) {
  const all = useOpenChoices(props.see.workspaceId, 120_000);
  return <Choices all={all.slice(0, 3)} see={props.see} heading="To decide" />;
}
