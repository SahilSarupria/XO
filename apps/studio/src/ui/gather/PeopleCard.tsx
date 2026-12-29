/**
 * ADR 0147 — people who were asked, while they answer: a ring for each, which closes as their pieces come in. What looks odd is settled by one
 * tap; letters wait here for a yes; somebody who rings up is typed in for. Whoever gave everything is written to no more.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { qrOf } from '../../platform/qr';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { GatherAskWire, GatherLineWire, GatherNowWire, GatherPersonWire, PieceWire } from '../../platform/wire-gather';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { formatAgo, loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { Decide } from '../whole/LineCard';
import { glide } from '../whole/parts';
import { dayWords, initials, KindArt, n, Ring } from './parts';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/gather.css';

const FEW = 60;
const STANDS: Readonly<Record<GatherPersonWire['standing'], string>> = {
  waiting: 'Not opened yet',
  opened: 'Opened it',
  some: 'Started',
  done: 'All here',
  off: 'Nothing more from them',
};
/** Every thing asked for is answered, though some of it with "I can't". */
const short = (p: GatherPersonWire) => p.standing === 'done' && p.pieces.some((x) => x.state === 'cannot');
const stands = (p: GatherPersonWire) => (short(p) ? 'Gave what they could' : STANDS[p.standing]);
export const lineWords = (g: GatherLineWire): string =>
  g.over
    ? 'Closed'
    : g.waits > 0
      ? `${n(g.waits, 'letter')} to read`
      : g.count.look > 0
        ? `${g.count.look} to look at`
        : g.mode === 'open'
          ? n(g.count.done, 'answer')
          : g.count.done === g.count.people - g.count.off
            ? 'Everybody is done'
            : `${g.count.done} of ${g.count.people - g.count.off} done${g.until !== undefined ? `, by ${dayWords(g.until)}` : ''}`;

export function PeopleById(props: { gatherId: string; name: string; see: SeeActions; onSeen?: () => void }) {
  const { client } = useSession();
  const s = useQuery(wsKey(props.see.workspaceId, `gathering-${props.gatherId}`), () =>
    client.gathering(props.see.workspaceId, props.gatherId),
  ).state;
  const g = loadedValue(s);
  if (g !== undefined)
    return <PeopleCard gathering={g} see={props.see} {...(props.onSeen !== undefined ? { onSeen: props.onSeen } : {})} />;
  return s.phase === 'error' ? (
    <p className="wy-soft">“{props.name}” cannot be found any more.</p>
  ) : (
    <Spinner label={`Opening “${props.name}”`} />
  );
}

export function PeopleCard(props: { gathering: GatherNowWire; see: SeeActions; onSeen?: () => void }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [g, setG] = useState(props.gathering);
  const [open, setOpen] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [filter, setFilter] = useState<string | undefined>();
  const [more, setMore] = useState(false);
  const [allOdd, setAllOdd] = useState(false);
  const { gatherId } = g;
  const { onSeen } = props;
  // they answer when it suits them: every card of it shows where it stands now
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `gathering-${gatherId}`);
    const held = () => loadedValue(cache.state<GatherNowWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.gathering(ws, gatherId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setG((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 30_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, gatherId]);
  const fresh = props.gathering.fresh > 0;
  const told = useRef(false);
  useEffect(() => {
    if (!fresh || told.current) return;
    told.current = true;
    void client.gatherDo(ws, gatherId, 'seen').then((r) => {
      if (!r.ok) return;
      cache?.invalidate(wsKey(ws, 'gatherings'));
      onSeen?.();
    });
  }, [client, cache, ws, gatherId, fresh, onSeen]);

  const changed = () => {
    for (const k of ['gatherings', `gathering-${gatherId}`, 'whole-jobs']) cache?.invalidate(wsKey(ws, k));
  };
  async function go(
    words: string,
    what: Parameters<typeof client.gatherDo>[2],
    b: Readonly<Record<string, unknown>> = {},
  ): Promise<boolean> {
    setBusy(words);
    setProblem(undefined);
    const r = await client.gatherDo(ws, gatherId, what, b);
    setBusy(undefined);
    if (!r.ok) {
      setProblem(r.problem);
      return false;
    }
    changed();
    glide(() => setG(r.value));
    return true;
  }
  /** What was just decided is taken in at once, not at the next look. */
  async function sent() {
    if (g.job === undefined) return;
    setBusy('Going on');
    const r = await client.wholeDo(ws, g.job.jobId, 'go-on');
    const now = await client.gathering(ws, gatherId);
    setBusy(undefined);
    if (!r.ok) setProblem(r.problem);
    if (now.ok) glide(() => setG(now.value));
    changed();
    see.onDecided();
  }
  async function take(what: 'all' | { readonly sourceId: string; readonly name: string }) {
    setBusy(what === 'all' ? 'Making the file' : 'Opening it');
    const f = what === 'all' ? await client.gatherFile(ws, gatherId) : await client.downloadSource(ws, what.sourceId);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = what === 'all' ? (f.value.filename ?? `${g.name}.xlsx`) : what.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const asks = new Map(g.asks.map((a) => [a.id, a]));
  const titleOf = (p: PieceWire) => `${asks.get(p.ask)?.title ?? 'It'}${p.of !== undefined ? ` (${p.of})` : ''}`;
  const list = g.mode === 'list';
  const c = g.count;
  const asked = c.people - c.off;
  const odd = g.people.flatMap((p) => p.pieces.filter((x) => x.check).map((x) => ({ p, x })));
  const off = g.people.filter((p) => p.standing === 'off' && p.off?.here !== true);
  const shown = g.people.filter((p) =>
    filter === undefined ? true : p.pieces.some((x) => x.ask === filter && x.state !== 'in') && p.standing !== 'off',
  );
  const small = g.people.length > 24;
  const who = g.people.find((p) => p.id === open);
  const letters = g.job?.letters ?? [];
  const noMail = g.how === 'mail' ? g.people.filter((p) => !p.mail && p.standing !== 'done' && p.standing !== 'off') : [];
  const link = (path: string) => (g.place !== undefined ? `${g.place}${path}` : client.linkAddress({ path, url: null }));

  return (
    <article className="wy-card ga-card" aria-label={`Asked: ${g.name}`} aria-busy={busy !== undefined}>
      <header className="ga-head">
        <span className="ga-badge" aria-hidden="true">
          <Icon name="hand" size={18} />
        </span>
        <h4>{g.name}</h4>
        <span className="wj-state" data-state={g.over ? 'finished' : letters.length > 0 ? 'yes' : 'going'}>
          {g.over ? 'Closed' : g.until !== undefined ? `By ${dayWords(g.until)}` : `Open until ${dayWords(g.closes)}`}
        </span>
      </header>

      {list ? (
        <p className="ga-big">
          <b>{c.done.toLocaleString('en-GB')}</b> of {asked.toLocaleString('en-GB')}
          <small>
            {c.done === asked && asked > 0
              ? c.asks.some((a) => a.cannot > 0)
                ? 'Everybody has answered'
                : 'Everybody has given everything'
              : [
                  c.some > 0 ? `${c.some} started` : '',
                  c.opened > 0 ? `${c.opened} opened it` : '',
                  c.waiting > 0 ? `${c.waiting} not yet` : '',
                ]
                  .filter((x) => x !== '')
                  .join(' · ')}
          </small>
        </p>
      ) : (
        <p className="ga-big">
          <b>{c.done.toLocaleString('en-GB')}</b> {c.done === 1 ? 'answer' : 'answers'}
          {c.some > 0 ? <small>{c.some} started and not finished</small> : null}
        </p>
      )}

      {letters.length > 0 ? (
        <section className="ga-wait" aria-label="Waits for your yes">
          {letters.map((l) => (
            <div key={`${l.workflowId}/${l.runId}`}>
              <p>
                <Icon name="mail" size={17} />
                <b>{n(l.count, 'letter')}</b> {l.count === 1 ? 'waits' : 'wait'} for your yes
              </p>
              <Decide wait={l} see={see} busy={busy !== undefined} onDecided={() => void sent()} />
            </div>
          ))}
        </section>
      ) : null}
      {list && g.how === 'links' && !g.over && see.canAuthor && c.waiting > 0 ? (
        <section className="ga-send" aria-label="Send the links">
          <Icon name="link" size={18} />
          <p>
            <b>Everybody has a link of their own.</b>
            <small>
              {g.place !== undefined ? 'Send them your own way: they stand beside each name in the Excel.' : 'Tap somebody to copy theirs.'}
            </small>
          </p>
          {g.place !== undefined ? (
            <button type="button" className="ask-wait-go" disabled={busy !== undefined} onClick={() => void take('all')}>
              Get the links
            </button>
          ) : null}
        </section>
      ) : null}
      {g.job?.held !== undefined ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          The letters are held up: {g.job.held}
        </p>
      ) : null}

      {odd.length + off.length > 0 ? (
        <ul className="ga-odd" aria-label="To look at">
          {odd.slice(0, allOdd ? 200 : 3).map(({ p, x }) => (
            <Odd
              key={`${p.id}/${x.id}`}
              person={p}
              title={`${p.label}: ${titleOf(x)}`}
              line={
                x.state === 'cannot'
                  ? x.cannot !== undefined && x.cannot !== ''
                    ? `Cannot give it: “${x.cannot}”`
                    : 'Cannot give it'
                  : `${[(x.look ?? '').includes(valueOf(x)) ? '' : valueOf(x), (x.look ?? 'Looks odd').replace(/^./, (y) => y.toUpperCase())].filter((y) => y !== '').join('. ')}`
              }
              busy={busy !== undefined}
              yes={x.state === 'cannot' ? 'That is fine' : 'It is right'}
              no="Ask again"
              onYes={() => void go('Taking it', 'right', { person: p.id, piece: x.id })}
              onNo={() => void go('Asking again', 'again', { person: p.id, piece: x.id })}
            />
          ))}
          {off.slice(0, allOdd ? 200 : Math.max(0, 3 - odd.length)).map((p) => (
            <Odd
              key={p.id}
              person={p}
              title={`${p.label}: not for them`}
              line={p.off?.note !== undefined && p.off.note !== '' ? `“${p.off.note}”` : 'They hear nothing more about it'}
              busy={busy !== undefined}
              yes="That is fine"
              no="Ask after all"
              onYes={() => void go('Taking it', 'right', { person: p.id })}
              onNo={() => void go('Asking them again', 'off', { person: p.id, off: false })}
            />
          ))}
          {odd.length + off.length > 3 && !allOdd ? (
            <li className="wy-soft">
              <button type="button" className="chat-link" onClick={() => setAllOdd(true)}>
                and {odd.length + off.length - 3} more to look at
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}

      {list && g.asks.length > 1 ? (
        <ul className="ga-bars" aria-label="What is in">
          {c.asks.map((a) => {
            const x = asks.get(a.id);
            if (x === undefined || a.of === 0) return null;
            return (
              <li key={a.id}>
                <button
                  type="button"
                  aria-pressed={filter === a.id}
                  disabled={a.in === a.of}
                  onClick={() => setFilter((f) => (f === a.id ? undefined : a.id))}
                >
                  <KindArt kind={x.kind} size={18} />
                  <span>{x.title}</span>
                  <i aria-hidden="true">
                    <i style={{ width: `${(a.in / a.of) * 100}%` }} />
                    {a.look + a.cannot > 0 ? <i data-look="true" style={{ width: `${((a.look + a.cannot) / a.of) * 100}%` }} /> : null}
                  </i>
                  <small>
                    {a.in} of {a.of}
                  </small>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!list && g.path !== undefined && !g.over ? <OpenLink address={link(g.path)} name={g.name} place={g.place !== undefined} /> : null}

      {list ? null : <Tallies g={g} asks={asks} />}
      {(g.twice ?? 0) > 0 ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          {n(g.twice!, 'person', 'people')} answered more than once, by the same address.
        </p>
      ) : null}
      {g.people.length > 0 ? (
        <section aria-label={list ? 'Everybody asked' : 'Who answered'}>
          <ul className="ga-people" data-small={small}>
            {shown.slice(0, small && !more ? FEW : 500).flatMap((p) => [
              <li key={p.id}>
                <button
                  type="button"
                  aria-expanded={open === p.id}
                  aria-label={`${p.label}, ${stands(p)}`}
                  onClick={() => setOpen((o) => (o === p.id ? undefined : p.id))}
                >
                  <Ring
                    parts={p.pieces.map((x) => x.state)}
                    size={small ? 34 : 46}
                    text={p.pieces.some((x) => x.check) ? '!' : initials(p.label)}
                    done={p.standing === 'done' && !short(p) && !p.pieces.some((x) => x.check)}
                    off={p.standing === 'off'}
                    dot={p.standing === 'opened'}
                  />
                  {small ? null : <span>{p.label}</span>}
                </button>
              </li>,
              ...(who?.id === p.id
                ? [
                    <li key={`${p.id}-open`} className="ga-in">
                      <Person
                        person={who}
                        asks={asks}
                        titleOf={titleOf}
                        busy={busy !== undefined}
                        over={g.over}
                        link={who.path !== undefined ? link(who.path) : undefined}
                        onOpenFile={(f) => void take(f)}
                        go={go}
                      />
                    </li>,
                  ]
                : []),
            ])}
          </ul>
          {filter !== undefined ? (
            <p className="wy-soft">
              {n(shown.length, 'person', 'people')} without {asks.get(filter)?.title.toLowerCase()}.{' '}
              <button type="button" className="chat-link" onClick={() => setFilter(undefined)}>
                Show everybody
              </button>
            </p>
          ) : null}
          {small && shown.length > FEW && !more ? (
            <button type="button" className="chat-link" onClick={() => setMore(true)}>
              Show all {shown.length}
            </button>
          ) : null}
          {g.more > 0 ? <p className="wy-soft">and {g.more.toLocaleString('en-GB')} more, in the file</p> : null}
        </section>
      ) : (
        <p className="wy-soft">{list ? 'Nobody was asked.' : 'Nobody has answered yet. Send the link, or put the square on the wall.'}</p>
      )}
      {list ? <Tallies g={g} asks={asks} /> : null}
      {noMail.length > 0 && !g.over ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          No address in the list for{' '}
          {noMail
            .slice(0, 3)
            .map((p) => p.label)
            .join(', ')}
          {noMail.length > 3 ? ` and ${noMail.length - 3} more` : ''}. Tap them for their own link.
        </p>
      ) : null}

      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}
      <footer className="ga-foot">
        <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void take('all')}>
          <Icon name="table" size={15} />
          Excel
        </button>
        <span className="wy-soft">
          {[
            g.job?.next !== undefined && !g.over ? `Reminder ${dayWords(g.job.next.day)}, only to who still owes` : '',
            list && g.fills && g.filled !== undefined && g.filled.cells > 0
              ? `${n(g.filled.cells, 'answer')} put into the list ${formatAgo(g.filled.at)}`
              : '',
            list && !g.fills ? 'Answers stay here and do not go into the list' : '',
          ]
            .filter((x) => x !== '')
            .join(' · ')}
        </span>
        {see.canAuthor && !g.over ? <Rest g={g} busy={busy !== undefined} go={go} /> : null}
      </footer>
    </article>
  );
}
/** Something odd, with the two things there are to do about it. */
function Odd(props: {
  person: GatherPersonWire;
  title: string;
  line: string;
  yes: string;
  no: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <li>
      <Ring parts={props.person.pieces.map((y) => y.state)} size={40} text="!" off={props.person.standing === 'off'} />
      <span>
        <b>{props.title}</b>
        <small>{props.line}</small>
      </span>
      <span className="ga-two">
        <button
          type="button"
          className="ask-wait-go"
          disabled={props.busy}
          aria-label={`${props.yes}: ${props.title}`}
          onClick={props.onYes}
        >
          {props.yes}
        </button>
        <button type="button" className="chat-link" disabled={props.busy} aria-label={`${props.no}: ${props.title}`} onClick={props.onNo}>
          {props.no}
        </button>
      </span>
    </li>
  );
}
const valueOf = (x: PieceWire): string =>
  x.files !== undefined && x.files.length > 0
    ? `${x.files.map((f) => f.name).join(', ')}${x.value !== undefined ? ` (${x.value})` : ''}`
    : (x.value ?? '');

/** What they said, taken together: how many in all, how many of each. Added up by XO from the answers that stand. */
function Tallies(props: { g: GatherNowWire; asks: ReadonlyMap<string, GatherAskWire> }) {
  const { g, asks } = props;
  if (g.tally.length === 0) return null;
  const say = (k: number) => k.toLocaleString('en-GB', { maximumFractionDigits: 1 });
  return (
    <section className="ga-tally" aria-label="What they said">
      {g.tally.map((t) => {
        const a = asks.get(t.ask);
        if (a === undefined) return null;
        const top = Math.max(1, ...(t.bars ?? []).map((b) => b.count));
        return (
          <figure key={t.ask} data-wide={(t.bars ?? []).length > 0}>
            <figcaption>
              <KindArt kind={a.kind} size={18} />
              {a.title}
            </figcaption>
            {t.sum !== undefined ? (
              <p>
                <b>{say(t.sum)}</b>
                <small>in all, {say(t.mean ?? 0)} on average</small>
              </p>
            ) : t.mean !== undefined ? (
              <p>
                <b>{say(t.mean)}</b>
                <small>on average, from {n(t.n, 'answer')}</small>
              </p>
            ) : null}
            {t.bars !== undefined ? (
              <ul>
                {t.bars.map((b) => (
                  <li key={b.label}>
                    <span>{b.label}</span>
                    <i aria-hidden="true">
                      <i style={{ width: `${(b.count / top) * 100}%` }} />
                    </i>
                    <b>{b.count.toLocaleString('en-GB')}</b>
                  </li>
                ))}
                {t.rest !== undefined ? <li className="wy-soft">and {t.rest} others</li> : null}
              </ul>
            ) : null}
            {t.look !== undefined ? <small>Without {t.look} to look at</small> : null}
          </figure>
        );
      })}
    </section>
  );
}

/** The seldom wanted: what fills the list, new links, and the end of it. */
function Rest(props: {
  g: GatherNowWire;
  busy: boolean;
  go: (w: string, what: 'fill' | 'links' | 'end', b?: Readonly<Record<string, unknown>>) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState<'links' | 'end' | undefined>();
  const { g } = props;
  return (
    <div className="ga-rest">
      <button
        type="button"
        aria-label="More for this"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          setSure(undefined);
        }}
      >
        <Icon name="dots" size={18} />
      </button>
      {open ? (
        <div className="wj-choose" role="group" aria-label="More">
          {sure === undefined ? (
            <>
              {g.mode === 'list' ? (
                <button
                  type="button"
                  aria-pressed={g.fills}
                  disabled={props.busy}
                  onClick={() => void props.go(g.fills ? 'Keeping them out of the list' : 'Putting them in', 'fill', { on: !g.fills })}
                >
                  Answers go into the list
                </button>
              ) : null}
              <button type="button" onClick={() => setSure('links')}>
                New {g.mode === 'open' ? 'link' : 'links'}, the old stop
              </button>
              <button type="button" onClick={() => setSure('end')}>
                Close it now
              </button>
            </>
          ) : (
            <>
              <p>
                {sure === 'end'
                  ? 'Nobody can answer any more, and no reminder goes. What came in stays.'
                  : 'Whoever has an old link can no longer open it. You send the new ones.'}
              </p>
              <button
                type="button"
                disabled={props.busy}
                onClick={() =>
                  void props.go(sure === 'end' ? 'Closing it' : 'Making new links', sure).then((ok) => (ok ? setOpen(false) : undefined))
                }
              >
                {sure === 'end' ? 'Close it' : 'Make new ones'}
              </button>
              <button type="button" onClick={() => setSure(undefined)}>
                Leave it
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** One person: each thing with what they gave, their own link, and the keys for when they ring up instead. */
function Person(props: {
  person: GatherPersonWire;
  asks: ReadonlyMap<string, GatherAskWire>;
  titleOf: (p: PieceWire) => string;
  busy: boolean;
  over: boolean;
  link: string | undefined;
  onOpenFile: (f: { readonly sourceId: string; readonly name: string }) => void;
  go: (w: string, what: 'type' | 'off' | 'again', b?: Readonly<Record<string, unknown>>) => Promise<boolean>;
}) {
  const { person: p } = props;
  const [typing, setTyping] = useState<string | undefined>();
  const [value, setValue] = useState('');
  return (
    <section className="ga-person" aria-label={p.label}>
      <header>
        <b>{p.label}</b>
        <small>
          {p.off?.here === true ? 'You said nothing more is needed' : stands(p)}
          {p.later !== undefined ? `, asked to be reminded ${dayWords(p.later)}` : ''}
        </small>
      </header>
      <ul>
        {p.pieces.map((x) => {
          const ask = props.asks.get(x.ask);
          return (
            <li key={x.id} data-state={x.state}>
              <KindArt kind={ask?.kind ?? 'text'} size={20} />
              <span>
                <small>{props.titleOf(x)}</small>
                {x.files !== undefined && x.files.length > 0 ? (
                  x.files.map((f) => (
                    <button
                      key={f.sourceId}
                      type="button"
                      className="chat-link"
                      disabled={props.busy}
                      aria-label={`Open ${f.name}`}
                      onClick={() => props.onOpenFile(f)}
                    >
                      {f.name}
                    </button>
                  ))
                ) : typing === x.id ? null : (
                  <b>{x.state === 'missing' ? 'Not yet' : x.state === 'cannot' ? `“${x.cannot ?? ''}”` : x.value}</b>
                )}
                {x.read && x.value !== undefined ? <em>read from the file</em> : null}
              </span>
              {typing === x.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (value.trim() !== '')
                      void props.go('Taking it', 'type', { person: p.id, piece: x.id, value: value.trim() }).then((ok) => {
                        if (ok) setTyping(undefined);
                      });
                  }}
                >
                  {ask?.kind === 'choice' && ask.other !== true ? (
                    <select
                      aria-label={`${props.titleOf(x)} for ${p.label}`}
                      value={value}
                      autoFocus
                      onChange={(e) => setValue(e.target.value)}
                    >
                      <option value="">Choose</option>
                      {(ask.choices ?? []).map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      aria-label={`${props.titleOf(x)} for ${p.label}`}
                      type={ask?.kind === 'date' ? 'date' : 'text'}
                      {...(ask?.choices !== undefined ? { list: `ga-${x.id}` } : {})}
                      value={value}
                      autoFocus
                      onChange={(e) => setValue(e.target.value)}
                    />
                  )}
                  {ask?.choices !== undefined ? (
                    <datalist id={`ga-${x.id}`}>
                      {ask.choices.map((o) => (
                        <option key={o} value={o} />
                      ))}
                    </datalist>
                  ) : null}
                  <button type="submit" className="ask-wait-go" disabled={props.busy || value.trim() === ''}>
                    Take it
                  </button>
                </form>
              ) : !props.over && ask?.kind !== 'file' && p.standing !== 'off' ? (
                <button
                  type="button"
                  className="chat-link"
                  aria-label={`${x.state === 'missing' ? 'Type it in' : 'Change'}: ${props.titleOf(x)} for ${p.label}`}
                  disabled={props.busy}
                  onClick={() => {
                    setTyping(x.id);
                    setValue(x.state === 'missing' ? '' : (x.value ?? ''));
                  }}
                >
                  {x.state === 'missing' ? 'Type it in' : 'Change'}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {props.over ? null : (
        <div className="wy-go">
          {props.link !== undefined && p.standing !== 'off' ? (
            <Share address={props.link} words={`Copy the link for ${p.label}`} text="Copy their link" />
          ) : null}
          {p.standing === 'done' ? null : (
            <button
              type="button"
              className="chat-link"
              disabled={props.busy}
              onClick={() =>
                void props.go(p.standing === 'off' ? 'Asking them again' : 'Leaving them', 'off', {
                  person: p.id,
                  off: p.standing !== 'off',
                })
              }
            >
              {p.standing === 'off' ? 'Ask them after all' : 'Nothing more needed'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
/** Handed over with whatever the phone shares by; copied where it has nothing of the sort. */
export function Share(props: { address: string; words: string; text: string; main?: boolean }) {
  const [said, setSaid] = useState<string | undefined>();
  const box = useRef<HTMLInputElement>(null);
  async function go() {
    try {
      await navigator.clipboard.writeText(props.address);
      setSaid('Copied');
    } catch {
      setSaid('Copy it from here');
      box.current?.select();
    }
    setTimeout(() => setSaid((s) => (s === 'Copied' ? undefined : s)), 2500);
  }
  return (
    <span className="ga-share">
      <button
        type="button"
        className={props.main === true ? 'wy-main' : 'ask-wait-go'}
        aria-label={said === undefined ? `${props.text}: ${props.words}` : said}
        onClick={() => void go()}
      >
        <Icon name={said === 'Copied' ? 'check' : 'link'} size={16} />
        {said ?? props.text}
      </button>
      {said !== undefined && said !== 'Copied' ? (
        <input ref={box} readOnly aria-label={props.words} value={props.address} onFocus={(e) => e.target.select()} />
      ) : null}
      {typeof navigator.share === 'function' ? (
        <button type="button" className="chat-link" onClick={() => void navigator.share({ url: props.address }).catch(() => undefined)}>
          Share
        </button>
      ) : null}
    </span>
  );
}
/** One link for anybody: to send, or to be scanned off a wall. */
export function OpenLink(props: { address: string; name: string; place: boolean }) {
  const m = useMemo(() => qrOf(props.address), [props.address]);
  const size = (m?.length ?? 0) + 8;
  const path = useMemo(
    () => (m ?? []).flatMap((row, r) => row.flatMap((on, c) => (on ? [`M${c + 4} ${r + 4}h1v1h-1z`] : []))).join(''),
    [m],
  );
  function save() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="1200" height="1200" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${path}"/></svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${props.name.replace(/[^\p{L}\p{N} ._-]/gu, '')}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="ga-link" aria-label="The link">
      {m !== undefined ? (
        <button type="button" className="ga-qr" aria-label="Save the square to print" onClick={save}>
          <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" aria-hidden="true">
            <path d={path} />
          </svg>
        </button>
      ) : null}
      <div>
        <b>Scan it or send it</b>
        <Share address={props.address} words={`The link to ${props.name}`} text="Copy the link" main />
        {m !== undefined ? <small>Tap the square to save it for a poster.</small> : null}
        {props.place ? null : <small>XO has no public address yet, so this link works only where this page does.</small>}
      </div>
    </section>
  );
}

/** In a list: who was asked for what, and how far it is, as rings. */
export function Gatherings(props: { all: readonly GatherLineWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'People you asked'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 8).map((g) => {
          const all = Math.max(1, g.count.people - g.count.off);
          return (
            <li key={g.gatherId}>
              <button
                type="button"
                aria-expanded={open === g.gatherId}
                onClick={() => setOpen((o) => (o === g.gatherId ? undefined : g.gatherId))}
              >
                <Lap
                  share={g.mode === 'open' ? (g.count.done > 0 ? 1 : 0) : g.count.done / all}
                  text={g.count.done.toLocaleString('en-GB')}
                />
                <span className="wy-lane-name">
                  <b>{g.name}</b>
                  <small data-wait={g.waits > 0 || g.count.look > 0}>{lineWords(g)}</small>
                </span>
                {g.fresh > 0 ? <em className="ga-new">{g.fresh} new</em> : null}
              </button>
              {open === g.gatherId ? (
                <div className="ask-wait-in">
                  <PeopleById gatherId={g.gatherId} name={g.name} see={props.see} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
function Lap(props: { share: number; text: string }) {
  const c = 2 * Math.PI * 17.5;
  return (
    <svg className="ga-ring" width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
      <circle data-part="missing" cx="20" cy="20" r="17.5" strokeWidth="4.6" />
      {props.share > 0 ? (
        <circle
          data-part="in"
          cx="20"
          cy="20"
          r="17.5"
          strokeWidth="4.6"
          strokeDasharray={`${c * Math.min(1, props.share)} ${c}`}
          transform="rotate(-90 20 20)"
        />
      ) : null}
      <text x="20" y="20.6" textAnchor="middle" dominantBaseline="central">
        {props.text}
      </text>
    </svg>
  );
}
export function useGatherings(ws: string, pollMs?: number): readonly GatherLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'gatherings'), () => client.gatherings(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
/** On Home: those that still go, or have something to say. */
export function Asked(props: { see: SeeActions }) {
  const all = useGatherings(props.see.workspaceId, 60_000);
  const [first, setFirst] = useState<ReadonlySet<string>>(new Set());
  const on = all.filter((g) => !g.over || g.fresh > 0 || first.has(g.gatherId));
  const more = on.filter((g) => g.over && !first.has(g.gatherId));
  if (more.length > 0) setFirst(new Set([...first, ...more.map((g) => g.gatherId)]));
  return <Gatherings all={on.slice(0, 4)} see={props.see} heading="People you asked" />;
}
