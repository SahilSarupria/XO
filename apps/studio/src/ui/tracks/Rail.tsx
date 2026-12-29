/**
 * ADR 0175 — a tracker seen at once: its stages as stations on a line, a dot for each thing that is there, and what is late in another colour. On a phone one station
 * is open at a time; where there is room, every station has its cards under it.
 */
import type { LineWire, StageWire } from '../../platform/wire-tracks';
import { LineDots } from './parts';

export interface Station {
  readonly id: string;
  readonly name: string;
  readonly end: boolean;
  readonly fell?: boolean;
  readonly count: number;
  readonly lines: readonly LineWire[];
}
export const stationsOf = (stages: readonly StageWire[], lines: readonly LineWire[]): readonly Station[] =>
  stages.map((s) => ({ ...s, lines: lines.filter((l) => l.stage === s.id) }));
const at = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);
/** The same lines by the day they are due. */
export function byDay(lines: readonly LineWire[], today: string): readonly Station[] {
  const open = lines.filter((l) => l.stand !== 'over');
  const n = (l: LineWire): number | undefined => (l.due === undefined ? undefined : at(l.due.day) - at(today));
  const part = (id: string, name: string, f: (d: number | undefined) => boolean): Station => {
    const l = open.filter((x) => f(n(x))).sort((a, b) => (a.due?.day ?? '9').localeCompare(b.due?.day ?? '9'));
    return { id, name, end: false, count: l.length, lines: l };
  };
  return [
    part('late', 'Late', (d) => d !== undefined && d < 0),
    part('today', 'Today', (d) => d === 0),
    part('week', 'Next 7 days', (d) => d !== undefined && d > 0 && d <= 7),
    part('later', 'Later', (d) => d !== undefined && d > 7),
    part('none', 'No day', (d) => d === undefined),
  ].filter((s) => s.count > 0 || s.id === 'today');
}
export function Rail(props: {
  stations: readonly Station[];
  at: string | undefined;
  onAt: (id: string) => void;
  guessed?: boolean;
  label: string;
}) {
  return (
    <div className="tk-rail" role="group" aria-label={props.label} data-guessed={props.guessed} data-many={props.stations.length > 5}>
      {props.stations.map((s) => {
        const late = s.lines.filter((l) => l.stand === 'late').length;
        return (
          <button
            key={s.id}
            type="button"
            aria-pressed={props.at === s.id}
            aria-label={`${s.name}: ${s.count}${late > 0 ? `, ${late} late` : ''}`}
            data-end={s.end}
            data-fell={s.fell === true}
            data-late={s.id === 'late' && s.count > 0}
            onClick={() => props.onAt(s.id)}
          >
            <span className="tk-stop" aria-hidden="true">
              {s.end ? (
                <svg width="16" height="16" viewBox="0 0 16 16">
                  <path d={s.fell === true ? 'M4.500 8h7' : 'M3.500 8.500l3 3 6-7'} />
                </svg>
              ) : null}
            </span>
            <b>{s.count}</b>
            <span className="tk-name">{s.name}</span>
            <LineDots stands={s.lines.map((l) => l.stand)} of={s.count} />
          </button>
        );
      })}
    </div>
  );
}
