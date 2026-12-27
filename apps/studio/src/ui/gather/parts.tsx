/** ADR 0146 — the pictures of asking people for something: a ring for each of them, a sign for each kind of answer, and their page in a phone. */
import { useState } from 'react';
import type { AnswerKindWire } from '../../platform/wire-gather';

export type Part = 'missing' | 'in' | 'look' | 'cannot';
export const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;
export const dayWords = (d: string) =>
  new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
export const initials = (s: string): string => {
  const w = s
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((x) => x !== '');
  return ((w[0]?.charAt(0) ?? '?') + (w.length > 1 ? w.at(-1)!.charAt(0) : '')).toUpperCase();
};

/** Somebody as a ring with a part for each thing: it closes as they give it. A tick stands in it once everything is there. */
export function Ring(props: { parts: readonly Part[]; size?: number; text?: string; done?: boolean; off?: boolean; dot?: boolean }) {
  const size = props.size ?? 44;
  const k = Math.max(1, props.parts.length);
  const w = 4.6;
  const r = 20 - w / 2;
  const around = 2 * Math.PI * r;
  const gap = k === 1 ? 0 : Math.min(3.4, around / k / 3);
  const seg = around / k - gap;
  return (
    <svg className="ga-ring" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" data-off={props.off === true}>
      {props.parts.map((p, i) => (
        <circle
          key={i}
          data-part={p}
          cx="20"
          cy="20"
          r={r}
          strokeWidth={w}
          strokeDasharray={`${seg} ${around - seg}`}
          strokeDashoffset={-(i * (seg + gap) + gap / 2)}
          transform="rotate(-90 20 20)"
        />
      ))}
      {props.done === true ? (
        <path className="ga-tick" d="M13.4 20.6l4.6 4.6 8.8-9.8" />
      ) : props.text !== undefined ? (
        <text x="20" y="20.6" textAnchor="middle" dominantBaseline="central">
          {props.text}
        </text>
      ) : null}
      {props.dot === true ? <circle className="ga-seen" cx="33.5" cy="6.5" r="4.5" /> : null}
    </svg>
  );
}

const ART: Readonly<Record<AnswerKindWire, React.ReactNode>> = {
  text: <path d="M4 18l4.5-12h1L14 18M5.8 13.6h6.4M20 18v-7.5M20 13.2a3 3 0 1 0 0 2.6" />,
  long: <path d="M4 6h16M4 10.5h16M4 15h16M4 19.5h9" />,
  number: <path d="M5 8.5L7.5 6v12M12.5 8.6a3.2 3.2 0 1 1 5.6 2.6L12.5 18h7" />,
  date: <path d="M5 6.5h14v13H5zM5 10.5h14M9 4v4M15 4v4M9 14h2.5v2.5H9z" />,
  time: <path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.4l3 1.8" />,
  yes_no: <path d="M3.5 12.5l3.2 3.2L12 9M15 9.5l5.5 5.5M20.5 9.5L15 15" />,
  choice: (
    <>
      <circle cx="6.5" cy="7" r="2.6" />
      <circle cx="6.5" cy="17" r="2.6" />
      <path d="M12.5 7H20M12.5 17H20" />
      <circle className="ga-dot" cx="6.5" cy="7" r="1" />
    </>
  ),
  email: <path d="M4 6h16v12H4zM4.5 7l7.5 6 7.5-6" />,
  phone: <path d="M8 3.5h8a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM10.5 17.5h3" />,
  file: <path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4zM12 10a3.4 3.4 0 1 0 0 6.8A3.4 3.4 0 0 0 12 10z" />,
};
export const KIND_WORDS: Readonly<Record<AnswerKindWire, string>> = {
  text: 'A few words',
  long: 'More words',
  number: 'A number',
  date: 'A day',
  time: 'A time',
  yes_no: 'Yes or no',
  choice: 'A choice',
  email: 'An email address',
  phone: 'A phone number',
  file: 'A photo or file',
};
export const KindArt = (props: { kind: AnswerKindWire; size?: number }) => (
  <svg className="ga-kind" width={props.size ?? 24} height={props.size ?? 24} viewBox="0 0 24 24" aria-hidden="true">
    {ART[props.kind]}
  </svg>
);

/** Their page, as they will see it, in a phone. It is the page itself: a tap goes to the next thing on it. */
export function Phone(props: { pages: readonly string[]; who: string }) {
  const [at, setAt] = useState(0);
  const last = props.pages.length - 1;
  const i = Math.min(at, last);
  if (last < 0) return null;
  return (
    <figure className="ga-phone">
      <div className="ga-phone-case">
        <iframe key={i} title={`Their page, ${i + 1} of ${last + 1}`} sandbox="" srcDoc={props.pages[i]} tabIndex={-1} />
        <button
          type="button"
          className="ga-phone-tap"
          aria-label={i === last ? 'Back to the first page' : `Next page, ${i + 2} of ${last + 1}`}
          onClick={() => setAt(i === last ? 0 : i + 1)}
        />
      </div>
      <div className="ga-phone-dots" role="group" aria-label="Pages">
        {props.pages.map((_p, k) => (
          <button key={k} type="button" aria-label={`Page ${k + 1}`} aria-pressed={k === i} onClick={() => setAt(k)}>
            <i />
          </button>
        ))}
      </div>
      <figcaption>{props.who}</figcaption>
    </figure>
  );
}
