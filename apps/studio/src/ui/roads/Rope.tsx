/**
 * ADR 0152 — the time that is left, as a rope from today to the flag. It hangs loose while there are days to spare, is pulled tight when there
 * are none, and runs on past the flag when the plan is late. Its knots are the steps the day hangs on.
 */
import { useCallback, useRef, useState } from 'react';
import type { RoadWire } from '../../platform/wire-roads';
import { dayShort, n } from '../placing/parts';

const DAY = 86_400_000;
export const at = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY;
/** How wide it is drawn, followed as the screen changes. */
export function useWidth(): readonly [(el: HTMLElement | null) => void, number] {
  const [w, setW] = useState(340);
  const ro = useRef<ResizeObserver | undefined>(undefined);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    if (el === null || typeof ResizeObserver === 'undefined') return;
    ro.current = new ResizeObserver(() => setW(Math.max(200, Math.round(el.clientWidth))));
    ro.current.observe(el);
  }, []);
  return [ref, w];
}
/** A day, with its year where that is another one. */
export const dayIn = (d: string, today: string): string =>
  `${dayShort(d)}${d.slice(0, 4) === today.slice(0, 4) || at(d) - at(today) < 300 ? '' : ` ${d.slice(0, 4)}`}`;
export const spareWords = (k: number): string =>
  k > 0 ? `${n(k, 'working day')} to spare` : k === 0 ? 'No day to spare' : `${n(-k, 'working day')} too late`;
/** Everything is done: nothing is left that could be late. */
export const over = (r: Pick<RoadWire, 'count'>): boolean => r.count.of > 0 && r.count.done === r.count.of;
export const mood = (r: Pick<RoadWire, 'spare' | 'day'>): 'loose' | 'tight' | 'late' | 'none' =>
  r.day === undefined ? 'none' : r.spare < 0 ? 'late' : r.spare < 3 ? 'tight' : 'loose';

export function Rope(props: { r: RoadWire; lit?: string | undefined; onStep?: (id: string) => void }) {
  const { r } = props;
  const [ref, w] = useWidth();
  const h = 118;
  const top = 34;
  const [left, right] = [14, w - 16];
  const from = at(r.today);
  const goal = r.day === undefined ? undefined : at(r.day);
  const end = at(r.finish);
  const till = Math.max(goal ?? end, end, from + 1);
  const x = (d: number) => left + ((Math.min(Math.max(d, from), till) - from) / (till - from)) * (right - left);
  const all = over(r);
  const m = all ? 'loose' : mood(r);
  const flag = x(goal ?? end);
  // where it is late the rope is a straight line to where it would end; else it hangs between the hand and the flag
  const to = m === 'late' ? x(end) : flag;
  const sag = all || m === 'late' || m === 'none' ? 0 : Math.min(42, r.spare === 0 ? 0 : 8 + r.spare * 2.6);
  const y = (px: number) => {
    const t = to === left ? 0 : Math.min(1, Math.max(0, (px - left) / (to - left)));
    return top + 4 * sag * t * (1 - t);
  };
  const knots = r.string
    .flatMap((id) => {
      const s = r.steps.find((y0) => y0.id === id);
      return s === undefined || s.state === 'done' || s.off ? [] : [s];
    })
    .slice(0, 24);
  const words = all
    ? `All done${r.day !== undefined && r.spare > 0 ? `, ${n(r.spare, 'working day')} before the day` : ''}`
    : r.day === undefined
      ? `All done on ${dayShort(r.finish)}, as it stands`
      : r.ready
        ? 'Ready for the day'
        : spareWords(r.spare);
  return (
    <figure className="rd-rope" data-mood={m} ref={ref}>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        height={h}
        role="img"
        aria-label={`From today to ${r.day !== undefined ? dayShort(r.day) : 'the end'}: ${words}`}
      >
        <path className="rd-ground" d={`M${left} ${h - 20}H${right}`} />
        <path className="rd-post" d={`M${left} ${top}V${h - 20}`} />
        <path className="rd-post" d={`M${flag} ${top - 26}V${h - 20}`} />
        {goal !== undefined ? (
          <path className="rd-flag" d={flag > w - 40 ? `M${flag} ${top - 26}h-22l6 7-6 7h22z` : `M${flag} ${top - 26}h22l-6 7 6 7h-22z`} />
        ) : null}
        <path className="rd-line" d={`M${left} ${top}Q${(left + to) / 2} ${top + 2 * sag} ${to} ${top}`} />
        {m === 'late' ? <path className="rd-over" d={`M${flag} ${top}H${to}`} /> : null}
        {knots.map((s) => (
          <circle
            key={s.id}
            className="rd-knot"
            data-lit={props.lit === s.id}
            data-over={goal !== undefined && at(s.to) > goal}
            cx={x(at(s.to))}
            cy={y(x(at(s.to)))}
            r={props.lit === s.id ? 6 : 4}
          />
        ))}
        <circle className="rd-hand" cx={all ? flag : left} cy={top} r="6" />
        {m === 'late' ? <circle className="rd-end" cx={to} cy={top} r="6" /> : null}
        <text className="rd-word" x={left - 6} y={h - 2}>
          Today
        </text>
        <text
          className="rd-word"
          x={Math.min(flag, w - (r.day !== undefined && dayIn(r.day, r.today).length > 11 ? 54 : 36))}
          y={h - 2}
          textAnchor="middle"
          visibility={flag < left + 90 ? 'hidden' : 'visible'}
        >
          {r.day !== undefined ? dayIn(r.day, r.today) : 'No day yet'}
        </text>
      </svg>
      <figcaption>{words}</figcaption>
    </figure>
  );
}
/** The rope as small as a word: for Home and the list of what is going on. */
export function MiniRope(props: { spare: number; day?: string | undefined }) {
  const m = mood(props);
  const sag = m === 'late' || m === 'none' ? 0 : Math.min(20, props.spare === 0 ? 0 : 3 + props.spare);
  const to = m === 'late' ? 45 : 36;
  return (
    <svg className="rd-mini" data-mood={m} width="48" height="30" viewBox="0 0 48 30" aria-hidden="true">
      <path className="rd-post" d="M36 3V27" />
      <path className="rd-flag" d={m === 'late' ? 'M36 3h-9l2.5 3L27 9h9z' : 'M36 3h9l-2.5 3L45 9h-9z'} />
      <path className="rd-line" d={`M4 12Q${(4 + to) / 2} ${12 + 2 * Math.min(sag, 7)} ${to} 12`} />
      <circle className="rd-hand" cx="4" cy="12" r="3" />
    </svg>
  );
}
