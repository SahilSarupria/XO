/** ADR 0172, 0175 — how a tracker is made up, to be touched: its stages on a line, what is noted of each, and what such lists often have as well. */
import { useState } from 'react';
import type { TrackWire } from '../../platform/wire-tracks';
import { Icon } from '../icons';
import { FieldSign } from './parts';

export type Shape = Readonly<Record<string, unknown>> & { readonly kind: string };
export function ShapeOf(props: { t: TrackWire; may: boolean; busy: boolean; onDo: (words: string, c: Shape) => Promise<boolean> }) {
  const { t, may, busy } = props;
  const [adding, setAdding] = useState<'stage' | 'field' | undefined>();
  const [text, setText] = useState('');
  const [name, setName] = useState<string | undefined>();
  const [said, setSaid] = useState('');
  const add = () => {
    const v = text.trim();
    if (v === '') return;
    void props.onDo('Putting it in', adding === 'stage' ? { kind: 'stage', name: v } : { kind: 'field', name: v }).then((ok) => {
      if (!ok) return;
      setText('');
      setAdding(undefined);
    });
  };
  const form = (
    <form
      className="rd-add"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <label>
        <span className="visually-hidden">{adding === 'stage' ? 'The name of the stage' : 'What is noted'}</span>
        <input
          autoFocus
          value={text}
          maxLength={60}
          placeholder={adding === 'stage' ? 'Waiting for parts' : 'Phone number'}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <button type="submit" className="ask-wait-go" disabled={busy || text.trim() === ''}>
        Add
      </button>
    </form>
  );
  const rename = (id: string, was: string, kind: 'stage_name' | 'field_name', key: 'stage' | 'field') => (
    <form
      className="tk-rename"
      onSubmit={(e) => {
        e.preventDefault();
        const v = said.trim();
        if (v === '' || v === was) setName(undefined);
        else void props.onDo('One moment', { kind, [key]: id, name: v }).then((ok) => (ok ? setName(undefined) : undefined));
      }}
    >
      <input
        autoFocus
        aria-label={`Another name for ${was}`}
        value={said}
        maxLength={60}
        onChange={(e) => setSaid(e.target.value)}
        onBlur={() => setName(undefined)}
      />
    </form>
  );
  const open = (id: string, was: string) => {
    if (!may) return;
    setSaid(was);
    setName(id);
  };
  return (
    <div className="tk-shape">
      {t.stages.length > 0 || may ? (
        <section aria-label="What each goes through">
          {t.guessed ? <small>XO’s idea of what a {t.one} goes through. Tap to change it.</small> : null}
          <ol className="tk-way" data-guessed={t.guessed}>
            {t.stages.map((s) => (
              <li key={s.id} data-end={s.end}>
                {name === s.id ? (
                  rename(s.id, s.name, 'stage_name', 'stage')
                ) : (
                  <button type="button" disabled={!may || busy} aria-label={`Rename ${s.name}`} onClick={() => open(s.id, s.name)}>
                    {s.end && s.fell !== true ? <Icon name="check" size={14} /> : null}
                    {s.name}
                  </button>
                )}
                {may && t.stages.length > 2 && name !== s.id ? (
                  <button
                    type="button"
                    className="tk-x"
                    disabled={busy}
                    aria-label={`Without ${s.name}`}
                    onClick={() => void props.onDo('Taking it out', { kind: 'no_stage', stage: s.id })}
                  >
                    <Icon name="x" size={13} />
                  </button>
                ) : null}
              </li>
            ))}
            {may ? (
              <li data-add="true">
                <button
                  type="button"
                  disabled={busy}
                  aria-expanded={adding === 'stage'}
                  onClick={() => setAdding((a) => (a === 'stage' ? undefined : 'stage'))}
                >
                  <Icon name="plus" size={14} />
                  {t.stages.length === 0 ? 'Stages' : 'Stage'}
                </button>
              </li>
            ) : null}
          </ol>
          {adding === 'stage' ? form : null}
        </section>
      ) : null}
      <section aria-label={`What is noted of each ${t.one}`}>
        <ul className="tk-fields">
          {t.fields.map((f) => (
            <li key={f.id}>
              {name === f.id ? (
                rename(f.id, f.name, 'field_name', 'field')
              ) : (
                <button type="button" disabled={!may || busy} aria-label={`Rename ${f.name}`} onClick={() => open(f.id, f.name)}>
                  <FieldSign kind={f.kind} />
                  {f.name}
                  {f.unit !== undefined ? <small>{f.unit}</small> : null}
                </button>
              )}
              {may && t.fields.length > 1 && name !== f.id ? (
                <button
                  type="button"
                  className="tk-x"
                  disabled={busy}
                  aria-label={`Without ${f.name}`}
                  onClick={() => void props.onDo('Taking it out', { kind: 'no_field', field: f.id })}
                >
                  <Icon name="x" size={13} />
                </button>
              ) : null}
            </li>
          ))}
          {may
            ? t.ideas.map((i) => (
                <li key={i.id} data-idea="true">
                  <button type="button" disabled={busy} onClick={() => void props.onDo('Putting it in', { kind: 'ideas', ids: [i.id] })}>
                    <Icon name="plus" size={14} />
                    {i.name}
                  </button>
                </li>
              ))
            : null}
          {may ? (
            <li data-idea="true">
              <button
                type="button"
                disabled={busy}
                aria-expanded={adding === 'field'}
                onClick={() => setAdding((a) => (a === 'field' ? undefined : 'field'))}
              >
                <Icon name="plus" size={14} />
                Something else
              </button>
            </li>
          ) : null}
        </ul>
        {adding === 'field' ? form : null}
      </section>
      {!t.kept && t.left.length > 0 ? <small>Not used of what you wrote: {t.left.map((x) => `“${x}”`).join(', ')}.</small> : null}
    </div>
  );
}
