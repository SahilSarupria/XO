import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Workspace } from '../platform/wire';
import type { MyInvitation } from '../platform/wire-invites';
import { Invitations } from './workspaces/Invitations';
import { Avatar, Glyph, NewPill, RolePill, ScreenFrame, ago, nameOf, regionText } from './workspaces/parts';

export type WorkspaceChoice = 'open' | 'members' | 'settings';

/** Most recently opened first; never-opened ones after, newest first. */
export function ordered(workspaces: readonly Workspace[]): Workspace[] {
  return [...workspaces].sort(
    (a, b) => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? '') || b.createdAt.localeCompare(a.createdAt),
  );
}

const typeName = (w: Workspace): string | undefined => (w.kind === undefined ? undefined : w.kind === 'personal' ? 'Personal' : 'Team');
const members = (n: number): string => `${n} member${n > 1 ? 's' : ''}`;

/**
 * "Welcome back" (design: XO Forge Workspaces): the workspace opened last as one large card, the others below it, invitations
 * above. Everything shown comes from the platform; a fact the platform did not send is left out.
 */
export function ChooseWorkspace(props: {
  workspaces: readonly Workspace[];
  invitations?: readonly MyInvitation[];
  email?: string | undefined;
  greeting?: string | undefined;
  skipNext: boolean;
  onSkipNext: (skip: boolean) => void;
  onOpen: (workspaceId: string, how: WorkspaceChoice) => void;
  onLeave: (w: Workspace) => void;
  onAccept?: (i: MyInvitation) => void;
  onDecline?: (i: MyInvitation) => void;
  onCreate: () => void;
  onSwitchAccount: () => void;
  toasts?: ReactNode;
}) {
  const list = ordered(props.workspaces);
  const [hero, ...rest] = list;
  const [menuFor, setMenuFor] = useState<string | undefined>();
  const [opening, setOpening] = useState<string | undefined>();

  function open(id: string, how: WorkspaceChoice = 'open') {
    if (opening !== undefined) return;
    setOpening(id);
    setMenuFor(undefined);
    props.onOpen(id, how);
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const target = e.target as HTMLElement;
    if (target.closest('.wk-menu') !== null || e.ctrlKey || e.metaKey || e.altKey) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-open]')];
    if (/^[1-9]$/.test(e.key) && !target.matches('input, select, textarea')) {
      buttons[Number(e.key) - 1]?.click();
      return;
    }
    const i = buttons.indexOf(target);
    if (i < 0 || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  }

  const options = (w: Workspace) => (
    <Options
      workspace={w}
      open={menuFor === w.workspaceId}
      onToggle={(on) => setMenuFor(on ? w.workspaceId : undefined)}
      onMembers={() => open(w.workspaceId, 'members')}
      onSettings={() => open(w.workspaceId, 'settings')}
      onLeave={() => props.onLeave(w)}
    />
  );
  const opens = (
    <>
      <span className="wk-sp" />
      Opening…
    </>
  );

  return (
    <ScreenFrame
      view="choose"
      email={props.email}
      onHome={() => setMenuFor(undefined)}
      onSwitchAccount={props.onSwitchAccount}
      onKeyDown={onKeyDown}
      toasts={props.toasts}
    >
      <div className="wk-top">
        <div>
          <h1>{props.greeting !== undefined ? `Welcome back, ${props.greeting}` : 'Welcome back'}</h1>
          <p>Pick up where you left off, or jump to another workspace.</p>
        </div>
      </div>
      <Invitations invitations={props.invitations ?? []} onAccept={(i) => props.onAccept?.(i)} onDecline={(i) => props.onDecline?.(i)} />
      <section aria-label="Your workspaces">
        {hero !== undefined ? (
          <div className="wk-rw">
            <button
              type="button"
              className="wk-hero"
              data-open
              aria-label={`Open ${nameOf(hero)}, ${hero.lastOpenedAt === undefined ? 'not opened yet' : `last opened ${ago(hero.lastOpenedAt)}`}`}
              aria-busy={opening === hero.workspaceId || undefined}
              onClick={() => open(hero.workspaceId)}
            >
              <Avatar name={nameOf(hero)} size="lg" />
              <span className="wk-hero-text">
                <span className="wk-di wk-hero-when">
                  {hero.lastOpenedAt === undefined ? 'Not opened yet' : `Continue where you left off · ${ago(hero.lastOpenedAt)}`}
                </span>
                <h2>{nameOf(hero)}</h2>
                <span className="wk-meta">
                  {typeName(hero) !== undefined ? <span className="wk-tag">{typeName(hero)}</span> : null}
                  <RolePill role={hero.role} />
                  {hero.memberCount !== undefined ? (
                    <span>
                      <Glyph name="users" />
                      {hero.memberCount}
                    </span>
                  ) : null}
                  {regionText(hero) !== undefined ? (
                    <span>
                      <Glyph name="globe" />
                      {regionText(hero)!.short}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="wk-go">
                {opening === hero.workspaceId ? (
                  opens
                ) : (
                  <>
                    {hero.lastOpenedAt === undefined ? 'Open' : 'Continue'} <Glyph name="arrow" size={18} stroke={2.2} />
                  </>
                )}
              </span>
            </button>
            {options(hero)}
          </div>
        ) : null}
        {rest.length > 0 ? (
          <>
            <div className="wk-di wk-others">Other workspaces</div>
            <div className="wk-list">
              {rest.map((w, i) => (
                <div key={w.workspaceId} className="wk-rw">
                  <button
                    type="button"
                    className="wk-row"
                    data-open
                    aria-label={`Open ${nameOf(w)}`}
                    aria-busy={opening === w.workspaceId || undefined}
                    onClick={() => open(w.workspaceId)}
                  >
                    {i < 8 ? (
                      <span className="wk-num" aria-hidden="true">
                        {i + 2}
                      </span>
                    ) : null}
                    <Avatar name={nameOf(w)} />
                    <span className="wk-grow">
                      <span className="wk-tt">
                        {nameOf(w)}
                        {typeName(w) !== undefined ? <span className="wk-tag">{typeName(w)}</span> : null}
                        {w.joinedAt !== undefined && w.lastOpenedAt === undefined ? <NewPill /> : null}
                      </span>
                      <span className="wk-meta">
                        {w.memberCount !== undefined ? (
                          <span>
                            <Glyph name="users" />
                            {members(w.memberCount)}
                          </span>
                        ) : null}
                        <span>
                          <Glyph name="cal" />
                          {ago(w.lastOpenedAt)}
                        </span>
                      </span>
                    </span>
                    <RolePill role={w.role} />
                    {opening === w.workspaceId ? (
                      <span className="wk-di">{opens}</span>
                    ) : (
                      <span className="wk-mu" aria-hidden="true">
                        <Glyph name="arrow" size={18} />
                      </span>
                    )}
                  </button>
                  {options(w)}
                </div>
              ))}
            </div>
          </>
        ) : null}
        <div className="wk-list wk-new">
          <button type="button" className="wk-row wk-add" onClick={props.onCreate}>
            <span className="wk-av wk-add-av" aria-hidden="true">
              <Glyph name="plus" size={22} />
            </span>
            <span>
              <b>Create a workspace</b>
              <br />
              <span className="wk-di">Start a new team or personal workspace</span>
            </span>
          </button>
        </div>
        {hero !== undefined ? (
          <div className="wk-bar wk-di wk-foot">
            <label className="wk-chk">
              <input type="checkbox" checked={props.skipNext} onChange={(e) => props.onSkipNext(e.target.checked)} />
              Skip this screen and open {nameOf(hero)} next time
            </label>
            <span className="wk-hide-sm wk-keys">
              Press <kbd>1</kbd>
              {list.length > 1 ? (
                <>
                  –<kbd>{Math.min(9, list.length)}</kbd>
                </>
              ) : null}{' '}
              to jump in · <kbd>↑</kbd> <kbd>↓</kbd> to move
            </span>
          </div>
        ) : null}
      </section>
    </ScreenFrame>
  );
}

/** The ⋯ menu of one workspace. It offers only what the person's role allows; the platform still decides. */
function Options(props: {
  workspace: Workspace;
  open: boolean;
  onToggle: (open: boolean) => void;
  onMembers: () => void;
  onSettings: () => void;
  onLeave: () => void;
}) {
  const { workspace: w } = props;
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const { open, onToggle } = props;
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector('button')?.focus();
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menu.current?.contains(t) !== true && button.current?.contains(t) !== true) onToggle(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when it opens or closes
  }, [open]);

  const items: { label: string; run: () => void; danger?: boolean }[] = [
    { label: 'Members', run: props.onMembers },
    ...(w.role === 'admin' ? [{ label: 'Settings', run: props.onSettings }] : []),
    ...(w.kind !== 'personal' && w.isOwner === false ? [{ label: 'Leave workspace', run: props.onLeave, danger: true }] : []),
  ];

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      onToggle(false);
      button.current?.focus();
      return;
    }
    if (e.key === 'Tab') return onToggle(false);
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(menu.current?.querySelectorAll('button') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className="wk-kb"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Options for ${nameOf(w)}`}
        onClick={() => onToggle(!open)}
      >
        <Glyph name="dots" size={20} stroke={2.4} />
      </button>
      {open ? (
        <div ref={menu} className="wk-menu" role="menu" aria-label={`Options for ${nameOf(w)}`} onKeyDown={onKey}>
          {items.map((i) => (
            <button
              key={i.label}
              type="button"
              role="menuitem"
              className={i.danger === true ? 'wk-danger' : undefined}
              onClick={() => {
                onToggle(false);
                i.run();
              }}
            >
              {i.label}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
