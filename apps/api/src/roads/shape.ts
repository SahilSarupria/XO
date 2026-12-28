/** What the screen may send as a change to a plan: held against what there is, field by field. */
import { ErrorCode, XoError } from '@xo/errors';
import { ROAD_LIMITS, type RoadChange, type Turn } from '@xo/roads';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Raw = Readonly<Record<string, unknown>>;
const obj = (v: unknown, what: string): Raw =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Raw) : bad(`"${what}" is an object`);
const STEP = /^s\d{1,4}$/;
export const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const day = (o: Raw, k: string): string => {
  const v = o[k];
  return safeDay(v) ? v : bad(`"${k}" is a day, like 2027-03-14`);
};
const safeDay = (v: unknown): v is string => {
  try {
    return isDay(v);
  } catch {
    return false;
  }
};
const step = (v: unknown): string => (typeof v === 'string' && STEP.test(v) ? v : bad('"step" names a step'));
const steps = (v: unknown): string[] =>
  Array.isArray(v) && v.length > 0 && v.length <= 60 ? v.map(step) : bad('"steps" is a list of steps');
const line = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.replace(/\s+/g, ' ').trim() : bad(`"${what}" is up to ${max} characters`);
const whole = (v: unknown, what: string, from: number, to: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= from && v <= to ? v : bad(`"${what}" is a whole number from ${from} to ${to}`);
const people = (v: unknown): string[] =>
  Array.isArray(v) && v.length <= 6 ? v.map((x) => line(x, 'who', 60)) : bad('"who" is a list of up to 6 names');
const only = (o: Raw, fields: readonly string[]) => {
  const extra = Object.keys(o).filter((k) => k !== 'kind' && !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};

export function readRoadDo(v: unknown): RoadChange {
  const o = obj(v, 'change');
  switch (o['kind']) {
    case 'undo':
      only(o, []);
      return { kind: 'undo' };
    case 'done':
      only(o, ['steps', 'on']);
      return { kind: 'done', steps: steps(o['steps']), ...(o['on'] !== undefined ? { on: day(o, 'on') } : {}) };
    case 'undone':
    case 'begun':
    case 'drop':
    case 'back':
      only(o, ['steps']);
      return { kind: o['kind'], steps: steps(o['steps']) };
    case 'later':
      only(o, ['step', 'by', 'until']);
      if ((o['by'] === undefined) === (o['until'] === undefined)) return bad('one of "by" and "until"');
      return {
        kind: 'later',
        step: step(o['step']),
        ...(o['by'] !== undefined ? { by: whole(o['by'], 'by', -250, 250) } : { until: day(o, 'until') }),
      };
    case 'stuck':
      only(o, ['step', 'why']);
      return { kind: 'stuck', step: step(o['step']), why: line(o['why'], 'why', 200) };
    case 'who':
      only(o, ['steps', 'who']);
      return { kind: 'who', steps: steps(o['steps']), who: people(o['who']) };
    case 'long':
      only(o, ['step', 'days']);
      return { kind: 'long', step: step(o['step']), days: whole(o['days'], 'days', 1, ROAD_LIMITS.days) };
    case 'when':
      only(o, ['step', 'from', 'to']);
      if (o['from'] === undefined && o['to'] === undefined) return bad('"from", "to" or both');
      return {
        kind: 'when',
        step: step(o['step']),
        ...(o['from'] !== undefined ? { from: day(o, 'from') } : {}),
        ...(o['to'] !== undefined ? { to: day(o, 'to') } : {}),
      };
    case 'after':
    case 'free':
      only(o, ['step', 'on']);
      return { kind: o['kind'], step: step(o['step']), on: steps(o['on']) };
    case 'add':
      only(o, ['title', 'who', 'days', 'after', 'before']);
      return {
        kind: 'add',
        title: line(o['title'], 'title', 120),
        who: o['who'] === undefined ? [] : people(o['who']),
        ...(o['days'] !== undefined ? { days: whole(o['days'], 'days', 1, ROAD_LIMITS.days) } : {}),
        ...(o['after'] !== undefined ? { after: step(o['after']) } : {}),
        ...(o['before'] !== undefined ? { before: step(o['before']) } : {}),
      };
    case 'day':
      only(o, ['day', 'before']);
      return { kind: 'day', day: day(o, 'day'), ...(o['before'] === true ? { before: true as const } : {}) };
    case 'start':
      only(o, ['day']);
      return { kind: 'start', day: day(o, 'day') };
    case 'closed':
      only(o, ['from', 'to']);
      return { kind: 'closed', from: day(o, 'from'), to: day(o, 'to') };
    case 'rename':
      only(o, ['name']);
      return { kind: 'rename', name: line(o['name'], 'name', 80) };
    default:
      return bad(
        '"kind" is one of done, undone, begun, later, stuck, who, long, when, after, free, add, drop, back, day, start, closed, rename, undo',
      );
  }
}
export function readTurns(v: unknown): readonly Turn[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 3) return bad('"turns" is a list of up to 3');
  return v.map((x): Turn => {
    const o = obj(x, 'turn');
    switch (o['kind']) {
      case 'shorten':
        return { kind: 'shorten', step: step(o['step']), days: whole(o['days'], 'days', 1, ROAD_LIMITS.days) };
      case 'overlap':
        return { kind: 'overlap', step: step(o['step']), on: step(o['on']) };
      case 'sooner':
        return { kind: 'sooner', step: step(o['step']), from: day(o, 'from') };
      case 'drop':
        return { kind: 'drop', step: step(o['step']) };
      case 'days':
        return {
          kind: 'days',
          work:
            Array.isArray(o['work']) && o['work'].length > 0 && o['work'].length <= 7
              ? o['work'].map((n) => whole(n, 'work', 0, 6))
              : bad('"work" is a list of weekdays'),
        };
      case 'day':
        return { kind: 'day', day: day(o, 'day') };
      default:
        return bad('a turn is one of shorten, overlap, sooner, drop, days, day');
    }
  });
}
