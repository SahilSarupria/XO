/**
 * ADR 0164 to 0167 — what was agreed in a meeting, to look at and to touch: one short question for each line XO is not sure of, a table with everybody around it,
 * what was decided and what is open, and how the last meeting came out in the next.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type {
  AgreedItemWire,
  AgreedKindWire,
  FoundWire,
  MatchWire,
  MeetingChangedWire,
  MeetingLineWire,
  MeetingShowWire,
  MeetingWire,
} from '../../platform/wire-meetings';
import { Icon, type IconName } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { dayShort, Disc, initials, n } from '../placing/parts';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { Letters } from '../roads/Letters';
import { useSession } from '../session';
import { useLast } from '../whole/last';
import { Decide } from '../whole/LineCard';
import { glide } from '../whole/parts';
import { MiniTable, seatName, Table } from './Table';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/placing.css';
import '../../styles/roads.css';
import '../../styles/meetings.css';

interface Said {
  readonly said?: string;
  readonly quiet?: true;
  readonly item?: string;
  readonly who?: string;
  readonly open?: MeetingShowWire;
  readonly lit?: readonly string[];
  readonly ask?: readonly string[];
  readonly found?: readonly FoundWire[];
}
export function MeetingById(props: { meetingId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `meeting-${props.meetingId}`), () => client.meeting(ws, props.meetingId)).state;
  const m = loadedValue(s);
  const { ref, last } = useLast(props.meetingId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” cannot be found any more.</p>;
  const { meetingId: _i, name: _n, see, ...said } = props;
  const open = m?.items.filter((x) => x.kind === 'task' && x.stand !== 'done' && x.ask === undefined).length ?? 2;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniTable open={open} late={0} done={m === undefined ? 1 : m.items.length - open} />
          <p>
            <b>{props.name}</b>
            <small>{props.said !== undefined && props.said !== '' ? props.said : 'It stands further down, as it is now.'}</small>
          </p>
          <button type="button" className="chat-link" onClick={() => setHere(true)}>
            Open
          </button>
        </div>
      ) : m === undefined ? (
        <Spinner label={`Opening “${props.name}”`} />
      ) : (
        <MeetingCard meeting={m} see={see} {...said} />
      )}
    </div>
  );
}

type Go = (words: string, f: () => Promise<Result<MeetingChangedWire>>) => Promise<boolean>;
type Change = Readonly<Record<string, unknown>> & { readonly kind: string };
type Tab = AgreedKindWire;
const TABS: readonly (readonly [Tab, IconName, string])[] = [
  ['task', 'hand', 'to do'],
  ['decision', 'check', 'decided'],
  ['open', 'dots', 'open'],
];
export function MeetingCard(props: { meeting: MeetingWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [m, setM] = useState(props.meeting);
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [view, setView] = useState<'letters' | 'agenda' | 'left' | 'name' | undefined>(
    props.open === 'letters' || props.open === 'agenda' ? props.open : undefined,
  );
  const [near, setAt] = useState<string | undefined>(props.who);
  const [tab, setTab] = useState<Tab>(props.open === 'decided' ? 'decision' : 'task');
  const [open, setOpen] = useState<string | undefined>(props.item);
  // what was asked for, and nothing else, until all of it is wanted
  const [only, setOnly] = useState<readonly string[] | undefined>(
    props.open === 'agenda' ? [] : props.who === undefined && props.lit !== undefined ? props.lit : undefined,
  );
  const [copied, setCopied] = useState<string | undefined>();
  const [gone, setGone] = useState(false);
  const { meetingId } = m;
  // the same meeting may stand in several places: each shows it as it is now, and what people say on their pages comes in by itself
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `meeting-${meetingId}`);
    const held = () => loadedValue(cache.state<MeetingWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.meeting(ws, meetingId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setM((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 45_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, meetingId]);

  const may = see.canAuthor && !m.ended;
  const changed = () => {
    for (const k of ['meetings', `meeting-${meetingId}`, 'whole-jobs']) cache?.invalidate(wsKey(ws, k));
  };
  const go: Go = async (words, f) => {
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
      setM(x.value.meeting);
      setSaid(x.value.said);
      setQuiet(x.value.quiet);
    });
    return true;
  };
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.meetingDo(ws, meetingId, what, b);
  const change = (words: string, c: Change) => go(words, () => doIt('do', { change: c }));
  const copy = (what: string, text: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(what),
      () => undefined,
    );
  async function away() {
    setBusy('Taking it away');
    const x = await client.removeMeeting(ws, meetingId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'meetings'));
    setGone(true);
  }
  async function sentNow() {
    if (m.sent?.jobId === undefined) return;
    setBusy('Going on');
    const x = await client.wholeDo(ws, m.sent.jobId, 'go-on');
    const now = await client.meeting(ws, meetingId);
    setBusy(undefined);
    if (!x.ok) setProblem(x.problem);
    if (now.ok) glide(() => setM(now.value));
    changed();
    see.onDecided();
  }

  const sure = useMemo(() => m.items.filter((x) => x.ask === undefined), [m.items]);
  // when everything is given to somebody, the middle is empty and all of them are looked at again
  const at = near === '' && !sure.some((x) => x.kind === 'task' && x.who.length === 0 && x.stand !== 'done') ? undefined : near;
  const asks = m.asks.flatMap((id) => m.items.filter((x) => x.id === id));
  const has = (k: Tab) => sure.filter((x) => x.kind === k).length;
  // what is done, answered or decided differently still stands there, and counts for nothing any more
  const count = (k: Tab) => sure.filter((x) => x.kind === k && x.now === undefined && x.stand !== 'done').length;
  const late = sure.filter((x) => x.stand === 'late').length;
  const stuck = sure.filter((x) => x.stand === 'stuck').length;
  const fresh = m.news.filter((x) => x.fresh);
  const waits = m.sent?.waits ?? [];
  const names = [...m.people.map((p) => p.name), ...m.team.map((t) => t)];
  // what is late first, what is done last
  const order = (x: AgreedItemWire) => (x.stand === 'done' || x.now !== undefined ? 2 : x.by === undefined ? 1 : 0);
  const listed = (
    only !== undefined
      ? sure.filter((x) => only.includes(x.id))
      : at !== undefined
        ? sure.filter(
            (x) =>
              x.kind === 'task' &&
              (at === '' ? x.who.length === 0 && x.stand !== 'done' : x.who.includes(at) || x.who.includes('everyone')),
          )
        : sure.filter((x) => x.kind === tab)
  )
    .map((x, i) => ({ x, i }))
    .sort((a, b) => order(a.x) - order(b.x) || (a.x.by ?? '').localeCompare(b.x.by ?? '') || a.i - b.i)
    .map(({ x }) => x);
  const seat = m.people.find((p) => p.name === at);
  // of what nobody has, the next one opens by itself
  const opened = at === '' && !listed.some((x) => x.id === open) ? listed[0]?.id : open;
  if (gone) return <p className="wy-soft">“{m.name}” is not kept.</p>;
  // what was asked is the answer; the table and the rest come with one tap
  const brief = only !== undefined;
  const asking = may && (m.maybe !== undefined || asks.length > 0);
  return (
    <article className="wy-card pb-card mt-card" aria-label={`Meeting: ${m.name}`} aria-busy={busy !== undefined}>
      <header className="pb-head">
        <MiniTable
          open={sure.filter((x) => x.kind === 'task' && x.stand !== 'done').length}
          late={late}
          done={sure.filter((x) => x.stand === 'done').length}
        />
        <div>
          <h4>{m.name}</h4>
          <small>
            {m.ended ? 'Closed · ' : !m.kept && m.handed !== undefined ? `From ${m.handed} · ` : ''}
            {m.dayWords}
            {m.no > 1 ? ` · ${n(m.no, 'meeting')}` : ''}
          </small>
        </div>
        {late + stuck > 0 && m.kept ? (
          <span className="pb-state" data-state="open">
            <Icon name="hand" size={15} />
            {late > 0 ? `${late} late` : `${stuck} stuck`}
          </span>
        ) : null}
      </header>

      {said !== '' ? (
        <p className="pb-said" role="status" data-quiet={quiet}>
          <Icon name={quiet ? 'eye' : 'check'} size={16} />
          <span>{said}</span>
          {m.undo && may && !quiet ? (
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
      {props.found !== undefined && props.found.length > 0 ? (
        <ul className="mt-found" aria-label="From other meetings">
          {props.found.slice(0, 5).map((f) => (
            <li key={`${f.meetingId}${f.id}`}>
              <span>{f.now ?? f.text}</span>
              <small>
                {f.name}, {dayShort(f.day)}
                {f.now !== undefined ? ` · before: ${f.text}` : ''}
              </small>
            </li>
          ))}
        </ul>
      ) : null}

      {view === 'agenda' ? (
        <AgendaView
          m={m}
          copied={copied === 'agenda'}
          onCopy={() => copy('agenda', m.agenda.text)}
          busy={busy !== undefined}
          may={may}
          onDay={(day) => void change('One moment', { kind: 'meet', day })}
        />
      ) : null}
      {may && m.maybe !== undefined ? (
        <section className="rd-ask mt-next" aria-label="One question">
          <p>
            Is this the next “<b>{m.maybe.name}</b>”?
          </p>
          <div className="mt-link" aria-hidden="true">
            <span>
              <MiniTable open={m.maybe.open} late={0} done={1} />
              <small>{dayShort(m.maybe.day)}</small>
            </span>
            <i />
            <span>
              <MiniTable open={count('task')} late={0} done={0} />
              <small>{dayShort(m.day)}</small>
            </span>
          </div>
          <div className="rd-chips">
            <button
              type="button"
              aria-pressed="true"
              disabled={busy !== undefined}
              onClick={() => void go('Putting them together', () => doIt('next', { yes: true }))}
            >
              Yes, go on from it
            </button>
            <button
              type="button"
              disabled={busy !== undefined}
              onClick={() => void go('Keeping it apart', () => doIt('next', { yes: false }))}
            >
              No, another meeting
            </button>
          </div>
          <footer>
            <small>
              {m.maybe.open > 0
                ? `${n(m.maybe.open, 'thing')} from last time ${m.maybe.open === 1 ? 'is' : 'are'} still open there.`
                : 'Nothing is open there.'}
            </small>
          </footer>
        </section>
      ) : may && asks.length > 0 ? (
        <Sorter
          key={asks[0]!.id}
          item={asks[0]!}
          left={asks.length}
          names={names}
          busy={busy !== undefined}
          onDo={(c) => void change('One moment', c)}
        />
      ) : null}

      {m.since !== undefined && !asking && !brief ? (
        <Since
          m={m}
          may={may}
          busy={busy !== undefined}
          onApart={(x) => void change('Taking them apart', { kind: 'apart', no: m.since!.no, match: x })}
        />
      ) : null}

      {fresh.length > 0 && !brief ? (
        <section className="rd-news" aria-label="New from them">
          <ul>
            {fresh.slice(0, 4).map((x) => (
              <li key={`${x.at}${x.item}`} data-did={x.did}>
                <Disc text={initials(x.who)} size={26} />
                <span>
                  <b>{x.who.split(/\s+/)[0]}</b> · {x.text}: {newsWords(x)}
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

      {m.people.length > 0 && !brief ? (
        <Table
          people={m.people}
          items={m.items}
          at={at}
          onAt={(x) => {
            setOnly(undefined);
            setOpen(x === '' ? sure.find((i) => i.kind === 'task' && i.who.length === 0 && i.stand !== 'done')?.id : undefined);
            setAt(x);
          }}
        />
      ) : null}

      {only !== undefined ? (
        <p className="mt-only">
          <span>{only.length > 0 ? n(only.length, 'line') : view === 'agenda' ? '' : 'Nothing to show.'}</span>
          <button type="button" className="chat-link" onClick={() => setOnly(undefined)}>
            Show all
          </button>
        </p>
      ) : at !== undefined ? (
        <p className="mt-only">
          <b>{at === '' ? 'With nobody yet' : seat === undefined ? at : seatName(seat)}</b>
          <button type="button" className="chat-link" onClick={() => setAt(undefined)}>
            Everybody
          </button>
        </p>
      ) : (
        <div className="mt-tabs" role="group" aria-label="What to look at">
          {TABS.map(([k, icon, word]) => (
            <button
              key={k}
              type="button"
              aria-pressed={tab === k}
              data-kind={k}
              disabled={has(k) === 0 && tab !== k}
              onClick={() => (setTab(k), setOpen(undefined))}
            >
              <i aria-hidden="true">{k === 'open' ? '?' : <Icon name={icon} size={15} />}</i>
              <b>{count(k)}</b> {word}
            </button>
          ))}
        </div>
      )}
      {listed.length > 0 ? (
        <ul
          className="mt-items"
          aria-label={at !== undefined ? 'What is theirs' : tab === 'task' ? 'To do' : tab === 'decision' ? 'Decided' : 'Open'}
        >
          {listed.map((x) => (
            <Item
              key={x.id}
              x={x}
              m={m}
              names={names}
              may={may}
              busy={busy !== undefined}
              open={opened === x.id}
              onOpen={() => setOpen(opened === x.id ? undefined : x.id)}
              onDo={change}
              alone={at !== undefined && at !== ''}
            />
          ))}
        </ul>
      ) : at !== undefined ? (
        <p className="wy-soft">Nothing to do from this meeting.</p>
      ) : null}

      {may && m.left.length > 0 && !asking && !brief ? (
        <div className="mt-left">
          <button
            type="button"
            className="chat-link"
            aria-expanded={view === 'left'}
            onClick={() => setView((v) => (v === 'left' ? undefined : 'left'))}
          >
            {n(m.left.length, 'line')} left out
            {m.left.some((l) => l.why === 'look') ? <i>{m.left.filter((l) => l.why === 'look').length} to look at</i> : null}
          </button>
          {view === 'left' ? (
            <LeftOut m={m} busy={busy !== undefined} onTake={(line, as) => void change('Putting it in', { kind: 'take', line, as })} />
          ) : null}
        </div>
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
      ) : m.sent !== undefined && m.kept && !m.ended ? (
        <p className="rd-asked">
          <Icon name="mail" size={16} />
          {n(m.sent.people, 'person', 'people')} told on {dayShort(m.sent.at.slice(0, 10))}.
        </p>
      ) : null}
      {m.sent?.held !== undefined ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          The letters are held up: {m.sent.held}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}

      {view === 'letters' && waits.length === 0 ? (
        m.kept ? (
          <Letters
            see={see}
            only={props.ask}
            page={(who) => `What ${who} sees: what is theirs, and what was decided`}
            load={() => client.meetingLetter(ws, meetingId)}
            send={async (b) => {
              const x = await client.sendMeeting(ws, meetingId, b);
              if (!x.ok) return x.problem;
              glide(() => (setM(x.value.meeting), setView(undefined), changed()));
              return undefined;
            }}
            onClose={() => setView(undefined)}
          />
        ) : (
          <p className="wy-soft">Keep the notes first: then everybody hears of the same thing.</p>
        )
      ) : null}
      {view === 'name' ? (
        <NameIt
          name={m.unnamed ? '' : m.name}
          busy={busy !== undefined}
          onName={(name) => void change('One moment', { kind: 'name', name }).then((ok) => (ok ? setView(undefined) : undefined))}
        />
      ) : null}

      {!m.kept && m.loose && !asking && !brief && see.canAuthor ? (
        <p className="wy-soft mt-why" data-look="true">
          <Icon name="eye" size={15} /> These notes have no headings, so XO may have read a line wrongly. Look it over before you keep it.
        </p>
      ) : null}
      {brief ? null : see.canAuthor ? (
        <div className="wy-go pb-go">
          {!m.kept && !asking ? (
            <button
              type="button"
              className="wy-main"
              disabled={busy !== undefined || sure.length === 0}
              onClick={() => void go('Keeping it', () => doIt('keep'))}
            >
              <Icon name="check" size={17} />
              Keep these notes
            </button>
          ) : m.kept &&
            !m.ended &&
            waits.length === 0 &&
            !asking &&
            view !== 'letters' &&
            m.people.some((p) => p.open > 0 && p.name !== 'me') ? (
            <button
              type="button"
              className={m.sent !== undefined ? 'chat-link' : 'wy-main'}
              disabled={busy !== undefined}
              onClick={() => setView('letters')}
            >
              {m.sent !== undefined ? null : <Icon name="mail" size={17} />}
              {m.sent !== undefined ? 'Tell them again' : 'Give everybody their part'}
            </button>
          ) : null}
          {m.kept && !m.ended && !asking ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'agenda'}
              onClick={() => setView((v) => (v === 'agenda' ? undefined : 'agenda'))}
            >
              For next time
            </button>
          ) : null}
          {!asking ? (
            <button type="button" className="chat-link" onClick={() => copy('notes', m.text)}>
              {copied === 'notes' ? 'Copied' : 'Copy it'}
            </button>
          ) : null}
          {may && !asking && (m.unnamed || m.kept) ? (
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'name'}
              onClick={() => setView((v) => (v === 'name' ? undefined : 'name'))}
            >
              {m.unnamed ? 'Name it' : 'Rename'}
            </button>
          ) : null}
          {may && m.undo && (said === '' || quiet) ? (
            <button
              type="button"
              className="chat-link"
              disabled={busy !== undefined}
              onClick={() => void change('Taking it back', { kind: 'undo' })}
            >
              Undo
            </button>
          ) : null}
          {may && !m.kept && m.handed !== undefined ? (
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>
              Not these
            </button>
          ) : null}
          {may && m.kept && !asking ? (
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
      {!m.kept && !m.loose && !asking && !brief && see.canAuthor ? (
        <p className="wy-soft mt-why">Keep them, and XO follows each thing until it is done.</p>
      ) : null}
    </article>
  );
}
const newsWords = (x: MeetingWire['news'][number]): string =>
  x.did === 'done'
    ? 'done'
    : x.did === 'undone'
      ? 'not done after all'
      : x.did === 'until'
        ? `needs until ${dayShort(x.until ?? x.at.slice(0, 10))}`
        : `stuck${x.why !== undefined ? `, “${x.why}”` : ''}`;

const WHAT: Readonly<Record<AgreedKindWire, string>> = { task: 'To do', decision: 'Decided', open: 'Still open' };
const ASKED: Readonly<Record<NonNullable<AgreedItemWire['ask']>, string>> = {
  maybe: 'Was this agreed, or only talked about?',
  kind: 'What is this?',
  past: 'Is this still to do?',
  said: 'This stands only in the summary. Does it count?',
  who: 'Who does this?',
  day: 'What is this?',
};
/** One line at a time, with the words it was read from: what is it? */
function Sorter(props: { item: AgreedItemWire; left: number; names: readonly string[]; busy: boolean; onDo: (c: Change) => void }) {
  const { item: x, left, busy, onDo } = props;
  const [more, setMore] = useState(false);
  const who = [...new Set([...x.who, ...props.names])].filter((w) => w !== 'everyone');
  const asWho = x.ask === 'who' && x.kind === 'task';
  const few = more ? who : who.slice(0, 6);
  return (
    <section className="mt-ask" aria-label="One question">
      <header>
        <p>{ASKED[x.ask ?? 'kind']}</p>
        <small aria-label={`${n(left, 'question')} left`}>
          {Array.from({ length: Math.min(left, 8) }, (_v, i) => (
            <i key={i} aria-hidden="true" data-on={i === 0} />
          ))}
        </small>
      </header>
      <blockquote>{x.line === x.text || x.line.length > 260 ? x.line.slice(0, 260) : x.line}</blockquote>
      {asWho ? (
        <>
          <p className="mt-reads">
            <b>{x.text}</b>
            {x.when !== undefined ? <small>{x.when}</small> : null}
          </p>
          <div className="rd-chips" role="group" aria-label="Who does it">
            {few.map((w) => (
              <button
                key={w}
                type="button"
                aria-pressed={x.who.includes(w)}
                disabled={busy}
                onClick={() => onDo({ kind: 'settle', item: x.id, as: 'task', who: [w] })}
              >
                {w === 'me' ? 'Me' : w}
              </button>
            ))}
            {!more && who.length > 6 ? (
              <button type="button" onClick={() => setMore(true)}>
                Others
              </button>
            ) : null}
            <button type="button" disabled={busy} onClick={() => onDo({ kind: 'settle', item: x.id, as: 'task', who: ['everyone'] })}>
              Everybody
            </button>
            <button type="button" disabled={busy} onClick={() => onDo({ kind: 'settle', item: x.id, as: 'task', who: [] })}>
              Nobody yet
            </button>
          </div>
        </>
      ) : (
        <div className="mt-what" role="group" aria-label="What it is">
          {(['task', 'decision', 'open'] as const).map((k) => (
            <button
              key={k}
              type="button"
              data-kind={k}
              data-guess={x.kind === k}
              aria-label={x.kind === k ? `${WHAT[k]}, as XO reads it` : WHAT[k]}
              disabled={busy}
              onClick={() => onDo({ kind: 'settle', item: x.id, as: k })}
            >
              <i aria-hidden="true">{k === 'open' ? '?' : <Icon name={k === 'task' ? 'hand' : 'check'} size={18} />}</i>
              {WHAT[k]}
              {x.kind === k && k === 'task' && x.who.length > 0 ? (
                <small>{x.who.map((w) => (w === 'me' ? 'me' : w)).join(', ')}</small>
              ) : null}
            </button>
          ))}
        </div>
      )}
      <footer>
        <button type="button" className="chat-link" disabled={busy} onClick={() => onDo({ kind: 'settle', item: x.id, as: 'off' })}>
          Leave it out
        </button>
        {left > 1 ? (
          <button type="button" className="chat-link" disabled={busy} onClick={() => onDo({ kind: 'settle_all' })}>
            Take all {left} as XO reads them
          </button>
        ) : null}
      </footer>
    </section>
  );
}

const SINCE: readonly (readonly [MatchWire['what'], IconName, string])[] = [
  ['moved', 'clock', 'moved'],
  ['instead', 'split', 'decided differently'],
  ['answer', 'check', 'answered'],
];
/** How the last meeting came out in this one. */
function Since(props: { m: MeetingWire; may: boolean; busy: boolean; onApart: (at: number) => void }) {
  const s = props.m.since!;
  const [open, setOpen] = useState<string | undefined>();
  const of = (w: MatchWire['what']) => s.matches.filter((x) => x.what === w);
  const still = props.m.items.filter((x) => x.kind === 'task' && x.ask === undefined && x.stand !== 'done' && !x.fresh);
  const long = still.filter((x) => x.times >= 3);
  const doneItems = props.m.items.filter((x) => s.done.includes(x.id));
  const chips: { key: string; icon: IconName; k: number; word: string; tone: string }[] = [
    { key: 'done', icon: 'check' as const, k: Math.max(s.done.length, of('done').length), word: 'done', tone: 'good' },
    ...SINCE.map(([w, icon, word]) => ({ key: w, icon, k: of(w).length, word, tone: 'plain' })),
    { key: 'still', icon: 'hand' as const, k: still.length, word: 'still open', tone: long.length > 0 ? 'warn' : 'plain' },
  ].filter((c) => c.k > 0);
  if (chips.length === 0) return null;
  const rows = open === undefined || open === 'done' || open === 'still' ? [] : of(open as MatchWire['what']);
  return (
    <section className="mt-since" aria-label="Since last time">
      <h5>Since last time</h5>
      <div role="group" aria-label="What became of it">
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-expanded={open === c.key}
            data-tone={c.tone}
            onClick={() => setOpen((o) => (o === c.key ? undefined : c.key))}
          >
            <Icon name={c.icon} size={16} />
            <b>{c.k}</b> {c.word}
          </button>
        ))}
      </div>
      {open === 'done' ? (
        <ul>
          {doneItems.map((x) => (
            <li key={x.id}>
              <span>
                {x.text}
                {x.who.length > 0 ? <small>{x.who.join(', ')}</small> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : open === 'still' ? (
        <ul>
          {still.map((x) => (
            <li key={x.id}>
              <span>
                {x.text}
                <small>
                  {x.who.length > 0 ? x.who.join(', ') : 'nobody yet'}
                  {x.times >= 2 ? ` · open in ${n(x.times, 'meeting')}` : ''}
                </small>
              </span>
            </li>
          ))}
        </ul>
      ) : rows.length > 0 ? (
        <ul>
          {rows.map((x) => (
            <li key={x.at}>
              <span>
                <s>{x.what === 'instead' ? x.text : ''}</s>
                {x.what === 'instead' ? x.words.replace(/^Now: /, '') : x.text}
                {x.what !== 'instead' ? <small>{x.words}</small> : null}
              </span>
              {props.may ? (
                <button
                  type="button"
                  className="chat-link"
                  aria-label={`Not the same: ${x.text}`}
                  disabled={props.busy}
                  onClick={() => props.onApart(x.at)}
                >
                  Not the same
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Item(props: {
  x: AgreedItemWire;
  m: MeetingWire;
  names: readonly string[];
  may: boolean;
  busy: boolean;
  open: boolean;
  alone: boolean;
  onOpen: () => void;
  onDo: (words: string, c: Change) => Promise<boolean>;
}) {
  const { x, may, busy, open, onDo } = props;
  const [day, setDay] = useState('');
  const [give, setGive] = useState(false);
  const [why, setWhy] = useState<string | undefined>();
  const [answer, setAnswer] = useState('');
  const done = x.stand === 'done';
  const givers = [...new Set(props.names)].filter((w) => !x.who.includes(w));
  const nobody = x.kind === 'task' && x.who.length === 0 && !done;
  const later = (days: number): string => {
    const from = x.by !== undefined && x.by > props.m.today ? x.by : props.m.today;
    return new Date(Date.parse(`${from}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  };
  return (
    <li className="mt-item" data-kind={x.kind} data-stand={x.stand} data-open={open} data-was={x.now !== undefined}>
      <div>
        {x.kind === 'task' ? (
          <button
            type="button"
            className="mt-tick"
            aria-pressed={done}
            aria-label={`${done ? 'Not done after all' : 'Done'}: ${x.text}`}
            disabled={!may || busy}
            onClick={() => void onDo('One moment', { kind: done ? 'undone' : 'done', items: [x.id] })}
          >
            {done ? <Icon name="check" size={16} /> : null}
          </button>
        ) : (
          <span className="mt-sign" aria-hidden="true">
            {x.kind === 'decision' ? <Icon name="check" size={14} /> : '?'}
          </span>
        )}
        <button type="button" className="mt-words" aria-expanded={open} onClick={props.onOpen}>
          <b>{x.text}</b>
          {x.now !== undefined ? <span className="mt-now">Now: {x.now}</span> : null}
          {x.kind === 'task' ? (
            <small>
              {!props.alone ? x.who.map((w) => <em key={w}>{w === 'me' ? 'You' : w === 'everyone' ? 'Everybody' : w}</em>) : null}
              {nobody ? <em data-none="true">nobody yet</em> : null}
              {x.when !== undefined ? (
                <span data-stand={x.stand}>
                  {done ? '' : x.stand === 'late' ? 'was due ' : ''}
                  {done ? 'done' : x.when}
                </span>
              ) : done ? (
                <span data-stand="done">done</span>
              ) : null}
              {x.stuck !== undefined ? <span data-stand="late">stuck: {x.stuck}</span> : null}
              {x.first !== undefined && !done ? <span>first {x.first}</span> : null}
              {x.times >= 3 && !done ? <span data-stand="late">open in {x.times} meetings</span> : null}
            </small>
          ) : null}
        </button>
      </div>
      {open ? (
        <div className="mt-in">
          {x.line !== x.text ? <blockquote>{x.line}</blockquote> : null}
          {x.about !== undefined ? <p className="wy-soft">About: {x.about}</p> : null}
          {may && x.kind === 'task' && !done ? (
            nobody || give ? (
              <>
                <p>Who does it?</p>
                <div className="rd-chips" role="group" aria-label={`Who does “${x.text}”`}>
                  {givers.slice(0, 14).map((w) => (
                    <button
                      key={w}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void onDo('Giving it', { kind: 'who', items: [x.id], who: [w] }).then((ok) => (ok ? setGive(false) : undefined))
                      }
                    >
                      {w === 'me' ? 'Me' : w}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void onDo('Giving it', { kind: 'who', items: [x.id], who: ['everyone'] }).then((ok) =>
                        ok ? setGive(false) : undefined,
                      )
                    }
                  >
                    Everybody
                  </button>
                </div>
              </>
            ) : null
          ) : null}
          {may && x.kind === 'task' && !done && why === undefined && !give ? (
            <>
              <p>{x.by === undefined ? 'By when?' : 'Another day?'}</p>
              <div className="rd-chips" role="group" aria-label={`By when is “${x.text}” done`}>
                {(
                  [
                    [1, x.by === undefined || x.stand === 'late' ? 'tomorrow' : 'a day later'],
                    [7, x.by === undefined || x.stand === 'late' ? 'in a week' : 'a week later'],
                  ] as const
                ).map(([days, words]) => (
                  <button
                    key={days}
                    type="button"
                    disabled={busy}
                    onClick={() => void onDo('One moment', { kind: 'by', item: x.id, by: later(days) })}
                  >
                    {words}
                  </button>
                ))}
                {props.m.next !== undefined && props.m.next !== x.by && props.m.next >= props.m.today ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onDo('One moment', { kind: 'by', item: x.id, by: props.m.next })}
                  >
                    by next time
                  </button>
                ) : null}
                <label className="mt-day">
                  <span className="visually-hidden">Another day for “{x.text}”</span>
                  <input
                    type="date"
                    value={day}
                    min={props.m.today}
                    onChange={(e) => {
                      setDay(e.target.value);
                      if (/^20\d{2}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value >= props.m.today)
                        void onDo('One moment', { kind: 'by', item: x.id, by: e.target.value });
                    }}
                  />
                </label>
              </div>
            </>
          ) : null}
          {may && why !== undefined ? (
            <form
              className="rd-add"
              onSubmit={(e) => {
                e.preventDefault();
                if (why.trim() !== '')
                  void onDo('One moment', { kind: 'stuck', item: x.id, why: why.trim() }).then(() => setWhy(undefined));
              }}
            >
              <label>
                <span className="visually-hidden">What is in the way</span>
                <input autoFocus value={why} maxLength={200} placeholder="What is in the way?" onChange={(e) => setWhy(e.target.value)} />
              </label>
              <button type="submit" className="ask-wait-go" disabled={busy || why.trim() === ''}>
                Say it
              </button>
            </form>
          ) : null}
          {may && x.kind === 'open' && x.now === undefined ? (
            <form
              className="rd-add"
              onSubmit={(e) => {
                e.preventDefault();
                if (answer.trim() !== '') void onDo('One moment', { kind: 'answer', item: x.id, text: answer.trim() });
              }}
            >
              <label>
                <span className="visually-hidden">The answer to “{x.text}”</span>
                <input value={answer} maxLength={200} placeholder="What was decided?" onChange={(e) => setAnswer(e.target.value)} />
              </label>
              <button type="submit" className="ask-wait-go" disabled={busy || answer.trim() === ''}>
                Decided
              </button>
            </form>
          ) : null}
          {may ? (
            <div className="mt-more">
              {x.kind === 'task' && !done && x.who.length > 0 && !give ? (
                <button type="button" className="chat-link" onClick={() => setGive(true)}>
                  Give it to somebody else
                </button>
              ) : null}
              {x.kind === 'task' && !done && x.stuck === undefined && why === undefined ? (
                <button type="button" className="chat-link" onClick={() => setWhy('')}>
                  It is stuck
                </button>
              ) : null}
              <button
                type="button"
                className="chat-link"
                disabled={busy}
                onClick={() => void onDo('Leaving it out', { kind: 'drop', items: [x.id] })}
              >
                Leave it out
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** What nothing was read from: each line may be something after all. */
function LeftOut(props: { m: MeetingWire; busy: boolean; onTake: (line: string, as: AgreedKindWire) => void }) {
  const all = [...props.m.left].sort((a, b) => Number(b.why === 'look') - Number(a.why === 'look'));
  const [most, setMost] = useState(8);
  return (
    <>
      <ul aria-label="Left out">
        {all.slice(0, most).map((l) => (
          <li key={l.line} data-look={l.why === 'look'}>
            <span>{l.line}</span>
            <div role="group" aria-label={`What is “${l.line.slice(0, 60)}”?`}>
              {(['task', 'decision', 'open'] as const).map((k) => (
                <button key={k} type="button" disabled={props.busy} onClick={() => props.onTake(l.line, k)}>
                  {WHAT[k]}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {all.length > most ? (
        <button type="button" className="chat-link" onClick={() => setMost((k) => k + 20)}>
          {all.length - most} more
        </button>
      ) : null}
    </>
  );
}

/** What the next meeting begins with. */
function AgendaView(props: {
  m: MeetingWire;
  copied: boolean;
  may: boolean;
  busy: boolean;
  onCopy: () => void;
  onDay: (day: string) => void;
}) {
  const { m } = props;
  const [day, setDay] = useState(m.next ?? '');
  const of = (ids: readonly string[]) => ids.flatMap((id) => m.items.filter((x) => x.id === id));
  const parts = [
    ['To decide', of(m.agenda.questions), 'open'],
    ['Not done yet', of(m.agenda.waiting), 'late'],
    [m.next !== undefined ? 'Due by then' : 'Under way', of(m.agenda.due), 'due'],
  ] as const;
  return (
    <section className="mt-agenda" aria-label="For next time">
      <header>
        <h5>For next time</h5>
        {props.may ? (
          <label>
            <span className="visually-hidden">The day of the next meeting</span>
            <input
              type="date"
              value={day}
              min={m.today}
              disabled={props.busy}
              onChange={(e) => {
                setDay(e.target.value);
                if (/^20\d{2}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value >= m.today) props.onDay(e.target.value);
              }}
            />
          </label>
        ) : null}
      </header>
      {parts.map(([head, all, tone]) =>
        all.length === 0 ? null : (
          <div key={head} data-tone={tone}>
            <h6>
              {head} <b>{all.length}</b>
            </h6>
            <ul>
              {all.map((x) => (
                <li key={x.id}>
                  {x.text}
                  <small>
                    {[
                      x.who.map((w) => (w === 'me' ? 'you' : w)).join(', '),
                      x.when ?? '',
                      x.times >= 2 ? `open in ${n(x.times, 'meeting')}` : '',
                    ]
                      .filter((s) => s !== '')
                      .join(' · ')}
                  </small>
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
      {parts.every(([, all]) => all.length === 0) ? <p className="wy-soft">Nothing is open. Begin with what is new.</p> : null}
      {m.agenda.later.length > 0 ? (
        <p className="wy-soft">
          {m.agenda.later.length} more {m.agenda.later.length === 1 ? 'is' : 'are'} due after it.
        </p>
      ) : null}
      <div className="wy-go">
        <button type="button" className="ask-wait-go" onClick={props.onCopy}>
          {props.copied ? 'Copied' : 'Copy the agenda'}
        </button>
        <span className="wy-soft">After it, paste the new notes here: XO lays them against these.</span>
      </div>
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
        <span className="visually-hidden">What the meeting is called</span>
        <input autoFocus value={name} maxLength={80} placeholder="Team meeting" onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || name.trim().length < 2}>
        Call it so
      </button>
    </form>
  );
}

// ---- where meetings stand beside other things --------------------------------------------------------------------------------------------

export function useMeetings(ws: string, pollMs?: number): readonly MeetingLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'meetings'), () => client.meetings(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
export function Meetings(props: { all: readonly MeetingLineWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Meetings'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 6).map((x) => (
          <li key={x.meetingId}>
            <button
              type="button"
              aria-expanded={open === x.meetingId}
              onClick={() => setOpen((o) => (o === x.meetingId ? undefined : x.meetingId))}
            >
              <MiniTable open={x.open} late={x.late} done={x.done} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>
                  {x.handed !== undefined ? `From ${x.handed}: look it over · ` : ''}
                  {x.open === 0 && x.questions === 0
                    ? 'nothing open'
                    : [
                        x.open > 0 ? `${x.open} to do` : '',
                        x.late > 0 ? `${x.late} late` : '',
                        x.questions > 0 ? `${x.questions} open` : '',
                      ]
                        .filter((s) => s !== '')
                        .join(' · ')}
                  {x.first !== undefined ? ` · ${x.first.late ? 'late' : 'next'}: ${x.first.text}` : ''}
                </small>
              </span>
            </button>
            {open === x.meetingId ? (
              <div className="ask-wait-in">
                <MeetingById meetingId={x.meetingId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: meetings with something open, the ones with something late first. */
export function FromMeetings(props: { see: SeeActions }) {
  const all = useMeetings(props.see.workspaceId, 120_000).filter((x) => x.open + x.questions > 0 || x.handed !== undefined);
  return <Meetings all={[...all].sort((a, b) => b.late - a.late).slice(0, 3)} see={props.see} heading="From your meetings" />;
}
