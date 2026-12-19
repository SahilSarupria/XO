import type { ReactNode } from 'react';
import { tr } from '../../i18n/tr';

/** Small drawings for Home (design: XO Forge Home). All decorative: the words beside them carry the meaning. */
const D = {
  send: 'M5 12h14M13 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  back: 'M19 12H5M11 6l-6 6 6 6',
  down: 'M6 9l6 6 6-6',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  file: 'M6 3h9l4 4v14H6zM14 3v5h5',
} as const;

export function G(props: { name: keyof typeof D; size?: number; stroke?: number }) {
  return (
    <svg
      width={props.size ?? 18}
      height={props.size ?? 18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={props.stroke ?? 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={D[props.name]} />
    </svg>
  );
}

export type Tone = 'run' | 'wait' | 'pause' | 'bad' | 'ok' | 'off';

/** A state in words, with a tone. Colour is never the only carrier of meaning. */
export function Pill(props: { tone: Tone; children: ReactNode }) {
  return (
    <span className="hm-pill" data-tone={props.tone}>
      {props.children}
    </span>
  );
}

export function Sparkle(props: { size?: number }) {
  const size = props.size ?? 28;
  return (
    <span className="hm-spark" style={{ width: size, height: size }} aria-hidden="true">
      <G name="spark" size={Math.round(size * 0.55)} />
    </span>
  );
}

/** "Good morning, Priya" from the computer's clock and the person's email. */
export function greetingFor(now: Date, name: string | undefined): string {
  const h = now.getHours();
  const greeting = h < 12 ? tr('Good morning') : h < 18 ? tr('Good afternoon') : tr('Good evening');
  return name !== undefined && name !== '' ? tr('{greeting}, {name}', { greeting, name }) : greeting;
}
