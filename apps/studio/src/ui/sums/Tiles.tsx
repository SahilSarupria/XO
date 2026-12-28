/** ADR 0160, 0162 — the numbers of a sum as tiles: a little more, a little less, another value, left out, found instead, or looked up in the lists here. */
import { useState } from 'react';
import { useQuery, wsKey } from '../../platform/query';
import type { SumChangeWire, SumTileWire, SumWire } from '../../platform/wire-sums';
import { Icon } from '../icons';
import { loadedValue, Spinner } from '../primitives';
import { useSession } from '../session';

/** One more, or as much as one would think in: 12 to 13, 600 to 650. */
export function stepOf(t: SumTileWire): number {
  const v = Math.abs(t.value ?? 0);
  if (t.whole) return v < 60 ? 1 : v < 300 ? 5 : t.step;
  if (t.kind === 'percent') return 1;
  if (v === 0) return 1;
  const raw = v / 12;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return Number(((m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p).toPrecision(3));
}
/** To the next round value of that step: from £12.40, up is £13. */
export function nudged(t: SumTileWire, way: 1 | -1): number {
  const s = stepOf(t);
  const v = t.value ?? 0;
  const next = way === 1 ? Math.floor(v / s + 1e-9) * s + s : Math.ceil(v / s - 1e-9) * s - s;
  return Number(Math.max(0, next).toFixed(6));
}
export function Tiles(props: {
  r: SumWire;
  open: string | undefined;
  may: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onDo: (words: string, c: SumChangeWire) => void;
}) {
  const { r, may, busy } = props;
  return (
    <ul className="su-tiles" aria-label="The numbers">
      {r.tiles.map((t) => (
        <li
          key={t.id}
          data-found={t.found}
          data-off={t.off}
          data-open={props.open === t.id}
          {...(t.side !== undefined && !t.off ? { 'data-side': t.side } : {})}
        >
          <button type="button" className="su-tile" aria-expanded={props.open === t.id} onClick={() => props.onOpen(t.id)}>
            <small>{t.name}</small>
            <b>{t.words}</b>
            {t.off ? (
              <em>left out</em>
            ) : t.found ? (
              <em>found</em>
            ) : t.from !== undefined ? (
              <em>from {t.from.list}</em>
            ) : t.guess !== undefined ? (
              <em>taken for granted</em>
            ) : t.side !== undefined ? (
              <em>{t.side === 'in' ? 'comes in' : 'goes out'}</em>
            ) : null}
          </button>
          {may && !t.found && !t.off && t.value !== undefined ? (
            <span className="su-steps">
              <button
                type="button"
                aria-label={`${t.name}: a little less`}
                disabled={busy || t.value <= 0}
                onClick={() => props.onDo('Working it out', { kind: 'set', id: t.id, value: nudged(t, -1) })}
              >
                −
              </button>
              <button
                type="button"
                aria-label={`${t.name}: a little more`}
                disabled={busy}
                onClick={() => props.onDo('Working it out', { kind: 'set', id: t.id, value: nudged(t, 1) })}
              >
                +
              </button>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
export function TilePanel(props: {
  r: SumWire;
  t: SumTileWire;
  ws: string;
  may: boolean;
  busy: boolean;
  onDo: (words: string, c: SumChangeWire) => void;
  onClose: () => void;
}) {
  const { t, may, busy, onDo } = props;
  const [v, setV] = useState(t.value === undefined ? '' : String(t.value));
  const [name, setName] = useState<string | undefined>();
  const [lists, setLists] = useState(false);
  const value = Number(v.replace(',', '.'));
  const fits = v.trim() !== '' && Number.isFinite(value) && value !== t.value;
  const unit = t.kind === 'percent' ? '%' : t.kind === 'money' ? (props.r.currency ?? '') : (t.unit ?? '');
  if (t.found)
    return (
      <section className="su-panel" aria-label={t.name}>
        <p>
          XO finds this one. Tap another number and choose <b>Find this instead</b> to turn the sum round.
        </p>
        {props.r.goal !== undefined && may ? <Goal r={props.r} busy={busy} onDo={onDo} /> : null}
      </section>
    );
  return (
    <section className="su-panel" aria-label={t.name}>
      {may ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (fits) onDo('Working it out', { kind: 'set', id: t.id, value });
          }}
        >
          <label>
            <span>{t.name}</span>
            <span className="su-in">
              <input type="text" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} />
              {unit !== '' ? <i aria-hidden="true">{unit}</i> : null}
            </span>
          </label>
          <button type="submit" className="ask-wait-go" disabled={busy || !fits}>
            Set
          </button>
        </form>
      ) : null}
      {t.from !== undefined ? (
        <p className="su-from">
          <Icon name="table" size={15} />
          <span>
            {t.from.words} Out of “{t.from.list}”, looked up again each time.{t.from.was !== undefined ? ` It was ${t.from.was}.` : ''}
          </span>
        </p>
      ) : t.guess !== undefined ? (
        <p className="su-from">{t.guess}</p>
      ) : null}
      {may ? (
        <div className="rd-chips" role="group" aria-label={`What to do with ${t.name}`}>
          {t.turns ? (
            <button type="button" disabled={busy} onClick={() => onDo('Turning it round', { kind: 'turn', id: t.id })}>
              Find this instead
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => onDo(t.off ? 'Putting it back' : 'Leaving it out', { kind: t.off ? 'on' : 'off', id: t.id })}
          >
            {t.off ? 'Put it back in' : 'Leave it out'}
          </button>
          {t.from === undefined ? (
            <button type="button" aria-expanded={lists} onClick={() => setLists((x) => !x)}>
              From our lists
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => onDo('Keeping the number', { kind: 'own', id: t.id })}>
              Stop looking it up
            </button>
          )}
          <button type="button" aria-expanded={name !== undefined} onClick={() => setName((x) => (x === undefined ? t.name : undefined))}>
            Rename
          </button>
        </div>
      ) : null}
      {lists ? <Figures ws={props.ws} r={props.r} t={t} busy={busy} onDo={onDo} /> : null}
      {name !== undefined ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() !== '') {
              onDo('Renaming it', { kind: 'call', id: t.id, name: name.trim() });
              setName(undefined);
            }
          }}
        >
          <label>
            <span>What to call it</span>
            <input type="text" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="ask-wait-go" disabled={busy || name.trim() === '' || name.trim() === t.name}>
            Rename it
          </button>
        </form>
      ) : null}
    </section>
  );
}
/** Figures of the business's own lists that this could be; or asked for in words. */
function Figures(props: { ws: string; r: SumWire; t: SumTileWire; busy: boolean; onDo: (words: string, c: SumChangeWire) => void }) {
  const { client } = useSession();
  const s = useQuery(wsKey(props.ws, `sum-figures-${props.r.sumId}-${props.t.id}`), () =>
    client.sumFigures(props.ws, props.r.sumId, props.t.id),
  ).state;
  const all = loadedValue(s);
  const [ask, setAsk] = useState('');
  return (
    <div className="su-figures">
      {all === undefined ? (
        <Spinner label="Looking through your lists" />
      ) : (
        <ul>
          {all.map((f) => (
            <li key={f.ask}>
              <button
                type="button"
                disabled={props.busy}
                onClick={() => props.onDo('Looking it up', { kind: 'figure', id: props.t.id, ask: f.ask })}
              >
                <b>{f.shown}</b>
                <small>{f.ask}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ask.trim() !== '') props.onDo('Looking it up', { kind: 'figure', id: props.t.id, ask: ask.trim() });
        }}
      >
        <label>
          <span>{all !== undefined && all.length === 0 ? 'Nothing is called like it. Say what to look up' : 'Or say what to look up'}</span>
          <input type="text" maxLength={200} placeholder="average hours in Jobs" value={ask} onChange={(e) => setAsk(e.target.value)} />
        </label>
        <button type="submit" className="ask-wait-go" disabled={props.busy || ask.trim() === ''}>
          Look it up
        </button>
      </form>
    </div>
  );
}
function Goal(props: { r: SumWire; busy: boolean; onDo: (words: string, c: SumChangeWire) => void }) {
  const g = props.r.goal!;
  const [v, setV] = useState(String(g.value));
  const value = Number(v.replace(',', '.'));
  const fits = v.trim() !== '' && Number.isFinite(value) && value !== g.value;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (fits) props.onDo('Working it out', { kind: 'goal', value });
      }}
    >
      <label>
        <span>
          {g.name}: {g.op === 'least' ? 'at least' : g.op === 'most' ? 'at most' : 'exactly'}
        </span>
        <span className="su-in">
          <input type="text" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} />
          <i aria-hidden="true">{props.r.currency ?? ''}</i>
        </span>
      </label>
      <button type="submit" className="ask-wait-go" disabled={props.busy || !fits}>
        Set
      </button>
    </form>
  );
}
