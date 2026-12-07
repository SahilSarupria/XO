import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './icons';
import { ForgeLogo } from './signin/icons';
import { PHONE_QUERY, useMediaQuery } from './useMediaQuery';

/**
 * The application frame: a left panel (workspace, conversations, places, the person) and a content area on the right.
 * On narrow screens the panel becomes a drawer opened from a Menu button; it closes when a place is chosen or Escape is
 * pressed. On a phone (S1-3) a bottom bar replaces the Menu button, and its More item opens the same drawer. Layout
 * only — it holds no data and grants nothing.
 */
export type FrameLayout = 'standard' | 'rail' | 'bare';

function Brand(props: { size: number }) {
  return (
    <p className="fx-brand">
      <span className="hm-logo">
        <ForgeLogo size={props.size} />
      </span>
      <span className="fx-brand-name">XO Forge</span>
    </p>
  );
}

export function AppChrome(props: {
  switcher?: ReactNode;
  nav?: ReactNode;
  account?: ReactNode;
  children: ReactNode;
  /** `rail`: a narrow icon rail. `bare`: no side panel (workflow graph, executions). Default: the full panel. */
  layout?: FrameLayout;
  rail?: ReactNode;
  /** The phone's bottom bar; `more` opens the drawer with every other place and the workspace menu. */
  bottomBar?: (more: { open: boolean; toggle: () => void }) => ReactNode;
}) {
  const layout = props.layout ?? 'standard';
  const [open, setOpen] = useState(false);
  const phone = useMediaQuery(PHONE_QUERY);
  const bottom = phone && layout === 'standard' && props.bottomBar !== undefined;
  // The ask bar sits above the bottom bar on a phone; the stylesheet reads this to make room.
  useEffect(() => {
    if (!bottom) return;
    document.documentElement.dataset['bottomBar'] = 'on';
    return () => {
      delete document.documentElement.dataset['bottomBar'];
    };
  }, [bottom]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (layout !== 'standard') {
    return (
      <div className="app" data-layout={layout}>
        {layout === 'rail' ? (
          <aside className="rail" aria-label="XO Forge">
            <span className="brand-mark" aria-hidden="true" />
            {props.rail}
          </aside>
        ) : null}
        <div className="content content-immersive">{props.children}</div>
      </div>
    );
  }

  return (
    <div className="app" data-bottom-bar={bottom || undefined}>
      <div className="mobile-bar">
        {bottom ? null : (
          <button type="button" className="menu-button" aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen((v) => !v)}>
            <Icon name="menu" />
            <span>Menu</span>
          </button>
        )}
        <Brand size={26} />
      </div>
      {open ? <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" /> : null}
      <aside
        id="sidebar"
        className="sidebar"
        data-open={open}
        aria-label="XO Forge"
        onClick={(e) => {
          // Choosing a place, a conversation, or an item of the workspace menu closes the drawer on a phone.
          if ((e.target as HTMLElement).closest('.fx-item, .fx-chat, .fx-new, .ws-menu-item') !== null) setOpen(false);
        }}
      >
        <Brand size={32} />
        {props.switcher !== undefined ? <div className="sidebar-block">{props.switcher}</div> : null}
        {props.nav}
        {props.account !== undefined ? <div className="sidebar-foot">{props.account}</div> : null}
      </aside>
      <div className="content">{props.children}</div>
      {bottom ? props.bottomBar!({ open, toggle: () => setOpen((v) => !v) }) : null}
    </div>
  );
}
