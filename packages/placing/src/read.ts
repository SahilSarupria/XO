/**
 * ADR 0149 — "make next week's rota, two on each shift, Asha not on Monday": what is to be planned, for whom, when, and under which rules.
 * Read by its words and held against the lists that are here. A request that plans nothing is none of these, and is left to the rest of XO.
 */
import { columnFacts, emailColumn, type ColumnFact, type Dataset, type PlanWorkspace } from '@xo/understanding';
import { personColumn, readWant, stem, stemsOf, GLUE, DOING, type Cond } from '@xo/ways';
import { cellFree, freeColumns, partName, type FreeColumn } from './free.js';
import { dayNo, isoOf, weekday, weekOf, type Rule } from './model.js';
import { BIG, cap, GROUPS, kindIn, MAKE, MANY_GROUPS, PEOPLE, ROTA } from './kind.js';
import { readRules, type RuleContext } from './rules.js';
import { daysOf, nameId, type Need, type Part, type PlanKind, type PlanSpec, type Side } from './spec.js';
import { count, DAY_NAMES, DAY_RE, dayOf, hoursIn, NUM_RE, oneDay, spanIn, weekdaysIn, type Span } from './when.js';
import { AND, rowRe, TYPED, typedNames } from './typed.js';
import { Columns, Names, Said, Sorts, type Named } from './words.js';

export interface ReadPlan {
  readonly spec: PlanSpec;
  /** Lists it could be, where the words do not say. */
  readonly lists?: readonly string[];
  /** What XO took for granted, by the part of the plan it is. */
  readonly guessed: readonly ('need' | 'when' | 'days' | 'who' | 'parts' | 'size' | 'times')[];
  /** People who were named and are on no list here. */
  readonly unknown: readonly string[];
  /** A name more than one of them has. */
  readonly twice: readonly string[];
  /** Said, and used for nothing. */
  readonly doubts: readonly string[];
}
export interface ReadPlanOptions {
  readonly today: string;
  /** The list, where a person chose it. */
  readonly about?: string;
}
const SORTED_BY =
  /\b(?:roles?|teams?|departments?|dept|gender|sex|levels?|company|compan(?:y|ies)|class|year|skills?|experience|position|office|site|country|language|organi[sz]ation|employer|function|unit|division|age\s+group)\b/i;
const NUMW: Readonly<Record<string, number>> = { twos: 2, pairs: 2, threes: 3, fours: 4, fives: 5, sixes: 6, pair: 2 };
const single = (w: string): string => {
  const t = w.toLowerCase().replace(/\s+/g, ' ');
  if (/^(?:twos|threes|fours|fives|sixes|batches|classes|buses|coaches)$/.test(t))
    return { batches: 'Batch', classes: 'Class', buses: 'Bus', coaches: 'Coach' }[t] ?? 'Group';
  return cap(/^break/.test(t) ? 'Room' : /(?:s|x|ch|sh)es$/.test(t) && t !== 'houses' ? t.slice(0, -2) : t.replace(/([^s])s$/, '$1'));
};

interface ListSeen {
  readonly d: Dataset;
  readonly facts: readonly ColumnFact[];
  readonly names: readonly Named[];
  readonly rows: number;
  /** How much its rows are somebody. */
  readonly people: number;
  readonly free: readonly FreeColumn[];
}
const valuesOf = (d: Dataset, key: string | undefined): readonly string[] =>
  key === undefined ? [] : (d.values[key] ?? []).map((v) => v.value);
/** What a row of this list is called: a first and a last name in two columns are one name. */
export function callsBy(facts: readonly ColumnFact[]): (values: Readonly<Record<string, string>>) => string {
  const [a, b] = [
    facts.find((f) => /^(?:first|given|fore)[\s_-]*names?$/i.test(f.header.trim())),
    facts.find((f) => /^(?:last|family|sur)[\s_-]*names?$/i.test(f.header.trim())),
  ];
  const said = personColumn(facts);
  const own = facts.find((f) => f.header === said);
  // a job is called by its own number, and not by the area it shares with six others
  const only = (f: ColumnFact) => f.distinct >= 0.95 && f.filled >= 0.95 && f.date < 0.5 && f.email < 0.5 && f.dominant !== 'number';
  const one = own !== undefined && own.distinct < 0.7 ? (facts.find(only) ?? own).header : said;
  return (v) =>
    (a !== undefined && b !== undefined ? squeeze(`${v[a.header] ?? ''} ${v[b.header] ?? ''}`) : '') ||
    (one === undefined ? '' : (v[one] ?? '').trim());
}
/** What a list looks like to a plan: who is on it, and what it says of when they can. */
export function seeList(d: Dataset, today: string): ListSeen {
  const facts = columnFacts(d);
  const label = personColumn(facts);
  const long = Math.max(0, ...facts.map((f) => d.values[f.key]?.length ?? 0));
  const rows = Array.from({ length: Math.min(600, long) }, (_x, i) =>
    Object.fromEntries(facts.map((f) => [f.header, d.values[f.key]?.[i]?.value ?? ''])),
  );
  const calls = callsBy(facts);
  const labels = rows.map(calls);
  const free = freeColumns(facts, rows, today);
  const people =
    (emailColumn(facts) !== undefined ? 3 : 0) +
    (PEOPLE.test(d.label.replace(/[_.-]+/g, ' ')) ? 4 : 0) +
    (facts.some((f) =>
      /\b(?:first\s*name|last\s*name|surname|full\s*name|employee|member|student|guest|volunteer|person|staff|player)\b/i.test(f.header),
    )
      ? 3
      : 0) +
    (/^(?:name|names)$/i.test(label ?? '') ? 1 : 0) +
    (free.length > 0 ? 5 : 0) +
    (labels.filter((x) => /^\p{Lu}[\p{L}'’.-]+(?:\s+\p{Lu}[\p{L}'’.-]*){1,2}$/u.test(x.trim())).length > labels.length * 0.7 ? 3 : 0);
  return {
    d,
    facts,
    names: [
      ...new Map(labels.filter((x) => x.trim() !== '').map((x) => [x.trim().toLowerCase(), { id: x.trim(), label: x.trim() }])).values(),
    ],
    rows: long,
    people,
    free,
  };
}

/** Names one after another, said where a plan says whom it is for: "for Ben and Cleo", "Ben, Cleo and Dev take turns", "split Ana, Bo and Cy". */
function rowOfNames(text: string, seen: readonly ListSeen[]): ReturnType<typeof sideIn> {
  const BEFORE =
    '(?:^\\W*(?:please\\s+)?|\\b(?:for|from|between|among|amongst|with|of|let|have|get|split|pair(?:\\s+up)?|seat|put|divide|rotate|group|mix|only)\\s+)';
  const AFTER =
    '(?=\\s+(?:(?:will|should|are\\s+going\\s+to|have\\s+to|must|to|can|each|all)\\s+)*(?:tak(?:e|es|ing)\\s|rotat|shar(?:e|ing)|alternat|in\\s+turn))';
  const END =
    '(?=\\s*(?:$|[,.;:?!]|\\b(?:into|in|at|on|to|for|every|each|over|across|next|this|until|by|so|with|from|take|during|starting|as|and\\s+(?:make|give|keep))\\b))';
  for (const s of [...seen].sort((a, b) => b.people - a.people)) {
    const n = new Names(s.names);
    const all = rowRe(n.re);
    const m = new RegExp(`${BEFORE}(${all})${END}|(${all})${AFTER}|:\\s*(${all})(?=\\s*[.!]?\\s*$)`, 'iu').exec(text);
    const row = m?.[1] ?? m?.[2] ?? m?.[3];
    const ids = row === undefined ? [] : n.ids(row);
    // "keep Asha and Ben apart", "with Asha and Ben off": said of two of them in a rule
    const rest = m === null ? '' : text.slice(m.index + m[0].length, m.index + m[0].length + 30);
    if (
      m !== null &&
      ids.length >= 2 &&
      !/^\s*(?:apart|together|off|away|(?:on|in|at|into)\s+(?:different|separate|opposite|the\s+same)|never|not)\b/i.test(rest)
    )
      return { side: { about: s.d.id, where: [], only: ids }, list: s, unused: [], sure: true, said: row! };
  }
  const t = typedNames(text);
  const around = t === undefined ? undefined : [text.slice(0, text.indexOf(t.said)), text.slice(text.indexOf(t.said) + t.said.length)];
  if (
    around !== undefined &&
    !new RegExp(`${BEFORE}$`, 'iu').test(around[0]!) &&
    !new RegExp(`^${AFTER}`, 'iu').test(around[1]!) &&
    !/^\W*(?:\p{L}+\s+)?$/u.test(around[0]!)
  )
    return undefined;
  if (t === undefined || seen.some((s) => new Names(s.names).ids(t.said).length >= 2)) return undefined;
  if (
    t.names.length === 2 &&
    /^\s*(?:(?:must|should|to|be|sit)\s+)*(?:(?:in|on|at|into)\s+(?:different|separate|opposite|the\s+same)|apart|together)\b/i.test(
      around![1]!,
    )
  )
    return undefined;
  return { side: { where: [], names: t.names }, unused: [], sure: true, said: t.said };
}
const squeeze = (s: string): string => s.replace(/\s+/g, ' ').trim();
const HEAD_END =
  /[;.]\s|\s+(?:with(?!\s+(?:each|every|all|the|our|my|everyone))|but|so\s+that|where|nobody|no\s+one|no\s+more|not\s+more|at\s+most|max(?:imum)?|keep(?:ing)?|make\s+sure|and\s+keep|and\s+put|without)\b|,\s/i;

const SAME_PEOPLE = [
  'child children childr kid pupil student learner class scholar',
  'staff team employee colleague crew worker people volunteer helper member',
  'guest delegate attendee participant visitor invitee',
  'customer client account',
  'player squad team athlete',
].map((g) => g.split(' ').map(stem));
/** Whom or what the words mean: a list, some of its rows, or people by name. */
function sideIn(
  phrase: string,
  seen: readonly ListSeen[],
  ws: PlanWorkspace,
  o: { readonly people: boolean; readonly today: string; readonly about?: string; readonly all?: string },
): { side: Side; list?: ListSeen; lists?: readonly string[]; unused: readonly string[]; sure: boolean; said?: string } | undefined {
  // people by name come before any list as a whole
  const byName = seen
    .map((s) => ({ s, ids: new Names(s.names).ids(phrase) }))
    .filter((x) => x.ids.length >= 2)
    .sort((a, b) => b.ids.length - a.ids.length || b.s.people - a.s.people)[0];
  const typed = typedNames(phrase);
  if (o.about === undefined && byName !== undefined && (typed === undefined || byName.ids.length >= typed.names.length))
    return { side: { about: byName.s.d.id, where: [], only: byName.ids }, list: byName.s, unused: [], sure: true };
  if (o.about === undefined && typed !== undefined) return { side: { where: [], names: typed.names }, unused: [], sure: true };
  const pool = o.about !== undefined ? seen.filter((s) => s.d.id === o.about) : seen;
  if (pool.length === 0) return undefined;
  const r = readWant(`list ${phrase}`, { ...ws, datasets: pool.map((s) => s.d) }, 'UTC', o.today);
  const by = (id: string) => pool.find((s) => s.d.id === id)!;
  const words = stemsOf(phrase).filter((w) => !GLUE.has(w));
  const label = (s: ListSeen) => stemsOf(s.d.label.replace(/\.[a-z]+$/i, '')).some((w) => w.length > 2 && words.includes(w));
  const whole = stemsOf(o.all ?? phrase).filter((w) => !GLUE.has(w));
  const near = (a: string, b: string) =>
    a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 4);
  const heads = (s: ListSeen) => s.facts.filter((f) => stemsOf(f.header).every((w) => whole.some((x) => near(x, w)))).length;
  // "the children" of a list of pupils: another word for the same people
  const alike = SAME_PEOPLE.filter((g) => g.some((x) => words.includes(x)));
  const other = pool.filter((s) => s.people >= 3 && !label(s) && alike.some((g) => stemsOf(s.d.label).some((x) => g.includes(x))));
  if (
    r.want !== undefined &&
    (o.about !== undefined || label(by(r.want.about)) || r.want.where.length > 0) &&
    (!o.people || by(r.want.about).people >= 3 || label(by(r.want.about))) &&
    (other.length === 0 || label(by(r.want.about)))
  )
    return {
      side: {
        about: r.want.about,
        where: r.want.where.filter(
          (x) =>
            !by(r.want!.about).free.some((f) => f.column === x.column) && !(o.people && x.column === personColumn(by(r.want!.about).facts)),
        ),
      },
      list: by(r.want.about),
      unused: r.unused,
      sure: true,
    };
  if (o.about !== undefined) return { side: { about: o.about, where: [] }, list: pool[0]!, unused: r.unused, sure: true };
  if (other.length === 1) {
    const s = other[0]!;
    const c = readWant(`list ${s.d.label.replace(/\.[a-z]+$/i, '')} ${phrase}`, { ...ws, datasets: [s.d] }, 'UTC', o.today).want;
    return {
      side: { about: s.d.id, where: c?.where.filter((x) => !s.free.some((f) => f.column === x.column)) ?? [] },
      list: s,
      unused: r.unused,
      sure: true,
    };
  }
  // "everyone", "the team", or nobody named: the list whose rows are people
  const ranked = pool.filter((s) => s.people >= 3).sort((a, b) => heads(b) - heads(a) || b.people - a.people || a.rows - b.rows);
  if (ranked.length === 0 && o.people && pool.length === 1)
    return { side: { about: pool[0]!.d.id, where: [] }, list: pool[0]!, unused: r.unused, sure: false };
  if (ranked.length > 0 && (o.people || PEOPLE.test(phrase))) {
    const first = ranked[0]!;
    const like = ranked.filter((s) => s.people >= first.people - 2 && heads(s) === heads(first));
    return {
      side: { about: first.d.id, where: [] },
      list: first,
      ...(like.length > 1 ? { lists: ranked.map((s) => s.d.id) } : {}),
      unused: r.unused,
      sure: false,
    };
  }
  return undefined;
}

const TASK =
  "(?!(?:mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|swap|rotat|chang|every|each|one|two|three|next|with|and|nobody|no|at|max|early|late|morning|evening|afternoon|night)\\b)\\p{Ll}[\\p{L}'-]*(?:\\s+\\p{Ll}[\\p{L}'-]*){0,2}";
/** "dishes, bins, vacuuming": things to be done, one after another. */
const TASKS = new RegExp(
  `(?::|\\btasks?\\b|\\bchores?\\b|\\bjobs?\\b)\\s*(?:are|:)?\\s*(${TASK}(?:\\s*(?:,|and|&)+\\s*${TASK}){1,7})(?=\\s*(?:[,.;]|$|\\bevery\\b|\\beach\\b))`,
  'u',
);
const isTasks = (x: RegExpExecArray, text: string): boolean =>
  /^:|\bs:/.test(x[0]) || text.includes(':')
    ? x[1]!.split(/\s*(?:,|\band\b|&)+\s*/).length >= 2 &&
      /\b(?:rota|roster|swap|rotat|chang|every\s+week|weekly|each\s+week|turns?)/i.test(text)
    : false;

export function readPlan(text: string, ws: PlanWorkspace, o: ReadPlanOptions): ReadPlan | undefined {
  const all = squeeze(
    text
      .normalize('NFKC')
      .replace(/[’]/g, "'")
      .replace(/\b(who|what|there)'s\b/gi, '$1 is')
      .replace(/\blet's\b/gi, 'let us'),
  );
  // "… no, just make three groups": what somebody takes back while speaking is not meant
  const back =
    /^.{8,}?(?:[.…,;-]+\s*|\s)(?:no|wait|actually|sorry|scrap\s+that|forget\s+that|on\s+second\s+thoughts?)[,.…\s]+(?:wait[,\s]+|actually[,\s]+)?(?:just\s+|rather\s+|instead\s+|better\s+)?(?=(?:make|split|put|do|plan|seat|give|share|divide|let|draw|build|create)\b)/i.exec(
      all,
    );
  const meant = back === null ? all : all.slice(back[0].length);
  // "every evening, four each night" is one evening
  const plain =
    /\bevenings?\b/i.test(meant) && !/\bevenings?\s*(?:,|and|or|&)+\s*nights?\b|\bnights?\s*(?:,|and|or|&)+\s*evenings?\b/i.test(meant)
      ? meant.replace(/\b(each|every|per|a)\s+night\b/gi, '$1 evening')
      : meant;
  const read = plain.length > 800 ? undefined : kindIn(plain);
  if (read === undefined) return undefined;
  const seen = ws.datasets.slice(0, 40).map((d) => seeList(d, o.today));
  // "share the cleaning between Tom and Sue every week": nothing on a list is shared out, they take turns
  const kind0 =
    read === 'share' &&
    /\b(?:each|every|per)\s+(?:day|week|month|morning|evening|weekend)\b|\b(?:daily|weekly|monthly)\b/i.test(plain) &&
    !seen.some((s) => stemsOf(s.d.label).some((x) => x.length > 2 && s.people < 3 && stemsOf(plain).includes(x)))
      ? 'turns'
      : // "one a week": it is somebody's turn, whatever it is called
        read === 'shifts' &&
          (/\b(?:one|an?)\s+(?:whole\s+)?(?:week|month|weekend)\s+each\b/i.test(plain) ||
            new RegExp(
              `(?<!\\b(?:than|most|least|to|max|maximum|of)\\s)\\b(?:${NUM_RE}|\\d)\\s+(?:different\\s+)?(?:(?:person|people|of\\s+(?:them|us)|names?)\\s+)?(?:a|per|each|every)\\s+(?:week|month)\\b`,
              'i',
            ).test(plain))
        ? 'turns'
        : read;
  // "split the jobs between us: shopping, laundry, cooking. Change every week"
  const chores = kind0 === 'turns' || kind0 === 'shifts' ? TASKS.exec(plain) : null;
  const kind = chores !== null && isTasks(chores, plain) ? 'shifts' : kind0;
  const guessed: ReadPlan['guessed'][number][] = [];
  const doubts: string[] = [];
  // "Wednesday 6 to Sunday 10 January": the days of the week are only said along with the dates
  const MON = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\p{L}*';
  const w = new Said(
    plain.replace(
      new RegExp(
        `\\b${DAY_RE},?\\s+(?:the\\s+)?(?=\\d{1,2}(?:st|nd|rd|th)?\\s*(?:(?:of\\s+)?${MON}|(?:-|–|to|until|and)\\s*(?:${DAY_RE},?\\s+)?(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}))`,
        'giu',
      ),
      '',
    ),
  );
  w.take(
    /^(?:(?:hi|hey|hello|ok|okay|so|and|now|xo|please|pls|(?:can|could|would|will)\s+you|i(?:'d|\s+would)\s+like(?:\s+you)?\s+to|(?:i|we)\s+(?:want|need)\s+(?:you\s+)?to|help\s+me(?:\s+to)?|let's)[\s,]+)+/i,
  );
  w.text = w.text.replace(/^\s*,\s*/, '');

  w.take(new RegExp(`^\\W*${MAKE}\\s+(?=(?:me\\s+|us\\s+)?(?:an?|the|our|some|next)\\b)`, 'i'));

  // ---- whom -------------------------------------------------------------------------------------------------------------------------
  let places: Side | undefined;
  let placeList: ListSeen | undefined;
  let word: string | undefined;
  let many: number | undefined;
  let size: number | undefined;
  let who: ReturnType<typeof sideIn>;
  let moved = false;
  if (kind === 'share') {
    let m = /^(.*?)\b(?:between|among|amongst|across|over)\s+(.+)$/i.exec(w.text) ?? /^(.*?)\s+\b(?:to|with)\s+(.+)$/i.exec(w.text);
    // "each seller calls four prospects", and "everything else" of a list that is not said
    const calls =
      m !== null
        ? null
        : new RegExp(
            `\\b(?:each|every)\\s+(\\p{L}+)\\s+(?:should\\s+|will\\s+|must\\s+)?\\p{L}+\\s+(?:about\\s+|up\\s+to\\s+|at\\s+most\\s+)?((?:${NUM_RE}|\\d{1,3})\\s+\\p{L}+s)\\b`,
            'iu',
          ).exec(w.text);
    if (calls !== null) m = [w.text, `give ${calls[2]!} `, calls[1]!] as unknown as RegExpExecArray;
    const lone = new RegExp(
      `^\\W*(?:\\p{L}+\\W+){0,3}?(?:assign|allocate|give|hand|get)\\s+(?:each|every)\\s+(\\p{L}+)\\s+((?:about\\s+|up\\s+to\\s+)?(?:${NUM_RE}|\\d{1,3})\\s.+)$`,
      'iu',
    ).exec(w.text);
    if (lone !== null) m = [w.text, `give ${lone[2]!} `, lone[1]!] as unknown as RegExpExecArray;
    const mine =
      m === null
        ? seen
            .filter((s) => s.people >= 3)
            .map((s) => ({ s, ids: new Names(s.names).ids(plain) }))
            .filter((x) => x.ids.length > 0)
            .sort((a, b) => b.ids.length - a.ids.length || a.s.rows - b.s.rows)[0]
        : undefined;
    if (mine !== undefined) {
      // one of them is named: it is their list, all of it
      const all = squeeze(
        w.text.replace(
          /\b(?:share|split|divide|spread|hand)\s+(?:out\s+)?(?:the\s+)?(?:others?|rest|remaining|remainder)\b(?:\s+(?:of\s+(?:the\s+|them)?|out|up))*/i,
          ' , ',
        ),
      );
      m = [
        all,
        `split ${all.replace(new RegExp(new Names(mine.s.names).re, 'giu'), ' ').replace(/\bgive\b/gi, ' ')} `,
        ` ${mine.s.d.label.replace(/\.[a-z]+$/i, '').toLowerCase()} , ${all}`,
      ] as unknown as RegExpExecArray;
    }
    if (m === null) {
      const all = seen
        .filter(
          (s) => s.people >= 3 && !stemsOf(s.d.label).some((x) => x.length > 2 && stemsOf(w.text.split(/[,;.]|\bso\b/)[0]!).includes(x)),
        )
        .sort((a, b) => b.people - a.people)[0];
      const cut = /^(.*?)(?:\bso\b|[,;.?]|\b(?:evenly|equally|fairly|by|with|nobody|no\s+one|keep)\b)(.*)$/i.exec(w.text);
      if (all !== undefined)
        m = [
          w.text,
          cut?.[1] ?? w.text,
          ` ${all.d.label.replace(/\.[a-z]+$/i, '').toLowerCase()} , ${cut === null ? '' : w.text.slice(cut[1]!.length)}`,
        ] as unknown as RegExpExecArray;
    }
    if (m === null) return undefined;
    const end =
      /[;.]\s|\s+(?:with|but|so|where|nobody|no\s+one|no\s+more|at\s+most|max(?:imum)?|keep(?:ing)?|make\s+sure|by|evenly|equally|fairly|based|depending|and\s+keep|as\s+\w+ly|about|each)\b|,(?!\s*(?:and\s+)?\p{L}+(?:\s+\p{L}+)?\s*(?:,|and\b|$|[.;]))/iu.exec(
        m[2]!,
      );
    const to = end === null ? m[2]! : m[2]!.slice(0, end.index);
    const some = new RegExp(`^\\W*(?:the\\s+)?(${NUM_RE}|\\d{1,2})\\s+(?:${BIG}\\s+)*(\\p{L}+s)\\W*$`, 'iu').exec(to);
    const t = sideIn(to.replace(/^(?:a|an|one|somebody|someone)\s+(?:(?:from|of|in|on)\s+)?/i, ''), seen, ws, {
      people: true,
      today: o.today,
    });
    if (some !== null && (t === undefined || (t.list?.rows ?? 0) !== count(some[1]!))) {
      // "over three vans": as many as that, whatever they are called
      many = count(some[1]!);
      word = single(some[2]!);
    } else {
      if (t === undefined) return undefined;
      places = t.side;
      placeList = t.list;
    }
    const per = new RegExp(
      `\\b(?:assign|allocate|give|hand|get)\\s+(?:out\\s+)?(?:(?:each|every)\\s+\\p{L}+\\s+)?(?:about\\s+|up\\s+to\\s+)?(${NUM_RE}|\\d{1,3})\\s+(?!of\\b)`,
      'iu',
    ).exec(m[1]!);
    if (per !== null && /\b(?:each|every)\b/i.test(w.text) && count(per[1]!) >= 1) {
      size = count(per[1]!);
      m[1] = m[1]!.replace(per[1]!, ' ');
    }
    // what is shared out stands after the word for sharing; what comes before it is said of something else
    const verb = [
      ...m[1]!.matchAll(/\b(?:share|divide|split|distribute|allocate|assign|hand|deal|give|parcel|dish|spread|match|pair)\b/gi),
    ].at(-1);
    const before = verb === undefined ? '' : m[1]!.slice(0, verb.index);
    const what = m[1]!
      .slice(verb?.index ?? 0)
      .replace(
        /^\s*(?:please\s+)?(?:share|divide|split|distribute|allocate|assign|hand|deal|give|parcel|dish|spread|match|pair)\s+(?:out\s+|up\s+)*/i,
        '',
      )
      .replace(/\b(?:out|up|evenly|equally|fairly)\b/gi, ' ');
    who = sideIn(
      what,
      seen.filter((s) => s.d.id !== placeList?.d.id || places?.only !== undefined),
      ws,
      { people: false, today: o.today, ...(o.about !== undefined ? { about: o.about } : {}) },
    );
    if (who === undefined || (who.sure === false && who.side.names === undefined)) {
      // "split everything else between …", "the big ones to Laila": the list that is no list of people, or the one whose words are said here
      const things = seen.filter((s) => s.d.id !== placeList?.d.id && s.people < 5);
      const said = things.filter((s) => new RegExp(new Sorts(s.facts).re, 'iu').test(plain));
      const one = said.length === 1 ? said[0] : things.length === 1 ? things[0] : undefined;
      if (one === undefined || !/\b(?:everything|the\s+(?:rest|others?)|ones|them|these|it\s+all)\b/i.test(plain)) return undefined;
      who = { side: { about: one.d.id, where: [] }, list: one, unused: [], sure: true };
      w.text = `${plain.replace(/\b(?:split|share|divide|spread|hand|give)\s+(?:out\s+)?(?:everything|the\s+rest|the\s+others?)(?:\s+else)?\b.*$/i, ' ')} , ${plain.slice(plain.indexOf(to) + to.length)}`;
      moved = true;
    }
    if (who.side.names !== undefined && who.side.names.length < 2) return undefined;
    // "the big ones to Laila and the rest to everyone else": the whole list is on it
    if (moved && /\b(?:every(?:body|one)|the\s+others)\b/i.test(plain) && places !== undefined && !/\b(?:between|among)\b/i.test(plain)) {
      const { only: _only, ...all } = places;
      places = all;
    }
    // "the others to everybody else": the whole list is on it, and the ones by name have something of their own
    if (
      /\b(?:every(?:body|one)|the\s+rest\s+of\s+(?:them|the\s+\p{L}+))\s+else\b|\bthe\s+(?:others?|rest)\s+to\s+(?:every(?:body|one)|the\s+(?:others|rest))\b/iu.test(
        plain,
      ) &&
      places?.only !== undefined
    ) {
      const { only: _only, ...all } = places;
      places = all;
      who = { ...who, side: { ...who.side, where: [] } };
      w.text = `${plain.replace(/\b(?:and\s+)?the\s+(?:others?|rest)\s+(?:go(?:es)?\s+)?to\s+.*$/i, ' ')} `;
    } else if (!moved) w.text = `${before} , ${m[2]!.slice(to.length)} , ${/\b(?:evenly|equally|fairly)\b/i.exec(m[1]!)?.[0] ?? ''}`;
  } else {
    // what is said before the first rule says whom it is for, or names in a row do
    const cutAt = HEAD_END.exec(plain);
    const head = cutAt === null ? plain : plain.slice(0, cutAt.index);
    const strip = (s: string) =>
      s
        .replace(
          new RegExp(
            `\\b(?:${MAKE}|${ROTA}|split|divide|put|seat|sit|break|group|form|mix|place|assign|allocate|distribute|pair|up|into|book|offer|line|slots?|appointments?|turns?|rotate|take|taking|schedule|seating|table|chart|arrangement|random(?:ly)?|even(?:ly)?|equal(?:ly)?|mixed)\\b`,
            'gi',
          ),
          ' ',
        )
        .replace(new RegExp(`\\b(?:${NUM_RE}|\\d+)\\s*(?:minutes?|mins?|hours?|${GROUPS})?\\b|\\b${GROUPS}\\s+of\\b`, 'gi'), ' ')
        .replace(/\b(?:next|this)\s+(?:week|month|weekend)(?:'s)?\b|\b(?:each|every)\s+(?:day|week|month|time)\b/gi, ' ')
        .replace(new RegExp(`\\b${DAY_RE}\\b`, 'gi'), ' ');
    who = sideIn(strip(head), seen, ws, { people: true, today: o.today, all: plain, ...(o.about !== undefined ? { about: o.about } : {}) });
    const row = rowOfNames(plain, seen);
    const list0 = row;
    if (row !== undefined && o.about === undefined) {
      who = row;
      w.text = w.text.replace(row.said!, ' , ');
    } else if ((who === undefined || !who.sure) && cutAt !== null && o.about === undefined) {
      const all = sideIn(strip(plain), seen, ws, { people: true, today: o.today, all: plain });
      // names further on are the ones a rule is about, unless they are all there is
      if (all !== undefined && all.side.names !== undefined && who === undefined) who = all;
      else if (all?.side.only !== undefined && all.list !== undefined)
        who = { side: { about: all.list.d.id, where: [] }, list: all.list, unused: [], sure: true };
      else if (who === undefined) who = all;
    }
    // "put Alma and Bjorn in different teams" names two of them in a rule, and not all there are
    if (
      who !== undefined &&
      list0 === undefined &&
      who.side.names?.length === 2 &&
      who.side.about === undefined &&
      new RegExp(
        `${TYPED}${AND}${TYPED}\\s+(?:must\\s+|should\\s+|to\\s+|be\\s+|sit\\s+)*(?:(?:in|on|at|into)\\s+(?:different|separate|opposite|the\\s+same)|apart|together)\\b`,
        'u',
      ).test(plain)
    )
      who = sideIn('everybody', seen, ws, { people: true, today: o.today, all: plain }) ?? who;
    if (who === undefined) {
      if (kind !== 'shifts' && kind !== 'turns' && kind !== 'slots' && !PEOPLE.test(plain) && !/\b(?:seat|table)/i.test(plain))
        return undefined;
      guessed.push('who');
    } else if (who.side.only !== undefined && row === undefined && who.list !== undefined) {
      // "Asha and Ben on early shifts" names two of the team in a rule; "a rota for Asha, Ben and Cleo" names the whole of it
      who = { side: { about: who.list.d.id, where: [] }, list: who.list, unused: [], sure: true };
    }
  }
  const activity0 = /(?<![\p{L}-])(\p{L}{4,})\s+(?:rota|roster|duty|turns|cover)\b/iu.exec(plain)?.[1];
  if (
    who !== undefined &&
    activity0 !== undefined &&
    (kind === 'shifts' || kind === 'turns') &&
    !new RegExp(`\\bonly\\s+(?:the\\s+)?${activity0}`, 'i').test(plain)
  ) {
    const where: readonly Cond[] = who.side.where.filter(
      (y) => SORTED_BY.test(y.column) || stem(String(y.value ?? '').toLowerCase()) !== stem(activity0.toLowerCase()),
    );
    if (where.length < who.side.where.length) who = { ...who, side: { ...who.side, where } };
  }
  const list = who?.list;
  if (list !== undefined && who!.side.about !== undefined) {
    // "not the lost ones", "except the juniors": some of the list stay out of it
    const sorts = new Sorts(list.facts);
    w.all(
      `(?:but\\s+|and\\s+)?(?:not|except(?:\\s+for)?|without|excluding|leav(?:e|ing)\\s+out|skip(?:ping)?|ignor(?:e|ing)|other\\s+than|apart\\s+from)\\s+(?:(?:the|any|all|those|who|that|which|are|is)\\s+)*(${sorts.re})(?:\\s+(?:ones?|people|${stem(stemsOf(list.d.label)[0] ?? 'ones')}\\p{L}*))?(?=\\s*(?:[,.;]|$|and\\b|into\\b|between\\b))`,
      (m) => {
        const p = sorts.pick(m[1]!);
        if (p === undefined || !('column' in p) || p.values.length !== 1) return false;
        who = {
          ...who!,
          side: { ...who!.side, where: [...who!.side.where, { column: p.column, test: 'not_equals', value: p.values[0]! }] },
        };
        return true;
      },
    );
  }
  const units: readonly Named[] = list !== undefined ? list.names : (who?.side.names ?? []).map((n) => ({ id: nameId(n), label: n }));
  const facts = list?.facts ?? [];
  const placeNames: readonly Named[] | undefined =
    places === undefined ? undefined : (places.names ?? placeList?.names.map((n) => n.label) ?? []).map((n) => ({ id: n, label: n }));

  let said2: readonly number[] | undefined;
  // ---- the parts of a day -----------------------------------------------------------------------------------------------------------
  let parts: Part[] = [];
  const PART = '(early|late|morning|afternoon|evening|night|day|lunch|dinner|breakfast|opening|closing|middle|mid|front|bar|kitchen|floor)';
  if (kind === 'shifts') {
    const hours = hoursIn(w.text);
    const withHours: Part[] = [];
    for (const h of hours) {
      const at = w.text.indexOf(h.said);
      const before = new RegExp(`\\b${PART}s?(?:\\s+shifts?)?\\s*(?:is|are|runs?|goes)?\\s*[(:,]?\\s*(?:from\\s+)?$`, 'i').exec(
        w.text.slice(0, at),
      );
      const after = new RegExp(`^\\s*[),]?\\s*(?:for\\s+(?:the\\s+)?|as\\s+(?:the\\s+)?)?${PART}\\b`, 'i').exec(
        w.text.slice(at + h.said.length),
      );
      const n = before?.[1] ?? (hours.length > 1 ? after?.[1] : undefined);
      // "early, 5 to 1" begins at five in the morning
      const soon = n !== undefined && /^(?:early|morning|breakfast|opening)$/.test(partName(n)) && h.from >= 720 && !/pm/i.test(h.said);
      withHours.push({ ...(n !== undefined ? { name: cap(partName(n)) } : {}), from: soon ? h.from - 720 : h.from, to: h.to, need: 0 });
      w.text = `${w.text.slice(0, at)} , ${w.text.slice(at + h.said.length)}`;
    }
    const two = new RegExp(
      `\\b(?:an?\\s+|the\\s+|one\\s+)?${PART}s?\\s*(?:shifts?)?\\s*(?:,|and|&|/|or)+\\s*(?:an?\\s+|the\\s+|one\\s+)?${PART}s?(?:\\s*(?:,|and|&|/|or)+\\s*(?:an?\\s+|the\\s+|one\\s+)?${PART}s?)?(?:\\s+(?:shifts?|teams?))?`,
      'i',
    );
    // only where they are said as the shifts there are, not in a rule: "an early and a late shift", "early, late and night"
    const m =
      withHours.length > 1 && withHours.every((p) => p.name !== undefined)
        ? undefined
        : w.take(
            new RegExp(
              `(?:(?:with|has|have|two|three|2|3|into|split\\s+into|for|both|cover(?:ing)?|:)\\s+)+(?:shifts?\\s*:?\\s+)?${two.source}|${two.source}(?=\\s+shifts?)|${two.source}(?:\\s+shifts?|\\s+(?:each|every)\\s+day)|\\b(?:mornings|afternoons|evenings|nights|earlies|lates)\\s*(?:,|and|&)+\\s*(?:mornings|afternoons|evenings|nights|earlies|lates)\\b(?:\\s*(?:,|and|&)+\\s*(?:mornings|afternoons|evenings|nights|lates)\\b)?`,
              'i',
            ),
            (x) =>
              !/\b(?:never|not|no|nobody|only|after|then)\b/i.test(plain.slice(Math.max(0, plain.indexOf(x[0]) - 24), plain.indexOf(x[0]))),
          );
    const said = m === undefined ? [] : [...m[0].matchAll(new RegExp(`\\b${PART}s?\\b`, 'gi'))].map((x) => cap(partName(x[1]!)));
    if (withHours.length > 0)
      parts = withHours.map((p, i) => ({
        ...p,
        ...(p.name === undefined && withHours.length > 1 ? { name: said[i] ?? dayPart(p.from!, p.to!) } : {}),
      }));
    else if (said.length > 1) parts = [...new Set(said)].map((name) => ({ name, need: 0 }));
    if (parts.length === 0) {
      // "three in the morning and two in the evening": the numbers name them
      const by = [
        ...w.text.matchAll(
          new RegExp(
            `(?:${NUM_RE}|\\d+)\\s+(?:\\p{L}+\\s+)?(?:in|on|at|for|during)\\s+(?:the\\s+|each\\s+|every\\s+|an?\\s+)?${PART}s?\\b`,
            'giu',
          ),
        ),
      ].map((x) => cap(partName(x[1]!)));
      if (new Set(by).size > 1) parts = [...new Set(by)].map((name) => ({ name, need: 0 }));
    }
    const many = w.take(
      new RegExp(`\\b(two|three|four|2|3|4)\\s+shifts?\\s+(?:a|per|each|every)\\s+day\\b|\\b(two|three|2|3)\\s+shifts\\b`, 'i'),
      () => parts.length === 0,
    );
    if (many !== undefined) {
      const n = count(many[1] ?? many[2]!);
      parts = (n === 2 ? ['Early', 'Late'] : n === 3 ? ['Early', 'Middle', 'Late'] : ['Shift 1', 'Shift 2', 'Shift 3', 'Shift 4']).map(
        (name) => ({ name, need: 0 }),
      );
    }
    // "one person opens and one person closes"
    const two2 =
      parts.length > 0
        ? undefined
        : w.take(
            new RegExp(
              `(${NUM_RE})\\s+(?:person|people|of\\s+(?:us|them))\\s+(?!on\\b|in\\b|at\\b|per\\b|a\\b|each\\b|every\\b|for\\b|to\\b|and\\b)(\\p{L}{3,})\\s*(?:,|and)+\\s*(${NUM_RE})\\s+(?:(?:person|people|of\\s+(?:us|them))\\s+)?(?!on\\b|in\\b|at\\b|per\\b|a\\b|each\\b|every\\b|for\\b|to\\b)(\\p{L}{3,})`,
              'iu',
            ),
          );
    if (two2 !== undefined) {
      parts = [two2[2]!, two2[4]!].map((x) => ({ name: cap(x.toLowerCase()), need: 0 }));
      said2 = [count(two2[1]!), count(two2[3]!)];
    }
    const daily =
      parts.length > 0
        ? undefined
        : w.take(new RegExp(`\\b(twice|two\\s+times|three\\s+times|2\\s*x|3\\s*x)\\s+(?:a|per|each|every)\\s+day\\b`, 'i'));
    if (daily !== undefined)
      parts = (/^(?:three|3)/i.test(daily[1]!) ? ['Morning', 'Midday', 'Evening'] : ['Morning', 'Evening']).map((name) => ({
        name,
        need: 0,
      }));
    const TIME = '(early|late|morning|afternoon|evening|night|day|lunch|dinner|breakfast)';
    // "one member each evening", "night cover": there is only that one
    const lone =
      parts.length > 0
        ? null
        : (new RegExp(`\\b(?:each|every|per|an?|all)\\s+${PART}\\b(?!\\s*(?:,|and|&|or)\\s*(?:\\p{L}+\\s+)?${TIME})`, 'iu').exec(plain) ??
          new RegExp(`\\b${PART}s?\\s+(?:cover(?:age)?|duty|duties|rota|roster|shifts?\\s+(?:rota|roster|for))\\b`, 'i').exec(plain));
    if (
      lone !== null &&
      new RegExp(`^${TIME}$`, 'i').test(lone[1]!) &&
      new Set([...plain.matchAll(new RegExp(`\\b${TIME}s?\\b`, 'gi'))].map((x) => partName(x[1]!))).size === 1 &&
      partName(lone[1]!) !== 'day'
    )
      parts = [{ name: cap(partName(lone[1]!)), need: 0 }];
    // "two on Saturday and one on Sunday", "four a day": counted by the day, so the day is one piece
    const byDay =
      new RegExp(
        `(?:${NUM_RE}|\\d+)\\s+(?:\\p{L}+\\s+)?(?:(?:a|per|each|every)\\s+(?:week\\s?)?day\\b|on\\s+(?:a\\s+)?${DAY_RE}\\b)`,
        'iu',
      ).test(plain) && !new RegExp(`\\b${PART}s?\\b`, 'i').test(plain);
    if (parts.length === 0 && list !== undefined && !byDay) {
      // the list says who can do earlies and who lates: so there are both
      const col = list.free.find((f) => f.how === 'can' || f.how === 'off');
      const cells = col === undefined ? [] : valuesOf(list.d, facts.find((f) => f.header === col.column)?.key);
      const own = [...new Set(cells.flatMap((v) => cellFree(v, o.today)?.parts ?? []))];
      const rule = [...w.text.matchAll(/\b(early|earlies|late|lates|mornings?|afternoons?|evenings?|nights?)\b/gi)].map((x) =>
        partName(x[1]!),
      );
      const order = ['early', 'morning', 'day', 'afternoon', 'late', 'evening', 'night'];
      const all = [...new Set([...own, ...(own.length > 0 || rule.length > 1 ? rule : [])])].sort(
        (a, b) => order.indexOf(a) - order.indexOf(b),
      );
      if (all.length > 1) {
        parts = all.map((p) => ({ name: cap(p), need: 0 }));
        if (!new RegExp(two.source, 'i').test(plain)) guessed.push('parts');
      } else if (all.length === 1 || rule.length === 1) {
        const one = all[0] ?? rule[0]!;
        const other =
          { early: 'late', late: 'early', morning: 'evening', evening: 'morning', afternoon: 'morning', night: 'day' }[one] ?? 'late';
        parts = [one, other].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((p) => ({ name: cap(p), need: 0 }));
        guessed.push('parts');
      }
    }
    const names = new Map<string, number>();
    parts = parts.slice(0, 6).map((p, i) => {
      const n = p.name === '' ? `Shift ${i + 1}` : p.name;
      if (n === undefined) return p;
      const k = (names.get(n) ?? 0) + 1;
      names.set(n, k);
      return { ...p, name: k > 1 ? `${n} ${k}` : n };
    });
  }

  // "dishes, bins, vacuuming, swap every week": what is to be done are the parts of the week, and everybody has another one each time
  let tasks = false;
  if (kind === 'shifts' && parts.length === 0) {
    const m = w.take(TASKS, (x) => isTasks(x, plain));
    if (m !== undefined) {
      parts = [...new Set(m[1]!.split(/\s*(?:,|\band\b|&)+\s*/).filter((x) => x !== ''))]
        .slice(0, 6)
        .map((name) => ({ name: cap(name.trim()).slice(0, 40), need: 1 }));
      tasks = true;
    }
  }

  // ---- when -------------------------------------------------------------------------------------------------------------------------
  const timed = kind === 'shifts' || kind === 'slots' || kind === 'turns';
  let span: Span | undefined;
  let step: { minutes: number; gap?: number } | undefined;
  let atOnce: number | undefined;
  let slotCount: number | undefined;
  if (kind === 'slots') {
    const g = w.take(
      /\b(?:with\s+)?(?:an?\s+)?(\d{1,2}|five|ten|fifteen|a)\s*-?\s*min(?:ute)?s?\s+(?:break|gap|pause|buffer|between|rest)s?(?:\s+(?:in\s+)?between(?:\s+(?:each|them|slots))?)?/i,
    );
    const m =
      w.take(/\b(\d{1,3}|five|ten|fifteen|twenty|thirty)\s*-?\s*min(?:ute)?s?\b(?:\s+(?:each|slots?|per\s+person|long))?/i) ??
      w.take(/\b(?:half\s+an\s+hour|half-?\s?hour(?:ly)?s?)\b/i) ??
      w.take(/\b(?:a\s+)?quarter\s+of\s+an\s+hour\b/i) ??
      w.take(/\b(\d|an?|one|two)\s*-?\s*hours?\b(?:\s+each)?|\bhourly\b/i);
    const t = m?.[0].toLowerCase() ?? '';
    const once = w.take(
      new RegExp(
        `\\b(${NUM_RE})\\s+(?:(?:people|of\\s+them|persons?|rooms?|tracks?|tables?|lines?|desks?|coaches|teachers?)\\s+)?(?:at\\s+(?:once|a\\s+time|the\\s+same\\s+time)|in\\s+parallel|side\\s+by\\s+side)\\b`,
        'i',
      ),
    );
    if (once !== undefined && count(once[1]!) >= 1) atOnce = count(once[1]!);
    const k = w.take(new RegExp(`\\b(?:in\\s+|into\\s+)?(${NUM_RE})\\s+(?:slots?|sittings?|rounds?|waves?|breaks?)\\b(?:\\s+of)?`, 'i'));
    if (k !== undefined && count(k[1]!) > 1) slotCount = count(k[1]!);
    const n =
      m === undefined
        ? 30
        : /half/.test(t)
          ? 30
          : /quarter/.test(t)
            ? 15
            : /min/.test(t)
              ? count(m[1]!)
              : (m[1] === undefined ? 1 : count(m[1])) * 60;
    step = { minutes: Math.max(5, Math.min(480, n)), ...(g !== undefined ? { gap: count(g[1]!) } : {}) };
  }
  let window: { start: number; end?: number } | undefined;
  if (kind === 'slots') {
    const h = hoursIn(w.text, true)[0];
    const from =
      h !== undefined
        ? undefined
        : w.take(
            /\b(?:starting\s+(?:at|from)|from|beginning\s+at|starts?\s+at|after)\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|o'?clock)?(?!\s*(?:to\b|-|\d|(?:st|nd|rd|th)\b|\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)))\b/i,
          );
    const p = /\b(morning|afternoon|evening)s?\b/i.exec(w.text);
    if (h !== undefined) {
      window = { start: h.from, end: h.to };
      w.text = w.text.replace(h.said, ' , ');
    } else if (from !== undefined) {
      const x = Number(from[1]);
      window = {
        start: (x + (/pm/i.test(from[3] ?? '') && x < 12 ? 12 : from[3] === undefined && x < 7 ? 12 : 0)) * 60 + Number(from[2] ?? 0),
      };
    } else if (p !== null) {
      const at = { morning: [540, 720], afternoon: [780, 1020], evening: [1020, 1260] }[p[1]!.toLowerCase()]!;
      window = { start: at[0]!, end: at[1]! };
      w.text = w.text.replace(p[0], ' ');
    } else {
      window = { start: 540, end: 1020 };
      guessed.push('times');
    }
  }
  let every: PlanSpec['every'];
  let onDay: number | undefined;
  let times: number | undefined;
  let need: number | undefined;
  if (kind === 'turns') {
    const which = w.take(new RegExp(`\\bwhich\\s+(${NUM_RE}|\\d{1,2})\\s+(?:people|persons?|of\\s+us|members?|colleagues?)`, 'i'));
    if (which !== undefined) need = count(which[1]!);
    const n = w.take(
      new RegExp(
        `\\b(${NUM_RE}|\\d{1,2})\\s+(?:(?:different|new)\\s+)?(?:people|persons?|of\\s+(?:them|us)|members?|colleagues|at\\s+a\\s+time)?\\s*(?=(?:each|every|a|per)\\s+(?:time|week|day|month|${DAY_RE}))`,
        'i',
      ),
      (m) => /people|person|of|member|time|\d|two|three|four/i.test(m[0]),
    );
    if (n !== undefined && count(n[1]!) > 1) need = count(n[1]!);
    if (/\b(?:pairs?|in\s+twos)\b/i.test(w.text)) need = 2;
    const t = w.take(
      new RegExp(
        `\\b(?:for\\s+)?(?:the\\s+)?(?:next\\s+)?(\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|twelve)\\s+(weeks|days|months|times|turns|rounds)\\b`,
        'i',
      ),
    );
    if (t !== undefined) times = count(t[1]!);
    const some =
      t !== undefined
        ? undefined
        : w.take(
            new RegExp(
              `\\b(?:for\\s+)?(?:the\\s+)?(?:next\\s+)?(\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|twelve)\\s+(${DAY_RE})\\b`,
              'i',
            ),
          );
    if (some !== undefined) times = count(some[1]!);
    const own = w.take(/\b(?:one|an?)\s+(?:whole\s+)?(day|week|month|weekend)\s+each\b/i);
    const e =
      own !== undefined
        ? ([own[0], undefined, own[1]] as unknown as RegExpExecArray)
        : w.take(
            new RegExp(
              `\\b(?:on\\s+)?(?:each|every|per|a)\\s+(other\\s+|second\\s+)?(?:single\\s+)?(day|week|month|(?:working|week)\\s?day|weekend|morning|evening|night|time|meeting|${DAY_RE})\\b(?:\\s+(?:morning|evening|night|afternoon))?|\\b(?:at|on|over)\\s+(?:the\\s+)?(weekends)\\b|\\b(daily|weekly|monthly)\\b|\\bon\\s+(${DAY_RE.replace(/s\?$/, 's')})\\b`,
              'i',
            ),
          );
    const on =
      e !== undefined
        ? undefined
        : w.take(
            new RegExp(
              `\\b(?:the|our|on)\\s+(${DAY_RE})\\s+(?:morning\\s+|evening\\s+|team\\s+)?(?:meetings?|sessions?|calls?|stand-?ups?|lunch|dinners?|class(?:es)?|game|training)\\b`,
              'i',
            ),
          );
    if (on !== undefined) onDay = dayOf(on[1]!);
    const u = (e?.[2] ?? e?.[3] ?? e?.[4] ?? e?.[5] ?? some?.[2] ?? t?.[2] ?? 'week').toLowerCase();
    every = /^(?:day|daily|morning|evening|night|days|working|weekday|week\s?day)/.test(u) ? 'day' : /^month/.test(u) ? 'month' : 'week';
    // "daily for two weeks" are fourteen turns, or ten on working days
    if (every === 'day' && t !== undefined && /^weeks$/i.test(t[2]!)) times = count(t[1]!) * (/^(?:working|week\s?day)/.test(u) ? 5 : 7);
    if (every === 'day' && t !== undefined && /^months$/i.test(t[2]!)) times = count(t[1]!) * 30;
    if (/^(?:working|week\s?day)/.test(u)) onDay = -1;
    else if (/^weekend/.test(u)) onDay = 6;
    else if (new RegExp(`^${DAY_RE}$`, 'i').test(u)) onDay = dayOf(u);
    // "for next week, in turn": a turn for each of its days
    const short = spanIn(w.text, o.today);
    if (on !== undefined || /\bwhich\s+week\b/i.test(plain)) every = 'week';
    else if (
      e === undefined &&
      t === undefined &&
      some === undefined &&
      short !== undefined &&
      short.until !== true &&
      dayNo(short.to) - dayNo(short.from) <= 13
    )
      [every, onDay] = ['day', list !== undefined ? -1 : undefined];
    else if (e === undefined && t === undefined && some === undefined) guessed.push('when');
  }
  let begins: string | undefined;
  if (kind === 'turns') {
    const m = w.take(
      new RegExp(
        `\\b(?:starting|beginning|start|begin|from)\\s+(?:in|on|with|the\\s+first\\s+of)?\\s*(january|february|march|april|may|june|july|august|september|october|november|december)\\b(?!\\s*(?:to|-|until|\\d))`,
        'i',
      ),
    );
    if (m !== undefined) begins = oneDay(`1 ${m[1]!}`, o.today);
    const d =
      m !== undefined
        ? undefined
        : w.take(
            new RegExp(
              `\\b(?:starting|beginning|start|begin)\\s+(?:on\\s+|with\\s+)?((?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?\\p{L}+|\\p{L}+\\s+\\d{1,2}(?:st|nd|rd|th)?)`,
              'iu',
            ),
            (x) => oneDay(x[1]!, o.today) !== undefined,
          );
    if (d !== undefined) begins = oneDay(d[1]!, o.today);
  }
  if (timed) {
    // a span inside a rule ("Asha is away from 5 to 8 January") is not the span of the plan: that one stands with the plan itself
    const cutAt = HEAD_END.exec(w.text);
    const head = cutAt === null ? w.text : w.text.slice(0, cutAt.index);
    span = spanIn(head, o.today);
    if (span === undefined) {
      const t = w.text.split(/[,;.]/).find((x) => !new RegExp(new Names(units).re, 'iu').test(x) && spanIn(x, o.today) !== undefined);
      span = t === undefined ? undefined : spanIn(t, o.today);
    }
    if (span !== undefined) w.text = w.text.replace(span.said, ' , ');
  }
  let days: readonly number[] | undefined;
  if (kind === 'shifts' || kind === 'slots') {
    if (span?.days !== undefined && span.from === span.to) days = undefined;
    else {
      const re = [
        new RegExp(
          `(?:\\b(?:on|every|each|from|open|for|only|just|over)\\s+)*\\b${DAY_RE}\\s*(?:-|–|to|until|through)\\s*${DAY_RE}\\b`,
          'i',
        ),
        /(?:\b(?:on|every|each|for|over|all|only|just|open)\s+)*\b(?:week\s?days?|working\s+days?|business\s+days?)\b/i,
        /(?:\b(?:on|at|every|each|over|for)\s+(?:the\s+)?)?\bweek-?ends?\b(?=\s*(?:$|[,.;:]|rota|roster|cover|shifts?|duty|plan|schedule|for|in|until|from))/i,
        /\b(?:every|each)\s+(?:single\s+)?day\b|\bdaily\b|\b(?:seven|7)\s+days(?:\s+a\s+week)?\b|\ball\s+week\b/i,
      ];
      const names = new RegExp(new Names(units).re, 'iu');
      const clause = (i: number) =>
        w.text.slice(Math.max(w.text.lastIndexOf(',', i), w.text.lastIndexOf(';', i), w.text.lastIndexOf('.', i)) + 1, i);
      const free = (m: RegExpExecArray) =>
        !names.test(clause(m.index)) &&
        !new RegExp(`(?:(?!\\ban?\\b)${NUM_RE}|\\d)\\s+(?:(?!day)\\p{L}+\\s+)?(?:on\\s+|at\\s+|a\\s+|per\\s+)?$`, 'iu').test(
          w.text.slice(0, m.index),
        ) &&
        !/\b(?:not|nobody|closed|except)\s*(?:on\s*)?$/i.test(clause(m.index));
      for (const r of re) {
        const m = w.take(r, free);
        if (m !== undefined) {
          days = weekdaysIn(m[0])!.days;
          break;
        }
      }
      if (days === undefined) {
        const m = w.take(
          new RegExp(
            `(?:\\b(?:on|every|each|for|over)\\s+)(?:the\\s+)?(?:next\\s+|this\\s+)?${DAY_RE}\\b(?:\\s*(?:,|and|&)+\\s*(?:on\\s+)?${DAY_RE}\\b)*|\\b(?:next|this)\\s+${DAY_RE}\\b(?!\\s+(?:to|-))(?:\\s*(?:,|and|&)+\\s*(?:on\\s+)?${DAY_RE}\\b)*${kind === 'slots' ? `|\\b${DAY_RE}\\b(?:\\s*(?:,|and|&)+\\s*${DAY_RE}\\b)*(?=\\s*(?:[,.;]|$|mornings?|afternoons?|evenings?))` : ''}`,
            'i',
          ),
          free,
        );
        if (m !== undefined) {
          const ds = weekdaysIn(m[0])!.days;
          if (span === undefined && (ds.length === 1 || kind === 'slots')) {
            // "on Thursday": the next one there is
            const at = oneDay(`${/\bnext\b/i.test(m[0]) ? 'next ' : ''}${DAY_NAMES[ds[0]!]!}`, o.today)!;
            const last = ds.map((d) => dayNo(at) + ((d - weekday(at) + 7) % 7)).sort((a, b) => a - b);
            span = { from: at, to: isoOf(last.at(-1)!), said: m[0] };
          }
          days = ds;
        }
      }
    }
  }

  // ---- how many groups, how many in one ------------------------------------------------------------------------------------------------
  let groupNames: readonly string[] | undefined;
  if (kind === 'groups') {
    const men = w.take(new RegExp(`\\b(${NUM_RE}|\\d{1,2})[\\s-]*(?:person|people|man|player|student)[\\s-]+(${GROUPS})\\b`, 'i'));
    const both =
      men !== undefined
        ? undefined
        : w.take(
            new RegExp(
              `\\b(${NUM_RE}|\\d{1,3})\\s+(?:${BIG}\\s+)*(?:round\\s+|long\\s+|square\\s+)?(${GROUPS}|rows|lines)\\s+(?:of|with|for|seating)\\s+(?!an?\\b)(?:up\\s+to\\s+|at\\s+most\\s+|about\\s+|max(?:imum)?\\s+)?(\\d{1,3}|${NUM_RE})(?:\\s*(?:-|–|to|or)\\s*(\\d{1,3}|${NUM_RE}))?(?:\\s+(?:people|each|persons?|guests|seats))*`,
              'i',
            ),
          );
    const of =
      both ??
      w.take(
        new RegExp(
          `(?:\\b(?:into|in|at|to|on)\\s+)?(?:(?:the|round|big|small|random|mixed|even|equal|about|roughly)\\s+)*\\b(${GROUPS})\\s+(?:of|with|for|seating)\\s+(?!an?\\b)(?:up\\s+to\\s+|at\\s+most\\s+|about\\s+|around\\s+|max(?:imum)?\\s+)?(\\d{1,3}|${NUM_RE})(?:\\s*(?:-|–|to|or)\\s*(\\d{1,3}|${NUM_RE}))?(?:\\s+(?:people|each|persons?|guests|seats))*`,
          'i',
        ),
      );
    if (men !== undefined) {
      size = count(men[1]!);
      word = single(men[2]!);
    } else if (both !== undefined) {
      many = count(both[1]!);
      word = single(both[2]!);
      size = count((both[4] ?? both[3])!);
    } else if (of !== undefined) {
      word = single(of[1]!);
      size = count((of[3] ?? of[2])!);
    } else {
      const eachOf = w.take(
        new RegExp(
          `\\b(?:[Ss]end|[Pp]ut|[Aa]ssign|[Pp]lace|[Pp]ost)\\s+(${NUM_RE}|\\d{1,2})\\s+\\p{L}+\\s+(?:to|at|on|in)\\s+(?:each|every)\\b[^:]*:\\s*(\\p{Lu}[\\p{L}\\p{N} '-]*?(?:\\s*(?:,|\\band\\b|&)+\\s*\\p{Lu}[\\p{L}\\p{N} '-]*?)+)(?=\\s*(?:[.;]|$))`,
          'u',
        ),
      );
      const byKind =
        eachOf !== undefined
          ? undefined
          : w.take(
              new RegExp(
                `\\binto\\s+((?:(?:an?|the)\\s+)?(?!(?:${NUM_RE}|two|three|four|five|six|even|equal|mixed|small|big|random)\\b)\\p{L}+\\s+(?:team|group|crew|squad)(?:\\s*(?:,|and|&)+\\s*(?:(?:an?|the)\\s+)?\\p{L}+\\s+(?:team|group|crew|squad))+)`,
                'iu',
              ),
            );
      const howMany = eachOf !== undefined ? null : new RegExp(`\\b(${NUM_RE})\\s+(?:\\p{L}+\\s+)?(?:${GROUPS})\\b`, 'iu').exec(plain);
      const asMany = (m: RegExpExecArray) =>
        !/^\s*(?:leads?|captains?|are|is|will|heads?|runs?|hosts?)\b/i.test(w.text.slice(m.index + m[0].length)) &&
        (howMany === null || count(howMany[1]!) === m[1]!.split(/\s*(?:,|\band\b|&)+\s*/).filter((x) => x !== '').length);
      const called =
        w.take(
          new RegExp(
            `(?:\\b(?:into|in|to|across)\\s+)?(?:(?:the|two|three|four|five|six|\\d)\\s+)*(?:${BIG}\\s+)*(?:${GROUPS}|\\p{L}+s)?\\s*(?:called|named|:)\\s*(\\p{Lu}[\\p{L}\\p{N}-]*(?:\\s*(?:,|and|&)+\\s*\\p{Lu}[\\p{L}\\p{N}-]*)+)`,
            'u',
          ),
          asMany,
        ) ??
        w.take(
          new RegExp(
            `\\b(?:into|between|across|to|in)\\s+(?:the\\s+)?(\\p{Lu}[\\p{L}\\p{N}-]*(?:\\s*(?:,|and|&)+\\s*\\p{Lu}[\\p{L}\\p{N}-]*)+)\\s+(?:${GROUPS})`,
            'u',
          ),
          asMany,
        );
      if (eachOf !== undefined) {
        groupNames = eachOf[2]!.split(/\s*(?:,|\band\b|&)+\s*/).filter((x) => x !== '');
        size = count(eachOf[1]!);
        word = 'Place';
      } else if (byKind !== undefined) {
        groupNames = byKind[1]!
          .split(/\s*(?:,|\band\b|&)+\s*/)
          .filter((x) => x !== '')
          .map((x) => cap(x.replace(/^(?:an?|the)\s+/i, '').toLowerCase()));
        word = 'Team';
      } else if (called !== undefined) {
        groupNames = called[1]!.split(/\s*(?:,|\band\b|&)+\s*/).filter((x) => x !== '');
        word = 'Group';
      } else {
        const n = w.take(
          new RegExp(
            `(?:\\b(?:into|in|at|to|across|over)\\s+)?(?:(?:the|our|about|roughly|exactly)\\s+)*\\b(\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\\s+(?:${BIG}\\s+)*(?:(?!(?:of|per|a|an|at|on|in|to|each|every|for|and|or|people|persons?|guests|kids|children|members|staff|seats?)\\b)\\p{L}+\\s+)?(${GROUPS})\\b`,
            'iu',
          ),
        );
        if (n !== undefined) {
          many = count(n[1]!);
          word = single(n[2]!);
        } else {
          const p =
            w.take(/\b(?:into|in|up\s+in|to)?\s*(?:random\s+)?(pairs?|twos|threes|fours|fives|sixes)\b/i) ??
            (/\bpair\b|\bbudd(?:y|ies)\b|\bmatch\b/i.test(plain) ? (['', 'pairs'] as unknown as RegExpExecArray) : undefined);
          if (p !== undefined) {
            size = NUMW[p[1]!.toLowerCase()] ?? 2;
            word = /pair/i.test(p[1]!) ? 'Pair' : 'Group';
          } else {
            // "into the rooms", "at the tables": a list of them, with how many fit
            const g = w.take(
              new RegExp(
                `\\b(?:into|in|at|to|across|on|over)\\s+(?:(?:the|our|their|available|free|different|right|breakout|\\p{L}+)\\s+){0,3}?(${GROUPS})\\b(?!\\s*\\d)`,
                'iu',
              ),
            );
            const label = g === undefined ? undefined : stem(g[1]!.toLowerCase());
            const s = label === undefined ? undefined : seen.find((x) => x.d.id !== list?.d.id && stemsOf(x.d.label).includes(label));
            word = g === undefined ? (/\b(?:seat|sit|table)/i.test(plain) ? 'Table' : 'Group') : single(g[1]!);
            if (s !== undefined) {
              const room = s.facts.find(
                (f) =>
                  f.number >= 0.6 &&
                  /\b(?:capacity|seats?|places?|size|max(?:imum)?|room\s+for|fits?|sleeps?|beds?|people|holds?)\b/i.test(f.header),
              );
              places = { about: s.d.id, where: [], ...(room !== undefined ? { room: room.header } : {}) } as Side;
              placeList = s;
            } else {
              guessed.push('size');
              size = word === 'Table' ? 8 : 4;
            }
          }
        }
      }
    }
  }

  // ---- the rules --------------------------------------------------------------------------------------------------------------------
  const seats = placeNames ?? (groupNames ?? placeList?.names.map((n) => n.label) ?? undefined)?.map((n) => ({ id: n, label: n }));
  const ctx: RuleContext = {
    kind,
    today: o.today,
    units,
    // a column that says when somebody can is about days, and sorts nobody
    facts: facts.filter((f) => !(list?.free ?? []).some((x) => x.column === f.header)),
    ...(seats !== undefined ? { places: seats } : {}),
    nouns: [list?.d.label ?? '', placeList?.d.label ?? ''].flatMap((l) => l.toLowerCase().split(/[^\p{L}]+/u)).filter((x) => x.length > 3),
    parts: parts.flatMap((p) => (p.name !== undefined ? [p.name] : [])),
    ...(/\b(?:balanced?|even(?:ly)?|equal(?:ly)?|fair(?:ly)?|mix(?:ed)?)\b[^,.;]{0,40}\bby\b/i.test(plain)
      ? { balanced: true as const }
      : {}),
    ...(word !== undefined ? { word } : {}),
    ...(span !== undefined ? { span: { from: span.from, to: span.to } } : {}),
  };
  const matches: Rule[] = [];
  if (kind === 'share' && placeList !== undefined && places !== undefined && size === undefined) {
    const room = placeList.facts.find(
      (f) => f.number >= 0.6 && /\b(?:capacity|seats?|places?|spaces?|max(?:imum)?|room\s+for|fits?|beds?|limit)\b/i.test(f.header),
    );
    if (
      room !== undefined &&
      w.take(
        /(?:(?:no\s+more\s+than|as\s+many\s+as|up\s+to|but)\s+)*(?:there\s+(?:are|is)\s+|the\s+|enough\s+)*\b(?:capacity|seats?|places?|spaces?|room|limits?|fits?)\b/i,
      ) !== undefined
    )
      places = { ...places, room: room.header } as Side;
  }
  if (kind === 'share' && placeList !== undefined && list !== undefined) {
    const own = new Columns(placeList.facts);
    const cells = (f: ColumnFact | undefined, of: ListSeen) =>
      new Set(
        valuesOf(of.d, f?.key)
          .flatMap((v) => v.toLowerCase().split(/\s*[,;/&]\s*/))
          .filter((v) => v !== ''),
      );
    const m = w.take(
      new RegExp(`(?:(?:and|match(?:ed|ing)?|according)\\s+)*(?:by|to|on)\\s+(?:their\\s+|the\\s+|matching\\s+)?(${own.re})`, 'iu'),
      (x) => {
        const h = placeList.facts.find((f) => f.header === own.header(x[1]!));
        const theirs = cells(h, placeList);
        const best = list.facts
          .map((f) => ({ f, n: [...cells(f, list)].filter((v) => theirs.has(v)).length, k: cells(f, list).size }))
          .filter((y) => y.n >= 2 && y.n >= y.k * 0.5)
          .sort((a, b) => b.n - a.n)[0];
        if (h === undefined || best === undefined) return false;
        matches.push({ id: 'm1', kind: 'match', column: best.f.header, with: h.header });
        return true;
      },
    );
    if (
      m === undefined &&
      /\b(?:good\s+at|qualified|trained|skilled|suited|speciali[sz]\p{L}*|who\s+(?:can|knows?)|able\s+to|the\s+right\s+(?:person|one|people))\b/iu.test(
        plain,
      )
    ) {
      const best = placeList.facts
        .flatMap((h) =>
          list.facts.map((f) => ({
            h,
            f,
            n: [...cells(f, list)].filter((v) => cells(h, placeList).has(v)).length,
            k: cells(f, list).size,
          })),
        )
        .filter((y) => y.n >= 2 && y.n >= y.k * 0.5)
        .sort((a, b) => b.n - a.n)[0];
      if (best !== undefined) matches.push({ id: 'm1', kind: 'match', column: best.f.header, with: best.h.header });
    }
  }
  const r = readRules(w, ctx);
  const rules: Rule[] = [...r.rules, ...matches];
  // "give Ana the north ones, share out the others": the others are on the plan too
  if (kind === 'share' && who !== undefined)
    for (const x of rules)
      if (x.kind === 'only' && 'column' in x.who) {
        const { column, values } = x.who;
        const where: readonly Cond[] = who.side.where.filter(
          (y) => !(y.column === column && values.some((v) => String(y.value ?? '').toLowerCase() === v.toLowerCase())),
        );
        if (where.length < who.side.where.length && /\b(?:others?|rest|remaining|remainder)\b/i.test(plain))
          who = { ...who, side: { ...who.side, where } };
      }
  // "the vegans at table one, everybody else anywhere", "everyone from Porto with someone from Lyon": what a rule says of some leaves the others in
  if (kind === 'groups' && who !== undefined) {
    const said = rules.flatMap((x) =>
      'who' in x && x.who !== undefined && 'column' in x.who ? [x.who.column] : x.kind === 'apart' && 'column' in x.by ? [x.by.column] : [],
    );
    const where: readonly Cond[] = who.side.where.filter((y) => !said.includes(y.column));
    if (where.length < who.side.where.length) who = { ...who, side: { ...who.side, where } };
  }
  // "no more than three each" is how many one of them gets
  if (r.groups !== undefined && kind === 'groups') {
    many = r.groups;
    if (guessed.includes('size')) {
      size = undefined;
      guessed.splice(guessed.indexOf('size'), 1);
    }
  }
  if (kind === 'share' || kind === 'groups')
    for (const x of rules.filter((y) => y.kind === 'most' && y.who === undefined && y.where === undefined)) {
      if (x.kind === 'most') size = Math.min(size ?? x.n, x.n);
      rules.splice(rules.indexOf(x), 1);
    }
  // somebody who is given something by name gets it, whoever else shares the rest
  if (places?.only !== undefined) {
    const more = rules.flatMap((x) => ('where' in x ? (x.where?.cols ?? []) : [])).filter((x) => !places!.only!.includes(x));
    if (more.length > 0) places = { ...places, only: [...new Set([...places.only, ...more])] };
  }
  if (r.size !== undefined && (size === undefined || guessed.includes('size'))) {
    size = r.size;
    const g = guessed.indexOf('size');
    if (g >= 0) guessed.splice(g, 1);
  }
  // "split by voice into groups": as many groups as there are voices
  const by = rules.find((x) => x.kind === 'together' && 'column' in x.by);
  if (kind === 'groups' && guessed.includes('size') && by?.kind === 'together' && 'column' in by.by) {
    const { column } = by.by;
    const k = new Set(
      valuesOf(list!.d, facts.find((f) => f.header === column)?.key)
        .map((v) => v.trim().toLowerCase())
        .filter((v) => v !== ''),
    ).size;
    if (k >= 2 && k <= (/\b(?:one|an?)\s+\p{L}+\s+(?:per|for\s+(?:each|every))\b/iu.test(plain) ? 60 : 12)) {
      many = k;
      size = undefined;
      guessed.splice(guessed.indexOf('size'), 1);
    }
  }
  const ruleId = (() => {
    let k = rules.length;
    return () => `r${++k}`;
  })();
  if (/\bmix(?:ed)?\b/i.test(w.text) && kind === 'groups' && !rules.some((x) => x.kind === 'mix')) {
    // "mixed", and by nothing: what the list sorts its people by
    w.text = w.text.replace(/\b(?:well\s+)?mix(?:ed)?(?:\s+up)?\b/gi, ' ');
    const f = facts
      .filter(
        (x) =>
          (x.values?.length ?? 0) >= 2 &&
          (x.values?.length ?? 0) <= 12 &&
          !list!.free.some((c) => c.column === x.header) &&
          x.number < 0.6 &&
          x.date < 0.5 &&
          x.filled >= 0.6 &&
          !x.values!.every((v) => /^(?:yes|no|y|n|true|false|x|)$/i.test(v.trim())),
      )
      .sort((a, b) => Number(SORTED_BY.test(b.header)) - Number(SORTED_BY.test(a.header)) || a.values!.length - b.values!.length)[0];
    if (f !== undefined) rules.push({ id: ruleId(), kind: 'mix', column: f.header });
  }
  // what belongs together and is more than one place holds is kept to as few places as can be
  for (const [i, x] of rules.entries())
    if (x.kind === 'together' && 'column' in x.by && kind === 'share') rules[i] = { id: x.id, kind: 'same', column: x.by.column };
  if ((kind === 'shifts' || kind === 'turns') && !rules.some((x) => x.kind === 'even')) rules.push({ id: ruleId(), kind: 'even' });
  if (kind === 'turns') rules.push({ id: ruleId(), kind: 'spaced' });

  // ---- what was not said --------------------------------------------------------------------------------------------------------------
  const n = dayNo(o.today);
  if (kind === 'shifts') {
    if (span === undefined) {
      const mon = n - ((n + 3) % 7) + 7;
      span = { from: isoOf(mon), to: isoOf(mon + 6), said: '' };
      guessed.push('when');
    }
    const cells = list?.free.find((f) => f.how === 'can');
    if (days === undefined && span.from !== span.to && span.days === undefined) {
      // the days the list says people can are days there is something; without any, a working week
      const can =
        cells === undefined
          ? []
          : valuesOf(list!.d, facts.find((f) => f.header === cells.column)?.key).flatMap((v) => cellFree(v, o.today)?.days ?? []);
      const all = [...new Set([...can, ...r.needs.flatMap((x) => x.days ?? [])])];
      const short = dayNo(span.to) - dayNo(span.from) < 5;
      // where somebody is there at night, it goes on at the weekend too
      const ends =
        span.until !== true &&
        span.said !== '' &&
        /\d\D*(?:-|–|to|until|till|and|through)\D*\d/i.test(span.said) &&
        [span.from, span.to].some((d) => weekday(d) === 0 || weekday(d) === 6);
      // so it does where the first or the last of its days is one
      const round = ends || parts.some((p) => /^night/i.test(p.name ?? ''));
      days =
        short || round || (list === undefined && /\b(?:a|per|each|every)\s+day\b/i.test(plain))
          ? undefined
          : all.some((d) => d === 0 || d === 6)
            ? [1, 2, 3, 4, 5, 6, 0].filter((d) => (d !== 0 && d !== 6) || all.includes(d))
            : [1, 2, 3, 4, 5];
      if (!short) guessed.push('days');
    }
    if (r.shut.length > 0) days = (days ?? [0, 1, 2, 3, 4, 5, 6]).filter((d) => !r.shut.includes(d));
    if (tasks && !/\b(?:every|each|per|a)\s+day\b|\bdaily\b/i.test(plain)) {
      const from = guessed.includes('when') || span.until === true ? isoOf(n - ((n + 3) % 7) + 7) : span.from;
      const weeks = Math.max(4, parts.length, units.length);
      span = {
        from,
        to: guessed.includes('when') || dayNo(span.to) - dayNo(from) < 7 ? isoOf(dayNo(from) + 7 * weeks - 1) : span.to,
        said: '',
      };
      days = [weekday(from)];
      every = 'week';
      for (const g of ['days', 'need'] as const) if (guessed.includes(g)) guessed.splice(guessed.indexOf(g), 1);
    }
    const base = r.need ?? (tasks ? 1 : (who?.side.only?.length ?? units.length) >= 6 ? 2 : 1);
    const own = daysOf({
      kind,
      name: '',
      who: { where: [] },
      from: span.from,
      to: span.to,
      ...(days !== undefined ? { days } : {}),
      free: [],
      rules: [],
    });
    const said = (p: Part | undefined) =>
      own.every((d) =>
        r.needs.some(
          (x) => (x.part === undefined || x.part === p?.name) && (x.days?.includes(weekday(d)) ?? true) && (x.dates?.includes(d) ?? true),
        ),
      );
    if (r.need === undefined && !tasks && !(parts.length > 0 ? parts : [undefined]).every(said)) guessed.push('need');
    if (parts.length === 0) parts = [{ need: base }];
    parts = parts.map((p) => {
      const own = r.needs.find((x) => x.part !== undefined && x.part === p.name && x.days === undefined && x.dates === undefined);
      return { ...p, need: own?.n ?? said2?.[parts.indexOf(p)] ?? base };
    });
    if (said2 !== undefined && guessed.includes('need')) guessed.splice(guessed.indexOf('need'), 1);
  }
  const needs = r.needs.filter((x) => x.days !== undefined || x.dates !== undefined || !parts.some((p) => p.name === x.part));
  if (kind === 'turns') {
    const start = w.take(
      new RegExp(`\\b(?:starting|beginning|from)\\s+(?:on\\s+|with\\s+)?(\\p{L}+(?:\\s+\\d{1,2})?|\\d{1,2}\\s+\\p{L}+)`, 'iu'),
      (m) => oneDay(m[1]!, o.today) !== undefined,
    );
    const first =
      begins !== undefined
        ? begins
        : start !== undefined
          ? oneDay(start[1]!, o.today)!
          : span !== undefined && span.until !== true
            ? span.from
            : undefined;
    const mon = isoOf(n - ((n + 3) % 7) + 7);
    const from =
      first ??
      (every === 'week'
        ? onDay !== undefined && onDay >= 0
          ? isoOf(n + ((onDay - weekday(o.today) + 7) % 7 || 7))
          : mon
        : every === 'month'
          ? isoOf(dayNo(`${o.today.slice(0, 7)}-01`) + 31)
              .slice(0, 8)
              .concat('01')
          : isoOf(n + 1));
    const at = first !== undefined && onDay !== undefined && onDay >= 0 ? isoOf(dayNo(first) + ((onDay - weekday(first) + 7) % 7)) : from;
    const to = span !== undefined ? span.to : undefined;
    if (to === undefined && times === undefined) {
      times =
        every === 'day'
          ? 10
          : Math.max(4, Math.min(60, Math.ceil(Math.max(who?.side.only?.length ?? units.length, 4) / (need ?? r.need ?? 1))));
      guessed.push('when');
    }
    span = { from: at, to: to ?? isoOf(dayNo(at) + 400), said: span?.said ?? '' };
    if (every === 'day')
      days =
        onDay === -1 || r.shut.length > 0
          ? r.shut.length > 0
            ? [0, 1, 2, 3, 4, 5, 6].filter((d) => !r.shut.includes(d))
            : [1, 2, 3, 4, 5]
          : undefined;
    parts = [{ need: need ?? r.need ?? 1 }];
  }
  if (kind === 'slots') {
    if (span === undefined) {
      const mon = n - ((n + 3) % 7) + 7;
      span = { from: isoOf(mon), to: isoOf(mon), said: '' };
      guessed.push('when');
    } else if (span.from !== span.to && days === undefined && span.days === undefined) days = [1, 2, 3, 4, 5];
  }
  const total = units.length;
  if (kind === 'slots' && window!.end === undefined) {
    const each = step!.minutes + (step!.gap ?? 0);
    window = {
      start: window!.start,
      end: Math.min(1440, window!.start + each * Math.max(1, slotCount ?? Math.ceil(total / (atOnce ?? 1))) - (step!.gap ?? 0)),
    };
  }
  // everybody in three sittings: as many at once as it takes
  if (kind === 'slots' && slotCount !== undefined && atOnce === undefined) atOnce = Math.max(1, Math.ceil(total / slotCount));
  const free: readonly FreeColumn[] = timed
    ? (list?.free ?? []).filter((f) => kind === 'shifts' || (f.how !== 'most' && f.how !== 'least'))
    : [];

  const activity = kind === 'turns' ? turnName(plain) : undefined;
  const name = nameOfPlan(kind, plain, { word, activity, list: list?.d.label });
  const known = new Set([
    ...stemsOf(name),
    ...parts.flatMap((x) => stemsOf(x.name ?? '')),
    ...stemsOf(list?.d.label ?? ''),
    ...stemsOf(placeList?.d.label ?? ''),
    ...(who?.side.where ?? []).flatMap((c: Cond) => [
      ...stemsOf(c.column),
      ...stemsOf(String(c.value ?? '')),
      ...(c.or ?? []).flatMap((v) => stemsOf(String(v))),
    ]),
    ...(who?.side.only ?? []).flatMap(stemsOf),
    ...(who?.side.names ?? []).flatMap(stemsOf),
  ]);
  const spare = new Set(
    'alternate alternating rota roster rosters shift shifts schedule timetable plan duty duties cover coverage staffing line up seating table tables chart arrangement group groups team teams pair pairs split divide share seat put assign allocate distribute turn turns take takes taking rotate rotation rotating different new person slot slots appointment appointments book offer fair fairly even evenly equal equally random randomly week weeks day days month months next this everyone everybody people staff guests guest member members our we us colleague colleagues whole them they figure start starting starts early late possible sure make create draw draft prepare organise organize schedule generate until working work works working job jobs fit arrange build produce suggest propose quick quickly nice good simple best other others who sits where when each half hour hours minutes minute time times room rooms total way sort order please thanks thank swap swaps change changes changing round'
      .split(' ')
      .map(stem),
  );
  // a number that was said and used for nothing is the surest sign that something was misread
  const total2 = String(units.length);
  for (const m of w.text.matchAll(
    new RegExp(
      `(?<![\\p{L}\\p{N}:./-])(\\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|twice)(?![\\p{L}\\p{N}:/-])(?:\\s+(\\p{L}{3,}))?`,
      'giu',
    ),
  )) {
    if (String(count(m[1]!)) === total2) continue;
    doubts.push(`${m[1]!}${m[2] !== undefined && !GLUE.has(m[2].toLowerCase()) ? ` ${m[2]}` : ''}`);
  }
  const unknownStems = new Set([...r.unknown, ...r.twice].flatMap(stemsOf));
  for (const x of w.text.split(/[^\p{L}\p{N}'-]+/u)) {
    const t = x.toLowerCase().replace(/'s$/, '');
    if (
      t.length > 2 &&
      !/^\d/.test(t) &&
      !GLUE.has(t) &&
      !DOING.has(t) &&
      !known.has(stem(t)) &&
      !spare.has(stem(t)) &&
      !unknownStems.has(stem(t)) &&
      !doubts.includes(t)
    )
      doubts.push(t);
  }
  const spec: PlanSpec = {
    kind,
    name,
    who: who?.side ?? { where: [] },
    ...(span !== undefined && timed ? { from: span.from, to: span.to } : {}),
    ...(days !== undefined ? { days } : {}),
    ...(r.closed.length > 0 ? { closed: r.closed } : {}),
    ...(kind === 'shifts' || kind === 'turns' ? { parts } : {}),
    ...(kind === 'shifts' && needs.length > 0 ? { needs } : {}),
    ...(word !== undefined ? { word } : {}),
    ...(many !== undefined ? { count: many } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(groupNames !== undefined ? { places: { where: [], names: groupNames } } : places !== undefined ? { places } : {}),
    ...(kind === 'slots'
      ? {
          start: window!.start,
          end: window!.end!,
          minutes: step!.minutes,
          ...(step!.gap !== undefined ? { gap: step!.gap } : {}),
          ...(atOnce !== undefined && atOnce > 1 ? { atOnce } : {}),
        }
      : {}),
    ...(kind === 'shifts' && every === 'week' ? { every, ...(units.length < parts.length ? { twice: true as const } : {}) } : {}),
    ...(kind === 'turns'
      ? {
          every: every!,
          ...(onDay !== undefined && onDay >= 0 && every === 'week' ? { weekday: onDay } : {}),
          ...(times !== undefined ? { times } : {}),
        }
      : {}),
    free,
    rules,
  };
  return {
    spec,
    ...(who?.lists !== undefined ? { lists: who.lists } : {}),
    guessed: [...new Set(guessed)],
    unknown: r.unknown,
    twice: r.twice,
    doubts: [...new Set([...r.doubts, ...doubts])].slice(0, 8),
  };
}
/** Twelve hours from morning to evening are the day, and what goes on past midnight is the night. */
const dayPart = (m: number, to: number): string =>
  to <= m ? 'Night' : to - m >= 600 && m < 660 ? 'Day' : m < 660 ? 'Morning' : m < 1020 ? 'Afternoon' : m < 1260 ? 'Evening' : 'Night';
function turnName(text: string): string | undefined {
  const END =
    '(?=\\s*(?:[,.;]|$|\\b(?:every|each|until|till|for\\s+the\\s+next|from|starting|a\\s+(?:different|new)|one\\s+person|between|among|weekly|daily|on\\s+(?:mon|tue|wed|thu|fri|sat|sun)|next|in\\s+(?:turn|our|the|my)|at\\s+(?:our|the))\\b))';
  const lead = /^\s*([\p{L}][\p{L}\p{N}\s'-]{2,36})\s*:/u.exec(text)?.[1]?.trim();
  const m =
    new RegExp(`\\balternat(?:e|es|ing)\\s+(?:the\\s+|our\\s+)?(\\p{L}[\\p{L}\\s'-]{2,40}?)${END}`, 'iu').exec(text) ??
    new RegExp(
      `\\b(?:rota|roster|schedule|plan)\\s+for\\s+(?:the\\s+|our\\s+)?(\\p{L}[\\p{L}\\s'-]{2,30}?)(?=\\s*(?:[:,.;]|$|\\b(?:every|each|until|next|with|between|among|one|two|from)\\b))`,
      'iu',
    ).exec(lead ?? text) ??
    new RegExp(
      `\\btak(?:e|es|ing)\\s+(?:it\\s+in\\s+)?turns?\\s+(?:(?:at|with|on|doing|to|in|for|being)\\s+)?(?:the\\s+|our\\s+)?(\\p{L}[\\p{L}\\s'-]{2,40}?)${END}`,
      'iu',
    ).exec(text) ??
    new RegExp(`\\bshar(?:e|ing)\\s+(?:out\\s+)?(?:the\\s+|our\\s+)?(\\p{L}[\\p{L}\\s'-]{2,40}?)${END}`, 'iu').exec(text) ??
    new RegExp(`\\brotat(?:e|es|ing)\\s+(?:the\\s+|our\\s+|who\\s+(?:does\\s+|is\\s+)?)?(\\p{L}[\\p{L}\\s'-]{2,40}?)${END}`, 'iu').exec(
      text,
    ) ??
    new RegExp(
      `\\bwho\\s+(?:does|brings?|is\\s+on|leads?|runs?|takes?|cleans?|opens?|makes?|buys?|hosts?)\\s+(?:the\\s+|our\\s+)?(\\p{L}[\\p{L}\\s'-]{2,40}?)${END}`,
      'iu',
    ).exec(text) ??
    /\b(\p{L}+(?:\s+\p{L}+)?)\s+(?:rota|roster|rotation|duty)\b/iu.exec(text);
  // "a cleaning rota for the flat" is called by the cleaning
  const plainOne = /(?<![\p{L}-])([\p{L}-]{4,})\s+(?:rota|roster|rotation|duty)\b/iu.exec(text)?.[1];
  if (
    plainOne !== undefined &&
    !GLUE.has(plainOne.toLowerCase()) &&
    !PEOPLE.test(plainOne) &&
    !/^(?:make|weekly|daily|monthly|create|simple|fair|this|that|need|want|draw|plan|weeks?|week's|month's|year's|shift)$/i.test(plainOne)
  )
    return cap(plainOne.toLowerCase());
  const s = m?.[1]?.trim();
  const t = s?.replace(/\s+(?:this|next|for|in|until)\s+.*$/i, '');
  if (t !== undefined && t !== s && t.length > 2 && !PEOPLE.test(t) && !GLUE.has(t.toLowerCase())) return cap(t);
  return s === undefined || GLUE.has(s.toLowerCase()) || /^(?:a|an|the|make|weekly|daily|monthly|create|new)\b/i.test(s) || PEOPLE.test(s)
    ? undefined
    : cap(s).slice(0, 40);
}
/** What it is about, where it begins with it: "Front desk next week: …", "Car pool for next week, …", "Oral exams, 25 minutes …". */
function topicOf(text: string): string | undefined {
  const first = text.split(/[:,.;?]/)[0]!;
  const t = squeeze(
    first
      .replace(
        new RegExp(`^\\W*(?:${MAKE}|please|arrange|put|let\\s+us|split|divide|assign|staff|cover)\\s+(?:the\\s+|our\\s+|an?\\s+)?`, 'i'),
        '',
      )
      .replace(
        new RegExp(
          `\\b(?:for\\s+)?(?:the\\s+)?(?:next|this|coming)\\s+(?:${NUM_RE}\\s+)?(?:${DAY_RE}|week|weekend|month|weeks|months)\\b.*$`,
          'i',
        ),
        '',
      )
      .replace(
        new RegExp(
          `\\b(?:on|from|for|in)\\s+(?:${DAY_RE}|\\d|january|february|march|april|may|june|july|august|september|october|november|december).*$`,
          'i',
        ),
        '',
      ),
  );
  const w = t.split(' ');
  if (
    t === '' ||
    w.length > 3 ||
    !/^\p{L}[\p{L}' -]*$/u.test(t) ||
    GLUE.has(w[0]!.toLowerCase()) ||
    PEOPLE.test(t.replace(/\b(?:team|crew|staff|class)\b/gi, '')) ||
    new RegExp(`\\b(?:who|which|what|${GROUPS}|${NUM_RE}|${ROTA}|slots?|turns?|people|everyone|everybody|${DAY_RE})\\b`, 'i').test(t) ||
    /^(?:i|we|you|make|do|staff|set|give|take|book|draw|have|let)\b/i.test(t)
  )
    return undefined;
  return cap(t.toLowerCase());
}
function nameOfPlan(
  kind: PlanKind,
  text: string,
  o: { readonly word: string | undefined; readonly activity: string | undefined; readonly list: string | undefined },
): string {
  // "Parents evening: ten minutes for …"
  const lead = /^\s*([\p{L}][\p{L}\p{N}\s'-]{2,36})\s*:/u.exec(text)?.[1]?.trim();
  const lead2 = lead === undefined ? undefined : topicOf(lead);
  if (lead2 !== undefined && kind !== 'groups') return lead2;
  if (lead !== undefined && !new RegExp(`\\b(?:${MAKE}|for|next|this)\\b`, 'iu').test(lead) && !PEOPLE.test(lead)) return cap(lead);
  if (kind === 'turns') return o.activity !== undefined ? o.activity : (topicOf(text) ?? 'Turns');
  if (kind === 'slots')
    return cap(
      /\b(interviews?|appointments?|calls?|meetings?|check-?ins?|viewings?|auditions?|reviews?|one[\s-](?:to|on)[\s-]ones?|visits?|presentations?|talks?|speeches|toasts?|demos?|performances?|lessons?|consultations?|sessions?)\b/i
        .exec(text)?.[1]
        ?.toLowerCase()
        .replace(/([^s])$/, '$1s') ??
        topicOf(text)?.toLowerCase() ??
        'times',
    );
  if (kind === 'groups') {
    const own = new RegExp(`\\b(\\p{L}{4,})\\s+(${MANY_GROUPS})\\b`, 'iu').exec(text);
    if (
      own !== null &&
      !new RegExp(
        `^(?:${BIG}|into|about|roughly|three|four|five|seven|eight|nine|their|these|those|with|from|make|draw|create|form|build)$`,
        'i',
      ).test(own[1]!)
    )
      return cap(own[0].toLowerCase());
  }
  if (kind === 'groups')
    return o.word === 'Table'
      ? 'Seating'
      : o.word === undefined || o.word === ''
        ? 'Groups'
        : /(?:s|x|ch|sh)$/.test(o.word)
          ? `${o.word}es`
          : `${o.word}s`;
  if (kind === 'share') return 'Who does what';
  const doing =
    /^\W*(?:(?:make|plan|do|sort\s+out|arrange|organi[sz]e|share)\s+(?:the\s+|our\s+|an?\s+)?)?((?:\p{L}+\s+)?(?:walking|watering|feeding|cleaning|cooking|sitting|driving|opening|closing))\b/iu.exec(
      text,
    )?.[1];
  if (doing !== undefined && !/\b(?:rota|roster)\b/i.test(text)) return cap(doing.toLowerCase());
  if (!/\b(?:rota|roster|timetable|on[\s-]call|line-?\s?up|cover)\b/i.test(text)) {
    const own = topicOf(text);
    if (own !== undefined) return own;
  }
  const m =
    /(?<!['’\p{L}])((?:[\p{L}-]+\s+)?)(rota|roster|timetable|duty\s+(?:rota|list|roster|plan)|on[\s-]call|line-?\s?up|cover)\b/iu.exec(
      text,
    );
  const first = m?.[1]?.trim().toLowerCase() ?? '';
  const at = m === null ? /\bon\s+the\s+(\p{L}{3,20})\b/iu.exec(text)?.[1] : undefined;
  if (at !== undefined && !/^(?:team|first|last|same|early|late|list|weekends?)$/i.test(at)) return cap(at.toLowerCase());
  return cap(
    `${first !== '' && !GLUE.has(first) && !new RegExp(`^(?:${MAKE}|weekly|monthly|daily|new|weeks?|shift|staff)$`, 'i').test(first) && !/'s$/.test(first) ? `${first} ` : ''}${(m?.[2] ?? 'rota').toLowerCase()}`,
  );
}
export { weekOf };
export type { Need };
