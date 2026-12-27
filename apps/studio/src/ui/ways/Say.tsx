/** ADR 0133 — what XO understood, as one sentence of parts. Each part is a tap to change, and the rows are counted again at once. */
import { useState } from 'react';
import type { ColumnWire, CondWire, ScheduleWire, WantWire, WaysWire, WhenWire } from '../../platform/wire-ways';
import { myTimezone } from '../../platform/wire-ways';
import { Icon, type IconName } from '../icons';

const KIND: Readonly<Record<ColumnWire['kind'], IconName>> = {
  words: 'tidy',
  number: 'chart',
  day: 'clock',
  address: 'mail',
  text: 'text',
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
type Open = 'list' | 'when' | 'add' | number | undefined;

export function Say(props: {
  ways: WaysWire;
  want: WantWire;
  busy: boolean;
  onChange: (w: WantWire) => void;
  onList: (id: string) => void;
}) {
  const { ways: w, want } = props;
  const [open, setOpen] = useState<Open>();
  const toggle = (o: Open) => setOpen((x) => (x === o ? undefined : o));
  const change = (next: WantWire) => {
    setOpen(undefined);
    props.onChange(next);
  };
  const { top: _top, ...rest } = want;
  return (
    <div className="wy-say">
      <div className="wy-parts" role="group" aria-label="What XO understood. Tap a part to change it">
        <button type="button" className="wy-part" data-kind="list" aria-expanded={open === 'list'} onClick={() => toggle('list')}>
          <Icon name="table" size={16} />
          {w.list?.name}
        </button>
        {want.where.map((c, i) => (
          <span key={`${c.column}-${c.test}-${i}`} className="wy-part" data-kind="cond">
            <button type="button" aria-expanded={open === i} onClick={() => toggle(i)}>
              {w.words.where[i] ?? c.column}
            </button>
            <button
              type="button"
              className="wy-off"
              aria-label={`Leave out “${w.words.where[i] ?? c.column}”`}
              onClick={() => change({ ...want, where: want.where.filter((_, k) => k !== i) })}
            >
              <Icon name="x" size={13} />
            </button>
          </span>
        ))}
        {w.words.top !== undefined ? (
          <span className="wy-part" data-kind="cond">
            <span>{w.words.top}</span>
            <button type="button" className="wy-off" aria-label={`Leave out “${w.words.top}”`} onClick={() => change(rest)}>
              <Icon name="x" size={13} />
            </button>
          </span>
        ) : null}
        <button type="button" className="wy-part" data-kind="add" aria-expanded={open === 'add'} onClick={() => toggle('add')}>
          <Icon name="plus" size={14} />
          only those…
        </button>
        <button type="button" className="wy-part" data-kind="when" aria-expanded={open === 'when'} onClick={() => toggle('when')}>
          <Icon name="clock" size={15} />
          {want.when.kind === 'now' ? 'once' : w.words.when.replace(/ \(.*\)$/, '')}
        </button>
      </div>
      {open === 'list' ? (
        <ul className="ask-tiles wy-in" aria-label="What it is about">
          {w.lists.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                aria-pressed={l.id === want.about}
                onClick={() => {
                  setOpen(undefined);
                  if (l.id !== want.about) props.onList(l.id);
                }}
              >
                <Icon name="table" size={18} />
                {l.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {open === 'when' ? <When when={want.when} onPick={(when) => change({ ...want, when })} /> : null}
      {open === 'add' || typeof open === 'number' ? (
        <Only
          key={String(open)}
          columns={w.columns}
          {...(typeof open === 'number' ? { from: want.where[open]! } : {})}
          onPick={(c) =>
            change({ ...want, where: typeof open === 'number' ? want.where.map((x, i) => (i === open ? c : x)) : [...want.where, c] })
          }
        />
      ) : null}
    </div>
  );
}

function When(props: { when: WhenWire; onPick: (w: WhenWire) => void }) {
  const [weekday, setWeekday] = useState(1);
  const timezone = myTimezone();
  const every = (s: Omit<ScheduleWire, 'timezone'>): WhenWire => ({ kind: 'every', schedule: { at: '09:00', ...s, timezone } });
  const now = props.when;
  const on = (e?: ScheduleWire['every']) => (e === undefined ? false : now.kind === 'every' && now.schedule.every === e);
  return (
    <div className="wy-in">
      <ul className="ask-tiles" aria-label="When">
        {(
          [
            ['Once', 'check', { kind: 'now' }, now.kind === 'now'],
            ['When the list changes', 'bolt', { kind: 'new' }, now.kind === 'new'],
            ['Every day', 'clock', every({ every: 'day' }), on('day') && !(now.kind === 'every' && now.schedule.working === true)],
            ['Monday to Friday', 'clock', every({ every: 'day', working: true }), now.kind === 'every' && now.schedule.working === true],
            ['Every month', 'clock', every({ every: 'month', day: 1 }), on('month')],
          ] as const
        ).map(([words, icon, when, pressed]) => (
          <li key={words}>
            <button type="button" aria-pressed={pressed} onClick={() => props.onPick(when)}>
              <Icon name={icon} size={18} />
              {words}
            </button>
          </li>
        ))}
      </ul>
      <div className="wy-week" role="group" aria-label="Every week, on">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <button
            key={d}
            type="button"
            aria-label={`Every ${DAYS[d]!}`}
            aria-pressed={now.kind === 'every' && now.schedule.every === 'week' && (now.schedule.weekday ?? weekday) === d}
            onClick={() => {
              setWeekday(d);
              props.onPick(every({ every: 'week', weekday: d }));
            }}
          >
            {DAYS[d]!.slice(0, 2)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One condition: the column first, then what it says. Values are tapped, never typed where the list has them. */
export function Only(props: { columns: readonly ColumnWire[]; from?: CondWire; onPick: (c: CondWire) => void }) {
  const [col, setCol] = useState<ColumnWire | undefined>(() => props.columns.find((c) => c.header === props.from?.column));
  const [not, setNot] = useState(props.from?.test === 'not_equals');
  const [way, setWay] = useState(() => (/below|at_most/.test(props.from?.test ?? '') ? 'below' : 'above'));
  const [n, setN] = useState(String(props.from?.days ?? (typeof props.from?.value === 'number' ? props.from.value : '')));
  const [t, setT] = useState(typeof props.from?.value === 'string' ? props.from.value : '');
  const num = Number(n);
  if (col === undefined)
    return (
      <ul className="ask-tiles wy-in" aria-label="Only those where">
        {props.columns.map((c) => (
          <li key={c.header}>
            <button type="button" onClick={() => setCol(c)}>
              <Icon name={KIND[c.kind]} size={18} />
              {c.header}
            </button>
          </li>
        ))}
      </ul>
    );
  const pick = (c: Omit<CondWire, 'column'>) => props.onPick({ column: col.header, ...c });
  return (
    <div className="wy-in wy-only">
      <p>
        <button type="button" className="chat-link" onClick={() => setCol(undefined)}>
          {col.header}
        </button>
      </p>
      {col.kind === 'words' ? (
        <>
          <div className="wy-switch" role="group" aria-label="Is or is not">
            <button type="button" aria-pressed={!not} onClick={() => setNot(false)}>
              is
            </button>
            <button type="button" aria-pressed={not} onClick={() => setNot(true)}>
              is not
            </button>
          </div>
          <ul className="ask-tiles" aria-label={`What “${col.header}” says`}>
            {col.values.map((v) => (
              <li key={v}>
                <button
                  type="button"
                  aria-pressed={props.from?.value === v}
                  onClick={() => pick({ test: not ? 'not_equals' : 'equals', value: v })}
                >
                  {v}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {col.kind === 'number' ? (
        <form
          className="wy-number"
          onSubmit={(e) => {
            e.preventDefault();
            if (n.trim() !== '' && Number.isFinite(num)) pick({ test: way, value: num });
          }}
        >
          <div className="wy-switch" role="group" aria-label="Over or under">
            <button type="button" aria-pressed={way === 'above'} onClick={() => setWay('above')}>
              over
            </button>
            <button type="button" aria-pressed={way === 'below'} onClick={() => setWay('below')}>
              under
            </button>
          </div>
          <input inputMode="decimal" aria-label={`How much for ${col.header}`} value={n} onChange={(e) => setN(e.target.value)} />
          <button type="submit" className="ask-wait-go">
            OK
          </button>
        </form>
      ) : null}
      {col.kind === 'day' ? (
        <>
          <ul className="ask-tiles" aria-label={`When ${col.header} is`}>
            <li>
              <button type="button" aria-pressed={props.from?.test === 'date_past'} onClick={() => pick({ test: 'date_past' })}>
                has passed
              </button>
            </li>
            {[7, 14, 30].map((d) => (
              <li key={`next-${d}`}>
                <button
                  type="button"
                  aria-pressed={props.from?.test === 'date_within' && props.from.days === d}
                  onClick={() => pick({ test: 'date_within', days: d })}
                >
                  in the next {d} days
                </button>
              </li>
            ))}
            {[7, 30, 90].map((d) => (
              <li key={`ago-${d}`}>
                <button
                  type="button"
                  aria-pressed={props.from?.test === 'date_older_than' && props.from.days === d}
                  onClick={() => pick({ test: 'date_older_than', days: d })}
                >
                  more than {d} days ago
                </button>
              </li>
            ))}
          </ul>
          <form
            className="wy-number"
            onSubmit={(e) => {
              e.preventDefault();
              if (Number.isInteger(num) && num > 0) pick({ test: 'date_older_than', days: num });
            }}
          >
            <span>more than</span>
            <input inputMode="numeric" aria-label="Days ago" value={n} onChange={(e) => setN(e.target.value)} />
            <span>days ago</span>
            <button type="submit" className="ask-wait-go">
              OK
            </button>
          </form>
        </>
      ) : null}
      {col.kind === 'text' ? (
        <form
          className="wy-number"
          onSubmit={(e) => {
            e.preventDefault();
            if (t.trim() !== '') pick({ test: 'contains', value: t.trim() });
          }}
        >
          <span>has</span>
          <input aria-label={`Words in ${col.header}`} value={t} onChange={(e) => setT(e.target.value)} />
          <button type="submit" className="ask-wait-go">
            OK
          </button>
        </form>
      ) : null}
      <ul className="ask-tiles" aria-label="Filled in or not">
        <li>
          <button type="button" aria-pressed={props.from?.test === 'empty'} onClick={() => pick({ test: 'empty' })}>
            is empty
          </button>
        </li>
        <li>
          <button type="button" aria-pressed={props.from?.test === 'not_empty'} onClick={() => pick({ test: 'not_empty' })}>
            is filled in
          </button>
        </li>
      </ul>
    </div>
  );
}

/** The rows, as dots: those that fit stand out of all there are. Past a hundred, a dot stands for several. */
export function Field(props: { of: number; count: number }) {
  const { of, count } = props;
  const dots = Math.min(100, of);
  const on = count === 0 ? 0 : count === of ? dots : Math.max(1, Math.min(dots - 1, Math.round((count / of) * dots)));
  const say = `${count.toLocaleString('en-GB')} of ${of.toLocaleString('en-GB')} ${of === 1 ? 'row' : 'rows'}`;
  return (
    <div className="wy-field" role="img" aria-label={say}>
      <p aria-hidden="true">
        <b>{count.toLocaleString('en-GB')}</b> of {of.toLocaleString('en-GB')}
      </p>
      <span className="wy-dots" aria-hidden="true">
        {Array.from({ length: dots }, (_, i) => (
          <i key={i} data-on={i < on} />
        ))}
      </span>
    </div>
  );
}
