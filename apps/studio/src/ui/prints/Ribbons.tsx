/**
 * ADR 0178, 0179 — two versions of one paper beside each other: the old one left, the new one right, and a ribbon from each paragraph to what became of it. What stayed
 * the same is grey; what changed, went or came is seen before a word is read. Under it every change in the size it has: thirty days that became fourteen.
 */
import { useMemo } from 'react';
import type { AgainstWire, BlockWire, ChangeWire, PartWire } from '../../platform/wire-prints';
import { Icon } from '../icons';
import { TOPIC_NAME, TopicSign } from './parts';

const [W, H, COL, TOP] = [330, 236, 104, 4];
interface Bar {
  readonly y: number;
  readonly h: number;
}
/** Bars for the paragraphs of one of the two, together as high as the drawing. */
export function barsOf(sizes: readonly { readonly size: number; readonly head: boolean }[]): readonly Bar[] {
  const raw = sizes.map((x) => (x.head ? 5 : 5 + Math.min(34, x.size / 12)));
  const gap = Math.min(4, (H * 0.25) / Math.max(1, sizes.length));
  const all = raw.reduce((n, x) => n + x, 0);
  const k = Math.min(2.2, (H - gap * (sizes.length - 1)) / Math.max(1, all));
  let y = TOP;
  return raw.map((x) => {
    const b = { y, h: Math.max(0.8, x * k) };
    y += b.h + gap;
    return b;
  });
}
const band = (a: Bar, b: Bar): string => {
  const [l, r] = [COL, W - COL];
  const m = (l + r) / 2;
  return `M${l} ${a.y}C${m} ${a.y} ${m} ${b.y} ${r} ${b.y}V${b.y + b.h}C${m} ${b.y + b.h} ${m} ${a.y + a.h} ${l} ${a.y + a.h}Z`;
};
/** Something came, something went, a number is another one, or other words. */
export const lookOf = (c: ChangeWire | undefined): string =>
  c === undefined ? 'same' : c.small ? 'small' : c.kind === 'gone' ? 'gone' : c.kind === 'new' ? 'new' : 'changed';
export function Ribbons(props: {
  against: AgainstWire;
  blocks: readonly BlockWire[];
  at?: string | undefined;
  onAt: (id: string) => void;
}) {
  const { against: g, blocks } = props;
  const [left, right] = useMemo(() => [barsOf(g.was), barsOf(blocks.map((b) => ({ size: b.text.length, head: b.head })))], [g.was, blocks]);
  const of = (a?: number, b?: number): ChangeWire | undefined =>
    g.changes.find((c) => (a !== undefined && c.a === a) || (b !== undefined && c.b === b));
  const high = Math.max(...[left, right].flatMap((l) => (l.length === 0 ? [0] : [l.at(-1)!.y + l.at(-1)!.h]))) + 4;
  const big = g.changes.filter((c) => !c.small).length;
  return (
    <figure className="pr-ribbons">
      <figcaption>
        <span>before</span>
        <span>now</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${Math.ceil(high)}`}
        role="img"
        aria-label={`${big} ${big === 1 ? 'change' : 'changes'}, ${g.same} paragraphs the same`}
      >
        {/* the ribbons that stayed go under those that did not */}
        {[...g.pairs]
          .map((p) => ({ p, c: p.same ? undefined : of(p.a, p.b) }))
          .sort((x, y) => Number(x.c !== undefined && !x.c.small) - Number(y.c !== undefined && !y.c.small))
          .map(({ p, c }) =>
            p.a !== undefined && p.b !== undefined && left[p.a] !== undefined && right[p.b] !== undefined ? (
              <path
                key={`${p.a}-${p.b}`}
                d={band(left[p.a]!, right[p.b]!)}
                data-look={lookOf(c)}
                data-on={c !== undefined && c.id === props.at}
                onClick={c === undefined ? undefined : () => props.onAt(c.id)}
              />
            ) : null,
          )}
        {(
          [
            ['a', left],
            ['b', right],
          ] as const
        ).map(([side, bars]) =>
          bars.map((r, i) => {
            const pair = g.pairs.find((p) => (side === 'a' ? p.a === i : p.b === i));
            const c = pair?.same === true ? undefined : side === 'a' ? of(i, undefined) : of(undefined, i);
            const head = side === 'a' ? g.was[i]!.head : blocks[i]!.head;
            const size = side === 'a' ? g.was[i]!.size : blocks[i]!.text.length;
            const w = head ? 46 : Math.max(34, Math.min(COL, 34 + size * 0.7));
            return (
              <rect
                key={`${side}${i}`}
                x={side === 'a' ? COL - w : W - COL}
                y={r.y}
                width={w}
                height={r.h}
                rx={Math.min(2.5, r.h / 2)}
                data-look={lookOf(c)}
                data-head={head}
                data-on={c !== undefined && c.id === props.at}
                onClick={c === undefined ? undefined : () => props.onAt(c.id)}
              />
            );
          }),
        )}
      </svg>
    </figure>
  );
}
/** Long stretches that stayed the same are cut to what stands beside the change. */
export function trimmed(parts: readonly PartWire[], keep = 34): readonly PartWire[] {
  return parts.map((p, i) => {
    if (p.kind !== 'same' || p.text.length <= keep * 2) return p;
    const cut = (s: string, end: boolean): string =>
      end ? `… ${s.slice(-keep).replace(/^\S*\s/, '')}` : `${s.slice(0, keep).replace(/\s\S*$/, '')} …`;
    if (i === 0) return { ...p, text: cut(p.text, true) };
    if (i === parts.length - 1) return { ...p, text: cut(p.text, false) };
    return { ...p, text: `${cut(p.text, false)} ${cut(p.text, true).slice(2)}` };
  });
}
const WHAT: Readonly<Record<string, string>> = {
  gone: 'Taken out',
  new: 'New',
  who: 'For somebody else',
  turned: 'The other way round',
  figure: 'Another figure',
  words: 'Other words',
  moved: 'Moved',
  number: 'Another number',
  marks: 'Commas and the like',
};
export function ChangeCard(props: { change: ChangeWire; on: boolean; ticked?: boolean; onTick?: () => void; onOpen: () => void }) {
  const { change: c } = props;
  const place = [c.no, c.under].filter((x) => x !== undefined && x !== '').join(' ');
  return (
    <li className="pr-change" data-look={lookOf(c)} data-on={props.on} id={`pr-${c.id}`}>
      <button type="button" className="pr-open" aria-expanded={props.on} onClick={props.onOpen}>
        <small>
          <b>{WHAT[c.kind] ?? 'Changed'}</b>
          {place !== '' ? <span>{place}</span> : null}
        </small>
        {c.swaps
          .filter((s) => s.from !== s.to)
          .slice(0, 3)
          .map((s, i) => (
            <span key={i} className="pr-swap">
              <s>{s.from}</s>
              <i aria-hidden="true">→</i>
              <b>{s.to}</b>
              {s.by !== undefined ? <em>{s.by}</em> : null}
            </span>
          ))}
        <span className="pr-diff" data-long={props.on} data-short={c.swaps.length > 0}>
          {(props.on ? c.parts : trimmed(c.parts)).map((p, i) =>
            p.kind === 'gone' ? (
              <del key={i}>{p.text}</del>
            ) : p.kind === 'new' ? (
              <ins key={i}>{p.text}</ins>
            ) : (
              <span key={i}>{p.text}</span>
            ),
          )}
        </span>
      </button>
      {props.onTick !== undefined ? (
        <button
          type="button"
          className="pr-pick"
          aria-pressed={props.ticked === true}
          aria-label={`Write to them about: ${c.swaps[0] !== undefined ? `${c.swaps[0].from} to ${c.swaps[0].to}` : (WHAT[c.kind] ?? 'this')}`}
          onClick={props.onTick}
        >
          <Icon name={props.ticked === true ? 'check' : 'mail'} size={17} />
        </button>
      ) : null}
    </li>
  );
}
/** What it comes to: the five things one looks for, as they were and as they are. */
export function Outcome(props: { against: AgainstWire }) {
  if (props.against.tiles.length === 0) return null;
  return (
    <ul className="pr-outcome" aria-label="What it comes to">
      {props.against.tiles.map((t) => (
        <li key={t.topic}>
          <TopicSign topic={t.topic} />
          <span>
            <small>{TOPIC_NAME[t.topic]}</small>
            <s>{t.was}</s>
            <b>{t.now}</b>
          </span>
        </li>
      ))}
    </ul>
  );
}
/** One change in a sentence, for a letter: "30 days became 14 days (2.2)". */
export const inWords = (c: ChangeWire): string => {
  const at = c.no === undefined ? '' : ` (${c.no.replace(/\.$/, '')})`;
  const s = c.swaps.filter((x) => x.from !== x.to);
  if (s.length > 0) return `${s.map((x) => `“${x.from}” became “${x.to}”`).join(', and ')}${at}`;
  const text = (k: PartWire['kind']): string =>
    c.parts
      .filter((p) => p.kind === k)
      .map((p) => p.text.trim())
      .join(' … ')
      .slice(0, 220);
  if (c.kind === 'gone') return `This was taken out${at}: “${text('gone')}”`;
  if (c.kind === 'new') return `This is new${at}: “${text('new')}”`;
  const [a, b] = [text('gone'), text('new')];
  return a === '' ? `This was added${at}: “${b}”` : b === '' ? `This was taken out${at}: “${a}”` : `“${a}” became “${b}”${at}`;
};
