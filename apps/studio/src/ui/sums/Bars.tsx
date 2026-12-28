/** ADR 0160 — what a sum is made of, as bars; and what moves it most, a tenth less and a tenth more. */
import type { SumWire } from '../../platform/wire-sums';

const SLOTS = 8;
export function Bars(props: { r: SumWire; lit?: string | undefined; onOpen: (tile: string) => void }) {
  const { r } = props;
  // the same thing has the same colour in every bar
  const seen: string[] = [];
  const slot = (name: string): number => {
    if (!seen.includes(name)) seen.push(name);
    return (seen.indexOf(name) % SLOTS) + 1;
  };
  if (r.bars.length === 0) return null;
  return (
    <section className="su-bars" aria-label="What it is made of">
      {r.bars.map((b) => (
        <div key={b.name} className="su-bar">
          {r.bars.length === 1 && b.words === r.big?.words ? null : (
            <p>
              <span>{b.name}</span>
              <b>{b.words}</b>
            </p>
          )}
          <div
            className="su-track"
            aria-hidden="true"
            style={{
              width: `${
                Math.min(
                  1,
                  b.parts.reduce((k, p) => k + (p.off ? 0 : p.size), 0),
                ) * 100
              }%`,
            }}
          >
            {b.parts
              .filter((p) => !p.off)
              .map((p, i) => (
                <i key={`${p.name}${i}`} data-c={slot(p.name)} style={{ flexGrow: Math.max(0.012, p.size) }} />
              ))}
          </div>
          {b.parts.length > 1 ? (
            <ul>
              {b.parts.map((p, i) => {
                const inside = (
                  <>
                    <i className="ch-swatch" data-c={p.off ? '0' : slot(p.name)} aria-hidden="true" />
                    <span>{p.name === '' ? 'The rest' : p.name}</span>
                    <b>{p.words}</b>
                  </>
                );
                return (
                  <li key={`${p.name}${i}`}>
                    {p.tile !== undefined && r.tiles.some((t) => t.id === p.tile) ? (
                      <button
                        type="button"
                        aria-pressed={props.lit === p.tile}
                        aria-label={`${b.name}: ${p.name}, ${p.words}`}
                        onClick={() => props.onOpen(p.tile!)}
                      >
                        {inside}
                      </button>
                    ) : (
                      <span>{inside}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** The longer the bar, the more it moves the answer. */
export function Levers(props: { r: SumWire; onOpen: (tile: string) => void }) {
  const { r } = props;
  const all = r.levers.slice(0, 5);
  if (all.length < 2) return null;
  const side = (l: (typeof all)[number], way: 'down' | 'up') => (
    <span className="su-side" data-way={way} data-good={l.good === undefined ? 'none' : l.good === way}>
      <i style={{ width: `${Math.max(3, l.far[way] * 100)}%` }} aria-hidden="true" />
      <small>{l[way]}</small>
    </span>
  );
  return (
    <section className="su-levers" aria-label="What moves it most">
      <p aria-hidden="true">
        <span>10% less</span>
        <span>10% more</span>
      </p>
      <ul>
        {all.map((l) => (
          <li key={l.id}>
            <button type="button" aria-label={`${l.name}: 10% less ${l.down}, 10% more ${l.up}`} onClick={() => props.onOpen(l.id)}>
              <b>{l.name}</b>
              {side(l, 'down')}
              {side(l, 'up')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
