/** ADR 0161 — a sum XO could not place: its numbers as cards, each put where it belongs with a tap. What they come to is worked out as they lie. */
import { useState } from 'react';
import type { FindWire, PlaceWire, SumBoardWire, SumChangeWire } from '../../platform/wire-sums';
import { Icon } from '../icons';

const FINDS: Readonly<Record<FindWire, string>> = {
  total: 'What it comes to',
  left: 'What is left',
  many: 'How many it takes',
  price: 'What one has to cost',
};
const PLACES: Readonly<Record<PlaceWire, string>> = {
  in: 'comes in',
  out: 'goes out',
  many: 'so many',
  want: 'what I want',
  top: 'on top',
  off: 'off',
  share: 'of it',
  none: 'not in it',
};
type Laid = Pick<SumBoardWire, 'find' | 'over'> & {
  readonly chips: readonly { readonly id: string; readonly place: PlaceWire; readonly by: readonly string[] }[];
};
export function Board(props: {
  board: SumBoardWire;
  busy: boolean;
  hint?: string | undefined;
  onDo: (words: string, c: SumChangeWire) => void;
}) {
  const { board: b, busy } = props;
  const [laid, setLaid] = useState<Laid>({
    find: b.find,
    ...(b.over !== undefined ? { over: b.over } : {}),
    chips: b.chips.map(({ id, place, by }) => ({ id, place, by })),
  });
  const put = (next: Laid) => {
    setLaid(next);
    props.onDo('Working it out', {
      kind: 'board',
      find: next.find,
      ...(next.find === 'price' && next.over !== undefined ? { over: next.over } : {}),
      chips: next.chips,
    });
  };
  const at = (id: string) => laid.chips.find((c) => c.id === id)!;
  const move = (id: string, f: (c: Laid['chips'][number]) => Laid['chips'][number]) =>
    put({ ...laid, chips: laid.chips.map((c) => (c.id === id ? f(c) : c)) });
  const many = b.chips.filter((c) => at(c.id).place === 'many');
  return (
    <section className="su-board" aria-label="Put the numbers where they belong">
      <div className="rd-chips" role="group" aria-label="What you want to know">
        {(Object.keys(FINDS) as FindWire[]).map((f) => (
          <button key={f} type="button" aria-pressed={laid.find === f} disabled={busy} onClick={() => put({ ...laid, find: f })}>
            {FINDS[f]}
          </button>
        ))}
      </div>
      {laid.find === 'price' && many.length > 1 ? (
        <div className="rd-chips" role="group" aria-label="One of what">
          <small>For one of</small>
          {many.map((c) => (
            <button key={c.id} type="button" aria-pressed={laid.over === c.id} disabled={busy} onClick={() => put({ ...laid, over: c.id })}>
              {c.said}
            </button>
          ))}
        </div>
      ) : null}
      <ul>
        {b.chips.map((c) => {
          const now = at(c.id);
          const times =
            c.kind !== 'money' || now.place === 'none' || now.place === 'want'
              ? []
              : [...many.map((m) => ({ id: m.id, name: m.said })), ...(laid.find === 'many' ? [{ id: 'x', name: 'however many' }] : [])];
          return (
            <li key={c.id} data-place={now.place}>
              <b>
                {c.said}
                {c.kind === 'money' && !/^(?:amount|price|cost)\b/i.test(c.name) ? <small> {c.name}</small> : null}
              </b>
              <div role="group" aria-label={`Where ${c.said} belongs`}>
                {c.places.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={now.place === p}
                    disabled={busy}
                    onClick={() => move(c.id, (x) => ({ ...x, place: p }))}
                  >
                    {PLACES[p]}
                  </button>
                ))}
              </div>
              {times.length > 0 ? (
                <div role="group" aria-label={`What ${c.said} is times of`} className="su-times">
                  {times.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={now.by.includes(m.id)}
                      disabled={busy}
                      onClick={() =>
                        move(c.id, (x) => ({ ...x, by: x.by.includes(m.id) ? x.by.filter((y) => y !== m.id) : [...x.by, m.id] }))
                      }
                    >
                      × {m.name}
                    </button>
                  ))}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {props.hint !== undefined ? (
        <p className="su-hint" role="status">
          <Icon name="warn" size={15} />
          {props.hint}
        </p>
      ) : null}
    </section>
  );
}
