import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { matchXos, mentionQuery, type Attachable } from '../../domain/chat';
import type { ChatController } from '../useChat';
import { useDockFlip } from '../dockFlip';
import { G } from './parts';
import { AttachButton, AttachmentChips, DropArea, sendFilesOnly, useAttachments } from '../chat/attachments';
import '../../styles/attachments.css';
import { useAutoGrow } from '../autogrow';
import { Icon } from '../icons';
import { MicButton } from '../Voice';

export type Mode = 'ask' | 'plan' | 'read';
export const MODES: readonly { readonly id: Mode; readonly label: string; readonly hint: string }[] = [
  { id: 'ask', label: 'Ask before acting', hint: 'XO asks before it acts' },
  { id: 'plan', label: 'Plan only', hint: 'XO plans but never runs' },
  { id: 'read', label: 'Read only', hint: 'XO only reads and answers' },
];

/**
 * The box you ask XO in: sources to focus on, what to do, how careful XO should be. It is one element whether the chat is
 * closed (in the middle of Home) or open (docked at the bottom), and glides between the two (dockFlip.ts).
 */
export function Composer(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chat: ChatController;
  xos: readonly Attachable[];
  mode: Mode;
  onMode: (m: Mode) => void;
  /** Changes whenever something (⌘J, the palette) asks for the cursor to go to the box. */
  focusTick: number;
  placeholder?: string;
  /** The beginning of a question, for the person to finish: a new number puts it into the box. */
  draft?: { readonly text: string; readonly n: number };
}) {
  const [text, setText] = useState('');
  const [attached, setAttached] = useState<readonly string[]>([]);
  const [picking, setPicking] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const files = useAttachments(props.chat.upload);
  // the box grows with the message, up to about ten lines, then scrolls without a bar
  useAutoGrow(area, text, 240);
  const slot = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const areaId = useId();
  const hintId = useId();
  useDockFlip(form, slot, props.open);

  useEffect(() => {
    if (props.focusTick > 0) area.current?.focus();
  }, [props.focusTick]);

  const draft = props.draft;
  useEffect(() => {
    if (draft === undefined || draft.n === 0) return;
    setText(draft.text);
    const el = area.current;
    el?.focus();
    // the cursor stands where the person goes on
    window.requestAnimationFrame?.(() => el?.setSelectionRange(draft.text.length, draft.text.length));
  }, [draft]);

  const query = mentionQuery(text);
  const suggestions = query === undefined ? [] : matchXos(props.xos, query).filter((x) => !attached.includes(x.label));
  const pickable = props.xos.filter((x) => !attached.includes(x.label));

  async function submit(e?: FormEvent) {
    e?.preventDefault();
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
  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }
  function attach(label: string) {
    setAttached((a) => (a.includes(label) ? a : [...a, label]));
    setText((t) => t.replace(/(^|\s)@[\w.-]*$/, '$1'));
    setPicking(false);
    area.current?.focus();
  }
  const mode = MODES.find((m) => m.id === props.mode) ?? MODES[0]!;

  return (
    <div ref={slot} className="hm-slot">
      <form ref={form} className={`hm-composer${props.open ? ' is-docked' : ''}`} onSubmit={(e) => void submit(e)}>
        <DropArea attachments={files} className="hm-card" disabled={props.chat.sending}>
          {attached.length > 0 ? (
            <div className="hm-chips" role="group" aria-label="Sources to focus on">
              {attached.map((a) => (
                <button
                  key={a}
                  type="button"
                  className="hm-chip"
                  aria-label={`Remove ${a}`}
                  onClick={() => setAttached((x) => x.filter((y) => y !== a))}
                >
                  <G name="file" size={14} />
                  {a}
                  <span aria-hidden="true"> ×</span>
                </button>
              ))}
            </div>
          ) : null}
          {picking ? (
            <ul className="hm-pick" aria-label="XOs you can attach">
              {pickable.length === 0 ? (
                <li className="hm-pick-none">Nothing to attach yet. Installed XOs appear here.</li>
              ) : (
                pickable.slice(0, 6).map((x) => (
                  <li key={x.id}>
                    <button type="button" onClick={() => attach(x.label)}>
                      @{x.label}
                    </button>
                  </li>
                ))
              )}
            </ul>
          ) : null}
          <AttachmentChips attachments={files} />
          <label htmlFor={areaId} className="visually-hidden">
            Ask XO
          </label>
          <div className="hm-input-row">
            <AttachButton attachments={files} disabled={props.chat.sending} />
            <textarea
              ref={area}
              id={areaId}
              className="hm-input autogrow"
              rows={1}
              value={text}
              placeholder={props.open ? 'Reply to XO…' : (props.placeholder ?? 'Ask or tell XO anything')}
              aria-describedby={hintId}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
            />
            <MicButton text={text} onText={setText} disabled={props.chat.sending} />
            <span className="hm-tools">
              {props.xos.length > 0 ? (
                <button
                  type="button"
                  className="hm-tool"
                  title="Ask only one of your XOs"
                  aria-label="Add source"
                  aria-expanded={picking}
                  onClick={() => setPicking((p) => !p)}
                >
                  <Icon name="xos" size={18} />
                </button>
              ) : null}
              <button
                type="button"
                className="hm-tool"
                data-mode={mode.id}
                title={mode.hint}
                aria-label={`How careful XO should be: ${mode.label}`}
                aria-expanded={choosing}
                onClick={() => setChoosing((c) => !c)}
              >
                <Icon name={mode.id === 'ask' ? 'hand' : mode.id === 'plan' ? 'tasks' : 'search'} size={18} />
              </button>
            </span>
            <button
              type="submit"
              className="hm-send"
              aria-label={files.uploading ? 'Send (waiting for files to finish uploading)' : 'Send'}
              disabled={props.chat.sending || files.uploading || (text.trim() === '' && files.ready.length === 0)}
            >
              <G name="send" size={20} stroke={2.2} />
            </button>
          </div>
          {suggestions.length > 0 ? (
            <ul className="hm-pick" role="listbox" aria-label="XOs you can attach">
              {suggestions.slice(0, 5).map((x) => (
                <li key={x.id} role="option" aria-selected="false">
                  <button type="button" onClick={() => attach(x.label)}>
                    @{x.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {choosing ? (
            <div className="hm-seg" role="group" aria-label="How careful XO should be">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={m.id === props.mode}
                  onClick={() => {
                    props.onMode(m.id);
                    setChoosing(false);
                    area.current?.focus();
                  }}
                >
                  <Icon name={m.id === 'ask' ? 'hand' : m.id === 'plan' ? 'tasks' : 'search'} size={16} />
                  <span>
                    <b>{m.label}</b>
                    <small>{m.hint}</small>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </DropArea>
        <p className="visually-hidden" id={hintId}>
          {mode.hint}. Enter to send, Shift and Enter for a new line. Drop or paste files to attach.
        </p>
      </form>
    </div>
  );
}
