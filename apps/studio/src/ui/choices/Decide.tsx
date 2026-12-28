/** ADR 0158 — deciding: one tap and a few words why. Months later the card is the answer to "why did we choose them?", and it is brought up again on its day. */
import { useEffect, useRef, useState } from 'react';
import type { ChoiceWire } from '../../platform/wire-choices';
import { Icon } from '../icons';
import { dayIn } from '../roads/Rope';
import { aspectName, slot, type Paint } from './Towers';

export function Why(props: {
  r: ChoiceWire;
  paint: Paint;
  option: string;
  busy: boolean;
  onDecide: (why: string) => void;
  onClose: () => void;
}) {
  const { r } = props;
  const o = r.options.find((x) => x.id === props.option);
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, []);
  const [why, setWhy] = useState(r.decided?.option === props.option ? (r.decided.why ?? '') : '');
  if (o === undefined) return null;
  // what it has the most of among the things that count
  const strong = o.blocks
    .filter((b) => b.has > b.most * 0.6 && b.most > 0)
    .sort((a, b) => b.has - a.has)
    .slice(0, 5)
    .flatMap((b) => r.aspects.find((a) => a.id === b.aspect) ?? []);
  const first = r.options.find((x) => x.id === r.first);
  const word = (n: string) => n.charAt(0).toLowerCase() + n.slice(1);
  const has = (n: string) => why.toLowerCase().includes(n.toLowerCase());
  return (
    <form
      ref={box}
      className="rd-ask ch-decide"
      aria-label={`Take ${o.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        props.onDecide(why.trim());
      }}
    >
      <p>
        <b>{o.name}</b>. Why, in a few words?
      </p>
      {first !== undefined && first.id !== o.id && !r.level.includes(o.id) ? (
        <small>By what you said counts, {first.name} comes first. So the reason is worth writing down.</small>
      ) : null}
      {strong.length > 0 ? (
        <div className="rd-chips" role="group" aria-label="Reasons">
          {strong.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={has(aspectName(a))}
              onClick={() =>
                setWhy((w) =>
                  has(aspectName(a))
                    ? w
                        .split(/,\s*|\s+and\s+/)
                        .filter((x) => x.toLowerCase().trim() !== aspectName(a).toLowerCase())
                        .join(', ')
                    : w.trim() === ''
                      ? aspectName(a)
                      : `${w.trim()}, ${word(aspectName(a))}`,
                )
              }
            >
              <i className="ch-swatch" data-c={slot(props.paint, a.id) ?? 'x'} aria-hidden="true" />
              {aspectName(a)}
            </button>
          ))}
        </div>
      ) : null}
      <label>
        <span className="visually-hidden">Why {o.name}</span>
        <input value={why} maxLength={500} placeholder="In your own words" onChange={(e) => setWhy(e.target.value)} />
      </label>
      <div className="wy-go">
        <button type="submit" className="wy-main" disabled={props.busy}>
          <Icon name="check" size={17} />
          Decided
        </button>
        <button type="button" className="chat-link" onClick={props.onClose}>
          Not yet
        </button>
      </div>
    </form>
  );
}

const DAY = 86_400_000;
const later = (today: string, months: number): string => {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
};
/** What was decided, with what one does with it afterwards. */
export function Kept(props: {
  r: ChoiceWire;
  may: boolean;
  busy: boolean;
  onLook: (day: string | undefined) => void;
  onWent: (how: 'well' | 'so' | 'badly', note: string) => void;
  onWhy: () => void;
}) {
  const { r, may, busy } = props;
  const [when, setWhen] = useState(false);
  const [day, setDay] = useState('');
  const [note, setNote] = useState('');
  const d = r.decided;
  if (d === undefined) return null;
  const month = new Date(Date.parse(d.at)).toISOString().slice(0, 10);
  const others = r.options.filter((o) => o.id !== d.option).map((o) => o.name);
  const counted = r.aspects.filter((a) => a.counts >= 2 || a.must !== undefined).map((a) => aspectName(a).toLowerCase());
  return (
    <section className="ch-kept" aria-label="What was decided">
      <span className="ch-seal" aria-hidden="true">
        <Icon name="check" size={26} />
      </span>
      <div>
        <h5>{d.name}</h5>
        <p>{d.why !== undefined ? `“${d.why}”` : 'No reason was written down.'}</p>
        <small>
          {dayIn(month, r.today)}
          {d.cost !== undefined ? ` · ${d.cost}` : ''}
          {others.length > 0 ? ` · not ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}` : ''}
        </small>
        {counted.length > 0 && !r.people ? <small>What counted: {counted.slice(0, 6).join(', ')}</small> : null}
        {may && d.why === undefined ? (
          <button type="button" className="chat-link" disabled={busy} onClick={props.onWhy}>
            Say why
          </button>
        ) : null}
      </div>
      {r.went !== undefined ? (
        <p className="ch-went" data-how={r.went.how}>
          <Face how={r.went.how} />
          {r.went.how === 'well' ? 'It went well' : r.went.how === 'so' ? 'It went so-so' : 'It went badly'}
          {r.went.note !== undefined ? `: ${r.went.note}` : ''}
        </p>
      ) : r.due && may ? (
        <div className="ch-how">
          <p>You wanted to look at this again. How did it go?</p>
          <label>
            <span className="visually-hidden">What to remember</span>
            <input value={note} maxLength={300} placeholder="What to remember next time" onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="rd-chips" role="group" aria-label="How it went">
            {(['well', 'so', 'badly'] as const).map((h) => (
              <button key={h} type="button" disabled={busy} onClick={() => props.onWent(h, note.trim())}>
                <Face how={h} />
                {h === 'well' ? 'Well' : h === 'so' ? 'So-so' : 'Badly'}
              </button>
            ))}
          </div>
        </div>
      ) : r.look !== undefined ? (
        <p className="ch-look">
          <Icon name="bell" size={16} />
          XO brings it up on {dayIn(r.look, r.today)}.
          {may ? (
            <button type="button" className="chat-link" disabled={busy} onClick={() => props.onLook(undefined)}>
              No need
            </button>
          ) : null}
        </p>
      ) : may ? (
        when ? (
          <div className="rd-chips" role="group" aria-label="When to look at it again">
            {(
              [
                [3, 'in 3 months'],
                [6, 'in 6 months'],
                [12, 'in a year'],
              ] as const
            ).map(([m, w]) => (
              <button key={m} type="button" disabled={busy} onClick={() => props.onLook(later(r.today, m))}>
                {w}
              </button>
            ))}
            <form
              className="ch-limit"
              onSubmit={(e) => {
                e.preventDefault();
                if (day !== '') props.onLook(day);
              }}
            >
              <label>
                <span className="visually-hidden">On a day</span>
                <input
                  type="date"
                  value={day}
                  min={new Date(Date.parse(`${r.today}T00:00:00Z`) + DAY).toISOString().slice(0, 10)}
                  onChange={(e) => setDay(e.target.value)}
                />
              </label>
              <button type="submit" className="ask-wait-go" disabled={busy || day === ''}>
                This day
              </button>
            </form>
          </div>
        ) : (
          <button type="button" className="chat-link ch-again" onClick={() => setWhen(true)}>
            <Icon name="bell" size={15} />
            Look at it again some day
          </button>
        )
      ) : null}
    </section>
  );
}
const Face = (props: { how: string }) => (
  <svg className="ch-face" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M9 10h.01M15 10h.01" />
    <path d={props.how === 'well' ? 'M8 14c2 3 6 3 8 0' : props.how === 'so' ? 'M8.500 15h7' : 'M8 16.500c2-3 6-3 8 0'} />
  </svg>
);
