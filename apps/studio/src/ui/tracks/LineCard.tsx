/** ADR 0175 — one line: what it is, whose, by when; one tap or a swipe takes it a stage on, and a tap opens everything that was said of it. */
import { useRef, useState, type PointerEvent } from 'react';
import type { FieldWire, LineWire, MarkWire, OpenedWire, StageWire } from '../../platform/wire-tracks';
import { Share } from '../gather/PeopleCard';
import { Icon } from '../icons';
import { Disc, initials } from '../placing/parts';
import { Spinner } from '../primitives';
import { FieldSign } from './parts';

export interface LineDo {
  /** What happened to it, as the API takes it. */
  readonly turn: (line: string, b: Readonly<Record<string, unknown>>, words?: string) => Promise<boolean>;
  readonly tell: (line: string, text: string) => Promise<boolean>;
  readonly write?: (l: LineWire) => void;
}
const SWIPE = 88;
export interface LineProps {
  line: LineWire;
  stages: readonly StageWire[];
  fields: readonly FieldWire[];
  one: string;
  may: boolean;
  busy: boolean;
  lit: boolean;
  open: boolean;
  opened: OpenedWire | undefined;
  showStage: boolean;
  /** What is known of it is shown beside the columns, not in the card. */
  apart?: boolean;
  onOpen: () => void;
  do: LineDo;
}
export function LineCard(props: LineProps) {
  const { line: l, stages } = props;
  const i = stages.findIndex((s) => s.id === l.stage);
  const next = i < 0 || stages[i]!.end ? undefined : stages[i + 1];
  const stage = stages[i];
  const [dx, setDx] = useState(0);
  const from = useRef<{ x: number; y: number; on: boolean; far: number } | undefined>(undefined);
  const inside = props.open && props.apart !== true;
  const can = props.may && next !== undefined && !inside && !props.busy;
  const move = () => (next === undefined ? undefined : void props.do.turn(l.id, { stage: next.id }));
  const down = (e: PointerEvent) => {
    if (can && e.pointerType === 'touch') from.current = { x: e.clientX, y: e.clientY, on: false, far: 0 };
  };
  const drag = (e: PointerEvent) => {
    const f = from.current;
    if (f === undefined) return;
    const [x, y] = [e.clientX - f.x, e.clientY - f.y];
    if (!f.on && Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) from.current = undefined;
    else if (f.on || x > 12) {
      f.on = true;
      f.far = Math.max(0, Math.min(140, x));
      setDx(f.far);
    }
  };
  const up = () => {
    const gone = from.current?.on === true && from.current.far >= SWIPE;
    from.current = undefined;
    setDx(0);
    if (gone) move();
  };
  const few = l.facts.filter((f) => f.shown !== l.sub).slice(0, 2);
  return (
    <li className="tk-line" data-stand={l.stand} data-lit={props.lit} data-open={props.open}>
      {can && dx > 0 ? (
        <span className="tk-under" data-far={dx >= SWIPE} aria-hidden="true">
          <Icon name="check" size={18} />
          {next!.name}
        </span>
      ) : null}
      <div
        className="tk-card"
        style={dx > 0 ? { transform: `translateX(${dx}px)` } : undefined}
        onPointerDown={down}
        onPointerMove={drag}
        onPointerUp={up}
        onPointerCancel={() => {
          from.current = undefined;
          setDx(0);
        }}
      >
        <button type="button" className="tk-open" aria-expanded={props.open} onClick={props.onOpen}>
          <span className="tk-what">
            <b>{l.title}</b>
            {l.sub !== undefined ? <span>{l.sub}</span> : null}
          </span>
          <span className="tk-chips">
            {l.due !== undefined && l.stand !== 'over' ? (
              <span data-tone={l.stand === 'late' ? 'late' : l.stand === 'today' ? 'now' : undefined}>
                <Icon name="clock" size={14} />
                {l.due.words}
              </span>
            ) : null}
            {props.showStage && stage !== undefined ? <span data-tone="stage">{stage.name}</span> : null}
            {l.fresh ? <span data-tone="new">new</span> : null}
            {l.long !== undefined ? (
              <span data-tone="late">
                {l.long.days} days here, usually {l.long.usual}
              </span>
            ) : l.still !== undefined ? (
              <span>no word for {l.still.days} days</span>
            ) : null}
            {!inside ? few.map((f) => <span key={f.field}>{f.shown}</span>) : null}
            {l.photos.length > 0 ? (
              <span>
                <Icon name="image" size={14} />
                {l.photos.length}
              </span>
            ) : null}
          </span>
        </button>
        {props.may && next !== undefined && !inside ? (
          <button type="button" className="tk-next" disabled={props.busy} aria-label={`${l.title}: on to ${next.name}`} onClick={move}>
            <span>{next.name}</span>
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M3.500 9h10M9.500 4.500L14 9l-4.500 4.500" />
            </svg>
          </button>
        ) : null}
      </div>
      {props.open && props.apart !== true ? <LineOpen {...props} /> : null}
    </li>
  );
}
const said = (m: MarkWire): { readonly head: string; readonly body?: string } => {
  switch (m.kind) {
    case 'made':
      return { head: m.text === 'brought' ? 'Brought here' : m.to !== undefined ? `Added, in “${m.to}”` : 'Added' };
    case 'stage':
      return { head: m.to !== undefined ? `“${m.to}”` : 'No stage any more' };
    case 'field':
      return { head: `${m.field ?? 'Changed'}: ${m.to ?? 'taken out'}`, ...(m.from !== undefined ? { body: `was ${m.from}` } : {}) };
    case 'told':
      return { head: 'Told them', ...(m.text !== undefined ? { body: m.text } : {}) };
    case 'word':
      return { head: 'They wrote', ...(m.text !== undefined ? { body: m.text } : {}) };
    case 'still':
      return { head: 'Still true' };
    case 'off':
      return { head: 'Taken off the list' };
    default:
      return { head: m.text ?? 'Noted' };
  }
};
/** "Thu 24 Dec, 5 days late". */
const dayWords = (d: { readonly day: string; readonly words: string }): string => {
  const day = new Date(`${d.day}T00:00:00Z`)
    .toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .replace(',', '');
  return d.words.startsWith(day) ? d.words : `${day}, ${d.words}`;
};
const whole = (u: string) => (/^https?:/.test(u) ? u : `${window.location.origin}/api${u}`);
/** Everything of a line: its stage, what is known, what was said, and the page of whoever it is for. */
export function LineOpen(props: LineProps) {
  const { line: l, may, busy } = props;
  const [field, setField] = useState<string | undefined>();
  const [note, setNote] = useState('');
  const [tell, setTell] = useState('');
  const [page, setPage] = useState(false);
  const [all, setAll] = useState(false);
  const marks = props.opened?.marks;
  const shown = all ? marks : marks?.slice(0, 5);
  const known = props.fields.map((f) => {
    const x = l.facts.find((y) => y.field === f.id);
    const v = f.due && l.due !== undefined ? { shown: dayWords(l.due), value: l.due.day } : (x ?? { shown: '', value: '' });
    return { f, ...v };
  });
  const title = props.fields.find((f) => !f.due && !l.facts.some((x) => x.field === f.id) && (f.kind === 'text' || f.kind === 'person'));
  return (
    <div className="tk-in">
      {props.stages.length > 0 ? (
        <div className="tk-to" role="group" aria-label="Where it is">
          {props.stages.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s.id === l.stage}
              disabled={!may || busy}
              onClick={() => void props.do.turn(l.id, { stage: s.id })}
            >
              {s.name}
            </button>
          ))}
        </div>
      ) : null}
      {l.word !== undefined ? <WordFrom line={l} busy={busy || !may} onTell={(t) => props.do.tell(l.id, t)} /> : null}
      <dl className="tk-facts">
        {known.map(({ f, shown: s, value }) => {
          const v = f.id === title?.id && value === '' ? l.title : s;
          const raw = f.id === title?.id && value === '' ? l.title : value;
          return (
            <div key={f.id}>
              <dt>
                <FieldSign kind={f.kind} size={17} />
                {f.name}
              </dt>
              <dd>
                {field === f.id ? (
                  <FieldEdit
                    field={f}
                    value={raw}
                    busy={busy}
                    onDone={(x) =>
                      void (x === undefined || x === raw ? Promise.resolve(true) : props.do.turn(l.id, { values: { [f.id]: x } })).then(
                        (ok) => (ok ? setField(undefined) : undefined),
                      )
                    }
                  />
                ) : may ? (
                  <button
                    type="button"
                    aria-label={`Change ${f.name.toLowerCase()}${v !== '' ? `: ${v}` : ''}`}
                    data-empty={v === ''}
                    onClick={() => setField(f.id)}
                  >
                    {v === '' ? 'add' : v}
                  </button>
                ) : (
                  <span>{v}</span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {shown === undefined ? (
        <Spinner label="Looking up what was said" />
      ) : (
        <ol className="tk-path" aria-label="What was said">
          {shown.map((m, i) => {
            const w = said(m);
            return (
              <li key={`${m.at}/${i}`} data-kind={m.kind}>
                <span>
                  {m.kind === 'stage' && m.from !== undefined ? <s>{m.from}</s> : null}
                  <b>{w.head}</b>
                </span>
                {w.body !== undefined ? <p>{w.body}</p> : null}
                <small>
                  {[m.day, m.by, m.via !== undefined ? `through ${m.via}` : undefined]
                    .filter((x) => x !== undefined && x !== '')
                    .join(' · ')}
                </small>
              </li>
            );
          })}
        </ol>
      )}
      {marks !== undefined && marks.length > 5 && !all ? (
        <button type="button" className="chat-link" onClick={() => setAll(true)}>
          {marks.length - 5} earlier
        </button>
      ) : null}
      {may ? (
        <form
          className="rd-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim() !== '') void props.do.turn(l.id, { note: note.trim() }).then((ok) => (ok ? setNote('') : undefined));
          }}
        >
          <label>
            <span className="visually-hidden">A note about {l.title}</span>
            <input value={note} maxLength={600} placeholder="A note, for people here" onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="ask-wait-go" disabled={busy || note.trim() === ''}>
            Note it
          </button>
        </form>
      ) : null}
      {page && props.opened?.url !== undefined ? (
        <div className="tk-page">
          <p>
            <b>Their page</b> shows where it stands. No note is on it.
          </p>
          <div>
            <Share address={whole(props.opened.url)} words={`The page of ${l.title}`} text="Copy the link" />
            <a className="chat-link" href={whole(props.opened.url)} target="_blank" rel="noreferrer">
              See it
            </a>
          </div>
          <form
            className="rd-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (tell.trim() !== '') void props.do.tell(l.id, tell.trim()).then((ok) => (ok ? setTell('') : undefined));
            }}
          >
            <label>
              <span className="visually-hidden">Something for their page</span>
              <input value={tell} maxLength={600} placeholder="Something to put on it" onChange={(e) => setTell(e.target.value)} />
            </label>
            <button type="submit" className="ask-wait-go" disabled={busy || tell.trim() === ''}>
              Put it there
            </button>
          </form>
        </div>
      ) : null}
      {may ? (
        <div className="tk-more">
          {props.opened?.url !== undefined ? (
            <button type="button" className="chat-link" aria-expanded={page} onClick={() => setPage((x) => !x)}>
              Their page
            </button>
          ) : null}
          {props.do.write !== undefined ? (
            <button type="button" className="chat-link" onClick={() => props.do.write!(l)}>
              Write to them
            </button>
          ) : null}
          {l.still !== undefined ? (
            <button type="button" className="chat-link" disabled={busy} onClick={() => void props.do.turn(l.id, { still: true })}>
              Still true
            </button>
          ) : null}
          <button type="button" className="chat-link" disabled={busy} onClick={() => void props.do.turn(l.id, { off: true })}>
            Take it off
          </button>
        </div>
      ) : null}
    </div>
  );
}
function FieldEdit(props: { field: FieldWire; value: string; busy: boolean; onDone: (v: string | undefined) => void }) {
  const { field: f } = props;
  const [v, setV] = useState(props.value);
  if (f.kind === 'choice' || f.kind === 'yes_no') {
    const all = f.kind === 'yes_no' ? ['Yes', 'No'] : (f.choices ?? []);
    return (
      <span className="rd-chips">
        {all.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={c === props.value}
            disabled={props.busy}
            onClick={() => props.onDone(c === props.value ? '' : c)}
          >
            {c}
          </button>
        ))}
        <button type="button" className="chat-link" onClick={() => props.onDone(undefined)}>
          Leave it
        </button>
      </span>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        props.onDone(v.trim());
      }}
    >
      <input
        autoFocus
        aria-label={f.name}
        type={f.kind === 'date' ? 'date' : 'text'}
        inputMode={f.kind === 'number' ? 'decimal' : undefined}
        value={v}
        maxLength={400}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => (e.key === 'Escape' ? props.onDone(undefined) : undefined)}
      />
      <button type="submit" className="ask-wait-go" disabled={props.busy}>
        Save
      </button>
    </form>
  );
}
/** What whoever it is for wrote, and an answer that stands on their page. */
export function WordFrom(props: { line: LineWire; busy: boolean; onTell: (text: string) => Promise<boolean>; named?: boolean }) {
  const { line: l } = props;
  const [text, setText] = useState('');
  if (l.word === undefined) return null;
  return (
    <div className="tk-word">
      <Disc text={initials(l.word.who ?? l.title)} size={30} />
      <div>
        <small>
          {[l.word.who ?? l.title, props.named === true ? l.title : undefined, l.word.day].filter((x) => x !== undefined).join(' · ')}
        </small>
        <p>{l.word.text}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() !== '') void props.onTell(text.trim()).then((ok) => (ok ? setText('') : undefined));
          }}
        >
          <input
            aria-label={`An answer to: ${l.word.text}`}
            value={text}
            maxLength={600}
            placeholder="The answer stands on their page"
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="ask-wait-go" disabled={props.busy || text.trim() === ''}>
            Answer
          </button>
        </form>
      </div>
    </div>
  );
}
