/** Shared pieces of the workspace screens (design: XO Forge Workspaces): the frame, icons, avatars, pills and toasts. */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ForgeLogo } from '../signin/icons';
import { roleLabel } from '../../domain/access';
import type { Workspace, WorkspaceRole } from '../../platform/wire';

const PATHS = {
  users: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.5-3.6 3-5.5 6.5-5.5s6 1.9 6.5 5.5M16 4.8a3.5 3.5 0 010 6.4M18 14.8c2 .6 3.3 2.3 3.5 5.2" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.5 3.8 5.6 3.8 9S14.5 18.5 12 21c-2.5-2.5-3.8-5.6-3.8-9S9.5 5.5 12 3z" />
    </>
  ),
  cal: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5v.01" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6L6 18" />,
  dots: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
} as const;

export function Glyph(props: { name: keyof typeof PATHS; size?: number; stroke?: number }) {
  return (
    <svg
      width={props.size ?? 14}
      height={props.size ?? 14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={props.stroke ?? 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[props.name]}
    </svg>
  );
}

const hueStyle = (h: number): CSSProperties => ({ '--h': h }) as CSSProperties;
export const hueOf = (name: string): number => [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
export const nameOf = (w: Workspace): string => w.name ?? 'Untitled workspace';
export const initialOf = (name: string): string => (name.trim().charAt(0) || 'W').toUpperCase();

export function Avatar(props: { name: string; size?: 'sm' | 'lg' | 'me' }) {
  return (
    <span
      className={`wk-av wk-hue${props.size !== undefined ? ` wk-${props.size}` : ''}`}
      style={hueStyle(hueOf(props.name))}
      aria-hidden="true"
    >
      {initialOf(props.name)}
    </span>
  );
}

const ROLE_HUE: Readonly<Record<WorkspaceRole, number>> = { admin: 175, publisher: 45, reviewer: 255, viewer: 20 };
export function RolePill(props: { role: WorkspaceRole | undefined }) {
  if (props.role === undefined) return null;
  return (
    <span className="wk-pill wk-hue" style={hueStyle(ROLE_HUE[props.role])}>
      {roleLabel(props.role)}
    </span>
  );
}
export function NewPill() {
  return (
    <span className="wk-pill wk-hue" style={hueStyle(25)}>
      New
    </span>
  );
}

/** The three regions the design offers; any other region a workspace declares is shown by the platform's own label. */
export const REGION_CHOICES = [
  { id: 'eu-frankfurt', area: 'Europe', city: 'Frankfurt' },
  { id: 'in-mumbai', area: 'India', city: 'Mumbai' },
  { id: 'us-east', area: 'United States', city: 'Virginia' },
] as const;

export function regionText(w: Pick<Workspace, 'region' | 'regionLabel'>): { full: string; short: string } | undefined {
  const known = REGION_CHOICES.find((r) => r.id === w.region);
  if (known !== undefined) return { full: `${known.area} · ${known.city}`, short: known.city };
  const label = w.regionLabel ?? w.region;
  if (label === undefined) return undefined;
  const m = /^(.*) \((.*)\)$/.exec(label);
  return m === null ? { full: label, short: label } : { full: `${m[1]} · ${m[2]}`, short: m[2]! };
}

/** A greeting name from a verified address ("priya.s@…" → "Priya"); nothing when the address does not look like a name. */
export function firstNameOf(email: string | undefined): string | undefined {
  const first = email?.split('@')[0]?.split(/[._+-]/)[0] ?? '';
  return /^[a-z]{2,20}$/i.test(first) ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : undefined;
}

export function ago(iso: string | undefined, now = Date.now()): string {
  const t = iso === undefined ? Number.NaN : Date.parse(iso);
  if (Number.isNaN(t)) return 'Not opened yet';
  const m = (now - t) / 60_000;
  if (m < 2) return 'just now';
  if (m < 60) return `${Math.round(m)} min ago`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)} h ago`;
  const d = Math.round(h / 24);
  return d < 14 ? `${d}${d === 1 ? ' day ago' : ' days ago'}` : `${Math.round(d / 7)} weeks ago`;
}

/** The frame every workspace screen sits in: the wordmark, who is signed in, and Switch account. */
export function ScreenFrame(props: {
  view: 'choose' | 'create' | 'welcome';
  email: string | undefined;
  onHome: () => void;
  onSwitchAccount: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
  toasts?: ReactNode;
  children: ReactNode;
}) {
  const main = useRef<HTMLElement>(null);
  // Arriving on a screen moves focus to its heading, so it is announced and the number and arrow keys work at once.
  useEffect(() => {
    const h = main.current?.querySelector('h1');
    if (h === null || h === undefined) return;
    h.tabIndex = -1;
    h.focus({ preventScroll: true });
  }, [props.view]);
  return (
    <div className="wk" data-view={props.view}>
      <header className="wk-header">
        <a
          className="wk-brand"
          href="/"
          aria-label="XO Forge home"
          onClick={(e) => {
            e.preventDefault();
            props.onHome();
          }}
        >
          <span aria-hidden="true" style={{ display: 'flex' }}>
            <ForgeLogo size={36} />
          </span>
          XO Forge
        </a>
        <div className="wk-who">
          {props.email !== undefined ? (
            <>
              <Avatar name={props.email} size="me" />
              <span className="wk-email wk-hide-sm">{props.email}</span>
            </>
          ) : null}
          <button type="button" className="wk-btn" onClick={props.onSwitchAccount}>
            Switch account
          </button>
        </div>
      </header>
      <main className="wk-main" ref={main} tabIndex={-1} onKeyDown={props.onKeyDown}>
        {props.children}
      </main>
      {props.toasts}
    </div>
  );
}

export interface ToastItem {
  readonly id: number;
  readonly text: string;
  readonly undo?: (() => void) | undefined;
}

interface Waiting {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly run: () => Promise<void>;
}

export const UNDO_MS = 6000;
const SAY_MS = 3500;

/**
 * Toasts, and the changes that wait behind them. A change with Undo is not sent to the platform until its toast has gone
 * (6 seconds), so Undo is exact; anything that moves on first (`flush`) sends what is waiting.
 */
export function useToasts() {
  const [items, setItems] = useState<readonly ToastItem[]>([]);
  const waiting = useRef(new Map<number, Waiting>());
  const next = useRef(0);
  const drop = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);

  const say = useCallback(
    (text: string) => {
      const id = ++next.current;
      setItems((all) => [...all, { id, text }]);
      setTimeout(() => drop(id), SAY_MS);
    },
    [drop],
  );

  const later = useCallback(
    (text: string, commit: () => Promise<void>, revert: () => void) => {
      const id = ++next.current;
      const run = () => {
        const w = waiting.current.get(id);
        if (w === undefined) return Promise.resolve();
        clearTimeout(w.timer);
        waiting.current.delete(id);
        drop(id);
        return commit();
      };
      waiting.current.set(id, { run, timer: setTimeout(() => void run(), UNDO_MS) });
      const undo = () => {
        const w = waiting.current.get(id);
        if (w === undefined) return;
        clearTimeout(w.timer);
        waiting.current.delete(id);
        drop(id);
        revert();
      };
      setItems((all) => [...all, { id, text, undo }]);
    },
    [drop],
  );

  const flush = useCallback(async () => {
    for (const w of [...waiting.current.values()]) await w.run();
  }, []);

  // Leaving the page or this screen is not an Undo: what was waiting is sent.
  useEffect(() => {
    const send = () => void flush();
    window.addEventListener('pagehide', send);
    return () => {
      window.removeEventListener('pagehide', send);
      send();
    };
  }, [flush]);

  return { items, say, later, flush };
}

export function Toasts(props: { items: readonly ToastItem[] }) {
  return (
    <div className="wk-toasts" role="status" aria-live="polite">
      {props.items.map((t) => (
        <div key={t.id} className="wk-toast">
          <span>{t.text}</span>
          {t.undo !== undefined ? (
            <button type="button" onClick={t.undo}>
              Undo
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
