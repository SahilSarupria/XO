import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { matchXos, mentionQuery, type Attachable } from '../../domain/chat';
import type { ChatController } from '../useChat';
import { useDockFlip } from '../dockFlip';
import { G } from './parts';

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
}) {
  const [text, setText] = useState('');
  const [attached, setAttached] = useState<readonly string[]>([]);
  const [picking, setPicking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const areaId = useId();
  const hintId = useId();
  useDockFlip(form, slot, props.open);

  useEffect(() => {
    if (props.focusTick > 0) area.current?.focus();
  }, [props.focusTick]);

  const query = mentionQuery(text);
  const suggestions = query === undefined ? [] : matchXos(props.xos, query).filter((x) => !attached.includes(x.label));
  const pickable = props.xos.filter((x) => !attached.includes(x.label));

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const value = text.trim();
    if (value === '' || props.chat.sending) return;
    props.onOpenChange(true);
    if (await props.chat.send(value, attached)) {
      setText('');
      setAttached([]);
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
        <div className="hm-card">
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
            <button type="button" className="hm-chip hm-chip-add" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
              <G name="plus" size={14} />
              Add source
            </button>
          </div>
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
          <input
            ref={file}
            type="file"
            className="visually-hidden"
            tabIndex={-1}
            aria-label="Document for XO to read"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f === undefined) return;
              setPicking(false);
              props.onOpenChange(true);
              void props.chat.analyse(f);
            }}
          />
          <label htmlFor={areaId} className="visually-hidden">
            Ask XO
          </label>
          <div className="hm-input-row">
            <textarea
              ref={area}
              id={areaId}
              className="hm-input"
              rows={props.open ? 1 : 2}
              value={text}
              placeholder={props.open ? 'Reply to XO…' : (props.placeholder ?? 'Describe the outcome you want. Type / for commands.')}
              aria-describedby={hintId}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
            />
            <button type="submit" className="hm-send" aria-label="Send" disabled={props.chat.sending || text.trim() === ''}>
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
          <div className="hm-modes">
            <div className="hm-seg" role="group" aria-label="How careful XO should be">
              {MODES.map((m) => (
                <button key={m.id} type="button" aria-pressed={m.id === props.mode} onClick={() => props.onMode(m.id)}>
                  {m.label}
                </button>
              ))}
            </div>
            <span className="hm-mode-hint" id={hintId}>
              {mode.hint}
            </span>
          </div>
        </div>
        <p className="hm-caption">
          Enter to send · Shift+Enter for a new line · XO never acts without the permissions and approvals you set
        </p>
      </form>
    </div>
  );
}
