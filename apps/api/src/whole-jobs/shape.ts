/** ADR 0142 — a plan as it comes from outside: every field read by its own rule. What it names is held against the lists by `checkPlan`. */
import { ErrorCode, XoError } from '@xo/errors';
import { PLAN_LIMITS, type Does, type LetterKind, type Plan, type Stop, type StopWhen, type Who } from '@xo/whole-job';
import type { Cond } from '@xo/ways';
import { readCond, readMessage, readTop, readWhen } from '../ways/service.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const obj = (v: unknown, what: string, fields: readonly string[]): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad(`${what} is an object`);
  const extra = Object.keys(v).filter((k) => !fields.includes(k));
  return extra.length > 0 ? bad(`${what}: unknown field(s) ${extra.join(', ')}`) : (v as Record<string, unknown>);
};
const str = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.replace(/[\r\n]+/g, ' ') : bad(`${what} is up to ${max} characters`);
const whole = (v: unknown, what: string): number => (Number.isInteger(v) ? (v as number) : bad(`${what} is a whole number`));
const one = <T extends string>(v: unknown, of: readonly T[], what: string): T =>
  (of as readonly unknown[]).includes(v) ? (v as T) : bad(`${what} is one of ${of.join(', ')}`);
const conds = (v: unknown, what: string): Cond[] =>
  Array.isArray(v) && v.length <= 8 ? v.map(readCond) : bad(`${what} is a list of up to 8 conditions`);

function readStopWhen(raw: unknown): StopWhen {
  const kind = (raw as Record<string, unknown> | undefined)?.['kind'];
  switch (kind) {
    case 'then':
    case 'done':
      obj(raw, 'when', ['kind']);
      return { kind };
    case 'after':
      return { kind, days: whole(obj(raw, 'when', ['kind', 'days'])['days'], 'days') };
    case 'on':
      return { kind, weekday: whole(obj(raw, 'when', ['kind', 'weekday'])['weekday'], 'the weekday') };
    case 'of_month':
      return { kind, day: whole(obj(raw, 'when', ['kind', 'day'])['day'], 'the day') };
    case 'date':
      return { kind, day: str(obj(raw, 'when', ['kind', 'day'])['day'], 'the day', 10) };
    case 'asked':
      return { kind, words: str(obj(raw, 'when', ['kind', 'words'])['words'], 'what it waits for', PLAN_LIMITS.note) };
    case 'day': {
      const o = obj(raw, 'when', ['kind', 'column', 'days']);
      return { kind, column: str(o['column'], 'the column', 300), days: whole(o['days'], 'days') };
    }
    default:
      return bad('when is then, after, on, of_month, date, asked, day or done');
  }
}
const LETTERS: readonly LetterKind[] = ['first', 'remind', 'thank', 'welcome', 'order', 'sorry'];
const FIELDS = ['id', 'when', 'who', 'only', 'do'] as const;
function readStop(raw: unknown): Stop {
  const kind = one(
    (raw as Record<string, unknown> | null)?.['do'],
    ['write', 'tell', 'file', 'call', 'page', 'figure', 'tidy'],
    'what is done',
  );
  const own: Readonly<Record<string, readonly string[]>> = {
    write: ['letter', 'say', 'message', 'again'],
    tell: ['to', 'mail', 'note'],
    file: ['sort', 'each', 'made'],
    page: ['ask'],
    figure: ['ask'],
    tidy: ['ask'],
  };
  const o = obj(raw, 'a step', [...FIELDS, ...(own[kind] ?? [])]);
  const id = str(o['id'], 'the step’s id', 20);
  if (!/^[a-z0-9_]+$/i.test(id)) return bad('a step’s id is letters and digits');
  const base = {
    id,
    when: readStopWhen(o['when']),
    who: one<Who>(o['who'], ['all', 'open', 'done'], 'who it is for'),
    ...(o['only'] !== undefined ? { only: conds(o['only'], 'who it is for') } : {}),
  };
  const does = (): Does => {
    switch (kind) {
      case 'write': {
        const a = o['again'] === undefined ? undefined : obj(o['again'], 'again', ['days', 'most']);
        const message = readMessage(o['message']);
        return {
          do: 'write',
          letter: one(o['letter'], LETTERS, 'the letter'),
          ...(o['say'] !== undefined ? { say: str(o['say'], 'what is said', PLAN_LIMITS.ask) } : {}),
          ...(message !== undefined ? { message } : {}),
          ...(a !== undefined ? { again: { days: whole(a['days'], 'days'), most: whole(a['most'], 'how often') } } : {}),
        };
      }
      case 'tell': {
        const to = o['to'];
        if (!Array.isArray(to) || to.length > 30) return bad('"to" names up to 30 people');
        return {
          do: 'tell',
          to: to.map((x) => str(x, 'a person', 200)),
          ...(o['mail'] === true ? { mail: true as const } : {}),
          ...(o['note'] !== undefined ? { note: str(o['note'], 'the note', PLAN_LIMITS.note) } : {}),
        };
      }
      case 'file': {
        const s = o['sort'] === undefined ? undefined : obj(o['sort'], 'the order', ['column', 'down']);
        return {
          do: 'file',
          ...(s !== undefined
            ? { sort: { column: str(s['column'], 'the column', 300), ...(s['down'] === true ? { down: true as const } : {}) } }
            : {}),
          ...(o['each'] !== undefined ? { each: str(o['each'], 'the column', 300) } : {}),
          ...(o['made'] === true ? { made: true as const } : {}),
        };
      }
      case 'call':
        return { do: 'call' };
      default:
        return { do: kind, ask: str(o['ask'], 'what is asked', PLAN_LIMITS.ask) };
    }
  };
  return { ...base, ...does() };
}

export function planShape(raw: unknown): Plan {
  const o = obj(raw, 'the plan', ['name', 'about', 'where', 'top', 'start', 'open', 'answer', 'stops']);
  const s = o['stops'];
  if (!Array.isArray(s) || s.length === 0 || s.length > PLAN_LIMITS.stops) return bad(`a job has 1 to ${PLAN_LIMITS.stops} steps`);
  const from = o['start'];
  const each = (from as Record<string, unknown> | undefined)?.['kind'] === 'each';
  const start: Plan['start'] = each
    ? { kind: 'each' }
    : ((): Plan['start'] => {
        const w = readWhen(from ?? { kind: 'now' });
        return w.kind === 'new' ? bad('a job starts now, every so often, or for each one who comes') : w;
      })();
  return {
    name: str(o['name'], 'the name', PLAN_LIMITS.name),
    ...(o['about'] !== undefined ? { about: str(o['about'], 'the list', 300) } : {}),
    where: conds(o['where'] ?? [], 'who it is for'),
    ...(o['top'] !== undefined ? { top: readTop(o['top']) } : {}),
    start,
    ...(o['open'] !== undefined ? { open: conds(o['open'], 'who still needs it') } : {}),
    ...(o['answer'] === true ? { answer: true as const } : {}),
    stops: s.map(readStop),
  };
}
