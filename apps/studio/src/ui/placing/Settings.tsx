/** ADR 0149 — the days, times and numbers of a plan, to be changed by a tap: each is worked out again at once. */
import { useState } from 'react';
import type { PartWire, PlacingWire } from '../../platform/wire-placing';
import { Icon } from '../icons';
import { clock, minutes } from './parts';

const DAYS = [
  [1, 'Mon'],
  [2, 'Tue'],
  [3, 'Wed'],
  [4, 'Thu'],
  [5, 'Fri'],
  [6, 'Sat'],
  [0, 'Sun'],
] as const;

function Step(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  by?: number;
  busy: boolean;
  unit?: string;
  onSet: (n: number) => void;
}) {
  const by = props.by ?? 1;
  return (
    <div className="pb-step">
      <span>{props.label}</span>
      <span className="wj-stepper">
        <button
          type="button"
          aria-label={`${props.label}: fewer`}
          disabled={props.busy || props.value - by < props.min}
          onClick={() => props.onSet(props.value - by)}
        >
          <Icon name="minus" size={16} />
        </button>
        <b>
          {props.value}
          {props.unit !== undefined ? ` ${props.unit}` : ''}
        </b>
        <button
          type="button"
          aria-label={`${props.label}: more`}
          disabled={props.busy || props.value + by > props.max}
          onClick={() => props.onSet(props.value + by)}
        >
          <Icon name="plus" size={16} />
        </button>
      </span>
    </div>
  );
}

export function Settings(props: {
  p: PlacingWire;
  busy: boolean;
  onSet: (set: Readonly<Record<string, unknown>>) => void;
  onClose: () => void;
}) {
  const { p, busy, onSet } = props;
  const s = p.spec;
  const [name, setName] = useState(s.name);
  const parts: readonly PartWire[] = s.parts ?? [];
  const days = s.days ?? DAYS.map(([d]) => d);
  const part = (i: number, x: Partial<PartWire>) => onSet({ parts: parts.map((y, k) => (k === i ? { ...y, ...x } : y)) });
  const word = (s.word ?? 'Group').toLowerCase();
  const named = (s['places'] as { names?: unknown; about?: unknown } | undefined) !== undefined;
  return (
    <section className="pb-set" aria-label="Days and numbers">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() !== '' && name.trim() !== s.name) onSet({ name: name.trim() });
        }}
      >
        <label>
          <span>What it is called</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        {name.trim() !== '' && name.trim() !== s.name ? (
          <button type="submit" className="ask-wait-go" disabled={busy}>
            Keep it
          </button>
        ) : null}
      </form>

      {p.kind === 'shifts' ? (
        <>
          {parts.map((x, i) => (
            <div key={i} className="pb-part-set">
              <Step label={x.name ?? 'People a day'} value={x.need} min={0} max={40} busy={busy} onSet={(need) => part(i, { need })} />
              {x.from !== undefined && x.to !== undefined ? (
                <span className="pb-times">
                  <input
                    type="time"
                    aria-label={`${x.name ?? 'It'} begins`}
                    defaultValue={clock(x.from)}
                    disabled={busy}
                    onBlur={(e) =>
                      e.target.value !== '' && minutes(e.target.value) !== x.from ? part(i, { from: minutes(e.target.value) }) : undefined
                    }
                  />
                  <input
                    type="time"
                    aria-label={`${x.name ?? 'It'} ends`}
                    defaultValue={clock(x.to)}
                    disabled={busy}
                    onBlur={(e) =>
                      e.target.value !== '' && minutes(e.target.value) !== x.to! % 1440
                        ? part(i, { to: minutes(e.target.value) })
                        : undefined
                    }
                  />
                </span>
              ) : (
                <button
                  type="button"
                  className="chat-link"
                  disabled={busy}
                  onClick={() => part(i, { from: 540 + i * 240, to: 1020 + i * 240 })}
                >
                  Add times
                </button>
              )}
              {parts.length > 1 ? (
                <button
                  type="button"
                  className="chat-link"
                  aria-label={`Take out ${x.name ?? 'this part'}`}
                  disabled={busy}
                  onClick={() => onSet({ parts: parts.filter((_y, k) => k !== i) })}
                >
                  Take out
                </button>
              ) : null}
            </div>
          ))}
          {parts.length < 4 ? (
            <button
              type="button"
              className="chat-link"
              disabled={busy}
              onClick={() =>
                onSet({
                  parts:
                    parts.length === 1 && parts[0]!.name === undefined
                      ? [
                          { ...parts[0]!, name: 'Early' },
                          { name: 'Late', need: parts[0]!.need },
                        ]
                      : [...parts, { name: `Shift ${parts.length + 1}`, need: 1 }],
                })
              }
            >
              One more part of the day
            </button>
          ) : null}
        </>
      ) : null}
      {p.kind === 'shifts' || (p.kind === 'slots' && s.from !== s.to) ? (
        <div className="pb-days" role="group" aria-label="Which days">
          {DAYS.map(([d, w]) => (
            <button
              key={d}
              type="button"
              aria-pressed={days.includes(d)}
              disabled={busy || (days.length === 1 && days.includes(d))}
              onClick={() => onSet({ days: days.includes(d) ? days.filter((x) => x !== d) : [...days, d] })}
            >
              {w}
            </button>
          ))}
        </div>
      ) : null}
      {s.from !== undefined ? (
        <div className="pb-dates">
          <label>
            <span>From</span>
            <input
              type="date"
              defaultValue={s.from}
              disabled={busy}
              onBlur={(e) =>
                /^\d{4}-/.test(e.target.value) && e.target.value !== s.from
                  ? onSet({ from: e.target.value, ...(s.to !== undefined && s.to < e.target.value ? { to: e.target.value } : {}) })
                  : undefined
              }
            />
          </label>
          {p.kind !== 'turns' || s.times === undefined ? (
            <label>
              <span>To</span>
              <input
                type="date"
                defaultValue={s.to ?? s.from}
                min={s.from}
                disabled={busy}
                onBlur={(e) => (/^\d{4}-/.test(e.target.value) && e.target.value !== s.to ? onSet({ to: e.target.value }) : undefined)}
              />
            </label>
          ) : null}
        </div>
      ) : null}
      {p.kind === 'groups' && !named ? (
        <>
          <Step
            label={`${s.word ?? 'Group'}s`}
            value={p.places.length}
            min={1}
            max={100}
            busy={busy}
            onSet={(count) => onSet({ count, size: Math.max(s.size ?? 1, Math.ceil(p.folk.length / count)) })}
          />
          <Step
            label={`At most in one ${word}`}
            value={Math.max(1, ...p.places.map((x) => x.max))}
            min={1}
            max={60}
            busy={busy}
            onSet={(size) => onSet({ size, count: Math.max(1, Math.ceil(p.folk.length / size)) })}
          />
        </>
      ) : null}
      {p.kind === 'slots' ? (
        <>
          <Step label="Each" value={s.minutes ?? 30} min={5} max={240} by={5} unit="min" busy={busy} onSet={(x) => onSet({ minutes: x })} />
          <span className="pb-times">
            <input
              type="time"
              aria-label="Begins"
              defaultValue={clock(s.start ?? 540)}
              disabled={busy}
              onBlur={(e) =>
                e.target.value !== '' && minutes(e.target.value) !== s.start ? onSet({ start: minutes(e.target.value) }) : undefined
              }
            />
            <input
              type="time"
              aria-label="Ends"
              defaultValue={clock(s.end ?? 1020)}
              disabled={busy}
              onBlur={(e) =>
                e.target.value !== '' && minutes(e.target.value) !== s.end ? onSet({ end: minutes(e.target.value) }) : undefined
              }
            />
          </span>
        </>
      ) : null}
      {p.kind === 'turns' ? (
        <>
          <Step label="At a time" value={parts[0]?.need ?? 1} min={1} max={10} busy={busy} onSet={(need) => onSet({ parts: [{ need }] })} />
          {s.times !== undefined ? (
            <Step label="Turns" value={s.times} min={1} max={60} busy={busy} onSet={(times) => onSet({ times })} />
          ) : null}
        </>
      ) : null}
      <button type="button" className="chat-link" onClick={props.onClose}>
        Done
      </button>
    </section>
  );
}
