/** ADR 0179 — the small drawings of a paper somebody else wrote: a sheet with what counts lit in it, and a sign for each thing one looks for first. */
import type { ReactNode } from 'react';
import type { FlagWire, PlaceWire, PointWire, PrintKindWire, TopicWire } from '../../platform/wire-prints';

const TOPIC: Readonly<Record<TopicWire, ReactNode>> = {
  cost: (
    <>
      <ellipse cx="12" cy="6.500" rx="7" ry="3" />
      <path d="M5 6.500v5.500c0 1.700 3.100 3 7 3s7-1.300 7-3V6.500M5 12v5.500c0 1.700 3.100 3 7 3s7-1.300 7-3V12" />
    </>
  ),
  change: <path d="M4 17l5.500-5.500 3.500 3.500L20 8M14.500 8H20v5.500" />,
  ends: <path d="M6 21V4M6 5h11l-2.500 3.500L17 12H6" />,
  out: <path d="M13 4H6v16h7M10 12h10M16.500 8.500L20 12l-3.500 3.500" />,
  late: (
    <>
      <circle cx="12" cy="13" r="7.500" />
      <path d="M12 9v4.500l3 1.800M9.500 2.800h5" />
    </>
  ),
};
export const TOPIC_NAME: Readonly<Record<TopicWire, string>> = {
  cost: 'What it costs',
  change: 'Can the price change?',
  ends: 'Until when',
  out: 'How to get out',
  late: 'If it is late',
};
export const TopicSign = (props: { topic: TopicWire; size?: number }) => (
  <svg className="pr-sign" width={props.size ?? 20} height={props.size ?? 20} viewBox="0 0 24 24" aria-hidden="true">
    {TOPIC[props.topic]}
  </svg>
);
export type Tone = 'us' | 'them' | 'not' | 'cost' | 'may' | 'left' | 'day';
export const toneOf = (p: Pick<PointWire, 'kind' | 'who'>): Tone => {
  if (p.kind === 'cost' || p.kind === 'day') return p.kind;
  // what follows if one does not do it matters as much as what is forbidden, whoever does it then
  if (p.kind === 'else') return 'not';
  if (p.who === 'them') return 'them';
  return p.kind === 'not' ? 'not' : p.kind === 'may' ? 'may' : 'us';
};
export interface Lit extends PlaceWire {
  readonly tone: Tone;
  readonly id?: string;
}
/** One of these, small: a letter has a head, an agreement two names under it. */
export function MiniPaper(props: { kind: PrintKindWire; days?: readonly Pick<FlagWire, 'kind'>[] }) {
  const pins = (props.days ?? []).slice(0, 3);
  return (
    <svg className="pr-mini" width="44" height="50" viewBox="0 0 44 50" aria-hidden="true">
      <path className="pr-sheet" d="M6 2h23l9 9v37H6z" />
      <path className="pr-fold" d="M29 2v9h9z" />
      <rect x="11" y={props.kind === 'letter' ? 9 : 10} width={props.kind === 'letter' ? 10 : 15} height="3" rx="1.500" data-on="true" />
      {[18, 23.5, 29, 34.5].map((y, i) => (
        <rect key={y} x="11" y={y} width={[22, 18, 22, 13][i]} height="2.600" rx="1.300" data-lit={i < pins.length} />
      ))}
      {props.kind === 'contract' ? <path className="pr-pen" d="M11 43c2-3 3.500-3 4 0s2.500 1 4-1M26 43c2-3 3.500-3 4 0" /> : null}
    </svg>
  );
}
export const FLAG_NAME: Readonly<Record<FlagWire['kind'], string>> = {
  do: 'You',
  tell: 'Last day to say so',
  may: 'You can until then',
  they: 'They',
  day: 'It happens',
  end: 'It ends',
  renew: 'It goes on',
  start: 'It starts',
};
