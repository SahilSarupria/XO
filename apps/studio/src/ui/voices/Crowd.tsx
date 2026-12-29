/**
 * ADR 0182 — everybody who said something as one small figure, standing with those who spoke of the same thing. How large a crowd is says how many; the figure says how
 * it was meant: a full one with a smile is praise, one with an edge a complaint, a hollow one a wish. Those not looked for step back, and stay where they are.
 */
import { useMemo } from 'react';
import type { GroupWire, ToneWire } from '../../platform/wire-voices';
import { Icon } from '../icons';

export type Look = 'all' | 'unhappy' | 'bad' | 'good' | 'wish' | 'ask';
export const LETTER: Readonly<Record<string, ToneWire>> = { g: 'good', b: 'bad', w: 'wish', a: 'ask', p: 'plain' };
export const TONE_NAME: Readonly<Record<ToneWire, string>> = {
  good: 'like it',
  bad: 'not happy',
  wish: 'wish for something',
  ask: 'ask',
  plain: 'only mention it',
};
export const seen = (t: ToneWire, look: Look): boolean => look === 'all' || (look === 'unhappy' ? t === 'bad' || t === 'wish' : t === look);
type Counted = Pick<GroupWire, 'dots' | 'people' | 'good' | 'bad' | 'wish' | 'ask'>;
const toneAt = (c: string): ToneWire => LETTER[c.toLowerCase()] ?? 'plain';
/** How many of a group are looked for. Somebody may praise a thing and complain about it, and counts for both. */
export const countOf = (g: Counted, look: Look): number =>
  look === 'all' ? g.people : look === 'unhappy' ? [...g.dots].filter((c) => seen(toneAt(c), look)).length : g[look];
/** The dots as they are looked at: whoever stands there for a complaint and praised it too, smiles where praise is looked for. */
export function dotsFor(g: Counted, look: Look): string {
  if (look === 'all' || look === 'unhappy') return g.dots;
  let miss = countOf(g, look) - [...g.dots].filter((c) => seen(toneAt(c), look)).length;
  const letter = Object.keys(LETTER).find((k) => LETTER[k] === look)!;
  return [...g.dots].map((c) => (seen(toneAt(c), look) || miss <= 0 ? c : ((miss -= 1), c === c.toLowerCase() ? letter : letter.toUpperCase()))).join(''); // prettier-ignore
}

const STEP = 13;
const TURN = Math.PI * (3 - Math.sqrt(5));
export interface Place {
  readonly x: number;
  readonly y: number;
}
/** People who gather stand round the middle, each as near as the others let them. */
export function standing(n: number): readonly Place[] {
  return Array.from({ length: n }, (_, i) => {
    const r = STEP * 0.62 * Math.sqrt(i + (n === 1 ? 0 : 0.45)) * 1.02;
    return { x: r * Math.cos(i * TURN), y: r * Math.sin(i * TURN) };
  });
}
export const sizeOf = (n: number): number => Math.ceil((STEP * 0.62 * Math.sqrt(Math.max(0, n - 1) + 0.45) + 7) * 2);
/** One figure. Its shape alone says how it was meant, for whoever does not tell the colours apart. */
export function Figure(props: { tone: ToneWire; x: number; y: number; grave?: boolean; dim?: boolean }) {
  const { tone, x, y } = props;
  return (
    <g className="vc-one" data-tone={tone} data-grave={props.grave === true} data-dim={props.dim === true} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      {props.grave === true ? <circle className="vc-ring" r="7" /> : null}
      {tone === 'bad' ? <rect x="-4.3" y="-4.3" width="8.6" height="8.6" rx="1.8" transform="rotate(45)" /> : <circle r={tone === 'plain' ? 3 : 4.7} />}
      {tone === 'good' ? <path d="M-2.1 .5a2.300 2.300 0 0 0 4.200 0" /> : null}
      {tone === 'ask' ? <circle className="vc-dot" r="1.4" /> : null}
    </g>
  ); // prettier-ignore
}
export const Sample = (props: { tone: ToneWire }) => (
  <svg className="vc-sample" width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true">
    <Figure tone={props.tone} x={0} y={0} />
  </svg>
);
/** A crowd of its own, without a name. */
export function Cluster(props: { dots: string; per?: number; look?: Look; scale?: number }) {
  const all = [...props.dots];
  const per = props.per ?? 1;
  // where one figure stands for several people, each kind keeps its share
  const some = per === 1 ? all : all.filter((_, i) => i % per === 0);
  const at = useMemo(() => standing(some.length), [some.length]);
  const s = sizeOf(some.length);
  return (
    <svg
      className="vc-cluster"
      width={Math.round(s * (props.scale ?? 1))}
      height={Math.round(s * (props.scale ?? 1))}
      viewBox={`${-s / 2} ${-s / 2} ${s} ${s}`}
      aria-hidden="true"
    >
      {some.map((c, i) => {
        const tone = LETTER[c.toLowerCase()] ?? 'plain';
        return (
          <Figure key={i} tone={tone} x={at[i]!.x} y={at[i]!.y} grave={c !== c.toLowerCase()} dim={!seen(tone, props.look ?? 'all')} />
        );
      })}
    </svg>
  );
}
const MOST = 420;
export const perFigure = (groups: readonly Pick<GroupWire, 'dots'>[], alone = 0): number => {
  const n = groups.reduce((a, g) => a + g.dots.length, alone);
  return n <= MOST ? 1 : [2, 5, 10, 20, 50].find((k) => n / k <= MOST) ?? 50;
}; // prettier-ignore
const FEW = 11;
export function Crowd(props: {
  groups: readonly GroupWire[];
  alone: { readonly people: number; readonly dots: string };
  look: Look;
  at: string | undefined;
  lit?: readonly string[] | undefined;
  all: boolean;
  onAll: () => void;
  onAt: (id: string | undefined) => void;
}) {
  const per = perFigure(props.groups, props.alone.dots.length);
  // where few speak, each stands larger
  const n0 = (props.groups.reduce((a, g) => a + g.dots.length, 0) + props.alone.dots.length) / per;
  const scale = n0 <= 45 ? 1.6 : n0 <= 90 ? 1.35 : n0 <= 180 ? 1.15 : 1;
  const list = props.groups
    .map((g) => ({ g, n: countOf(g, props.look) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || b.g.people - a.g.people);
  const shown = props.all || list.length <= FEW + 1 ? list : list.filter((x, i) => i < FEW || x.g.id === props.at || props.lit?.includes(x.g.id) === true);
  return (
    <div className="vc-crowd">
      <ul>
        {shown.map(({ g, n }) => (
          <li key={g.id} data-lit={props.lit?.includes(g.id) === true}>
            <button
              type="button"
              aria-expanded={props.at === g.id}
              aria-label={`${g.name}: ${n} ${n === 1 ? 'person' : 'people'}`}
              onClick={() => props.onAt(props.at === g.id ? undefined : g.id)}
              style={{ viewTransitionName: `vc-${g.id.replace(/[^a-z0-9]/gi, '')}` } as React.CSSProperties}
            >
              <Cluster dots={dotsFor(g, props.look)} per={per} look={props.look} scale={scale} />
              <b>{g.name}</b>
              <span>
                {n}
                {g.fresh ? <i data-kind="new">new</i> : null}
                {!g.fresh && g.shift?.moved === 'more' ? <i data-kind="more"><Icon name="chevron" size={12} />worse</i> : null}
                {!g.fresh && g.shift?.moved === 'fewer' ? <i data-kind="fewer"><Icon name="chevron" size={12} />better</i> : null}
                {g.did.length > 0 ? <i data-kind="did"><Icon name="check" size={12} /></i> : null}
              </span>
            </button>
          </li>
        ))}
        {props.look === 'all' && props.alone.people > 0 && props.lit === undefined ? (
          <li data-alone="true">
            <button type="button" aria-expanded={props.at === '-'} aria-label={`Not sorted: ${props.alone.people} people`} onClick={() => props.onAt(props.at === '-' ? undefined : '-')}>
              <Cluster dots={props.alone.dots} per={per} look={props.look} scale={scale} />
              <b>Not sorted</b>
              <span>{props.alone.people}</span>
            </button>
          </li>
        ) : null}
      </ul>
      {shown.length < list.length ? (
        <button type="button" className="chat-link" onClick={props.onAll}>
          {list.length - shown.length} smaller {list.length - shown.length === 1 ? 'one' : 'ones'}
        </button>
      ) : null}
      {per > 1 ? <small className="wy-soft">One figure is {per} people.</small> : null}
    </div>
  );
} // prettier-ignore
