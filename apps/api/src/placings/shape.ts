/** ADR 0149 — a changed part of a plan, as it comes from outside: every field read by its own rule. */
import { ErrorCode, XoError } from '@xo/errors';
import { PLACING_LIMITS, type Need, type Part, type Pick, type PlanSpec, type Rule, type Side, type Spot } from '@xo/placing';
import { readCond } from '../ways/service.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Obj = Readonly<Record<string, unknown>>;
const obj = (v: unknown, what: string, fields: readonly string[]): Obj => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad(`${what} is an object`);
  const extra = Object.keys(v).filter((k) => !fields.includes(k));
  return extra.length > 0 ? bad(`${what}: unknown field(s) ${extra.join(', ')}`) : (v as Obj);
};
const str = (v: unknown, what: string, max = 80): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.replace(/\s+/g, ' ').trim() : bad(`${what} is up to ${max} characters`);
const int = (v: unknown, what: string, lo: number, hi: number): number =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : bad(`${what} is ${lo} to ${hi}`);
const arr = <T>(v: unknown, what: string, max: number, f: (x: unknown) => T): T[] =>
  Array.isArray(v) && v.length <= max ? v.map(f) : bad(`${what} is a list of up to ${max}`);
const day = (v: unknown): string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad('a day is YYYY-MM-DD');
const wd = (v: unknown): number => int(v, 'a day of the week', 0, 6);

const pick = (v: unknown): Pick => {
  const o = obj(v, 'who', ['ids', 'column', 'values']);
  return o['ids'] !== undefined
    ? { ids: arr(o['ids'], 'who', PLACING_LIMITS.units, (x) => str(x, 'an id', 60)) }
    : { column: str(o['column'], 'the column', 300), values: arr(o['values'], 'the values', 50, (x) => str(x, 'a value', 200)) };
};
const spot = (v: unknown): Spot => {
  const o = obj(v, 'where', ['days', 'dates', 'rows', 'cols']);
  const s: Spot = {
    ...(o['days'] !== undefined ? { days: arr(o['days'], 'days', 7, wd) } : {}),
    ...(o['dates'] !== undefined ? { dates: arr(o['dates'], 'dates', 400, day) } : {}),
    ...(o['rows'] !== undefined ? { rows: arr(o['rows'], 'parts of the day', 12, (x) => str(x, 'a part of the day', 40)) } : {}),
    ...(o['cols'] !== undefined ? { cols: arr(o['cols'], 'places', 60, (x) => str(x, 'a place', 200)) } : {}),
  };
  return Object.keys(s).length > 0 ? s : bad('where needs a day, a part of the day or a place');
};
const by = (v: unknown): { readonly column: string; readonly values?: readonly string[] } | { readonly ids: readonly string[] } => {
  const o = obj(v, 'by', ['ids', 'column', 'values']);
  return o['ids'] !== undefined
    ? { ids: arr(o['ids'], 'who', 60, (x) => str(x, 'an id', 60)) }
    : {
        column: str(o['column'], 'the column', 300),
        ...(o['values'] !== undefined ? { values: arr(o['values'], 'values', 40, (x) => str(x, 'a value', 300)) } : {}),
      };
};
export function readRule(raw: unknown): Rule {
  const o = obj(raw, 'a rule', ['id', 'kind', 'off', 'n', 'per', 'who', 'where', 'hours', 'first', 'then', 'by', 'column', 'of', 'with']);
  const base = { id: o['id'] === undefined ? 'new' : str(o['id'], 'its id', 24), ...(o['off'] === true ? { off: true as const } : {}) };
  const where = o['where'] === undefined ? {} : { where: spot(o['where']) };
  const who = o['who'] === undefined ? {} : { who: pick(o['who']) };
  const per = o['per'] === 'week' ? ('week' as const) : ('all' as const);
  switch (o['kind']) {
    case 'most':
      return { ...base, kind: 'most', n: int(o['n'], 'at most', 0, 400), per, ...who, ...where };
    case 'least':
      return { ...base, kind: 'least', n: int(o['n'], 'at least', 0, 400), per, ...who };
    case 'rest':
      return { ...base, kind: 'rest', hours: int(o['hours'], 'hours', 1, 72) };
    case 'row':
      return { ...base, kind: 'row', n: int(o['n'], 'days in a row', 1, 60), ...(o['of'] === 'week' ? { of: 'week' as const } : {}) };
    case 'next':
      return { ...base, kind: 'next', first: str(o['first'], 'the first', 40), then: str(o['then'], 'the second', 40) };
    case 'not':
    case 'only':
    case 'at':
      return { ...base, kind: o['kind'], who: pick(o['who']), where: spot(o['where']) };
    case 'together':
    case 'apart':
      return { ...base, kind: o['kind'], by: by(o['by']) };
    case 'match':
      return { ...base, kind: 'match', column: str(o['column'], 'the column', 300), with: str(o['with'], 'the other column', 300) };
    case 'has':
      return { ...base, kind: 'has', n: int(o['n'], 'how many', 1, 99), who: pick(o['who']), ...where };
    case 'mix':
    case 'same':
    case 'weigh':
      return { ...base, kind: o['kind'], column: str(o['column'], 'the column', 300) };
    case 'even':
    case 'spaced':
      return { ...base, kind: o['kind'] };
    default:
      return bad('no such rule');
  }
}
const part = (v: unknown): Part => {
  const o = obj(v, 'a part of the day', ['name', 'from', 'to', 'need']);
  return {
    ...(o['name'] !== undefined ? { name: str(o['name'], 'its name', 40) } : {}),
    ...(o['from'] !== undefined ? { from: int(o['from'], 'its beginning', 0, 1440) } : {}),
    ...(o['to'] !== undefined ? { to: int(o['to'], 'its end', 0, 1440) } : {}),
    need: int(o['need'], 'how many are needed', 0, PLACING_LIMITS.inOne),
  };
};
const need = (v: unknown): Need => {
  const o = obj(v, 'a number for some days', ['days', 'dates', 'part', 'n']);
  return {
    ...(o['days'] !== undefined ? { days: arr(o['days'], 'days', 7, wd) } : {}),
    ...(o['dates'] !== undefined ? { dates: arr(o['dates'], 'dates', 400, day) } : {}),
    ...(o['part'] !== undefined ? { part: str(o['part'], 'the part of the day', 40) } : {}),
    n: int(o['n'], 'how many', 0, PLACING_LIMITS.inOne),
  };
};
const side = (v: unknown): Side => {
  const o = obj(v, 'who', ['about', 'where', 'only', 'names']);
  return {
    ...(o['about'] !== undefined ? { about: str(o['about'], 'the list', 300) } : {}),
    where: arr(o['where'] ?? [], 'the conditions', 8, readCond),
    ...(o['only'] !== undefined ? { only: arr(o['only'], 'who', PLACING_LIMITS.units, (x) => str(x, 'an id', 200)) } : {}),
    ...(o['names'] !== undefined ? { names: arr(o['names'], 'the names', PLACING_LIMITS.units, (x) => str(x, 'a name', 120)) } : {}),
  };
};
const FIELDS = [
  'name',
  'who',
  'from',
  'to',
  'days',
  'closed',
  'parts',
  'needs',
  'twice',
  'word',
  'count',
  'size',
  'start',
  'end',
  'minutes',
  'gap',
  'atOnce',
  'every',
  'weekday',
  'times',
] as const;
/** The fields that are changed; `null` takes one out. */
export function readSpecPatch(raw: unknown): { readonly set: Partial<PlanSpec>; readonly drop: readonly string[] } {
  const o = obj(raw, 'the plan', FIELDS);
  const drop = Object.entries(o).flatMap(([k, v]) => (v === null && !['name', 'who'].includes(k) ? [k] : []));
  const on = (k: string): boolean => o[k] !== undefined && o[k] !== null;
  const set: Partial<PlanSpec> = {
    ...(on('name') ? { name: str(o['name'], 'the name', 60) } : {}),
    ...(on('who') ? { who: side(o['who']) } : {}),
    ...(on('from') ? { from: day(o['from']) } : {}),
    ...(on('to') ? { to: day(o['to']) } : {}),
    ...(on('days') ? { days: arr(o['days'], 'days', 7, wd) } : {}),
    ...(on('closed') ? { closed: arr(o['closed'], 'days with nothing', 200, day) } : {}),
    ...(on('parts') ? { parts: arr(o['parts'], 'parts of the day', 8, part) } : {}),
    ...(on('needs') ? { needs: arr(o['needs'], 'numbers', 60, need) } : {}),
    ...(on('twice') ? { twice: true as const } : {}),
    ...(on('word') ? { word: str(o['word'], 'the word', 24) } : {}),
    ...(on('count') ? { count: int(o['count'], 'how many', 1, 200) } : {}),
    ...(on('size') ? { size: int(o['size'], 'how many in one', 1, PLACING_LIMITS.units) } : {}),
    ...(on('start') ? { start: int(o['start'], 'the beginning', 0, 1435) } : {}),
    ...(on('end') ? { end: int(o['end'], 'the end', 5, 1440) } : {}),
    ...(on('minutes') ? { minutes: int(o['minutes'], 'minutes', 5, 480) } : {}),
    ...(on('gap') ? { gap: int(o['gap'], 'minutes between', 0, 240) } : {}),
    ...(on('atOnce') ? { atOnce: int(o['atOnce'], 'how many at once', 1, PLACING_LIMITS.inOne) } : {}),
    ...(on('every')
      ? { every: o['every'] === 'day' || o['every'] === 'week' || o['every'] === 'month' ? o['every'] : bad('every day, week or month') }
      : {}),
    ...(on('weekday') ? { weekday: wd(o['weekday']) } : {}),
    ...(on('times') ? { times: int(o['times'], 'how often', 1, 120) } : {}),
  };
  if (set.from !== undefined && set.to !== undefined && set.to < set.from) return bad('the last day comes before the first');
  return { set, drop };
}
