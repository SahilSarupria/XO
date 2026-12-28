/** What the screen may send as a change to a choice: held against what there is, field by field. */
import { LIMITS, type Change, type Level, type Must, type Need, type Per, type Value } from '@xo/choosing';
import { ErrorCode, XoError } from '@xo/errors';
import { isDay } from '../roads/shape.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Raw = Readonly<Record<string, unknown>>;
const obj = (v: unknown, what: string): Raw =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Raw) : bad(`"${what}" is an object`);
const option = (v: unknown): string => (typeof v === 'string' && /^o\d{1,4}$/.test(v) ? v : bad('"option" names an option'));
const aspect = (v: unknown): string => (typeof v === 'string' && /^(?:cost|a\d{1,4})$/.test(v) ? v : bad('"aspect" names a respect'));
const level = (v: unknown): Level => (v === 0 || v === 1 || v === 2 || v === 3 ? v : bad('"level" is 0, 1, 2 or 3'));
const line = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.replace(/\s+/g, ' ').trim() : bad(`"${what}" is up to ${max} characters`);
const amount = (v: unknown, what: string, most = 1e12): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= most ? v : bad(`"${what}" is a number from 0`);
const flag = (v: unknown, what: string): boolean => (typeof v === 'boolean' ? v : bad(`"${what}" is true or false`));
const day = (v: unknown): boolean => {
  try {
    return isDay(v);
  } catch {
    return false;
  }
};
const only = (o: Raw, fields: readonly string[]) => {
  const extra = Object.keys(o).filter((k) => k !== 'kind' && !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};
const PERS: readonly Per[] = ['once', 'head', 'hour', 'day', 'week', 'month', 'year', 'unit', 'share'];

function need(v: unknown): Partial<Need> {
  const o = obj(v, 'need');
  const extra = Object.keys(o).filter((k) => !['head', 'hour', 'day', 'month', 'unit', 'sum', 'each', 'tax', 'rate', 'fx'].includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
  const out: { -readonly [K in keyof Need]?: Need[K] } = {};
  for (const k of ['head', 'hour', 'day', 'month', 'unit', 'sum'] as const)
    if (o[k] !== undefined) {
      const n = amount(o[k], k, 1e10);
      if (n === 0) return bad(`"${k}" is more than 0`);
      out[k] = n;
    }
  if (o['each'] !== undefined) out.each = o['each'] === 'month' || o['each'] === 'year' ? o['each'] : bad('"each" is month or year');
  if (o['tax'] !== undefined) out.tax = o['tax'] === 'with' || o['tax'] === 'without' ? o['tax'] : bad('"tax" is with or without');
  if (o['rate'] !== undefined) out.rate = amount(o['rate'], 'rate', 100);
  if (o['fx'] !== undefined)
    out.fx = Object.fromEntries(
      Object.entries(obj(o['fx'], 'fx'))
        .slice(0, 6)
        .map(([k, n]) => [line(k, 'fx', 4), amount(n, 'fx', 1e6)]),
    );
  return Object.keys(out).length === 0 ? bad('"need" says how many, how long or how tax is counted') : out;
}
function value(v: unknown): Value | null {
  if (v === null) return null;
  const o = obj(v, 'value');
  only(o, ['v', 'like', 'said']);
  const x = o['v'];
  if (x !== undefined && typeof x !== 'boolean' && typeof x !== 'number' && !(typeof x === 'string' && day(x)))
    return bad('"v" is a number, a day, true or false');
  if (typeof x === 'number' && !Number.isFinite(x)) return bad('"v" is a number');
  const like = o['like'];
  if (like !== undefined && like !== 0 && like !== 1 && like !== 2) return bad('"like" is 0, 1 or 2');
  if (x === undefined && like === undefined && o['said'] === undefined) return bad('"value" says something');
  return {
    ...(x !== undefined ? { v: x as number | string | boolean } : {}),
    ...(like !== undefined ? { like } : {}),
    said: o['said'] === undefined ? '' : line(o['said'], 'said', LIMITS.said),
    by: 'person',
  };
}
export function readChoiceDo(v: unknown): Change {
  const o = obj(v, 'change');
  const list = (x: unknown): string[] =>
    Array.isArray(x) && x.length > 0 && x.length <= LIMITS.options ? x.map(option) : bad('"options" is a list of options');
  switch (o['kind']) {
    case 'undo':
      only(o, []);
      return { kind: 'undo' };
    case 'counts':
      only(o, ['aspect', 'level']);
      return { kind: 'counts', aspect: aspect(o['aspect']), level: level(o['level']) };
    case 'must': {
      only(o, ['aspect', 'must']);
      const m = obj(o['must'], 'must');
      const op = m['op'] === 'least' || m['op'] === 'most' || m['op'] === 'is' ? m['op'] : bad('"op" is least, most or is');
      const x = m['value'];
      if (typeof x !== 'boolean' && !(typeof x === 'number' && Number.isFinite(x)) && !(typeof x === 'string' && day(x)))
        return bad('"value" is a number, a day, true or false');
      return { kind: 'must', aspect: aspect(o['aspect']), must: { op, value: x as Must['value'] } };
    }
    case 'may':
    case 'drop':
      only(o, ['aspect']);
      return { kind: o['kind'], aspect: aspect(o['aspect']) };
    case 'better':
      only(o, ['aspect', 'better']);
      return {
        kind: 'better',
        aspect: aspect(o['aspect']),
        better: o['better'] === 'less' || o['better'] === 'more' ? o['better'] : bad('"better" is less or more'),
      };
    case 'need':
      only(o, ['need']);
      return { kind: 'need', need: need(o['need']) };
    case 'value':
      only(o, ['option', 'aspect', 'value']);
      return { kind: 'value', option: option(o['option']), aspect: aspect(o['aspect']), value: value(o['value']) };
    case 'price':
      only(o, ['option', 'amount', 'per', 'tax']);
      return {
        kind: 'price',
        option: option(o['option']),
        amount: amount(o['amount'], 'amount'),
        ...(o['per'] !== undefined
          ? { per: PERS.includes(o['per'] as Per) ? (o['per'] as Per) : bad(`"per" is one of ${PERS.join(', ')}`) }
          : {}),
        ...(o['tax'] !== undefined ? { tax: o['tax'] === 'in' || o['tax'] === 'out' ? o['tax'] : bad('"tax" is in or out') } : {}),
      };
    case 'tax':
      only(o, ['option', 'tax']);
      return {
        kind: 'tax',
        option: option(o['option']),
        tax: o['tax'] === 'in' || o['tax'] === 'out' ? o['tax'] : bad('"tax" is in or out'),
      };
    case 'part':
      only(o, ['option', 'part', 'off']);
      return {
        kind: 'part',
        option: option(o['option']),
        part: typeof o['part'] === 'string' && /^p\d{1,4}$/.test(o['part']) ? o['part'] : bad('"part" names a piece of the price'),
        off: flag(o['off'], 'off'),
      };
    case 'aside':
    case 'back':
      only(o, ['options']);
      return { kind: o['kind'], options: list(o['options']) };
    case 'aspect':
      only(o, ['name', 'level']);
      return { kind: 'aspect', name: line(o['name'], 'name', 60), level: o['level'] === undefined ? 2 : level(o['level']) };
    case 'rather':
      only(o, ['win', 'lose']);
      return { kind: 'rather', win: option(o['win']), lose: option(o['lose']) };
    case 'rename':
      only(o, ['name']);
      return { kind: 'rename', name: line(o['name'], 'name', LIMITS.name) };
    default:
      return bad(
        '"kind" is one of counts, must, may, drop, better, need, value, price, tax, part, aside, back, aspect, rather, rename, undo',
      );
  }
}
