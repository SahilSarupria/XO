/**
 * ADR 0157 — one question at a time, and only one whose answer could change which option comes first: for how many, what a gap holds, or which of two one would
 * rather have. What cannot change the answer is not asked.
 */
import { useState } from 'react';
import type { ChangeWire, ChoiceWire, SideWire } from '../../platform/wire-choices';
import { Edit } from './Counts';
import { aspectName, slot, type Paint } from './Towers';

type Do = (words: string, c: ChangeWire) => void;
const NEED: Readonly<Record<string, { readonly ask: string; readonly quick: readonly (readonly [number, string])[] }>> = {
  head: {
    ask: 'For how many people?',
    quick: [
      [10, '10'],
      [20, '20'],
      [50, '50'],
      [100, '100'],
    ],
  },
  unit: {
    ask: 'How many do you need?',
    quick: [
      [1, '1'],
      [10, '10'],
      [50, '50'],
      [100, '100'],
    ],
  },
  hour: {
    ask: 'For how many hours?',
    quick: [
      [1, '1'],
      [4, '4'],
      [8, '8'],
      [40, '40'],
    ],
  },
  day: {
    ask: 'For how many days?',
    quick: [
      [1, '1'],
      [5, '5'],
      [20, '20'],
      [250, 'a year of work'],
    ],
  },
  sum: { ask: 'Of how much money in all?', quick: [] },
  month: {
    ask: 'For how long?',
    quick: [
      [6, '6 months'],
      [12, 'a year'],
      [24, '2 years'],
      [36, '3 years'],
    ],
  },
};
/** "How many payments a month?": asked in the words of what is paid for. */
export function needAsk(k: string, thing: string | undefined, every: string | undefined) {
  const q = NEED[k]!;
  const often = every === undefined ? '' : ` a ${every}`;
  if (k === 'sum') return { ask: every === undefined ? q.ask : `How much money goes through it${often}?`, quick: q.quick };
  if (k !== 'unit') return q;
  if (thing !== undefined) return { ask: `How many ${/[²2]$|kWh/.test(thing) ? thing : `${thing}s`}${often}?`, quick: [] };
  return { ask: every === undefined ? q.ask : `How many${often}?`, quick: q.quick };
}

export function Question(props: {
  r: ChoiceWire;
  paint: Paint;
  busy: boolean;
  onDo: Do;
  onWrite: (option: string, aspect: string) => void;
}) {
  const { r, busy, onDo } = props;
  const [skip, setSkip] = useState<readonly string[]>([]);
  const [n, setN] = useState('');
  const pass = (k: string) => () => setSkip((s) => [...s, k]);
  const name = (id: string) => r.options.find((o) => o.id === id)?.name ?? '';
  const ask = r.asks.find(
    (a) => !skip.includes(`${a.kind}${a.need ?? a.aspect ?? a.currency ?? ''}`) && ['need', 'rate', 'fx', 'better'].includes(a.kind),
  );
  const later = (k: string) => (
    <button type="button" className="chat-link" onClick={pass(k)}>
      Not now
    </button>
  );
  if (ask !== undefined) {
    const key = `${ask.kind}${ask.need ?? ask.aspect ?? ask.currency ?? ''}`;
    if (ask.kind === 'better') {
      const a = r.aspects.find((x) => x.id === ask.aspect);
      if (a !== undefined)
        return (
          <section className="rd-ask" aria-label="One question">
            <p>
              <b>{a.name}</b>: which is better for you?
            </p>
            <div className="rd-chips">
              <button
                type="button"
                disabled={busy}
                onClick={() => onDo('Weighing it again', { kind: 'better', aspect: a.id, better: 'less' })}
              >
                Less of it
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onDo('Weighing it again', { kind: 'better', aspect: a.id, better: 'more' })}
              >
                More of it
              </button>
              <button type="button" disabled={busy} onClick={() => onDo('Weighing it again', { kind: 'counts', aspect: a.id, level: 0 })}>
                It does not matter
              </button>
            </div>
          </section>
        );
    }
    const need = ask.kind === 'need' ? needAsk(ask.need!, ask.thing, ask.every) : undefined;
    const words =
      need?.ask ??
      (ask.kind === 'fx'
        ? `What is one ${ask.currency ?? ''} worth in ${r.currency ?? 'your money'}?`
        : 'What rate of tax comes on top, in percent?');
    const change = (v: number): ChangeWire =>
      ask.kind === 'need'
        ? { kind: 'need', need: { [ask.need!]: v, ...(ask.every !== undefined ? { each: ask.every } : {}) } }
        : ask.kind === 'fx'
          ? { kind: 'need', need: { fx: { [ask.currency!]: v } } }
          : { kind: 'need', need: { rate: v } };
    return (
      <section className="rd-ask" aria-label="One question">
        <p>{words}</p>
        <div className="rd-chips">
          {(need?.quick ?? []).map(([v, w]) => (
            <button key={v} type="button" disabled={busy} onClick={() => onDo('Working it out', change(v))}>
              {w}
            </button>
          ))}
          <form
            className="ch-limit"
            onSubmit={(e) => {
              e.preventDefault();
              if (Number(n) > 0) onDo('Working it out', change(Number(n)));
              setN('');
            }}
          >
            <label>
              <span className="visually-hidden">{words}</span>
              <input
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                placeholder={(need?.quick ?? []).length === 0 ? undefined : 'another'}
                value={n}
                onChange={(e) => setN(e.target.value)}
              />
            </label>
            <button type="submit" className="ask-wait-go" disabled={busy || !(Number(n) > 0)}>
              Set
            </button>
          </form>
        </div>
        <footer>{later(key)}</footer>
      </section>
    );
  }
  const gap = r.gaps.find((g) => g.matters && !skip.includes(`${g.option}${g.aspect}`));
  if (gap !== undefined) {
    const a = r.aspects.find((x) => x.id === gap.aspect);
    if (a !== undefined) {
      const left = r.gaps.filter((g) => g.matters && !skip.includes(`${g.option}${g.aspect}`)).length;
      const priced = (r.options.find((o) => o.id === gap.option)?.parts.length ?? 0) > 0;
      return (
        <section className="rd-ask" aria-label="One question">
          <p>
            {gap.aspect === 'cost' ? (
              <>{gap.words}</>
            ) : (
              <>
                <b>{name(gap.option)}</b> does not say: <b>{aspectName(a)}</b>
              </>
            )}
          </p>
          {gap.aspect !== 'cost' ? (
            <Edit
              a={a}
              busy={busy}
              said=""
              currency={r.currency}
              onValue={(value) => onDo('Noting it', { kind: 'value', option: gap.option, aspect: gap.aspect, value })}
            />
          ) : priced ? (
            <div className="rd-chips">
              <button type="button" disabled={busy} onClick={() => onDo('Working it out', { kind: 'tax', option: gap.option, tax: 'in' })}>
                Tax is in it
              </button>
              <button type="button" disabled={busy} onClick={() => onDo('Working it out', { kind: 'tax', option: gap.option, tax: 'out' })}>
                It comes on top
              </button>
            </div>
          ) : (
            <Edit
              a={{ ...a, kind: 'money', name: `Price of ${name(gap.option)}` }}
              busy={busy}
              said=""
              currency={r.currency}
              onValue={(value) =>
                value !== null && onDo('Working it out', { kind: 'price', option: gap.option, amount: Number(value['v']) })
              }
            />
          )}
          <footer>
            <small>{left > 1 ? `${left} things could change the answer.` : 'This could change the answer.'}</small>
            <button type="button" className="chat-link" disabled={busy} onClick={() => props.onWrite(gap.option, gap.aspect)}>
              Ask them
            </button>
            {later(`${gap.option}${gap.aspect}`)}
          </footer>
        </section>
      );
    }
  }
  const d = r.duel;
  if (d === undefined || r.answered >= 6 || skip.includes('duel')) return null;
  const Side = (p: { id: string; other: string; sides: readonly SideWire[] }) => (
    <button
      type="button"
      className="ch-side"
      disabled={busy}
      aria-label={`${name(p.id)}: ${p.sides.map((s) => s.words).join(', ')}`}
      onClick={() => onDo('Weighing it again', { kind: 'rather', win: p.id, lose: p.other })}
    >
      <b>{name(p.id)}</b>
      <ul>
        {p.sides.slice(0, 4).map((s) => (
          <li key={s.aspect}>
            <i className="ch-swatch" data-c={slot(props.paint, s.aspect) ?? 'x'} aria-hidden="true" />
            {s.words}
          </li>
        ))}
      </ul>
    </button>
  );
  return (
    <section className="ch-duel" aria-label="One question">
      <p>If only these two were left, which one?</p>
      <div>
        <Side id={d.first} other={d.other} sides={d.gains} />
        <i className="ch-or" aria-hidden="true">
          or
        </i>
        <Side id={d.other} other={d.first} sides={d.gives} />
      </div>
      <footer>
        <small>{r.answered === 0 ? 'Your answer sets how much each thing counts.' : `${r.answered} answered. All of them hold.`}</small>
        {later('duel')}
      </footer>
    </section>
  );
}
