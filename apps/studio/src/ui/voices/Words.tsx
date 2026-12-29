/** ADR 0182 — what somebody said, as they wrote it: the part that is meant stands out, the rest stays to be read. */
import type { SaidWire, ToneWire } from '../../platform/wire-voices';
import { Icon } from '../icons';
import { Sample } from './Crowd';

export interface Bit {
  readonly text: string;
  readonly look: 'rest' | 'said' | 'lit';
}
const LONG = 260;
/** All of a comment in stretches; a long one is cut where nothing of what is meant is lost. */
export function bitsOf(s: Pick<SaidWire, 'text' | 'from' | 'to' | 'lit'>, whole = false): readonly Bit[] {
  const cut = !whole && s.text.length > LONG;
  const a = cut ? Math.max(0, Math.min(s.from, Math.max(0, s.from - 70))) : 0;
  const b = cut ? Math.min(s.text.length, Math.max(s.to + 70, a + LONG)) : s.text.length;
  const lit = s.lit !== undefined && s.lit.from >= s.from && s.lit.to <= s.to ? s.lit : undefined;
  const out: Bit[] = [];
  const put = (from: number, to: number, look: Bit['look']): void => {
    if (to > from) out.push({ text: s.text.slice(from, to), look });
  };
  if (a > 0) out.push({ text: '… ', look: 'rest' });
  put(a, s.from, 'rest');
  if (lit === undefined) put(s.from, s.to, 'said');
  else {
    put(s.from, lit.from, 'said');
    put(lit.from, lit.to, 'lit');
    put(lit.to, s.to, 'said');
  }
  put(s.to, b, 'rest');
  if (b < s.text.length) out.push({ text: ' …', look: 'rest' });
  return out;
}
export function Stars(props: { mark: number }) {
  return (
    <span className="vc-stars" role="img" aria-label={`${props.mark} of 5`}>
      {[1, 2, 3, 4, 5].map((k) => (
        <i key={k} data-on={props.mark >= k - 0.25} data-half={props.mark >= k - 0.75 && props.mark < k - 0.25} aria-hidden="true" />
      ))}
    </span>
  );
}
const TONES: readonly (readonly [ToneWire, string])[] = [
  ['good', 'Likes it'],
  ['bad', 'Not happy'],
  ['wish', 'Wishes for it'],
  ['ask', 'Asks'],
  ['plain', 'Just says so'],
];
export function Quote(props: {
  said: SaidWire;
  open: boolean;
  may: boolean;
  busy: boolean;
  groups: readonly { readonly id: string; readonly name: string }[];
  group?: string | undefined;
  onOpen: () => void;
  onPut: (group: string | null) => void;
  onTone: (tone: ToneWire) => void;
  onAnswer: () => void;
  onAnswered: (on: boolean) => void;
}) {
  const { said: s } = props;
  // an address is there when it is needed, and in nobody's way before
  const foot = [s.who, s.day, ...s.rest].filter((x) => x !== undefined && x !== '' && (props.open || !x.includes('@')));
  return (
    <li className="vc-quote" data-tone={s.tone} data-grave={s.serious === 'hurt' || s.serious === 'wronged'} data-open={props.open}>
      <blockquote>
        {bitsOf(s, props.open).map((b, i) => (
          <span key={i} data-look={b.look}>
            {b.text}
          </span>
        ))}
      </blockquote>
      <footer>
        <Sample tone={s.tone} />
        {s.mark !== undefined ? <Stars mark={s.mark} /> : null}
        <small>{foot.join(' · ')}</small>
        {s.answered ? (
          <em>
            <Icon name="check" size={13} /> answered
          </em>
        ) : null}
        {props.may ? (
          <button type="button" aria-expanded={props.open} aria-label="More about this" onClick={props.onOpen}>
            <Icon name={props.open ? 'x' : 'dots'} size={18} />
          </button>
        ) : null}
      </footer>
      {props.open ? (
        <div className="vc-put">
          <button type="button" className="ask-wait-go" disabled={props.busy} onClick={props.onAnswer}>
            Answer {s.who !== undefined ? s.who.split(' ')[0] : 'them'}
          </button>
          <button type="button" className="chat-link" disabled={props.busy} onClick={() => props.onAnswered(!s.answered)}>
            {s.answered ? 'Not answered yet' : 'Already answered'}
          </button>
          <div role="group" aria-label="How it was meant">
            <small>Meant as</small>
            {TONES.map(([t, name]) => (
              <button key={t} type="button" className="vc-pick" aria-pressed={s.tone === t} disabled={props.busy} onClick={() => props.onTone(t)}>
                <Sample tone={t} />
                {name}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Where it belongs">
            <small>Belongs to</small>
            {props.groups.map((g) => (
              <button key={g.id} type="button" className="vc-pick" aria-pressed={props.group === g.id} disabled={props.busy} onClick={() => props.onPut(props.group === g.id ? null : g.id)}>
                {g.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </li>
  ); // prettier-ignore
}
