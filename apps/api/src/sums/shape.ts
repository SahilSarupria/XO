/** What the screen may send as a change to a sum: held against what there is, field by field. */
import { FINDS, LIMITS, OPEN, PLACES, type Board, type Change, type Chip, type Find, type Place } from '@xo/reckoning';
import { ErrorCode, XoError } from '@xo/errors';
import type { Asked } from './store.js';
import { SUMS } from './store.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Raw = Readonly<Record<string, unknown>>;
const obj = (v: unknown, what: string): Raw =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Raw) : bad(`"${what}" is an object`);
const only = (o: Raw, fields: readonly string[]) => {
  const extra = Object.keys(o).filter((k) => k !== 'kind' && !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};
export const idIn = (v: unknown): string => (typeof v === 'string' && /^q\d{1,3}$/.test(v) ? v : bad('"id" names a number of the sum'));
const amount = (v: unknown, what: string): number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e12 ? v : bad(`"${what}" is a number`);
const line = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.replace(/\s+/g, ' ').trim() : bad(`"${what}" is up to ${max} characters`);

/** What can be done to a sum by touch: what can be said of it, and where its numbers lie, are looked up, and what they are called. */
export type Do =
  | Change
  | { readonly kind: 'board'; readonly board: Board }
  | { readonly kind: 'figure'; readonly id: string; readonly ask: string }
  | { readonly kind: 'own'; readonly id: string }
  | { readonly kind: 'call'; readonly id: string; readonly name: string }
  | { readonly kind: 'loose' }
  /** It is laid out as it should be. */
  | { readonly kind: 'sure' };

export function readSumDo(v: unknown, board: Board | undefined): Do {
  const o = obj(v, 'change');
  switch (o['kind']) {
    case 'undo':
    case 'plain':
    case 'loose':
    case 'sure':
      only(o, []);
      return { kind: o['kind'] };
    case 'off':
    case 'on':
    case 'own':
      only(o, ['id']);
      return { kind: o['kind'], id: idIn(o['id']) };
    case 'set':
      only(o, ['id', 'value']);
      return { kind: 'set', id: idIn(o['id']), value: amount(o['value'], 'value') };
    case 'goal':
      only(o, ['value']);
      return { kind: 'goal', value: amount(o['value'], 'value') };
    case 'turn':
      only(o, ['id', 'given', 'value']);
      return {
        kind: 'turn',
        id: idIn(o['id']),
        ...(o['given'] !== undefined ? { given: amount(o['given'], 'given') } : {}),
        ...(o['value'] !== undefined ? { value: amount(o['value'], 'value') } : {}),
      };
    case 'add':
      only(o, ['name', 'value', 'each']);
      return {
        kind: 'add',
        name: line(o['name'], 'name', LIMITS.name),
        value: amount(o['value'], 'value'),
        ...(o['each'] === true ? { each: true as const } : {}),
      };
    case 'percent':
      only(o, ['name', 'value', 'off']);
      return {
        kind: 'percent',
        name: line(o['name'], 'name', LIMITS.name),
        value: amount(o['value'], 'value'),
        ...(o['off'] === true ? { off: true as const } : {}),
      };
    case 'name':
      only(o, ['name']);
      return { kind: 'name', name: line(o['name'], 'name', LIMITS.name) };
    case 'keep':
      only(o, ['name']);
      return { kind: 'keep', ...(o['name'] !== undefined ? { name: line(o['name'], 'name', LIMITS.name) } : {}) };
    case 'call':
      only(o, ['id', 'name']);
      return { kind: 'call', id: idIn(o['id']), name: line(o['name'], 'name', LIMITS.name) };
    case 'figure':
      only(o, ['id', 'ask']);
      return { kind: 'figure', id: idIn(o['id']), ask: line(o['ask'], 'ask', 200) };
    case 'board':
      only(o, ['find', 'over', 'chips']);
      return { kind: 'board', board: readBoard(o, board) };
    default:
      return bad('"kind" is one of set, off, on, own, goal, turn, plain, add, percent, name, keep, loose, sure, call, figure, board, undo');
  }
}
/** Where the chips lie. Their numbers are those of the words, and none can be brought in this way. */
function readBoard(o: Raw, have: Board | undefined): Board {
  if (have === undefined) return bad('this sum has no numbers to lay out');
  const find = FINDS.includes(o['find'] as Find) ? (o['find'] as Find) : bad(`"find" is one of ${FINDS.join(', ')}`);
  const raw =
    Array.isArray(o['chips']) && o['chips'].length === have.chips.length
      ? o['chips'].map((x) => obj(x, 'chips'))
      : bad('"chips" says where each number lies');
  const ids = new Set(have.chips.map((c) => c.id));
  const chips = have.chips.map((c): Chip => {
    const x = raw.find((r) => r['id'] === c.id) ?? bad(`"${c.id}" is missing`);
    only(x, ['id', 'place', 'by', 'name']);
    const place = PLACES[c.kind].includes(x['place'] as Place) ? (x['place'] as Place) : bad(`"${c.said}" cannot lie there`);
    const by =
      x['by'] === undefined
        ? []
        : Array.isArray(x['by']) && x['by'].every((b) => b === OPEN || (typeof b === 'string' && ids.has(b) && b !== c.id))
          ? ([...new Set(x['by'])] as string[])
          : bad('"by" names other numbers');
    const { by: _b, ...rest } = c;
    return {
      ...rest,
      place,
      ...(x['name'] !== undefined ? { name: line(x['name'], 'name', LIMITS.name) } : {}),
      ...(by.length > 0 && c.kind === 'money' ? { by } : {}),
    };
  });
  const over = o['over'];
  if (over !== undefined && !(typeof over === 'string' && ids.has(over))) return bad('"over" names a number');
  return {
    chips,
    find,
    ...(over !== undefined ? { over: over as string } : {}),
    ...(have.currency !== undefined ? { currency: have.currency } : {}),
  };
}
export interface PageAsked {
  readonly on: boolean;
  readonly title?: string;
  readonly note?: string | null;
  readonly asks?: readonly Asked[];
  /** A new link: the old one opens nothing any more. */
  readonly renew?: true;
}
export function readPageAsked(b: Raw): PageAsked {
  only(b, ['on', 'title', 'note', 'asks', 'renew']);
  if (typeof b['on'] !== 'boolean') return bad('"on" is true or false');
  const asks =
    b['asks'] === undefined
      ? undefined
      : Array.isArray(b['asks']) && b['asks'].length <= SUMS.ask
        ? b['asks'].map((x): Asked => {
            const o = obj(x, 'asks');
            only(o, ['id', 'label', 'low', 'high']);
            const [low, high] = [
              o['low'] === undefined ? undefined : amount(o['low'], 'low'),
              o['high'] === undefined ? undefined : amount(o['high'], 'high'),
            ];
            if (low !== undefined && high !== undefined && low >= high) return bad('"low" is under "high"');
            return {
              id: idIn(o['id']),
              ...(o['label'] !== undefined && o['label'] !== '' ? { label: line(o['label'], 'label', 80) } : {}),
              ...(low !== undefined ? { low } : {}),
              ...(high !== undefined ? { high } : {}),
            };
          })
        : bad(`"asks" is a list of up to ${SUMS.ask} numbers`);
  return {
    on: b['on'],
    ...(b['title'] !== undefined ? { title: line(b['title'], 'title', 90) } : {}),
    ...(b['note'] === null || b['note'] === '' ? { note: null } : b['note'] !== undefined ? { note: line(b['note'], 'note', 400) } : {}),
    ...(asks !== undefined ? { asks } : {}),
    ...(b['renew'] === true ? { renew: true as const } : {}),
  };
}
