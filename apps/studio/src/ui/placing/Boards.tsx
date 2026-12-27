/**
 * ADR 0148 — the plan as a picture: a week with everybody in it, tables with their guests around them, a day by the clock, turns on a string,
 * or a pile for each. A tap on somebody follows them through the plan; a tap on a place that is open asks who could take it.
 */
import { useState } from 'react';
import type { FolkWire, PlaceWire, PlacingWire } from '../../platform/wire-placing';
import { Icon } from '../icons';
import { Disc, spanWords } from './parts';

export interface Spot {
  readonly place?: string;
  readonly who?: string;
}
export interface BoardOf {
  readonly p: PlacingWire;
  readonly letters: ReadonlyMap<string, string>;
  readonly spot: Spot;
  readonly busy: boolean;
  readonly onSpot: (s: Spot) => void;
}
const markOf = (o: BoardOf, folk: ReadonlyMap<string, FolkWire>, id: string): 'on' | 'near' | 'dim' | undefined => {
  if (o.spot.who === undefined) return undefined;
  if (o.spot.who === id) return 'on';
  // with somebody, those they belong to light up as well
  const set = folk.get(o.spot.who)?.set;
  return set !== undefined && folk.get(id)?.set === set ? 'near' : 'dim';
};
const same = (a: Spot, b: Spot) => a.place === b.place && a.who === b.who;

function One(props: { o: BoardOf; folk: ReadonlyMap<string, FolkWire>; place: PlaceWire; id: string; size?: number; name?: boolean }) {
  const { o, place: x, id } = props;
  const f = props.folk.get(id);
  const here = { place: x.id, who: id };
  return (
    <button
      type="button"
      className="pb-one"
      aria-pressed={same(o.spot, here)}
      aria-label={`${f?.label ?? 'Somebody'}, ${x.words}${x.wrong.includes(id) ? ', against a rule' : ''}`}
      onClick={() => o.onSpot(same(o.spot, here) ? {} : here)}
    >
      <Disc
        text={o.letters.get(id) ?? '?'}
        paint={f?.paint}
        mark={markOf(o, props.folk, id)}
        wrong={x.wrong.includes(id)}
        pinned={x.pinned.includes(id)}
        {...(props.size !== undefined ? { size: props.size } : {})}
      />
      {props.name === true ? <span>{f?.short ?? 'Somebody'}</span> : null}
    </button>
  );
}
/** A place nobody has yet. */
function Open(props: { o: BoardOf; place: PlaceWire; size?: number; words?: string }) {
  const { o, place: x } = props;
  const here = { place: x.id };
  return (
    <button
      type="button"
      className="pb-one"
      data-open="true"
      aria-pressed={same(o.spot, here)}
      aria-label={`Open: ${x.words}`}
      onClick={() => o.onSpot(same(o.spot, here) ? {} : here)}
    >
      <span
        className="pb-disc"
        data-open="true"
        aria-hidden="true"
        style={props.size !== undefined ? ({ '--pb-d': `${props.size}px` } as React.CSSProperties) : undefined}
      >
        <Icon name="plus" size={14} />
      </span>
      {props.words !== undefined ? <span>{props.words}</span> : null}
    </button>
  );
}

const WEEK = 7;
function Week(o: BoardOf & { folk: ReadonlyMap<string, FolkWire> }) {
  const { p } = o;
  const days = p.cols;
  // weeks from Monday to Sunday, as they hang on a wall
  const weeks: (typeof days)[number][][] = [];
  for (const d of days) {
    const wd = (new Date(`${d.id}T00:00:00Z`).getUTCDay() + 6) % 7;
    const last = weeks.at(-1);
    const lastDay = last?.at(-1);
    if (
      last === undefined ||
      lastDay === undefined ||
      (new Date(`${lastDay.id}T00:00:00Z`).getUTCDay() + 6) % 7 >= wd ||
      Date.parse(d.id) - Date.parse(lastDay.id) >= WEEK * 86_400_000
    )
      weeks.push([d]);
    else last.push(d);
  }
  // a day or two of each week: several weeks fit side by side
  const thin = weeks.length > 1 && weeks.every((x) => x.length <= 2);
  if (thin)
    for (let i = 0; i < weeks.length - 1;)
      if (weeks[i]!.length + weeks[i + 1]!.length <= WEEK - 1) weeks[i]!.push(...weeks.splice(i + 1, 1)[0]!);
      else i++;
  const [at, setAt] = useState(0);
  const w = weeks[Math.min(at, weeks.length - 1)] ?? [];
  const openIn = (x: readonly { readonly id: string }[]) => p.places.filter((q) => q.missing > 0 && x.some((d) => d.id === q.col)).length;
  const rows = p.rows.length > 0 ? p.rows : [{ name: '' }];
  // where a wish does not hold it is seen on the wall, and not only counted on its tile
  const short = new Set(p.tiles.filter((t) => !t.off && t.faults > 0 && (t.kind === 'has' || t.kind === 'at')).flatMap((t) => t.at));
  const place = (c: string, r: string) => p.places.find((q) => q.col === c && (q.row ?? '') === r);
  return (
    <div className="pb-week">
      {weeks.length > 1 ? (
        <div className="pb-weeks" role="group" aria-label="Weeks">
          {weeks.map((x, i) => (
            <button key={x[0]!.id} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
              {spanWords(x[0]!.id, x.at(-1)!.id)}
              {openIn(x) > 0 ? <i>{openIn(x)}</i> : null}
            </button>
          ))}
        </div>
      ) : null}
      <table data-days={w.length}>
        <thead>
          <tr>
            {w.map((d) => (
              <th key={d.id} scope="col">
                <b>{d.label}</b>
                <small>{thin ? d.sub : (d.sub ?? '').split(' ')[0]}</small>
              </th>
            ))}
          </tr>
        </thead>
        {rows.map((r) => (
          <tbody key={r.name}>
            {r.name !== '' || r.sub !== undefined ? (
              <tr className="pb-part">
                <th scope="colgroup" colSpan={Math.max(1, w.length)}>
                  {r.name} {r.sub !== undefined ? <small>{r.sub}</small> : null}
                </th>
              </tr>
            ) : null}
            <tr>
              {w.map((d) => {
                const x = place(d.id, r.name);
                if (x === undefined) return <td key={d.id} data-none="true" aria-label="Nobody is needed" />;
                return (
                  <td key={d.id} data-missing={x.missing > 0} data-fault={short.has(x.id)} data-at={o.spot.place === x.id}>
                    <div>
                      {x.here.map((id) => (
                        <One key={id} o={o} folk={o.folk} place={x} id={id} name={w.length <= 2} />
                      ))}
                      {Array.from({ length: Math.min(3, x.missing) }, (_x, i) => (
                        <Open key={`o${i}`} o={o} place={x} />
                      ))}
                      {x.missing > 3 ? <small>+{x.missing - 3}</small> : null}
                    </div>
                  </td>
                );
              })}
            </tr>
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** Around a table, or in a group of their own. */
function Tables(o: BoardOf & { folk: ReadonlyMap<string, FolkWire> }) {
  const { p } = o;
  const round = /table/i.test(p.spec.word ?? '');
  const most = Math.max(1, ...p.places.map((x) => x.here.length));
  const ring = round && most <= 12;
  return (
    <ul className="pb-tables" data-round={ring}>
      {p.places.map((x) => (
        <li key={x.id} data-at={o.spot.place === x.id} data-many={most > 8}>
          {ring ? (
            <div className="pb-round">
              <span>
                <b>{x.col.replace(/^\D+(?=\d+$)/, '')}</b>
                <small>{x.here.length}</small>
              </span>
              {x.here.map((id, i) => (
                <i key={id} style={{ '--pb-a': `${(360 / Math.max(3, x.here.length)) * i}deg` } as React.CSSProperties}>
                  <One o={o} folk={o.folk} place={x} id={id} size={most > 8 ? 26 : 30} />
                </i>
              ))}
            </div>
          ) : (
            <>
              <p>
                <b>{x.col}</b>
                <small>{x.sum !== undefined ? x.sum.toLocaleString('en-GB') : x.here.length}</small>
              </p>
              <div>
                {x.here.map((id) => (
                  <One key={id} o={o} folk={o.folk} place={x} id={id} name={x.here.length <= 6} />
                ))}
              </div>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Clock(o: BoardOf & { folk: ReadonlyMap<string, FolkWire> }) {
  const { p } = o;
  const days = p.cols;
  const [all, setAll] = useState(false);
  return (
    <div className="pb-clock">
      {days.map((d) => {
        const mine = p.places.filter((x) => x.col === d.id);
        const last = mine.reduce((k, x, i) => (x.here.length > 0 ? i : k), 0);
        // the free ones after the last are counted, and not drawn one by one
        const shown = all ? mine : mine.slice(0, Math.max(last + 1, 3));
        return (
          <section key={d.id} aria-label={`${d.label} ${d.sub ?? ''}`}>
            {days.length > 1 ? (
              <h5>
                {d.label} {d.sub}
              </h5>
            ) : null}
            <ol>
              {shown.map((x) => (
                <li key={x.id} data-free={x.here.length === 0} data-at={o.spot.place === x.id}>
                  <time>{x.row}</time>
                  {x.here.length > 0 ? (
                    x.here.map((id) => <One key={id} o={o} folk={o.folk} place={x} id={id} name />)
                  ) : (
                    <small>free</small>
                  )}
                </li>
              ))}
            </ol>
            {shown.length < mine.length ? (
              <button type="button" className="chat-link" onClick={() => setAll(true)}>
                {mine.length - shown.length} more free after that
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

const STRING = 24;
function Beads(o: BoardOf & { folk: ReadonlyMap<string, FolkWire> }) {
  const [all, setAll] = useState(false);
  const { p } = o;
  const shown = all ? p.places : p.places.slice(0, STRING);
  return (
    <>
      <ol className="pb-beads">
        {shown.map((x) => {
          const [wd, d, m] = x.words
            .replace(/^week of /, '')
            .split(',')[0]!
            .split(' ');
          return (
            <li key={x.id} data-at={o.spot.place === x.id}>
              <div>
                {x.here.map((id) => (
                  <One key={id} o={o} folk={o.folk} place={x} id={id} />
                ))}
                {Array.from({ length: x.missing }, (_x, i) => (
                  <Open key={i} o={o} place={x} />
                ))}
              </div>
              <small>
                {p.spec.every === 'day' ? `${wd} ` : ''}
                {d} {m}
              </small>
            </li>
          );
        })}
      </ol>
      {p.places.length > shown.length ? (
        <button type="button" className="chat-link" onClick={() => setAll(true)}>
          {p.places.length - shown.length} more
        </button>
      ) : null}
    </>
  );
}

const PILE = 14;
function Piles(o: BoardOf & { folk: ReadonlyMap<string, FolkWire> }) {
  const { p } = o;
  const top = Math.max(1, ...p.places.map((x) => x.sum ?? x.here.length));
  const [open, setOpen] = useState<string | undefined>();
  return (
    <ul className="pb-piles">
      {p.places.map((x) => {
        const total = x.sum ?? x.here.length;
        const shown = open === x.id ? x.here : x.here.slice(0, PILE);
        return (
          <li key={x.id} data-at={o.spot.place === x.id}>
            <p>
              <b>{x.col}</b>
              <small>
                {x.here.length}
                {x.sum !== undefined && p.even !== undefined ? ` · ${x.sum.toLocaleString('en-GB')} ${p.even.of.toLowerCase()}` : ''}
              </small>
            </p>
            <span className="pb-long" aria-hidden="true">
              <i style={{ width: `${(total / top) * 100}%` }} />
            </span>
            <div>
              {shown.map((id) => {
                const f = o.folk.get(id);
                const here = { place: x.id, who: id };
                return (
                  <button
                    key={id}
                    type="button"
                    className="pb-block"
                    data-paint={f?.paint}
                    data-mark={markOf(o, o.folk, id)}
                    aria-pressed={same(o.spot, here)}
                    aria-label={`${f?.label ?? 'Something'}, ${x.words}`}
                    onClick={() => o.onSpot(same(o.spot, here) ? {} : here)}
                  >
                    {f?.label ?? '?'}
                  </button>
                );
              })}
              {x.here.length > shown.length ? (
                <button
                  type="button"
                  className="chat-link"
                  aria-label={`${x.here.length - shown.length} more of ${x.col}`}
                  onClick={() => setOpen(x.id)}
                >
                  +{x.here.length - shown.length}
                </button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function Board(o: BoardOf) {
  const folk = new Map(o.p.folk.map((f) => [f.id, f]));
  const View = { shifts: Week, groups: Tables, slots: Clock, turns: Beads, share: Piles }[o.p.kind];
  return (
    <div className="pb-board" data-kind={o.p.kind} data-busy={o.busy}>
      <View {...o} folk={folk} />
      {o.p.paint !== undefined ? (
        <p className="pb-key">
          {o.p.paint.kinds.map((k, i) => (
            <span key={k}>
              <i data-paint={i} />
              {k}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
