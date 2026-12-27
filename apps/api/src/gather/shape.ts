/** ADR 0146 — what is asked, as it comes from outside: every field read by its own rule. */
import { ErrorCode, XoError } from '@xo/errors';
import { ANSWER_KINDS, checkAsks, GATHER_LIMITS, SECRET, type Ask } from '@xo/gather';
import { readCond, readTop } from '../ways/service.js';
import type { GatherPlan } from './service.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const obj = (v: unknown, what: string, fields: readonly string[]): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad(`${what} is an object`);
  const extra = Object.keys(v).filter((k) => !fields.includes(k));
  return extra.length > 0 ? bad(`${what}: unknown field(s) ${extra.join(', ')}`) : (v as Record<string, unknown>);
};
const str = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.replace(/\s+/g, ' ').trim() : bad(`${what} is up to ${max} characters`);
const yes = (v: unknown, what: string): boolean =>
  v === undefined || typeof v === 'boolean' ? v === true : bad(`${what} is true or false`);

function readOne(raw: unknown): Ask {
  const o = obj(raw, 'something to ask for', [
    'id',
    'title',
    'question',
    'kind',
    'choices',
    'other',
    'many',
    'column',
    'day',
    'on',
    'none',
    'check',
  ]);
  const title = str(o['title'], 'its name', GATHER_LIMITS.title);
  const kind = ANSWER_KINDS.find((k) => k === o['kind']) ?? bad(`the kind of answer is one of ${ANSWER_KINDS.join(', ')}`);
  const question = str(o['question'] ?? `Your ${title.charAt(0).toLowerCase()}${title.slice(1)}`, 'the question', GATHER_LIMITS.question);
  if (SECRET.test(title) || SECRET.test(question))
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `“${title}” is not asked for through a link: whoever got hold of it could pay, sign in or pass for somebody with it. Ask for it in person.`,
      { context: { reason: 'secret' } },
    );
  const day = o['day'];
  if (day !== undefined && day !== 'ends' && day !== 'born' && day !== 'coming') return bad('the day is ends, born or coming');
  const choices = o['choices'];
  if (choices !== undefined && (!Array.isArray(choices) || choices.length > GATHER_LIMITS.choices))
    return bad(`up to ${GATHER_LIMITS.choices} choices`);
  return {
    id: str(o['id'], 'its id', 8),
    title,
    question,
    kind,
    ...(kind === 'choice'
      ? { choices: ((choices as unknown[] | undefined) ?? []).map((x) => str(x, 'a choice', GATHER_LIMITS.choice)) }
      : {}),
    ...(kind === 'choice' && yes(o['other'], '"other"') ? { other: true as const } : {}),
    ...(kind === 'choice' && yes(o['many'], '"many"') ? { many: true as const } : {}),
    ...(o['column'] !== undefined ? { column: str(o['column'], 'the column', 300) } : {}),
    ...(kind === 'date' && day !== undefined ? { day } : {}),
    ...(o['on'] !== undefined ? { on: str(o['on'], 'the file it stands on', 8) } : {}),
    ...(yes(o['none'], '"none"') ? { none: true as const } : {}),
    ...(yes(o['check'], '"check"') ? { check: true as const } : {}),
  };
}
export function readGatherPlan(raw: unknown, o: { readonly empty?: boolean } = {}): GatherPlan {
  const p = obj(raw, 'the plan', ['mode', 'name', 'about', 'where', 'top', 'asks', 'until', 'again', 'purpose', 'check']);
  const mode = p['mode'] === 'list' || p['mode'] === 'open' ? p['mode'] : bad('the mode is list or open');
  const asks = p['asks'];
  if (!Array.isArray(asks) || asks.length > GATHER_LIMITS.asks) return bad(`up to ${GATHER_LIMITS.asks} things to ask for`);
  const read = asks.map(readOne);
  const wrong = o.empty === true && read.length === 0 ? undefined : checkAsks(read);
  if (wrong !== undefined) return bad(`this needs ${wrong}`);
  const until = p['until'];
  if (until !== undefined && (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))))
    return bad('the day is YYYY-MM-DD');
  const again = p['again'];
  if (again !== undefined && (!Number.isInteger(again) || (again as number) < 1 || (again as number) > 60))
    return bad('reminders go every 1 to 60 days');
  const where = p['where'] ?? [];
  if (!Array.isArray(where) || where.length > 8) return bad('up to 8 conditions');
  if (mode === 'list' && p['about'] === undefined) return bad('which list it is about');
  return {
    mode,
    name: str(p['name'], 'the name', 80),
    ...(p['about'] !== undefined ? { about: str(p['about'], 'the list', 300) } : {}),
    where: where.map(readCond),
    ...(p['top'] !== undefined ? { top: readTop(p['top']) } : {}),
    asks: read,
    ...(until !== undefined ? { until: until as string } : {}),
    ...(again !== undefined ? { again: again as number } : {}),
    ...(p['purpose'] !== undefined ? { purpose: str(p['purpose'], 'what it is for', 120) } : {}),
    ...(yes(p['check'], '"check"') ? { check: true as const } : {}),
  };
}
