/** ADR 0157 — one option from near: how its price comes about, piece by piece, what else it says, and where each of it stands in the offer. */
import { useState } from 'react';
import type { ChangeWire, ChoiceWire, OptionWire } from '../../platform/wire-choices';
import type { SpotWire } from '../../platform/wire-papers';
import { Icon } from '../icons';
import { Sheet } from '../kit';
import { CutOut, usePage } from '../papers/parts';
import { Spinner } from '../primitives';
import { slot, type Paint } from './Towers';

type Do = (words: string, c: ChangeWire) => void;
export interface Seen {
  readonly option: string;
  readonly what: string;
  readonly spot: SpotWire;
}
const TAX: Readonly<Record<string, string>> = { in: 'tax in it', out: 'tax on top', open: 'tax not said' };

export function OptionPanel(props: {
  o: OptionWire;
  r: ChoiceWire;
  paint: Paint;
  may: boolean;
  busy: boolean;
  onDo: Do;
  onSee: (s: Seen) => void;
  onWrite: (price: boolean) => void;
  onTake: () => void;
}) {
  const { o, r, may, busy, onDo } = props;
  const [price, setPrice] = useState<string | undefined>();
  const facts = r.aspects.filter((a) => a.id !== 'cost' && o.cells[a.id] !== undefined);
  // one price, paid once, is said in the head line already
  const pieces = o.parts.length > 1 || o.parts.some((p) => p.at !== undefined || p.sum !== p.words || p.off);
  const down = r.turns.find((t) => t.kind === 'price' && t.option === o.id);
  return (
    <section className="ch-option" aria-label={o.name}>
      <header>
        <h5>{o.name}</h5>
        {o.cost !== undefined ? <b>{o.cost.words}</b> : null}
      </header>
      {o.out !== undefined ? (
        <p className="ch-why">
          <Icon name="warn" size={15} />
          {o.aside ? 'You left this one aside.' : `Out: ${o.out}.`}
        </p>
      ) : o.beaten !== undefined && !r.people ? (
        <p className="ch-why">
          <Icon name="eye" size={15} />
          {o.beaten} is as good or better in everything that counts.
        </p>
      ) : null}
      {pieces ? (
        <ul className="ch-parts" aria-label="How the price comes about">
          {o.parts.map((p) => (
            <li key={p.id} data-off={p.off}>
              {o.parts.length > 1 && may ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={!p.off}
                  aria-label={`Count ${p.label}`}
                  disabled={busy}
                  onClick={() => onDo('Working it out', { kind: 'part', option: o.id, part: p.id, off: !p.off })}
                />
              ) : null}
              <span>
                <b>{p.label}</b>
                <small>{[...(p.words !== p.sum ? [p.words] : []), ...(r.taxed || p.tax !== 'open' ? [TAX[p.tax]] : [])].join(' · ')}</small>
              </span>
              <span className="ch-sum">{p.off ? 'left out' : (p.sum ?? 'open')}</span>
              {p.at !== undefined && o.from !== undefined ? (
                <button
                  type="button"
                  className="ch-lens"
                  aria-label={`Where ${p.label} stands in the offer`}
                  onClick={() => props.onSee({ option: o.id, what: p.label, spot: p.at! })}
                >
                  <Icon name="search" size={15} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {facts.length > 0 ? (
        <ul className="ch-facts" aria-label="What else it says">
          {facts.map((a) => {
            const c = o.cells[a.id]!;
            const words =
              a.kind === 'yes' && typeof c.v === 'boolean' ? (c.v ? a.name : `no ${a.name.toLowerCase()}`) : `${a.name}: ${c.words}`;
            return (
              <li key={a.id}>
                {c.at !== undefined && o.from !== undefined ? (
                  <button type="button" onClick={() => props.onSee({ option: o.id, what: a.name, spot: c.at! })}>
                    <i className="ch-swatch" data-c={a.counts > 0 ? (slot(props.paint, a.id) ?? 'x') : 0} aria-hidden="true" />
                    {words}
                  </button>
                ) : (
                  <span>
                    <i className="ch-swatch" data-c={a.counts > 0 ? (slot(props.paint, a.id) ?? 'x') : 0} aria-hidden="true" />
                    {words}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {may ? (
        <div className="wy-go">
          {o.out === undefined || r.people ? (
            <button type="button" className="ask-wait-go" disabled={busy} onClick={props.onTake}>
              Take this one
            </button>
          ) : null}
          {r.people ? null : (
            <>
              <button type="button" className="chat-link" disabled={busy} onClick={() => props.onWrite(false)}>
                Ask them something
              </button>
              {down !== undefined ? (
                <button type="button" className="chat-link" disabled={busy} onClick={() => props.onWrite(true)}>
                  Ask for a better price
                </button>
              ) : null}
              {price === undefined ? (
                <button type="button" className="chat-link" onClick={() => setPrice('')}>
                  New price
                </button>
              ) : (
                <form
                  className="ch-limit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (Number(price) > 0) onDo('Working it out', { kind: 'price', option: o.id, amount: Number(price) });
                    setPrice(undefined);
                  }}
                >
                  <label>
                    <span className="visually-hidden">The new price of {o.name}</span>
                    <input
                      autoFocus
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                    />
                  </label>
                  {o.parts[0] !== undefined ? <span>{o.parts[0].per}</span> : null}
                  <button type="submit" className="ask-wait-go" disabled={busy || !(Number(price) > 0)}>
                    Set
                  </button>
                </form>
              )}
            </>
          )}
          <button
            type="button"
            className="chat-link"
            disabled={busy}
            onClick={() => onDo(o.aside ? 'Bringing it back' : 'Leaving it aside', { kind: o.aside ? 'back' : 'aside', options: [o.id] })}
          >
            {o.aside ? 'Bring it back' : 'Leave it aside'}
          </button>
        </div>
      ) : null}
    </section>
  );
}

/** Where a figure stands in an offer: cut out and lit, and the whole page with one more tap. */
export function SeenSheet(props: { ws: string; r: ChoiceWire; seen: Seen; onClose: () => void }) {
  const { r, seen } = props;
  const o = r.options.find((x) => x.id === seen.option);
  const [all, setAll] = useState(false);
  const pic = usePage(props.ws, r.choiceId, all ? o?.from?.sourceId : undefined, seen.spot.page);
  if (o?.from === undefined) return null;
  const pc = (n: number) => `${(n * 100).toFixed(3)}%`;
  const s = seen.spot;
  return (
    <Sheet open title={`${o.name}: ${seen.what}`} description={o.from.name} onClose={props.onClose}>
      <div className="pp-sheet">
        {all ? (
          <div className="pp-page-box">
            {pic.is === 'here' ? (
              <div className="pp-page">
                <img src={pic.url} alt={`Page ${s.page} of ${o.from.name}`} />
                <mark
                  className="ch-mark"
                  style={{ left: pc(s.x0), top: pc(s.y0), width: pc(s.x1 - s.x0), height: pc(s.y1 - s.y0) }}
                  aria-hidden="true"
                />
              </div>
            ) : pic.is === 'loading' ? (
              <Spinner label="Opening the page" />
            ) : (
              <p className="wy-soft">This page cannot be shown.</p>
            )}
          </div>
        ) : (
          <CutOut ws={props.ws} tableId={r.choiceId} paper={o.from.sourceId} spot={s} alt={`${seen.what} in ${o.from.name}`} />
        )}
        <button type="button" className="chat-link" onClick={() => setAll((x) => !x)}>
          {all ? 'Only this spot' : 'The whole page'}
        </button>
      </div>
    </Sheet>
  );
}
