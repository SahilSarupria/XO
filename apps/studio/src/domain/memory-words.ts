/** ADR 0121 to 0123 — sentences about lines, repeated work and assistants. */
import type { Repeat } from '../arrivals/repeats';
import type { MemoryFrom, MemoryLineView } from '../platform/wire-memory';
import { formatDate, formatNumber } from './locale';

const FROM: Readonly<Record<MemoryFrom, string>> = {
  claude: 'Brought from Claude',
  chatgpt: 'Brought from ChatGPT',
  file: 'Brought from a file',
  assistant: 'Suggested by an assistant and accepted',
  person: 'Written here',
};
export const whereFrom = (l: Pick<MemoryLineView, 'from' | 'at' | 'holds'>, by: string): string =>
  `${FROM[l.from]} by ${by} on ${formatDate(l.at)}${l.holds !== null ? `. Still true on ${formatDate(l.holds)}` : ''}`;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** `every Monday`, `every working day`, or nothing where the days do not show it. */
export function everyOf(r: Pick<Repeat, 'every' | 'weekday'>): string | undefined {
  switch (r.every) {
    case 'day':
      return 'every working day';
    case 'week':
      return r.weekday !== undefined ? `every ${DAYS[r.weekday]!}` : 'every week';
    case 'two_weeks':
      return r.weekday !== undefined ? `every second ${DAYS[r.weekday]!}` : 'every two weeks';
    case 'month':
      return 'every month';
    default:
      return undefined;
  }
}
const FILES: Readonly<Record<NonNullable<Repeat['file']>, string>> = {
  spreadsheet: 'a spreadsheet',
  pdf: 'a PDF',
  document: 'a document',
  picture: 'a picture',
  file: 'a file',
};
export const askedInWords = (r: Repeat): string => {
  const every = everyOf(r);
  return `Asked on ${formatNumber(r.times)} days${every !== undefined ? `, about ${every}` : ''}, last on ${formatDate(r.last)}${
    r.file !== undefined ? `, usually with ${FILES[r.file]}` : ''
  }.`;
};
/** What the person said, with when, as the start of a goal they go on writing. */
export function goalFrom(r: Repeat): string {
  const every = everyOf(r);
  const said = r.text.replace(/[:\s]+$/, '');
  return `${said}${/[.!?]$/.test(said) ? '' : '.'}${every !== undefined ? ` Do this ${every}.` : ''}`;
}
/** Asked of any assistant, it writes out what it remembers in a form that can be pasted here. */
/** ADR 0138: what to ask an assistant for its scheduled tasks, where they cannot be downloaded. */
export const ASK_FOR_TASKS =
  'List every scheduled or recurring task I have set up with you, one on each line, as: name | when it runs | the full instructions. Leave nothing out, and put it all in one code block.';
export const ASK_FOR_ALL =
  'Write out everything you remember about me, my work and how I like things done. One plain sentence on each line, starting with "- ", grouped under short headings. Leave nothing out, add nothing, and put it all in one code block.';
