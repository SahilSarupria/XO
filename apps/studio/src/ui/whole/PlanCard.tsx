/**
 * ADR 0142 — the whole job before it starts, as a line to be looked at and not read. Each step is a stop; a tap opens it to change its
 * wording or its day, or to take it out; what seems to be missing stands there as an outline. Nothing starts before the one button.
 */
import { useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQueryCache, wsKey } from '../../platform/query';
import type { PlanStopWire, PlanWire, StopWire, WholeNowWire, WholeWire } from '../../platform/wire-whole';
import { Icon } from '../icons';
import { JobById } from '../lists/JobCard';
import { Glance } from '../pictures/Picture';
import type { SeeActions } from '../pictures/AskCards';
import { ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { Letter } from '../ways/Letter';
import { LineCard } from './LineCard';
import { Dots, glide, many, n, Stop, STOP_ICON } from './parts';
import '../../styles/ways.css';
import '../../styles/whole.css';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function PlanCard(props: { whole: WholeWire; see: SeeActions }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [w, setW] = useState(props.whole);
  const [open, setOpen] = useState<string | undefined>();
  const [added, setAdded] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [going, setGoing] = useState<WholeNowWire | undefined>();
  if (going !== undefined) return <LineCard job={going} see={see} />;

  /** The changed plan, held against the list again; what was not understood stays on the steps nobody touched. */
  async function change(plan: PlanWire, touched?: string) {
    setBusy('Looking at it again');
    setProblem(undefined);
    const r = await client.lookWhole(ws, { plan, asked: w.asked });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    if (r.value === null) return;
    const before = new Map(w.stops.map((s) => [s.id, s.doubts]));
    const next = {
      ...r.value,
      unknown: w.unknown,
      stops: r.value.stops.map((s) => (s.id === touched ? s : { ...s, doubts: [...new Set([...(before.get(s.id) ?? []), ...s.doubts])] })),
    };
    glide(() => setW(next));
  }
  async function about(id: string) {
    setBusy('Looking at that list');
    setProblem(undefined);
    const r = await client.lookWhole(ws, { text: w.asked, about: id });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    if (r.value !== null) setW(r.value);
  }
  const step = (id: string, f: (s: PlanStopWire) => PlanStopWire): PlanWire => ({
    ...w.plan,
    stops: w.plan.stops.map((s) => (s.id === id ? f(s) : s)),
  });
  const without = (id: string) => {
    setOpen(undefined);
    setAdded((a) => a.filter((x) => x !== id));
    void change({ ...w.plan, stops: w.plan.stops.filter((s) => s.id !== id) });
  };
  /** Changed letters are kept on the card; the list has no say in them. */
  const reword = (s: StopWire, message: { subject: string; body: string }) =>
    setW((x) => ({
      ...x,
      plan: { ...x.plan, stops: x.plan.stops.map((y) => (y.id === s.id ? { ...y, message } : y)) },
      stops: x.stops.map((y) => (y.id === s.id && y.letter !== undefined ? { ...y, letter: { ...y.letter, message } } : y)),
    }));
  async function start() {
    setProblem(undefined);
    let sendFrom: string | undefined;
    if (w.writes) {
      const accounts = await client.emailAccounts(ws);
      sendFrom = accounts.ok ? accounts.value.find((a) => a.state === 'active')?.credentialId : undefined;
    }
    setBusy(w.writes ? 'Writing them' : 'Starting');
    const r = await client.startWhole(ws, { plan: w.plan, asked: w.asked, added, ...(sendFrom !== undefined ? { sendFrom } : {}) });
    setBusy(undefined);
    if (!r.ok) {
      if (r.problem.reason === 'list_asks') setOpen(w.stops.find((s) => s.tidy !== undefined)?.id);
      return setProblem(r.problem);
    }
    for (const k of ['whole-jobs', 'constructed-workflows', 'constructed-runs-recent']) cache?.invalidate(wsKey(ws, k));
    see.onDecided();
    glide(() => setGoing(r.value));
  }

  const main = w.stops.filter((s) => s.who !== 'done');
  const side = w.stops.filter((s) => s.who === 'done');
  const first = w.stops.find((s) => s.letter !== undefined);
  const mayStart = w.writes ? see.canManage : see.canAuthor;
  const tidy = w.stops.find((s) => s.tidy !== undefined && s.tidy.asks > 0);
  const editor = (s: StopWire) => {
    const p = w.plan.stops.find((x) => x.id === s.id);
    return p === undefined ? null : (
      <Edit
        stop={s}
        plan={p}
        whole={w}
        see={see}
        busy={busy !== undefined}
        onChange={(f) => void change(step(s.id, f), s.id)}
        onWording={(m) => reword(s, m)}
        onOut={w.plan.stops.length > 1 ? () => without(s.id) : undefined}
      />
    );
  };
  const stopOf = (s: StopWire) => (
    <Stop
      key={s.id}
      icon={STOP_ICON[s.do] ?? 'dots'}
      when={s.when}
      title={s.title}
      state={s.doubts.length > 0 ? 'doubt' : undefined}
      open={open === s.id}
      onOpen={() => setOpen((o) => (o === s.id ? undefined : s.id))}
      aside={
        w.list === undefined || s.do === 'page' || s.do === 'figure' || s.do === 'tidy' ? undefined : s.who === 'all' ? (
          <span className="wj-count">{s.letter !== undefined ? s.letter.reaches : s.count}</span>
        ) : s.who === 'open' ? (
          <span className="wj-count" data-soft="true">
            up to {s.count}
          </span>
        ) : undefined
      }
    >
      <Under stop={s} first={s.id === first?.id} />
      {open === s.id ? editor(s) : null}
    </Stop>
  );
  /** What seems to be missing, standing where it would stand. */
  const ghosts = (after: string) =>
    w.offers
      .filter((o) => {
        const i = o.plan.stops.findIndex((s) => !w.plan.stops.some((x) => x.id === s.id));
        return i < 0 ? after === '' : (o.plan.stops[i - 1]?.id ?? '') === after;
      })
      .map((o) => (
        <Stop
          key={o.id}
          of="ghost"
          icon="plus"
          title={o.title}
          when={o.why}
          onOpen={
            busy === undefined
              ? () => {
                  setAdded((a) => [...new Set([...a, o.id])]);
                  void change(o.plan);
                }
              : undefined
          }
        />
      ));

  return (
    <article className="wy-card wj-card" aria-label={`The whole job: ${w.name}`} aria-busy={busy !== undefined}>
      <header className="wj-head">
        <span className="wj-badge" aria-hidden="true">
          <Icon name="split" size={18} />
        </span>
        <h4>{w.name}</h4>
        <Round whole={w} busy={busy !== undefined} onStart={(start) => void change({ ...w.plan, start })} />
      </header>
      {w.unsure ? (
        <div className="wj-which" role="group" aria-label="Which list is this about?">
          <p>Which list is this about?</p>
          <div>
            {w.lists.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={l.id === w.list?.id}
                disabled={busy !== undefined}
                onClick={() => void about(l.id)}
              >
                {l.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <ol className="wj-line" aria-label="Step by step">
        {w.list !== undefined ? (
          <Stop
            of="who"
            icon="user"
            when={w.list.name}
            title={
              w.plan.start.kind === 'each'
                ? 'Each one as their time comes'
                : w.count === 0
                  ? 'Nobody today'
                  : w.for !== undefined
                    ? `${w.count.toLocaleString('en-GB')} ${/ (?:is|over|under|in|on) /.test(w.for) ? `of them: ${w.for}` : w.for}`
                    : `All ${w.count.toLocaleString('en-GB')} of them`
            }
            dots={<Dots dots={many(w.count)} more={Math.max(0, w.count - 40)} />}
          >
            {w.names.length > 0 ? (
              <p className="wj-names">
                {w.names.slice(0, 4).join(', ')}
                {w.count > 4 ? ` and ${(w.count - 4).toLocaleString('en-GB')} more` : ''}
              </p>
            ) : null}
          </Stop>
        ) : null}
        {ghosts('')}
        {main.map((s) => [stopOf(s), ghosts(s.id)])}
        {side.length > 0 || w.done !== undefined ? (
          <Stop of="off" icon="check" when="At any time" title={`Once ${w.done ?? 'done'}: off the line`}>
            <p className="wj-names">No more emails to them.</p>
            {side.length > 0 ? <ol className="wj-line wj-side">{side.map(stopOf)}</ol> : null}
            {side.map((s) => ghosts(s.id))}
          </Stop>
        ) : null}
        <Stop of="end" icon="goal" title={w.list === undefined ? 'Done' : 'Done when everybody is accounted for'} />
      </ol>
      {w.unknown.length > 0 ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          {w.unknown.join(', ')} {w.unknown.length === 1 ? 'is' : 'are'} not in this workspace, so you are told instead.
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}
      {w.cannot !== undefined ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          It cannot start yet: {w.cannot}.
        </p>
      ) : !mayStart ? (
        <p className="wy-soft">
          {w.writes ? 'Somebody who manages this workspace starts what writes to people.' : 'Somebody who may set up work here starts it.'}
        </p>
      ) : w.noMail ? (
        <div className="wy-go">
          <button type="button" className="wy-main" onClick={() => see.open('settings', 'Connected accounts')}>
            <Icon name="mail" size={17} />
            Connect a mailbox
          </button>
          <span className="wy-soft">Then it can start.</span>
        </div>
      ) : (
        <div className="wy-go">
          <button type="button" className="wy-main" disabled={busy !== undefined} onClick={() => void start()}>
            <Icon name="play" size={16} />
            {w.plan.start.kind === 'every' ? 'Keep it going' : 'Start'}
          </button>
          <span className="wy-soft">
            {tidy !== undefined
              ? 'XO asks about the list first.'
              : first === undefined
                ? ''
                : w.plan.start.kind === 'now'
                  ? `You read the ${n(first.letter!.reaches, 'email')} before any goes.`
                  : 'You read the emails before any goes, each time.'}
          </span>
        </div>
      )}
    </article>
  );
}

/** What a stop says without being opened. */
function Under(props: { stop: StopWire; first: boolean }) {
  const { stop: s } = props;
  return (
    <>
      {s.only.length > 0 ? <p className="wj-names">Only: {s.only.join(', ')}</p> : null}
      {props.first && s.letter !== undefined && s.letter.noAddress > 0 ? (
        <p className="wj-names" data-tone="warn">
          {s.letter.noAddress} with no address
        </p>
      ) : null}
      {s.again !== undefined ? (
        <p className="wj-names">
          Again every {n(s.again.days, 'day')}, {s.again.most} times at most
        </p>
      ) : null}
      {s.note !== undefined ? <p className="wj-names">“{s.note}”</p> : null}
      {s.ask !== undefined && s.picture === undefined && s.doubts.length === 0 ? <p className="wj-names">{s.ask}</p> : null}
      {s.picture !== undefined ? (
        <div className="wj-glance">
          <Glance picture={s.picture} />
          <small>{s.picture.title}</small>
        </div>
      ) : null}
      {s.tidy !== undefined ? (
        <p className="wj-names">
          {[
            s.tidy.cells > 0 ? `${n(s.tidy.cells, 'cell')} put right` : '',
            s.tidy.out > 0 ? `${n(s.tidy.out, 'row')} joined or out` : '',
            s.tidy.asks > 0 ? `${s.tidy.asks} to ask you` : '',
          ]
            .filter((x) => x !== '')
            .join(', ') || 'Nothing to put right'}
        </p>
      ) : null}
      {s.doubts.length > 0 ? (
        <p className="wj-doubt" role="note">
          <Icon name="warn" size={14} />
          Not understood: {s.doubts.map((d) => `“${d}”`).join(', ')}
        </p>
      ) : null}
    </>
  );
}

/** Once, or how often it comes round. */
function Round(props: { whole: WholeWire; busy: boolean; onStart: (s: PlanWire['start']) => void }) {
  const [open, setOpen] = useState(false);
  const { whole: w } = props;
  const is = w.plan.start;
  const choices: readonly { readonly words: string; readonly start: PlanWire['start']; readonly on: boolean }[] = [
    { words: 'Once, now', start: { kind: 'now' }, on: is.kind === 'now' },
    {
      words: 'Every week',
      start: { kind: 'every', schedule: { every: 'week', weekday: 1, timezone: zone() } },
      on: is.kind === 'every' && is.schedule.every === 'week',
    },
    {
      words: 'Every month',
      start: { kind: 'every', schedule: { every: 'month', day: 1, timezone: zone() } },
      on: is.kind === 'every' && is.schedule.every === 'month',
    },
    ...(w.list !== undefined ? [{ words: 'Each one as they come', start: { kind: 'each' as const }, on: is.kind === 'each' }] : []),
  ];
  return (
    <div className="wj-round">
      <button
        type="button"
        className="wy-part"
        data-kind="when"
        aria-expanded={open}
        disabled={props.busy}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="clock" size={14} />
        {w.start.replace(/ \(.*\)$/, '')}
      </button>
      {open ? (
        <div className="wj-choose" role="group" aria-label="How often">
          {choices.map((c) => (
            <button
              key={c.words}
              type="button"
              aria-pressed={c.on}
              onClick={() => {
                setOpen(false);
                if (!c.on) props.onStart(c.start);
              }}
            >
              {c.words}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Edit(props: {
  stop: StopWire;
  plan: PlanStopWire;
  whole: WholeWire;
  see: SeeActions;
  busy: boolean;
  onChange: (f: (s: PlanStopWire) => PlanStopWire) => void;
  onWording: (m: { subject: string; body: string }) => void;
  onOut: (() => void) | undefined;
}) {
  const { stop: s, plan: p } = props;
  const w = p.when;
  const days = w.kind === 'after' ? w.days : w.kind === 'day' ? w.days : undefined;
  const move = (by: number) =>
    props.onChange((x) => ({
      ...x,
      when: w.kind === 'day' ? { ...w, days: w.days + by } : { kind: 'after', days: Math.max(1, (days ?? 0) + by) },
    }));
  return (
    <div className="wj-edit">
      {s.tidy !== undefined ? <JobById jobId={s.tidy.jobId} title={s.title} see={props.see} /> : null}
      {s.letter !== undefined ? (
        <Letter
          wording={s.letter.message}
          headers={s.letter.first?.headers ?? props.whole.columns.map((c) => c.header)}
          row={s.letter.first?.row ?? []}
          columns={props.whole.columns}
          many={s.letter.reaches}
          {...(props.see.canManage ? { onChange: props.onWording } : {})}
        />
      ) : null}
      {s.who !== 'done' && s.do !== 'tidy' ? (
        <div className="wj-time" role="group" aria-label="When">
          {days !== undefined ? (
            <span className="wj-stepper">
              <button
                type="button"
                aria-label="A day earlier"
                disabled={props.busy || (w.kind === 'after' && days <= 1)}
                onClick={() => move(-1)}
              >
                <Icon name="minus" size={16} />
              </button>
              <b>
                {w.kind === 'day'
                  ? days === 0
                    ? 'On the day'
                    : `${n(Math.abs(days), 'day')} ${days < 0 ? 'before' : 'after'}`
                  : `After ${n(days, 'day')}`}
              </b>
              <button type="button" aria-label="A day later" disabled={props.busy} onClick={() => move(1)}>
                <Icon name="plus" size={16} />
              </button>
            </span>
          ) : null}
          {w.kind === 'on' ? (
            <select
              aria-label="Which day"
              value={w.weekday}
              disabled={props.busy}
              onChange={(e) => props.onChange((x) => ({ ...x, when: { kind: 'on', weekday: Number(e.target.value) } }))}
            >
              {DAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          ) : null}
          {(
            [
              ['Right away', { kind: 'then' }],
              ['A week later', { kind: 'after', days: 7 }],
              ['When I say so', { kind: 'asked', words: 'it is time' }],
            ] as const
          )
            .filter(([, x]) => x.kind !== w.kind && w.kind !== 'day')
            .map(([words, x]) => (
              <button
                key={words}
                type="button"
                className="wj-chip"
                disabled={props.busy}
                onClick={() => props.onChange((y) => ({ ...y, when: x }))}
              >
                {words}
              </button>
            ))}
        </div>
      ) : null}
      {s.do === 'tell' ? (
        <label className="wy-mail">
          <input
            type="checkbox"
            checked={p.mail === true}
            disabled={props.busy}
            onChange={(e) =>
              props.onChange((x) => {
                const { mail: _m, ...rest } = x;
                return e.target.checked ? { ...rest, mail: true as const } : rest;
              })
            }
          />
          By email as well
        </label>
      ) : null}
      {s.letter !== undefined && s.who !== 'done' && props.whole.done !== undefined ? (
        <label className="wy-mail">
          <input
            type="checkbox"
            checked={p.again !== undefined}
            disabled={props.busy}
            onChange={(e) =>
              props.onChange((x) => {
                const { again: _a, ...rest } = x;
                return e.target.checked ? { ...rest, again: { days: 7, most: 3 } } : rest;
              })
            }
          />
          Again every week until {props.whole.done}
        </label>
      ) : null}
      {props.onOut !== undefined ? (
        <button type="button" className="chat-link wj-out" disabled={props.busy} onClick={props.onOut}>
          Take this step out
        </button>
      ) : null}
    </div>
  );
}
