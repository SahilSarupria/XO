/**
 * The desk's small parts: the position bar (records that agree, are short, are higher, are held, are not yet reconciled), the
 * typographic figures, and state chips. Colour always comes with words.
 */
import type { ReactNode } from 'react';
import '../styles/desk.css';

export type DeskTone = 'agree' | 'short' | 'higher' | 'held' | 'open' | 'only' | 'person' | 'xo' | 'neutral';

/** Minor units (paise, cents) as money, Indian grouping, two decimals. */
export function moneyMinor(minor: number, currency?: string): string {
  if (currency === undefined) return (minor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  try {
    // grouped the way the currency's own country writes it (₹1,23,456.00 for rupees)
    const locale = currency === 'INR' ? 'en-IN' : undefined;
    return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
      minor / 100,
    );
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

export interface BarSegment {
  readonly tone: Extract<DeskTone, 'agree' | 'short' | 'higher' | 'held' | 'open' | 'only'>;
  readonly n: number;
  readonly label: string;
}

/** One bar, split by records. The label says it all in words, for anyone who does not see colour. */
export function PositionBar(props: { segments: readonly BarSegment[]; size?: 'thin'; legend?: boolean; label: string }) {
  const shown = props.segments.filter((s) => s.n > 0);
  const total = shown.reduce((a, s) => a + s.n, 0);
  const words = shown.map((s) => `${s.n} ${s.label}`).join(', ');
  return (
    <div>
      <div className="desk-bar" data-size={props.size} role="img" aria-label={`${props.label}: ${words || 'nothing yet'}`}>
        {shown.map((s) => (
          <span
            key={s.tone}
            className="desk-bar-seg"
            data-tone={s.tone}
            style={{ flexGrow: s.n, flexBasis: 0 }}
            title={`${s.n} ${s.label}`}
          />
        ))}
        {total === 0 ? <span className="desk-bar-seg" data-tone="open" style={{ flexGrow: 1 }} /> : null}
      </div>
      {props.legend === true ? (
        <ul className="desk-legend" aria-hidden="true">
          {shown.map((s) => (
            <li key={s.tone}>
              <span className="desk-key" data-tone={s.tone} />
              {s.n} {s.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function Figure(props: { label: string; value: ReactNode; sub?: ReactNode; tone?: DeskTone }) {
  return (
    <div className="desk-figure" data-tone={props.tone}>
      <span className="desk-figure-value">{props.value}</span>
      <span className="desk-figure-label">{props.label}</span>
      {props.sub !== undefined ? <span className="desk-figure-sub">{props.sub}</span> : null}
    </div>
  );
}

export function State(props: { tone: DeskTone; children: ReactNode }) {
  return (
    <span className="desk-state" data-tone={props.tone}>
      {props.children}
    </span>
  );
}

export function Chevron() {
  return (
    <svg className="desk-chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FolderGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M3.5 6.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function MailGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="m4.5 7 7.5 6 7.5-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function UploadGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 15.5V5m0 0L7.5 9.5M12 5l4.5 4.5M5 15v2.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export { plural };
