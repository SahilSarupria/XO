/**
 * ADR 0172 — a tracker out of a sentence: "keep track of who has borrowed our equipment", "a tracker for repairs: customer, item, what's wrong, status, ready by",
 * "track applicants through applied, interview, offer, hired". What the words name is taken as they name it; what such things usually go through is proposed where
 * they do not say, and says so.
 */
import { PAID_TICK, CALLED, CONTACT_NAME, DATE_NAME, DAY_ADDED, DUE_NAME, ENDS, NUMBER_NAME, PERSON_NAME, PRIORITY_NAME, STATE_NAME, YES_NAME, type State } from './lexicon/words.js'; // prettier-ignore
import { PLAIN, TRAIL, USUAL, type Usual } from './lexicon/usual.js';
import { LIMITS, PEOPLE, type Field, type FieldKind, type Found, type Stage } from './model.js';
import { cap, listOf, rootsOf, singular, squash } from './names.js';

export const stateOf = (name: string): State | undefined => {
  const t = squash(name).replace(/^(?:the|is|are|has been|have been|to be)\s+/i, '').replace(/[.!]+$/, ''); // prettier-ignore
  return (CALLED.find(([, re]) => re.test(t)) ?? CALLED.find(([, re]) => re.test(t.replace(/\s*\(.*\)$/, ''))))?.[0];
};
/** The names of the stages with those that end it marked: the last, and what stands beside it as another way to end. */
export function stagesFrom(names: readonly string[]): Stage[] {
  const l = names.map((n) => ({ name: cap(squash(n).replace(/\.$/, '')).slice(0, LIMITS.name), full: /\.$/.test(n) })).filter((x) => x.name !== ''); // prettier-ignore
  const said = l.some((x) => x.full);
  const ends = l.map((x, i) => {
    if (said) return x.full;
    const s = stateOf(x.name);
    if (s === 'no' || s === 'gone') return true;
    if (i === l.length - 1) return s === undefined || ENDS.has(s);
    return false;
  });
  // "hired, rejected": both end it; "approved, ordered, arrived": only the last does
  if (!said)
    for (let i = l.length - 2; i >= 0 && ends[i + 1] === true; i--) {
      const s = stateOf(l[i]!.name);
      if (s === undefined || !ENDS.has(s)) break;
      const next = stateOf(l[i + 1]!.name);
      if (next !== 'no' && next !== 'gone' && !(s === 'done' && next === 'done')) break;
      ends[i] = true;
    }
  const seen = new Set<string>();
  return l
    .map((x, i) => ({ id: `g${i + 1}`, name: x.name, ...(ends[i] === true ? { end: true as const } : {}) }))
    .filter((x) => !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase()))
    .slice(0, LIMITS.stages)
    .map((x, i) => ({ ...x, id: `g${i + 1}` }));
}
const CURRENCY = /[£$€₹¥]|\b(?:eur|usd|gbp|inr|euros?|dollars?|pounds?|rupees?)\b/i;
const SIGN: Readonly<Record<string, string>> = { eur: '€', euro: '€', euros: '€', usd: '$', dollar: '$', dollars: '$', gbp: '£', pound: '£', pounds: '£', inr: '₹', rupee: '₹', rupees: '₹' }; // prettier-ignore
/** What is known of each line, by how it is called. */
export function fieldFrom(said: string): (Omit<Field, 'id'> & { readonly stages?: readonly string[]; readonly added?: true }) | undefined {
  let t = squash(said)
    .replace(/^[\s.,:;–—-]+/, '')
    .replace(/^(?:the|a|an|their|his|her|its|our|also|maybe|optionally|then)\s+(?=\S)/i, '')
    .replace(/[:.]+$/, '')
    .trim();
  if (t === '' || t.length > 80 || !/\p{L}/u.test(t)) return undefined;
  // "whether we got it", "coming or not"
  const yes = /^(?:whether|if)\s+(.{2,60})$/i.exec(t)?.[1] ?? /^(.{2,40}?)\s+or not$/i.exec(t)?.[1];
  if (yes !== undefined) {
    const n = squash(yes.replace(/^(?:(?:the|it|they|we|i|he|she|that|this)\s+)+/i, '').replace(/^(?:is|are|was|were|has|have|had|has been|have been|will be)\s+(?:been\s+)?/i, '').replace(/\s+(?:is|are|was|were|has been|have been|will be)\s+/i, ' ')); // prettier-ignore
    return n === '' ? undefined : { name: cap(n).slice(0, LIMITS.name), kind: 'yes_no' };
  }
  t = t.replace(/\bdates$/i, (m) => m.slice(0, -1));
  let choices: string[] | undefined;
  let unit: string | undefined;
  const kinds: FieldKind[] = [];
  const m = /^(.*?)\s*[([]\s*([^)\]]+)\s*[)\]]\s*$/.exec(t) ?? /^(\p{L}[^:–=]{1,40}?)\s*(?::|=|–)\s*(.+[,/|].+)$/u.exec(t);
  if (m !== null) {
    const inner = m[2]!.trim();
    const parts = inner.split(/\s*(?:\/|\||,|;|\bor\b)\s*/i).filter((x) => x !== '');
    if (/^(?:yes\s*\/\s*no|y\s*\/\s*n|yes or no|true\/false|tick|checkbox)$/i.test(inner)) kinds.push('yes_no');
    else if (/^(?:date|day|when)$/i.test(inner)) kinds.push('date');
    else if (/^(?:number|amount|how many)$/i.test(inner)) kinds.push('number');
    else if (/^(?:text|free text|words|notes?|optional|if any|if known|required)$/i.test(inner)) kinds.push('text');
    else if (CURRENCY.test(inner) && inner.length <= 12) unit = SIGN[inner.toLowerCase()] ?? inner;
    else if (/^(?:kg|g|km|miles|m|cm|hours|hrs|h|minutes|min|days|%|°c|litres?|l|pcs|pieces)$/i.test(inner)) unit = inner;
    else if (parts.length >= 2 && parts.length <= LIMITS.choices && parts.every((x) => x.length <= 40)) choices = parts.map(cap);
    if (kinds.length > 0 || unit !== undefined || choices !== undefined) t = m[1]!.trim();
  }
  if (/^(?:who|what|which|where|when|how|why)\b/i.test(t)) t = t.replace(/\?$/, '');
  t = t.replace(/^(?:what|which)\s+(?:the\s+)?(status|priority|date|price)$/i, '$1');
  const name = cap(t).slice(0, LIMITS.name);
  if (STATE_NAME.test(t)) return { name, kind: 'choice', stages: choices ?? [] };
  if (choices !== undefined) return { name, kind: 'choice', choices };
  if (kinds[0] !== undefined) return { name, kind: kinds[0], ...(kinds[0] === 'date' && DUE_NAME.test(t) ? { due: true } : {}) };
  if (DAY_ADDED.test(t)) return { name, kind: 'date', added: true };
  if (PRIORITY_NAME.test(t)) return { name, kind: 'choice', choices: ['Low', 'Normal', 'High'] };
  const cur = CURRENCY.exec(t);
  if (unit !== undefined || cur !== null) {
    const sign = unit ?? SIGN[cur![0].toLowerCase()] ?? cur![0];
    const bareName = cap(t.replace(new RegExp(`\\s*(?:in\\s+)?${cur !== null && unit === undefined ? cur[0].replace(/[$]/g, '\\$') : '(?!)'}\\s*`, 'i'), ' ').trim()); // prettier-ignore
    return { name: bareName === '' ? 'Amount' : bareName, kind: 'number', unit: sign };
  }
  if (CONTACT_NAME.test(t) && !/\bperson$/i.test(t)) return { name, kind: 'contact' };
  if (/\?$/.test(t) && !/^(?:who|what|which|where|when|how|why)\b/i.test(t)) return { name, kind: 'yes_no' };
  if (PERSON_NAME.test(t)) return { name, kind: 'person' };
  if (
    NUMBER_NAME.test(t) &&
    !/\b(?:order|phone|serial|table|room|house|reference|ref|tracking|case|ticket|item) number\b|\bnumber$/i.test(t)
  )
    return { name, kind: 'number' };
  if (DATE_NAME.test(t) && !/\b(?:what|how|why)\b/i.test(t)) return { name, kind: 'date', ...(DUE_NAME.test(t) ? { due: true } : {}) };
  if (YES_NAME.test(t) || (TICKED.test(t) && !/^(?:who|what|which|where|when|how)\b/i.test(t))) return { name, kind: 'yes_no' };
  return { name, kind: 'text' };
}
/** "Unpacked", "thank-you letter sent": done or not. */
const TICKED =
  /^(?:(?:\p{L}[\p{L}'-]*\s+){0,3}(?:sent|done|paid|signed|returned|received|written|made|booked|ordered|bought|sold|closed|finished|given|taken|chosen|seen|checked)|(?:un)?\p{L}{3,}ed|online|live|published)$/iu;
/** "due|Back by", "choice:Low/High|Priority". */
export function usualField(x: string): Omit<Field, 'id'> {
  const [k = 'text', name = ''] = x.split('|');
  if (k === 'due') return { name, kind: 'date', due: true };
  if (k === 'money') return { name, kind: 'number' };
  if (k.startsWith('choice:')) return { name, kind: 'choice', choices: k.slice(7).split('/') };
  return { name, kind: k as FieldKind };
}
export const usualFor = (text: string): Usual => {
  // "maintenance in our holiday flats" is about maintenance
  const main = /^(.{3,}?)\s+(?:in|at|on|for|from|of|with|by|to)\s+/i.exec(squash(text))?.[1];
  const own = main === undefined ? PLAIN : usualIn(main);
  // "the deadlines of our clients" are no clients
  return own !== PLAIN || (main !== undefined && !/\b(?:list|people|things?|table|those|ones)\b/i.test(main)) ? own : usualIn(text);
};
/** Said of something else these tell nothing: guest reviews are no guests, holiday flats no holidays. */
const OWN_ONLY: ReadonlySet<string> = new Set(['contacts', 'stock', 'approvals', 'visits', 'orders', 'books']);
const usualIn = (text: string): Usual => {
  const u = usualBy(text);
  if (!OWN_ONLY.has(u.id) || !/^[\p{L}\s'-]+$/u.test(text)) return u;
  const last = squash(text)
    .split(/\s+(?:that|which|who|whom|we|i|our|my|they|you)\s+/i)[0]!
    .split(' ')
    .slice(-2)
    .join(' ');
  return new RegExp(`(?:${u.said.source})\\W*$`, 'i').test(last) ? u : PLAIN;
};
const usualBy = (text: string): Usual => {
  // the last word of what it is about counts most: "repair requests" are requests, "job applicants" applicants
  const hits = USUAL.filter((u) => u.said.test(text));
  if (hits.length < 2) return hits[0] ?? PLAIN;
  const lead = hits.find((u) => u.id === 'lent' || u.id === 'waiting');
  if (lead !== undefined) return lead;
  const at = (u: Usual): number => {
    let [k, last] = [0, -1];
    const re = new RegExp(u.said.source, 'gi');
    for (let m = re.exec(text); m !== null && k++ < 20; m = re.exec(text)) last = m.index + m[0].length;
    return last;
  };
  return [...hits].sort((a, b) => at(b) - at(a))[0]!;
};
const same = (a: string, b: string): boolean => {
  const [x, y] = [rootsOf(a), rootsOf(b)];
  return a.toLowerCase() === b.toLowerCase() || (x.length > 0 && y.length > 0 && x.every((w) => y.includes(w)));
};
/** Does it say which one it is? "Owner", "notes" and "what they are working on" do not. */
const names = (f: Omit<Field, 'id'>): boolean =>
  (f.kind === 'text' &&
    !/\b(?:notes?|comments?|remarks?|where|why|how|link|url|role|next steps?|channel|location|place|address|reason|category|type|kind|department|area|room|wishes|details|number|description|period|length|term|duration|size|day|time|time in|time out|visiting|plus one|working on|what (?:we|they|i|he|she|somebody|to) .+)\b/i.test(f.name)) ||
  (f.kind === 'person' && !/^(?:owner|responsible|assigned|assignee|in charge|by whom|who\b.+|author|reported by|requested by|person responsible|contact person)/i.test(f.name)); // prettier-ignore
/** With ids; one day to be late by; and what is offered beside it. */
export function trackFrom(o: {
  readonly name?: string;
  readonly one?: string;
  readonly fields: readonly Omit<Field, 'id'>[];
  readonly stages?: readonly Stage[];
  readonly usual: Usual;
  readonly door?: boolean;
  readonly photo?: boolean;
  /** It is written down and nothing is left to do about it. */
  readonly record?: boolean;
  readonly left?: readonly string[];
}): Found {
  const u = o.usual;
  // "whether we got it" is where it ends up, and the stages show that
  const given = o.fields.filter(
    (f) =>
      o.stages !== undefined ||
      u.stages === '' ||
      f.kind !== 'yes_no' ||
      !/^(?:got it|approved|won|accepted|solved|fixed|done)\??$/i.test(f.name),
  );
  const own = given.length > 0;
  const one = (o.one ?? (o.name === undefined ? u.one : oneOf(o.name, u))).slice(0, 40);
  // "who has which key and since when" says nothing of the key itself
  const first = usualField(u.fields[0]!);
  // people first: "exhibitors: booth, power needed" says not who they are
  const nobody = own && PEOPLE.test(one) && !given.some((f) => f.kind === 'person');
  const thing = given.some((f) => f.name.toLowerCase() === one.toLowerCase())
    ? 'What'
    : first.name === 'What' && !/^(?:task|line)$/.test(one) && one !== u.one
      ? cap(one)
      : first.name;
  let base = !own
    ? u.fields.map(usualField).map((f, i) => (i === 0 && u === PLAIN ? { ...f, name: thing } : f))
    : nobody
      ? [{ name: 'Name', kind: 'person' as const }, ...given]
      : u === TRAIL || given.some(names)
        ? given
        : [{ ...first, name: thing }, ...given];
  const secret = base.filter((f) => SECRET.test(f.name));
  if (secret.length < base.length) base = base.filter((f) => !secret.includes(f));
  const seen = new Set<string>();
  let due = false;
  const fields: Field[] = [];
  const dated = base.filter((f) => f.kind === 'date');
  // "name, room, last watered": what such a line is called, not who
  const plainName = u === PLAIN && !PEOPLE.test(one) && !base.some((f) => f.kind === 'contact');
  for (const f0 of base) {
    const f = plainName && f0.kind === 'person' && /^name$/i.test(f0.name) ? { ...f0, kind: 'text' as const } : f0;
    if (seen.has(f.name.toLowerCase()) || fields.length >= LIMITS.fields) continue;
    seen.add(f.name.toLowerCase());
    const { due: d, ...rest } = f;
    const is = d === true && !due;
    if (is) due = true;
    fields.push({ id: `f${fields.length + 1}`, ...rest, ...(is ? { due: true as const } : {}) });
  }
  // one date that says nothing else is the one it is about
  const past = given.some((f) => /^(?:what|who) (?:was|were|happened|did|has)\b|\b(?:found|lost|happened)\b/i.test(f.name)) && /^when$/i.test(dated[0]?.name ?? ''); // prettier-ignore
  if (!due && !past && dated.length === 1 && !/\b(?:birthday|since|start|bought|last|sent|received|ordered)\b/i.test(dated[0]!.name)) {
    const i = fields.findIndex((f) => f.kind === 'date');
    if (i >= 0 && u.id !== 'spent' && u !== TRAIL) fields[i] = { ...fields[i]!, due: true };
  }
  // what comes back again and again is never done: "last watered, next watering"
  const again = u === PLAIN && fields.some((f) => f.kind === 'date' && /^(?:last|next) /i.test(f.name));
  // who came in and went out: nothing is left to do about it
  const visit = given.some((f) => /\b(?:in|arriv(?:al|ed))$/i.test(f.name)) && given.some((f) => /\b(?:out|departure|left)$/i.test(f.name));
  // a list of what happened, with a day and no word of what is to be done
  const event = u === PLAIN && given.length >= 3 && fields.every((f) => f.due !== true || /^(?:date|day|when)$/i.test(f.name));
  const span = given.some((f) => /^(?:from|start)$/i.test(f.name)) && given.some((f) => /^(?:until|till|to|end)$/i.test(f.name));
  const held = u.id !== 'lent' && given.some((f) => /^who has\b/i.test(f.name));
  // "recorded, edited, online": columns that are ticked say how far each is
  const ticks = given.filter((f) => f.kind === 'yes_no' && TICKED.test(f.name.replace(/\?$/, '')) && !PAID_TICK.test(f.name));
  const stages =
    o.stages ??
    stagesFrom(
      u.stages === '' || again || visit || event || span || held || o.record === true || ticks.length > 0
        ? []
        : u.stages.split('>').map((x) => x.trim()),
    );
  const has = (f: Omit<Field, 'id'>): boolean =>
    fields.some((x) => same(x.name, f.name) || (f.kind === 'contact' && x.kind === 'contact') || (f.due === true && x.due === true)) ||
    (f.kind === 'person' && fields.some((x) => x.kind === 'person'));
  const ideas = [...(own ? u.fields.map(usualField).filter((f) => f.due === true || f.kind === 'contact') : []), ...u.ideas.map(usualField)] // prettier-ignore
    .filter((f) => !has(f))
    .slice(0, 5);
  const name = cap(squash(o.name ?? u.called)).slice(0, LIMITS.name);
  return {
    name,
    one,
    fields,
    stages,
    ideas,
    ...(o.stages === undefined && stages.length > 0 ? { guessed: true as const } : {}),
    ...(o.door === true ? { door: true as const } : {}),
    ...(o.photo === true || u.id === 'repairs' ? { photo: true as const } : {}),
    left: [...(o.left ?? []), ...secret.map((f) => f.name)],
  };
}
/** What opens something belongs in a place made for it, and on no list a team shares. */
export const SECRET =
  /\b(?:passwords?|passcodes?|passphrases?|pin(?: codes?| numbers?)?|cvv|card numbers?|log-?in (?:data|details|names?)|credentials|secret keys?|api keys?|social security|alarm codes?)\b/i;
const MANY =
  /^(?:feedback|stock|inventory|equipment|maintenance|staff|people|children|property|fish|sheep|content|luggage|jewellery|clothing)$/;
/** One of them: "job applicants" is an applicant, "lent out" a loan. */
export function oneOf(name: string, u: Usual): string {
  const words = name.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+(?:of|for|in|from|to|at|on|with|that|which|who|we|i)\s+/)[0]!.trim().split(/\s+/); // prettier-ignore
  const last = words.at(-1) ?? '';
  if (last === '' || /^(?:list|out|tracker|board|log|crm|pipeline|database|register)$/.test(last)) return u.one;
  const s = singular(last);
  if (u.id === 'spent' || u.id === 'waiting') return u.one;
  // one thing that has many tasks: "the shop refit"
  if (u === PLAIN && s === last && !MANY.test(last)) return 'task';
  if (s === last && !/^(?:feedback|stock|inventory|equipment|maintenance)$/.test(last) && u !== PLAIN && !u.said.test(last)) return u.one;
  return s === last && /^(?:feedback|stock|inventory|equipment|maintenance|mileage|spending|hiring|recruitment|recruiting|content)$/.test(last) ? u.one : s; // prettier-ignore
}

// ---- what follows the name -------------------------------------------------------------------------------------------------------------------

export const FOLKS =
  '(?:people|customers?|clients?|members?|guests?|any(?:one|body)|every(?:one|body)|staff|colleagues?|employees?|tenants?|students?|pupils?|parents?|residents?|neighbours?|users?|visitors?|volunteers?|players?|the team|the staff|our \\p{L}+|teachers?)';
/** "We lend out tools and never know who has what", "requests keep getting lost". */
export const PAIN =
  /\b(?:(?:never|don't|do not|no longer) (?:really )?know (?:who has|what is|where|which|how far)|nobody knows (?:who|where|which|how far)|(?:los(?:e|ing)|lost) track of|(?:keep|always|get|gets|are|is) (?:getting )?(?:lost|forgotten|forgetting)|fall(?:s|ing)? through the cracks|so (?:that )?nothing (?:gets |is )?(?:lost|forgotten|missed))\b/i;
export interface Rest {
  readonly fields: Omit<Field, 'id'>[];
  readonly stages?: Stage[];
  readonly photo?: true;
  readonly door?: true;
  readonly left: string[];
}
/** "Customers should see where theirs is", said beside the rest. */
const OUTSIDE = new RegExp(`^(?:and\\s+)?(?:${FOLKS}|\\p{L}{3,}s)(?:\\s+\\p{L}+)?\\s+(?:should|can|could|need to|must|may|have to|want to)(?:\\s+be able to)?\\s+(?:also\\s+|easily\\s+)?(?:see|check|follow|look up|know|report|request|ask|submit|suggest|send|enter|hand in|propose|tell|sign up|apply|put|leave|add|book)\\b(?!.*\\b(?:only|not|never)\\b)`, 'iu'); // prettier-ignore
const ARROW = /\s*(?:→|➜|➡️?|⇒|->|=>|>|»)\s*/;
/** What follows the name: what is known of each, and what they go through. */
export function restOf(text: string, o: { readonly way?: boolean } = {}): Rest {
  let t = squash(text.replace(/\n+/g, '\n').replace(/^[\s?!.]+/, ''));
  const left: string[] = [];
  let stages: Stage[] | undefined;
  let door = false;
  const take = (names: readonly string[]): boolean => {
    const l = names.map((n) => n.replace(/^(?:to|into|and|then|finally)\s+(?!do\b|be\b|call\b|buy\b|read\b|collect\b)/i, '').trim()).filter((n) => n !== '' && n.length <= 40); // prettier-ignore
    if (stages !== undefined || l.length < 2 || l.length > LIMITS.stages) return false;
    stages = stagesFrom(l);
    return true;
  };
  const out = (m: RegExpExecArray, len = m[0].length): void => {
    t = `${t.slice(0, m.index)} ${t.slice(m.index + len)}`;
  };
  // a sentence of its own: who sees it, or nothing but stages
  const sentences = t.split(/(?<=[^\s.!?]{2})[.!?]\s+(?=\p{Lu})/u);
  if (sentences.length > 1 || OUTSIDE.test(t))
    t = sentences
      .filter((x, i) => {
        if (OUTSIDE.test(x)) {
          door = true;
          return false;
        }
        const l = i > 0 && !/[:=]/.test(x) ? listOf(x) : [];
        return !(l.length > 1 && statesOf(l)?.names.length === l.length && take(l));
      })
      .join('.\n');
  // "applied → interview → offer"
  let m = /(?:\b(?:stages?|status(?:es)?|columns?|goes|going|phases?|steps|flow|pipeline)\b\s*(?:are|is|:|from|through|=)?\s*)?([^\n,;:()→➜➡⇒>»]{2,30}(?:\s*(?:→|➜|➡️?|⇒|->|=>|>|»)\s*[^\n,;:()→➜➡⇒>».]{2,30}){1,9})/i.exec(t); // prettier-ignore
  if (m !== null && take(m[1]!.split(ARROW).map((x) => x.replace(/^.*\b(?:with|through|from|stages?|status(?:es)?|columns?)\s+/i, '')))) out(m); // prettier-ignore
  // "status (open, doing, done)" and "stages: …", "through applied, interview, offer and hired"
  if (stages === undefined) {
    m = /\b(?:status(?:es)?|stages?|state|phases?|progress|columns?)\s*(?:\(\s*([^)]+)\)|\[\s*([^\]]+)\])/i.exec(t);
    if (m !== null && take(listOf((m[1] ?? m[2])!.replace(/\s*(?:\/|\|)\s*|\s+or\s+/gi, ', ')))) out(m);
  }
  if (stages === undefined) {
    m = /\b(?:(?:in|with|the|these|and)\s+)*(?:stages?|statuses|status|phases?)\s*(?:are|is|can be|like|such as|being|:|=|[–-](?=\s))?\s+([^\n.;]+)/i.exec(t); // prettier-ignore
    if (m !== null) {
      const l = statesOf(listOf(m[1]!));
      if (l !== undefined && take(l.names)) out(m, m[0].length - l.rest.length);
    }
  }
  // "ordered / shipped / arrived", "open/fixed/won't fix"
  if (stages === undefined) {
    m =
      /(?:^|[,:;(\n]|\s[–—-]\s)\s*(?:(?:status|stage|state)\s+)?((?:[\p{L}'][\p{L}' ]{0,28}\s*\/\s*){1,8}[\p{L}'][\p{L}' ]{0,28}?)(?=\s*(?:$|[,:;.)\n]))/u.exec(
        t,
      );
    const l = m === null ? [] : m[1]!.split('/').map((x) => x.trim());
    if (m !== null && (l.length > 2 || l.every((x) => stateOf(x) !== undefined)) && statesOf(l)?.names.length === l.length && take(l))
      out(m);
  }
  if (stages === undefined) {
    m = /\b(?:through|goes from|going from|move from|moves? through|from|between)\s+([^\n.;]+)/i.exec(t);
    if (m !== null) {
      const chain = /\bto\b/i.test(m[1]!) && !m[1]!.includes(',') ? m[1]!.split(/\s+(?:to|via|then|until|and then)\s+/i) : listOf(m[1]!.replace(/\s+(?:to|via|then|and then)\s+/gi, ', ')); // prettier-ignore
      const l =
        statesOf(chain) ??
        (/^(?:through|goes from|going from|moves? )/i.test(m[0]) || (/^from\b/i.test(m[0]) && twoPlaces(chain))
          ? { names: chain, rest: '' }
          : undefined);
      if (l !== undefined && take(l.names)) out(m, m[0].length - l.rest.length);
    }
  }
  // "with to do, doing and done": all of them are stages, whatever they are called
  const parts = listOf(
    t
      .replace(/^(?:\s*(?:,|:|;|–|—|-|and|with|showing|including|incl\.?|containing|which has|that has|having)\s*)+/i, '')
      .replace(
        /\b(?:(?:the|these|with|as)\s+)*(?:columns?|fields?|headings?|details)\s*(?:are|is|:|=|for|like|such as|called)?\s*(?=\S)/gi,
        ' ',
      )
      .replace(/\b(?:i|we) (?:also )?(?:want|need|would like|'d like) to (?:see|know|note|have|write down|record|enter)\b\s*:?/gi, ', ')
      .replace(/\bfor each(?: \p{L}+)?(?: (?:i|we) (?:want|need) (?:to (?:see|know|note|have))?)?\b\s*:?/giu, ', '),
  );
  // a board's columns, and "where each project is: briefing, design, build": nothing in it tells of a thing
  if (stages === undefined && o.way === true && parts.length >= 3 && parts.every((x) => x.split(' ').length <= 4) && !parts.some(TELLS) && take(parts)) return { fields: [], ...(stages !== undefined ? { stages } : {}), ...(door ? { door: true as const } : {}), left }; // prettier-ignore
  if (stages === undefined && parts.length >= 2) {
    const l = statesOf(parts);
    if (l !== undefined && l.rest === '') {
      take(l.names);
      return { fields: [], ...(stages !== undefined ? { stages } : {}), ...(door ? { door: true as const } : {}), left };
    }
  }
  const fields: Omit<Field, 'id'>[] = [];
  let photo = false;
  for (const p of parts) {
    const words = p
      .replace(/^(?:and\s+)?(?:see\s+|know\s+|note\s+|show\s+)/i, '')
      .replace(/\s+(?:for each(?: one)?|of each|as well|too|please|etc)$/i, '');
    // what happens to it is what the stages show
    if (
      /^(?:(?:to )?(?:see|know|follow|check)\s+)?(?:what (?:happens|happened|becomes|is happening|comes) (?:with|to|of|about) (?:it|them|that)|how far (?:it|they|we|that|each)(?: \p{L}+)* (?:is|are|has|have)?.*|how far along .*|where (?:it|they|things|each one) stands?|what (?:its|the) (?:status|state) is|what happens|what (?:is|was) done|when (?:it|they) (?:is|are|will be) (?:done|ready|fixed))$/iu.test(
        words,
      )
    )
      continue;
    if (
      /^so (?:that )?/i.test(words) &&
      (PAIN.test(words) || /\b(?:forget|forgotten|lost|lose|miss(?:ed)?|know|knows|see|sees)\b/i.test(words))
    )
      continue;
    if (/^(?:with |and )?(?:an? )?(?:optional )?(?:photos?|pictures?|images?|pics?)(?: of .+)?$/i.test(words)) {
      photo = true;
      continue;
    }
    if (
      /^(?:so (?:that )?|sorted|ordered by|grouped|because|thanks|please|nothing|everybody can|everyone can|we can|i can|that's|it should|simple|nothing fancy)/i.test(
        words,
      ) ||
      words.split(/\s+/).length > 7
    ) {
      if (/\p{L}{3}/u.test(words) && !/^(?:thanks|please)/i.test(words)) left.push(words);
      continue;
    }
    if (/^(?:etc|and so on|the usual|everything|that kind of thing|more)$/i.test(words)) continue;
    // "where each one is", with no stages to say it
    const f = /^where (?:it|they|things|each one) (?:is|are)$/i.test(words) ? (stages === undefined ? fieldFrom('where') : undefined) : fieldFrom(words); // prettier-ignore
    if (f === undefined) continue;
    const { stages: st, added, ...plain } = f;
    if (st !== undefined) {
      if (st.length >= 2) take(st);
      continue;
    }
    // XO keeps the day a line came by itself
    if (added === true) continue;
    fields.push(plain);
  }
  return { fields, ...(stages !== undefined ? { stages } : {}), ...(photo ? { photo: true as const } : {}), ...(door ? { door: true as const } : {}), left }; // prettier-ignore
}
/** "From arrival to pickup": two words for where it begins and ends, no days, figures or names. */
const twoPlaces = (l: readonly string[]): boolean =>
  l.length === 2 && l.every((x) => /^(?:the )?\p{Ll}[\p{Ll}' -]{2,24}$/u.test(x) && x.split(' ').length <= 3 && !/\b(?:day|week|month|year|now|then|today|monday|start|end|one|other|here|there)\b/i.test(x)); // prettier-ignore
/** Not the name of a stage XO knows, and made like one: "filmed", "being written", "with the editor". */
const LIKE =
  /^(?:being \p{L}+|(?:with|at) (?:the|our|their|a) \p{L}+|(?:not |half )?\p{L}{3,}ed|to (?:be )?\p{L}+|in \p{L}+|under \p{L}+|ready for .+|waiting .+|(?:first|second|final|last) \p{L}+|(?:won't|will not|can't) \p{L}+|(?:not )?(?:written|sent|done|sold|won|lost|paid|bought|built|cut|shot|made|read|seen|met|taken|given|chosen|spoken to|broken|gone))$/iu;
/** What tells something about a thing, and is no stage of it. */
const TELLS = (x: string): boolean => {
  const f = fieldFrom(x);
  return f !== undefined && stateOf(x) === undefined && (['person', 'number', 'contact'].includes(f.kind) || (f.kind === 'date' && /\b(?:date|day|deadline|by|when|until|on|since|due)\b/i.test(x))); // prettier-ignore
};
/** Those at the beginning that are names of stages, and what comes after them. */
function statesOf(l: readonly string[]): { readonly names: string[]; readonly rest: string } | undefined {
  const bare = l.map((x) => x.replace(/^(?:and|then|finally|or)\s+/i, ''));
  const known = bare.map((x) => stateOf(x) !== undefined);
  const own = known.filter(Boolean).length;
  const like = bare.filter((x, i) => known[i] !== true && LIKE.test(x)).length;
  const n = bare.some(TELLS) ? own : own + (own > 0 || like >= 3 ? like : 0);
  if (l.length < 2 || l.some((x) => x.split(/\s+/).length > 5)) {
    // "applied, interview, offer, hired, and a note about each"
    const till = known.findIndex((k) => !k);
    return till >= 2 ? { names: l.slice(0, till), rest: '' } : undefined;
  }
  return n >= 2 && n >= l.length * 0.6 && (own >= 2 || !bare.some(TELLS)) ? { names: [...l], rest: '' } : undefined;
}
