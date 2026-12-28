/** ADR 0156 — what counts, as tiles in the colours of the towers. One that is tapped is lit in every tower, and says what each option has of it. */
import { useState } from 'react';
import type { AspectWire, ChangeWire, ChoiceWire, LevelWire } from '../../platform/wire-choices';
import { Icon } from '../icons';
import { aspectName, Dots, slot, type Paint } from './Towers';

type Do = (words: string, c: ChangeWire) => void;
const LEVEL: readonly string[] = ['No matter', 'A little', 'Counts', 'A lot'];

export function Counts(props: {
  r: ChoiceWire;
  paint: Paint;
  lit: string | undefined;
  may: boolean;
  busy: boolean;
  onLit: (id: string | undefined) => void;
  onDo: Do;
  onSpot: (option: string, aspect: string) => void;
}) {
  const { r, lit, may, busy, onDo } = props;
  const [more, setMore] = useState(false);
  const [name, setName] = useState('');
  const counting = r.aspects.filter((a) => a.counts > 0 || a.must !== undefined);
  const rest = r.aspects.filter((a) => !counting.includes(a));
  const shown = more ? [...counting, ...rest] : counting.length > 0 ? counting : rest;
  const a = r.aspects.find((x) => x.id === lit);
  if (r.aspects.length === 0) return null;
  return (
    <section className="ch-counts" aria-label="What counts">
      <div className="ch-tiles" role="group" aria-label={r.people ? 'Look at one thing' : 'What counts for you'}>
        {shown.map((x) => (
          <button
            key={x.id}
            type="button"
            aria-pressed={lit === x.id}
            aria-label={`${aspectName(x)}: ${r.people ? 'look at it' : LEVEL[x.counts]!.toLowerCase()}${x.must !== undefined ? `, has to be ${x.must.words}` : ''}`}
            data-off={x.counts === 0}
            onClick={() => props.onLit(lit === x.id ? undefined : x.id)}
          >
            <i className="ch-swatch" data-c={x.counts > 0 ? (slot(props.paint, x.id) ?? 'x') : 0} aria-hidden="true" />
            <span>{aspectName(x)}</span>
            {x.must !== undefined ? <Icon name="key" size={13} /> : null}
            {r.people ? null : <Dots level={x.counts} />}
          </button>
        ))}
        {rest.length > 0 && counting.length > 0 ? (
          <button type="button" className="ch-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
            {more ? 'Fewer' : `${rest.length} more`}
          </button>
        ) : null}
      </div>
      {a !== undefined ? <Panel key={a.id} a={a} r={r} may={may} busy={busy} onDo={onDo} onSpot={props.onSpot} /> : null}
      {more && may ? (
        <form
          className="ch-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length < 2) return;
            onDo('Adding it', { kind: 'aspect', name: name.trim(), level: 2 });
            setName('');
          }}
        >
          <label>
            <span className="visually-hidden">Something else that counts</span>
            <input value={name} maxLength={60} placeholder="Something else that counts" onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="ask-wait-go" disabled={busy || name.trim().length < 2}>
            Add
          </button>
        </form>
      ) : null}
    </section>
  );
}

/** One respect: how much it counts, what it has to be, and what each option has of it. */
function Panel(props: {
  a: AspectWire;
  r: ChoiceWire;
  may: boolean;
  busy: boolean;
  onDo: Do;
  onSpot: (option: string, aspect: string) => void;
}) {
  const { a, r, may, busy, onDo } = props;
  const [edit, setEdit] = useState<string | undefined>();
  const [limit, setLimit] = useState('');
  const name = aspectName(a);
  const number = a.kind === 'number' || a.kind === 'money';
  const op = a.better === 'more' ? 'least' : 'most';
  // in the order of the towers, which never moves
  const live = r.options.filter((o) => !o.aside).sort((x, y) => Number(x.id.slice(1)) - Number(y.id.slice(1)));
  // "quiet", "medium", "loud": words that stand for more or less, the best first; the worst here asks for nothing
  const cells = live.flatMap((o) => (o.cells[a.id] !== undefined ? [o.cells[a.id]!] : []));
  const grades: readonly (readonly [number, string])[] =
    a.kind === 'number' && a.unit === undefined && cells.every((c) => typeof c.v === 'number' && !/\d/.test(c.words))
      ? [...new Map(cells.map((c) => [c.v as number, c.words] as const))]
          .sort((x, y) => (a.better === 'more' ? y[0] - x[0] : x[0] - y[0]))
          .slice(0, -1)
      : [];
  const [fix, setFix] = useState(r.people || live.some((o) => o.cells[a.id] === undefined));
  return (
    <div className="ch-panel">
      {may && !r.people ? (
        <div className="ch-levels" role="group" aria-label={`How much ${name} counts`}>
          {LEVEL.map((w, i) => (
            <button
              key={w}
              type="button"
              aria-pressed={a.counts === i}
              disabled={busy}
              onClick={() => onDo('Weighing it again', { kind: 'counts', aspect: a.id, level: i as LevelWire })}
            >
              <Dots level={i} />
              {w}
            </button>
          ))}
        </div>
      ) : null}
      {a.better === 'open' && number && may && !r.people && a.counts > 0 ? (
        <div className="rd-chips" role="group" aria-label={`What is better for ${name}`}>
          <small>Better is</small>
          <button type="button" disabled={busy} onClick={() => onDo('Weighing it again', { kind: 'better', aspect: a.id, better: 'less' })}>
            less
          </button>
          <button type="button" disabled={busy} onClick={() => onDo('Weighing it again', { kind: 'better', aspect: a.id, better: 'more' })}>
            more
          </button>
        </div>
      ) : null}
      {a.id === 'cost' ? null : !fix ? (
        <button type="button" className="chat-link ch-fix" onClick={() => setFix(true)}>
          {live.some((o) => o.cells[a.id]?.at !== undefined) ? 'Correct one, or see where it stands' : 'Correct one'}
        </button>
      ) : (
        <ul className="ch-values">
          {live.map((o) => {
            const c = o.cells[a.id];
            return (
              <li key={o.id}>
                <span>{o.name}</span>
                {edit === o.id ? (
                  <Edit
                    a={a}
                    busy={busy}
                    said={c?.words ?? ''}
                    currency={r.currency}
                    onClose={() => setEdit(undefined)}
                    onValue={(value) => {
                      setEdit(undefined);
                      onDo('Noting it', { kind: 'value', option: o.id, aspect: a.id, value });
                    }}
                  />
                ) : (
                  <span className="ch-value">
                    {may ? (
                      <button
                        type="button"
                        className="chat-link"
                        data-none={c === undefined}
                        aria-label={`Change ${name} of ${o.name}`}
                        onClick={() => setEdit(o.id)}
                      >
                        {c?.words ?? 'not said'}
                      </button>
                    ) : (
                      <b data-none={c === undefined}>{c?.words ?? 'not said'}</b>
                    )}
                    {c?.at !== undefined ? (
                      <button
                        type="button"
                        className="ch-lens"
                        aria-label={`Where ${o.name} says ${name}`}
                        onClick={() => props.onSpot(o.id, a.id)}
                      >
                        <Icon name="search" size={15} />
                      </button>
                    ) : null}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {may && !r.people && a.kind !== 'words' ? (
        a.must !== undefined ? (
          <p className="ch-must">
            <Icon name="key" size={15} />
            <span>
              Has to be <b>{a.must.words}</b>
            </span>
            <button
              type="button"
              className="chat-link"
              disabled={busy}
              onClick={() => onDo('Weighing it again', { kind: 'may', aspect: a.id })}
            >
              No longer
            </button>
          </p>
        ) : a.kind === 'yes' ? (
          <button
            type="button"
            className="chat-link"
            disabled={busy}
            onClick={() => onDo('Weighing it again', { kind: 'must', aspect: a.id, must: { op: 'is', value: a.better !== 'less' } })}
          >
            {a.better === 'less' ? 'It must not be there' : 'It has to be there'}
          </button>
        ) : a.better !== 'open' && grades.length > 0 ? (
          <div className="rd-chips" role="group" aria-label={`What ${name} has to be`}>
            <small>Has to be</small>
            {grades.map(([v, w]) => (
              <button
                key={w}
                type="button"
                disabled={busy}
                onClick={() => onDo('Weighing it again', { kind: 'must', aspect: a.id, must: { op, value: v } })}
              >
                {w} or better
              </button>
            ))}
          </div>
        ) : a.better !== 'open' ? (
          <form
            className="ch-limit"
            onSubmit={(e) => {
              e.preventDefault();
              const value = a.kind === 'date' ? limit : Number(limit);
              if (limit !== '' && (typeof value === 'string' || Number.isFinite(value)))
                onDo('Weighing it again', { kind: 'must', aspect: a.id, must: { op, value } });
              setLimit('');
            }}
          >
            <label>
              Has to be {a.kind === 'date' ? (op === 'most' ? 'by' : 'from') : op === 'most' ? 'at most' : 'at least'}
              <input
                type={a.kind === 'date' ? 'date' : 'number'}
                min={0}
                step="any"
                inputMode={a.kind === 'date' ? undefined : 'decimal'}
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
              />
            </label>
            {a.unit !== undefined ? (
              <span>{a.unit}</span>
            ) : a.kind === 'money' && r.currency !== undefined ? (
              <span>{r.currency}</span>
            ) : null}
            <button type="submit" className="ask-wait-go" disabled={busy || limit === ''}>
              Set
            </button>
          </form>
        ) : null
      ) : null}
    </div>
  );
}

/** What somebody knows of one option: yes or no, a number, a day, or how good it is. */
export function Edit(props: {
  a: AspectWire;
  busy: boolean;
  said: string;
  currency?: string | undefined;
  onValue: (v: Readonly<Record<string, unknown>> | null) => void;
  onClose?: () => void;
}) {
  const { a, busy } = props;
  const [v, setV] = useState('');
  if (a.kind === 'yes')
    return (
      <span className="rd-chips" role="group" aria-label={a.name}>
        <button type="button" disabled={busy} onClick={() => props.onValue({ v: true })}>
          Yes
        </button>
        <button type="button" disabled={busy} onClick={() => props.onValue({ v: false })}>
          No
        </button>
      </span>
    );
  if (a.kind === 'words')
    return (
      <span className="rd-chips" role="group" aria-label={a.name}>
        {(['Good', 'So-so', 'Bad'] as const).map((w, i) => (
          <button key={w} type="button" disabled={busy} onClick={() => props.onValue({ like: 2 - i, said: w })}>
            {w}
          </button>
        ))}
      </span>
    );
  return (
    <form
      className="ch-limit"
      onSubmit={(e) => {
        e.preventDefault();
        if (v !== '') props.onValue({ v: a.kind === 'date' ? v : Number(v) });
      }}
    >
      <label>
        <span className="visually-hidden">{a.name}</span>
        <input
          type={a.kind === 'date' ? 'date' : 'number'}
          step="any"
          inputMode={a.kind === 'date' ? undefined : 'decimal'}
          placeholder={a.kind === 'date' ? undefined : props.said.replace(/[^\d.]/g, '')}
          value={v}
          onChange={(e) => setV(e.target.value)}
        />
      </label>
      {a.unit !== undefined ? (
        <span>{a.unit}</span>
      ) : a.kind === 'money' && props.currency !== undefined ? (
        <span>{props.currency}</span>
      ) : null}
      <button type="submit" className="ask-wait-go" disabled={busy || v === ''}>
        Set
      </button>
      {props.onClose !== undefined ? (
        <button type="button" className="chat-link" onClick={props.onClose}>
          Leave it
        </button>
      ) : null}
    </form>
  );
}
