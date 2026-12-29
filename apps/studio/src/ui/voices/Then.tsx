/** ADR 0182 — then and now as ten people: how many of ten were not happy, and how many are. And the months, each as tall as many spoke in it. */
import type { CountWire, MonthWire, MovedWire, ShiftWire } from '../../platform/wire-voices';
import { Icon } from '../icons';
import { Figure } from './Crowd';

export const tenOf = (c: CountWire): number =>
  c.of === 0 ? 0 : c.people > 0 && c.people / c.of < 0.05 ? 1 : Math.round((c.people / c.of) * 10);
export const MOVED_SAY: Readonly<Record<MovedWire, string>> = {
  fewer: 'Better',
  more: 'Worse',
  same: 'About the same',
  unsure: 'Could be chance',
};
function Ten(props: { count: CountWire; words: string }) {
  const n = tenOf(props.count);
  return (
    <div className="vc-ten" role="img" aria-label={`${props.words}: ${props.count.people} of ${props.count.of} not happy`}>
      <small>{props.words}</small>
      <svg viewBox="0 0 150 16" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <Figure key={i} tone={i < n ? 'bad' : 'plain'} x={8 + i * 15} y={8} />
        ))}
      </svg>
      <span>
        <b>{props.count.people}</b> of {props.count.of}
      </span>
    </div>
  );
}
export function Shifted(props: { name: string; shift: ShiftWire; before: string; now: string; marks?: readonly [number, number] | undefined; note?: string | undefined }) {
  return (
    <div className="vc-then" data-moved={props.shift.moved}>
      <p>
        <b>{props.name}</b>
        <i data-moved={props.shift.moved}>
          {props.shift.moved === 'fewer' || props.shift.moved === 'more' ? <Icon name="chevron" size={13} /> : null}
          {MOVED_SAY[props.shift.moved]}
        </i>
      </p>
      {props.note !== undefined ? <small className="wy-soft">{props.note}</small> : null}
      <Ten count={props.shift.before} words={props.before} />
      <Ten count={props.shift.now} words={props.now} />
      {props.marks !== undefined ? (
        <small className="wy-soft">
          Marks: {props.marks[0]} of 5, then {props.marks[1]}
        </small>
      ) : null}
    </div>
  );
} // prettier-ignore
/** One column for each month: those who were not happy stand at the bottom of it. */
export function Months(props: { months: readonly MonthWire[]; at: string | undefined; onAt: (key: string | undefined) => void }) {
  const most = Math.max(1, ...props.months.map((m) => m.people));
  return (
    <div className="vc-months" role="group" aria-label="Month by month">
      {props.months.map((m) => (
        <button
          key={m.key}
          type="button"
          aria-pressed={props.at === m.key}
          aria-label={`${m.words}: ${m.people} people, ${m.unhappy} not happy`}
          onClick={() => props.onAt(props.at === m.key ? undefined : m.key)}
        >
          <span style={{ height: `${Math.max(6, (m.people / most) * 64)}px` }}>
            <i style={{ height: `${(m.unhappy / Math.max(1, m.people)) * 100}%` }} />
          </span>
          <small>{m.words}</small>
        </button>
      ))}
    </div>
  );
}
