import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from './actions';
import { Dialog } from './overlay';

/**
 * A row's less frequent actions behind one "More" button (WAI-ARIA menu button): the row keeps its one primary action in view
 * and the rest stay one click away. Arrow keys move, Home and End jump, Escape or Tab closes and focus returns to the button.
 * An action with a consequence asks first, in a dialog that says what will happen, before anything is done.
 */
export interface MenuAction {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly tone?: 'danger';
  /** Why it cannot be chosen now; the item stays listed, and says so. */
  readonly disabledReason?: string;
  /** Asks before acting: what will happen, and the words on the button that does it. */
  readonly confirm?: { readonly title: string; readonly consequence: string; readonly confirmLabel: string };
}

export function ActionMenu(props: { label: string; items: readonly MenuAction[]; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<MenuAction | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const away = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') close(false);
  };
  const choose = (a: MenuAction) => {
    if (a.disabledReason !== undefined) return;
    close();
    if (a.confirm !== undefined) setAsking(a);
    else a.onSelect();
  };
  return (
    <div className="k-menu-wrap">
      <button
        ref={button}
        type="button"
        className="k-icon-btn k-icon-btn-md k-menu-button"
        aria-label={props.label}
        title={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {props.children ?? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        )}
      </button>
      {open ? (
        <div ref={menu} id={id} className="k-menu" role="menu" aria-label={props.label} onKeyDown={onKey}>
          {props.items.map((a) => (
            <button
              key={a.id}
              type="button"
              role="menuitem"
              className="k-menu-item"
              data-tone={a.tone}
              aria-disabled={a.disabledReason !== undefined ? true : undefined}
              title={a.disabledReason}
              tabIndex={-1}
              onClick={() => choose(a)}
            >
              <span>{a.label}</span>
              {a.disabledReason !== undefined ? <span className="k-menu-why">{a.disabledReason}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {asking?.confirm !== undefined ? (
        <Dialog
          open
          alert={asking.tone === 'danger'}
          title={asking.confirm.title}
          onClose={() => setAsking(undefined)}
          footer={
            <div className="k-dialog-actions">
              <Button variant="secondary" onClick={() => setAsking(undefined)}>
                Keep it
              </Button>
              <Button
                data-autofocus
                variant={asking.tone === 'danger' ? 'danger' : 'primary'}
                onClick={() => {
                  const a = asking;
                  setAsking(undefined);
                  a.onSelect();
                }}
              >
                {asking.confirm.confirmLabel}
              </Button>
            </div>
          }
        >
          <p>{asking.confirm.consequence}</p>
        </Dialog>
      ) : null}
    </div>
  );
}
