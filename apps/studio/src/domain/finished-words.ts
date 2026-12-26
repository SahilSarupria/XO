/** ADR 0127, 0128 — sentences about finished documents, and about work that moves over. */
import type { FigureView, FinishedView, HowOften, MadeWith, MovingPieceView, MovingPlanView, PlaceView } from '../platform/wire-finished';
import { formatDate, formatMoney, formatMonth, formatNumber } from './locale';

export const count = (n: number, one: string, many: string): string => (n === 1 ? one : `${formatNumber(n)} ${many}`);
export const MADE_WITH: Readonly<Record<MadeWith, string>> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  other: 'another assistant',
  person: 'no assistant',
};
export const madeInWords = (d: Pick<FinishedView, 'madeWith' | 'app' | 'madeOn' | 'changedAt'>): string => {
  const with_ =
    d.madeWith === 'person'
      ? 'Made by hand'
      : `Made with ${d.madeWith === 'other' ? (d.app ?? 'another assistant') : MADE_WITH[d.madeWith]}`;
  return `${with_}${d.madeOn !== null ? ` on ${formatDate(d.madeOn)}` : ''}`;
};
export function standingOfFinished(d: Pick<FinishedView, 'wrong' | 'known' | 'figures' | 'gone' | 'ofItsDay'>): string {
  if (d.ofItsDay !== null) return 'A record of its day, right as it stands';
  if (d.wrong > 0) return `${count(d.wrong, 'One figure is', 'figures are')} not true any more`;
  if (d.figures === 0) return 'There is no figure in it to look after';
  if (d.known === 0)
    return `XO could not tell where ${d.figures === 1 ? 'its figure' : `any of its ${formatNumber(d.figures)} figures`} came from`;
  return `XO looks after ${formatNumber(d.known)} of its ${formatNumber(d.figures)} figures, and ${d.known === 1 ? 'it is' : 'all are'} still true`;
}
const month = (is: string): string => (/^\d{4}-\d\d$/.test(is) ? formatMonth(`${is}-01`) : is);
/** Where a figure came from: "the total of Amount for North in November 2026". */
export function placeInWords(p: PlaceView): string {
  if (p.kind === 'text') return `“${p.says}”`;
  const named = p.where.filter((w) => w.by === 'words').map((w) => w.is);
  const when = p.where.filter((w) => w.by !== 'words').map((w) => month(w.is));
  const of = `${named.length > 0 ? ` for ${named.join(' and ')}` : ''}${when.length > 0 ? ` in ${when.join(', ')}` : ''}`;
  switch (p.of) {
    case 'cell':
      return `${p.column}${of}`;
    case 'sum':
      return `the total of ${p.column}${of}`;
    case 'average':
      return `the average ${p.column}${of}`;
    case 'highest':
      return `the highest ${p.column}${of}`;
    case 'lowest':
      return `the lowest ${p.column}${of}`;
    case 'count':
      return `the number of rows${of}`;
    case 'kinds':
      return `how many different ${p.column} there are${of}`;
    case 'share':
      return `the share of ${p.column}${of}`;
    case 'share_of_rows':
      return `the share of the rows${of}`;
  }
}
/** The sentence a figure stands in, cut to it where the paragraph is long, with where the figure is in what is left. */
export function around(text: string, from: number, to: number): { readonly before: string; readonly after: string } {
  const start = Math.max(0, ...[...text.slice(0, from).matchAll(/[.!?।]\s+(?=[\p{Lu}\p{Lo}“"])/gu)].map((m) => m.index + m[0].length));
  const end = /[.!?।](?=\s+[\p{Lu}\p{Lo}“"]|\s*$)/u.exec(text.slice(to));
  return { before: text.slice(start, from).trimStart(), after: text.slice(to, end === null ? undefined : to + end.index + 1).trimEnd() };
}
export const cameFrom = (f: Pick<FigureView, 'place' | 'source'>): string => `${sentence(placeInWords(f.place))}, in ${f.source.name}`;
const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

// ---- moving over
export const DONE_IN = { claude: 'Claude', chatgpt: 'ChatGPT', other: 'another assistant', hand: 'by hand' } as const;
export const doneIn = (p: Pick<MovingPieceView, 'where' | 'app'>): string =>
  p.where === 'other' ? (p.app ?? DONE_IN.other) : p.where === 'hand' ? 'By hand' : DONE_IN[p.where];
export const OFTEN: Readonly<Record<HowOften, string>> = {
  day: 'every working day',
  week: 'every week',
  two_weeks: 'every two weeks',
  month: 'every month',
  quarter: 'every quarter',
  year: 'every year',
  now_and_then: 'now and then',
};
export const pieceInWords = (p: Pick<MovingPieceView, 'where' | 'app' | 'every' | 'minutes'>): string =>
  [
    doneIn(p),
    ...(p.every !== null ? [OFTEN[p.every]] : []),
    ...(p.minutes !== null ? [`${count(p.minutes, 'one minute', 'minutes')} each time`] : []),
  ].join(', ');
/** Why this one is next. */
export function nextInWords(p: MovingPieceView): string {
  if (p.state === 'compared')
    return `XO was right ${formatNumber(p.right?.inARow ?? 0)} of ${formatNumber(p.right?.need ?? 0)} times in a row. It is nearly through.`;
  if (p.state === 'set_up') return `XO is set up for this as “${p.workflow?.name ?? ''}” and has not done it yet.`;
  if (p.minutesAMonth !== null && p.minutesAMonth >= 60)
    return `By your own count it takes about ${count(Math.round(p.minutesAMonth / 60), 'an hour', 'hours')} a month, the most of what is left.`;
  return p.every !== null && p.every !== 'now_and_then'
    ? `It comes back ${OFTEN[p.every]}, the most often of what is left.`
    : 'It is the first on your list.';
}
export function stateOfPiece(p: MovingPieceView): string {
  switch (p.state) {
    case 'there':
      return pieceInWords(p);
    case 'set_up':
      return `Set up as “${p.workflow?.name ?? ''}”, and XO has not done it yet`;
    case 'compared':
      return `Side by side as “${p.workflow?.name ?? ''}”: right ${formatNumber(p.right?.inARow ?? 0)} of ${formatNumber(p.right?.need ?? 0)} times in a row`;
    case 'here': {
      const since = p.workflow?.since;
      const asked = p.asked !== null && since !== null && since !== undefined && p.asked.last > since.slice(0, 10);
      return `XO does it as “${p.workflow?.name ?? ''}”${since !== null && since !== undefined ? ` since ${formatDate(since)}` : ''}${asked ? `. Still asked for there on ${formatDate(p.asked!.last)}` : ''}`;
    }
    case 'let_go':
      return p.workflow !== null
        ? `XO does it as “${p.workflow.name}”, and nobody asks for it there any more`
        : 'Nobody does it there any more';
    case 'stays':
      return p.stays?.why ?? 'Somebody decided that it stays';
  }
}
export const paidInWords = (p: Pick<MovingPlanView, 'price' | 'seats' | 'every'>): string =>
  [
    ...(p.seats !== null ? [count(p.seats, 'one seat', 'seats')] : []),
    ...(p.price !== null
      ? [
          `${formatMoney(p.price.amount, p.price.currency, { fractionDigits: Number.isInteger(p.price.amount) ? 0 : 2 })} ${p.every === 'year' ? 'a year' : 'a month'}`,
        ]
      : []),
  ].join(', ');
/** By when to decide, in words that change as the day comes nearer. */
export function decideInWords(p: Pick<MovingPlanView, 'renews' | 'decideBy' | 'days' | 'notice'>): string {
  const renews = `Renews on ${formatDate(p.renews)}`;
  if (p.days < 0) return `${renews}. The day to say so has passed`;
  if (p.notice === 0) return p.days === 0 ? 'Renews today' : `${renews}, in ${count(p.days, 'one day', 'days')}`;
  return p.days === 0
    ? `${renews}. Today is the last day to say so`
    : `${renews}. Say so by ${formatDate(p.decideBy)}, in ${count(p.days, 'one day', 'days')}`;
}
/** What would be lost if it ended today, a line for each thing; empty where nothing is known to be left. */
export function wouldLose(p: Pick<MovingPlanView, 'still' | 'left' | 'where'>): string[] {
  const { links, documents, lines, howTos } = p.left;
  return [
    ...(p.still > 0 ? [`${count(p.still, 'One piece of work is', 'pieces of work are')} still done there`] : []),
    ...(links > 0
      ? [
          `${count(links, 'One document it made is', 'documents it made are')} only a link in the download, and ${links === 1 ? 'goes' : 'go'} with the account`,
        ]
      : []),
    ...(documents > 0
      ? [`${count(documents, 'One document', 'documents')} in the download ${documents === 1 ? 'was' : 'were'} not brought`]
      : []),
    ...(howTos > 0 ? [`${count(howTos, 'One instruction', 'instructions')} you gave it ${howTos === 1 ? 'was' : 'were'} not brought`] : []),
    ...(lines > 0 ? [`${count(lines, 'One line it remembers', 'lines it remembers')} ${lines === 1 ? 'was' : 'were'} not brought`] : []),
  ];
}
