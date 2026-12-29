/** ADR 0171 — the days of a routine as a wall of tiles, one time it was gone through, and how a reading went against its limits. */
import { useEffect, useId, useState } from 'react';
import type { CellWire, RoutineWire, RunWire, StepWire } from '../../platform/wire-routines';

import { dayShort, n } from '../placing/parts';
import { useSession } from '../session';
import { DAY_LETTERS, StandTile } from './parts';

const weekday = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
export function Wall(props: { r: RoutineWire; at: string | undefined; onAt: (key: string) => void }) {
  const { r } = props;
  const { how, cells, times } = r.wall;
  if (cells.length === 0) return null;
  const key = (c: CellWire) => `${c.day}/${c.slot ?? 0}`;
  const tile = (c: CellWire) => (
    <button
      key={key(c)}
      type="button"
      className="ro-cell"
      aria-label={c.says}
      aria-pressed={props.at === key(c)}
      disabled={c.stand === 'ahead' || c.stand === 'before'}
      onClick={() => props.onAt(key(c))}
    >
      <StandTile stand={c.stand} now={c.day === r.today} size={how === 'times' ? 20 : 34} />
    </button>
  );
  if (how === 'weeks') {
    const weeks = new Map<string, (CellWire | undefined)[]>();
    for (const c of cells) {
      const monday = new Date(Date.parse(`${c.day}T00:00:00Z`) - weekday(c.day) * 86_400_000).toISOString().slice(0, 10);
      const w = weeks.get(monday) ?? Array.from({ length: 7 }, () => undefined);
      w[weekday(c.day)] = c;
      weeks.set(monday, w);
    }
    // weeks before it was in use say nothing
    const all = [...weeks].filter(([, w]) => w.some((c) => c !== undefined && c.stand !== 'before'));
    return (
      <div className="ro-wall" role="group" aria-label="The days">
        <div aria-hidden="true">
          <span />
          {DAY_LETTERS.map((d, i) => (
            <b key={i}>{d}</b>
          ))}
        </div>
        {all.map(([monday, w]) => (
          <div key={monday}>
            <small aria-hidden="true">{dayShort(monday).split(' ').slice(1).join(' ')}</small>
            {w.map((c, i) => (c === undefined ? <i key={i} /> : tile(c)))}
          </div>
        ))}
      </div>
    );
  }
  if (how === 'times') {
    const days = [...new Set(cells.map((c) => c.day))].filter((d) => cells.some((c) => c.day === d && c.stand !== 'before'));
    return (
      <div className="ro-times" role="group" aria-label="The days" data-many={days.length > 9}>
        {times.map((t, slot) => (
          <div key={t}>
            <small>{t}</small>
            {days.map((d) => {
              const c = cells.find((x) => x.day === d && (x.slot ?? 0) === slot);
              return c === undefined ? <i key={d} /> : tile(c);
            })}
          </div>
        ))}
        <div aria-hidden="true">
          <small />
          {days.map((d) => (
            <b key={d}>{Number(d.slice(8, 10))}</b>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="ro-row" role="group" aria-label="The times">
      {cells
        .filter((c) => c.stand !== 'before')
        .map((c) => (
          <span key={key(c)}>
            {tile(c)}
            <small aria-hidden="true">{dayShort(c.day).split(' ').slice(1).join(' ')}</small>
          </span>
        ))}
    </div>
  );
}

/** A photo somebody took at a step, small; a tap opens it. */
function Photo(props: { ws: string; sourceId: string; name: string }) {
  const { client } = useSession();
  const [url, setUrl] = useState<string | undefined>();
  const { ws, sourceId } = props;
  useEffect(() => {
    let live = true;
    let made: string | undefined;
    void client.downloadSource(ws, sourceId).then((x) => {
      if (!x.ok || !live) return;
      made = URL.createObjectURL(x.value.blob);
      setUrl(made);
    });
    return () => {
      live = false;
      if (made !== undefined) URL.revokeObjectURL(made);
    };
  }, [client, ws, sourceId]);
  return url === undefined ? (
    <span className="ro-photo" />
  ) : (
    <a className="ro-photo" href={url} target="_blank" rel="noreferrer" aria-label={`Open ${props.name}`}>
      <img src={url} alt={props.name} />
    </a>
  );
}
const hour = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** One time it was gone through: what was worth a look first, the rest with one tap. */
export function RunView(props: { ws: string; run: RunWire; lit?: string | undefined }) {
  const { run } = props;
  const [all, setAll] = useState(false);
  const worth = run.answers.filter(
    (a) => a.odd || a.skipped !== undefined || a.note !== undefined || a.files.length > 0 || a.step === props.lit,
  );
  const rest = run.answers.length - worth.length;
  const shown = all ? run.answers : worth;
  return (
    <section className="ro-run" aria-label={run.for !== undefined ? `For ${run.for}` : `On ${run.when}`}>
      <header>
        <StandTile stand={run.stand} size={26} />
        <p>
          <b>{run.for ?? run.when.charAt(0).toUpperCase() + run.when.slice(1)}</b>
          <small>
            {[run.who.join(', '), run.done !== undefined ? `finished at ${hour(run.done)}` : `${run.count.done} of ${run.count.of}`]
              .filter((s) => s !== '')
              .join(' · ')}
          </small>
        </p>
      </header>
      {shown.length > 0 ? (
        <ul>
          {shown.map((a) => (
            <li key={a.step} data-odd={a.odd} data-left={a.skipped !== undefined} data-lit={a.step === props.lit}>
              <span>
                {a.text}
                <b>{a.skipped !== undefined ? 'Left out' : a.files.length > 0 ? '' : a.says.charAt(0).toUpperCase() + a.says.slice(1)}</b>
                {a.skipped !== undefined && a.skipped !== '' ? <small>“{a.skipped}”</small> : null}
                {a.note !== undefined ? <small>“{a.note}”</small> : null}
              </span>
              {a.files.map((f) => (
                <Photo key={f.sourceId} ws={props.ws} sourceId={f.sourceId} name={f.name} />
              ))}
            </li>
          ))}
        </ul>
      ) : null}
      {!all && rest > 0 ? (
        <button type="button" className="chat-link" onClick={() => setAll(true)}>
          {worth.length === 0 ? `All ${n(rest, 'step')}, nothing odd` : `${rest} more, as they should be`}
        </button>
      ) : null}
    </section>
  );
}

const W = 320;
const H = 112;
const plain = (v: number) => (Math.round(v * 100) / 100).toLocaleString('en-GB');
/** How a reading went: the line, the part of it that is right, and each time it was not. */
export function Readings(props: { step: StepWire; wide?: boolean }) {
  const { step: s } = props;
  const [at, setAt] = useState<number | undefined>();
  const id = useId();
  const l = s.reads;
  if (l.length < 2) return null;
  const v = [...l.map((x) => x.value), ...(s.min !== undefined ? [s.min] : []), ...(s.max !== undefined ? [s.max] : [])];
  const [lo, hi] = [Math.min(...v), Math.max(...v)];
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.16;
  const [a, b] = [lo - pad, hi + pad];
  const x = (i: number) => 10 + (i / (l.length - 1)) * (W - 20);
  const y = (n: number) => 8 + (1 - (n - a) / (b - a)) * (H - 26);
  const unit = s.unit === undefined ? '' : /^[°%]/.test(s.unit) ? ` ${s.unit}` : ` ${s.unit}`;
  const i = at ?? l.length - 1;
  const p = l[i]!;
  const near = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(l.length - 1, Math.round((((e.clientX - box.left) / box.width) * W - 10) / ((W - 20) / (l.length - 1))))));
  };
  return (
    <figure className="ro-reads">
      <figcaption id={id}>
        <span>{s.text}</span>
        <b data-odd={p.odd}>
          {plain(p.value)}
          {unit}
        </b>
        <small>
          {dayShort(p.day)}
          {p.odd ? ' · outside' : ''}
        </small>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${s.text}: ${s.readsSays ?? ''}`}
        onPointerMove={near}
        onPointerDown={near}
        onPointerLeave={() => setAt(undefined)}
      >
        {s.min !== undefined || s.max !== undefined ? (
          <rect
            className="ro-band"
            x="0"
            width={W}
            y={s.max === undefined ? 2 : y(s.max)}
            height={(s.min === undefined ? H - 16 : y(s.min)) - (s.max === undefined ? 2 : y(s.max))}
          />
        ) : null}
        {s.max !== undefined ? <path className="ro-edge" d={`M0 ${y(s.max)}H${W}`} /> : null}
        {s.min !== undefined ? <path className="ro-edge" d={`M0 ${y(s.min)}H${W}`} /> : null}
        <path className="ro-line" d={l.map((r, k) => `${k === 0 ? 'M' : 'L'}${x(k).toFixed(1)} ${y(r.value).toFixed(1)}`).join('')} />
        <path className="ro-at" d={`M${x(i)} 4V${H - 16}`} />
        {l.map((r, k) => (r.odd || k === i ? <circle key={k} data-odd={r.odd} cx={x(k)} cy={y(r.value)} r={k === i ? 5 : 4.4} /> : null))}
        <text x="2" y={H - 3}>
          {dayShort(l[0]!.day).split(' ').slice(1).join(' ')}
        </text>
        <text x={W - 2} y={H - 3} textAnchor="end">
          {dayShort(l.at(-1)!.day).split(' ').slice(1).join(' ')}
        </text>
      </svg>
      <p>
        {s.readsSays}
        {s.min !== undefined || s.max !== undefined ? (
          <span>
            <i aria-hidden="true" /> {s.asks.replace(/^a number, /, 'right: ')}
          </span>
        ) : null}
      </p>
      <table className="visually-hidden" aria-labelledby={id}>
        <tbody>
          {l.map((r, k) => (
            <tr key={k}>
              <th scope="row">{dayShort(r.day)}</th>
              <td>
                {plain(r.value)}
                {unit}
                {r.odd ? ', outside' : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
export const Legend = (props: { r: RoutineWire }) => {
  const has = new Set(props.r.wall.cells.map((c) => c.stand));
  const all = (
    [
      ['done', 'done'],
      ['odd', 'something odd'],
      ['part', 'not finished'],
      ['missed', 'not done'],
    ] as const
  ).filter(([s]) => has.has(s));
  return all.length < 2 ? null : (
    <p className="ro-legend">
      {all.map(([s, w]) => (
        <span key={s}>
          <StandTile stand={s} size={18} /> {w}
        </span>
      ))}
    </p>
  );
};
