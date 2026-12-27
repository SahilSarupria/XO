/**
 * ADR 0139 — what somebody wants done to a file, from their words: a sentence is taken apart at its verbs, the columns, values, numbers and
 * days of the list are found in each part, and what is left says what to do with them. What is not understood is kept as it was said, and
 * shown; it is never passed over.
 */
import { stemsOf } from '@xo/ways';
import { columnsOf, type Col, type List } from './list.js';
import type { About } from './look.js';
import { partOf, type Part } from './part.js';
import type { Differ, Step } from './steps.js';
import { alignLists, keysOf, likeColumns } from './two.js';
import { fold, spaced, type DayForm } from './values.js';
import { abstract, inTime, listIn } from './words.js';

/** Of two lists, the earlier and the later: what is only in the one, only in the other, in both, or changed. */
export type Want = 'only_a' | 'only_b' | 'changed' | 'both' | 'all';
export interface Tidy {
  /** Nothing named: everything the list needs. */
  readonly about?: readonly About[];
  readonly columns?: readonly string[];
  readonly day?: DayForm;
  readonly differ?: Differ;
  /** Spellings that look like one are taken for one: it was asked for. */
  readonly alike?: true;
}
export interface Job {
  readonly is: 'work' | 'compare' | 'look';
  /** The list it is about, by its place among those given; the others are what is brought in or held against it. */
  readonly on: number;
  readonly tidy: readonly Tidy[];
  readonly steps: readonly Step[];
  readonly want?: Want;
  /** For two lists: only what changed in this column. */
  readonly column?: string;
  /** For two lists: `on` is the one that came first, and this the one that came after. */
  readonly against?: number;
  readonly file?: 'xlsx' | 'csv';
  readonly every?: true;
  readonly unread: readonly string[];
  /** What it takes a second file for. */
  readonly needs?: 'second';
}

const VERB =
  'remove|delete|take\\s+(?:out|away|off)|leave\\s+out|drop|exclude|get\\s+rid|clear|sort(?:ed)?|order(?:ed)?(?=\\s+(?:it|by|them|this))|arrange|rank|split|separate|break|divide|make|put|fix|correct|add|bring|keep|rename|call|change|replace|swap|fill|combine|merge|join|convert|turn|format|reformat|standardi[sz]e|normali[sz]e|clean|tidy|find|give|show|list|move|group|only|just|filter|capitali[sz]e|save|send|export|calculate|work\\s+out|multiply|insert|create|compare|tell|check|round|trim|strip|de-?dup\\w*';
const CUT = new RegExp(
  `(?:[;.!?](?=\\s)|,|\\band\\s+then\\b|\\bthen\\b|\\band\\s+also\\b|\\band\\b|\\balso\\b|\\n|:(?=\\s))\\s*(?:please\\s+|then\\s+|also\\s+)*(?=(?:${VERB})\\b|[\\p{L}\\s]{2,30}?\\s+to\\s+the\\s+(?:front|end|start|beginning|back)\\b)`,
  'giu',
);
const POLITE =
  /^\s*(?:(?:hey|hi|ok|okay|so|please|pls|plz|xo|kindly|now|also|and|then)[\s,]+)*(?:(?:can|could|would|will)\s+(?:you|we|i)\s+(?:please\s+)?(?:help\s+(?:me|us)\s+(?:to\s+)?)?|(?:i|we)(?:'d)?\s+(?:want|need|would\s+like|like|have)\s+(?:you\s+)?to\s+|let'?s\s+|help\s+(?:me|us)\s+(?:to\s+)?|please\s+)?/i;
const EVERY =
  /\b(?:every\s+(?:time|month|week|day|monday|tuesday|wednesday|thursday|friday)|each\s+(?:time|month|week|day)|from\s+now\s+on|always|automatically|whenever|monthly|weekly)\b/i;
/** Said to whoever does it, and nothing to be done. */
const NOTHING =
  /^(?:do\s+(?:this|it|that|the\s+same)(?:\s+(?:please|for\s+me|again))?|please|pls|thanks?|thank\s+you|cheers|asap|today|now|for\s+me|so\s+(?:that\s+)?(?:i|we)\s+can\b.*|so\s+it\b.*|to\s+(?:send|upload|import|print)\b.*|(?:and\s+)?(?:give|send|show)\s+(?:it|that|me\s+(?:it|the\s+(?:file|result|list)))(?:\s+(?:back|to\s+me|over))*|i\s+(?:will|'ll)\b.*|(?:it|this|that)\s+(?:is|looks)\b.*|i\s+(?:send|get|export)\s+this\s+file|i\s+(?:need|want)\s+an?\s+[\p{L}\s]+(?:list|file|table|sheet))[.!:]*$/iu;
const AGAIN =
  /^(?:(?:please|just|can\s+you)\s+)*(?:fix|sort|make|put|get|correct|do|change|clean)\s+(?:it|that|this|them|those|these|all\s+of\s+(?:it|them))(?:\s+(?:up|out|right|one|the\s+same|all\s+the\s+same|consistent|proper(?:ly)?|look\s+(?:right|the\s+same)|match|for\s+me|please))*[.!?]*$/i;

export function readJob(text: string, lists: readonly List[], o: { readonly today?: string } = {}): Job | undefined {
  if (lists.length === 0) return undefined;
  const whole = spaced(text.normalize('NFKC').replace(/[’‘]/g, "'").replace(/[“”]/g, '"'))
    .replace(/\b(have|has|had|is|are|was|were|do|does|did|wo|ca|could|should|would)nt\b/gi, "$1n't")
    .replace(/[?!.]+$/, '')
    .replace(POLITE, '');
  const every = EVERY.test(whole);
  // why it is wanted is no part of what is wanted
  const short = spaced(
    whole
      .replace(TABLE, ' ')
      .replace(/[\s,]+(?:so\s+(?:that\s+)?(?:i|we|it|they|my|our)\b|because\b|in\s+order\s+to\b|as\s+i\s+(?:need|have|want)\b).*$/i, ''),
  );
  const said = every ? spaced(short.replace(new RegExp(`(?<!\\b(?:for|per|by)\\s+)${EVERY.source}`, 'gi'), ' ')) : short;
  const cutUp = (t: string): string[] =>
    t
      .split(CUT)
      .map((p) => spaced((p ?? '').replace(/^[\s,:;.-]+|[\s,:;-]+$/g, '')).replace(POLITE, ''))
      .filter((p) => p.replace(/[^\p{L}\p{N}×*+=]/gu, '').length > 1);

  // "Mo, Kit and Ana each get their own sheet" is one wish, and so is what stands after "what do we need to bake:"
  const first = abstract(said, lists[0]!, columnsOf(lists[0]!));
  const names = first.m.filter((x) => x.k === 'v');
  const whole1 =
    names.length > 0 &&
    /\b(?:own|separate|different)\s+(?:sheets?|tabs?|files?|lists?)\b/i.test(said) &&
    /⟨v\d+⟩(?:[\s,]|and)*(?:each|all|both|get|gets|have|has|on|in|with)\b/.test(first.s);
  // a request about two lists says so in one of its parts, and what comes after it is done to what they give
  let parts = whole1 ? [said] : cutUp(said);
  let two: Two | undefined;
  if (lists.length > 1) {
    const t = twoIn(said, lists);
    if (t !== undefined && (t.is === 'compare' || t.steps[0]?.do === 'like')) [two, parts] = [t, []];
    else {
      for (const [i, p] of parts.entries()) {
        const x = parts.length === 1 ? t : twoIn(p, lists);
        if (x === undefined || x.is === 'compare') continue;
        two = x;
        parts = [...parts.slice(0, i), ...(x.rest !== undefined && x.rest !== '' ? [x.rest] : []), ...parts.slice(i + 1)];
        break;
      }
      if (two === undefined && t !== undefined) [two, parts] = [t, t.rest !== undefined && t.rest !== '' ? [t.rest] : []];
    }
    if (two?.is === 'compare') return { ...two, ...(every ? { every: true as const } : {}) };
  }

  const on = two?.on ?? 0;
  const l = lists[on]!;
  const own = columnsOf(l);
  const others = lists.filter((x) => x !== l).flatMap((x) => columnsOf(x));
  const steps: Step[] = [...(two?.steps ?? [])];
  const tidy: Tidy[] = [];
  const unread: string[] = [];
  let file: Job['file'];
  let looked = false;
  let head: readonly string[] = headAfter(l.head, steps, lists);
  let last: string | undefined;
  const read = (p: string, alone: boolean): Part | undefined =>
    partOf(p, { ...l, head }, head === l.head ? own : colsFor(own, head, others), last, o.today, alone);
  const colon = parts.length === 1 ? /^([^:]{3,80}):\s+(.{4,})$/.exec(parts[0]!) : null;
  if (colon !== null && read(colon[1]!, false) === undefined && read(colon[2]!, false) !== undefined) parts = [colon[2]!];
  // "species names: fix typos": what stands by itself before something to be done is what it is done to
  for (let i = 0; i + 1 < parts.length; i++) {
    const a = abstract(parts[i]!, { ...l, head }, own);
    if (a.m.some((x) => x.k === 'c') && /^(?:\s|⟨c\d+⟩|,|and|the|names?|columns?|fields?|dates?)+$/.test(a.s))
      parts.splice(i, 2, `${parts[i]!} ${parts[i + 1]!}`);
  }
  // "cost over 1000 only, biggest first": wishes with nothing but a comma between them
  parts = parts.flatMap((p) => {
    if (whole1) return [p];
    const bits = p.split(/\s*[,;]\s*/).filter((b) => b !== '');
    if (bits.length < 2 || bits.length > 6) return [p];
    const each = bits.map((b) => (NOTHING.test(b) ? ('nothing' as const) : read(b, false)));
    if (each.some((r) => r === undefined)) return [p];
    // "by due back, oldest at the top" is one order
    if (
      each.filter((r) => r !== 'nothing' && r!.steps?.some((x) => x.do === 'order') === true && !r!.steps!.some((x) => x.do === 'top'))
        .length > 1
    )
      return [p];
    const columns = each.every((r) => r === 'nothing' || (r!.steps ?? []).some((s) => s.do === 'only' || s.do === 'without'));
    return columns ? [p] : bits;
  });
  for (const p of parts) {
    // "fix that", "make them the same": said of what was just named
    if ((tidy.length > 0 || steps.length > 0) && AGAIN.test(p)) continue;
    const r = read(p, parts.length === 1);
    if (r === undefined) {
      if (!NOTHING.test(p) && !(two !== undefined && p === two.rest && notUsed(p, { ...l, head }, { steps }) === undefined)) unread.push(p);
      continue;
    }
    if (r.look === true) looked = true;
    if (r.file !== undefined) file = r.file;
    tidy.push(...(r.tidy ?? []));
    const no = notUsed(p, { ...l, head }, r);
    if (no !== undefined) unread.push(no);
    steps.push(...(r.steps ?? []));
    if (r.last !== undefined) last = r.last;
    head = headAfter(head, r.steps ?? [], lists);
  }
  if (steps.length === 0 && tidy.length === 0 && file === undefined && !looked) {
    if (lists.length < 2 && NEEDS_TWO.test(said)) return { is: 'compare', on: 0, tidy: [], steps: [], unread: [], needs: 'second' };
    return undefined;
  }
  return {
    is: looked && steps.length === 0 && tidy.length === 0 ? 'look' : 'work',
    on,
    tidy,
    steps,
    ...(file !== undefined ? { file } : {}),
    ...(every ? { every: true as const } : {}),
    unread,
  };
}
/** "Make it a table", "as a list", "just those please": how it is to come, which is how it comes anyway. */
const TABLE =
  /[,.;?!]?\s*(?:and\s+)?(?:please\s+)?(?:\b(?:make|put|show|give|send)\s+(?:it|that|this|them|those|me|us)\s+(?:(?:as|in|into)\s+)?(?:an?\s+|the\s+)(?:table|list|sheet)|\b(?:as|in)\s+an?\s+(?:separate\s+|new\s+)?(?:table|list)|\bjust\s+those|\bin\s+(?:a\s+)?table\s+form)(?:\s+(?:please|pls|for\s+me))?\s*$/i;
const NEEDS_TWO =
  /\b(?:these|the|my|both)\s+(?:two|three)\s+(?:lists?|files?|sheets?)\b|\bcompare\b.*\b(?:with|to|against)\b|\bthe\s+(?:other|second)\s+(?:list|file|sheet|one)\b/i;
const colsFor = (cols: readonly Col[], head: readonly string[], others: readonly Col[] = []): Col[] =>
  head.map((name, k) => ({
    ...(cols.find((c) => c.name === name) ?? others.find((c) => c.name === name) ?? { is: 'text' as const, filled: 0, distinct: 0 }),
    name,
    k,
  }));
function headAfter(head: readonly string[], steps: readonly Step[], lists: readonly List[] = []): readonly string[] {
  let h = [...head];
  for (const s of steps) {
    if (s.do === 'bring') h = [...h, ...s.columns.map((c) => c.to)];
    else if (s.do === 'like') h = s.columns.map((c) => c.to);
    else if (s.do === 'under')
      h = [...h, ...(lists.find((l) => l.key === s.list)?.head.filter((x) => !s.columns.some((c) => c.from === x)) ?? [])];
    if (s.do === 'rename') h = h.map((x) => (x === s.column ? s.to : x));
    else if (s.do === 'only') h = [...s.columns];
    else if (s.do === 'without') h = h.filter((x) => !s.columns.includes(x));
    else if (s.do === 'split') h = h.flatMap((x) => (x === s.column ? s.into : [x]));
    else if (s.do === 'join') h = [...h.filter((x) => !s.columns.includes(x)), s.to];
    else if (s.do === 'work_out' || s.do === 'blank') h = [...h, s.to];
    else if (s.do === 'sum_up') h = [...s.by, ...s.of.map((x) => x.to)];
  }
  return h;
}

// ---- two lists -------------------------------------------------------------------------------------------------------------------------

type Two = Job & { readonly rest?: string };
const TOGETHER =
  /\b(?:put|join|combine|merge|stack|append|bring|add|consolidate|collate|make)\b.*\b(?:together|in(?:to)?\s+(?:one|a\s+single)|one\s+(?:list|file|sheet|table)|both|these|them|two|three|lists|files|sheets|below|under(?:neath)?|to\s+the\s+(?:end|bottom))\b|\b(?:one|a\s+single)\s+(?:list|file|sheet|table)\b/i;
const ACROSS =
  /\b(?:over|across|from|in|of|for)\s+(?:both|the\s+two|all\s+(?:two|three|the|these)|these\s+(?:two|three))\s+(?:of\s+them|\p{L}+s)\b/iu;
const BESIDE = /\b(?:side\s+by\s+side|next\s+to\s+each\s+other|beside\s+each\s+other|in\s+one\s+row)\b/i;
const FETCH =
  /\b(?:add|bring|get|pull|look\s*up|lookup|vlookup|put|match|copy|insert|include|attach|show|fill\s+in|need|want)\b|\bwho(?:'s|\s+is)\b|\bwhat(?:'s|\s+is)\b/i;
const LIKE =
  /\b(?:like|same\s+(?:format|layout|shape|columns|structure|headings|order)\s+as|in(?:to)?\s+the\s+(?:format|layout|shape|structure|template|columns)\b|match(?:es)?\s+the\s+(?:template|format|layout|columns|second|first)|fits?\s+(?:the|into)|template|the\s+way\s+(?:the|it)|format\s+of|layout\s+of|arranged\s+as|\bfill(?:\s+(?:in|out|up))?\s+(?:the\s+|this\s+|our\s+|my\s+)?(?:[\p{L}]+\s+){0,3}(?:form|template)\b|match(?:es)?\s+(?:the\s+)?(?:[\p{L}]+\s+){0,3}(?:form|template|format|layout)\b|(?:to|into|in)\s+(?:the\s+|a\s+|our\s+)?[\p{L}\s]{0,30}\b(?:format|template|layout|shape))\b/iu;
function twoIn(said: string, lists: readonly List[]): Two | undefined {
  const base = { tidy: [], steps: [], unread: [] };
  const other = (i: number) => (i === 0 ? 1 : 0);
  const [older, newer] = inTime(lists);

  // in the shape of another file
  if (LIKE.test(said) && !/\blooks?\s+like\s+(?:there|it)\b/i.test(said)) {
    const m = LIKE.exec(said)!;
    const byName = lists.findIndex((l) => /\b(?:template|format|form|example|sample|import|layout)\b/i.test(l.file) && l.rows.length <= 10);
    const like = listIn(said.slice(m.index), lists) ?? (byName >= 0 ? byName : lists[1]!.rows.length <= lists[0]!.rows.length ? 1 : 0);
    const before = listIn(said.slice(0, m.index), lists);
    const on = before !== undefined && before !== like ? before : other(like);
    const c = likeColumns(lists[like]!, lists[on]!);
    if (c.columns.some((x) => x.from !== undefined))
      return { ...base, is: 'work', on, steps: [{ do: 'like', list: lists[like]!.key, columns: c.columns }], rest: '' };
  }
  const compare = (want: Want, column?: string): Two => ({
    ...base,
    is: 'compare',
    on: older,
    against: newer,
    want,
    ...(column !== undefined ? { column } : {}),
  });
  const notIn = (gone: number): Two => compare(gone === older ? 'only_b' : 'only_a');

  // "in October but not in November", "missing from the second list"
  const no =
    /^(.*?)\b(?:but\s+)?(?:(?:is|are|was|were)\s+)?(?:not|n't|missing|isn't|aren't|absent|gone|dropped)\s+(?:in|on|from|there\s+in)\s+(.+)$/i.exec(
      said,
    ) ??
    /^(.*?)(?:n't)\s+(?:in|on)\s+(.+)$/i.exec(said) ??
    /^(.*?)\bbut\s+not\s+(?:in\s+|on\s+|from\s+)?(.+)$/i.exec(said);
  if (no !== null) {
    const out = listIn(no[2]!, lists);
    const inn = listIn(no[1]!, lists);
    if (out !== undefined || inn !== undefined) return notIn(out ?? other(inn!));
  }
  // "delete the ones that are in the collected file"
  const inThat = DROPS.test(said)
    ? /\b(?:that|who|which|already|also)\s+(?:(?:are|is|were|was|appear|already|also)\s+)*(?:in|on)\s+(.+)$/i.exec(said)
    : null;
  if (inThat !== null) {
    const i = listIn(inThat[1]!, lists);
    if (i !== undefined) return notIn(i);
  }
  // "which jobs have no papers yet": there is another list of those
  const lacks =
    /(?:\bno\b|\bwithout\b|n't|\bnot\b|\bmissing\b|\blacking\b)\s+(?:(?:got|have|had|been|received|yet|sent|given)\s+)*(?:an?\s+|any\s+|their\s+)?([\p{L}]{3,})/iu.exec(
      said,
    );
  if (lacks !== null) {
    const i = lists.findIndex((x) => stemsOf(x.name).some((w) => w.length > 2 && stemsOf(lacks[1]!).includes(w)));
    if (i >= 0 && !DROPS.test(said)) return notIn(i);
  }
  // "who came last year too"
  if (
    /\b(?:too|as\s+well|also|again)\b/i.test(said) &&
    /^(?:who|which|what|everyone|everybody|those|people)\b/i.test(said) &&
    listIn(said, lists) !== undefined
  )
    return compare('both');
  if (
    /\b(?:in|on)\s+both\b|\bboth\s+(?:lists|files|sheets)\b|\bin\s+common\b|\boverlap\w*\b/i.test(said) &&
    !TOGETHER.test(said.replace(/\bboth\b/gi, ' ')) &&
    !ACROSS_ADDS.test(said)
  )
    return compare('both');
  if (/\b(?:left|gone)\b.*\b(?:joined|new|started)\b|\b(?:joined|new|started)\b.*\b(?:left|gone)\b/i.test(said) && !DROPS.test(said))
    return compare('all');
  if (
    /\bwho\s+(?:left|has\s+left|quit)\b|\b(?:gone|disappeared|no\s+longer|dropped\s+out)\b|\b(?:is|are|has|have|was|were)\s+(?:missing|dropped|removed|left)\b/i.test(
      said,
    ) &&
    !DROPS.test(said)
  )
    return compare('only_a');
  if (
    /\bwho\s+(?:joined|started)\b|\b(?:is|are|'s|anything|anyone|anybody|what|who|which|everything|everyone)\s+(?:\p{L}+\s+)?new\b|\bnew\s+(?:ones|people|since|in|this)\b|\bjoined\s+since\b/iu.test(
      said,
    )
  )
    return compare('only_b');
  const only = /\bonly\s+(?:in|on)\s+(.+)$/i.exec(said);
  if (only !== null) {
    const i = listIn(only[1]!, lists);
    if (i !== undefined) return notIn(other(i));
  }
  if (
    /\bcompar\w*|\bdifferen(?:ce|ces|t)\b|\bdiffer\b|\bchang(?:ed|es)\b|\bwhat(?:'s|\s+is|\s+has)?\s+changed\b|\bspot\s+the\b|\bmoved\b|\bupdated\b/i.test(
      said,
    ) &&
    !/\bchange\s+the\b|\bdifferent\s+(?:sheets?|tabs?|ways?|format)\b/i.test(said)
  ) {
    // "who changed teams", "whose condition got changed": in that column alone
    const l = lists[older]!;
    const a = abstract(said, l, columnsOf(l));
    const key = keysOf(l, lists[newer]!)[0]?.a;
    const col = a.m.flatMap((x) => (x.k === 'c' || x.k === 'p' ? x.columns : [])).find((c) => c !== key);
    return col !== undefined && /\bchang|\bmoved|\bupdated|\bdiffer/i.test(said) ? compare('changed', col) : compare('all');
  }

  // columns of one that the other has not got
  if (FETCH.test(said) && !/\btogether\b|\binto\s+one\b|\bone\s+list\b/i.test(said) && !BESIDE.test(said) && !ACROSS.test(said)) {
    const to =
      /(?<!\bnext\s)\b(?:to|into|in|on(?:to)?|against)\s+(?:the\s+|my\s+|our\s+|this\s+|every\s+|each\s+)?((?!(?:fill|get|add|find|see|know|work|look|bring|put|make|have|do)\b)[\p{L}\d][\p{L}\d\s]*?)(?:\s+(?:list|file|sheet|one|table))?\s*(?:$|[?.,])/iu.exec(
        said,
      );
    const from = /\bfrom\s+(?:the\s+|my\s+|our\s+|this\s+)?(.+?)(?:\s+(?:to|into|in)\s+.+)?$/i.exec(said);
    const src = from !== null ? listIn(from[1]!, lists) : undefined;
    const dst = to !== null ? listIn(to[1]!, lists) : undefined;
    const tries: readonly (readonly [number, number])[] =
      src !== undefined && src !== dst
        ? [[dst ?? other(src), src]]
        : dst !== undefined
          ? [[dst, other(dst)]]
          : [
              [0, 1],
              [1, 0],
            ];
    for (const [on, by] of tries) {
      const [here, there] = [lists[on]!, lists[by]!];
      const key = keysOf(here, there, { there: true })[0];
      if (key === undefined) continue;
      const a = abstract(said, there, columnsOf(there));
      const said2 = [...new Set(a.m.flatMap((x) => (x.k === 'c' || x.k === 'p' ? x.columns : [])))].filter((c) => c !== key.b);
      // what this list has as well is meant only where the other one is named beside it: "the 2025 girth next to this year's"
      const has = new Set(alignLists(here, there).map.map((m) => m.from));
      const named = src !== undefined || /\b(?:next\s+to|beside|alongside|as\s+well|too)\b/i.test(said) || listIn(said, lists) === by;
      const some = said2.filter(
        (c) => !has.has(c) || (named && !here.head.some((h) => fold(h) === fold(c) && src === undefined && listIn(said, lists) !== by)),
      );
      // "match the rates to the staff": all that list says of them
      const phrase = said.slice(0, Math.min(to?.index ?? 1e9, from?.index ?? 1e9));
      const every =
        stemsOf(there.name).some((w) => w.length > 2 && stemsOf(phrase).includes(w)) &&
        /\b(?:match|add|bring|pull|get|include|attach|put)\b/i.test(said);
      const want = some.length > 0 ? some : every ? there.head.filter((h) => h !== key.b) : [];
      if (want.length === 0) continue;
      const next = /\b(?:next\s+to|beside|after|behind)\s+(.+)$/i.exec(said);
      const beside =
        next === null || want.length !== 1
          ? undefined
          : abstract(next[1]!, here, columnsOf(here)).m.flatMap((x) => (x.k === 'c' || x.k === 'p' ? x.columns : []))[0];
      const to2 = (c: string) => (here.head.some((h) => fold(h) === fold(c)) ? `${c} (${there.name})` : c);
      return {
        ...base,
        is: 'work',
        on,
        steps: [
          { do: 'bring', list: there.key, here: key.a, there: key.b, columns: want.map((c) => ({ from: c, to: to2(c) })) },
          ...(beside !== undefined ? [{ do: 'place' as const, column: to2(want[0]!), at: 'after' as const, of: beside }] : []),
        ],
        rest: '',
      };
    }
  }
  if (BESIDE.test(said)) {
    const [a, b] = [lists[older]!, lists[newer]!];
    const key = keysOf(a, b)[0];
    if (key !== undefined) {
      const more = b.head.filter((h) => h !== key.b);
      return {
        ...base,
        is: 'work',
        on: older,
        steps: [
          {
            do: 'bring',
            list: b.key,
            here: key.a,
            there: key.b,
            columns: more.map((c) => ({ from: c, to: `${c} (${b.name})` })),
            all: true,
          },
        ],
        rest: '',
      };
    }
  }
  if (!TOGETHER.test(said) && ACROSS.test(said) && ACROSS_ADDS.test(said))
    return {
      ...base,
      is: 'work',
      on: 0,
      steps: lists.slice(1).map((l) => ({ do: 'under' as const, list: l.key, columns: alignLists(lists[0]!, l).map })),
      rest: `${/\b(?:totals?|sum|count|average|how\s+many|how\s+much|clean|tidy|duplicat\w*|sort)\b/i.test(said) ? '' : 'total '}${spaced(said.replace(ACROSS, ' '))}`,
    };
  if (TOGETHER.test(said) || EITHER.test(said)) {
    const cut = (TOGETHER.exec(said) ?? EITHER.exec(said))!;
    const steps: Step[] = [];
    const first = lists[0]!;
    // lists of the same things go below each other; one that says more about the same rows goes beside
    for (const l of lists.slice(1)) {
      const { map } = alignLists(first, l);
      const key = keysOf(first, l, { there: true })[0];
      const below = map.length >= Math.max(2, l.head.length * 0.5) || key === undefined;
      if (below) steps.push({ do: 'under', list: l.key, columns: map });
      else {
        const more = l.head.filter((h) => h !== key.b && !map.some((m) => m.from === h));
        steps.push({
          do: 'bring',
          list: l.key,
          here: key.a,
          there: key.b,
          columns: more.map((c) => ({ from: c, to: first.head.some((h) => fold(h) === fold(c)) ? `${c} (${l.name})` : c })),
        });
      }
    }
    const rest = said
      .slice(cut.index + cut[0].length)
      .replace(
        /^\s*(?:(?:the|two|three|both|lists?|files?|sheets?|into|one|a|single|by|on|using|of|from|with|all|them|same)\b[\s,.]*)+/i,
        '',
      )
      .trim();
    // "each only once" is part of putting them together
    const once =
      /\b(?:only\s+)?once\b|\bno\s+(?:repeats?|doubles|duplicates)\b|\bwithout\s+(?:repeats?|doubles|duplicates|repeating)\b/i.test(said) &&
      !/\bmore\s+than\s+once\b/i.test(said);
    return { ...base, is: 'work', on: 0, steps, rest: once ? spaced(`remove duplicates`) : rest };
  }
  return undefined;
}
const EITHER = /\b(?:in\s+)?either\s+(?:file|list|sheet|one)\b/i;
const DROPS = /^\s*(?:remove|delete|take\s+out|drop|exclude|leave\s+out)\b/i;
const ACROSS_ADDS = /\b(?:totals?|sum|count|average|how\s+many|how\s+much|clean|tidy|duplicat\w*|sort|per|each|every|by)\b/i;

/** Words that are part of asking and name nothing. */
const ASKING = new Set(
  'the a an and or of in on to for from with by as at is are was were be it its that this these those them they their there my our your me us i we you all any every each some one two both only just please can could would will want need like have has had do does did done make get put give show find list keep remove delete take out off drop leave sort order arrange split separate change turn convert add bring column columns row rows line lines cell cells sheet sheets file files table tab tabs excel csv spreadsheet workbook data name names called call new same way format formats look looks right wrong clean tidy fix up down into than more less who which what where when how many much not no without everybody everyone anybody anyone people person thing things so then also first last top bottom front end start beginning before after next other second between per total sum number numbers count average again twice duplicate duplicates double doubles neat mess messy different ways spelled spelling written style letters capital capitals case lower upper small over under above below least most equal exactly long short whole entire full empty blank missing filled fill date dates day days month year time wise side together combined single own standard consistent proper properly value values word words text here now give send back asap thanks thank save export download upload import use using based list lists copy item items entry entries record records ones heading headings header headers title titles still yet already ever per cent percent plus minus times divided multiply multiplied x work calculate oldest newest latest biggest largest highest lowest smallest cheapest expensive alphabetical alphabetically descending ascending order ordered sorted digits digit should must be been being got really very bit little lot lots about maybe else too well good nice easily easy see check anything something everything nothing strange odd off mistakes mistake errors error problems problem whatever if because since until while our ours yours mine his her him she he com okay ok yes hi hello hey surname tabs separately individual paper version'.split(
    ' ',
  ),
);
/** What was said in a part and nothing came of: a column, a value or a number of the list that no step has in it. */
function notUsed(p: string, l: List, r: Part): string | undefined {
  if (r.look === true) return undefined;
  const say = JSON.stringify([r.steps ?? [], r.tidy ?? []]);
  const has = (x: string) => say.includes(JSON.stringify(x));
  const cols = columnsOf(l);
  const a = abstract(p, l, cols);
  const dates = say.includes('"date_') || say.includes('"days"');
  const all = r.tidy?.some((t) => t.about === undefined) === true;
  const whole =
    (r.steps ?? []).length > 0 &&
    (r.steps ?? []).every((s) => s.do === 'keep' || s.do === 'leave') &&
    /\b(?:with|including|plus)\b/.test(a.s);
  const left = a.m.flatMap((x, i): string[] => {
    const raw = a.raw[i]!;
    // a column nothing leaves out is there anyway, and one that names the rows is no wish
    if (
      x.k === 'c' &&
      (whole ||
        x.columns.every((c) => cols.find((y) => y.name === c)?.is === 'id' && stemsOf(l.name).some((w) => raw.toLowerCase().startsWith(w))))
    )
      return [];
    // "events in November": the plural names the rows
    if (x.k === 'c' && /s$/i.test(raw) && (r.steps ?? []).every((y) => y.do === 'keep' || y.do === 'leave')) return [];
    if (x.k === 'c') return x.columns.some(has) || all || /^(?:names?|dates?|numbers?)$/i.test(raw) ? [] : [raw];
    if (x.k === 'v') return x.values.some(has) || has(x.column) ? [] : [raw];
    if (x.k === 'f') return has(x.column) ? [] : [raw];
    if (x.k === 'd') return dates ? [] : [raw];
    if (x.k === 'n')
      return x.n < 10 || say.includes(String(x.n)) || (x.pct === true && say.includes(String(x.n / 100))) || dates || /"phones"/.test(say)
        ? []
        : [raw];
    return [];
  });
  // "on the 7th", and nothing was done with a day
  if (!dates) left.push(...(p.match(/\b\d{1,2}(?:st|nd|rd|th)\b/gi) ?? []));
  // a word of the list's own cells that is in no step: "the special ones", where no column sorts by it
  const rest = a.s.replace(/⟨\w+⟩/g, ' ').match(/[\p{L}]{4,}/gu) ?? [];
  const words = new Set(l.rows.slice(0, 2000).flatMap((x) => x.cells.filter((c) => c.length < 60).flatMap((c) => fold(c).split(' '))));
  if (!all && r.tidy === undefined) left.push(...rest.filter((w) => !ASKING.has(w) && words.has(w) && !say.toLowerCase().includes(w)));
  return left.length === 0 ? undefined : [...new Set(left)].join(', ');
}
