/** ADR 0152 — the steps on one line of time: a bar for each, its room to slip behind it, today and the day drawn through all of them. */
import { useState } from 'react';
import type { RoadWire, StepWire } from '../../platform/wire-roads';
import { Icon } from '../icons';
import { dayShort, Disc, initials, n } from '../placing/parts';
import type { SeeActions } from '../pictures/AskCards';
import { at } from './Rope';

export type Change = Readonly<Record<string, unknown>>;
const DO: Readonly<Record<NonNullable<StepWire['means']>, string>> = {
  plan: 'XO can plan who is on',
  ask: 'XO can ask them',
  write: 'XO can write to them',
  page: 'XO can write it',
  list: 'XO can make the list',
};
export const stateWords = (s: StepWire, r: RoadWire): string => {
  const wait = s.after.flatMap((l) => {
    const o = r.steps.find((x) => x.id === l.on);
    return o === undefined || o.state === 'done' || o.off ? [] : [o.title];
  });
  return s.off
    ? 'left out'
    : s.state === 'done'
      ? 'done'
      : s.state === 'stuck'
        ? `stuck${s.stuck !== undefined && s.stuck !== 'No reason given' ? `: ${s.stuck}` : ''}`
        : s.state === 'due'
          ? 'should be done: is it?'
          : s.state === 'late'
            ? `${n(-s.spare, 'working day')} too late for the day`
            : s.state === 'going'
              ? 'now'
              : wait.length > 0
                ? `waits for ${wait[0]!}${wait.length > 1 ? ` and ${wait.length - 1} more` : ''}`
                : s.state === 'next'
                  ? 'can begin'
                  : 'later';
};

export function Steps(props: {
  r: RoadWire;
  see: SeeActions;
  may: boolean;
  busy: boolean;
  open: string | undefined;
  who: string | undefined;
  tight: boolean;
  onOpen: (id: string | undefined) => void;
  onDo: (words: string, change: Change) => void;
}) {
  const { r } = props;
  const [all, setAll] = useState(false);
  const [had, setHad] = useState(false);
  const mine = r.steps.filter(
    (s) => (props.who === undefined || s.who.includes(props.who)) && (!props.tight || r.string.includes(s.id) || s.id === props.open),
  );
  const live = mine.filter((s) => s.state !== 'done' && !s.off);
  const done = mine.filter((s) => s.state === 'done' && !s.off);
  const off = props.who === undefined && !props.tight ? r.steps.filter((s) => s.off) : [];
  // in the order they stand in the plan where it has parts, else the next one first
  const sorted = r.parts.length > 1 ? live : [...live].sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
  const few = 9;
  const shown = all || sorted.length <= few + 2 ? sorted : sorted.filter((s, i) => i < few || s.id === props.open);
  const lo = Math.min(at(r.today), ...shown.map((s) => at(s.from)));
  const hi = Math.max(r.day !== undefined ? at(r.day) : 0, ...shown.map((s) => at(s.to)), lo + 6);
  const pc = (d: number) => `${Math.min(100, Math.max(0, ((d - lo) / (hi + 1 - lo)) * 100))}%`;
  const [today, day] = [at(r.today), r.day !== undefined ? at(r.day) : undefined];
  const row = (s: StepWire) => {
    const [a, b] = [at(s.from), at(s.to) + 1];
    const open = props.open === s.id;
    return (
      <li key={s.id} data-state={s.state} data-open={open}>
        <button
          type="button"
          className="rd-step"
          aria-expanded={open}
          aria-label={`${s.title}, ${dayShort(s.to)}, ${stateWords(s, r)}`}
          onClick={() => props.onOpen(open ? undefined : s.id)}
        >
          <span className="rd-name">
            {s.who.slice(0, 2).map((w) => (
              <Disc key={w} text={initials(w)} size={24} />
            ))}
            <b>{s.title}</b>
            <span className="rd-by">
              {s.state === 'done' ? <Icon name="check" size={14} /> : null}
              {dayShort(s.to)}
              {s.moved !== undefined ? <i data-late={s.moved > 0}>{`${s.moved > 0 ? '+' : '−'}${Math.abs(s.moved)}`}</i> : null}
            </span>
          </span>
          <span className="rd-track" aria-hidden="true">
            <i className="rd-today" style={{ left: pc(today) }} />
            {day !== undefined ? <i className="rd-goal" style={{ left: pc(day + 1) }} /> : null}
            {s.spare > 0 && s.state !== 'done' ? (
              <i className="rd-room" style={{ left: pc(b), width: `calc(${pc(Math.max(b, at(s.latest) + 1))} - ${pc(b)})` }} />
            ) : null}
            <i
              className="rd-bar"
              data-tight={s.tight}
              data-guess={s.open}
              data-point={s.hard || s.event}
              style={{ left: pc(a), width: `max(8px, calc(${pc(b)} - ${pc(a)}))` }}
            />
          </span>
          {/* what the bars show already is not said again */}
          {s.state === 'due' || s.state === 'stuck' || (s.state === 'going' && r.used) ? <small>{stateWords(s, r)}</small> : null}
        </button>
        {open ? <Panel key={s.id} s={s} r={r} see={props.see} may={props.may} busy={props.busy} onDo={props.onDo} /> : null}
      </li>
    );
  };
  if (r.steps.length === 0) return null;
  return (
    <section className="rd-steps" aria-label="Steps">
      {(r.parts.length > 1 ? r.parts : ['']).map((part) => {
        const here = r.parts.length > 1 ? shown.filter((s) => (s.part ?? '') === part) : shown;
        if (here.length === 0) return null;
        return (
          <div key={part}>
            {part !== '' ? <h5>{part}</h5> : null}
            <ul>{here.map(row)}</ul>
          </div>
        );
      })}
      {r.parts.length > 1 && shown.some((s) => s.part === undefined) ? <ul>{shown.filter((s) => s.part === undefined).map(row)}</ul> : null}
      {live.length === 0 ? <p className="wy-soft">{done.length > 0 ? 'Everything here is done.' : 'Nothing here.'}</p> : null}
      <div className="rd-more">
        {shown.length < sorted.length ? (
          <button type="button" className="chat-link" onClick={() => setAll(true)}>
            {sorted.length - shown.length} more
          </button>
        ) : null}
        {done.length > 0 ? (
          <button type="button" className="chat-link" aria-expanded={had} onClick={() => setHad((x) => !x)}>
            {done.length} done
          </button>
        ) : null}
      </div>
      {had ? <ul className="rd-had">{done.map(row)}</ul> : null}
      {off.length > 0 ? (
        <p className="rd-off">
          Left out:{' '}
          {off.map((s) => (
            <span key={s.id}>
              {s.title}
              {props.may ? (
                <button
                  type="button"
                  className="chat-link"
                  aria-label={`Put “${s.title}” back`}
                  disabled={props.busy}
                  onClick={() => props.onDo('Putting it back', { kind: 'back', steps: [s.id] })}
                >
                  Put back
                </button>
              ) : null}
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}

/** What a tap on a step opens: how it stands, and one tap for each thing one would say of it. */
function Panel(props: {
  s: StepWire;
  r: RoadWire;
  see: SeeActions;
  may: boolean;
  busy: boolean;
  onDo: (words: string, change: Change) => void;
}) {
  const { s, r, busy, onDo } = props;
  const [more, setMore] = useState<'who' | 'after' | 'stuck' | 'when' | undefined>();
  const [name, setName] = useState('');
  const waits = s.after.flatMap((l) => {
    const o = r.steps.find((x) => x.id === l.on);
    return o === undefined || o.off ? [] : [{ ...o, guess: l.guess }];
  });
  const next = r.steps.filter((x) => !x.off && x.after.some((l) => l.on === s.id));
  const fixed = s.hard || s.event;
  const toggle = (k: typeof more) => setMore((x) => (x === k ? undefined : k));
  const done = s.state === 'done';
  return (
    <div className="rd-panel" role="group" aria-label={s.title}>
      <p>
        {s.from === s.to ? dayShort(s.to) : `${dayShort(s.from)} to ${dayShort(s.to)}`}
        {s.state === 'due' || s.state === 'going' || s.state === 'late' ? ` · ${stateWords(s, r)}` : ''}
        {fixed || done ? '' : ` · ${s.open ? 'nobody said how long' : n(s.days, 'working day')}`}
        {done || r.day === undefined
          ? ''
          : s.spare > 0
            ? ` · can slip ${n(s.spare, 'working day')}`
            : s.spare === 0
              ? ' · if it slips, the day slips'
              : ''}
      </p>
      {s.stuck !== undefined && !done ? (
        <p className="rd-why">
          <Icon name="hand" size={15} /> {s.stuck}
        </p>
      ) : null}
      {s.heard !== undefined && s.who.includes(s.heard.by) ? (
        <p className="wy-soft">
          {s.heard.by} said so on {dayShort(s.heard.at.slice(0, 10))}.
        </p>
      ) : null}
      {s.notes.slice(0, 4).map((x) => (
        <p key={x} className="wy-soft">
          {x}
        </p>
      ))}
      {waits.length + next.length > 0 ? (
        <ul className="rd-links" aria-label="What it hangs on">
          {waits.map((w) => (
            <li key={w.id}>
              <small>after</small> {w.title}
              {w.guess && !r.used ? <small> (guessed)</small> : null}
              {props.may && !done ? (
                <button
                  type="button"
                  aria-label={`Does not wait for “${w.title}”`}
                  disabled={busy}
                  onClick={() => onDo('Working it out again', { kind: 'free', step: s.id, on: [w.id] })}
                >
                  <Icon name="x" size={14} />
                </button>
              ) : null}
            </li>
          ))}
          {next.map((w) => (
            <li key={w.id}>
              <small>then</small> {w.title}
            </li>
          ))}
        </ul>
      ) : null}

      {props.may ? (
        done ? (
          <div className="wy-go">
            <button
              type="button"
              className="ask-wait-go"
              disabled={busy}
              onClick={() => onDo('Opening it again', { kind: 'undone', steps: [s.id] })}
            >
              Not done after all
            </button>
          </div>
        ) : (
          <>
            <div className="rd-do">
              <button
                type="button"
                className="rd-done"
                disabled={busy}
                onClick={() => onDo('Marking it done', { kind: 'done', steps: [s.id] })}
              >
                <Icon name="check" size={17} /> Done
              </button>
              {!fixed ? (
                <span className="rd-count" role="group" aria-label="How long it takes">
                  <button
                    type="button"
                    aria-label="A day less"
                    disabled={busy || s.days <= 1}
                    onClick={() => onDo('Working it out again', { kind: 'long', step: s.id, days: s.days - 1 })}
                  >
                    <Icon name="minus" size={16} />
                  </button>
                  <b>{n(s.days, 'day')}</b>
                  <button
                    type="button"
                    aria-label="A day more"
                    disabled={busy || s.days >= 250}
                    onClick={() => onDo('Working it out again', { kind: 'long', step: s.id, days: s.days + 1 })}
                  >
                    <Icon name="plus" size={16} />
                  </button>
                </span>
              ) : null}
            </div>
            {r.used ? (
              <div className="rd-late" role="group" aria-label="Done later">
                <small>Later by</small>
                {(
                  [
                    [1, '1 day'],
                    [3, '3 days'],
                    [5, 'a week'],
                    [10, '2 weeks'],
                  ] as const
                ).map(([by, words]) => (
                  <button
                    key={by}
                    type="button"
                    disabled={busy}
                    onClick={() => onDo('Working it out again', { kind: 'later', step: s.id, by })}
                  >
                    {words}
                  </button>
                ))}
              </div>
            ) : null}
            {s.took !== undefined ? (
              <p className="rd-took">
                <Icon name="clock" size={15} />
                <span>
                  It took {n(s.took.days, 'working day')}{' '}
                  {s.took.times > 1 ? `in the middle of ${s.took.times} times` : `in “${s.took.road}”`}.
                </span>
                <button
                  type="button"
                  className="chat-link"
                  disabled={busy}
                  onClick={() => onDo('Working it out again', { kind: 'long', step: s.id, days: s.took!.days })}
                >
                  Take that
                </button>
              </p>
            ) : null}
            {s.means !== undefined ? (
              <button type="button" className="rd-means" onClick={() => props.see.fill(`${s.title}, for ${r.name}`)}>
                <Icon name="bolt" size={16} />
                {DO[s.means]}
              </button>
            ) : null}
            <div className="rd-links2">
              {(
                [
                  ['who', 'Who'],
                  ['after', 'Waits for'],
                  ['when', 'Day'],
                  ['stuck', 'Stuck'],
                ] as const
              ).map(([k, words]) => (
                <button key={k} type="button" className="chat-link" aria-expanded={more === k} onClick={() => toggle(k)}>
                  {words}
                </button>
              ))}
              <button
                type="button"
                className="chat-link"
                disabled={busy}
                onClick={() => onDo('Leaving it out', { kind: 'drop', steps: [s.id] })}
              >
                Leave out
              </button>
            </div>
            {more === 'who' ? (
              <form
                className="rd-pick"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim() !== '') onDo('Giving it to them', { kind: 'who', steps: [s.id], who: [...s.who, name.trim()] });
                }}
              >
                {r.people.slice(0, 14).map((p) => {
                  const on = s.who.includes(p.name);
                  return (
                    <button
                      key={p.name}
                      type="button"
                      aria-pressed={on}
                      disabled={busy}
                      onClick={() =>
                        onDo('Giving it to them', {
                          kind: 'who',
                          steps: [s.id],
                          who: on ? s.who.filter((x) => x !== p.name) : [...s.who, p.name],
                        })
                      }
                    >
                      {p.name}
                    </button>
                  );
                })}
                <label>
                  <span className="visually-hidden">Somebody else</span>
                  <input value={name} maxLength={60} placeholder="Somebody else" onChange={(e) => setName(e.target.value)} />
                </label>
                {name.trim() !== '' ? (
                  <button type="submit" className="ask-wait-go" disabled={busy}>
                    Add
                  </button>
                ) : null}
              </form>
            ) : null}
            {more === 'after' ? (
              <div className="rd-pick" role="group" aria-label="It waits for">
                {r.steps
                  .filter(
                    (x) =>
                      x.id !== s.id &&
                      !x.off &&
                      x.state !== 'done' &&
                      !s.after.some((l) => l.on === x.id) &&
                      !x.after.some((l) => l.on === s.id),
                  )
                  .slice(0, 24)
                  .map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      disabled={busy}
                      onClick={() => onDo('Working it out again', { kind: 'after', step: s.id, on: [x.id] })}
                    >
                      {x.title}
                    </button>
                  ))}
              </div>
            ) : null}
            {more === 'when' ? (
              <div className="rd-pick">
                <label>
                  Begins on
                  <input
                    type="date"
                    defaultValue={s.from}
                    disabled={busy}
                    onChange={(e) => {
                      if (/^20\d{2}-\d{2}-\d{2}$/.test(e.target.value))
                        onDo('Working it out again', { kind: 'when', step: s.id, from: e.target.value });
                    }}
                  />
                </label>
              </div>
            ) : null}
            {more === 'stuck' ? (
              <form
                className="rd-pick"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim() !== '') onDo('Keeping it', { kind: 'stuck', step: s.id, why: name.trim() });
                }}
              >
                <label>
                  <span className="visually-hidden">What is in the way</span>
                  <input value={name} maxLength={200} placeholder="What is in the way" onChange={(e) => setName(e.target.value)} />
                </label>
                <button type="submit" className="ask-wait-go" disabled={busy || name.trim() === ''}>
                  Keep it
                </button>
              </form>
            ) : null}
          </>
        )
      ) : null}
    </div>
  );
}
