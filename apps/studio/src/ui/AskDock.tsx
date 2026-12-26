import { MicButton } from './Voice';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { DOCK_MS, useDockFlip } from './dockFlip';
import { useAutoGrow } from './autogrow';
import { matchXos, mentionQuery, type Attachable } from '../domain/chat';
import { Button } from './primitives';
import { AttachButton, AttachmentChips, DropArea, sendFilesOnly, useAttachments } from './chat/attachments';
import '../styles/ask.css';
import { AnswerCard, AskTurns, type AskActions } from './AskTurns';
import { ChatLog, ChatProblem, ThreadList } from './ChatScreen';
import type { ChatController } from './useChat';
import '../styles/drawer.css';

export { DOCK_MS };

export interface DockProps {
  /** ADR 0132: the beginning of a question put into the box, for the person to finish. */
  readonly draft?: { readonly text: string; readonly n: number };
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Changes whenever something (⌘J, the palette) asks for the cursor to go to the bar. */
  readonly focusTick: number;
  readonly chat: ChatController;
  /** Installed XOs that can be attached with @name. */
  readonly xos: readonly Attachable[];
  readonly onOpenSettings: () => void;
  /** S1-3b: what the bar says on this screen (it names the workflow when one is open). */
  readonly placeholder?: string;
  /** S1-3b: what the cards under an answer can do (open a screen, create a proposed workflow). */
  readonly actions: AskActions;
}

type Phase = 'closed' | 'open' | 'closing';

/**
 * Ask XO: one bar, on every screen. Focusing or typing in it opens the conversation as a full-screen layer over the app.
 * The bar is the same element throughout: it glides from the top of the page to the bottom of the screen (a layout
 * animation that measures where it was and where it is now) while the history fades in above it. "Close chat" runs the
 * same movement backwards. Conversations are saved on the platform and private to the person.
 */
export function AskDock(props: DockProps & { variant: 'home' | 'bar' | 'floating' }) {
  const [text, setText] = useState('');
  const [attached, setAttached] = useState<readonly string[]>([]);
  const files = useAttachments(props.chat.upload);
  const [phase, setPhase] = useState<Phase>('closed');
  const inputId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(input, text, 200);
  const timer = useRef<number | undefined>(undefined);
  const query = mentionQuery(text);
  const suggestions = query === undefined ? [] : matchXos(props.xos, query).filter((x) => !attached.includes(x.label));

  useEffect(() => {
    if (props.focusTick > 0) input.current?.focus();
  }, [props.focusTick]);

  useEffect(() => {
    window.clearTimeout(timer.current);
    if (props.open) setPhase('open');
    else
      setPhase((p) => {
        if (p === 'closed') return p;
        timer.current = window.setTimeout(() => setPhase('closed'), DOCK_MS);
        return 'closing';
      });
    return () => window.clearTimeout(timer.current);
  }, [props.open]);

  useEffect(() => {
    if (phase !== 'open') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        props.onOpenChange(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [phase, props]);

  // The closed-to-open movement lives in dockFlip.ts, shared with Home.
  const slot = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useDockFlip(form, slot, props.open);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if ((value === '' && files.ready.length === 0) || props.chat.sending || files.uploading) return;
    props.onOpenChange(true);
    const sent =
      value === ''
        ? await sendFilesOnly(files, props.chat, (t, d) => props.chat.send(t, attached, d))
        : await props.chat.send(value, attached, files.ready);
    if (sent) {
      setText('');
      setAttached([]);
      files.clear();
    }
  }
  function close() {
    input.current?.blur();
    props.onOpenChange(false);
  }
  function attach(label: string) {
    setAttached((a) => (a.includes(label) ? a : [...a, label]));
    setText((t) => t.replace(/(^|\s)@[\w.-]*$/, '$1'));
    input.current?.focus();
  }

  return (
    <div className={`askdock askdock-v-${props.variant}`} data-phase={phase} data-open={props.open}>
      <div ref={slot} className="askdock-slot">
        <form ref={form} className={`cmdbar askdock-bar${props.open ? ' is-docked' : ''}`} onSubmit={(e) => void submit(e)}>
          <svg
            className="cmdbar-icon"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M4 5h16v11H9l-5 4z" />
          </svg>
          <label htmlFor={inputId} className="visually-hidden">
            Ask XO
          </label>
          <textarea
            ref={input}
            id={inputId}
            rows={1}
            className="cmdbar-input autogrow"
            value={text}
            autoComplete="off"
            placeholder={props.open ? 'Ask XO…' : (props.placeholder ?? 'Ask XO…')}
            // Only while the conversation is open: a reference to an element that is not there is invalid (WCAG 4.1.2).
            aria-controls={phase !== 'closed' ? 'askdock-panel' : undefined}
            onFocus={() => {
              if (!props.open) props.onOpenChange(true);
            }}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value !== '' && !props.open) props.onOpenChange(true);
            }}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter starts a new line
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {props.variant === 'home' && !props.open ? (
            <span
              className="cmdbar-pill"
              aria-disabled="true"
              title="XO works out whether you are asking, deciding, doing or correcting — there is no mode to pick"
            >
              Auto ▾
            </span>
          ) : null}
          <MicButton
            text={text}
            onText={(t) => {
              setText(t);
              if (!props.open) props.onOpenChange(true);
            }}
            disabled={props.chat.sending}
          />
          <kbd className="cmdbar-kbd">{props.variant === 'home' ? '⌘K' : '⌘J'}</kbd>
          {props.open ? <AttachButton attachments={files} disabled={props.chat.sending} /> : null}
          <Button variant="secondary" type="submit" disabled={props.chat.sending || files.uploading}>
            {files.uploading ? 'Uploading…' : 'Send'}
          </Button>
        </form>
      </div>

      {phase !== 'closed' ? (
        <section id="askdock-panel" className="askdock-panel" role="dialog" aria-label="Ask XO conversation" data-phase={phase}>
          <nav className="askdock-side" aria-label="Conversations">
            <button type="button" className="askdock-back" onClick={close}>
              <span aria-hidden="true">← </span>Close chat
            </button>
            <button type="button" className="askdock-new" onClick={props.chat.startNew}>
              <span aria-hidden="true">+ </span>New chat
            </button>
            <ThreadList chat={props.chat} rowClass="askdock-thread" groupClass="askdock-group" />
            <p className="askdock-note askdock-side-foot">Conversations are saved and private to you.</p>
          </nav>
          <DropArea attachments={files} className="askdock-main" disabled={props.chat.sending}>
            <header className="askdock-head">
              <button type="button" className="askdock-close" onClick={close} aria-label="Close chat">
                <span aria-hidden="true">←</span>
              </button>
              <h2>{props.chat.thread?.title ?? 'New chat'}</h2>
              <span className="chat-private">Private to you</span>
              <button type="button" className="askdock-newhead" onClick={props.chat.startNew}>
                New chat
              </button>
            </header>
            <div className="askdock-body">
              {props.chat.problem !== undefined ? <ChatProblem problem={props.chat.problem} onOpenSettings={props.onOpenSettings} /> : null}
              <div className="askdock-col">
                {props.chat.thread === undefined && !props.chat.loadingThread && !props.chat.sending ? (
                  <div className="askdock-welcome">
                    <h3>What can XO help with?</h3>
                    <p className="muted">
                      Ask a question, weigh a decision, request an action or correct an answer — XO works out which. Answers come from your
                      uploaded documents and installed XOs, with sources. Type @ to focus on an installed XO. Attach up to three files with
                      the paperclip, or drop or paste them here: XO reads them with your message.
                    </p>
                  </div>
                ) : (
                  <ChatLog
                    thread={props.chat.thread}
                    loading={props.chat.loadingThread}
                    sending={props.chat.sending}
                    {...(props.chat.pending !== undefined ? { pending: props.chat.pending } : {})}
                    renderCard={(card, _id, asked) => (
                      <AnswerCard asked={asked} answer={card} actions={props.actions} onChoose={(t) => void props.chat.send(t, [])} />
                    )}
                    onRate={props.chat.rate}
                    onDecideRole={props.chat.decideRole}
                    onFollowUp={(t) => void props.chat.send(t, [])}
                  />
                )}
                <AskTurns
                  turns={props.chat.asked}
                  actions={props.actions}
                  onDismiss={props.chat.dismissAsked}
                  onChoose={(t) => void props.chat.send(t, [])}
                />
              </div>
            </div>
            <div className="askdock-foot">
              <AttachmentChips attachments={files} />
              {attached.length > 0 ? (
                <p className="chat-attached askdock-attached">
                  {attached.map((a) => (
                    <button
                      key={a}
                      type="button"
                      className="chat-tag"
                      aria-label={`Remove ${a}`}
                      onClick={() => setAttached((x) => x.filter((y) => y !== a))}
                    >
                      @{a} ×
                    </button>
                  ))}
                </p>
              ) : null}
              {suggestions.length > 0 ? (
                <ul className="chat-suggest askdock-suggest" role="listbox" aria-label="XOs you can attach">
                  {suggestions.slice(0, 5).map((x) => (
                    <li key={x.id} role="option" aria-selected="false">
                      <button type="button" onClick={() => attach(x.label)}>
                        @{x.label}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <p className="askdock-legal">Replies come from the workspace's selected model and can be wrong. Check anything that matters.</p>
          </DropArea>
        </section>
      ) : null}
    </div>
  );
}
