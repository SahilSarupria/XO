/** ADR 0146 — the things that are asked for, from the words for them: each with its kind, its question, and the column that holds it. */
import { columnFacts, singular, type ColumnFact, type Dataset } from '@xo/understanding';
import { isDate, isNumber, sorts, stemsOf } from '@xo/ways';
import { GATHER_LIMITS, type AnswerKind, type Ask } from './kinds.js';
import {
  BORN,
  HOW_LONG,
  CLOTHES,
  DAY,
  EMAIL,
  ENDS,
  FILE,
  LONG,
  NUMBER,
  PHONE,
  RUNS_OUT,
  SAME,
  SECRET,
  SIZES,
  TIME,
  TOGETHER,
  YES_NO,
} from './lexicon/words.js';
import { toYou, turned, upper } from './turn.js';

const WH = '(?:whether|if|what|which|when|where|why|how|who)';
const squeeze = (s: string): string => s.replace(/\s+/g, ' ').trim();
const clean = (s: string): string => squeeze(s).replace(/^[\s,;:.-]+|[\s,;:.!?-]+$/g, '');

/** "their size, a photo of the licence and when it runs out", as the things it names. */
export function thingsIn(what: string): string[] {
  const kept: string[] = [];
  const keep = (m: string) => `\u0001${kept.push(m) - 1}\u0002`;
  let s = what.replace(/\([^)]*\)/g, keep).replace(new RegExp(TOGETHER.source, 'gi'), keep);
  // "size: S, M or L" is one thing with its choices
  s = s.replace(
    /:\s*([^,;:]{1,30}(?:,\s*[^,;:]{1,30}){0,10},?\s+or\s+[^,;:]{1,30}?)(?=$|[,;]|\s+and\s)/gi,
    (_m, c: string) => ` ${keep(`(${c})`)}`,
  );
  // "from 1 to 5", "stars out of five": one of the numbers
  const upTo = (k: string) => `(${Array.from({ length: /^(?:10|ten)$/i.test(k) ? 10 : 5 }, (_x, i) => i + 1).join(', ')})`;
  s = s.replace(/\b(stars?|scores?|marks?|points)\s+out\s+of\s+(5|five|10|ten)\b/gi, (_m, w: string, k: string) =>
    /^(?:star|point|mark)/i.test(w)
      ? `how many ${w.replace(/s?$/, 's').toLowerCase()} they give ${keep(upTo(k))}`
      : `what score they give ${keep(upTo(k))}`,
  );
  s = s.replace(
    /,?\s+(?:on\s+a\s+scale\s+)?(?:from\s+|of\s+)?(?:1|one)\s*(?:to|-|–)\s*(5|five|10|ten)\b(?!\s*(?:\p{L}|\d))/giu,
    (_m, k: string) => ` ${keep(upTo(k))}`,
  );
  s = s.replace(/\s+out\s+of\s+(5|five|10|ten)\b/gi, (_m, k: string) => ` ${keep(upTo(k))}`);
  // "which day suits you best, Saturday or Sunday"
  s = s.replace(
    /^((?:which|what)\b[^,;]*?),\s+((?!(?:which|what|when|how|whether|if|any|their|his|her)\b)[^,;]{1,25}(?:,\s*[^,;]{1,25}){0,8},?\s+or\s+[^,;]{1,25})$/i,
    (_m, q: string, c: string) => `${q} ${keep(`(${c})`)}`,
  );
  s = s.replace(/,?\s+(?:and\s+)?if\s+so,?\s+(when|where|which|what|how\s+many|why)$/i, (_m, w: string) => `, if so ${w}`);
  // "their licence with its number", "… including the expiry date"
  s = s.replace(
    /\s+(?:with|including|incl\.?|together\s+with)\s+(?=(?:its|the|their|an?|any)\s+(?:\p{L}+\s+)?(?:dates?|numbers?|expiry|names?|copy|copies|photos?|pictures?)\b)/giu,
    ', ',
  );
  s = s.replace(/\s+(?:as\s+well\s+as|along\s+with|plus|&)\s+/gi, ', ');
  const parts = s.split(/\s*[,;]\s*(?:and\s+(?:also\s+)?|or\s+)?|\s+and\s+(?:also\s+)?/i);
  const out: string[] = [];
  const seps = [...s.matchAll(/\s*[,;]\s*(?:and\s+(?:also\s+)?|or\s+)?|\s+and\s+(?:also\s+)?/gi)].map((m) => m[0]);
  const clause = new RegExp(`^${WH}\\b`, 'i');
  parts.forEach((p, i) => {
    const before = out[out.length - 1];
    // "what they want to eat and drink", "whether they can drive and lift": still the same question
    if (
      before !== undefined &&
      clause.test(before) &&
      !clause.test(p) &&
      !/^(?:their|his|her|its|any|the|an?|proof|photos?|cop(?:y|ies)|phone|e-?mail|address|number)\b/i.test(p) &&
      /^\s*and\s/i.test(seps[i - 1] ?? '')
    )
      out[out.length - 1] = `${before} and ${p}`;
    else out.push(p);
  });

  return out.map((x) => clean(x.replace(/\u0001(\d+)\u0002/g, (_m, k: string) => kept[Number(k)]!))).filter((x) => x !== '');
}

/** The kind of answer the words for a thing ask for. */
export function kindOf(thing: string): AnswerKind {
  // "a quote on 20 tents" is a quote
  const t = thing
    .toLowerCase()
    .replace(
      /^((?!photos?\b|pictures?\b|scans?\b|cop|proofs?\b|number\b|how\b|time\b|date\b)[^,]+?)\s+(?:on|for|about|from|at|with)\s.+$/,
      '$1',
    );
  if (TIME.test(t) && !HOW_LONG.test(t)) return 'time';
  if (/\bnumbers?$/.test(t) && !/^number\s+of\b/.test(t)) return PHONE.test(t) ? 'phone' : 'text';
  if (FILE.test(t) && !/^(?:how|what|when|which|who|where|whether|if)\b/.test(t)) return 'file';
  if (EMAIL.test(t)) return 'email';
  if (PHONE.test(t)) return 'phone';
  if (DAY.test(t)) return 'date';
  if (YES_NO.test(t)) return 'yes_no';
  if (LONG.test(t) && !/\bdate\b/.test(t)) return 'long';
  if (NUMBER.test(t)) return 'number';
  return 'text';
}
const dayOf = (s: string): Ask['day'] | undefined => (BORN.test(s) ? 'born' : ENDS.test(s) ? 'ends' : undefined);
const GENERIC = new Set(stemsOf('date name number type status code id no details info information notes comment comments'));

const SAID_WITH = new Set(stemsOf('size sizes number numbers amount kind type'));
const YES = /^(?:yes|y|true|ja|si|oui|x|✓)$/i;
const NO = /^(?:no|n|false|nein|non|-)$/i;
const VAGUE = new Set(stemsOf('details info information'));
/** The column that holds it, under its own name or another one for the same. */
export function columnFor(title: string, facts: readonly ColumnFact[], kind?: AnswerKind): ColumnFact | undefined {
  const drop = new Set(
    stemsOf(
      'their his her its your our the a an any current latest new up to date full own preferred correct right missing of for personal',
    ),
  );
  const words = stemsOf(title).filter((w) => !drop.has(w));
  // "next of kin details" are the next of kin
  const bare = words.filter((w) => !VAGUE.has(w));
  const t = bare.length > 0 ? bare : words;
  if (t.length === 0) return undefined;
  // a file is not told by a column that names every row
  const all = kind === 'file' ? facts.filter((f) => !(f.distinct >= 0.9 && f.filled >= 0.9) && !isDate(f) && !isNumber(f)) : facts;
  const plain = (s: string) => stemsOf(s).join(' ');
  const alike = SAME.filter((g) => g.some((x) => plain(x) === t.join(' ')));
  const yes = (f: ColumnFact) => (f.values ?? []).every((v) => v.trim() === '' || YES.test(v.trim()) || NO.test(v.trim()));
  const scored = all.map((f) => {
    const h = stemsOf(f.header).filter((w) => !drop.has(w));
    const mail = f.email >= 0.5;
    if (h.length === 0 || (kind === 'yes_no' && (f.values === undefined ? f.filled > 0.1 : !yes(f)))) return { f, n: 0 };
    if (mail !== (kind === 'email') && (mail || kind === 'email')) return { f, n: 0 };
    if (h.join(' ') === t.join(' ')) return { f, n: 10 };
    if (alike.some((g) => g.some((x) => plain(x) === h.join(' ')))) return { f, n: 8 };
    const inT = h.every((w) => t.includes(w));
    const inH = t.every((w) => h.includes(w));
    // a heading of one word that says little ("Date") is not every date there is
    if (inT && h.at(-1) === t.at(-1) && !(h.length === 1 && GENERIC.has(h[0]!))) return { f, n: 7 - (t.length - h.length) };
    if (inH && h.at(-1) === t.at(-1) && !(t.length === 1 && GENERIC.has(t[0]!))) return { f, n: 7 - (h.length - t.length) };
    // "t-shirt size", where the column says "T-shirt"
    if (inT && t.filter((w) => !h.includes(w)).every((w) => SAID_WITH.has(w))) return { f, n: 6 };
    // "driving licence" where the list has "Licence valid until" is another thing
    return { f, n: 0 };
  });
  const best = scored.filter((x) => x.n >= 4).sort((a, b) => b.n - a.n);
  return best.length === 0 || (best.length > 1 && best[1]!.n === best[0]!.n) ? undefined : best[0]!.f;
}
const sizeAt = (v: string) => ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', 'XXXL', '4XL'].indexOf(v.toUpperCase());

/** What the column says about the answers it takes: its own choices, a day, a number. */
export function withColumn(a: Ask, f: ColumnFact, d: Dataset): Ask {
  const base: Ask = { ...a, title: f.header, column: f.header };
  if (a.choices !== undefined && a.other === undefined) {
    // "hot or packed lunch", where the list says Hot and Packed
    const own = (f.values ?? []).filter((v) => v.trim() !== '');
    const mapped = a.choices.map((c) => own.find((v) => stemsOf(v).length > 0 && stemsOf(v).every((w) => stemsOf(c).includes(w))));
    return mapped.every((v) => v !== undefined) && new Set(mapped).size === mapped.length ? { ...base, choices: mapped as string[] } : base;
  }
  if (a.kind === 'file' || a.kind === 'phone' || a.kind === 'email') return base;
  // the list keeps the names of files there
  if ((f.values ?? []).some((v) => /\.(?:pdf|jpe?g|png|heic|docx?)$/i.test(v.trim()))) return { ...base, kind: 'file' };
  if (isDate(f))
    return { ...base, kind: 'date', ...(a.day === undefined && dayOf(f.header) !== undefined ? { day: dayOf(f.header)! } : {}) };
  const rows = (d.values[f.key] ?? []).filter((x) => x.value.trim() !== '');
  const values = (f.values ?? []).filter((v) => v.trim() !== '');
  if (values.length > 0 && values.every((v) => YES.test(v.trim()) || NO.test(v.trim()))) return { ...base, kind: 'yes_no' };
  if (values.length > 0 && values.every((v) => sizeAt(v) >= 0) && a.kind !== 'long' && a.kind !== 'date')
    return {
      ...base,
      kind: 'choice',
      choices: [...new Set([...SIZES, ...values.map((v) => v.toUpperCase())])].sort((x, y) => sizeAt(x) - sizeAt(y)),
      other: true,
    };
  const few =
    sorts(f) && values.length >= 2 && values.length <= 8 && rows.length >= values.length * 1.5 && values.every((v) => v.length <= 40);
  if (few && a.kind !== 'long' && a.kind !== 'date')
    return { ...base, kind: 'choice', choices: [...values].sort((x, y) => x.localeCompare(y)), other: true };
  if (isNumber(f) && a.kind !== 'long' && a.kind !== 'text') return { ...base, kind: 'number' };
  if (isNumber(f) && f.distinct < 0.95 && a.kind === 'text') return { ...base, kind: 'number' };
  return base;
}

/** "Price lists from all of them": each gives their own one. */
const OWN_ONE =
  /\b(?:needs|requirements|allergies|details|hours|times|comments|ideas|preferences|guests|people|kids|children|seats|tickets|notes|questions|wishes|contacts\s+details|photos|pictures|names\s+of)\b/i;
function single(noun: string): string {
  const m = /^(.*?)(\p{L}+)$/u.exec(noun);
  if (
    m === null ||
    OWN_ONE.test(noun) ||
    /\s(?:on|for|of|in|from|about|with|to|at)\s/i.test(noun) ||
    /^(?:number|names?|two|three|four|five|all|both|how|what)\b/i.test(noun)
  )
    return noun;
  const w = m[2]!.toLowerCase();
  const one = /(?:ss|x|ch|sh|zz)es$/.test(w) ? w.slice(0, -2) : singular(w);
  return one === m[2]!.toLowerCase() || !/s$/i.test(m[2]!) ? noun : `${m[1]!}${m[2]!.slice(0, 1)}${one.slice(1)}`;
}

/** "The addresses we're missing" are the addresses. */
const MISSED =
  /\s+(?:(?:that|which)\s+)?(?:we(?:['’]re|\s+are)\s+(?:still\s+)?(?:missing|lacking|waiting\s+for)|we\s+(?:still\s+)?(?:need|lack|miss)|(?:we\s+)?(?:don['’]?t|do\s+not|haven['’]?t|have\s+not)\s+(?:have|got)(?:\s+(?:yet|from\s+them))?)$/i;
/** One thing, as it is asked. */
export function askOf(thing: string, id: string): Ask & { readonly noun?: string } {
  let t = clean(thing.replace(/^(?:me|us|also|just|please|then|and|with|for)\s+/i, '').replace(MISSED, ''));
  const so = /^if\s+so\s+(.+)$/i.exec(t);
  if (so !== null)
    return {
      id,
      title: upper(so[1]!),
      question: `If so, ${so[1]!.toLowerCase()}?`,
      kind: /^when$/i.test(so[1]!) ? 'date' : /^how/i.test(so[1]!) ? 'number' : 'text',
      ...(/^when$/i.test(so[1]!) ? { day: 'coming' as const } : {}),
      none: true,
    };
  let choices: string[] | undefined;
  const br = /\s*\(([^)]*)\)\s*$/.exec(t);
  let hint = '';
  if (br !== null) {
    const all = br[1]!
      .split(/\s*[,;/|]\s*(?:or\s+)?|\s+or\s+/i)
      .map((x) => clean(x))
      .filter((x) => x !== '');
    if (all.length >= 2 && all.length <= GATHER_LIMITS.choices && all.every((x) => x.length <= 40)) choices = all.map(upper);
    else hint = ` (${br[1]!})`;
    t = clean(t.slice(0, br.index));
  }
  const q = turned(t);
  if (q !== undefined) {
    const own = choices ?? q.choices;
    const kind: AnswerKind =
      own !== undefined
        ? 'choice'
        : q.is === 'yes_no'
          ? 'yes_no'
          : q.is === 'when'
            ? 'date'
            : q.is === 'time'
              ? 'time'
              : q.is === 'many'
                ? 'number'
                : LONG.test(t) || /^(?:why|how)\b/i.test(t) || /\b(?:went\s+wrong|think|better|improve)\b/i.test(t)
                  ? 'long'
                  : 'text';
    const day =
      kind === 'date'
        ? (dayOf(t) ?? (/\b(?:can|will|could|would|want|plan|arriv\w*|start|like)\b/i.test(t) ? 'coming' : undefined))
        : undefined;
    return {
      id,
      title: q.title.slice(0, GATHER_LIMITS.title).trim(),
      question: `${q.question}${hint}`.slice(0, GATHER_LIMITS.question),
      kind,
      ...(own !== undefined ? { choices: own } : {}),
      ...(day !== undefined ? { day } : {}),
      // "whether they want fish or meat": neither is an answer
      ...((own !== undefined && /^(?:whether|if)\b/i.test(t)) || q.any === true ? { none: true as const } : {}),
      ...(q.noun !== undefined ? { noun: q.noun } : {}),
    };
  }
  const any = /^any\s+/i.test(t);
  const whose = /^(?:their|his|her|your)\s+/i.test(t);
  const det = /^(an?|the|its|one|some|new|latest|current)\s+/i.exec(t)?.[1]?.toLowerCase();
  const noun = t
    .replace(/^(?:any|their|his|her|your|an?|the|its|some|all|full|own)\s+/i, '')
    .replace(/^(?:other|own|latest|current|up-to-date)\s+(?=\p{L})/iu, '');
  // "a photo of their driving licence": the licence is what the list is told
  const of =
    /^((?:clear\s+|signed\s+|recent\s+|good\s+)?(?:photos?|pictures?|scans?|cop(?:y|ies)|images?|screenshots?))\s+(?:of|from)\s+(?:both\s+sides\s+of\s+)?(?:their|his|her|the|an?|any|your|its)?\s*(.+)$/i.exec(
      noun,
    );
  const kind = kindOf(noun);
  const own = any || (kind !== 'file' && LONG.test(noun) && !/\baddresses$/i.test(noun)) ? noun : single(noun);
  // "a photo of the certificate" is of their own one; of the meter, it is of the meter
  const paper = of !== null && kind === 'file' && (FILE.test(of[2]!) || RUNS_OUT.test(of[2]!));
  const yours = toYou(paper ? own.replace(/\b(of|from)\s+(?:the|an?)\s+/i, '$1 their ') : own);
  // a photo of a paper is the paper; a photo of a stall is a photo
  const title = upper(paper ? single(of[2]!) : own.replace(/\b(?:their|his|her|its)\s+/gi, ''));
  const consent = /^(consent|permission|approval)\s+((?:to|for)\s+.+)$/i.exec(noun);
  const question = /^(?:any|some)thing\b/i.test(noun)
    ? `${upper(yours)}?`
    : kind === 'yes_no'
      ? consent !== null
        ? `${/^consent/i.test(consent[1]!) ? 'Do you agree' : 'Do you give permission'} ${toYou(consent[2]!)}?`
        : /\b(?:rsvp|attend)/i.test(noun)
          ? 'Are you coming?'
          : `${upper(yours)}: yes or no?`
      : any
        ? `Any ${yours}?`
        : /^number\s+of\s+/i.test(yours)
          ? `How many ${yours.replace(/^number\s+of\s+/i, '')}?`
          : det === 'a' || det === 'an' || det === 'the' || det === 'one'
            ? `${upper(det)} ${yours}`
            : !whose && /\bof\b/i.test(noun) && !/\bdate\s+of\b/i.test(noun)
              ? upper(yours)
              : `Your ${/^\p{Lu}(?!\p{Lu})/u.test(yours) ? yours.replace(/^./, (x) => x.toLowerCase()) : yours}`;
  const free = /^(?:any|some)thing\b/i.test(noun);
  const clothes = choices === undefined && CLOTHES.test(noun);
  const day = kind === 'date' ? dayOf(noun) : undefined;
  return {
    id,
    title: title.slice(0, GATHER_LIMITS.title).trim(),
    question: `${question}${hint}`.slice(0, GATHER_LIMITS.question),
    kind: choices !== undefined || clothes ? 'choice' : free ? 'long' : kind,
    ...(choices !== undefined ? { choices } : clothes ? { choices: SIZES, other: true as const } : {}),
    ...(day !== undefined ? { day } : {}),
    ...(any || free ? { none: true as const } : {}),
  };
}

/** The column that says when a paper of theirs is over: "Licence valid until", for their driving licence. */
function endColumn(file: Ask, facts: readonly ColumnFact[], taken: readonly Ask[]): ColumnFact | undefined {
  const free = facts.filter((f) => isDate(f) && ENDS.test(f.header) && !BORN.test(f.header) && !taken.some((x) => x.column === f.header));
  const words = stemsOf(`${file.title} ${file.column ?? ''}`).filter((w) => w.length > 3);
  return (
    free.find((f) => stemsOf(f.header).some((w) => words.includes(w))) ??
    (free.length === 1 && stemsOf(free[0]!.header).length <= 2 ? free[0] : undefined)
  );
}
export interface AsksRead {
  readonly asks: readonly Ask[];
  /** Wanted, and never asked for through a link. */
  readonly refused: readonly string[];
}
/** All of them, held against the columns the list has. */
export function asksOf(things: readonly string[], d: Dataset | undefined, o: { readonly check?: boolean } = {}): AsksRead {
  const facts = d === undefined ? [] : columnFacts(d);
  const asks: Ask[] = [];
  const refused: string[] = [];
  for (const thing of things) {
    if (SECRET.test(thing)) {
      refused.push(upper(clean(thing.replace(/^(?:their|his|her|the|an?|any|its)\s+/i, ''))));
      continue;
    }
    if (asks.length >= GATHER_LIMITS.asks) break;
    const { noun, ...read } = askOf(thing, `a${asks.length + 1}`);
    let a: Ask = read;
    if (a.title === '') continue;
    const file = [...asks].reverse().find((x) => x.kind === 'file');
    const its =
      /^(?:its|the)\s+/i.test(thing) ||
      /\b(?:it|they)\s+(?:runs?\s+out|expires?|ends?|(?:is|are)\s+valid)/i.test(thing) ||
      a.day === 'ends';
    const own =
      columnFor(a.title, facts, a.kind) ??
      (noun === undefined ? undefined : columnFor(noun, facts, a.choices !== undefined ? 'choice' : a.kind));
    if (file !== undefined && its && (a.kind === 'date' || a.kind === 'number' || a.kind === 'text')) {
      const both = `${file.title} ${/^when\b/i.test(thing) ? 'end date' : a.title.toLowerCase()}`;
      const joined = (a.day === 'ends' ? endColumn(file, facts, asks) : undefined) ?? columnFor(both, facts, a.kind);
      a = {
        ...a,
        on: file.id,
        title: (joined?.header ?? own?.header ?? upper(both)).slice(0, GATHER_LIMITS.title),
        question: /^when\b/i.test(thing) ? `When does your ${file.title.toLowerCase()} run out?` : `The ${a.title.toLowerCase()} on it`,
      };
      const f = joined ?? own;
      if (f !== undefined && d !== undefined) a = { ...withColumn(a, f, d), on: file.id };
    } else if (own !== undefined && d !== undefined) a = withColumn(a, own, d);
    if (o.check === true && a.column !== undefined && a.kind !== 'file') a = { ...a, check: true };
    if (asks.some((x) => x.title.toLowerCase() === a.title.toLowerCase())) continue;
    asks.push(a);
  }
  return { asks, refused };
}
/** What would be worth asking with them: when a paper that runs out does so. */
export function offersFor(asks: readonly Ask[], d?: Dataset): readonly Ask[] {
  if (asks.length >= GATHER_LIMITS.asks) return [];
  const facts = d === undefined ? [] : columnFacts(d);
  let k = Math.max(0, ...asks.map((a) => Number(a.id.slice(1))));
  return asks
    .filter((a) => a.kind === 'file' && RUNS_OUT.test(a.title) && !asks.some((x) => x.on === a.id && x.kind === 'date'))
    .map((a): Ask => {
      const title = `${a.title} end date`;
      const f = endColumn(a, facts, asks);
      return {
        id: `a${++k}`,
        title: (f?.header ?? title).slice(0, GATHER_LIMITS.title),
        question: `When does your ${a.title.toLowerCase()} run out?`,
        kind: 'date',
        day: 'ends',
        on: a.id,
        ...(f !== undefined ? { column: f.header } : {}),
      };
    });
}
export const nameOf = (asks: readonly Ask[]): string => {
  const t = asks.map((a, i) => (i === 0 ? a.title : a.title.replace(/^\p{Lu}(?=\p{Ll})/u, (x) => x.toLowerCase())));
  const s =
    t.length === 0
      ? 'Answers'
      : t.length === 1
        ? t[0]!
        : t.length === 2
          ? `${t[0]} and ${t[1]}`
          : `${t[0]}, ${t[1]} and ${t.length - 2} more`;
  return s.slice(0, 80);
};
