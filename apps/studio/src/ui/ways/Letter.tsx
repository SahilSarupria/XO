/** ADR 0133 — the email as the first person would get it, with what came from their row marked; and its wording, to change. */
import { useId, useRef, useState, type ReactNode } from 'react';
import type { ColumnWire } from '../../platform/wire-ways';
import { useAutoGrow } from '../autogrow';
import { Icon } from '../icons';

export interface Wording {
  readonly subject: string;
  readonly body: string;
}
const FIELD = /\{([^{}#/|:]+)(?:\|([^{}]*))?(?::([a-z]+))?\}/g;
/** What a field says for one row; its own name where the row was not given in full. */
export function filled(text: string, headers: readonly string[], row: readonly string[]): ReactNode[] {
  const plain = text.replace(/\{#each\}([\s\S]*?)\{\/each\}/g, '$1');
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of plain.matchAll(FIELD)) {
    out.push(plain.slice(at, m.index));
    const i = headers.indexOf(m[1]!.trim());
    const v = i >= 0 ? (row[i] ?? '').trim() : '';
    out.push(
      <mark key={m.index} data-known={i >= 0}>
        {v !== '' ? v : i >= 0 ? (m[2] ?? '') : m[1]}
      </mark>,
    );
    at = m.index + m[0].length;
  }
  out.push(plain.slice(at));
  return out;
}

export function Letter(props: {
  wording: Wording;
  headers: readonly string[];
  row: readonly string[];
  columns: readonly ColumnWire[];
  many: number;
  onChange?: (w: Wording) => void;
}) {
  const { wording: w } = props;
  const [editing, setEditing] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useAutoGrow(box, w.body, 320);
  const put = (header: string) => {
    const el = box.current;
    const at = el?.selectionStart ?? w.body.length;
    props.onChange?.({ ...w, body: `${w.body.slice(0, at)}{${header}}${w.body.slice(el?.selectionEnd ?? at)}` });
  };
  return (
    <section className="wy-letter" aria-label={props.many === 1 ? 'The email' : 'The first of the emails'}>
      <header>
        <Icon name="mail" size={16} />
        {editing ? (
          <input
            aria-label="Subject"
            value={w.subject}
            maxLength={200}
            onChange={(e) => props.onChange?.({ ...w, subject: e.target.value })}
          />
        ) : (
          <b>{filled(w.subject, props.headers, props.row)}</b>
        )}
        {props.onChange !== undefined ? (
          <button type="button" aria-expanded={editing} aria-controls={id} onClick={() => setEditing((x) => !x)}>
            <Icon name={editing ? 'check' : 'pen'} size={15} />
            {editing ? 'Done' : 'Change'}
          </button>
        ) : null}
      </header>
      <div id={id}>
        {editing ? (
          <>
            <textarea
              ref={box}
              aria-label="Wording"
              value={w.body}
              rows={8}
              onChange={(e) => props.onChange?.({ ...w, body: e.target.value })}
            />
            <div className="wy-fields" role="group" aria-label="Put in from their row">
              {props.columns
                .filter((c) => c.kind !== 'address')
                .slice(0, 12)
                .map((c) => (
                  <button key={c.header} type="button" onClick={() => put(c.header)}>
                    <Icon name="plus" size={12} />
                    {c.header}
                  </button>
                ))}
            </div>
          </>
        ) : (
          <p className="wy-letter-body">{filled(w.body, props.headers, props.row)}</p>
        )}
      </div>
    </section>
  );
}
