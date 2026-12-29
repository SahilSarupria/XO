/** ADR 0175 — the small drawings of a tracker: stations with a dot for each line, and what kind of thing is noted. */
import type { ReactNode } from 'react';
import type { FieldKindWire, LineStandWire, StageWire } from '../../platform/wire-tracks';

const ART: Readonly<Record<FieldKindWire, ReactNode>> = {
  text: <path d="M5 7h14M5 12h14M5 17h8" />,
  person: (
    <>
      <circle cx="12" cy="8.5" r="3.6" />
      <path d="M5 19.500c.8-3.800 3.500-5.600 7-5.600s6.200 1.800 7 5.600" />
    </>
  ),
  number: <path d="M9 5L7.500 19M16.500 5L15 19M5 9.500h15M4 14.500h15" />,
  date: (
    <>
      <rect x="4" y="5.500" width="16" height="14.500" rx="3" />
      <path d="M4 10h16M8.500 3.500v4M15.500 3.500v4" />
    </>
  ),
  choice: (
    <>
      <circle cx="6" cy="7" r="2" className="tk-full" />
      <circle cx="6" cy="12.5" r="2" />
      <circle cx="6" cy="18" r="2" />
      <path d="M11 7h8M11 12.500h8M11 18h8" />
    </>
  ),
  yes_no: <path d="M3.500 12.500l2.600 2.600 4.400-5M14.500 9.700l5 5m0-5l-5 5" />,
  contact: (
    <>
      <rect x="3.5" y="6" width="17" height="12.500" rx="2.500" />
      <path d="M4 7.500l8 6 8-6" />
    </>
  ),
};
export const FieldSign = (props: { kind: FieldKindWire; size?: number }) => (
  <svg className="tk-sign" width={props.size ?? 20} height={props.size ?? 20} viewBox="0 0 24 24" aria-hidden="true">
    {ART[props.kind]}
  </svg>
);
const MOST = 15;
/** A dot for each line, those that need somebody first; and how many more there are. */
export function LineDots(props: { stands: readonly LineStandWire[]; of: number }) {
  const l = props.stands.slice(0, props.of > MOST ? MOST - 1 : MOST);
  const more = props.of - l.length;
  return (
    <span className="tk-dots" aria-hidden="true">
      {l.map((s, i) => (
        <i key={i} data-stand={s} />
      ))}
      {more > 0 ? <small>+{more}</small> : null}
    </span>
  );
}
/** How many are where, small: a bar with a part for each stage, for lists of trackers. */
export function MiniTrack(props: { stages: readonly Pick<StageWire, 'count' | 'late' | 'end' | 'fell'>[] }) {
  const l = props.stages.slice(0, 5);
  const most = Math.max(1, ...l.map((s) => s.count));
  const w = l.length === 0 ? 10 : Math.min(10, (44 - (l.length - 1) * 3) / l.length);
  return (
    <svg className="tk-mini" width="48" height="36" viewBox="0 0 48 36" aria-hidden="true">
      {l.length === 0
        ? [0, 1, 2].map((i) => <rect key={i} x="4" y={5 + i * 10} width={i === 2 ? 24 : 40} height="6.500" rx="3.200" data-on="true" />)
        : l.map((s, i) => {
            const h = l.every((x) => x.count === 0) ? 14 + i * 4 : s.count === 0 ? 5 : 8 + (s.count / most) * 22;
            return (
              <rect
                key={i}
                x={3 + i * (w + 3)}
                y={33 - h}
                width={w}
                height={h}
                rx="3"
                data-on={s.count > 0}
                data-end={s.end}
                data-fell={s.fell === true}
                data-late={s.late > 0}
              />
            );
          })}
    </svg>
  );
}
