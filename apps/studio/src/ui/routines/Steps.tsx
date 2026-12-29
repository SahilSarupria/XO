/** ADR 0168, 0171 — the steps of a routine to touch: what each is answered with, where a reading should be, on which days; and one question at a time. */
import { useState } from 'react';
import type { RoutineWire, StepKindWire, StepWire, WhenWire } from '../../platform/wire-routines';
import { Icon } from '../icons';
import { n } from '../placing/parts';
import { DAY_LETTERS, DAY_NAMES, KIND, KINDS, KindSign, Zone } from './parts';

export type Change = Readonly<Record<string, unknown>> & { readonly kind: string };
type Do = (words: string, c: Change) => Promise<boolean>;

/** The days of the week as seven round buttons. */
export function DayPick(props: {
  days: readonly number[];
  label: string;
  busy: boolean;
  one?: boolean;
  onPick: (days: readonly number[]) => void;
}) {
  return (
    <div className="ro-days" role="group" aria-label={props.label}>
      {DAY_LETTERS.map((d, i) => {
        const on = props.days.includes(i + 1);
        return (
          <button
            key={i}
            type="button"
            aria-pressed={on}
            aria-label={DAY_NAMES[i]}
            disabled={props.busy}
            onClick={() =>
              props.onPick(
                props.one === true ? [i + 1] : on ? props.days.filter((x) => x !== i + 1) : [...props.days, i + 1].sort((a, b) => a - b),
              )
            }
          >
            {d}
          </button>
        );
      })}
    </div>
  );
}
const EVERY = [1, 2, 3, 4, 5, 6, 7];
/** When is it gone through? A tap says it; the hour comes after. */
export function WhenAsk(props: { r: RoutineWire; busy: boolean; onDo: Do; onClose?: () => void }) {
  const { r, busy, onDo } = props;
  const w: WhenWire = r.when;
  const [pick, setPick] = useState<'week' | 'each' | undefined>(
    r.often !== undefined && /week/i.test(r.often) && !/twice|two|three|\d/i.test(r.often) ? 'week' : undefined,
  );
  const [of, setOf] = useState(w.of ?? '');
  const [by, setBy] = useState(w.by ?? '');
  const set = (when: Readonly<Record<string, unknown>>) => void onDo('One moment', { kind: 'when', when });
  const hour = by !== '' && /^\d\d:\d\d$/.test(by) ? { by } : {};
  const same = (d: readonly number[]) => !r.whenever && w.kind === 'days' && w.days.join() === d.join();
  return (
    <section className="rd-ask" aria-label="When">
      <p>{r.often !== undefined && pick === 'week' ? 'Once a week: on which day?' : 'When do you go through it?'}</p>
      {pick === 'week' ? (
        <DayPick
          days={same(EVERY) || r.whenever || r.often !== undefined ? [] : w.days}
          label="On which days"
          busy={busy}
          one={r.often !== undefined}
          onPick={(days) => (days.length > 0 ? set({ kind: 'days', days, ...hour }) : undefined)}
        />
      ) : pick === 'each' ? (
        <form
          className="rd-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (of.trim().length > 1) set({ kind: 'each', of: of.trim() });
          }}
        >
          <label>
            <span className="visually-hidden">For each new what</span>
            <input autoFocus value={of} maxLength={40} placeholder="colleague, guest, delivery" onChange={(e) => setOf(e.target.value)} />
          </label>
          <button type="submit" className="ask-wait-go" disabled={busy || of.trim().length < 2}>
            For each one
          </button>
        </form>
      ) : (
        <div className="rd-chips">
          <button type="button" aria-pressed={same(EVERY)} disabled={busy} onClick={() => set({ kind: 'days', days: EVERY, ...hour })}>
            Every day
          </button>
          <button
            type="button"
            aria-pressed={same([1, 2, 3, 4, 5])}
            disabled={busy}
            onClick={() => set({ kind: 'days', days: [1, 2, 3, 4, 5], ...hour })}
          >
            Monday to Friday
          </button>
          <button type="button" disabled={busy} onClick={() => setPick('week')}>
            On some days
          </button>
          <button
            type="button"
            aria-pressed={!r.whenever && w.kind === 'month'}
            disabled={busy}
            onClick={() => set({ kind: 'month', on: 1 })}
          >
            Once a month
          </button>
          <button type="button" aria-pressed={!r.whenever && w.kind === 'each'} disabled={busy} onClick={() => setPick('each')}>
            For each new one
          </button>
          <button type="button" aria-pressed={!r.whenever && w.kind === 'any'} disabled={busy} onClick={() => set({ kind: 'any' })}>
            When it is needed
          </button>
        </div>
      )}
      <footer>
        {!r.whenever && w.kind === 'days' && w.times.length === 0 ? (
          <label className="ro-hour">
            <small>By</small>
            <input
              type="time"
              value={by}
              aria-label="By what time"
              disabled={busy}
              onChange={(e) => setBy(e.target.value)}
              onBlur={() => {
                if (by === (w.by ?? '')) return;
                const { by: _b, ...rest } = w.raw;
                set({ kind: rest['kind'], days: rest['days'], ...hour });
              }}
            />
          </label>
        ) : (
          <small>{r.whenever ? 'Then its days are seen.' : ''}</small>
        )}
        {pick !== undefined ? (
          <button type="button" className="chat-link" onClick={() => setPick(undefined)}>
            Back
          </button>
        ) : props.onClose !== undefined ? (
          <button type="button" className="chat-link" onClick={props.onClose}>
            Done
          </button>
        ) : null}
      </footer>
    </section>
  );
}
const ASKED: Readonly<Record<string, string>> = {
  kind: 'What tells most here?',
  limit: 'Should it be this?',
  step: 'Is this a step?',
};
/** One step XO is not sure of. */
export function StepAsk(props: { step: StepWire; left: number; busy: boolean; onDo: Do }) {
  const { step: s, left, busy, onDo } = props;
  const kinds: readonly StepKindWire[] = [...new Set<StepKindWire>([s.kind, 'tick', 'number', 'photo'])].slice(0, 4);
  return (
    <section className="mt-ask" aria-label="One question">
      <header>
        <p>{ASKED[s.ask ?? 'kind'] ?? ASKED['kind']}</p>
        <small aria-label={`${n(left, 'question')} left`}>
          {Array.from({ length: Math.min(left, 8) }, (_v, i) => (
            <i key={i} aria-hidden="true" data-on={i === 0} />
          ))}
        </small>
      </header>
      <blockquote>{s.line ?? s.text}</blockquote>
      <div className="ro-pick" role="group" aria-label="What it is answered with">
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            data-guess={k === s.kind}
            disabled={busy}
            onClick={() => void onDo('One moment', { kind: 'settle', step: s.id, as: k })}
          >
            <KindSign kind={k} size={26} />
            {KIND[k]}
            {k === s.kind && s.kind === 'number' && s.asks !== 'a number' ? <small>{s.asks.replace(/^a number,? /, '')}</small> : null}
          </button>
        ))}
      </div>
      <footer>
        <button
          type="button"
          className="chat-link"
          disabled={busy}
          onClick={() => void onDo('One moment', { kind: 'settle', step: s.id, as: 'off' })}
        >
          No step
        </button>
        {left > 1 ? (
          <button type="button" className="chat-link" disabled={busy} onClick={() => void onDo('One moment', { kind: 'settle_all' })}>
            Take all {left} as XO reads them
          </button>
        ) : null}
      </footer>
    </section>
  );
}
/** Ideas for a list nobody named steps for: tapped, or left. */
export function Ideas(props: { r: RoutineWire; busy: boolean; onDo: Do }) {
  const [on, setOn] = useState<readonly string[]>([]);
  const all = props.r.ideas;
  if (all.length === 0) return null;
  return (
    <section className="ro-ideas" aria-label="Ideas">
      <p>{props.r.steps.length === 0 ? 'What is on it? Tap, or say it in your words.' : 'More ideas'}</p>
      <div>
        {all.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={on.includes(s.id)}
            disabled={props.busy}
            onClick={() => setOn((l) => (l.includes(s.id) ? l.filter((x) => x !== s.id) : [...l, s.id]))}
          >
            <KindSign kind={s.kind} size={20} />
            {s.text}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="wy-main"
        disabled={props.busy || on.length === 0}
        onClick={() => void props.onDo('Putting them in', { kind: 'ideas', ids: on }).then((ok) => (ok ? setOn([]) : undefined))}
      >
        <Icon name="plus" size={17} />
        {on.length === 0 ? 'Tap what belongs on it' : `Put ${n(on.length, 'step')} on it`}
      </button>
      {props.r.ideasByModel ? <small className="wy-soft">Named by your model. What a reading should be, you say.</small> : null}
    </section>
  );
}
const shortDays = (d: readonly number[]): string =>
  d.length === 7
    ? ''
    : d.length > 4
      ? `not ${EVERY.filter((x) => !d.includes(x))
          .map((x) => DAY_NAMES[x - 1]!.slice(0, 3))
          .join(', ')}`
      : d.map((x) => DAY_NAMES[x - 1]!.slice(0, 3)).join(', ');
export function Steps(props: {
  r: RoutineWire;
  may: boolean;
  busy: boolean;
  open: string | undefined;
  lit: readonly string[];
  onOpen: (id: string | undefined) => void;
  onDo: Do;
}) {
  const { r } = props;
  const parts = r.steps.map((s, i) => (s.part !== undefined && s.part !== r.steps[i - 1]?.part ? s.part : undefined));
  return (
    <ol className="ro-steps" aria-label="The steps">
      {r.steps.map((s, i) => (
        <li key={s.id} data-lit={props.lit.includes(s.id)}>
          {parts[i] !== undefined ? <h6>{parts[i]}</h6> : null}
          <button type="button" aria-expanded={props.open === s.id} onClick={() => props.onOpen(props.open === s.id ? undefined : s.id)}>
            <KindSign kind={s.kind} size={24} />
            <span>
              {s.text}
              <small>
                {[
                  s.kind === 'tick' ? '' : s.asks.replace(/^a number, /, ''),
                  s.only !== undefined ? shortDays(s.only) : '',
                  s.otherwise ?? '',
                  s.count !== undefined && s.count.skipped > 0 ? `left out ${s.count.skipped} of ${s.count.asked}` : '',
                ]
                  .filter((x) => x !== '')
                  .join(' · ')}
              </small>
            </span>
            <Zone step={s} />
          </button>
          {props.open === s.id && props.may ? (
            <StepEdit
              s={s}
              days={r.when.kind === 'days' ? r.when.days : []}
              first={i === 0}
              last={i === r.steps.length - 1}
              before={r.steps[i - 1]?.id}
              after={r.steps[i + 1]?.id}
              busy={props.busy}
              onDo={props.onDo}
            />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
function StepEdit(props: {
  s: StepWire;
  /** The days the whole list is gone through on. */
  days: readonly number[];
  first: boolean;
  last: boolean;
  before: string | undefined;
  after: string | undefined;
  busy: boolean;
  onDo: Do;
}) {
  const { s, busy, onDo } = props;
  const [min, setMin] = useState(s.min?.toString() ?? '');
  const [max, setMax] = useState(s.max?.toString() ?? '');
  const [unit, setUnit] = useState(s.unit ?? '');
  const [text, setText] = useState(s.text);
  const value = (v: string) => (v.trim() === '' ? undefined : Number(v.replace(',', '.')));
  const [a, b] = [value(min), value(max)];
  const wrong = [a, b].some((x) => x !== undefined && !Number.isFinite(x)) || (a !== undefined && b !== undefined && a > b);
  const limits = a !== s.min || b !== s.max || unit.trim() !== (s.unit ?? '');
  const only = s.only ?? EVERY;
  return (
    <div className="ro-edit">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length > 1 && text.trim() !== s.text) void onDo('One moment', { kind: 'step', step: s.id, text: text.trim() });
        }}
      >
        <input aria-label="What the step is called" value={text} maxLength={160} onChange={(e) => setText(e.target.value)} />
        {text.trim() !== s.text && text.trim().length > 1 ? (
          <button type="submit" className="ask-wait-go" disabled={busy}>
            Call it so
          </button>
        ) : null}
      </form>
      <div className="ro-pick" role="group" aria-label="What it is answered with">
        {(s.kind === 'choice' ? [...KINDS, 'choice' as const] : KINDS).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={s.kind === k}
            disabled={busy}
            onClick={() => (k === s.kind || k === 'choice' ? undefined : void onDo('One moment', { kind: 'step', step: s.id, as: k }))}
          >
            <KindSign kind={k} size={22} />
            {KIND[k]}
          </button>
        ))}
      </div>
      {s.kind === 'number' ? (
        <form
          className="ro-limits"
          onSubmit={(e) => {
            e.preventDefault();
            if (!wrong)
              void onDo('One moment', {
                kind: 'step',
                step: s.id,
                as: 'number',
                ...(a !== undefined ? { min: a } : {}),
                ...(b !== undefined ? { max: b } : {}),
                ...(unit.trim() !== '' ? { unit: unit.trim() } : {}),
              });
          }}
        >
          <label>
            <small>At least</small>
            <input inputMode="decimal" value={min} maxLength={12} onChange={(e) => setMin(e.target.value)} />
          </label>
          <label>
            <small>At most</small>
            <input inputMode="decimal" value={max} maxLength={12} onChange={(e) => setMax(e.target.value)} />
          </label>
          <label>
            <small>Unit</small>
            <input value={unit} maxLength={12} onChange={(e) => setUnit(e.target.value)} />
          </label>
          {limits ? (
            <button type="submit" className="ask-wait-go" disabled={busy || wrong}>
              Set it
            </button>
          ) : null}
        </form>
      ) : null}
      {props.days.length > 1 ? (
        <DayPick
          days={only}
          label="On these days"
          busy={busy}
          onPick={(days) => (days.length > 0 ? void onDo('One moment', { kind: 'only', step: s.id, days }) : undefined)}
        />
      ) : null}
      <footer>
        <button
          type="button"
          className="chat-link"
          disabled={busy || props.first}
          onClick={() => void onDo('Moving it', { kind: 'move', step: s.id, before: props.before })}
        >
          Up
        </button>
        <button
          type="button"
          className="chat-link"
          disabled={busy || props.last}
          onClick={() => void onDo('Moving it', { kind: 'move', step: s.id, after: props.after })}
        >
          Down
        </button>
        <button
          type="button"
          className="chat-link"
          disabled={busy}
          onClick={() => void onDo('Taking it out', { kind: 'drop', steps: [s.id] })}
        >
          Take it out
        </button>
      </footer>
    </div>
  );
}
