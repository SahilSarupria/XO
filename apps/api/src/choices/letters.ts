/**
 * ADR 0157, 0159 — two kinds of letters. One goes to who made an offer and asks what is not said, or for a better price: it is a page to read, change and send
 * by a person. The other brings colleagues the link to their own page, as a whole job of the one engine, and waits for a yes like every other.
 */
import { ASK_THEM, aspectOf, COST, costWords, knownAs, lookAt, money, optionOf, type Choice, type Turn } from '@xo/choosing';
import type { Fact } from '@xo/drafts';
import { columnFacts } from '@xo/understanding';
import { personColumn, type Message } from '@xo/ways';
import type { Stop } from '@xo/whole-job';
import { keepWritten, type Draft } from '../drafts/service.js';
import { publicApi } from '../gather/store.js';
import { colleagues, listedFor } from '../roads/people.js';
import type { Where } from '../ways/service.js';
import { lineShown } from '../whole-jobs/look.js';
import type { Sight } from '../whole-jobs/rows.js';
import { print } from '../whole-jobs/rows.js';
import { beginWhole, getWhole, worldWith } from '../whole-jobs/service.js';
import { dayOf, refuse } from './service.js';
import { changeChoice, CHOICES, getChoice, pathFor, type KeptChoice, type Round } from './store.js';
import type { ChoiceShown } from './view.js';

// ---- to who made an offer ----------------------------------------------------------------------------------------------------------------------

/** What is worth asking them: what could change the answer first, then what else counts and is not said. */
export function questionsFor(c: Choice, option: string, about?: string): string[] {
  const o = optionOf(c, option)!;
  const now = lookAt(c);
  const out: string[] = [];
  const add = (q: string) => {
    if (!out.includes(q)) out.push(q);
  };
  const open = [...now.gaps.filter((g) => g.option === option).map((g) => g.aspect), ...(about !== undefined ? [about] : [])];
  for (const id of new Set(about !== undefined ? [about, ...open] : open)) {
    const a = aspectOf(c, id);
    if (a === undefined) continue;
    if (id === COST) {
      for (const p of (o.parts ?? []).filter((x) => x.off !== true && x.tax === 'open').slice(0, 1))
        add(`Is tax included in ${money(p.amount, c.currency)}?`);
      if ((o.parts ?? []).length === 0) add('What does it cost in all, tax included?');
      continue;
    }
    const known = ASK_THEM[knownAs(a.name)?.id ?? ''];
    const n = a.name.toLowerCase();
    add(
      a.id === about && o.values[id] !== undefined
        ? `Could you tell us more about this: ${n}?`
        : (known ??
            (a.kind === 'yes'
              ? `Is ${n} included?`
              : a.kind === 'date'
                ? `${a.name}: which day would that be?`
                : `${a.name}: what can you offer?`)),
    );
  }
  return out.slice(0, 8);
}
export async function letterTo(
  c: Where,
  me: string,
  r: KeptChoice,
  option: string,
  o: { readonly about?: string; readonly price?: boolean; readonly now?: Date } = {},
): Promise<Draft> {
  const x = optionOf(r, option);
  if (x === undefined) return refuse('That one is not here any more.', 'no_option');
  const sender = (c.workspace.name ?? '').trim();
  const turn = lookAt(r).turns.find((t): t is Extract<Turn, { kind: 'price' }> => t.kind === 'price' && t.option === option);
  const asks = questionsFor(r, option, o.about);
  const wants = o.price === true && turn !== undefined;
  if (!wants && asks.length === 0) asks.push('Is everything in your offer included in the price, or could something come on top?');
  const facts: Fact[] = [];
  const keep = (label: string, as: string) => {
    if (!facts.some((f) => f.as === as))
      facts.push({
        id: `f${facts.length + 1}`,
        label,
        as,
        from: x.from !== undefined ? { kind: 'text', source: x.from.sourceId, sentence: as } : { kind: 'name' },
      });
    return as;
  };
  const cost = costWords(r, option);
  // nobody hears from us who else made an offer
  const words = new Set(r.options.flatMap((y) => y.name.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length > 2));
  const about = r.name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .some((w) => words.has(w))
    ? ''
    : r.name;
  const text = [
    'Hello,',
    '',
    `thank you for your offer${about === '' ? '' : ` (${about})`}.${wants ? ' We like it, and one thing stands between us.' : asks.length === 1 ? ' Before we decide, we have one question.' : ' Before we decide, we have a few questions.'}`,
    ...(wants && cost !== undefined
      ? [
          '',
          `By our sum it comes to ${keep('What it costs', cost)}. At ${keep('The price that would do', money(turn.to, r.currency))} you would be our first choice. Is that possible, or is there something else you can add?`,
        ]
      : []),
    ...(asks.length > 0
      ? [
          '',
          ...(wants ? [asks.length === 1 ? 'And one question:' : 'And some questions:'] : []),
          ...asks.map((q) => `- ${q.replace(/([£$€₹]\s?[\d.,]*\d)/g, (m) => keep('In your offer', m))}`),
        ]
      : []),
    '',
    'Thank you,',
    sender === '' ? 'We' : sender,
  ].join('\n');
  const mail = r.mail[option];
  return keepWritten(
    c,
    me,
    {
      what: 'message',
      called: 'message',
      title: `To ${x.name}`,
      subject: wants
        ? `Your offer: could you meet us on the price?`
        : `Your offer: ${asks.length === 1 ? 'one question' : 'a few questions'}`,
      to: { name: x.name, ...(mail !== undefined ? { email: mail } : {}) },
      text,
      facts,
      blanks: [],
    },
    `write to ${x.name} about their offer`,
    o.now,
  );
}

// ---- to colleagues -----------------------------------------------------------------------------------------------------------------------------

export const PAGE_COLUMN = 'Their page';
export const isChoice = (board: string): boolean => board.startsWith('ch_');
const boardId = (id: string, no: number): string => `${id}.${no}`;

export interface RoundDraft {
  readonly message: Message;
  readonly like?: { readonly name: string; readonly headers: readonly string[]; readonly row: readonly string[] };
  /** Everybody who can be asked: on a list here, or asked already. */
  readonly here: readonly { readonly name: string; readonly mail: boolean }[];
  readonly to: readonly { readonly id: string; readonly label: string; readonly name: string }[];
  readonly without: readonly string[];
  readonly about?: string;
  readonly noAddress?: true;
}
export async function roundFor(
  c: Where,
  r: KeptChoice,
  me: string,
  o: { readonly names?: readonly string[] | undefined; readonly message?: Message | undefined } = {},
): Promise<RoundDraft> {
  const ws = await worldWith(c, me);
  const today = dayOf(r);
  const names = o.names ?? r.asks.filter((n) => !r.views.some((v) => v.who === n));
  const listed = await listedFor(names, ws, today);
  const to = names.flatMap((n) => {
    const x = listed.rows.get(n);
    return x?.mail === undefined ? [] : [{ id: x.id, label: x.label, name: n }];
  });
  const d = ws.datasets.find((x) => x.id === listed.about);
  const column = d === undefined ? undefined : personColumn(columnFacts(d));
  const sender = (c.workspace.name ?? '').trim() || 'We';
  const api = publicApi(c.env);
  const message: Message = o.message ?? {
    subject: `${r.name}: what counts for you?`,
    body: [
      column !== undefined ? `Hello {${column}|there},` : 'Hello,',
      '',
      `we are choosing: ${r.options
        .filter((x) => x.aside !== true)
        .map((x) => x.name)
        .slice(0, 8)
        .join(', ')}.`,
      '',
      'What counts for you, and which one would you take? Please say it here before you talk to the others about it. It takes a minute and needs no account:',
      `{${PAGE_COLUMN}}`,
      '',
      'Thank you,',
      sender,
    ].join('\n'),
  };
  const team = await colleagues(ws, today);
  const mail = (name: string) => listed.rows.get(name)?.mail !== undefined || team.some((p) => p.name === name && p.mail);
  const here = [...new Set([...r.asks, ...team.map((p) => p.name)])].map((name) => ({ name, mail: mail(name) }));
  const first = to[0];
  return {
    message,
    here,
    ...(first !== undefined
      ? {
          like: {
            name: first.label,
            headers: [PAGE_COLUMN, ...(column !== undefined ? [column] : [])],
            row: [`${api ?? 'https://your-address'}${pathFor(c, r, first.name)}`, first.label],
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
  o: { readonly names?: readonly string[]; readonly sendFrom?: string; readonly message?: Message; readonly now?: Date } = {},
): Promise<KeptChoice> {
  const now = o.now ?? new Date();
  const r = await getChoice(c, id);
  if (r.decided !== undefined) return refuse('This is decided already.', 'decided');
  if (r.rounds.length >= CHOICES.rounds) return refuse('People were written to about this very often.', 'too_many');
  const l = await roundFor(c, r, by, o);
  const api = publicApi(c.env);
  if (api === undefined)
    return refuse('XO has no address on the internet here, so nobody could open their page. Copy the links instead.', 'no_public_address');
  if (l.to.length === 0 || l.about === undefined)
    return refuse('None of them is on a list here with an email address. Copy the links instead.', 'no_address');
  if (!l.message.body.includes(`{${PAGE_COLUMN}}`))
    return refuse(`The letter has to hold {${PAGE_COLUMN}}: that is where they answer.`, 'letter');
  const no = (r.rounds.at(-1)?.no ?? 0) + 1;
  const round: Round = {
    no,
    at: now.toISOString(),
    by,
    to: l.to.map((x) => x.id),
    pages: Object.fromEntries(l.to.map((x) => [x.id, `${api}${pathFor(c, r, x.name)}`])),
  };
  await changeChoice(c, id, (x) => ({
    ...x,
    asks: [...new Set([...x.asks, ...l.to.map((y) => y.name)])].slice(0, CHOICES.people),
    rounds: [...x.rounds, round],
  }));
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
    return await changeChoice(c, id, (x) => ({ ...x, rounds: x.rounds.map((y) => (y.no === no ? { ...y, jobId: did.job.jobId } : y)) }));
  } catch (e) {
    await changeChoice(c, id, (x) => ({ ...x, rounds: x.rounds.filter((y) => y.no !== no) }));
    throw e;
  }
}
const roundOf = async (c: Where, board: string): Promise<Round | undefined> => {
  const [id = '', no] = board.split('.');
  return (await getChoice(c, id).catch(() => undefined))?.rounds.find((y) => y.no === Number(no));
};
export const sightOfWeighing = async (c: Where, board: string): Promise<Sight> => ({
  within: new Set((await roundOf(c, board))?.to ?? []),
});
export async function weighingColumns(
  c: Where,
  board: string,
  values: readonly string[],
): Promise<{ header: string; values: Record<string, string> }[]> {
  const x = await roundOf(c, board);
  const pages: Record<string, string> = {};
  for (const v of values) {
    const id = print(v.trim());
    if (x !== undefined && x.to.includes(id)) pages[v] = x.pages[id] ?? '';
  }
  return [{ header: PAGE_COLUMN, values: pages }];
}
export async function sentOf(c: Where, r: KeptChoice, me: string): Promise<ChoiceShown['sent']> {
  const last = r.rounds.at(-1);
  if (last === undefined) return undefined;
  const j = last.jobId === undefined ? undefined : await getWhole(c, last.jobId).catch(() => undefined);
  const l = j === undefined ? undefined : lineShown(j, me, (x) => x);
  return {
    ...(last.jobId !== undefined ? { jobId: last.jobId } : {}),
    waits: (l?.stops ?? []).flatMap((s) => s.waits),
    ...(l?.held !== undefined ? { held: l.held } : {}),
    over: l === undefined || l.state === 'finished',
    people: last.to.length,
  };
}
