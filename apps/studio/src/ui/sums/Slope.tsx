/**
 * ADR 0160 — the answer along one number, to be pulled: where it is short, where something is left, and the point where one turns into the other. Every point was
 * worked out by XO; pulling only looks from one to the next, and nothing changes until somebody takes it.
 */
import { useId, useState } from 'react';
import type { SumCurveWire, SumTileWire } from '../../platform/wire-sums';

const [W, H, TOP, BOTTOM, SIDE] = [340, 188, 16, 26, 12];
const low = (s: string): string => (/^\p{Lu}\p{Lu}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
/** "£154 left over", "£130 short", "Tickets: 61 tickets". */
export function readOut(of: string, words: string, y: number): string {
  if (/^(?:Left over|Still there)$/.test(of)) return y < 0 ? `${words.replace('−', '')} short` : `${words} ${low(of)}`;
  if (/^More than/.test(of)) return y < 0 ? `${words.replace('−', '')} too little` : `${words} over`;
  return words.toLowerCase().includes(low(of)) ? words : `${of} ${words}`;
}
export function Slope(props: { curve: SumCurveWire; tile: SumTileWire; may: boolean; busy: boolean; onTake: (value: number) => void }) {
  const { curve: c, tile } = props;
  const id = useId();
  const nearest = (x: number): number =>
    c.points.reduce((best, p, i) => (Math.abs(p.x - x) < Math.abs(c.points[best]!.x - x) ? i : best), 0);
  const start = nearest(c.now?.x ?? c.points[0]!.x);
  const [at, setAt] = useState(start);
  const i = Math.min(at, c.points.length - 1);
  // where it stands now lies between two of the points: it is shown as it is until somebody pulls
  const moved = i !== start;
  const xs = c.points.map((p) => p.x);
  const [x0, x1] = [xs[0]!, Math.max(xs.at(-1)!, c.now?.x ?? 0)];
  const level = c.level;
  const all = [...c.points.map((p) => p.y), ...(level !== undefined ? [level] : []), ...(c.now !== undefined ? [c.now.y] : [])];
  // a price over very few runs up out of sight: what matters is around where it stands
  const usual = Math.max(
    Math.abs((c.now?.y ?? 0) - (level ?? 0)) * 6,
    Math.abs(level ?? 0) * 2,
    Math.abs(c.points.at(-1)!.y - (level ?? 0)),
  );
  let [y0, y1] = [Math.min(...all), Math.max(...all)];
  if (level === undefined && usual > 0 && y1 > usual * 1.6) y1 = usual * 1.6;
  if (y1 === y0) y1 = y0 + 1;
  const px = (x: number) => SIDE + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * SIDE);
  const py = (y: number) => H - BOTTOM - ((Math.min(y1, Math.max(y0, y)) - y0) / (y1 - y0)) * (H - TOP - BOTTOM);
  const path = c.points.map((p, k) => `${k === 0 ? 'M' : 'L'}${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`).join('');
  const shown = moved || c.now === undefined ? c.points[i]! : { ...c.points[i]!, ...c.now, xw: tile.words, yw: c.points[i]!.yw };
  const base = level === undefined ? py(y0) : py(level);
  const area = `${path}L${px(c.points.at(-1)!.x).toFixed(1)} ${base}L${px(c.points[0]!.x).toFixed(1)} ${base}Z`;
  const words = moved ? readOut(c.of, shown.yw, shown.y) : undefined;
  const hx = px(shown.x);
  const turn = c.turn !== undefined && c.turn.x >= x0 && c.turn.x <= x1 ? c.turn : undefined;
  const short = level !== undefined && y0 < level;
  const over = level !== undefined && y1 > level;
  return (
    <figure className="su-slope">
      <figcaption>
        {moved ? (
          <>
            <b>{shown.xw}</b>
            <span data-short={level !== undefined && shown.y < level - 1e-9}>{words}</span>
          </>
        ) : (
          <>
            <b>{tile.name}</b>
            <span>Pull the point</span>
          </>
        )}
      </figcaption>
      <div className="su-pull">
        <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
          {level !== undefined ? (
            <defs>
              <clipPath id={`${id}a`}>
                <rect x="0" y="0" width={W} height={Math.max(0, base)} />
              </clipPath>
              <clipPath id={`${id}b`}>
                <rect x="0" y={base} width={W} height={Math.max(0, H - base)} />
              </clipPath>
              <pattern id={`${id}c`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <path className="su-hatch" d="M0 0V7" />
              </pattern>
            </defs>
          ) : null}
          {level !== undefined ? (
            <>
              <path className="su-over" d={area} clipPath={`url(#${id}a)`} />
              <path className="su-short" d={area} clipPath={`url(#${id}b)`} />
              <path d={area} clipPath={`url(#${id}b)`} fill={`url(#${id}c)`} />
              <path className="su-level" d={`M${SIDE} ${base}H${W - SIDE}`} />
            </>
          ) : (
            <path className="su-under" d={area} />
          )}
          <path className="su-line" d={path} />
          {turn !== undefined ? (
            <>
              <path className="su-drop" d={`M${px(turn.x)} ${base}V${H - BOTTOM + 4}`} />
              <circle className="su-turn" cx={px(turn.x)} cy={base} r="5" />
              <text className="su-turn-words" x={Math.min(W - 44, Math.max(44, px(turn.x)))} y={H - 7} textAnchor="middle">
                {turn.words}
              </text>
            </>
          ) : null}
          {short && !moved ? (
            <text className="su-word" x={SIDE + 6} y={Math.min(H - BOTTOM - 8, base + 18)}>
              short
            </text>
          ) : null}
          {over && !moved ? (
            <text className="su-word" x={W - SIDE - 6} y={Math.max(TOP + 8, base - 10)} textAnchor="end">
              left over
            </text>
          ) : null}
          <path className="su-at" d={`M${hx} ${H - BOTTOM}V${py(shown.y)}`} />
          <circle className="su-hand" cx={hx} cy={py(shown.y)} r="10" />
        </svg>
        <input
          type="range"
          min={0}
          max={c.points.length - 1}
          step={1}
          value={i}
          aria-label={`Pull: ${tile.name}`}
          aria-valuetext={`${c.points[i]!.xw}: ${readOut(c.of, c.points[i]!.yw, c.points[i]!.y)}`}
          onChange={(e) => setAt(Number(e.target.value))}
        />
      </div>
      <div className="su-ends" aria-hidden="true">
        <span>{turn !== undefined && px(turn.x) < 90 ? '' : c.points[0]!.xw}</span>
        <span>{turn !== undefined && px(turn.x) > W - 90 ? '' : c.points.at(-1)!.xw}</span>
      </div>
      {moved ? (
        <div className="su-take">
          {props.may && !tile.found ? (
            <button type="button" className="ask-wait-go" disabled={props.busy} onClick={() => props.onTake(shown.x)}>
              Take {shown.xw}
            </button>
          ) : null}
          <button type="button" className="chat-link" onClick={() => setAt(start)}>
            Back to {tile.words}
          </button>
        </div>
      ) : null}
    </figure>
  );
}
