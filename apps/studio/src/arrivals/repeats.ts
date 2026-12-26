/**
 * ADR 0122 — what a person keeps asking an assistant. Work asked for again and again in other chats is work that could run by itself. It
 * is found by the words requests share, in the person's own browser, with no model; nothing about it is sent or kept.
 */
export interface Asked {
  readonly text: string;
  /** ISO time. */
  readonly at: string;
  /** Names of the files that came with it. */
  readonly files: readonly string[];
}
export interface Repeat {
  /** The latest wording, as the person wrote it, without what was pasted after it. */
  readonly text: string;
  /** Different days it was asked on. */
  readonly times: number;
  readonly first: string;
  readonly last: string;
  /** Only where the days show it. */
  readonly every?: 'day' | 'week' | 'two_weeks' | 'month';
  /** 0 is Sunday; only for a week, where most fell on the same day. */
  readonly weekday?: number;
  readonly file?: 'spreadsheet' | 'pdf' | 'document' | 'picture' | 'file';
  /** The days it was asked on, oldest first. */
  readonly days: readonly string[];
}
/**
 * `alike`: how much of what two requests say must be shared, rare words counting more. Chosen on nine kinds of work, each worded four ways
 * (`read.test.ts`), hidden among published lists of 427 requests people wrote and 1,500 more: at 0.35 it finds all nine and nothing among
 * the 427; at 0.5 it misses the three worded most loosely. `two`: two words in common are held to more than three are.
 */
export const REPEATS = { times: 3, alike: 0.35, two: 0.45, head: 280, words: 2 } as const;

const DAY = 86_400_000;
const COMMON = new Set(
  'a an and are as at be been but by can could did do does for from had has have he her here his how i in is it its let me my need no not of on or our out please she so some than that the their them then there these they this those to us was we were what when where which who will with would you your hi hello hey thanks thank just also now want like help make give get new following below attached attach file using use write create turn into again another here'.split(
    ' ',
  ),
);
/** The part that asks: up to the first blank line or pasted block, and no longer than a few lines. */
export function headOf(text: string): string {
  const t = text
    .replace(/```[\s\S]*?(?:```|$)/g, '\n\n')
    .replace(/^>.*$/gm, '')
    .trim();
  const para = t.split(/\n\s*\n/)[0]!.trim();
  if (para.length <= REPEATS.head) return para.replace(/\s+/g, ' ');
  const cut = para.slice(0, REPEATS.head);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '), cut.lastIndexOf('\n'));
  return (end > 60 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' '))).trim().replace(/\s+/g, ' ');
}
const stem = (w: string) => (w.length <= 4 ? w : w.replace(/(?:ings?|ed|es|s|e)$/u, ''));
const DATES = new Set(
  'january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday today yesterday tomorrow week weeks month months year years quarter q1 q2 q3 q4'.split(
    ' ',
  ),
);
/** What the request is made of: no numbers, dates, names of files or addresses, which are what changes from one time to the next. */
export const wordsOf = (head: string): Set<string> =>
  new Set(
    (
      head
        .toLowerCase()
        .replace(/https?:\/\/\S+|\S+@\S+|\S+\.(?:xlsx?|csv|pdf|docx?|pptx?|txt|png|jpe?g)\b|["“][^"”]{1,80}["”]/g, ' ')
        .match(/\p{L}[\p{L}\p{M}'’-]*/gu) ?? []
    ).flatMap((w) => (COMMON.has(w) || DATES.has(w) || w.length < 2 ? [] : [stem(w)])),
  );
const kindOf = (name: string): NonNullable<Repeat['file']> =>
  /\.(?:xlsx?|xlsb|csv|tsv|ods)$/i.test(name)
    ? 'spreadsheet'
    : /\.pdf$/i.test(name)
      ? 'pdf'
      : /\.(?:docx?|md|txt|rtf|odt)$/i.test(name)
        ? 'document'
        : /\.(?:png|jpe?g|gif|webp|heic)$/i.test(name)
          ? 'picture'
          : 'file';
const median = (xs: readonly number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

function rhythm(days: readonly string[]): Pick<Repeat, 'every' | 'weekday'> {
  const gaps = days.slice(1).map((d, i) => Math.round((Date.parse(d) - Date.parse(days[i]!)) / DAY));
  if (gaps.length < 3) return {};
  const usual = median(gaps);
  // most of the gaps are the usual one, give or take: anything looser is said as a count only
  const near = gaps.filter((g) => Math.abs(g - usual) <= Math.max(1, usual * 0.3) || (usual <= 1 && g <= 4)).length / gaps.length;
  if (near < 0.6) return {};
  const every =
    usual <= 1
      ? 'day'
      : usual >= 6 && usual <= 8
        ? 'week'
        : usual >= 13 && usual <= 16
          ? 'two_weeks'
          : usual >= 27 && usual <= 34
            ? 'month'
            : undefined;
  if (every === undefined) return {};
  if (every !== 'week' && every !== 'two_weeks') return { every };
  const by = new Map<number, number>();
  for (const d of days) by.set(new Date(`${d}T00:00:00Z`).getUTCDay(), (by.get(new Date(`${d}T00:00:00Z`).getUTCDay()) ?? 0) + 1);
  const [weekday, n] = [...by].sort((a, b) => b[1] - a[1])[0]!;
  return n / days.length >= 0.7 ? { every, weekday } : { every };
}

/** `asked`: how each piece of work was opened (a chat's first message, and the first of each later day in it), not every reply in it. */
export function repeatsIn(asked: readonly Asked[], alike: number = REPEATS.alike): Repeat[] {
  interface Group {
    readonly of: Asked[];
    readonly counts: Map<string, number>;
  }
  const all = [...asked]
    .sort((x, y) => x.at.localeCompare(y.at))
    .map((a) => ({ a, w: wordsOf(headOf(a.text)) }))
    .filter((x) => x.w.size >= REPEATS.words);
  const seen = new Map<string, number>();
  for (const { w } of all) for (const x of w) seen.set(x, (seen.get(x) ?? 0) + 1);
  const weight = (x: string) => Math.log(1 + all.length / seen.get(x)!);
  const sum = (xs: Iterable<string>) => [...xs].reduce((n, x) => n + weight(x), 0);
  const groups: Group[] = [];
  const holding = new Map<string, Set<Group>>();
  for (const { a, w } of all) {
    let best: { group: Group; score: number } | undefined;
    for (const g of new Set([...w].flatMap((x) => [...(holding.get(x) ?? [])]))) {
      // what most of the group's requests share is what the group is
      const core = new Set([...g.counts].filter(([, n]) => n * 2 >= g.of.length).map(([x]) => x));
      const shared = [...core].filter((x) => w.has(x));
      const score = sum(shared) / sum(new Set([...core, ...w]));
      if (shared.length >= 2 && score >= (shared.length === 2 ? Math.max(alike, REPEATS.two) : alike) && score > (best?.score ?? 0))
        best = { group: g, score };
    }
    const g = best?.group ?? { of: [], counts: new Map<string, number>() };
    if (best === undefined) groups.push(g);
    g.of.push(a);
    for (const x of w) {
      g.counts.set(x, (g.counts.get(x) ?? 0) + 1);
      holding.set(x, (holding.get(x) ?? new Set()).add(g));
    }
  }
  return groups
    .flatMap((g): Repeat[] => {
      const days = [...new Set(g.of.map((a) => a.at.slice(0, 10)))].sort();
      if (days.length < REPEATS.times) return [];
      const files = g.of.filter((a) => a.files.length > 0);
      const kinds = new Map<NonNullable<Repeat['file']>, number>();
      for (const a of files) for (const k of new Set(a.files.map(kindOf))) kinds.set(k, (kinds.get(k) ?? 0) + 1);
      const kind = [...kinds].sort((a, b) => b[1] - a[1])[0];
      return [
        {
          text: headOf(g.of.at(-1)!.text),
          times: days.length,
          first: days[0]!,
          last: days.at(-1)!,
          days,
          ...rhythm(days),
          ...(kind !== undefined && kind[1] / g.of.length >= 0.6 ? { file: kind[0] } : {}),
        },
      ];
    })
    .sort((a, b) => b.times - a.times || b.last.localeCompare(a.last))
    .slice(0, 30);
}

/** The work XO was set up for that a request is about: what most of the request says, the work's goal says too. */
export function sameWork<T extends { readonly name: string; readonly goal: string }>(request: string, all: readonly T[]): T | undefined {
  const asked = wordsOf(headOf(request));
  if (asked.size < REPEATS.words) return undefined;
  const best = all
    .map((w) => {
      const has = wordsOf(`${w.goal.slice(0, 2000)} ${w.name}`);
      const shared = [...asked].filter((x) => has.has(x)).length;
      return { w, shared, score: shared / asked.size };
    })
    .filter((x) => x.shared >= 2 && x.score >= 0.6)
    .sort((a, b) => b.score - a.score || b.shared - a.shared)[0];
  return best?.w;
}
