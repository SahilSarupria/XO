/**
 * ADR 0154 — each one hears their own steps, and has a page of their own to say how far they are. Letters are a whole job of the one engine and
 * wait for a person's yes, like every other.
 */
import { dayWords, lookAt, type Road, type Step } from '@xo/roads';
import { columnFacts } from '@xo/understanding';
import { personColumn, type Message } from '@xo/ways';
import type { Stop } from '@xo/whole-job';
import { publicApi } from '../gather/store.js';
import type { Where } from '../ways/service.js';
import { beginWhole, getWhole, worldWith } from '../whole-jobs/service.js';
import { lineShown } from '../whole-jobs/look.js';
import { print, type Sight } from '../whole-jobs/rows.js';
import { listedFor } from './people.js';
import { dayOf, refuse } from './service.js';
import { changeRoad, getRoad, pathFor, ROADS, type KeptRoad, type Round } from './store.js';
import type { RoadShown } from './view.js';

export const STEPS_COLUMN = 'Their steps';
export const PAGE_COLUMN = 'Their page';
export const isRoad = (board: string): boolean => board.startsWith('rd_');
const boardId = (roadId: string, no: number): string => `${roadId}.${no}`;

/** What somebody still has to do, a line for each, the next one first. */
export function linesFor(r: Road, who: string, today: string): readonly string[] {
  const now = lookAt(r, today);
  return mineOf(r, who)
    .filter((s) => s.done === undefined)
    .sort((a, b) => now.steps.get(a.id)!.to.localeCompare(now.steps.get(b.id)!.to))
    .map((s) => {
      const x = now.steps.get(s.id)!;
      return `${s.title}: ${s.hard === true || x.from === x.to ? (x.from === x.to && s.hard !== true ? `by ${dayWords(x.to)}` : `on ${dayWords(x.from)}`) : `${dayWords(x.from)} to ${dayWords(x.to)}`}`;
    });
}
export const mineOf = (r: Road, who: string): readonly Step[] => r.steps.filter((s) => s.off !== true && s.who.includes(who));

export interface RoundDraft {
  readonly message: Message;
  readonly like?: { readonly name: string; readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly to: readonly { readonly id: string; readonly label: string; readonly name: string }[];
  readonly without: readonly string[];
  readonly about?: string;
  /** Pages open only on an address the internet knows. */
  readonly noAddress?: true;
}
export async function roundFor(
  c: Where,
  r: KeptRoad,
  me: string,
  o: { readonly message?: Message | undefined; readonly only?: readonly string[] | undefined } = {},
): Promise<RoundDraft> {
  const ws = await worldWith(c, me);
  const today = dayOf(r);
  const names = [...new Set(r.steps.filter((s) => s.off !== true && s.done === undefined).flatMap((s) => s.who))].filter(
    (n) => o.only === undefined || o.only.includes(n),
  );
  const listed = await listedFor(names, ws, today);
  const to = names.flatMap((n) => {
    const x = listed.rows.get(n);
    return x?.mail === undefined ? [] : [{ id: x.id, label: x.label, name: n }];
  });
  const d = ws.datasets.find((x) => x.id === listed.about);
  const column = d === undefined ? undefined : personColumn(columnFacts(d));
  const sender = (c.workspace.name ?? '').trim() || 'We';
  const api = publicApi(c.env);
  const text: Message = o.message ?? {
    subject: `${r.name}: your steps`,
    body: [
      column !== undefined ? `Hello {${column}|there},` : 'Hello,',
      '',
      `these are your steps for “${r.name}”${r.day !== undefined ? `, ${r.before === true ? 'on' : 'by'} ${dayWords(r.day)}` : ''}:`,
      '',
      `{${STEPS_COLUMN}}`,
      '',
      'How far are you? One tap for each is enough, and you need no account:',
      `{${PAGE_COLUMN}}`,
      '',
      'Thank you,',
      sender,
    ].join('\n'),
  };
  const first = to[0];
  return {
    message: text,
    ...(first !== undefined
      ? {
          like: {
            name: first.label,
            headers: [STEPS_COLUMN, PAGE_COLUMN, ...(column !== undefined ? [column] : [])],
            row: [linesFor(r, first.name, today).join('\n'), `${api ?? 'https://your-address'}${pathFor(c, r, first.name)}`, first.label],
          },
        }
      : {}),
    to,
    without: names.filter((n) => !to.some((x) => x.name === n)),
    ...(listed.about !== undefined ? { about: listed.about } : {}),
    ...(api === undefined ? { noAddress: true as const } : {}),
  };
}
export async function sendRound(
  c: Where,
  by: string,
  id: string,
  o: { readonly sendFrom?: string; readonly message?: Message; readonly only?: readonly string[]; readonly now?: Date } = {},
): Promise<KeptRoad> {
  const now = o.now ?? new Date();
  const r = await getRoad(c, id);
  if (r.used === undefined || r.ended !== undefined) return refuse('Use the plan first: then everybody hears of the same one.', 'not_used');
  if (r.rounds.length >= ROADS.rounds) return refuse('People of this plan were written to very often. Make a new one from it.', 'too_many');
  const l = await roundFor(c, r, by, o);
  const api = publicApi(c.env);
  if (api === undefined)
    return refuse('XO has no address on the internet here, so nobody could open their page. Copy the links instead.', 'no_public_address');
  if (l.to.length === 0 || l.about === undefined)
    return refuse('Nobody with an open step is on a list here with an email address. Copy the links instead.', 'no_address');
  if (!l.message.body.includes(`{${PAGE_COLUMN}}`))
    return refuse(`The letter has to hold {${PAGE_COLUMN}}: that is where they answer.`, 'letter');
  const today = dayOf(r, now);
  const no = (r.rounds.at(-1)?.no ?? 0) + 1;
  const round: Round = {
    no,
    at: now.toISOString(),
    by,
    to: l.to.map((x) => x.id),
    steps: Object.fromEntries(l.to.map((x) => [x.id, linesFor(r, x.name, today)])),
    pages: Object.fromEntries(l.to.map((x) => [x.id, `${api}${pathFor(c, r, x.name)}`])),
  };
  await changeRoad(c, id, (x) => ({ ...x, rounds: [...x.rounds, round] }));
  const stops: Stop[] = [{ id: 's1', when: { kind: 'then' }, who: 'all', do: 'write', letter: 'first', message: l.message }];
  try {
    const did = await beginWhole(
      c,
      by,
      {
        plan: { name: r.name, about: l.about, where: [], start: { kind: 'now' }, board: boardId(id, no), stops },
        asked: r.name,
        timezone: r.timezone,
        ...(o.sendFrom !== undefined ? { sendFrom: o.sendFrom } : {}),
      },
      now,
    );
    return await changeRoad(c, id, (x) => ({ ...x, rounds: x.rounds.map((y) => (y.no === no ? { ...y, jobId: did.job.jobId } : y)) }));
  } catch (e) {
    await changeRoad(c, id, (x) => ({ ...x, rounds: x.rounds.filter((y) => y.no !== no) }));
    throw e;
  }
}
const roundOf = async (c: Where, board: string): Promise<Round | undefined> => {
  const [id = '', no] = board.split('.');
  return (await getRoad(c, id).catch(() => undefined))?.rounds.find((y) => y.no === Number(no));
};
export const sightOfRound = async (c: Where, board: string): Promise<Sight> => ({ within: new Set((await roundOf(c, board))?.to ?? []) });
export async function roundColumns(
  c: Where,
  board: string,
  values: readonly string[],
): Promise<{ header: string; values: Record<string, string> }[]> {
  const x = await roundOf(c, board);
  const steps: Record<string, string> = {};
  const pages: Record<string, string> = {};
  for (const v of values) {
    const id = print(v.trim());
    if (x === undefined || !x.to.includes(id)) continue;
    steps[v] = (x.steps[id] ?? []).join('\n') || 'Nothing is open any more.';
    pages[v] = x.pages[id] ?? '';
  }
  return [
    { header: STEPS_COLUMN, values: steps },
    { header: PAGE_COLUMN, values: pages },
  ];
}
export async function sentOf(c: Where, r: KeptRoad, me: string): Promise<RoadShown['sent']> {
  const last = r.rounds.at(-1);
  if (last === undefined) return undefined;
  const j = last.jobId === undefined ? undefined : await getWhole(c, last.jobId).catch(() => undefined);
  const l = j === undefined ? undefined : lineShown(j, me, (x) => x);
  return {
    at: last.at,
    no: last.no,
    ...(last.jobId !== undefined ? { jobId: last.jobId } : {}),
    waits: (l?.stops ?? []).flatMap((s) => s.waits),
    ...(l?.held !== undefined ? { held: l.held } : {}),
    over: l === undefined || l.state === 'finished',
    people: last.to.length,
  };
}
