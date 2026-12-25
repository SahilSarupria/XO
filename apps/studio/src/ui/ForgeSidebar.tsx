import { useState, type ReactNode } from 'react';
import { groupByDay } from '../domain/chat';
import type { ChatSummary } from '../platform/wire-studio';
import { Icon, type IconName } from './icons';
import { tr } from '../i18n/tr';

export interface SidebarItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly current: boolean;
  readonly count?: number | undefined;
  readonly countLabel?: string;
  /** A small outlined tag after the label (a part that is still being finished). */
  readonly tag?: string;
  readonly onSelect: () => void;
}

export interface SidebarChats {
  readonly state: 'loading' | 'ready' | 'error';
  readonly threads: readonly ChatSummary[];
  readonly activeId: string | undefined;
  /** True while the conversation is on screen (the open row is the current page). */
  readonly showing: boolean;
  readonly onOpen: (id: string) => void;
  readonly onNew: () => void;
  readonly onDelete: (id: string) => void;
}

/**
 * The sidebar's contents (design: XO Forge Home): the workspace switcher, New chat, the conversations by day, the places, and
 * the person. Layout and navigation only: every row opens something that already exists, and none grants anything.
 */
export function ForgeSidebar(props: {
  switcher: ReactNode;
  chats: SidebarChats;
  items: readonly SidebarItem[];
  email: string | undefined;
  /** M6: opens the help centre beside the work. */
  onHelp?: () => void;
}) {
  const { chats } = props;
  const [asking, setAsking] = useState<string | undefined>();
  const groups = groupByDay(chats.threads).slice(0, 3);
  return (
    <>
      <div className="fx-switcher">{props.switcher}</div>
      <button type="button" className="fx-new" onClick={chats.onNew}>
        <Icon name="plus" />
        {tr('New chat')}
      </button>
      <nav className="fx-nav fx-chats" aria-label={tr('Conversations')}>
        {chats.state === 'loading' ? (
          <p className="fx-note" role="status">
            {tr('Loading conversations…')}
          </p>
        ) : chats.threads.length === 0 ? (
          <p className="fx-note">{chats.state === 'error' ? tr('Conversations could not be loaded.') : tr('No conversations yet.')}</p>
        ) : (
          groups.map((g) => (
            <div key={g.label} className="fx-group">
              <p className="fx-label">{g.label}</p>
              <ul className="bare-list">
                {g.threads.slice(0, 6).map((t) => {
                  const current = chats.showing && t.threadId === chats.activeId;
                  return (
                    <li key={t.threadId} className="fx-row">
                      <button
                        type="button"
                        className="fx-chat"
                        aria-current={current ? 'page' : undefined}
                        onClick={() => chats.onOpen(t.threadId)}
                      >
                        <span className="fx-dot" aria-hidden="true" />
                        <span className="fx-chat-title">{t.title}</span>
                      </button>
                      {asking === t.threadId ? (
                        <span className="fx-confirm">
                          <button
                            type="button"
                            onClick={() => {
                              setAsking(undefined);
                              chats.onDelete(t.threadId);
                            }}
                          >
                            Confirm delete
                          </button>
                          <button type="button" onClick={() => setAsking(undefined)}>
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button type="button" className="fx-del" aria-label={`Delete ${t.title}`} onClick={() => setAsking(t.threadId)}>
                          ×
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </nav>
      <nav className="fx-nav fx-places" aria-label="Workspace">
        <p className="fx-label">{tr('Workspace')}</p>
        <ul className="bare-list">
          {props.items.map((it) => (
            <li key={it.id}>
              <button type="button" className="fx-item" aria-current={it.current ? 'page' : undefined} onClick={it.onSelect}>
                <Icon name={it.icon} />
                <span className="fx-item-label">{it.label}</span>
                {it.tag !== undefined ? <span className="fx-tag">{it.tag}</span> : null}
                {it.count !== undefined && it.count > 0 ? (
                  <span className="fx-badge">
                    {it.count}
                    <span className="visually-hidden"> {it.countLabel ?? tr('need attention')}</span>
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {props.onHelp !== undefined ? (
        <button type="button" className="fx-help" onClick={props.onHelp}>
          Help
        </button>
      ) : null}
      {props.email !== undefined ? (
        <div className="fx-foot">
          <span className="fx-av" aria-hidden="true">
            {props.email.trim().charAt(0).toUpperCase()}
          </span>
          <span className="fx-email" title={props.email}>
            {props.email}
          </span>
        </div>
      ) : null}
    </>
  );
}
