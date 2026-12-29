/** ADR 0171 — the small drawings of a routine: what a step is answered with, how a day came out, where a reading should be. */
import type { ReactNode } from 'react';
import type { StandWire, StepKindWire, StepWire } from '../../platform/wire-routines';

const ART: Readonly<Record<StepKindWire, ReactNode>> = {
  tick: <path d="M5 12.8l4.4 4.4L19 7.4" />,
  number: (
    <>
      <path d="M4 16.5a8 8 0 0 1 16 0" />
      <path d="M12 16.5l3.6-5.2" />
      <circle cx="12" cy="16.5" r="1.4" className="ro-full" />
    </>
  ),
  photo: (
    <>
      <path d="M4 8.5h3.4L9 6.3h6l1.6 2.2H20a1 1 0 0 1 1 1v8.2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.500a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13.3" r="3.2" />
    </>
  ),
  choice: (
    <>
      <circle cx="6" cy="7" r="2" className="ro-full" />
      <circle cx="6" cy="12.5" r="2" />
      <circle cx="6" cy="18" r="2" />
      <path d="M11 7h8M11 12.500h8M11 18h8" />
    </>
  ),
  yes_no: (
    <>
      <path d="M3.5 12.500l2.6 2.6 4.4-5" />
      <path d="M14.5 9.700l5 5m0-5l-5 5" />
    </>
  ),
  words: <path d="M4 5.500h16v10.500h-8.500L7.5 19.500V16H4zM8 9.200h8M8 12.300h5" />,
};
export const KIND: Readonly<Record<StepKindWire, string>> = {
  tick: 'A tick',
  number: 'A number',
  photo: 'A photo',
  choice: 'A choice',
  yes_no: 'Yes or no',
  words: 'Words',
};
export const KINDS: readonly StepKindWire[] = ['tick', 'number', 'photo', 'yes_no', 'words'];
export const KindSign = (props: { kind: StepKindWire; size?: number }) => (
  <svg className="ro-kind" width={props.size ?? 24} height={props.size ?? 24} viewBox="0 0 24 24" aria-hidden="true">
    {ART[props.kind]}
  </svg>
);
export const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** A day as a tile: filled where it was done, with a mark where something was odd, half where it was begun, a dash where nobody came. */
export function StandTile(props: { stand: StandWire; size?: number; now?: boolean }) {
  const s = props.stand;
  return (
    <svg
      className="ro-tile"
      data-stand={s}
      data-now={props.now}
      width={props.size ?? 30}
      height={props.size ?? 30}
      viewBox="0 0 30 30"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="26" height="26" rx="8" />
      {s === 'done' ? (
        <path d="M9 15.600l4.2 4.2 8-9" />
      ) : s === 'odd' ? (
        <path d="M15 8.500v8M15 21.200v.1" />
      ) : s === 'missed' ? (
        <path d="M10.5 15h9" />
      ) : s === 'part' ? (
        <path className="ro-half" d="M2 15h26v5a8 8 0 0 1-8 8H10a8 8 0 0 1-8-8z" />
      ) : null}
    </svg>
  );
}
/** How the last days went, in a row: for the lists on Home. */
export function MiniWall(props: { cells: readonly StandWire[]; kept: boolean; done: number; of: number }) {
  const cells = props.cells.filter((c) => c !== 'ahead' && c !== 'before');
  if (!props.kept || cells.length < 2) {
    const n = Math.max(1, Math.min(12, props.of));
    const on = props.of === 0 ? 0 : Math.round((props.done / props.of) * n);
    return (
      <svg className="ro-mini" width="48" height="36" viewBox="0 0 48 36" aria-hidden="true">
        {Array.from({ length: n }, (_v, i) => (
          <rect
            key={i}
            data-stand={i < on ? 'done' : 'now'}
            x={3 + (i % 4) * 11}
            y={3 + Math.floor(i / 4) * 11}
            width="9"
            height="9"
            rx="2.8"
          />
        ))}
      </svg>
    );
  }
  const l = cells.slice(-12);
  return (
    <svg className="ro-mini" width="48" height="36" viewBox="0 0 48 36" aria-hidden="true">
      {l.map((s, i) => (
        <rect key={i} data-stand={s} x={3 + (i % 4) * 11} y={3 + Math.floor(i / 4) * 11} width="9" height="9" rx="2.8" />
      ))}
    </svg>
  );
}
/** Where a reading should be: the right part of a line. */
export function Zone(props: { step: Pick<StepWire, 'min' | 'max'> }) {
  const { min, max } = props.step;
  if (min === undefined && max === undefined) return null;
  const [a, b] = [min === undefined ? 0 : 30, max === undefined ? 100 : 70];
  return (
    <svg className="ro-zone" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
      <rect x="0" y="3" width="100" height="4" rx="2" />
      <rect className="ro-ok" x={a} y="3" width={b - a} height="4" rx="2" />
    </svg>
  );
}
