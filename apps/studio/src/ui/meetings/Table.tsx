/**
 * ADR 0167 — a meeting you can see: everybody sits around the table with what they said they would do in front of them, and what nobody has taken lies in the
 * middle. A tap on somebody shows what is theirs; a tap on the middle gives it to somebody.
 */
import type { AgreedItemWire, SeatWire } from '../../platform/wire-meetings';
import { Disc, initials, n } from '../placing/parts';

const [W, CX] = [400, 200];
/** With many around it the table is longer, so that no name lies under the next one. */
const shapeOf = (seats: number) =>
  seats > 6 ? { H: 412, CY: 202, seat: 158, top: 124, sheet: 94 } : { H: 324, CY: 158, seat: 116, top: 84, sheet: 57 };
const MOST = 10;
type Sheet = 'open' | 'late' | 'done';
const first = (p: SeatWire): string =>
  p.you
    ? 'You'
    : p.name === 'me'
      ? 'Notes by'
      : p.name.split(/\s+/).length > 1 && /^(?:Dr|Mr|Mrs|Ms|Prof)\.?$/.test(p.name.split(/\s+/)[0]!)
        ? p.name
        : p.name.split(/\s+/)[0]!;
export const seatName = first;
const lettersOf = (p: SeatWire): string => (p.name === 'me' ? '★' : initials(p.name));
/** What lies in front of somebody, one sheet for each thing; the ones that are done have a tick. */
function Sheets(props: { x: number; y: number; angle: number; sheets: readonly Sheet[]; lit: boolean }) {
  const all = props.sheets.slice(0, 5);
  const turn = (props.angle * 180) / Math.PI + 90;
  const turned = turn > 90 && turn < 270 ? turn + 180 : turn;
  return (
    <g transform={`translate(${props.x} ${props.y}) rotate(${turned})`} className="mt-sheets" data-lit={props.lit}>
      {all.map((s, i) => {
        const at = (i - (all.length - 1) / 2) * 18;
        return (
          <g
            key={i}
            transform={`translate(${at} ${Math.abs(i - (all.length - 1) / 2) * 1.5}) rotate(${(i - (all.length - 1) / 2) * 5})`}
            className="mt-sheet"
            data-is={s}
          >
            <rect x="-7.5" y="-10" width="15" height="20" rx="2.5" />
            {/* the tick stands upright, whichever way the sheet lies */}
            {s === 'done' ? <path transform={`rotate(${-turned})`} d="M-3.8 0.6l2.8 3 5-6.4" /> : <path d="M-4 -4h8M-4 0h8M-4 4h4.5" />}
          </g>
        );
      })}
    </g>
  );
}
export function Table(props: {
  people: readonly SeatWire[];
  items: readonly AgreedItemWire[];
  /** Whoever is looked at; '' is the middle. */
  at: string | undefined;
  onAt: (name: string | undefined) => void;
}) {
  const { people, items, at, onAt } = props;
  const tasks = items.filter((x) => x.kind === 'task' && x.ask === undefined && x.now === undefined);
  const nobody = tasks.filter((x) => x.who.length === 0 && x.stand !== 'done');
  const seats = people.slice(0, MOST);
  const done = tasks.filter((x) => x.stand === 'done').length;
  const { H, CY, seat, top, sheet } = shapeOf(seats.length);
  const sheetsOf = (p: SeatWire): Sheet[] => [
    ...Array.from({ length: p.late }, () => 'late' as const),
    ...Array.from({ length: Math.max(0, p.open - p.late) }, () => 'open' as const),
    ...Array.from({ length: p.done }, () => 'done' as const),
  ];
  const place = (i: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(seats.length, 1);
    return { a, x: CX + 160 * Math.cos(a), y: CY + seat * Math.sin(a), sx: CX + 90 * Math.cos(a), sy: CY + sheet * Math.sin(a) };
  };
  return (
    <div className="mt-table" data-many={seats.length > 6} role="group" aria-label="Around the table">
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <ellipse className="mt-top-under" cx={CX} cy={CY + 7} rx="122" ry={top} />
        <ellipse className="mt-top" cx={CX} cy={CY} rx="122" ry={top} />
        {seats.map((p, i) => {
          const s = place(i);
          return <Sheets key={p.name} x={s.sx} y={s.sy} angle={s.a} sheets={sheetsOf(p)} lit={at === p.name} />;
        })}
      </svg>
      {seats.map((p, i) => {
        const s = place(i);
        const words = `${first(p)}: ${p.open === 0 ? (p.done > 0 ? 'all done' : 'nothing to do') : `${p.open} to do${p.late > 0 ? `, ${p.late} late` : ''}`}`;
        return (
          <button
            key={p.name}
            type="button"
            className="mt-seat"
            style={{ left: `${(s.x / W) * 100}%`, top: `${(s.y / H) * 100}%` }}
            aria-pressed={at === p.name}
            aria-label={words}
            data-late={p.late > 0}
            data-up={s.y < CY - 60}
            onClick={() => onAt(at === p.name ? undefined : p.name)}
          >
            <Disc text={lettersOf(p)} mark={at === p.name ? 'on' : undefined} size={42} />
            <small>{first(p)}</small>
          </button>
        );
      })}
      {nobody.length > 0 ? (
        <button
          type="button"
          className="mt-pile"
          aria-pressed={at === ''}
          aria-label={`${n(nobody.length, 'thing')} with nobody yet`}
          onClick={() => onAt(at === '' ? undefined : '')}
        >
          <span aria-hidden="true">
            <i />
            <i />
            <b>{nobody.length}</b>
          </span>
          <small>{at === '' ? 'Who does it?' : 'nobody yet'}</small>
        </button>
      ) : tasks.length > 0 ? (
        <p className="mt-mid">
          <b>{done === tasks.length ? '✓' : done > 0 ? `${done}/${tasks.length}` : tasks.length}</b>
          <small>{done === tasks.length ? 'all done' : done > 0 ? 'done' : 'to do'}</small>
        </p>
      ) : (
        <p className="mt-mid">
          <small>Nothing to do</small>
        </p>
      )}
    </div>
  );
}
/** The same small, where a meeting stands among other things. */
export const MiniTable = (props: { open: number; late: number; done: number }) => {
  const all = Math.min(6, Math.max(2, props.open + props.done));
  return (
    <svg className="mt-mini" width="46" height="40" viewBox="0 0 46 40" aria-hidden="true">
      <ellipse cx="23" cy="20" rx="12.5" ry="8.5" />
      {Array.from({ length: all }, (_x, i) => {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / all;
        return (
          <circle
            key={i}
            cx={23 + 18.5 * Math.cos(a)}
            cy={20 + 14.5 * Math.sin(a)}
            r="3.6"
            data-is={i < props.late ? 'late' : i < props.open ? 'open' : props.done > 0 ? 'done' : 'open'}
          />
        );
      })}
    </svg>
  );
};
