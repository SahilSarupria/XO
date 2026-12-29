/**
 * ADR 0179 — the paper itself. From far away it is a few sheets of grey lines in which the places that count are lit, so that one sees at once how much of it matters
 * and where; a tap goes there. Close by it is the paper's own words on a white sheet, with the sentence marked.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { BlockWire, PlaceWire } from '../../platform/wire-prints';
import type { Lit, Tone } from './parts';

/** Letters in a row, rows on a sheet: only so that it looks like one. */
const WIDE = 64;
export const ROWS = 30;
interface Row {
  readonly b: number;
  readonly from: number;
  readonly to: number;
  readonly head: boolean;
  readonly first: boolean;
}
export function rowsOf(blocks: readonly Pick<BlockWire, 'text' | 'head'>[]): readonly Row[] {
  // a long paper is drawn with longer rows, so that it stays a handful of sheets
  const all = blocks.reduce((n, b) => n + Math.max(1, Math.ceil(b.text.length / WIDE)), 0);
  const wide = WIDE * Math.max(1, Math.ceil(all / (ROWS * 8)));
  return blocks.flatMap((b, i) =>
    Array.from({ length: Math.max(1, Math.ceil(b.text.length / wide)) }, (_v, k) => ({
      b: i,
      from: k * wide,
      to: Math.min(b.text.length, (k + 1) * wide),
      head: b.head,
      first: k === 0,
    })),
  );
}
const RANK: Readonly<Record<Tone, number>> = { us: 6, not: 5, cost: 4, day: 3, may: 2, them: 1, left: 0 };
export function PaperMap(props: { blocks: readonly BlockWire[]; lit: readonly Lit[]; at?: number | undefined; onAt: (b: number) => void }) {
  const sheets = useMemo(() => {
    const rows = rowsOf(props.blocks);
    const out: Row[][] = [];
    for (let i = 0; i < rows.length; i += ROWS) out.push(rows.slice(i, i + ROWS));
    return out.slice(0, 12);
  }, [props.blocks]);
  const toneAt = (r: Row): Lit | undefined =>
    props.lit.filter((l) => l.b === r.b && l.from < r.to && l.to > r.from).sort((a, b) => RANK[b.tone] - RANK[a.tone])[0];
  return (
    <div className="pr-map" role="group" aria-label="The paper from above">
      {sheets.map((rows, k) => {
        let y = 7;
        return (
          <svg key={k} viewBox="0 0 84 118" width="84" height="118" className="pr-page">
            <rect className="pr-base" x="0.500" y="0.500" width="83" height="117" rx="4" />
            {rows.map((r) => {
              if (r.first && y > 8) y += r.head ? 2.2 : 0.9;
              const l = toneAt(r);
              const w = Math.max(6, ((r.to - r.from) / WIDE) * 68);
              const row = (
                <g key={`${r.b}-${r.from}`} data-tone={l?.tone} data-at={props.at === r.b}>
                  <rect x="8" y={y} width={Math.min(68, w)} height={r.head ? 2.4 : 1.9} rx="0.900" />
                </g>
              );
              y += 2.9;
              return row;
            })}
          </svg>
        );
      })}
      {/* one place to tap for each sheet would be too few, and one for each line too small: a finger lands on a paragraph near it */}
      <div className="pr-taps" aria-hidden="true">
        {sheets.map((rows, k) => (
          <span
            key={k}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const r = rows[Math.min(rows.length - 1, Math.max(0, Math.floor(((e.clientY - box.top) / Math.max(1, box.height)) * ROWS)))];
              if (r !== undefined) props.onAt(r.b);
            }}
          />
        ))}
      </div>
    </div>
  );
}
interface Bit {
  readonly text: string;
  readonly tone?: Tone;
  readonly on?: true;
}
/** A paragraph cut where something in it is marked. */
export function bitsOf(text: string, marks: readonly Lit[], on?: PlaceWire): readonly Bit[] {
  const cuts = new Set([0, text.length]);
  for (const m of [...marks, ...(on !== undefined ? [on] : [])]) {
    cuts.add(Math.max(0, Math.min(text.length, m.from)));
    cuts.add(Math.max(0, Math.min(text.length, m.to)));
  }
  const l = [...cuts].sort((a, b) => a - b);
  return l.slice(0, -1).flatMap((from, i): Bit[] => {
    const to = l[i + 1]!;
    const m = marks.filter((x) => x.from <= from && x.to >= to).sort((a, b) => RANK[b.tone] - RANK[a.tone])[0];
    const here = on !== undefined && on.from <= from && on.to >= to;
    return [{ text: text.slice(from, to), ...(m !== undefined ? { tone: m.tone } : {}), ...(here ? { on: true as const } : {}) }];
  });
}
const Para = (props: { block: BlockWire; marks: readonly Lit[]; on?: PlaceWire | undefined; far?: boolean; id?: string }) => (
  <p id={props.id} data-head={props.block.head} data-item={props.block.item} data-far={props.far}>
    {props.block.no !== undefined ? <span className="pr-no">{props.block.no}</span> : null}
    {bitsOf(props.block.text, props.marks, props.on).map((x, i) =>
      x.on === true || x.tone !== undefined ? (
        <mark key={i} data-tone={x.tone} data-on={x.on === true}>
          {x.text}
        </mark>
      ) : (
        <span key={i}>{x.text}</span>
      ),
    )}
  </p>
);
/** The spot: the sentence marked, with what stands over it and beside it. */
export function Spot(props: { blocks: readonly BlockWire[]; at: PlaceWire; tone?: Tone }) {
  const { blocks, at } = props;
  const b = blocks[at.b];
  if (b === undefined) return null;
  let h = at.b;
  while (h > 0 && !(blocks[h]!.head && h !== at.b) && at.b - h < 30) h--;
  const head = blocks[h]!.head && h !== at.b ? blocks[h] : undefined;
  const before = at.b - 1 > h || (head === undefined && at.b > 0) ? blocks[at.b - 1] : undefined;
  const after = blocks[at.b + 1];
  return (
    <blockquote className="pr-spot" aria-label="In the paper">
      {head !== undefined ? <Para block={head} marks={[]} /> : null}
      {before !== undefined && !before.head ? <Para block={before} marks={[]} far /> : null}
      <Para block={b} marks={[]} on={at} />
      {after !== undefined && !after.head ? <Para block={after} marks={[]} far /> : null}
    </blockquote>
  );
}
/** All of it, to read: what counts is marked, and it opens where one tapped. */
export function WholePaper(props: { blocks: readonly BlockWire[]; lit: readonly Lit[]; at?: number | undefined; id: string }) {
  const box = useRef<HTMLDivElement>(null);
  const { at, id } = props;
  useEffect(() => {
    const el = at === undefined ? null : (box.current?.querySelector<HTMLElement>(`#${id}-${at}`) ?? null);
    if (el !== null && box.current !== null) box.current.scrollTop = el.offsetTop - box.current.offsetTop - 60;
  }, [at, id]);
  return (
    <div ref={box} className="pr-whole" tabIndex={0} role="region" aria-label="The whole paper">
      {props.blocks.map((b, i) => (
        <Para key={i} id={`${id}-${i}`} block={b} marks={props.lit.filter((l) => l.b === i)} {...(at === i ? {} : {})} />
      ))}
    </div>
  );
}
