/** ADR 0146 — the email that takes somebody to their page, and the reminder: only what is still missing, and nothing about anybody else. */
import type { Message } from '@xo/ways';
import { dayWords } from './check.js';
import type { Ask } from './kinds.js';
import type { Person } from './people.js';

/** Columns that are only there while a letter is written: each one's own page, and what is still missing from them. */
export const PAGE_COLUMN = 'Their page';
export const LEFT_COLUMN = 'Still missing';

const low = (s: string): string => (/^\p{Lu}(?!\p{Lu})/u.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);
interface Phrase {
  readonly words: string;
  /** Something they tell, and not something they give: "whether you can come". */
  readonly tell?: true;
}
/** "your shirt size" is given; "whether you can come on Saturday" is told. */
export function asPhrase(a: Ask): Phrase {
  const q = a.question.replace(/\s*\?$/, '');
  if (!/\?$/.test(a.question)) return { words: low(q) };
  const tell = (words: string): Phrase => ({ words, tell: true });
  let m = /^(Can|Could|Will|Would|Should|Must|Are|Were|Have|May)\s+you\s+(.+)$/.exec(q);
  if (m !== null) return tell(`whether you ${m[1]!.toLowerCase()} ${m[2]!}`);
  m = /^Do\s+you\s+(.+)$/.exec(q);
  if (m !== null) return tell(a.kind === 'choice' ? `what you ${m[1]!}` : `whether you ${m[1]!}`);
  m = /^What\s+is\s+(your\s+.+)$/.exec(q);
  if (m !== null) return { words: m[1]! };
  m = /^When\s+does\s+(your\s+.+)\s+(run\s+out|end|expire)$/.exec(q);
  if (m !== null) return { words: `the day ${m[1]!} ${m[2]!.replace(/^\w+/, (w) => `${w}s`)}` };
  m = /^Any\s+(.+)$/.exec(q);
  if (m !== null) return { words: `any ${m[1]!}` };
  // "What do you want to learn for", "Which evening suits you": the question as it is told of
  m = /^((?:What|Which|When|Where|How|Who)\b.*?)\s+(do|are|were|can|could|will|would|have|should)\s+you\s+(.+)$/.exec(q);
  if (m !== null) return tell(low(m[2] === 'do' ? `${m[1]!} you ${m[3]!}` : `${m[1]!} you ${m[2]!} ${m[3]!}`));
  if (/^(?:What|Which|When|How|Who)\b/.test(q) && !/\b(?:do|does|did|is|are|was|were|has|have|can|could|will|would|may|should)\b/.test(q))
    return tell(low(q));
  return { words: `your answer to “${q}”` };
}
export const listed = (all: readonly string[]): string =>
  all.length <= 1 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]!}`;
/**
 * What is still missing from somebody, in one line that goes on after "Could you": "give us your shirt size, and tell us whether you can come".
 * Where they are only to look at what the list has, it is named without a verb.
 */
export function leftWords(p: Person, asks: readonly Ask[], o: { readonly named?: boolean } = {}): string {
  const missing = p.pieces.filter((x) => p.answers[x.id] === undefined);
  // what is read off a file they still have to send is not asked for beside it
  const open = missing.filter((x) => {
    const on = asks.find((a) => a.id === x.ask)?.on;
    return on === undefined || !missing.some((y) => y.ask === on && y.of === x.of);
  });
  const give: string[] = [];
  const tell: string[] = [];
  for (const a of asks) {
    const mine = open.filter((x) => x.ask === a.id);
    if (mine.length === 0) continue;
    const of = mine.flatMap((x) => (x.of !== undefined ? [x.of] : []));
    const f = asPhrase(a);
    const words =
      of.length === 0 ? f.words : `${f.words} (${of.length > 3 ? `${of.slice(0, 2).join(', ')} and ${of.length - 2} more` : listed(of)})`;
    (f.tell === true && o.named !== true ? tell : give).push(words);
  }
  const most = (all: readonly string[], k: number) =>
    all.length > k ? [...all.slice(0, k - 1), `${all.length - k + 1} more things`] : all;
  if (o.named === true) return listed(most(give, 4)).slice(0, 400);
  const parts = [
    ...(give.length > 0 ? [`give us ${listed(most(give, 4))}`] : []),
    ...(tell.length > 0 ? [`tell us ${listed(most(tell, 3))}`] : []),
  ];
  return parts.join(', and ').slice(0, 400);
}

export function letterTo(o: {
  readonly asks: readonly Ask[];
  readonly sender: string;
  readonly hello?: string;
  readonly until?: string;
  readonly purpose?: string;
  readonly check?: boolean;
  readonly again?: boolean;
}): Message {
  const by = o.until !== undefined ? `by ${dayWords(o.until).replace(/ \d{4}$/, '')}` : '';
  const when = by !== '' ? ` We need it ${by}.` : '';
  const why = o.purpose !== undefined ? ` for ${o.purpose}` : '';
  const one = o.asks.length === 1 ? asPhrase(o.asks[0]!) : undefined;
  const thing = one !== undefined && one.tell !== true && one.words.length <= 40 ? one.words : undefined;
  const subject =
    o.again === true
      ? `Reminder: ${thing ?? 'a few things'}${why}`
      : o.check === true
        ? `Is this still right? From ${o.sender}`
        : thing !== undefined
          ? `${o.sender} needs ${thing}${why}`
          : `A quick question from ${o.sender}${why}`;
  const lead =
    o.again === true
      ? `A friendly reminder: could you still {${LEFT_COLUMN}}${why}?${when}`
      : o.check === true
        ? `Could you check${by !== '' ? `, ${by},` : ''} that we have this right: {${LEFT_COLUMN}}?`
        : `Could you {${LEFT_COLUMN}}${why}?${when}`;
  return {
    subject: subject.slice(0, 120),
    body: [
      o.hello ?? 'Hello,',
      '',
      lead,
      '',
      `{${PAGE_COLUMN}}`,
      '',
      o.again === true
        ? 'What you gave us already is kept. If now is not a good time, the page can remind you on another day.'
        : 'The page opens on your phone. You need no account and nothing to install.',
      '',
      'Kind regards,',
      o.sender,
    ].join('\n'),
  };
}
