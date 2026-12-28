/**
 * ADR 0166 — each one hears what they said they would do, with what was decided, and has a page of their own to say how far they are. Letters are a whole job of
 * the one engine and wait for a person's yes, like every other.
 */
import { isOpen, type Item } from '@xo/agreed';
import { dayWords } from '@xo/roads';
import { columnFacts } from '@xo/understanding';
import { personColumn, type Message } from '@xo/ways';
import type { Stop } from '@xo/whole-job';
import { publicApi } from '../gather/store.js';
import { listedFor } from '../roads/people.js';
import type { Where } from '../ways/service.js';
import { lineShown } from '../whole-jobs/look.js';
import { print, type Sight } from '../whole-jobs/rows.js';
import { beginWhole, getWhole, worldWith } from '../whole-jobs/service.js';
import { dayOf, refuse } from './service.js';
import { changeMeeting, getMeeting, MEETINGS, pathFor, peopleOf, type KeptMeeting, type Round } from './store.js';
import type { MeetingShown } from './view.js';

export const TASKS_COLUMN = 'What you said you would do';
export const DECIDED_COLUMN = 'What was decided';
export const PAGE_COLUMN = 'Your page';
export const isMeeting = (board: string): boolean => board.startsWith('mt_');
/** What is somebody's: named, or everybody's. */
export const mineOf = (r: Pick<KeptMeeting, 'items'>, who: string): readonly Item[] =>
  r.items.filter(
    (x) =>
      x.kind === 'task' &&
      x.off !== true &&
      x.ask === undefined &&
      x.now === undefined &&
      (x.who.includes(who) || x.who.includes('everyone')),
  );
export const linesFor = (r: Pick<KeptMeeting, 'items'>, who: string): readonly string[] =>
  mineOf(r, who)
    .filter((x) => x.done === undefined)
    .sort((a, b) => (a.by ?? '9').localeCompare(b.by ?? '9'))
    .map((x) => `${x.text}${x.by !== undefined ? `, by ${dayWords(x.by)}` : x.byWords !== undefined ? `, ${x.byWords}` : ''}`);
/** What the last meeting decided, for everybody. */
export const decidedLast = (r: Pick<KeptMeeting, 'items' | 'sessions'>): readonly string[] =>
  r.items.filter((x) => x.kind === 'decision' && isOpen(x) && x.ask === undefined && x.from === r.sessions.at(-1)!.no).map((x) => x.text);

export interface RoundDraft {
  readonly message: Message;
  readonly like?: { readonly name: string; readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly to: readonly { readonly id: string; readonly label: string; readonly name: string }[];
  readonly without: readonly string[];
  readonly about?: string;
  readonly noAddress?: true;
}
export async function roundFor(
  c: Where,
  r: KeptMeeting,
  me: string,
  o: { readonly message?: Message | undefined; readonly only?: readonly string[] | undefined } = {},
): Promise<RoundDraft> {
  const ws = await worldWith(c, me);
  const names = peopleOf(r).filter((n) => linesFor(r, n).length > 0 && (o.only === undefined || o.only.includes(n)));
  const listed = await listedFor(names, ws, dayOf(r));
  const to = names.flatMap((n) => {
    const x = listed.rows.get(n);
    return x?.mail === undefined ? [] : [{ id: x.id, label: x.label, name: n }];
  });
  const d = ws.datasets.find((x) => x.id === listed.about);
  const column = d === undefined ? undefined : personColumn(columnFacts(d));
  const sender = (c.workspace.name ?? '').trim() || 'We';
  const api = publicApi(c.env);
  const decided = decidedLast(r);
  const message: Message = o.message ?? {
    subject: `${r.name}, ${dayWords(r.sessions.at(-1)!.day)}: what you said you would do`,
    body: [
      column !== undefined ? `Hello {${column}|there},` : 'Hello,',
      '',
      `this is yours from “${r.name}” on ${dayWords(r.sessions.at(-1)!.day)}:`,
      '',
      `{${TASKS_COLUMN}}`,
      ...(decided.length > 0 ? ['', 'This was decided:', '', `{${DECIDED_COLUMN}}`] : []),
      '',
      'When something is done, or needs longer, one tap here is enough. You need no account:',
      `{${PAGE_COLUMN}}`,
      '',
      'Thank you,',
      sender,
    ].join('\n'),
  };
  const first = to[0];
  return {
    message,
    ...(first !== undefined
      ? {
          like: {
            name: first.label,
            headers: [TASKS_COLUMN, DECIDED_COLUMN, PAGE_COLUMN, ...(column !== undefined ? [column] : [])],
            row: [
              linesFor(r, first.name).join('\n'),
              decided.join('\n'),
              `${api ?? 'https://your-address'}${pathFor(c, r, first.name)}`,
              first.label,
            ],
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
): Promise<KeptMeeting> {
  const now = o.now ?? new Date();
  const r = await getMeeting(c, id);
  if (r.kept === undefined || r.ended !== undefined)
    return refuse('Keep the notes first: then everybody hears of the same thing.', 'not_kept');
  if (r.rounds.length >= MEETINGS.rounds) return refuse('People of this meeting were written to very often.', 'too_many');
  const l = await roundFor(c, r, by, o);
  const api = publicApi(c.env);
  if (api === undefined)
    return refuse('XO has no address on the internet here, so nobody could open their page. Copy the links instead.', 'no_public_address');
  if (l.to.length === 0 || l.about === undefined)
    return refuse('Nobody with something to do is on a list here with an email address. Copy the links instead.', 'no_address');
  if (!l.message.body.includes(`{${PAGE_COLUMN}}`))
    return refuse(`The letter has to hold {${PAGE_COLUMN}}: that is where they answer.`, 'letter');
  const no = (r.rounds.at(-1)?.no ?? 0) + 1;
  const decided = decidedLast(r).join('\n');
  const round: Round & { decided?: string } = {
    no,
    at: now.toISOString(),
    by,
    to: l.to.map((x) => x.id),
    lines: Object.fromEntries(l.to.map((x) => [x.id, linesFor(r, x.name)])),
    pages: Object.fromEntries(l.to.map((x) => [x.id, `${api}${pathFor(c, r, x.name)}`])),
    ...(decided !== '' ? { decided } : {}),
  };
  await changeMeeting(c, id, (x) => ({ ...x, rounds: [...x.rounds, round] }));
  const stops: Stop[] = [{ id: 's1', when: { kind: 'then' }, who: 'all', do: 'write', letter: 'first', message: l.message }];
  try {
    const did = await beginWhole(
      c,
      by,
      {
        plan: { name: r.name, about: l.about, where: [], start: { kind: 'now' }, board: `${id}.${no}`, stops },
        asked: r.name,
        timezone: r.timezone,
        ...(o.sendFrom !== undefined ? { sendFrom: o.sendFrom } : {}),
      },
      now,
    );
    return await changeMeeting(c, id, (x) => ({ ...x, rounds: x.rounds.map((y) => (y.no === no ? { ...y, jobId: did.job.jobId } : y)) }));
  } catch (e) {
    await changeMeeting(c, id, (x) => ({ ...x, rounds: x.rounds.filter((y) => y.no !== no) }));
    throw e;
  }
}
const roundOf = async (c: Where, board: string): Promise<(Round & { decided?: string }) | undefined> => {
  const [id = '', no] = board.split('.');
  return (await getMeeting(c, id).catch(() => undefined))?.rounds.find((y) => y.no === Number(no));
};
export const sightOfMeeting = async (c: Where, board: string): Promise<Sight> => ({ within: new Set((await roundOf(c, board))?.to ?? []) });
export async function meetingColumns(
  c: Where,
  board: string,
  values: readonly string[],
): Promise<{ header: string; values: Record<string, string> }[]> {
  const x = await roundOf(c, board);
  const [lines, decided, pages]: Record<string, string>[] = [{}, {}, {}];
  for (const v of values) {
    const id = print(v.trim());
    if (x === undefined || !x.to.includes(id)) continue;
    lines![v] = (x.lines[id] ?? []).join('\n') || 'Nothing is open any more.';
    decided![v] = x.decided ?? '';
    pages![v] = x.pages[id] ?? '';
  }
  return [
    { header: TASKS_COLUMN, values: lines! },
    { header: DECIDED_COLUMN, values: decided! },
    { header: PAGE_COLUMN, values: pages! },
  ];
}
export async function sentOf(c: Where, r: KeptMeeting, me: string): Promise<MeetingShown['sent']> {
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
