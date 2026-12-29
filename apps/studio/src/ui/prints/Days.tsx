/**
 * ADR 0179 — the days of a paper on one line from today on. Near days have more room than far ones, so that what comes next can be told apart; a day that is this
 * business's to keep is full, one that only happens is empty, and the last day to say that one wants out has a shape of its own. A tap says what it is and how it
 * was counted.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FlagWire, PrintWire } from '../../platform/wire-prints';
import { Icon } from '../icons';
import { FLAG_NAME } from './parts';

const no = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const shortDay = (d: string, today: string): string => {
  const y = d.slice(0, 4) === today.slice(0, 4) || no(d) - no(today) < 180 ? '' : ` ’${d.slice(2, 4)}`;
  return `${Number(d.slice(8))} ${MON[Number(d.slice(5, 7)) - 1]!}${y}`;
};
const GAP = 27;
/** How much room a day takes when it is written out: "31 Oct ’27" is longer than "8 Jan". */
const roomOf = (s: string): number => 12 + s.length * 6.4;
export interface Pin {
  readonly flag: FlagWire;
  readonly i: number;
  readonly x: number;
  /** Where its day is written: over the line, under it, or nowhere when there is no room. */
  readonly row: 'up' | 'down' | 'none';
}
/** Where each pin stands on a line of a certain width: in order, never on one another, near days wider apart. */
export function pinsOn(flags: readonly FlagWire[], today: string, width: number): readonly Pin[] {
  const l = flags.map((flag, i) => ({ flag, i, d: no(flag.day) - no(today) }));
  const most = Math.max(30, ...l.map((x) => x.d));
  const past = l.some((x) => x.d < 0);
  const from = past ? 64 : 34;
  const to = width - 26;
  const scale = (d: number): number => (d < 0 ? 18 : from + ((to - from) * Math.log1p(d / 12)) / Math.log1p(most / 12));
  const xs = l.map((x) => scale(x.d));
  for (let k = 1; k < xs.length; k++) xs[k] = Math.max(xs[k]!, xs[k - 1]! + GAP);
  // too many at the far end: they push the ones before them back
  if (xs.length > 0 && xs.at(-1)! > to) {
    xs[xs.length - 1] = to;
    for (let k = xs.length - 2; k >= 0; k--) xs[k] = Math.min(xs[k]!, xs[k + 1]! - GAP);
  }
  const last = { up: -40, down: past ? 66 : 34 };
  return l.map((x, k) => {
    const half = roomOf(shortDay(x.flag.day, today)) / 2;
    // `today` stands under the line at its beginning
    const row = xs[k]! - half >= last.up ? 'up' : xs[k]! - half >= last.down ? 'down' : 'none';
    if (row !== 'none') last[row] = xs[k]! + half;
    return { flag: x.flag, i: x.i, x: Math.round(xs[k]!), row };
  });
}
/** What is left to look at: days gone by only where something was to be done and is not. */
export const shownDays = (p: Pick<PrintWire, 'flags'>): readonly FlagWire[] =>
  p.flags.filter((f) => !f.past || (f.kind === 'do' && !f.done)).slice(0, 14);

export function Days(props: {
  print: PrintWire;
  may: boolean;
  busy: boolean;
  onDone: (point: string, on: boolean) => void;
  onLook: (point: string) => void;
  onStart: (day: string) => void;
}) {
  const { print: p } = props;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(330);
  useEffect(() => {
    const el = box.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const see = new ResizeObserver(([e]) => (e === undefined || e.contentRect.width < 200 ? undefined : setWidth(e.contentRect.width)));
    see.observe(el);
    return () => see.disconnect();
  }, []);
  const flags = useMemo(() => shownDays(p), [p]);
  const pins = useMemo(() => pinsOn(flags, p.today, width), [flags, p.today, width]);
  const next = flags.findIndex((f) => (f.kind === 'do' || f.kind === 'tell') && !f.done);
  const [at, setAt] = useState<string | undefined>();
  const keyOf = (f: FlagWire): string => `${f.day}-${f.kind}-${f.point ?? ''}`;
  // the list under it says what the next thing is; only a day that stands in no list speaks up by itself
  const f = flags.find((x) => keyOf(x) === at) ?? (at === undefined && flags[next]?.kind === 'tell' ? flags[next] : undefined);
  const [moving, setMoving] = useState(false);
  const [day, setDay] = useState('');
  if (flags.length === 0 && p.ask === undefined) return null;
  const yours = f !== undefined && (f.kind === 'do' || f.kind === 'tell');
  const kinds = new Set(flags.map((x) => (x.kind === 'tell' ? 'tell' : x.kind === 'do' ? 'do' : 'other')));
  return (
    <section className="pr-days" aria-label="Its days">
      {pins.length > 0 ? (
        <div ref={box} className="pr-line" role="group" aria-label="From today on">
          <span className="pr-now" style={{ left: pins.some((x) => x.flag.past) ? 40 : 6 }}>
            today
          </span>
          {pins.map((x) => {
            const on = f !== undefined && keyOf(x.flag) === keyOf(f);
            return (
              <button
                key={keyOf(x.flag)}
                type="button"
                className="pr-pin"
                style={{ left: x.x }}
                data-kind={x.flag.kind}
                data-row={on && x.row === 'none' ? 'up' : x.row}
                data-done={x.flag.done}
                data-late={x.flag.past && !x.flag.done}
                data-next={x.i === next}
                aria-pressed={on}
                aria-label={`${x.flag.words}, ${FLAG_NAME[x.flag.kind].toLowerCase()}: ${x.flag.what}`}
                onClick={() => setAt(on ? '' : keyOf(x.flag))}
              >
                <i aria-hidden="true" />
                <span aria-hidden="true">{shortDay(x.flag.day, p.today)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {kinds.size > 1 ? (
        <p className="pr-key" aria-hidden="true">
          {kinds.has('do') ? (
            <span data-kind="do">
              <i /> yours
            </span>
          ) : null}
          {kinds.has('tell') ? (
            <span data-kind="tell">
              <i /> last day to say so
            </span>
          ) : null}
          {kinds.has('other') ? (
            <span data-kind="day">
              <i /> happens
            </span>
          ) : null}
        </p>
      ) : null}
      {f !== undefined ? (
        <div className="pr-day" data-kind={f.kind} data-late={f.past && !f.done}>
          <p>
            <b>{f.words}</b>
            <small>{f.away}</small>
          </p>
          <p>{f.what}</p>
          {f.how !== undefined ? (
            <small className="pr-how">
              <Icon name="clock" size={14} />
              {f.how}
            </small>
          ) : null}
          <div>
            {yours && props.may ? (
              <button
                type="button"
                className="pr-tick"
                disabled={props.busy}
                aria-pressed={f.done}
                onClick={() => props.onDone(f.point ?? 'tell', !f.done)}
              >
                <Icon name="check" size={16} />
                {f.done ? 'Done' : 'Tick it off'}
              </button>
            ) : null}
            {f.point !== undefined ? (
              <button type="button" className="chat-link" onClick={() => props.onLook(f.point!)}>
                Where it says so
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {p.ask !== undefined && props.may ? (
        moving ? (
          <form
            className="pr-start"
            onSubmit={(e) => {
              e.preventDefault();
              if (day !== '') props.onStart(day);
              setMoving(false);
            }}
          >
            <label>
              It starts on
              <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            </label>
            <button type="submit" className="ask-wait-go" disabled={props.busy || day === ''}>
              Count from there
            </button>
          </form>
        ) : (
          <p className="pr-ask">
            <Icon name="warn" size={16} />
            <span>{p.ask}</span>
            <button
              type="button"
              className="chat-link"
              onClick={() => {
                setDay(p.start?.day ?? p.day ?? '');
                setMoving(true);
              }}
            >
              Say the day
            </button>
          </p>
        )
      ) : null}
    </section>
  );
}
