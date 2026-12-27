/**
 * ADR 0149 — the rules somebody says with a plan, or later: who cannot when, who goes with whom, how many at most, what every shift needs.
 * Each is read by its own words; what is said of somebody the list does not know is kept, and said back.
 */
import type { ColumnFact } from '@xo/understanding';
import { ALL, dayNo, isoOf, type Pick, type Rule, type Spot } from './model.js';
import { partName, alike } from './free.js';
import type { Need, Part, PlanKind } from './spec.js';
import { count, DAY_RE, dayOf, NUM_RE, oneDay, spanIn, weekdaysIn } from './when.js';
import { Columns, listOf, Names, several, Sorts, type Named, type Said } from './words.js';

export interface RuleContext {
  readonly kind: PlanKind;
  readonly today: string;
  /** Those who are put somewhere. */
  readonly units: readonly Named[];
  readonly facts: readonly ColumnFact[];
  /** Groups that have names; people who are given things. */
  readonly places?: readonly Named[];
  readonly parts: readonly string[];
  /** What the list calls those on it: "three drivers a day". */
  readonly nouns?: readonly string[];
  readonly word?: string;
  /** "Balanced teams by rating": what stands after "by" is spread, and does not hold them together. */
  readonly balanced?: true;
  /** The days of the plan, where a day of the week means one of them. */
  readonly span?: { readonly from: string; readonly to: string };
  /** Said of a plan that stands: a day of the week is the one in it. */
  readonly later?: true;
}
type Bare = Rule extends infer R ? (R extends Rule ? Omit<R, 'id'> : never) : never;
export interface RulesRead {
  readonly rules: readonly Rule[];
  readonly needs: readonly Need[];
  /** How many everywhere. */
  readonly need?: number;
  readonly size?: number;
  /** As many groups as there are people who lead one. */
  readonly groups?: number;
  readonly closed: readonly string[];
  readonly shut: readonly number[];
  /** Said by name, and on no list here. */
  readonly unknown: readonly string[];
  /** Said by a name that more than one of them has. */
  readonly twice: readonly string[];
  readonly doubts: readonly string[];
}
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE = `(?:\\d{4}-\\d{2}-\\d{2}|(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|the\\s+\\d{1,2}(?:st|nd|rd|th)\\b)`;
const WORK =
  '(?:\\s+(?:to\\s+)?(?:work(?:s|ing)?|do(?:es|ing)?|make|come|be|like|cover(?:ing)?|take|have|get|here|there|in|available|free|on|sit|coming|put|scheduled|rostered|given|start|open|close|want(?:s)?|able|around|join))*';
const CANT = `(?:(?:can(?:'t|\\s?not)|won't|will\\s+not|must(?:n't|\\s+not)|should(?:n't|\\s+not)|does(?:n't|\\s+not)|do(?:n't|\\s+not)|is(?:n't|\\s+not)|are(?:n't|\\s+not)|could(?:n't|\\s+not))${WORK}|never${WORK}|not(?:\\s+(?:available|in|working|free|here))?|(?:(?:is|are|will\\s+be|'s|'re|was)\\s+)?(?:off(?:\\s+(?:sick|work|ill))?|away|out(?:\\s+of\\s+(?:the\\s+)?office)?|unavailable|ill|sick|poorly|unwell|busy|abroad|absent|on\\s+(?:holiday|leave|vacation|annual\\s+leave|a\\s+course|training|a\\s+trip|sick\\s+leave))|(?:has|have|got|caught)\\s+(?:the\\s+|a\\s+)?(?:flu|cold|fever|covid|bug|migraine|stomach\\s+\\p{L}+)(?:\\s+(?:and|so)\\s+(?:is\\s+)?(?:off|out|away|can't\\s+(?:come|work|make\\s+it)|won't\\s+be\\s+in))?|(?:has|have|needs?|wants?|gets?|takes?)\\s+(?:the\\s+|a\\s+)?(?:day\\s+off|time\\s+off|off|holidays?|leave)|calls?\\s+in\\s+sick|called\\s+in\\s+sick)`;
const ONLY = `(?:(?:can|is|are|works?|does|wants?|available|free|comes?)\\s+)*only(?:\\s+(?:works?|do(?:es)?|can|available|free|come|comes|wants?|be|on|in|get|gets|has|take|takes|work))*`;
const MUST_BE = `(?:(?:is|are|must|should|has|have|needs?|will|wants?|would\\s+like|would\\s+rather|likes?|prefers?|got|gets?|goes?|does|do|takes?|works?|covers?|leads?|opens?|closes?|sits?|to|be|work|sit|go|do|take|cover|put|scheduled|definitely|always|working|there|in|at|please)\\s+)*(?:on|at|in|for)?`;
const NOBODY = '(?:no\\s?-?one|nobody|none(?:\\s+of\\s+(?:them|us|the\\s+\\p{L}+))?|not\\s+any(?:one|body))';
const EVERY =
  '(?:every(?:one|body)|each(?:\\s+(?:person|one|of\\s+(?:them|us)|member|\\p{L}+er))?|all(?:\\s+of\\s+them)?|people|they|per\\s+person|staff)';

export interface Grammar {
  readonly names: Names;
  readonly seats: Names;
  readonly cols: Columns;
  readonly kinds: Sorts;
  readonly partRe: string;
  readonly word: string;
  readonly SPOT: string;
  readonly SUBJ: string;
  readonly NM: string;
  readonly VAL: string;
  readonly spotOf: (said: string) => Spot | undefined;
  readonly pickOf: (said: string) => Pick | undefined;
}
/** The words for people, places and days of one plan, as the rules and the changes to it are said with them. */
export function grammar(c: RuleContext, doubts: string[] = []): Grammar {
  const names = new Names(c.units);
  const seats = new Names(c.places ?? []);
  const cols = new Columns(c.facts);
  const kinds = new Sorts(c.facts);
  const partRe = [
    ...c.parts.map((p) => `${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?`),
    'earl(?:y|ies)|lates?|mornings?|afternoons?|evenings?|nights?|day\\s*shifts?',
  ].join('|');
  const word = (c.word ?? (c.kind === 'share' ? 'person' : 'group')).toLowerCase();
  const ORD = `the\\s+(?:first|second|third|fourth|fifth)(?:\\s+(?:one|${word}))?\\b(?!\\s+(?:week|day|shift|\\p{L}+day))`;
  const table = `${c.kind === 'groups' ? `${ORD}|(?:the\\s+)?(?:${word}s|tables|groups|teams|rooms)\\s+\\d{1,2}(?:\\s*(?:,|and|&|or)\\s*\\d{1,2})+|` : ''}(?:the\\s+)?(?:${word}|table|group|team|room)\\s+(?:no\\.?\\s*|number\\s+)?(?:\\d{1,2}|[A-Z])\\b|(?:the\\s+)?(?:top|head|first)\\s+table`;
  const ITEM = `(?:(?:on|in|at|for|the|any|every|a|an|during|from|either|this|next|late|early)\\s+)*?(?:(?:${DATE})(?:\\s*(?:-|–|to|until|till)\\s*(?:${DATE}|\\d{1,2}(?:st|nd|rd|th)?))?|\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|to|until)\\s*${DATE}|${DAY_RE}\\b(?:\\s*(?:-|–|to|until|through)\\s*${DAY_RE}\\b)?(?:\\s+(?:${partRe})\\b)?|week\\s?-?(?:days?|ends?)\\b|(?:this|next|all)\\s+week\\b|today|tonight|tomorrow|(?:${partRe})\\b(?:\\s+(?:on\\s+)?${DAY_RE}\\b)?|${table}${c.places !== undefined && c.places.length > 0 ? `|${seats.re}` : ''})(?:\\s+(?:shifts?|slots?|turns?|duty|duties))?`;
  const SPOT = `${ITEM}(?:\\s*(?:,|and|or|nor|&|/)+\\s*(?:not\\s+)?${ITEM})*`;

  const spotOf = (said: string): Spot | undefined => {
    let t = said;
    const dates: string[] = [];
    const cut = (re: RegExp, f: (m: RegExpExecArray) => void) => {
      for (let m = re.exec(t); m !== null; m = re.exec(t)) {
        f(m);
        t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`;
      }
    };
    const run = (a: string, b: string) => {
      for (let n = dayNo(a); n <= dayNo(b) && dates.length < 120; n++) dates.push(isoOf(n));
    };
    const cl = (seats.re !== '(?!)' ? seats.ids(t) : []).map((i) => c.places!.find((p) => p.id === i)!.label);
    const at = [...cl];
    cut(new RegExp(table, 'i'), (m) => {
      const nth = ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(
        /\b(first|second|third|fourth|fifth)\b/i.exec(m[0])?.[1]?.toLowerCase() ?? '',
      );
      const many = [...m[0].matchAll(/\d{1,2}/g)].map((x) => Number(x[0]));
      if ((nth >= 0 && !/\btable$/i.test(m[0])) || many.length > 1) {
        for (const k of many.length > 1 ? many : [nth + 1]) at.push(c.places?.[k - 1]?.label ?? `${c.word ?? 'Group'} ${k}`);
        return;
      }
      const k = /(\d{1,2}|\b[A-Z])$/i.exec(m[0])?.[1];
      at.push(
        k !== undefined && !/\btable$/i.test(m[0]) ? `${c.word ?? 'Group'} ${k}` : (c.places?.[0]?.label ?? `${c.word ?? 'Table'} 1`),
      );
    });
    cut(
      new RegExp(`(?:${DATE})\\s*(?:-|–|to|until|till)\\s*(?:${DATE})|\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|to|until)\\s*${DATE}`, 'i'),
      (m) => {
        const s = spanIn(m[0], c.today);
        if (s !== undefined) run(s.from, s.to);
      },
    );
    cut(new RegExp(DATE, 'i'), (m) => {
      const d = oneDay(m[0], c.span !== undefined && c.span.from > c.today ? c.span.from : c.today);
      if (d !== undefined) dates.push(d);
    });
    cut(/\b(?:this|next)\s+week\b/i, (m) => {
      const s = spanIn(m[0], c.today)!;
      run(s.from, s.to);
    });
    cut(/\ball\s+week\b/i, () => c.span !== undefined && run(c.span.from, c.span.to));
    cut(/\b(?:today|tonight|tomorrow)\b/i, (m) => dates.push(oneDay(m[0], c.today)!));
    const days: number[] = [];
    // "on Mondays" is every one of them; of a plan that stands, "on Thursday" is the one in it
    cut(new RegExp(`\\b(?:${DAY_RE}\\s*(?:-|–|to|until|through)\\s*${DAY_RE}|week\\s?-?days?|week-?ends?)\\b`, 'i'), (m) =>
      days.push(...(weekdaysIn(m[0])?.days ?? [])),
    );
    cut(new RegExp(`\\b${DAY_RE}\\b`, 'i'), (m) => days.push(dayOf(m[0])));
    const rows: string[] = [];
    cut(new RegExp(`\\b(?:${partRe})\\b`, 'i'), (m) => {
      const p = partName(m[0].toLowerCase().replace(/\s*shifts?$/, ''));
      const own = c.parts.filter((r) => alike(p, r));
      if (own.length > 0) rows.push(...own);
      else if (c.parts.length === 0) rows.push(p.charAt(0).toUpperCase() + p.slice(1));
      else doubts.push(m[0]);
    });
    if (dates.length + days.length + rows.length + at.length === 0) return undefined;
    return {
      ...(days.length > 0 ? { days: [...new Set(days)] } : {}),
      ...(dates.length > 0 ? { dates: [...new Set(dates)] } : {}),
      ...(rows.length > 0 ? { rows: [...new Set(rows)] } : {}),
      ...(at.length > 0 ? { cols: [...new Set(at)] } : {}),
    };
  };
  const NM = names.re;
  const VAL = kinds.re;
  const SUBJ = `(?:(?:the\\s+|our\\s+)?(?:${listOf(NM)}|${listOf(VAL)}))`;
  const pickOf = (said: string): Pick | undefined => {
    const ids = names.ids(said);
    return ids.length > 0 ? { ids } : kinds.pick(said);
  };
  return { names, seats, cols, kinds, partRe, word, SPOT, SUBJ, NM, VAL, spotOf, pickOf };
}

export function readRules(w: Said, c: RuleContext): RulesRead {
  const rules: Rule[] = [];
  const needs: Need[] = [];
  const closed: string[] = [];
  const shut: number[] = [];
  const unknown: string[] = [];
  const doubts: string[] = [];
  let need: number | undefined;
  let size: number | undefined;
  let groups: number | undefined;
  let k = 0;
  const add = (r: Bare) => {
    const x = { ...r, id: `r${++k}` } as Rule;
    if (!rules.some((y) => JSON.stringify({ ...y, id: '' }) === JSON.stringify({ ...x, id: '' }))) rules.push(x);
  };
  const { names, seats, cols, kinds, partRe, word, SPOT, SUBJ, NM, VAL, spotOf, pickOf } = grammar(c, doubts);

  // ---- who goes with whom ------------------------------------------------------------------------------------------------------------
  const TOG = `(?:together|meet(?:ing)?(?:\\s+(?:each\\s+other|early|in\\s+the\\s+first\\s+round))?|(?:play|face|against)\\s+each\\s+other|with\\s+each\\s+other|next\\s+to\\s+each\\s+other|side\\s+by\\s+side|(?:(?:on|in|at)\\s+)?(?:the\\s+same|one)\\s+(?:${word}|table|group|team|shift|day|room|time))`;
  const NEG = `(?:(?:can(?:'t|\\s?not)|don't|do\\s+not|must(?:n't|\\s+not)|should(?:n't|\\s+not)|won't|never|not|are(?:n't|\\s+not))(?:\\s+(?:to|be|put|works?|sits?|goes|go|working|sitting|ever|placed|seated|scheduled|in|on))*)`;
  const pair = (said: string) => names.ids(said);
  w.all(
    `(?:(?:don't|do\\s+not|never|please\\s+don't)\\s+)(?:put|seat|sit|pair|have|let|place|schedule)\\s+(${listOf(NM)})\\s*(?:(?:with|next\\s+to|near|beside|and)\\s+(${listOf(NM)}))?\\s*(?:${TOG})?`,
    (m) => {
      const ids = pair(m[0]);
      if (ids.length < 2) return false;
      add({ kind: 'apart', by: { ids } });
      return true;
    },
  );
  w.all(
    `(?:keep\\s+)?(${several(NM)})\\s+(?:(?:should|must|to|need\\s+to|have\\s+to)\\s+)?(?:be\\s+|stay\\s+|sit\\s+)?(?:kept\\s+)?(?:apart|separated?|away\\s+from\\s+each\\s+other|on\\s+(?:different|separate)\\s+\\p{L}+|at\\s+(?:different|separate)\\s+\\p{L}+|in\\s+(?:different|separate)\\s+\\p{L}+)|(?:separate|split\\s+up)\\s+(${several(NM)})|keep\\s+(${NM})\\s+(?:away|apart|separate)\\s+from\\s+(${listOf(NM)})`,
    (m) => {
      const ids = pair(m[0]);
      if (ids.length < 2) return false;
      add({ kind: 'apart', by: { ids } });
      return true;
    },
  );
  w.all(
    `(${several(NM)})\\s+${NEG}\\s+${TOG}|(${NM})\\s+${NEG}\\s+(?:with|next\\s+to|near|beside|at\\s+the\\s+same\\s+table\\s+as|on\\s+the\\s+same\\s+\\p{L}+\\s+as)\\s+(${listOf(NM)})`,
    (m) => {
      const ids = pair(m[0]);
      if (ids.length < 2) return false;
      add({ kind: 'apart', by: { ids } });
      return true;
    },
  );
  w.all(
    `(?:(?:keep|put|seat|sit|have|place|let|schedule)\\s+)?(${several(NM)})\\s+(?:(?:must|should|have\\s+to|need\\s+to|want\\s+to|would\\s+like\\s+to|always|are|be|work|sit|to|go|stay|get)\\s+)*${TOG}|(${NM})\\s+(?:(?:works?|sits?|goes|go|always|only|must|should|has|to|be|wants?|needs?|is|next)\\s+)*(?:with|next\\s+to|beside|near)\\s+(${listOf(NM)})(?!\\s+(?:on|at|in)\\b)`,
    (m) => {
      const ids = pair(m[0]);
      if (ids.length < 2) return false;
      add({ kind: 'together', by: { ids } });
      return true;
    },
  );
  const COL = cols.re;
  const PEOPLE = '(?:people|persons?|colleagues|members|guests|those|anyone|anybody|staff|two\\s+(?:people|persons?)?|\\p{L}+s)';
  const byColumn = (said: string | undefined): string | undefined => (said === undefined ? undefined : cols.header(said));
  const apartBy = (column: string | undefined, m: RegExpExecArray) => {
    if (column === undefined) return doubts.push(m[0].trim()) > 0;
    add({ kind: 'apart', by: { column } });
    return true;
  };
  w.all(
    `(?:(?:don't|do\\s+not|never)\\s+(?:put|seat|sit|have|place|let)\\s+|no\\s+|not\\s+)(?:two\\s+|any\\s+)?(?:${PEOPLE}\\s+)?(?:from|of|in|with)?\\s*(?:the\\s+)?same\\s+(${COL})(?:\\s+(?:sit|be|work|end\\s+up))?\\s*(?:${TOG}|in\\s+(?:a|one|any|each)\\s+${word}|per\\s+${word}|at\\s+(?:a|one|any|each)\\s+${word})?`,
    (m) => apartBy(byColumn(m[1]), m),
  );
  w.all(
    `(?:${NOBODY}|no\\s+two(?:\\s+\\p{L}+)?)\\s+(?:should\\s+|must\\s+|may\\s+)?(?:be\\s+|sit(?:ting)?\\s+|work\\s+)?(?:(?:with|next\\s+to|beside|near)\\s+(?:someone|somebody|anyone|people|others)\\s+)?(?:from|of|in|with)\\s+(?:the\\s+|their\\s+)?(?:same|own)\\s+(${COL})(?:\\s+${TOG}|\\s+(?:in|at|on)\\s+(?:a|one|any|each|the)\\s+\\p{L}+)?`,
    (m) => apartBy(byColumn(m[1]), m),
  );
  w.all(
    `(?:${PEOPLE}\\s+(?:from|of|in|with)\\s+)?(?:the\\s+)?same\\s+(${COL})\\s+(?:${NEG}\\s+${TOG}|(?:kept\\s+|stay\\s+|be\\s+)?apart|separate(?:d|ly)?)|(?:separate|split\\s+up|spread(?:\\s+out)?)\\s+(?:the\\s+)?(?:${PEOPLE}\\s+(?:from|of|in)\\s+)?(?:the\\s+same\\s+)(${COL})`,
    (m) => apartBy(byColumn(m[1] ?? m[2]), m),
  );
  w.all(
    `(?:(?:with|and|always|to)\\s+)*(?:(?:someone|somebody|people|one|a\\s+person|\\p{L}+s?)\\s+)?(?:from|of|in|with)\\s+(?:another|an?\\s+other|the\\s+other|(?:a\\s+)?different|other)\\s+(${COL})(?:\\s+${TOG})?|(?:each|every(?:one)?|all)\\s+(?:from|of)\\s+(?:a\\s+)?different\\s+(${COL})`,
    (m) => (c.kind === 'groups' ? apartBy(byColumn(m[1] ?? m[2]), m) : false),
  );
  w.all(
    `(?:no|not|never|avoid(?:ing)?)\\s+(?:two|any\\s+two|both|several|more\\s+than\\s+one)\\s+(?:of\\s+(?:the\\s+)?)?(${VAL})(?:\\s+(?:sit|be|work|end\\s+up))?\\s*(?:${TOG}|(?:per|in\\s+(?:a|one|any|each)|at\\s+(?:a|one|any|each)|on\\s+(?:a|one|any|each))\\s+\\p{L}+)`,
    (m) => {
      const p = kinds.pick(m[1]!);
      if (p === undefined || !('column' in p)) return false;
      add({ kind: 'apart', by: { column: p.column, values: p.values } });
      return true;
    },
  );
  // two captains are not in one team
  w.all(
    `(${several(NM)})\\s+(?:are|as|will\\s+be|to\\s+be)\\s+(?:the\\s+|our\\s+|team\\s+|group\\s+)*(?:captains|leaders|leads|heads|hosts|skippers)`,
    (m) => {
      const ids = pair(m[1]!);
      if (c.kind !== 'groups' || ids.length < 2) return false;
      add({ kind: 'apart', by: { ids } });
      return true;
    },
  );
  w.all(
    `(${several(NM)})\\s+(?:each\\s+)?(?:leads?|captains?|heads?|runs?|hosts?)\\s+(?:(?:one|a\\s+(?:${word}|team|group))\\s*)?(?:each|apiece)?`,
    (m) => {
      const ids = pair(m[1]!);
      if (c.kind !== 'groups' || ids.length < 2) return false;
      add({ kind: 'apart', by: { ids } });
      if (/\b(?:one|a\s+\p{L}+)\s+each\b|\beach\s+leads?\s+(?:one|a)\b/iu.test(m[0])) groups = ids.length;
      return true;
    },
  );
  // "all the halal guests at one table"
  w.all(
    `(?:(?:put|seat|sit|keep|place|have)\\s+)?(?:all\\s+(?:of\\s+)?)?(?:the\\s+)?(${VAL})\\s+(?:\\p{L}+s\\s+)?(?:(?:must|should|to|go|sit|be)\\s+)*(?:at|on|in)\\s+(?:one|a\\s+single|the\\s+same)\\s+(?:${word}|table|group|team|room)\\b`,
    (m) => {
      const who = kinds.pick(m[1]!);
      if (c.kind !== 'groups' || who === undefined || /\b(?:not|never|no)\s*$/i.test(w.text.slice(0, m.index))) return false;
      add({ kind: 'at', who, where: { cols: [`${c.word ?? 'Group'} 1`] } });
      return true;
    },
  );
  // "swimmers and non-swimmers apart": one kind to a group
  if (c.kind === 'groups')
    w.all(
      `(?:(?:the|keep|put)\\s+)*([\\p{L}-]{4,})\\s+(?:and|from)\\s+(?:the\\s+)?non[\\s-]?\\1\\s*(?:(?:kept|stay|are|in)\\s+)*(?:apart|separate(?:ly|d)?|(?:different|separate)\\s+\\p{L}+)?`,
      (m) => {
        const p = kinds.pick(m[1]!);
        if (p === undefined || !('column' in p)) return false;
        add({ kind: 'together', by: { column: p.column } });
        return true;
      },
    );
  // "pair new volunteers with experienced ones"
  if (c.kind === 'groups')
    w.all(
      `(?:pair|match|put|buddy)(?:\\s+up)?\\s+(?:the\\s+|our\\s+|all\\s+)*(${VAL})\\s+(?:\\p{L}+s\\s+|ones\\s+)?(?:with|and|to)\\s+(?:the\\s+)?(${VAL})(?:\\s+(?:ones?|\\p{L}+s))?`,
      (m) => {
        const [a, b] = [kinds.pick(m[1]!), kinds.pick(m[2]!)];
        if (
          a === undefined ||
          b === undefined ||
          !('column' in a) ||
          !('column' in b) ||
          a.column !== b.column ||
          a.values[0] === b.values[0]
        )
          return false;
        add({ kind: 'apart', by: { column: a.column } });
        return true;
      },
    );
  const spreadBy = (column: string | undefined) => {
    if (column === undefined) return false;
    const f = c.facts.find((x) => x.header === column);
    add(f !== undefined && f.number >= 0.6 ? { kind: 'weigh', column } : { kind: 'mix', column });
    return true;
  };
  const togetherBy = (column: string | undefined, _m: RegExpExecArray) => {
    if (column === undefined) return false;
    add({ kind: 'together', by: { column } });
    return true;
  };
  w.all(
    `(?:(?:keep|with|and|all|everything|people|those|\\p{L}+s)\\s+)*(?:(?:from|of|in|with)\\s+)?(?:the\\s+|each\\s+)?(?:same\\s+|one\\s+)?(${COL})\\s+(?:\\p{L}+s\\s+)?(?:(?:must|should|all|always|goes?|stays?|is|are|kept|be)\\s+)*(?:to|with|on|in|at|for)\\s+(?:the\\s+same|one)\\s+\\p{L}+`,
    (m) => togetherBy(byColumn(m[1]), m),
  );
  // "one from Blue with one from Red"
  w.all(
    `(?:(?:pair|match)\\s+)?(?:always\\s+)?(?:one|somebody|someone|an?|every(?:one|body)|each|people|those)\\s+(?:(?:from|of|in)\\s+)?(?:the\\s+)?(${VAL})\\s+(?:and|with|to|plus)\\s+(?:one|somebody|someone|an?)\\s+(?:(?:from|of|in)\\s+)?(?:the\\s+)?(${VAL})(?:\\s+(?:in\\s+)?(?:each|every|per)(?:\\s+\\p{L}+)?)?`,
    (m) => {
      const [a, b] = [kinds.pick(m[1]!), kinds.pick(m[2]!)];
      if (
        c.kind !== 'groups' ||
        a === undefined ||
        b === undefined ||
        !('column' in a) ||
        !('column' in b) ||
        a.column !== b.column ||
        a.values[0] === b.values[0]
      )
        return false;
      add({ kind: 'apart', by: { column: a.column } });
      return true;
    },
  );
  w.all(
    `(?:(?:keep|put|seat|sit|have|with|keeping|putting|seating)\\s+)*(?:the\\s+|all\\s+|each\\s+|every\\s+|whole\\s+)*(?:${PEOPLE}\\s+(?:from|of|in|with)\\s+)?(?:the\\s+)?(?:same\\s+)?(${COL})\\s+(?:(?:must|should|have\\s+to|stay|kept|are|be|is|sit|to|members|stays|going|go|goes)\\s+)*${TOG}`,
    (m) => togetherBy(byColumn(m[1]), m),
  );

  if (c.kind === 'groups')
    w.all(
      `(?:group(?:s|ed|ing)?|teams?|sorted?|split|divided?|arranged?|training\\s+groups)?\\s*\\bby\\s+(?:their\\s+|the\\s+)?(${COL})(?=\\s*(?:[,.;]|$|and\\b))`,
      (m) =>
        !/\b(?:mix(?:ed)?|spread|balanced?)\s*$/i.test(w.text.slice(0, m.index)) &&
        (c.balanced === true ? spreadBy(byColumn(m[1])) : togetherBy(byColumn(m[1]), m)),
    );
  // "one group per party"
  if (c.kind === 'groups')
    w.all(`(?:one|an?|1)\\s+(?:${word}|group|team|table|room|bus)\\s+(?:per|for\\s+(?:each|every))\\s+(${COL})`, (m) =>
      togetherBy(byColumn(m[1]), m),
    );

  // ---- what every place needs ----------------------------------------------------------------------------------------------------------
  const PLACE = `(?:shifts?|days?|slots?|times?|${word}s?|tables?|groups?|teams?|rooms?|crews?|${partRe}|weekends?|weekdays?|nights?)`;
  const hasOf = (n: number, phrase: string, where: string | undefined, m: RegExpExecArray): boolean => {
    const who = pickOf(phrase);
    if (who === undefined) return false;
    const spot = where === undefined ? undefined : spotOf(where);
    void m;
    add({ kind: 'has', n, who, ...(spot !== undefined ? { where: spot } : {}) });
    return true;
  };
  const num = (s: string | undefined): number => {
    const x = (s ?? 'one').toLowerCase();
    return /^(?:some|any)/.test(x) ? 1 : count(x);
  };
  if (c.kind === 'shifts') {
    // "one chef and three others per shift", "one from Oslo and one from Bergen each time": together they are how many are on
    const OTHER = '(?:others?|more|other\\s+\\p{L}+|further\\s+\\p{L}+|people|staff|helpers?|volunteers?)';
    const ITEM = `(?:${NUM_RE})\\s+(?:(?:from|of|in)\\s+(?:the\\s+)?)?(?:${VAL}|${OTHER})`;
    w.all(
      `(?:(?:with|and|need|always)\\s+)*(${ITEM}(?:\\s*(?:,|and|plus|&|\\+)+\\s*${ITEM})+)\\s+(?:(?:on|per|in|for|at)\\s+)?(?:each|every|a|the|per|both|all)?\\s*(?:shifts?|days?|times?|slots?|${partRe})\\b`,
      (m) => {
        const all = [...m[1]!.matchAll(new RegExp(`(${NUM_RE})\\s+(?:(?:from|of|in)\\s+(?:the\\s+)?)?(${VAL}|${OTHER})`, 'giu'))].map(
          (x) => ({ n: count(x[1]!), who: kinds.pick(x[2]!) }),
        );
        if (all.length < 2 || !all.some((x) => x.who !== undefined)) return false;
        need = all.reduce((a, x) => a + x.n, 0);
        for (const x of all) if (x.who !== undefined) add({ kind: 'has', n: x.n, who: x.who });
        return true;
      },
    );
  }
  const N = `(${NUM_RE}|someone|somebody|some)`;
  const LEAD =
    "(?:(?:and|with|have|having|put|always|also|make\\s+sure(?:\\s+(?:that\\s+)?there(?:\\s+is|'s))?|there\\s+(?:must|should|has\\s+to|needs\\s+to)\\s+(?:always\\s+)?be|we\\s+need|need|needs)\\s+)*";
  const ATL = '(?:at\\s+least\\s+|a\\s+minimum\\s+of\\s+|minimum\\s+|exactly\\s+)?';
  const PHRASE =
    "((?:(?!\\b(?:on|in|at|per|for|each|every|and|people|person|staff)\\b)[\\p{L}\\p{N}'-]+\\s+){0,4}?(?:(?:who|with|from|of|for|able|that)\\s+(?:can\\s+|is\\s+|has\\s+|a\\s+|an\\s+|the\\s+|to\\s+|are\\s+|have\\s+)*)?(?:(?!\\b(?:on|in|at|per|each|every)\\b)[\\p{L}\\p{N}'-]+\\s+){0,4}?)";
  w.all(
    `${LEAD}${ATL}${N}\\s+${PHRASE}(?:on|in|at|per|for|to)\\s+(?:(?:each|every|all|any|the|a|both)\\s+)?(${PLACE}|(?<=\\b(?:each|every)\\s+)one\\b|(?<=\\b(?:in|on|at|for)\\s+)(?:each|both|all)(?=\\s*(?:[,.;]|$))|(?<=\\b(?:each|all|both)\\s+)of\\s+them)\\b`,
    (m) => {
      const all =
        /\b(?:each|every|all|any|per|both)\b/i.test(
          m[0].slice(m[0].toLowerCase().lastIndexOf(m[2]!.toLowerCase().trim()) + m[2]!.length),
        ) || /^(?:shift|day|table|group|team|room|slot|crew)/i.test(m[3]!);
      return (
        m[2]!.trim() !== '' &&
        hasOf(num(m[1]), m[2]!, all && !new RegExp(`^(?:${partRe}|weekend|weekday|night)`, 'i').test(m[3]!) ? undefined : m[3], m)
      );
    },
  );
  if (c.kind === 'shifts')
    w.all(
      `(?:(?:with|and|including|always)\\s+)*at\\s+least\\s+${N}\\s+(?:of\\s+(?:them|whom)\\s+)?((?:[\\p{L}\\p{N}'-]+\\s*){1,6}?)(?=\\s*(?:[,.;]|$|\\band\\b))`,
      (m) => hasOf(num(m[1]), m[2]!, undefined, m),
    );
  w.all(
    `(?:each|every(?:\\s+one)?|all|both)(?:\\s+of\\s+(?:them|these|the\\s+\\p{L}+))?\\s+(?:one\\s+)?(?:(?:must|should|has\\s+to|have\\s+to|to)\\s+)?(?:with|have|has|having|needs?|gets?|including|includes?)\\s+${ATL}${N}\\s+((?:[\\p{L}\\p{N}'-]+\\s*){1,5}?)(?=[,.;]|\\band\\b|$)`,
    (m) => hasOf(num(m[1]), m[2]!, undefined, m),
  );
  w.all(
    `(?:(?:and|with|need|there\\s+(?:must|should)\\s+be|always|plus)\\s+)*(someone|somebody|one\\s+person|a\\s+person|one|an?)\\s+((?:(?:who|with|is|has|that|can|a|an|the)\\s+)*(?:(?!\\b(?:on|in|at|per|each|every|always|there|must|should)\\b)[\\p{L}\\p{N}'-]+\\s*){1,4}?)(?:(?:must|should|has\\s+to|to|always|be|at\\s+all\\s+times)\\s+)*(?:there|present|around|on\\s+duty|on\\s+site|in|on)?(?:\\s+(?:always|at\\s+all\\s+times|all\\s+the\\s+time))?(?=\\s*(?:[,.;]|$|\\band\\b))`,
    (m) =>
      /\b(?:always|must|should|has\s+to|at\s+all\s+times|there|present|on\s+(?:duty|site))\b/i.test(m[0]) && hasOf(1, m[2]!, undefined, m),
  );
  w.all(
    `(?:each|every|all)\\s+(${PLACE})\\s+(?:must\\s+|should\\s+|has\\s+to\\s+|have\\s+to\\s+|to\\s+)?(?:needs?|have|has|gets?|with|includes?|contains?)\\s+${ATL}${N}\\s+((?:[\\p{L}\\p{N}'-]+\\s*){1,6}?)(?=[,.;]|\\band\\b|$)`,
    (m) => hasOf(num(m[2]), m[3]!, new RegExp(`^(?:${partRe}|weekend|weekday|night)`, 'i').test(m[1]!) ? m[1] : undefined, m),
  );

  w.all(
    `(?:(?:and|with|at\\s+least)\\s+)*${N}\\s+of\\s+(?:them|whom|these|the\\s+\\p{L}+)\\s+(?:(?:should|must|has\\s+to|always)\\s+)*(?:(?:is|be|being|an?|the|from|has|have|with|who|can)\\s+)*((?:[\\p{L}\\p{N}'-]+\\s*){1,3}?)(?=[,.;]|\\band\\b|$)`,
    (m) => hasOf(num(m[1]), m[2]!, undefined, m),
  );
  w.all(
    `only\\s+((?:[\\p{L}\\p{N}'-]+\\s+){1,4}?)(?:on|at|in|for)\\s+(${SPOT})`,
    (m) => names.ids(m[1]!).length === 0 && hasOf(ALL, m[1]!, m[2], m),
  );

  // ---- how much ------------------------------------------------------------------------------------------------------------------------
  const THING = `(?:(shifts?|days?|times?|turns?|slots?|jobs?|duties|duty|goes|sessions?|${partRe}|week-?ends?|sundays?|saturdays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?)\\b)`;
  const ROW =
    '(?:in\\s+a\\s+row|running|consecutive(?:ly)?|on\\s+the\\s+trot|straight|back\\s+to\\s+back|one\\s+after\\s+(?:the\\s+other|another))';
  const PER = `(?:\\s+(?:each|apiece|per\\s+person|for\\s+(?:anyone|everyone|each(?:\\s+person)?)|in\\s+total|(?:in\\s+)?(?:a|per|each|every|the|one|any)\\s+week|weekly|a\\s+person|in\\s+all))*`;
  w.all(
    `(?:(?:${NOBODY}|not|no|never|without)\\s+)(?:(?:should|must|can|may|works?|does|gets?|has|have|be|on|do|to|more|than|for|working|the\\s+same(?:\\s+(?:one|person|people))?)\\s+)*(${NUM_RE})\\s+(?:consecutive\\s+)?(?:(?:shifts?|days?|times?|nights?|turns?|weeks?|week-?ends?)\\s+)?${ROW}|(?:${NOBODY}\\s+(?:(?:should|must|works?|does|gets?|has)\\s+)*every\\s+week(?:-?end)?)|(?:(?:at\\s+most|max(?:imum)?(?:\\s+of)?|up\\s+to|no\\s+more\\s+than|not\\s+more\\s+than)\\s+)(${NUM_RE})\\s+(?:consecutive\\s+)?(?:(?:shifts?|days?|times?|nights?)\\s+)?${ROW}|(?:no|not|never|without)\\s+(?:any\\s+)?(?:back[\\s-]to[\\s-]back|consecutive)\\s+(?:shifts?|days?|turns?|nights?|weeks?|week-?ends?)|(?:no\\s+more\\s+than|at\\s+most|max(?:imum)?)\\s+(${NUM_RE})\\s+consecutive\\s+(?:shifts?|days?|nights?)`,
    (m) => {
      const s = m[1] ?? m[2] ?? m[3];
      const more = /\b(?:more\s+than|over)\b/i.test(m[0]) || m[2] !== undefined || m[3] !== undefined;
      const x = s === undefined ? 1 : more ? count(s) : count(s) - 1;
      const weeks = /\bweek/i.test(m[0].replace(/\b(?:a|per|each)\s+week\b/gi, ''));
      if (weeks && c.kind !== 'shifts') return false;
      add({ kind: 'row', n: Math.max(1, x), ...(weeks ? { of: 'week' as const } : {}) });
      return x < 60;
    },
  );
  w.all(
    `(?:(?:with|and|give|leave|allow|always|need|needs)\\s+)*(?:(?:every(?:one|body)|them|people|each)\\s+)?(?:(?:needs?|gets?|has|must\\s+have)\\s+)?(?:at\\s+least\\s+|minimum\\s+(?:of\\s+)?)?(\\d{1,2}|eight|nine|ten|eleven|twelve)\\s*(?:hours?|hrs?|h)(?:['’]s?)?\\s+(?:of\\s+)?(?:rest|break|off|gap|sleep|between|free|apart)(?:\\s+(?:in\\s+)?between(?:\\s+(?:shifts?|two\\s+shifts|them|one\\s+shift\\s+and\\s+the\\s+next))?|\\s+(?:shifts?|two\\s+shifts))*`,
    (m) => {
      add({ kind: 'rest', hours: count(m[1]!) });
      return true;
    },
  );
  const next = (first: string, then: string): boolean => {
    const [a, b] = [spotOf(first)?.rows?.[0], spotOf(then)?.rows?.[0]];
    if (a === undefined || b === undefined || a === b) return false;
    add({ kind: 'next', first: a, then: b });
    return true;
  };
  w.all(
    `(?:no|not|never|nobody|no\\s?one|without)\\s+(?:(?:should|must|can|works?|does|do|goes|have|has|gets?|on|an?|the|be|put|any(?:one|body)|with)\\s+)*(${partRe})\\s+(?:shifts?\\s+)?(?:(?:straight|right|directly|immediately|the\\s+(?:day|morning))\\s+)*(?:after|following)\\s+(?:an?\\s+|the\\s+)?(${partRe})(?:\\s+(?:shifts?|the\\s+(?:day|night)\\s+before|one))*`,
    (m) => next(m[2]!, m[1]!),
  );
  w.all(
    `(?:no|not|never|nobody|no\\s?one|without)\\s+(?:(?:should|must|can|works?|does|do|goes|have|has|gets?|on|an?|the|be|put|any(?:one|body)|from)\\s+)*(${partRe})\\s+(?:shifts?\\s+)?(?:(?:and\\s+)?then|followed\\s+by|to|into|before|and)\\s+(?:an?\\s+|the\\s+)?(?:next\\s+)?(${partRe})(?:\\s+(?:shifts?|the\\s+(?:next|following)\\s+(?:day|morning)|next\\s+(?:day|morning)|the\\s+day\\s+after|after|in\\s+a\\s+row))*`,
    (m) => next(m[1]!, m[2]!),
  );
  const whereOf = (thing: string | undefined): Spot | undefined =>
    thing === undefined || /^(?:shift|day|time|turn|slot|job|dut|goes|session)/i.test(thing) ? undefined : spotOf(thing);
  const week = (said: string): 'week' | 'all' =>
    /\b(?:week|weekly)\b/i.test(said) && !/week-?end/i.test(said.match(/\b\p{L}*week\p{L}*\b/iu)?.[0] ?? '')
      ? 'week'
      : /in\s+(?:total|all)/i.test(said) || c.kind !== 'shifts'
        ? 'all'
        : c.span !== undefined && dayNo(c.span.to) - dayNo(c.span.from) >= 7
          ? 'week'
          : 'all';
  w.all(
    `(?:(${SUBJ}|${NOBODY}|${EVERY})\\s+)?(?:(?:should|must|can|may|to|gets?|works?|does|do|have|has|be|is|wants?|working|will|ever|for)\\s+)*(?:(?:not\\s+)?(?:more\\s+than|over|exceed(?:ing|s)?)|at\\s+most|max(?:imum)?(?:\\s+of)?|up\\s+to|no\\s+more\\s+than|not\\s+more\\s+than|limit(?:ed)?\\s+to|a\\s+max(?:imum)?\\s+of|(?:works?|gets?|has|does)\\s+only|only)\\s+(${NUM_RE}|once|twice)\\s*${THING}?(${PER})`,
    (m) => {
      const tail = w.text.slice(m.index + m[0].length);
      // "at most 8 people per table" is how many fit, and is read below
      if (
        /^\s+(?:people|persons?|guests?|of\s+(?:them|the)|to\s+a|per|at\s+(?:a|each|one)|on\s+(?:a|each)|in\s+(?:a|each)|minutes?|hours?)\b/i.test(
          tail,
        )
      )
        return false;
      const subject = m[1] ?? '';
      const more = /\b(?:more\s+than|over|exceed)/i.test(m[0]) && !/\b(?:not|no)\s+more\s+than/i.test(m[0]);
      if (more && !new RegExp(`^${NOBODY}`, 'iu').test(subject.trim())) return false;
      if (/^\s*(?:only|up\s+to)\b/i.test(m[0]) && m[3] === undefined && m[4]!.trim() === '') return false;
      const who = new RegExp(`^(?:${NOBODY}|${EVERY})`, 'iu').test(subject.trim()) || subject === '' ? undefined : pickOf(subject);
      if (subject !== '' && who === undefined && !new RegExp(`^(?:${NOBODY}|${EVERY})`, 'iu').test(subject.trim())) return false;
      const where = whereOf(m[3]);
      add({
        kind: 'most',
        n: count(m[2]!),
        per: week(m[4] ?? ''),
        ...(who !== undefined ? { who } : {}),
        ...(where !== undefined ? { where } : {}),
      });
      return true;
    },
  );
  // "two days off a week" are at most five days of work
  w.all(
    `(?:(?:${EVERY}|with|and|give|must|should|gets?|has|have|needs?|always|at\\s+least|a\\s+minimum\\s+of)\\s+)*(${NUM_RE})\\s+(?:days?\\s+(?:off|free)|free\\s+days?|rest\\s+days?)(?:\\s+(?:each|every|per|a|in\\s+(?:a|each|every)))\\s+week`,
    (m) => {
      const off = count(m[1]!);
      if (c.kind !== 'shifts' || !(off >= 1 && off <= 6)) return false;
      add({ kind: 'most', n: 7 - off, per: 'week' });
      return true;
    },
  );
  // "a weekend off" is no number XO plans by: it is said back
  w.all(
    `(?:(?:${EVERY}|with|and|give|must|should|gets?|has|have|needs?|always|at\\s+least)\\s+)*(?:(?:${NUM_RE}|every\\s+(?:other|second))\\s+)?(?:week-?ends?|sundays?|saturdays?)\\s+(?:off|free)(?:\\s+(?:each|a|per|every|in\\s+(?:a|the))\\s*\\p{L}*)?`,
    (m) => /\b(?:every|each|a|an|one|two|other)\b/i.test(m[0]) && names.ids(m[0]).length === 0 && doubts.push(m[0].trim()) > 0,
  );
  // "everyone comes in twice"
  w.all(
    `(?:${EVERY}|each\\s+(?!shift|day|table|group|team|time|week)\\p{L}+)\\s+(?:(?:should|must|to|comes?\\s+in|works?|is\\s+(?:in|on)|does|do|gets?|has|have|be\\s+(?:in|on)|exactly|just)\\s+)+(once|twice|(?:${NUM_RE})\\s+(?:times?|days?|shifts?|turns?))(?:\\s+(?:each|(?:a|per|each|every)\\s+week|in\\s+(?:total|all)))?(?=\\s*(?:[,.;]|$|and\\b|but\\b))`,
    (m) => {
      const n = count(m[1]!.replace(/\s+\p{L}+$/u, ''));
      if (!(n >= 1 && n <= 60) || c.kind === 'groups' || c.kind === 'slots') return false;
      const per = week(m[0]);
      add({ kind: 'most', n, per });
      add({ kind: 'least', n, per });
      return true;
    },
  );
  w.all(
    `(?:(${SUBJ}|${EVERY})\\s+)(?:(?:should|must|can|to|gets?|works?|does|do|have|has|be|is|wants?|needs?|will|with|a)\\s+)*(?:at\\s+least|minimum(?:\\s+of)?|no\\s+(?:fewer|less)\\s+than|not\\s+less\\s+than)\\s+(${NUM_RE})\\s*${THING}?(${PER})|(?:at\\s+least|minimum(?:\\s+of)?|no\\s+(?:fewer|less)\\s+than)\\s+(${NUM_RE})\\s*${THING}\\s*(?:each|apiece|per\\s+person|for\\s+(?:everyone|each\\s+person)|(?:a|per)\\s+week)`,
    (m) => {
      const subject = m[1] ?? '';
      const every = subject === '' || new RegExp(`^${EVERY}`, 'iu').test(subject.trim());
      // "at least one advanced" is no number of turns
      if (
        m[2] !== undefined &&
        m[3] === undefined &&
        (m[4] ?? '').trim() === '' &&
        !/^\s*(?:[,.;]|$|and\b|but\b)/i.test(w.text.slice(m.index + m[0].length))
      )
        return false;
      const who = every ? undefined : pickOf(subject);
      if (!every && who === undefined) return false;
      add({ kind: 'least', n: count((m[2] ?? m[5])!), per: week(m[0]), ...(who !== undefined ? { who } : {}) });
      return true;
    },
  );

  // ---- one of them and a day ---------------------------------------------------------------------------------------------------------
  const spotRule = (kind: 'not' | 'only' | 'at', subject: string, where: string): boolean => {
    const who = pickOf(subject);
    const spot = spotOf(where);
    if (who === undefined || spot === undefined) return false;
    // "not on Monday or Tuesday morning" with a day and a part is that part of that day
    add({ kind, who, where: spot });
    return true;
  };
  const STILL = '(?:(?:should|must|to|please|definitely|always|ideally|can|also|so|as|because|since|that|has|have|needs?\\s+to)\\s+)*';
  w.all(
    `(${NM})(?:'s)?\\s+(?:holidays?|leave|vacation|time\\s+off|day\\s+off|days\\s+off)\\s+(?:(?:is|are|runs?|goes|lasts?|will\\s+be)\\s+)?(?:(?:from|on|for|in)\\s+)*(${SPOT})`,
    (m) => spotRule('not', m[1]!, m[2]!),
  );
  w.all(
    `(?:give\\s+)(${SUBJ})\\s+(${SPOT})\\s+off|(${SUBJ})\\s+(?:has|have|gets?|needs?|wants?|takes?|is|are|(?:would|'d)\\s+like|asked\\s+for|asks\\s+for)\\s+(${SPOT})\\s+off`,
    (m) => spotRule('not', m[1] ?? m[3]!, m[2] ?? m[4]!),
  );
  w.all(
    `(?:keep|leave|take)\\s+(${SUBJ})\\s+(?:off|out\\s+of|away\\s+from)\\s+(${SPOT})|(?:don't|do\\s+not|never)\\s+(?:put|schedule|give|have|use|roster|seat)\\s+(${SUBJ})\\s+(${SPOT})|(?:no|not)\\s+(${SPOT})\\s+for\\s+(${SUBJ})|not\\s+(${SUBJ})\\s+(${SPOT})`,
    (m) => (m[5] !== undefined ? spotRule('not', m[6]!, m[5]) : spotRule('not', m[1] ?? m[3] ?? m[7]!, m[2] ?? m[4] ?? m[8]!)),
  );
  w.all(
    `(${SUBJ})\\s+${ONLY}\\s+(${SPOT})|(${SUBJ})\\s+(?:(?:is|works?|can\\s+(?:do|work)|on)\\s+)?(${SPOT})\\s+only|only\\s+(${SPOT})\\s+for\\s+(${SUBJ})`,
    (m) => (m[5] !== undefined ? spotRule('only', m[6]!, m[5]) : spotRule('only', m[1] ?? m[3]!, m[2] ?? m[4]!)),
  );
  w.all(
    `(${SUBJ})\\s+(?:(?:and|also|but|who)\\s+)?${STILL}${CANT}\\s*(?:(?:on|at|in|for|from|until|any|before|after|the)\\s+)*(${SPOT})`,
    (m) => spotRule('not', m[1]!, m[2]!),
  );
  w.all(
    `(${SUBJ})\\s+(?:can(?:\\s+(?:only\\s+)?(?:work|do|come|make))?|(?:is|are)\\s+(?:free|available|here|in))\\s+(?:on\\s+)?(${SPOT})`,
    (m) => spotRule('only', m[1]!, m[2]!),
  );
  w.all(
    `(?:(?:put|have|schedule|roster|make\\s+sure|i\\s+want|we\\s+want|give|seat|sit|place|let)\\s+)?(${SUBJ})\\s+${MUST_BE}\\s*(${SPOT})`,
    (m) => {
      if (c.kind === 'share') return false;
      return spotRule('at', m[1]!, m[2]!);
    },
  );
  // where things are shared out: "Ben takes the north", "north goes to Ben"
  if (c.kind === 'share' && c.places !== undefined && c.places.length > 0) {
    const TO = seats.re;
    w.all(`(${VAL})(?:\\s+(?:${COL}|ones?|\\p{L}+s))?\\s+(?:(?:should|must|goes?|go)\\s+)*to\\s+(${several(TO)})`, (m) => {
      const who = kinds.pick(m[1]!);
      const to = seats.ids(m[2]!).map((i) => c.places!.find((p) => p.id === i)!.label);
      if (who === undefined || to.length < 2) return false;
      add({ kind: 'only', who, where: { cols: to } });
      return true;
    });
    w.all(
      `(${TO})\\s+(?:only\\s+)?(?:(?:should|must|to|always|only)\\s+)*(?:takes?|gets?|does|has|have|do|covers?|handles?|keeps?|looks?\\s+after|works?)\\s+(?:only\\s+)?(?:all\\s+)?(?:the\\s+)?(${listOf(VAL)})|(?:all\\s+)?(?:the\\s+)?(${listOf(VAL)})\\s+(?:(?:must|should|always|only)\\s+)*(?:goes?|to|is|are|for)\\s+(?:only\\s+)?(?:to\\s+|for\\s+)?(${TO})(?:\\s+and\\b)?|(?:give|hand|assign)\\s+(${TO})\\s+(?:all\\s+)?(?:(?:of\\s+)?the\\s+)?(${listOf(VAL)})(?:\\s+(?:ones?|\\p{L}+s)(?=\\s*(?:[,.;]|$|and\\b)))?`,
      (m) => {
        const who = kinds.pick(m[2] ?? m[3] ?? m[6]!);
        const to = seats.ids(m[1] ?? m[4] ?? m[5]!).map((i) => c.places!.find((p) => p.id === i)!.label);
        if (who === undefined || to.length === 0) return false;
        add({ kind: 'only', who, where: { cols: to } });
        return true;
      },
    );
  }
  // days with nobody
  w.all(
    `(?:${NOBODY}(?:\\s+works?)?|(?:we(?:'re|\\s+are)?|it(?:'s|\\s+is)?|(?:is|are))?\\s*(?:closed|shut)|not\\s+(?:open|working)|(?:there\\s+(?:is|are)\\s+)?no\\s+(?:shifts?|work|rota))\\s+(?:on\\s+)?(${SPOT})|(${SPOT})\\s+(?:(?:is|are|we\\s+are|we're|being)\\s+)?(?:closed|shut|a\\s+(?:bank\\s+|public\\s+)?holiday)|except\\s+(?:on\\s+|for\\s+)?(${SPOT})|(?:but\\s+)?not\\s+(?:on\\s+)?(${SPOT})`,
    (m) => {
      // "Zelda not on Monday": somebody no list has, and no day without anybody
      const before = /(\p{Lu}[\p{L}'-]{1,20})\s*$/u.exec(w.text.slice(0, m.index))?.[1];
      if (
        before !== undefined &&
        /^\s*(?:but\s+)?not\b/i.test(m[0]) &&
        !new RegExp(`^(?:${DAY_RE}|${MONTH})$`, 'i').test(before) &&
        !/^(?:Rota|Roster|Plan|Shifts?|Week|XO|Team)$/i.test(before)
      ) {
        unknown.push(before);
        return true;
      }
      const s = spotOf((m[1] ?? m[2] ?? m[3] ?? m[4])!);
      if (s === undefined || s.rows !== undefined || s.cols !== undefined) return false;
      closed.push(...(s.dates ?? []));
      shut.push(...(s.days ?? []));
      return true;
    },
  );

  // ---- how many in one place ----------------------------------------------------------------------------------------------------------
  const nouns = (c.nouns ?? []).map((x) => `${x.replace(/s$/, '')}s?`).join('|');
  const WHOM = `(?:(?:people|persons?|staff|students?|pupils?|children|kids|players?|delegates?|nurses?|drivers?|volunteers?|members?|colleagues|helpers?|guests?|of\\s+(?:them|us)|hands|at\\s+a\\s+time|workers?|employees|team\\s+members|names${nouns !== '' ? `|${nouns}` : ''})\\s+)?`;
  if (c.kind === 'shifts' || c.kind === 'turns') {
    const setNeed = (x: number, where: Spot | undefined) => {
      if (where === undefined) need = x;
      else if (where.rows !== undefined)
        for (const part of where.rows)
          needs.push({
            part,
            n: x,
            ...(where.days !== undefined ? { days: where.days } : {}),
            ...(where.dates !== undefined ? { dates: where.dates } : {}),
          });
      else
        needs.push({
          n: x,
          ...(where.days !== undefined ? { days: where.days } : {}),
          ...(where.dates !== undefined ? { dates: where.dates } : {}),
        });
    };
    w.all(
      `(?:(?:with|and|need|needs?|we\\s+need|put|have|having|always|there\\s+(?:must|should)\\s+be)\\s+)*${ATL}(${NUM_RE})\\s+${WHOM}(?:(?:on|per|in|at|for|to|a|an|each|every|during)\\s+)+(?:(?:the|each|every|a|an|any)\\s+)*(shifts?|days?|weeks?|months?|turns?|times?|slots?)\\b(?!\\s*(?:in\\s+a\\s+row|running))`,
      (m) => {
        const x = count(m[1]!);
        if (!(x >= 1 && x <= 60)) return false;
        setNeed(x, undefined);
        return true;
      },
    );
    w.all(
      `(?:(?:with|and|need|needs?|we\\s+need)\\s+)*${ATL}(${NUM_RE})\\s+${WHOM}(?:on|in|at|behind)\\s+the\\s+(?!(?:${partRe}|${DAY_RE}|week-?end|${DATE})\\b)\\p{L}{3,}(?:\\s+(?:each|every|per|a)\\s+(?:single\\s+)?(?:day|shift)\\b)?`,
      (m) => {
        const x = count(m[1]!);
        if (!(x >= 1 && x <= 60)) return false;
        setNeed(x, undefined);
        return true;
      },
    );
    w.all(
      `(?:i|we)\\s+(?:only\\s+)?(?:need|want)\\s+${ATL}(${NUM_RE})\\s+(?:people|persons?|staff|volunteers?|members?|helpers?|of\\s+them${nouns !== '' ? `|${nouns}` : ''})\\b(?!\\s+(?:on|in|at|per|a|an|each|every|for|to)\\b)`,
      (m) => {
        const x = count(m[1]!);
        if (!(x >= 1 && x <= 60)) return false;
        setNeed(x, undefined);
        return true;
      },
    );
    w.all(
      `(?:(?:with|and|need|needs?|we\\s+need|put|have|having|but|only|always)\\s+)*${ATL}(?<![\\d:])(${NUM_RE})\\s+${WHOM}(${SPOT})`,
      (m) => {
        // "an early and a late" says which there are, and not how many are on them
        if (
          /^an?$/i.test(m[1]!) &&
          !new RegExp(
            `\\b(?:people|persons?|staff|volunteers?|members?|colleagues?|helpers?${nouns !== '' ? `|${nouns}` : ''})\\b`,
            'iu',
          ).test(m[0].slice(0, m[0].length - m[2]!.length))
        )
          return false;
        const x = count(m[1]!);
        const s = spotOf(m[2]!);
        // "a cheerful one on Friday" asks for a kind of person, and is no number
        if (/\b(?:an?|the|some)\s+\p{Ll}+\s+$/u.test(w.text.slice(0, m.index)) && /^one$/i.test(m[1]!)) return false;
        // "two lates in a row" are no two people
        if (new RegExp(`^\\s*${ROW}`, 'i').test(w.text.slice(m.index + m[0].length))) return false;
        if (!(x >= 0 && x <= 60) || s === undefined || s.cols !== undefined) return false;
        setNeed(x, s);
        return true;
      },
    );
    w.all(`(?:(?:with|and|need)\\s+)*${ATL}(${NUM_RE})\\s+${WHOM}by\\s+(day|night)\\b`, (m) => {
      const part = c.parts.find((x) => alike(m[2]!.toLowerCase(), x));
      if (part === undefined) return false;
      needs.push({ part, n: count(m[1]!) });
      return true;
    });
    w.all(
      `(?:shifts?|teams?|crews?|pairs?)\\s+of\\s+(${NUM_RE})\\b|\\b(?:with|always|have)\\s+(${NUM_RE})\\s+(?:people|persons?|staff|volunteers?)(?:\\s+(?:on|at\\s+a\\s+time))?|(${NUM_RE})\\s+(?:people|persons?)\\s+(?:at\\s+a\\s+time|on)\\b`,
      (m) => {
        need = count((m[1] ?? m[2] ?? m[3])!);
        return true;
      },
    );
    w.all(
      `(?:(?:with|and|needs?|always)\\s+)*${ATL}(${NUM_RE})\\s+(?:people|persons?|staff|volunteers?|of\\s+them|of\\s+us|members?${nouns !== '' ? `|${nouns}` : ''})?\\s*(?:each|every|per|an?)\\s+(?:${partRe}|week-?end|week\\s?day)\\b`,
      (m) => {
        need ??= count(m[1]!);
        return true;
      },
    );
    if (c.parts.length > 0)
      w.all(`(?<=(?:^|[,;.:])\\s*)(${NUM_RE})\\s+(?:each|apiece)(?=\\s*(?:[,.;:]|$))`, (m) => {
        need ??= count(m[1]!);
        return true;
      });
    // "mornings and afternoons, one person each"
    w.all(
      `(?:(?:with|and|needs?|always)\\s+)*${ATL}(${NUM_RE})\\s+(?:people|persons?|staff|volunteers?|of\\s+them|of\\s+us)\\s+(?:each(?:\\s+time)?|on\\s+(?:each|both|every\\s+one)|apiece|at\\s+a\\s+time)\\b`,
      (m) => {
        need ??= count(m[1]!);
        return true;
      },
    );
    w.all(
      `(?<=(?:^|[,;.])\\s*)(?:(?:with|and|always)\\s+)*(?!an?\\b)(${NUM_RE})\\s+(?:people|persons?|staff|volunteers?|members?|helpers?${nouns !== '' ? `|${nouns}` : ''})(?=\\s*(?:[,.;]|$))`,
      (m) => {
        need ??= count(m[1]!);
        return true;
      },
    );
    w.all(`(?:(?:with|and)\\s+)*(${NUM_RE})\\s+${WHOM}(?:on|in)\\s+(?:each|both)\\b`, (m) => {
      need ??= count(m[1]!);
      return true;
    });
  } else {
    if (c.kind === 'share')
      w.all(
        `(?:(?:(?:${NOBODY})\\s+(?:(?:should|must|may|can|has|have|gets?|takes?|to|be|with)\\s+)*(?:more\\s+than|over)|no\\s+more\\s+than|not\\s+more\\s+than|at\\s+most|max(?:imum)?(?:\\s+of)?|up\\s+to)\\s+)(${NUM_RE})(?:\\s+(?!per|each|for|and)\\p{L}+)?(?:\\s+(?:each|apiece|per\\s+\\p{L}+|for\\s+(?:each|everyone|anyone)|to\\s+(?:each|anyone|one\\s+person)))?`,
        (m) => {
          size = count(m[1]!);
          return size >= 1 && size <= 300;
        },
      );
    if (c.kind === 'groups')
      w.all(
        `(?<=(?:^|[,;.:])\\s*)(?:(?:with|and|about|up\\s+to|max(?:imum)?|at\\s+most)\\s+)*(${NUM_RE})\\s+(?:people\\s+)?(?:(?:in|at|on|to)\\s+)?(?:each|apiece)(?=\\s*(?:[,.;:]|$))`,
        (m) => {
          size = count(m[1]!);
          return size >= 2 && size <= 300;
        },
      );
    w.all(
      `(?:(?:with|and|of|no\\s+more\\s+than|at\\s+most|up\\s+to|max(?:imum)?(?:\\s+of)?|about|around|roughly)\\s+)*(${NUM_RE})(?:\\s*(?:-|–|to|or)\\s*(${NUM_RE}))?\\s+${WHOM}(?:(?:per|at|on|in|to|a|each|every|for)\\s+)+(?:(?:each|every|a|the|any)\\s+)*(?:${word}|table|group|team|room|person|slot|crew|pair${nouns !== '' ? `|${nouns}` : ''})s?\\b`,
      (m) => {
        size = count((m[2] ?? m[1])!);
        return size >= 1 && size <= 300;
      },
    );
  }

  // ---- how it is shared -----------------------------------------------------------------------------------------------------------------
  const numeric = c.facts.filter((f) => f.number >= 0.6 && f.date < 0.5);
  const sums = new Columns(numeric);
  w.all(
    `(?:(?:so\\s+that\\s+)?(?:each|every(?:one|body)?|they(?:\\s+all)?|all)\\s+(?:\\p{L}+\\s+){0,2}?(?:gets?|has|have|ends?\\s+up\\s+with)\\s+)?(?:(?:evenly|equally|fairly|balanced|even|equal|split|about|roughly|the|same|amount|total|number|share|a|similar|average|mean)\\s+)*(?:(?:by|in|of|on)\\s+(?:the\\s+|their\\s+)?)?(${sums.re})(?:\\s+(?:each|apiece|per\\s+person|evenly|equal(?:ly)?|balanced|is\\s+(?:even|equal|about\\s+the\\s+same)))*`,
    (m) => {
      const said = /\b(?:evenly|equally|fairly|balanced|even|equal|same|similar)\b/i.test(m[0]) || /^\s*(?:by)\b/i.test(m[0]);
      const h = sums.header(m[1]!);
      if (!said || h === undefined || (c.kind !== 'share' && c.kind !== 'groups')) return false;
      add({ kind: 'weigh', column: h });
      return true;
    },
  );
  w.all(
    `(?:(?:so\\s+(?:that\\s+)?|and\\s+|with\\s+|keep(?:ing)?\\s+|make\\s+)*(?:the\\s+|their\\s+|total\\s+|sum\\s+of\\s+)*(${sums.re})\\s+(?:(?:is|are|be|stays?|comes?\\s+out|ends?\\s+up|should|must|to|as|about|roughly|more\\s+or\\s+less|split|shared|spread)\\s+)*(?:balanced|even(?:ly)?|equal(?:ly)?|fair(?:ly)?|the\\s+same|similar|level)|balanc(?:e|ed|ing)\\s+(?:(?:by|the|out|on|their)\\s+)*(${sums.re}))(?:\\s+(?:for\\s+(?:each|everyone)|between\\s+them|each|as\\s+possible|across\\s+\\p{L}+))*`,
    (m) => {
      const h = sums.header((m[1] ?? m[2])!);
      if (h === undefined || (c.kind !== 'share' && c.kind !== 'groups')) return false;
      add({ kind: 'weigh', column: h });
      return true;
    },
  );
  w.all(
    `(?:(?:a\\s+)?(?:good\\s+)?mix(?:ed|ing|ture)?|mixing(?:\\s+up)?|mix\\s+up|spread(?:ing)?(?:\\s+out)?|balanced?|vary(?:ing)?|diverse|share\\s+out)\\s+(?:(?:by|of|the|up|different|on|evenly|their|all|across|in|out)\\s+)*(${listOf(COL)})(?:\\s+(?:in\\s+(?:each|every)\\s+\\p{L}+|evenly|across\\s+(?:them|the\\s+\\p{L}+)))?|(${COL})\\s+(?:mixed|spread(?:\\s+out)?|balanced)(?:\\s+(?:up|evenly))?|different\\s+(${COL})\\s+(?:in|at|on)\\s+(?:each|every|one|a|the\\s+same)\\s+\\p{L}+|(?:a|one)\\s+(?:person|one)?\\s*(?:from|of)\\s+(?:each|every)\\s+(${COL})(?:\\s+(?:in|at|on)\\s+(?:each|every)\\s+\\p{L}+)?`,
    (m) => {
      const all = [...(m[1] ?? m[2] ?? m[3] ?? m[4])!.matchAll(new RegExp(COL, 'giu'))].map((x) => cols.header(x[0]));
      for (const column of all) if (column !== undefined) add({ kind: 'mix', column });
      return true;
    },
  );
  w.all(
    `(?:(?:an?\\s+)?(?:equal|even|same)\\s+(?:number|mix|split|share)s?\\s+of\\s+)(${several(VAL)})(?:\\s+(?:in|on|at)\\s+(?:each|every)\\s+\\p{L}+)?|(?:with\\s+)?(?:the\\s+)?(${listOf(VAL)})\\s+(?:(?:are|to\\s+be|be|should|must)\\s+)*(?:spread|mixed|shared|split|balanced|divided)(?:\\s+(?:out|up|evenly|equally|fairly|across\\s+\\p{L}+))*`,
    (m) => {
      const p = kinds.pick((m[1] ?? m[2])!);
      if (p === undefined || !('column' in p)) return false;
      add({ kind: 'mix', column: p.column });
      return true;
    },
  );
  w.all(
    `(?:(?:spread|share|divide|distribute|mix)(?:\\s+out)?\\s+)(?:the\\s+)?(${listOf(VAL)})\\s+(?:evenly|equally|out|fairly|across|between|around)(?:\\s+(?:them|the\\s+\\p{L}+|\\p{L}+))?`,
    (m) => {
      const p = kinds.pick(m[1]!);
      if (p === undefined || !('column' in p)) return false;
      add({ kind: 'mix', column: p.column });
      return true;
    },
  );
  if (
    w.take(
      /\b(?:(?:about\s+|roughly\s+)?(?:the\s+)?(?:same|equal)\s+(?:number|amount|share)(?:\s+(?:each|apiece|for\s+(?:each|everyone)|of\s+(?:shifts?|days?|turns?|jobs?|work)))*|(?:as\s+)?(?:fairly|evenly|equally|even|fair|equal)(?:\s+(?:as\s+possible|split|shared?|spread|out|for\s+everyone|between\s+(?:them|everyone)))*|(?:every(?:one|body)|each(?:\s+person)?|all)\s+(?:(?:gets?|does|do|has|have|works?)\s+)?(?:about\s+|roughly\s+)?(?:the\s+same|an?\s+equal|as\s+many)(?:\s+(?:number|amount|share))?(?:\s+of)?(?:\s+(?:shifts?|days?|turns?|weekends?|nights?|jobs?|work))?)\b/,
    ) !== undefined
  )
    add({ kind: 'even' });

  // ---- said of somebody who is on no list ------------------------------------------------------------------------------------------------
  const WHO = "(?<![\\p{L}])(\\p{Lu}[\\p{L}'-]{1,20}(?:\\s+\\p{Lu}[\\p{L}'-]{1,20})?)";
  for (const m of w.text.matchAll(
    new RegExp(
      `${WHO}\\s+(?:${CANT}|${ONLY}|(?:is|must|should|has\\s+to|needs\\s+to|works?|goes|sits|wants?|needs?|asked|prefers?)\\b)`,
      'gu',
    ),
  )) {
    const n = m[1]!;
    if (
      /^(?:The|This|That|It|Every(?:one|body)|Nobody|Each|All|We|They|There|People|What|Who|Which|Make|Please|Hand|Work|Swap|Give|Take|Put|Send|Share|Split|Spread|Divide|Set|Sort|Plan|Late|Early|Weekend|Sundays?|Mondays?|Tuesdays?|Wednesdays?|Thursdays?|Fridays?|Saturdays?|I|If|Our|My|XO)\b/.test(
        n,
      )
    )
      continue;
    unknown.push(n);
  }
  return {
    rules,
    needs,
    ...(need !== undefined ? { need } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(groups !== undefined ? { groups } : {}),
    closed: [...new Set(closed)],
    shut: [...new Set(shut)],
    unknown: [...new Set(unknown)].filter((x) => names.twice(x).length === 0),
    twice: names.twice(w.text),
    doubts,
  };
}
export type { Part };
