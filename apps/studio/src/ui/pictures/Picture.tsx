import { useCallback, useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import type { PictureWire, PointWire, UnitWire } from '../../platform/wire-pictures';
import '../../styles/pictures.css';

/** ADR 0131 — draws what the platform worked out: a number, bars, a line over time or a table. It adds nothing up itself. */

const locale = (u: UnitWire) => (u.grouping === 'indian' ? 'en-IN' : 'en-GB');
const around = (u: UnitWire, s: string, minus: boolean) =>
  `${minus ? '−' : ''}${u.kind === 'money' ? (u.sign ?? '') : ''}${s}${u.kind === 'percent' ? '%' : ''}`;
/** As it is read out: £16,455; 37.5; 12%. */
export function figure(n: number | null | undefined, u: UnitWire): string {
  if (n === null || n === undefined) return 'nothing';
  const large = u.kind === 'money' && Math.abs(n) >= 1000;
  const s = Math.abs(n).toLocaleString(locale(u), {
    minimumFractionDigits: large || Number.isInteger(n) ? 0 : Math.min(u.places, u.kind === 'money' ? 2 : 0),
    maximumFractionDigits: large ? 0 : u.places,
  });
  return around(u, s, n < 0);
}
/** As it stands beside a line, where there is little room: £16.5k; ₹2.6L. */
export function short(n: number, u: UnitWire): string {
  const a = Math.abs(n);
  const [by, tail] =
    u.grouping === 'indian'
      ? a >= 1e7
        ? [1e7, 'Cr']
        : a >= 1e5
          ? [1e5, 'L']
          : a >= 1e4
            ? [1e3, 'k']
            : [1, '']
      : a >= 1e9
        ? [1e9, 'bn']
        : a >= 1e6
          ? [1e6, 'm']
          : a >= 1e4
            ? [1e3, 'k']
            : [1, ''];
  const x = a / by;
  return around(
    u,
    `${x.toLocaleString(locale(u), { maximumFractionDigits: by === 1 ? (a < 10 ? 1 : 0) : x < 100 ? 1 : 0 })}${tail}`,
    n < 0,
  );
}
/** How far it moved: "12% up". Nothing where there was nothing to move from. */
export function moved(
  now: number | null | undefined,
  was: number | null | undefined,
): { readonly up: boolean; readonly text: string } | undefined {
  if (now === null || now === undefined || was === null || was === undefined || was === 0) return undefined;
  const p = ((now - was) / Math.abs(was)) * 100;
  const s = Math.abs(p) >= 10 ? Math.round(Math.abs(p)) : Math.round(Math.abs(p) * 10) / 10;
  return { up: p >= 0, text: s === 0 ? 'the same' : `${s.toLocaleString('en-GB')}%` };
}
export function Moved(props: { readonly now: number | null | undefined; readonly was: number | null | undefined; readonly from?: string }) {
  const m = moved(props.now, props.was);
  if (m === undefined) return null;
  return (
    <span className="pic-moved" data-way={m.text === 'the same' ? 'same' : m.up ? 'up' : 'down'}>
      {m.text === 'the same' ? null : (
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d={m.up ? 'M5 1l4 7H1z' : 'M5 9L1 2h8z'} fill="currentColor" />
        </svg>
      )}
      <span className="visually-hidden">{m.text === 'the same' ? '' : m.up ? 'up ' : 'down '}</span>
      {m.text}
      {props.from !== undefined ? <small>{m.text === 'the same' ? `as ${props.from}` : `from ${props.from}`}</small> : null}
    </span>
  );
}
const TIME_KEY = /^(?:\d{4}-\d\d-\d\d|w\d|m\d{1,2})$/;
export const overTime = (p: PictureWire): boolean => (p.points ?? []).length > 0 && p.points!.every((x) => TIME_KEY.test(x.key));
type Pick = (key: string) => void;

function useWidth(): [(el: HTMLElement | null) => void, number] {
  const [w, setW] = useState(560);
  const ro = useRef<ResizeObserver | undefined>(undefined);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    if (el === null) return;
    if (el.clientWidth > 0) setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    ro.current = new ResizeObserver(([e]) => {
      if (e !== undefined && e.contentRect.width > 0) setW(Math.round(e.contentRect.width));
    });
    ro.current.observe(el);
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, w];
}
/** Round steps that cover from 0 to the highest: at most four lines. */
function ticksFor(low: number, high: number): number[] {
  const span = high - low || 1;
  const raw = span / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let t = Math.floor(low / step) * step; t < high + step * 0.999; t += step) out.push(Math.round(t / step) * step);
  return out;
}

// ---- the kinds -----------------------------------------------------------------------------------------------------------------------

function BigNumber(props: { p: PictureWire }) {
  const { p } = props;
  const most = Math.max(Math.abs(p.value ?? 0), Math.abs(p.was ?? 0));
  return p.was === undefined || p.was === null || most === 0 ? null : (
    <div className="pic-two" role="img" aria-label={`${p.now}: ${figure(p.value, p.unit)}. ${p.then}: ${figure(p.was, p.unit)}.`}>
      {[
        [p.now ?? 'Now', p.value ?? 0, true],
        [p.then ?? 'Before', p.was, false],
      ].map(([label, n, now]) => (
        <div key={String(label)} className="pic-two-row" data-now={now as boolean}>
          <span className="pic-two-label">{label as string}</span>
          <span className="pic-track">
            <span className="pic-fill" style={{ width: `${Math.max(1, (Math.abs(n as number) / most) * 100)}%` }} />
          </span>
          <span className="pic-num">{figure(n as number, p.unit)}</span>
        </div>
      ))}
    </div>
  );
}

/** Things next to each other: the name, the bar and the figure on one line, so that nothing has to be looked up in a legend. */
function Bars(props: { p: PictureWire; onPick?: Pick; picked?: string; most?: number }) {
  const { p } = props;
  const points = (p.points ?? []).slice(0, props.most ?? 50);
  const change = points.some((x) => x.was !== undefined) && p.says?.includes(' in all. ') === true;
  if (change) return <Changes {...props} points={points} />;
  const top = Math.max(...points.flatMap((x) => [Math.abs(x.value ?? 0), Math.abs(x.was ?? 0)]), 1e-9);
  const marks = points.some((x) => x.mark === true);
  return (
    <>
      {points.some((x) => x.was !== undefined) ? (
        <p className="pic-key pic-key-bars">
          <span data-now="true">{p.now ?? 'Now'}</span>
          <span>{p.then ?? 'Before'}</span>
        </p>
      ) : null}
      <ul className="pic-bars" aria-label={p.title}>
        {points.map((x, i) => (
          <li key={x.key}>
            <Row
              {...(props.onPick !== undefined ? { onPick: () => props.onPick!(x.key) } : {})}
              picked={props.picked === x.key}
              label={`${x.label}: ${figure(x.value, p.unit)}`}
            >
              <span className="pic-name">{x.label}</span>
              <span className="pic-track">
                <span
                  className="pic-fill"
                  data-quiet={marks && x.mark !== true}
                  style={{
                    width: `${x.value === null ? 0 : Math.max(0.8, (Math.abs(x.value) / top) * 100)}%`,
                    animationDelay: `${Math.min(i, 10) * 35}ms`,
                  }}
                />
                {x.was !== undefined && x.was !== null ? (
                  <span className="pic-was" style={{ left: `${(Math.abs(x.was) / top) * 100}%` }} />
                ) : null}
              </span>
              <span className="pic-num">
                {figure(x.value, p.unit)}
                {x.was !== undefined ? (
                  <Moved now={x.value} was={x.was} />
                ) : x.share !== undefined && points.length > 1 ? (
                  <small>{Math.round(x.share)}%</small>
                ) : null}
              </span>
            </Row>
          </li>
        ))}
        {p.others !== undefined && props.most === undefined ? (
          <li className="pic-others">
            and {p.others.count.toLocaleString('en-GB')} more
            {p.others.value !== null ? `, ${figure(p.others.value, p.unit)} together` : ''}
          </li>
        ) : null}
      </ul>
    </>
  );
}
/** Where the difference is: to the right what went up, to the left what went down. */
function Changes(props: { p: PictureWire; points: readonly PointWire[]; onPick?: Pick; picked?: string }) {
  const by = (x: PointWire) => (x.value ?? 0) - (x.was ?? 0);
  const top = Math.max(...props.points.map((x) => Math.abs(by(x))), 1e-9);
  return (
    <ul className="pic-bars pic-changes" aria-label={props.p.title}>
      {props.points.map((x) => {
        const d = by(x);
        const w = (Math.abs(d) / top) * 50;
        const words = `${d < 0 ? '−' : '+'}${figure(Math.abs(d), props.p.unit)}`;
        return (
          <li key={x.key}>
            <Row
              {...(props.onPick !== undefined ? { onPick: () => props.onPick!(x.key) } : {})}
              picked={props.picked === x.key}
              label={`${x.label}: ${words}`}
            >
              <span className="pic-name">{x.label}</span>
              <span className="pic-track pic-middle">
                <span
                  className="pic-fill"
                  data-way={d < 0 ? 'down' : 'up'}
                  style={d < 0 ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }}
                />
              </span>
              <span className="pic-num">{words}</span>
            </Row>
          </li>
        );
      })}
    </ul>
  );
}
function Row(props: { onPick?: () => void; picked: boolean; label: string; children: React.ReactNode }) {
  return props.onPick === undefined ? (
    <div className="pic-row">{props.children}</div>
  ) : (
    <button
      type="button"
      className="pic-row"
      aria-pressed={props.picked}
      aria-label={`${props.label}. See the rows behind it`}
      onClick={props.onPick}
    >
      {props.children}
    </button>
  );
}

const H = 190;
/** Time runs along the bottom: a line, or columns where there are few of them. */
function Along(props: { p: PictureWire; onPick?: Pick; picked?: string }) {
  const { p } = props;
  const [ref, width] = useWidth();
  const [at, setAt] = useState<number | undefined>();
  const id = useId();
  const points = p.points ?? [];
  const values = points.flatMap((x) => [x.value, x.was].filter((n): n is number => typeof n === 'number'));
  const ticks = ticksFor(Math.min(0, ...values), Math.max(0, ...values));
  const [lo, hi] = [ticks[0]!, ticks[ticks.length - 1]!];
  const left = Math.max(...ticks.map((t) => short(t, p.unit).length)) * 7 + 10;
  const [w, plot] = [Math.max(width, 220), Math.max(width, 220) - left - 8];
  const columns = p.as === 'bars';
  const step = plot / Math.max(1, columns ? points.length : points.length - 1 || 1);
  const x = (i: number) => left + (columns ? step * (i + 0.5) : points.length === 1 ? plot / 2 : step * i);
  const y = (n: number) => 12 + (H - 36) * (1 - (n - lo) / (hi - lo || 1));
  const line = (of: (q: PointWire) => number | null | undefined) => {
    let d = '';
    let open = false;
    points.forEach((q, i) => {
      const n = of(q);
      if (n === null || n === undefined) open = false;
      else {
        d += `${open ? 'L' : 'M'}${x(i).toFixed(1)} ${y(n).toFixed(1)}`;
        open = true;
      }
    });
    return d;
  };
  // the area under each unbroken stretch
  const area: string[] = [];
  for (let i = 0; i < points.length;) {
    let j = i;
    while (j < points.length && points[j]!.value !== null) j++;
    if (j - i > 1)
      area.push(
        `M${x(i)} ${y(Math.max(lo, 0))}${points
          .slice(i, j)
          .map((q, k) => `L${x(i + k).toFixed(1)} ${y(q.value!).toFixed(1)}`)
          .join('')}L${x(j - 1)} ${y(Math.max(lo, 0))}Z`,
      );
    i = Math.max(j, i + 1);
  }
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plot / 66))));
  const near = (e: PointerEvent<SVGSVGElement>): number => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / (box.width || 1)) * w - left;
    return Math.min(points.length - 1, Math.max(0, columns ? Math.floor(px / step) : Math.round(px / step)));
  };
  const seen = at !== undefined ? points[at] : undefined;
  const going = points.findIndex((q) => q.open === true);
  const last = points.reduce((a, q, i) => (q.value !== null ? i : a), -1);
  const hasWas = points.some((q) => q.was !== undefined && q.was !== null);
  return (
    <div ref={ref} className="pic-along">
      {hasWas ? (
        <p className="pic-key">
          <span data-now="true">{p.now ?? 'Now'}</span>
          <span>{p.then ?? 'Before'}</span>
        </p>
      ) : null}
      <svg
        viewBox={`0 0 ${w} ${H}`}
        width="100%"
        height={H}
        role="img"
        aria-labelledby={id}
        data-pick={props.onPick !== undefined}
        onPointerMove={(e) => setAt(near(e))}
        onPointerLeave={() => setAt(undefined)}
        onClick={(e) => props.onPick?.(points[near(e as unknown as PointerEvent<SVGSVGElement>)]!.key)}
      >
        <title id={id}>{`${p.title}. ${p.says ?? ''}`}</title>
        {ticks.map((t) => (
          <g key={t}>
            <line className="pic-grid" x1={left} x2={w - 4} y1={y(t)} y2={y(t)} data-zero={t === 0} />
            <text className="pic-tick" x={left - 8} y={y(t) + 4} textAnchor="end">
              {short(t, p.unit)}
            </text>
          </g>
        ))}
        {columns
          ? points.map((q, i) => {
              if (q.value === null) return null;
              const [a, b] = [y(Math.max(q.value, 0)), y(Math.min(q.value, 0))];
              const cw = Math.min(34, Math.max(3, step - Math.max(2, step * 0.28)));
              return (
                <rect
                  key={q.key}
                  className="pic-col"
                  data-quiet={points.some((m) => m.mark === true) && q.mark !== true}
                  data-open={q.open === true}
                  data-on={at === i || props.picked === q.key}
                  x={x(i) - cw / 2}
                  y={a}
                  width={cw}
                  height={Math.max(1, b - a)}
                  rx={Math.min(4, cw / 2)}
                />
              );
            })
          : null}
        {!columns ? (
          <>
            {area.map((d) => (
              <path key={d} className="pic-area" d={d} />
            ))}
            {hasWas ? <path className="pic-line-was" d={line((q) => q.was)} /> : null}
            <path className="pic-line" d={line((q) => (q.open === true ? null : q.value))} />
            {going > 0 && points[going]!.value !== null && points[going - 1]!.value !== null ? (
              <path
                className="pic-line pic-line-open"
                d={`M${x(going - 1)} ${y(points[going - 1]!.value!)}L${x(going)} ${y(points[going]!.value!)}`}
              />
            ) : null}
            {points.map((q, i) =>
              // a day alone between two gaps would otherwise not be seen
              q.value !== null && (points[i - 1]?.value ?? null) === null && (points[i + 1]?.value ?? null) === null ? (
                <circle key={q.key} className="pic-dot" cx={x(i)} cy={y(q.value)} r="3" />
              ) : null,
            )}
            {points.map((q, i) =>
              q.mark === true && q.value !== null ? <circle key={q.key} className="pic-dot" cx={x(i)} cy={y(q.value)} r="5" /> : null,
            )}
            {last >= 0 ? <circle className="pic-dot" cx={x(last)} cy={y(points[last]!.value!)} r="4" /> : null}
          </>
        ) : null}
        {seen !== undefined && at !== undefined ? (
          <>
            <line className="pic-cross" x1={x(at)} x2={x(at)} y1={8} y2={H - 24} />
            {!columns && seen.value !== null ? <circle className="pic-dot" cx={x(at)} cy={y(seen.value)} r="5" /> : null}
          </>
        ) : null}
        {points.map((q, i) =>
          i % every === 0 ? (
            <text
              key={q.key}
              className="pic-tick"
              x={x(i)}
              y={H - 6}
              textAnchor={!columns && i === 0 ? 'start' : !columns && i === points.length - 1 ? 'end' : 'middle'}
            >
              {q.label}
            </text>
          ) : null,
        )}
      </svg>
      {seen !== undefined && at !== undefined ? (
        <p className="pic-tip" style={{ left: `${Math.min(86, Math.max(14, (x(at) / w) * 100))}%` }}>
          <b>{figure(seen.value, p.unit)}</b>
          <span>
            {seen.label}
            {seen.open === true ? ' so far' : ''}
          </span>
          {seen.was !== undefined ? <span>was {figure(seen.was, p.unit)}</span> : null}
        </p>
      ) : null}
    </div>
  );
}
export function Rows(props: { columns: readonly string[]; rows: readonly (readonly string[])[]; label: string }) {
  return (
    <div className="pic-rows" tabIndex={0} role="region" aria-label={props.label}>
      <table>
        <thead>
          <tr>
            {props.columns.map((c, i) => (
              <th key={`${c}-${i}`} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, k) => (
                <td key={k} data-num={/^[-−(]?[₹$€£¥]?\s?[\d,.]+%?\)?$/.test(v.trim())}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function PictureBody(props: { picture: PictureWire; onPick?: Pick; picked?: string }) {
  const { picture: p } = props;
  if (p.as === 'number') return <BigNumber p={p} />;
  if (p.as === 'table') {
    if (p.points !== undefined)
      return (
        <Rows
          label={p.title}
          columns={['', p.now ?? 'Figure', ...(p.then !== undefined ? [p.then] : []), 'Rows']}
          rows={p.points.map((x) => [
            x.label,
            figure(x.value, p.unit),
            ...(p.then !== undefined ? [figure(x.was, p.unit)] : []),
            x.rows.toLocaleString('en-GB'),
          ])}
        />
      );
    return p.rows === undefined || p.rows.length === 0 ? null : <Rows label={p.title} columns={p.columns ?? []} rows={p.rows} />;
  }
  return overTime(p) ? <Along {...props} p={p} /> : <Bars {...props} p={p} />;
}

/** A picture at a glance: its shape and its one figure. For a tile that opens it. */
export function Glance(props: { picture: PictureWire }) {
  const { picture: p } = props;
  const points = (p.points ?? []).filter((x) => x.value !== null);
  if (p.as === 'number' || points.length === 0) return p.was !== undefined ? <BigNumber p={p} /> : null;
  const hi = Math.max(...points.map((x) => x.value!), 0);
  const lo = Math.min(...points.map((x) => x.value!), 0);
  const y = (n: number) => 58 - ((n - lo) / (hi - lo || 1)) * 52;
  if (overTime(p) && p.as !== 'bars') {
    const x = (i: number) => (points.length === 1 ? 100 : (i / (points.length - 1)) * 196 + 2);
    const d = points.map((q, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(q.value!).toFixed(1)}`).join('');
    return (
      <svg className="pic-glance" viewBox="0 0 200 62" preserveAspectRatio="none" aria-hidden="true">
        <path className="pic-area" d={`${d}L${x(points.length - 1)} 60L${x(0)} 60Z`} />
        <path className="pic-line" d={d} vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  if (overTime(p)) {
    const w = 200 / points.length;
    return (
      <svg className="pic-glance" viewBox="0 0 200 62" preserveAspectRatio="none" aria-hidden="true">
        {points.map((q, i) => (
          <rect
            key={q.key}
            className="pic-col"
            x={i * w + w * 0.14}
            width={w * 0.72}
            y={y(q.value!)}
            height={Math.max(1, 60 - y(q.value!))}
            rx="2"
          />
        ))}
      </svg>
    );
  }
  return (
    <span className="pic-mini" aria-hidden="true">
      {points.slice(0, 4).map((q) => (
        <span key={q.key} className="pic-mini-row">
          <span className="pic-name">{q.label}</span>
          <span className="pic-track">
            <span className="pic-fill" style={{ width: `${Math.max(2, (Math.abs(q.value!) / (hi || 1)) * 100)}%` }} />
          </span>
        </span>
      ))}
    </span>
  );
}
/** The figure a tile leads with: all of it, a usual one, or the one that is first. */
export function headline(p: PictureWire): string | undefined {
  if (p.as === 'table' && p.points === undefined) return `${p.from.rows.toLocaleString('en-GB')} rows`;
  if (p.value !== undefined && p.value !== null) return figure(p.value, p.unit);
  const first = p.points?.[0];
  return first === undefined || first.value === null ? undefined : `${figure(first.value, p.unit)}`;
}
