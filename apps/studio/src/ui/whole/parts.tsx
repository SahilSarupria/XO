/** ADR 0142, 0143 — the line and what stands on it: a stop, the people on it as dots, and how they move. */
import { useId, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Icon, type IconName } from '../icons';

export const STOP_ICON: Readonly<Record<string, IconName>> = {
  write: 'mail',
  tell: 'bell',
  file: 'table',
  call: 'hand',
  page: 'pen',
  figure: 'chart',
  tidy: 'tidy',
};
export const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;

/** What changes on the line is seen to move, where the browser can show it and the person has not asked for less. */
export function glide(change: () => void): void {
  const d = document as Document & {
    startViewTransition?: (f: () => void) => { readonly ready?: Promise<unknown>; readonly finished?: Promise<unknown> };
  };
  if (typeof d.startViewTransition !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true)
    return change();
  const t = d.startViewTransition(() => flushSync(change));
  // another change on its way ends this one early, which is no error
  t.ready?.catch(() => undefined);
  t.finished?.catch(() => undefined);
}

export type Tone = 'on' | 'wait' | 'done' | 'left' | 'missed' | 'off';
export interface Dot {
  readonly key?: string;
  readonly tone?: Tone;
}
const MOST = 40;
/** Everybody as a dot. Past forty they are counted beside it: a crowd is seen as one. */
export function Dots(props: { dots: readonly Dot[]; more?: number; tone?: Tone; named?: string }) {
  const shown = props.dots.slice(0, MOST);
  const more = props.dots.length - shown.length + (props.more ?? 0);
  if (shown.length === 0) return null;
  return (
    <span className="wj-dots" aria-hidden="true">
      {shown.map((d, i) => (
        <i
          key={d.key ?? i}
          data-tone={d.tone ?? props.tone ?? 'on'}
          {...(props.named !== undefined && d.key !== undefined
            ? { style: { viewTransitionName: `wj${props.named}${d.key.replace(/[^a-z0-9]/gi, '')}` } as React.CSSProperties }
            : {})}
        />
      ))}
      {more > 0 ? <small>+{more.toLocaleString('en-GB')}</small> : null}
    </span>
  );
}
export const many = (k: number): readonly Dot[] => Array.from({ length: Math.min(k, MOST) }, () => ({}));

/** One stop on the line: its sign, when, what, who is there, and what a tap opens under it. */
export function Stop(props: {
  icon: IconName;
  when?: string;
  title: string;
  of?: 'who' | 'step' | 'ghost' | 'off' | 'end';
  state?: 'here' | 'wait' | 'past' | 'doubt' | undefined;
  open?: boolean;
  onOpen?: (() => void) | undefined;
  dots?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const id = useId();
  const body = (
    <>
      {props.when !== undefined ? <small className="wj-when">{props.when}</small> : null}
      <b>{props.title}</b>
    </>
  );
  return (
    <li className="wj-stop" data-of={props.of ?? 'step'} data-state={props.state}>
      <span className="wj-node" aria-hidden="true">
        <Icon name={props.icon} size={17} />
      </span>
      <div className="wj-at">
        <div className="wj-row">
          {props.onOpen !== undefined ? (
            <button
              type="button"
              className="wj-name"
              {...(props.open !== undefined ? { 'aria-expanded': props.open, 'aria-controls': id } : {})}
              onClick={props.onOpen}
            >
              {body}
            </button>
          ) : (
            <span className="wj-name">{body}</span>
          )}
          {props.aside}
        </div>
        {props.dots}
        <div id={id} className="wj-in">
          {props.children}
        </div>
      </div>
    </li>
  );
}

/** Everybody in one bar: its parts are as long as there are people in them, and nobody is left out of it. */
export function AccountBar(props: {
  parts: readonly { readonly tone: Tone; readonly count: number; readonly words: string }[];
  all: number;
}) {
  const parts = props.parts.filter((p) => p.count > 0);
  return (
    <div className="wj-account">
      <span className="wj-bar" aria-hidden="true">
        {parts.map((p) => (
          <i key={p.words} data-tone={p.tone} style={{ flexGrow: p.count }} />
        ))}
      </span>
      <ul aria-label={`All ${props.all.toLocaleString('en-GB')} accounted for`}>
        {parts.map((p) => (
          <li key={p.words} data-tone={p.tone}>
            <b>{p.count.toLocaleString('en-GB')}</b> {p.words}
          </li>
        ))}
      </ul>
    </div>
  );
}
