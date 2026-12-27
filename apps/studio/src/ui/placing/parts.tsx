/** ADR 0148 — the pictures of a plan: everybody as a disc with their letters, a place that is still open, and a sign for each kind of rule. */
import type { FolkWire, PlacingWire } from '../../platform/wire-placing';
import { initials } from '../gather/parts';

export const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;
export { initials };

/** Letters that tell them apart: where two have the same, the second of the first name comes in as well. */
export function lettersOf(folk: readonly FolkWire[]): ReadonlyMap<string, string> {
  const by = new Map<string, FolkWire[]>();
  for (const f of folk) by.set(initials(f.label), [...(by.get(initials(f.label)) ?? []), f]);
  const out = new Map<string, string>();
  for (const [k, all] of by)
    for (const f of all) {
      const word =
        f.label
          .replace(/[^\p{L}\p{N}\s]/gu, '')
          .trim()
          .split(/\s+/)[0] ?? '';
      const last = /(\d{1,3})$/.exec(f.label.trim())?.[1];
      out.set(f.id, all.length === 1 ? k : last !== undefined ? last : word.slice(0, 2).replace(/^./, (c) => c.toUpperCase()));
    }
  return out;
}

export interface DiscOf {
  readonly text: string;
  readonly paint?: number | undefined;
  readonly mark?: 'on' | 'near' | 'dim' | undefined;
  readonly wrong?: boolean;
  readonly pinned?: boolean;
}
/** Somebody. Painted only by what a rule looks at; lit when they are followed through the plan. */
export const Disc = (props: DiscOf & { size?: number }) => (
  <span
    className="pb-disc"
    data-paint={props.paint}
    data-mark={props.mark}
    data-wrong={props.wrong === true}
    data-long={props.text.length > 2}
    style={props.size !== undefined ? ({ '--pb-d': `${props.size}px` } as React.CSSProperties) : undefined}
    aria-hidden="true"
  >
    {props.text}
    {props.pinned === true ? <i /> : null}
  </span>
);

const ART: Readonly<Record<string, React.ReactNode>> = {
  most: <path d="M4 7h16M7 11v7M12 11v7M17 11v4" />,
  least: <path d="M4 18h16M7 7v7M12 7v7M17 10v4" />,
  rest: <path d="M18 14.5A7 7 0 1 1 10 5a5.6 5.6 0 0 0 8 9.5zM15 5h4l-4 4.5h4" />,
  next: (
    <>
      <path d="M9 14A5 5 0 1 1 5.6 6a4 4 0 0 0 3.4 8zM13 18L19 6" />
      <circle cx="18.2" cy="16" r="2.6" />
    </>
  ),
  row: <path d="M3 9h4v6H3zM10 9h4v6h-4zM17 9h4v6h-4z" />,
  not: <path d="M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM6.5 17.5l11-11" />,
  only: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  at: <path d="M12 21s6.5-6 6.5-11a6.5 6.5 0 0 0-13 0c0 5 6.5 11 6.5 11zM12 12.2a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z" />,
  together: (
    <>
      <circle cx="9" cy="12" r="5" />
      <circle cx="15" cy="12" r="5" />
    </>
  ),
  apart: (
    <>
      <circle cx="5.8" cy="12" r="3.3" />
      <circle cx="18.2" cy="12" r="3.3" />
      <path d="M12 5v14" strokeDasharray="2.4 2.4" />
    </>
  ),
  has: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.6l1.4 2.9 3.1.4-2.3 2.2.6 3.1-2.8-1.5-2.8 1.5.6-3.1-2.3-2.2 3.1-.4z" />
    </>
  ),
  mix: (
    <>
      <circle cx="8" cy="8.5" r="2.6" />
      <rect x="13.4" y="6" width="5" height="5" rx="0.8" />
      <rect x="5.5" y="14" width="5" height="5" rx="0.8" />
      <circle cx="16" cy="16.5" r="2.6" />
    </>
  ),
  same: (
    <>
      <circle cx="7" cy="8" r="2.4" />
      <circle cx="7" cy="16" r="2.4" />
      <rect x="14" y="5.7" width="4.6" height="4.6" rx="0.8" />
      <rect x="14" y="13.7" width="4.6" height="4.6" rx="0.8" />
    </>
  ),
  weigh: <path d="M12 5v14M8 19h8M5 8h14M5 8l-2.5 5.5h5zM19 8l-2.5 5.5h5z" />,
  even: <path d="M5 9h14M5 15h14" />,
  free: <path d="M5 6.5h14v13H5zM5 10.5h14M9 4v4M15 4v4M8.8 15l2.2 2.2 4.2-4.2" />,
};
export const RuleArt = (props: { kind: string; size?: number }) => (
  <svg className="pb-rule" width={props.size ?? 24} height={props.size ?? 24} viewBox="0 0 24 24" aria-hidden="true">
    {ART[props.kind] ?? ART['only']}
  </svg>
);

const SIGN: Readonly<Record<PlacingWire['kind'], React.ReactNode>> = {
  shifts: <path d="M4 6h16v14H4zM4 10h16M9 10v10M15 10v10M8 3.5v4M16 3.5v4" />,
  groups: (
    <>
      <circle cx="12" cy="12" r="4.4" />
      <path d="M12 3.4v.01M18.1 5.9v.01M20.6 12v.01M18.1 18.1v.01M12 20.6v.01M5.9 18.1v.01M3.4 12v.01M5.9 5.9v.01" strokeWidth="3" />
    </>
  ),
  slots: <path d="M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 8v4l3 2" />,
  turns: <path d="M19 9a7.5 7.5 0 0 0-13.6-1.6M5 15a7.5 7.5 0 0 0 13.6 1.6M5 3.6v4h4M19 20.4v-4h-4" />,
  share: <path d="M4 19V9M4 19h16M9 19V5M14 19v-7M19 19V8" />,
};
export const PlanSign = (props: { kind: PlacingWire['kind']; size?: number }) => (
  <svg className="pb-rule" width={props.size ?? 20} height={props.size ?? 20} viewBox="0 0 24 24" aria-hidden="true">
    {SIGN[props.kind]}
  </svg>
);

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => day(d).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
export const dayShort = (d: string) => fmt(d, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
/** "4 to 10 Jan", "28 Dec to 3 Jan". */
export function spanWords(from: string, to: string): string {
  if (from === to) return dayShort(from);
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8))} to ${fmt(to, { day: 'numeric', month: 'short' })}`
    : `${fmt(from, { day: 'numeric', month: 'short' })} to ${fmt(to, { day: 'numeric', month: 'short' })}`;
}
export const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
