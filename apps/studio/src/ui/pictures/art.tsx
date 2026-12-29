/** ADR 0132 — a small picture for each thing XO does. Decorative: the words beside them carry the meaning. */
import type { ReactNode } from 'react';

const S = (p: { children: ReactNode }) => (
  <svg className="art" viewBox="0 0 120 68" aria-hidden="true" focusable="false">
    {p.children}
  </svg>
);
const card = (x: number, y: number, w: number, h: number, on = false) => (
  <rect className={on ? 'art-on' : 'art-card'} x={x} y={y} width={w} height={h} rx="5" />
);
const lines = (x: number, y: number, ws: readonly number[], gap = 7) =>
  ws.map((w, i) => <rect key={i} className="art-quiet" x={x} y={y + i * gap} width={w} height="3" rx="1.5" />);

export const ART = {
  sheet: (
    <S>
      {card(18, 6, 84, 56)}
      {[0, 1, 2, 3, 4].map((r) =>
        [0, 1, 2, 3].map((c) => (
          <rect
            key={`${r}${c}`}
            className={(c === 1 && r % 2 === 0) || (c === 3 && r === 1) ? 'art-1' : c === 2 && r > 2 ? 'art-2' : 'art-quiet'}
            x={24 + c * 19}
            y={13 + r * 9.5}
            width="15"
            height="5"
            rx="1.5"
          />
        )),
      )}
    </S>
  ),
  slope: (
    <S>
      <path className="art-quiet" d="M14 40H54L14 60z" />
      <path className="art-2" d="M54 40H106V14z" />
      <path className="art-line-1" d="M14 40h92M14 60L106 14" />
      <circle className="art-1" cx="54" cy="40" r="6" />
    </S>
  ),
  towers: (
    <S>
      <path className="art-line-1" d="M14 62h92" />
      <path className="art-quiet" d="M20 62V38h20v24zM80 62V44h20v18z" />
      <path className="art-1" d="M50 62V42h20v20z" />
      <path className="art-2" d="M50 40V22h20v18z" />
      <path className="art-line-1" d="M50 17l5 -7l5 5l5 -5l5 7z" />
    </S>
  ),
  rope: (
    <S>
      <path className="art-line-1" d="M18 24Q58 62 98 24" />
      {[38, 58, 78].map((x, i) => (
        <circle key={x} className={i === 2 ? 'art-quiet' : 'art-1'} cx={x} cy={i === 1 ? 43 : 38.5} r="5" />
      ))}
      <path className="art-2" d="M98 62V10h14l-4 5 4 5H100v42z" />
      <circle className="art-1" cx="18" cy="24" r="5" />
    </S>
  ),
  rota: (
    <S>
      {card(14, 6, 92, 56)}
      {[0, 1, 2, 3, 4].map((c) =>
        [0, 1].map((r) => (
          <circle
            key={`${c}${r}`}
            className={(c + r) % 3 === 0 ? 'art-1' : (c + r) % 3 === 1 ? 'art-2' : 'art-quiet'}
            cx={26 + c * 17}
            cy={26 + r * 20}
            r="6.5"
          />
        )),
      )}
      {[0, 1, 2, 3, 4].map((c) => (
        <rect key={c} className="art-quiet" x={21 + c * 17} y="11" width="10" height="3" rx="1.5" />
      ))}
    </S>
  ),
  numbers: (
    <S>
      {[
        [18, 26],
        [36, 38],
        [54, 20],
        [72, 46],
        [90, 32],
      ].map(([x, h], i) => (
        <rect key={x} className={i === 3 ? 'art-1' : 'art-1q'} x={x} y={60 - h!} width="12" height={h} rx="3" />
      ))}
      <path className="art-line-2" d="M12 40L32 30L52 36L74 12L106 20" />
      <circle className="art-2" cx="74" cy="12" r="4" />
    </S>
  ),
  business: (
    <S>
      <path className="art-line" d="M60 34L26 18M60 34L94 16M60 34L30 54M60 34L92 52" />
      <circle className="art-1" cx="60" cy="34" r="11" />
      <circle className="art-card" cx="26" cy="18" r="8" />
      <circle className="art-3" cx="94" cy="16" r="7" />
      <circle className="art-2" cx="30" cy="54" r="7" />
      <circle className="art-card" cx="92" cy="52" r="8" />
    </S>
  ),
  waiting: (
    <S>
      {card(34, 8, 56, 34)}
      {card(29, 14, 62, 36)}
      {card(24, 20, 68, 40, true)}
      {lines(32, 28, [34, 24])}
      <rect className="art-2" x="32" y="44" width="24" height="9" rx="4.5" />
      <rect className="art-quiet" x="60" y="44" width="20" height="9" rx="4.5" />
    </S>
  ),
  goal: (
    <S>
      <circle className="art-ring" cx="54" cy="36" r="25" />
      <circle className="art-ring" cx="54" cy="36" r="15" />
      <circle className="art-1" cx="54" cy="36" r="6" />
      <path className="art-line-2" d="M56 34L92 10M92 10l-2 9M92 10l-9 1" />
    </S>
  ),
  work: (
    <S>
      <path className="art-line" d="M30 34H90" />
      <rect className="art-card" x="12" y="24" width="24" height="20" rx="6" />
      <rect className="art-1" x="48" y="24" width="24" height="20" rx="6" />
      <path className="art-ink" d="M56 29l9 5-9 5z" />
      <rect className="art-2" x="84" y="24" width="24" height="20" rx="6" />
      <path className="art-line-ink" d="M91 34l4 4 7-8" />
    </S>
  ),
  beside: (
    <S>
      {card(14, 12, 40, 46)}
      {card(66, 12, 40, 46, true)}
      {lines(21, 21, [26, 18, 24, 14])}
      {lines(73, 21, [26, 18, 24, 14])}
      <circle className="art-1" cx="60" cy="35" r="9" />
      <path className="art-line-ink" d="M56 32.500h8M56 37.500h8" />
    </S>
  ),
  dates: (
    <S>
      {card(26, 12, 68, 48)}
      <rect className="art-1" x="26" y="12" width="68" height="11" rx="5" />
      {[0, 1, 2, 3, 4].flatMap((x) =>
        [0, 1, 2].map((y) => (
          <circle
            key={`${x}${y}`}
            className={x === 3 && y === 1 ? 'art-2' : 'art-quiet'}
            cx={36 + x * 12}
            cy={32 + y * 10}
            r={x === 3 && y === 1 ? 5 : 2.5}
          />
        )),
      )}
    </S>
  ),
  line: (
    <S>
      <path className="art-line-2" d="M14 24H92" />
      <path className="art-line" d="M46 24C58 24 56 50 70 50H104" />
      <circle className="art-1" cx="20" cy="24" r="8" />
      <circle className="art-card" cx="46" cy="24" r="7" />
      <circle className="art-card" cx="70" cy="24" r="7" />
      <circle className="art-2" cx="96" cy="24" r="8" />
      {[78, 88, 98].map((x) => (
        <circle key={x} className="art-3" cx={x} cy="50" r="3.5" />
      ))}
    </S>
  ),
  table: (
    <S>
      <ellipse className="art-card" cx="58" cy="34" rx="28" ry="15" />
      {[
        [58, 9, 'art-1'],
        [98, 28, 'art-2'],
        [82, 57, 'art-1'],
        [34, 57, 'art-3'],
        [18, 28, 'art-1'],
      ].map(([x, y, c]) => (
        <circle key={`${x}`} className={String(c)} cx={Number(x)} cy={Number(y)} r="6.5" />
      ))}
      <path className="art-line-2" d="M54 24h8v7h-8zM76 32h7v6h-7zM33 32h7v6h-7z" />
      <path className="art-line" d="M54 38l3 3 6-7" />
    </S>
  ),
  crowd: (
    <S>
      <circle className="art-1" cx="26" cy="26" r="5" />
      <circle className="art-1" cx="38" cy="20" r="5" />
      <circle className="art-1" cx="38" cy="33" r="5" />
      <circle className="art-1" cx="50" cy="27" r="5" />
      <circle className="art-1" cx="27" cy="40" r="5" />
      <circle className="art-2" cx="74" cy="40" r="5" />
      <circle className="art-2" cx="86" cy="46" r="5" />
      <circle className="art-2" cx="75" cy="53" r="5" />
      <path className="art-line" d="M22 54h30M68 66h26M66 18h28v10H76l-6 6v-6h-4z" />
    </S>
  ),
  fineprint: (
    <S>
      <path className="art-card" d="M34 6h36l12 12v52H34z" />
      <path className="art-line" d="M42 20h20M42 30h32M42 38h28M42 54h32M42 62h18" />
      <rect className="art-1" x="41" y="43.500" width="34" height="6" rx="3" />
      <path className="art-line" d="M20 46h14M82 46h12" />
      <circle className="art-2" cx="96" cy="46" r="7" />
      <circle className="art-1" cx="17" cy="46" r="4" />
    </S>
  ),
  stations: (
    <S>
      <path className="art-line" d="M20 16h72" />
      {[20, 44, 68, 92].map((x, i) => (
        <g key={x}>
          <circle className={i === 1 ? 'art-2' : 'art-1'} cx={x} cy="16" r="6" />
          {Array.from({ length: [3, 2, 1, 2][i]! }, (_v, k) => (
            <rect
              key={k}
              className={i === 1 && k === 0 ? 'art-2' : 'art-card'}
              x={x - 8}
              y={28 + k * 11}
              width="16"
              height="8"
              rx="2.500"
            />
          ))}
        </g>
      ))}
    </S>
  ),
  wall: (
    <S>
      {Array.from({ length: 15 }, (_v, i) => (
        <rect
          key={i}
          className={i === 7 ? 'art-2' : i > 12 ? 'art-card' : i === 3 ? 'art-card' : 'art-1'}
          x={19 + (i % 5) * 16}
          y={9 + Math.floor(i / 5) * 17}
          width="12"
          height="12"
          rx="3.5"
        />
      ))}
    </S>
  ),
  follow: (
    <S>
      {card(20, 18, 46, 32)}
      <path className="art-line" d="M20 21l23 16 23-16" />
      <path className="art-line-2" d="M76 44a15 15 0 1 0-3-19M73 17v8h8" />
      <circle className="art-1" cx="88" cy="34" r="4" />
    </S>
  ),
  memory: (
    <S>
      {card(16, 14, 38, 18)}
      {card(66, 10, 38, 18, true)}
      {card(24, 40, 38, 18, true)}
      {card(72, 38, 34, 18)}
      {lines(22, 21, [24])}
      {lines(72, 17, [24])}
      {lines(30, 47, [24])}
      {lines(78, 45, [20])}
      <circle className="art-2" cx="60" cy="34" r="6" />
    </S>
  ),
  page: (
    <S>
      {card(30, 5, 60, 58)}
      <rect className="art-quiet" x="38" y="14" width="26" height="4" rx="2" />
      <rect className="art-1q" x="38" y="24" width="18" height="7" rx="2" />
      <rect className="art-quiet" x="60" y="26" width="22" height="3" rx="1.5" />
      <rect className="art-quiet" x="38" y="37" width="16" height="3" rx="1.5" />
      <rect className="art-2q" x="58" y="35" width="24" height="7" rx="3.5" />
      {lines(38, 48, [44, 26])}
      <path className="art-line-2" d="M100 20L90 44l-1 7 5-5 10-24z" />
    </S>
  ),
  people: (
    <S>
      <circle className="art-line" cx="26" cy="32" r="15" />
      <path className="art-line-2" d="M26 17a15 15 0 1 1-14.3 19.6" />
      {lines(20, 30, [12, 8], 6)}
      <circle className="art-line" cx="94" cy="32" r="15" />
      <path className="art-line-2" d="M94 17a15 15 0 1 1 0 30 15 15 0 0 1 0-30" />
      <path className="art-line-2" d="M87.5 32.5l4.6 4.6 8.6-9.6" />
      {card(48, 10, 24, 44)}
      <rect className="art-1q" x="52" y="16" width="16" height="5" rx="2" />
      {lines(52, 27, [16, 11], 6)}
      <rect className="art-2q" x="52" y="42" width="16" height="6" rx="3" />
    </S>
  ),
  papers: (
    <S>
      <rect className="art-card" x="10" y="16" width="26" height="34" rx="4" transform="rotate(-9 23 33)" />
      <rect className="art-card" x="16" y="15" width="26" height="34" rx="4" transform="rotate(5 29 32)" />
      <rect className="art-2q" x="21" y="24" width="14" height="5" rx="2" />
      {lines(21, 34, [14, 9])}
      <path className="art-line-1" d="M48 34H60M55 29l5 5-5 5" />
      {card(68, 12, 44, 44)}
      <rect className="art-1q" x="68" y="12" width="44" height="9" rx="4" />
      <rect className="art-2q" x="92" y="26" width="15" height="5" rx="2" />
      {lines(73, 27, [13, 13, 13], 9)}
      {lines(92, 36, [15, 15], 9)}
    </S>
  ),
  document: (
    <S>
      {card(34, 6, 48, 56)}
      {lines(42, 14, [30, 24])}
      <rect className="art-2q" x="42" y="30" width="22" height="9" rx="3" />
      {lines(42, 46, [32, 20])}
      <circle className="art-1" cx="84" cy="50" r="10" />
      <path className="art-line-ink" d="M79.5 50l3.5 3.5 6-7" />
    </S>
  ),
  company: (
    <S>
      {card(18, 14, 84, 42)}
      <circle className="art-3" cx="36" cy="35" r="11" />
      {lines(54, 25, [36, 26, 32], 8)}
      <circle className="art-2" cx="94" cy="20" r="5" />
    </S>
  ),
  exception: (
    <S>
      <path className="art-line" d="M14 34H48C62 34 60 16 76 16H106" />
      <path className="art-line-2" d="M48 34C62 34 60 52 76 52H92" />
      <circle className="art-1" cx="48" cy="34" r="6" />
      <circle className="art-2" cx="98" cy="52" r="7" />
    </S>
  ),
  files: (
    <S>
      <path className="art-card" d="M22 20a5 5 0 0 1 5-5h16l6 7h40a5 5 0 0 1 5 5v26a5 5 0 0 1-5 5H27a5 5 0 0 1-5-5z" />
      <path className="art-line-1" d="M58 30v18M50 41l8 8 8-8" />
    </S>
  ),
  apps: (
    <S>
      <rect className="art-card" x="14" y="12" width="20" height="20" rx="6" />
      <rect className="art-3" x="14" y="38" width="20" height="20" rx="6" />
      <rect className="art-2" x="40" y="38" width="20" height="20" rx="6" />
      <rect className="art-card" x="40" y="12" width="20" height="20" rx="6" />
      <path className="art-line-1" d="M64 35H80" />
      <path className="art-1" d="M80 24h10a11 11 0 0 1 0 22H80z" />
      <path className="art-line-1" d="M100 30h8M100 40h8" />
    </S>
  ),
  mail: (
    <S>
      {card(24, 14, 72, 42)}
      <path className="art-line-1" d="M24 18l36 24 36-24" />
      <circle className="art-2" cx="94" cy="16" r="7" />
    </S>
  ),
  assistant: (
    <S>
      <path className="art-card" d="M18 12h54a6 6 0 0 1 6 6v22a6 6 0 0 1-6 6H36l-10 9v-9h-8a6 6 0 0 1-6-6V18a6 6 0 0 1 6-6z" />
      {lines(22, 22, [40, 30])}
      <rect className="art-1" x="66" y="30" width="40" height="26" rx="8" />
      <path className="art-line-ink" d="M77 43l6 6 11-12" />
    </S>
  ),
  bring: (
    <S>
      <path className="art-card" d="M12 14h34a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H28l-8 7v-7h-8z" />
      {lines(20, 23, [22, 16])}
      <path className="art-line-2" d="M56 34h20M70 27l7 7-7 7" />
      <rect className="art-1" x="84" y="20" width="26" height="28" rx="7" />
    </S>
  ),
  leave: (
    <S>
      <path className="art-card" d="M28 30h64v24a5 5 0 0 1-5 5H33a5 5 0 0 1-5-5z" />
      <path className="art-line" d="M28 30l8-10h48l8 10" />
      <path className="art-line-1" d="M60 44V8M51 17l9-9 9 9" />
    </S>
  ),
  proof: (
    <S>
      {card(30, 8, 60, 50)}
      {lines(38, 17, [40, 30, 36])}
      <circle className="art-2" cx="80" cy="48" r="11" />
      <path className="art-line-ink" d="M75 48l4 4 7-8" />
    </S>
  ),
} as const;
export type ArtName = keyof typeof ART;
