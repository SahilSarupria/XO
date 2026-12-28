/**
 * ADR 0156 — the options as towers. Each is built of what counts for whoever chooses, in the same order and in the same colour everywhere, so the highest
 * one is the one that has the most of it. What nobody said is a dashed block: it may be there or not. Many options lie down as bars, the best first.
 */
import type { CSSProperties } from 'react';
import type { AspectWire, ChoiceWire, OptionWire } from '../../platform/wire-choices';
import { initials } from '../gather/parts';
import { Icon } from '../icons';
import { Disc } from '../placing/parts';

export const MOST_TOWERS = 4;
/** The colour of a respect: given once, in a fixed order, and kept as long as the card is there. The ninth and what follows are grey. */
export type Paint = ReadonlyMap<string, number>;
export function painted(old: Paint, aspects: readonly AspectWire[]): Paint {
  const next = new Map(old);
  for (const a of aspects) if (a.counts > 0 && !next.has(a.id)) next.set(a.id, next.size + 1);
  return next;
}
export const slot = (p: Paint, id: string): number | undefined => {
  const n = p.get(id);
  return n !== undefined && n <= 8 ? n : undefined;
};
/** The price is what it costs, and it is said in full by whoever speaks of it. */
export const aspectName = (a: Pick<AspectWire, 'id' | 'name'>): string => (a.id === 'cost' ? 'Price' : a.name);

export function Towers(props: {
  r: ChoiceWire;
  paint: Paint;
  lit: string | undefined;
  open: string | undefined;
  onOpen: (id: string) => void;
}) {
  const { r, lit, open } = props;
  const lie = r.options.length > MOST_TOWERS;
  const all = lie ? r.options : [...r.options].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const aspect = r.aspects.find((a) => a.id === lit);
  const top = Math.max(0.05, ...r.options.filter((o) => o.out === undefined).map((o) => o.high));
  // how high a full tower would be, so that the highest one fills the room and none goes over it
  const scale = Math.min(1.6, 0.96 / top);
  const word = (o: OptionWire): string =>
    aspect === undefined || aspect.id === 'cost'
      ? (o.cost?.words ?? (aspect === undefined ? '' : 'not said'))
      : (o.cells[aspect.id]?.words ?? 'not said');
  return (
    <ul className="ch-towers" data-lie={lie} data-people={r.people} style={{ '--n': all.length } as CSSProperties} aria-label="The options">
      {all.map((o) => {
        // two that are as good as level both wear it
        const first = (o.id === r.first || r.level.includes(o.id)) && r.decided === undefined && !r.people;
        const chosen = o.id === r.decided?.option;
        const picks = r.views.filter((v) => v.pick === o.id);
        const says = [
          o.name,
          word(o) === '' ? '' : `${aspect === undefined ? '' : `${aspectName(aspect)} `}${word(o)}`,
          chosen ? 'chosen' : first ? (r.level.length > 0 ? 'as good as level' : 'comes first') : (o.out ?? ''),
        ].filter((x) => x !== '');
        return (
          <li key={o.id} data-out={o.out !== undefined && !chosen} data-first={first || chosen}>
            <button type="button" aria-expanded={open === o.id} aria-label={says.join(', ')} onClick={() => props.onOpen(o.id)}>
              <span className="ch-top" aria-hidden="true">
                {chosen ? (
                  <Icon name="check" size={18} />
                ) : first ? (
                  <Crown />
                ) : o.out !== undefined ? (
                  <small>{o.aside ? 'aside' : 'out'}</small>
                ) : null}
                {picks.length > 0 ? (
                  <span className="ch-picks">
                    {picks.slice(0, 3).map((v) => (
                      <Disc key={v.who} text={initials(v.who)} size={22} />
                    ))}
                    {picks.length > 3 ? <i>+{picks.length - 3}</i> : null}
                  </span>
                ) : null}
              </span>
              {r.people ? null : (
                <span className="ch-tower" aria-hidden="true">
                  {o.blocks
                    .filter((b) => b.most > 0)
                    .map((b) => (
                      <i
                        key={b.aspect}
                        data-c={slot(props.paint, b.aspect) ?? 'x'}
                        data-open={b.open}
                        data-none={!b.open && b.has === 0}
                        data-dim={lit !== undefined && lit !== b.aspect}
                        style={{ '--b': `${(b.open ? b.most : b.has) * scale * 100}%` } as CSSProperties}
                      />
                    ))}
                </span>
              )}
              <span className="ch-name" aria-hidden="true">
                <b>{o.name}</b>
                <small data-none={word(o) === 'not said'}>{word(o)}</small>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
export const Crown = (props: { size?: number }) => (
  <svg className="ch-crown" width={props.size ?? 24} height={((props.size ?? 24) * 18) / 24} viewBox="0 0 24 18">
    <path d="M2 4l5 5 5-8 5 8 5-5-2 12H4z" />
  </svg>
);
/** How much something counts, as three dots. */
export const Dots = (props: { level: number }) => (
  <span className="ch-dots" aria-hidden="true">
    {[1, 2, 3].map((i) => (
      <i key={i} data-on={i <= props.level} />
    ))}
  </span>
);
/** On Home and in lists: three small towers, one of them higher. */
export const MiniTowers = (props: { state: 'open' | 'decided' | 'due' }) => (
  <svg className="ch-mini" data-state={props.state} width="46" height="34" viewBox="0 0 46 34" aria-hidden="true">
    <path className="ch-mini-0" d="M4 31V17h9v14zM33 31V21h9v10z" />
    <path className="ch-mini-1" d="M18.5 31V9h9v22z" />
    {props.state === 'decided' ? (
      <path className="ch-mini-2" d="M19 4.500l3 2.500 5-6" />
    ) : (
      <path className="ch-mini-3" d="M18.500 6l2.300-4 2.200 2 2.200-2 2.300 4z" />
    )}
  </svg>
);
