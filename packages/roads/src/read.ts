/**
 * ADR 0153 — a plan as it was written anywhere: a table out of a chat, headings with bullets under them, a numbered list, a row of things in one
 * sentence. Each line gives a step, and what stands beside it says who, how long, by when, and what it waits for. What is no step is left out and
 * said; what nobody said is taken for granted and said as well.
 */
import { count } from '@xo/placing';
import { GLUE, stemsOf } from '@xo/ways';
import { DAY, lengthIn, MONTH, oneDate, stretchIn, type DayRules } from './days.js';
import { Calendar, dayNo, isoOf, ROAD_LIMITS, weekday, type Link, type Step } from './model.js';
import { inOrder } from './look.js';

export interface RoadRead {
  readonly name: string;
  readonly day?: string;
  readonly before?: true;
  readonly start?: string;
  readonly steps: readonly Step[];
  /** Taken for granted: which day, when it begins, that one follows the other. */
  readonly guessed: readonly ('day' | 'start' | 'order' | 'links')[];
  /** Parts of what was written that are no steps: "Risks", "Budget". */
  readonly skipped: readonly string[];
  /** What steps were said to wait for, and nothing here is called that. */
  readonly unknown: readonly string[];
  /** Columns that were not used. */
  readonly unused: readonly string[];
}
export interface ReadOptions {
  readonly today: string;
  readonly monthFirst?: boolean;
  /** People the workspace knows, by the whole of their name. */
  readonly people?: readonly string[];
  readonly work?: readonly number[];
}
interface Draft {
  title: string;
  part?: string;
  who: string[];
  days?: number;
  from?: string;
  to?: string;
  counted?: boolean;
  /** The days are those of the part it stands in, or of a whole week. */
  loose?: boolean;
  no?: string;
  after: string[];
  done?: boolean;
  hard?: boolean;
  going?: boolean;
  event?: boolean;
  notes: string[];
  /** It stands in a row where the order means something. */
  row?: number;
}
const clean = (s: string): string =>
  s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`|~~/g, '')
    .replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$)/g, '$1')
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ---- who ------------------------------------------------------------------------------------------------------------------------------------
const NO_ONE =
  /^(?:optional|urgent|critical|milestone|high|medium|low|important|key|tbc|tbd|tba|n\/?a|none|-|–|—|\?|if\s+needed|as\s+needed|ongoing|parallel|done|complete[d]?|pending|open|new|todo|to\s+do|not\s+started|in\s+progress|yes|no|must|should|could|nice\s+to\s+have|recommended|required|draft|final|e\.?g\.?.*|i\.?e\.?.*|incl.*|including.*|see\s.*|max(?:imum|\.|\s).*|min(?:imum|\.|\s).*|approx.*|etc\.?|weekend|weekday|online|remote|on\s?site)$/i;
const ROLE =
  /^(?:you|me|i|we|us|team|all|everyone|everybody|both|owner|founder|manager|director|marketing|sales|finance|legal|hr|it|ops|operations|design(?:er)?|dev(?:eloper)?s?|engineering|engineers?|contractors?|builders?|electricians?|plumbers?|painters?|suppliers?|vendors?|volunteers?|staff|admin|office|client|customer|landlord|agency|agent|architect|accountant|lawyer|solicitor|printer|caterer|photographer|coach|teacher|treasurer|secretary|chair|committee|pm|qa|product|front\s+desk|reception(?:ist)?|kitchen|warehouse|support|customer\s+service|conductor|florist|band|dj|musicians?|choir|librarians?|mayor|doctors?|dentist|parents?|hosts?|moderator|surveyor|consultants?|project\s+manager|site\s+manager|general\s+manager|shop\s+manager|office\s+manager|head\s+of\s+\p{L}+|\p{L}+\s+(?:team|lead|manager|committee|department|dept|crew)|(?:\p{L}+\s+){0,2}(?:editors?|designers?|photographers?|printers?|installers?|drivers?|trainers?|nurses?|teachers?|assistants?|coordinators?|temps?|helpers?|freelancers?|interns?|technicians?|surveyors?|inspectors?|writers?|bakers?|chefs?|board|trustees|council|suppliers?|contractors?|organi[sz]ers?|testers?|movers?|cleaners?|parents|students|members|committee)|(?:\d{1,2}|two|three|four|five|six|a\s+few|some)\s+(?!(?:days?|weeks?|months?|hours?|hrs?|min(?:ute)?s?|wks?)\b)\p{L}+)$/iu;
const NAME = "\\p{Lu}[\\p{L}'’.-]*(?:\\s+(?:\\p{Lu}[\\p{L}'’.-]*|(?:van|de|da|von|bin|al|el)\\s+\\p{Lu}[\\p{L}'’-]*)){0,2}";
const NOT_NAME =
  /^(?:mon|tue|wed|thu|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?$|^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$|^(?:week|month|day|phase|stage|step|task|q[1-4]|the|a|an|and|or|in|on|by|for|to|with|if|this|that|these|use|add|get|make|book|order|call|check|confirm|send|set|find|plan|note|goal|deadline|deliverable|output|see|tip|why|how|what|when|include|must|should|ensure|start|end)$/i;
class Who {
  private readonly first = new Map<string, string>();
  private readonly full = new Map<string, string>();
  constructor(people: readonly string[]) {
    const n = new Map<string, number>();
    for (const p of people) n.set(p.split(/\s+/)[0]!.toLowerCase(), (n.get(p.split(/\s+/)[0]!.toLowerCase()) ?? 0) + 1);
    for (const p of people) {
      this.full.set(p.toLowerCase(), p);
      const f = p.split(/\s+/)[0]!.toLowerCase();
      if (n.get(f) === 1 && f.length > 1) this.first.set(f, p);
    }
  }
  known(s: string): string | undefined {
    const t = s.toLowerCase().trim();
    return this.full.get(t) ?? this.first.get(t);
  }
  /** Those named here; nothing where it is something else. Sure where the place itself says that it is about who. */
  in(text: string, sure: boolean): string[] | undefined {
    const t = clean(text)
      .replace(/^@/, '')
      .replace(/\s+\((?:lead|owner|support|backup)\)/gi, '')
      .trim();
    if (
      t === '' ||
      NO_ONE.test(t) ||
      /\d/.test(t.replace(/(?<!\p{L})\d{1,2}\s+(?!(?:days?|weeks?|months?|hours?|hrs?|min(?:ute)?s?|wks?)\b)(?=\p{Ll})/gu, '')) ||
      t.length > 90 ||
      /^\d/.test(t)
    )
      return undefined;
    const parts = t.split(/\s*(?:,|;|&|\+|\/|\band\b|\bwith\b)\s*@?/i).filter((x) => x !== '');
    const out: string[] = [];
    for (const p of parts) {
      const k = this.known(p);
      if (k !== undefined) out.push(k);
      else if (ROLE.test(p)) out.push(cap(p));
      else if (
        new RegExp(`^${NAME}$`, 'u').test(p) &&
        !p.split(/\s+/).some((w) => NOT_NAME.test(w.replace(/\.$/, ''))) &&
        (sure || p.split(/\s+/).length <= 2)
      )
        out.push(p);
      else if (sure && p.length <= 40 && p.split(/\s+/).length <= 5) out.push(cap(p));
      else return undefined;
    }
    return out.length > 0 && out.length <= 6 ? [...new Set(out)] : undefined;
  }
}
const OWNER =
  /^(?:owners?|leads?|responsible|who|assigned\s+to|assignees?|person|led\s+by|handled\s+by|done\s+by|by|with|resp\.?|dri|in\s+charge|accountable)\s*[:=-]?\s+|^@/i;

// ---- what a piece of a line says -------------------------------------------------------------------------------------------------------------
const WAITS =
  /^(?:(?:can\s+)?(?:only\s+)?(?:starts?\s+|begins?\s+)?(?:after|once|following|when)|depends\s+on|dependent\s+on|dep(?:endenc(?:y|ies)|s)?|requires?|needs|waits?\s+(?:for|on)|blocked\s+by|prereq(?:uisite)?s?|predecessors?)\s*[:=]?\s+(.+)$/i;
const DONE = /^(?:done|completed?|finished|ready|✓|✔|yes|100\s*%)$/i;
const GOING = /^(?:in\s+progress|started|ongoing|under\s?way|wip|doing|[1-9]\d?\s*%)$/i;
const LABEL =
  /^(?:(tasks?|steps?|actions?|activity|what)|(owners?|leads?|who|responsible|assigned(?:\s+to)?|assignees?|person)|(durations?|length|time(?:\s+needed)?|effort|estimate|how\s+long|takes)|(dates?|timeline|timing|when|start(?:\s+date)?|end(?:\s+date)?|due(?:\s+date)?|deadline|by|target(?:\s+date)?|finish)|(depend(?:s\s+on|enc(?:y|ies))|after|requires?|needs|prerequisites?|waits\s+for|predecessors?)|(status|progress))\s*:\s*(.*)$/i;
interface Rules extends DayRules {
  readonly week: number;
}
/** Puts what a piece says into the step; false where it says nothing of that kind. */
function piece(
  d: Draft,
  raw: string,
  r: Rules,
  who: Who,
  place: 'aside' | 'label' | 'cell',
  role?: 'who' | 'long' | 'when' | 'from' | 'to' | 'after' | 'status',
): boolean {
  const t = clean(raw).replace(/^[\s,;:–—-]+|[\s,;:]+$/g, '');
  if (t === '' || /^(?:-|–|—|n\/?a|none|tbc|tbd|tba|\?|no)$/i.test(t)) return true;
  if (
    role === 'status' ||
    (role === undefined && (DONE.test(t) || GOING.test(t) || /^(?:not\s+started|to\s?do|pending|open|planned)$/i.test(t)))
  ) {
    if (DONE.test(t)) d.done = true;
    else if (GOING.test(t)) d.going = true;
    else if (role === undefined && place === 'aside' && !/^(?:not\s+started|to\s?do|pending|open|planned)$/i.test(t)) return false;
    return true;
  }
  if (role === 'who' || (role === undefined && OWNER.test(t))) {
    const w = who.in(t.replace(OWNER, ''), true);
    if (
      w !== undefined &&
      !(
        role === undefined &&
        /^(?:by|with)\s/i.test(t) &&
        w.every((x) => who.known(x) === undefined && !ROLE.test(x) && !/^\p{Lu}/u.test(t.replace(OWNER, '')))
      )
    ) {
      d.who.push(...w);
      return true;
    }
    if (role === 'who') return false;
  }
  const waits = WAITS.exec(t);
  // "about 10 days after the templates": what it waits for, and the days between are kept as a word
  const gap =
    role === undefined
      ? /^(?:about\s+|around\s+|~\s*)?(?:\d{1,3}|two|three|four|five|six|ten)\s+(?:working\s+)?(?:days?|weeks?)\s+after\s+(\p{L}.{2,})$/iu.exec(
          t,
        )
      : null;
  if (gap !== null && stretchIn(gap[1]!, r) === undefined) {
    d.after.push(gap[1]!);
    d.notes.push(t);
    return true;
  }
  if (
    role === 'after' ||
    (role === undefined && waits !== null && !/^(?:needs|requires?)\s+(?:\d+\s+\p{L}|a\b|an\b|two|three|four|five|some|more)/iu.test(t))
  ) {
    const said = (waits?.[1] ?? t).replace(
      /\s+(?:is|are|has|have)\s+(?:been\s+)?(?:done|complete[d]?|finished|signed|ready|in|over|approved|confirmed|back|agreed)\b.*$/i,
      (m) => (/(?:done|complete|finished|ready)/i.test(m) ? '' : m),
    );
    // "after 5 January" is a day
    const s = stretchIn(said, r);
    if (
      s !== undefined &&
      s.at < 3 &&
      s.said.length >= said.length - 4 &&
      s.counted !== true &&
      !/^(?:\d{1,3}(?:\.\d+)*[\s,&and]*)+$/.test(said)
    ) {
      d.from ??= isoOf(dayNo(s.to ?? s.from!) + 1);
      return true;
    }
    d.after.push(said);
    return true;
  }
  if (role === 'long' || (role === undefined && lengthIn(t, r.week, true) !== undefined)) {
    const l = lengthIn(t, r.week, role === undefined);
    if (l !== undefined) {
      d.days ??= l.days;
      return true;
    }
    if (role === 'long') return piece(d, raw, r, who, place, 'when');
  }
  const s = stretchIn(t, r);
  const fixed =
    /^(?:it(?:'s|\s+is)\s+)?(?:already\s+)?(?:booked|scheduled|fixed|set|confirmed|planned|held|arranged)\s+(?:for|on|in)\s+/i.exec(t);
  if (s !== undefined && fixed !== null && s.from !== undefined) d.hard = true;
  if (
    s !== undefined &&
    (role !== undefined ||
      place === 'label' ||
      fixed !== null ||
      (s.from === undefined && t.length <= 60) ||
      s.said.length >= t.length * 0.55 ||
      (s.at <= 4 && t.length - s.said.length <= 14))
  ) {
    // "Week 1 (4–8 Jan)": the days that were written win over those that were counted
    const rest = `${t.slice(0, s.at)} ${t.slice(s.at + s.said.length)}`;
    const real =
      s.rough === true
        ? stretchIn(rest, { today: r.today, ...(r.monthFirst !== undefined ? { monthFirst: r.monthFirst } : {}) })
        : undefined;
    const x = real ?? s;
    const [from, to] = role === 'to' ? [undefined, x.to ?? x.from] : role === 'from' ? [x.from ?? x.to, undefined] : [x.from, x.to];
    if (from !== undefined) d.from = d.from !== undefined && d.from > from ? d.from : from;
    if (to !== undefined) d.to = to;
    if (x.counted === true) d.counted = true;
    const l = lengthIn(rest, r.week);
    if (l !== undefined && d.days === undefined && role === undefined) d.days = l.days;
    return true;
  }
  if (role === 'when' && lengthIn(t, r.week) !== undefined) {
    d.days ??= lengthIn(t, r.week)!.days;
    return true;
  }
  if (role === undefined && place === 'aside') {
    if (/^milestone$/i.test(t)) {
      d.event = true;
      return true;
    }
    const w = who.in(t, false);
    if (w !== undefined) {
      d.who.push(...w);
      return true;
    }
  }
  return false;
}
const aside = (d: Draft, t: string, r: Rules, who: Who): boolean => {
  if (piece(d, t, r, who, 'aside')) return true;
  // "Asha, 3 days, after 1": each of them, where all of them say something
  const bits = t.split(/\s*(?:[,;|·•]|\s[–—]\s)\s*(?!\d{4}\b)/).filter((x) => x.trim() !== '');
  if (bits.length < 2) return false;
  const copy: Draft = { ...d, who: [...d.who], after: [...d.after], notes: [...d.notes] };
  const read = bits.filter((b) => piece(copy, b, r, who, 'aside'));
  if (read.length < Math.ceil(bits.length / 2)) return false;
  for (const b of bits) if (!read.includes(b) && b.length > 2) copy.notes.push(clean(b));
  Object.assign(d, copy);
  return true;
};
/** "this can take 6–8 weeks, so start now": how long, in the middle of a remark. */
const remark = (d: Draft, t: string, r: Rules): boolean => {
  const m =
    /\b(?:takes?|need(?:s|ing)?|allow|lead\s+time(?:\s+(?:of|is))?|plan)\s+(?:about\s+|around\s+|up\s+to\s+|at\s+least\s+|roughly\s+|~\s*)*(.+)$/i.exec(
      clean(t),
    );
  const l = m === null ? undefined : lengthIn(m[1]!, r.week);
  if (l === undefined || l.at > 2 || d.days !== undefined) return false;
  d.days = l.days;
  d.notes.push(clean(t));
  return true;
};

/** The days of the part it stands in: somewhere in them it is done. */
const inherit = (d: Draft, p: Draft): void => {
  if (p.from === undefined && p.to === undefined) return;
  if (p.from !== undefined) d.from = p.from;
  if (p.to !== undefined && (d.days === undefined || p.from === undefined)) d.to = p.to;
  if (p.counted === true) d.counted = true;
  if (p.from !== undefined && p.from !== p.to) d.loose = true;
};
/** Surely people, and no subject the rest is about. */
const persons = (s: string, who: Who): boolean =>
  s
    .split(/\s*(?:,|&|\+|\/|\band\b)\s*/i)
    .every(
      (x) => who.known(x) !== undefined || /^(?:you|me|we|us|everyone|everybody|all|team|contractors?|builders?|volunteers?)$/i.test(x),
    );
/** One line that is a step, with everything it says beside its title. */
function stepOf(line: string, r: Rules, who: Who): Draft | undefined {
  const d: Draft = { title: '', who: [], after: [], notes: [] };
  let t = line.trim();
  // "Race day: 10 April"
  const named = new RegExp(`^\\W*(${GOAL_LABEL})\\W*(?::|\\s[–—-])\\W*(${DAY})\\W*$`, 'iu').exec(clean(t));
  const at = named === null ? undefined : oneDate(named[2]!.replace(/\.$/, ''), r);
  if (at !== undefined) return { ...d, title: cap(named![1]!), from: at, to: at, hard: true };
  const box = /^(?:\[( |x|X|✓|✔)?\]|(☐|⬜|◻|□)|(☑|✅|✔️?))\s*/u.exec(t);
  if (box !== null) {
    if ((box[1] !== undefined && box[1].trim() !== '') || box[3] !== undefined) d.done = true;
    t = t.slice(box[0].length);
  }
  if (/^~~.+~~/.test(t)) d.done = true;
  const no = /^(?:(?:step|task)\s+)?#?(\d{1,3}(?:\.\d{1,2})*|[A-Z]\d{0,2}|T\d{1,3})\s*[.):–—-]\s+(?=\S)/i.exec(t);
  if (no !== null && !(no[1]!.length === 1 && /[a-z]/.test(no[1]!))) {
    d.no = no[1]!;
    t = t.slice(no[0].length);
  }
  // a bold beginning is the title, or says of what kind the rest is
  const bold = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*(:|[–—-](?=\s))?\s*(.*)$/s.exec(t);
  let details: string | undefined;
  if (bold !== null) {
    const own = clean(bold[1]!).replace(/:$/, '');
    // "**Step 2 – Ask the schools**"
    const step = /^(?:step|task)\s+(\d{1,3})\s*[.):–—-]\s*(?=\S{2})/i.exec(own);
    if (step !== null) d.no = step[1]!;
    const head = own.slice(step?.[0].length ?? 0);
    const rest = bold[3] ?? '';
    const probe: Draft = { title: '', who: [], after: [], notes: [] };
    if (
      rest !== '' &&
      head.length <= 40 &&
      (persons(head, who) || (stretchIn(head, r)?.said.length ?? 0) >= head.length * 0.5) &&
      (aside(probe, head, r, who) || who.in(head, false) !== undefined)
    ) {
      if (probe.who.length + probe.after.length === 0 && probe.from === undefined && probe.to === undefined && probe.days === undefined)
        probe.who.push(...who.in(head, false)!);
      Object.assign(d, { ...probe, no: d.no, done: d.done });
      t = rest;
    } else {
      d.title = head;
      details = rest;
      t = head;
    }
  }
  t = clean(t);
  // "5 Jan: sign the lease", "Week 2 – paint"
  if (d.title === '') {
    const lead = /^([^:–—]{2,42}?)\s*(?::|\s[–—-])\s+(.+)$/.exec(t);
    if (lead !== null && (lead[1]!.match(/[([]/g) ?? []).length === (lead[1]!.match(/[)\]]/g) ?? []).length) {
      const probe: Draft = { title: '', who: [], after: [], notes: [] };
      const w = who.in(lead[1]!, false);
      const s = stretchIn(lead[1]!, r);
      if (s !== undefined && s.said.length >= lead[1]!.trim().length * 0.6 && piece(probe, lead[1]!, r, who, 'label')) {
        Object.assign(d, { from: probe.from, to: probe.to, counted: probe.counted });
        t = lead[2]!;
      } else if (w !== undefined && (w.every((x) => who.known(x) !== undefined) || w.every((x) => ROLE.test(x)))) {
        d.who.push(...w);
        t = lead[2]!;
      } else {
        // "Drywall: 5 days, after plumbing"
        const said: Draft = { title: '', who: [], after: [], notes: [] };
        const rest = lead[2]!.replace(/\s*\(([^()]*)\)/g, (m, x: string) =>
          aside(said, x, r, who) || remark(said, x, r) ? '' : (said.notes.push(x), ''),
        );
        if (aside(said, rest, r, who)) {
          Object.assign(d, { ...said, no: d.no, done: d.done ?? said.done });
          t = lead[1]!;
        }
      }
    }
  }
  const outside = (text: string): string => {
    let x = text;
    // what stands in brackets
    for (const m of [...x.matchAll(/\s*[([]([^()[\]]{1,120})[)\]]/g)].reverse())
      if (aside(d, m[1]!, r, who) || remark(d, m[1]!, r)) x = `${x.slice(0, m.index)}${x.slice(m.index + m[0].length)}`;
    // what stands behind a dash or a bar, from the end
    for (;;) {
      const m = /^(.*\S)\s*(?:\s[–—-]{1,2}|→|\||·|;)\s+((?:(?!\s[–—-]{1,2}\s)[^|·;])+)$/s.exec(x);
      if (m === null || !(aside(d, m[2]!, r, who) || remark(d, m[2]!, r))) break;
      x = m[1]!;
    }
    return x;
  };
  if (details !== undefined && details !== '') {
    const left = outside(` ${details}`).trim();
    if (left !== '' && !aside(d, left, r, who)) {
      const first = /^(.{1,60}?)(?:\s[–—-]\s|:\s|\.\s)(.*)$/s.exec(left);
      if (first !== null && aside(d, first[1]!, r, who)) d.notes.push(clean(first[2]!));
      else d.notes.push(clean(left.replace(/^[:–—-]\s*/, '')));
    }
  }
  t = outside(t);
  // "Asha to sign the lease"
  const to = new RegExp(
    `^(${NAME}|you|we)\\s+(?:to|will|should|must|needs\\s+to)\\s+(?!(?:the|a|an|all|our|your|my|each|every|other|new)\\b)(\\p{Ll}.+)$`,
    'u',
  ).exec(t);
  if (to !== null && !VERB.test(to[1]!.split(/\s+/)[0]!)) {
    const w = who.in(to[1]!, false);
    if (w !== undefined) {
      d.who.push(...w);
      t = to[2]!;
    }
  }
  // "Farah tests it with three clients", "IT builds the form"
  const own = d.who.length === 0 && d.title === '' ? doing(t, who, true) : undefined;
  if (own !== undefined) {
    d.who.push(...own.who);
    t = own.text;
  }
  // "Train the staff for 3 days", "Order the counter 4 weeks"
  const long =
    /^(.{4,}?)[,;:]?\s+(?:(?:for|takes?|in|over|needs|about|~)\s+)*(\S+(?:\s*(?:-|–|to)\s*\S+)?\s*(?:working\s+|business\s+)?(?:days?|weeks?|months?|hours?|hrs?))$/i.exec(
      t,
    );
  if (
    long !== null &&
    d.days === undefined &&
    !/\b(?:every|last|first|next|within|of|per|the|once|twice|times)$/i.test(long[1]!) &&
    lengthIn(long[2]!, r.week, true) !== undefined
  ) {
    d.days = lengthIn(long[2]!, r.week, true)!.days;
    t = long[1]!;
  }
  // "@asha" anywhere
  t = t.replace(/\s*@([\p{L}][\p{L}'-]*)/gu, (all, n: string) => {
    d.who.push(who.known(n) ?? cap(n));
    return '';
  });
  // "Sign the lease by 9 January", "Order the counter, 4 weeks", "Paint after the counter is in"
  const by = stretchIn(t, r);
  if (by !== undefined && d.from === undefined && d.to === undefined && by.counted !== true) {
    const before = t.slice(0, by.at).trimEnd();
    const behind = t.slice(by.at + by.said.length).trim();
    if (
      before.length > 2 &&
      (behind === '' || /^(?:at\s|\(|,|\.|and\s)/i.test(behind)) &&
      !/\b(?:the|of|from|since|until|dated)$/i.test(before)
    ) {
      if (by.from !== undefined) d.from = by.from;
      if (by.to !== undefined) d.to = by.to;
      t = `${before.replace(/[\s,–—-]+$/, '')}${behind !== '' && !/^[.,(]/.test(behind) ? ` ${behind}` : ''}`;
    }
  }
  // "Book the van, 3 days, Ben": from the end, as long as each says how long, by whom or when
  const ends = t.split(/,\s+/);
  const isLong = (x: string) => lengthIn(x, r.week, true) !== undefined;
  const sureOf = (x: string) =>
    /^(?:everyone|everybody|all|both|all\s+of\s+us|me|you|we|us)$/i.test(x.trim()) ||
    (who.in(x, false)?.every((n) => who.known(n) !== undefined) ?? false);
  const some = ends.slice(1).some(isLong);
  for (let k = 0; k < 3 && ends.length > 1; k++) {
    const x = ends.at(-1)!.trim();
    if (x.length > 40 || ends.slice(0, -1).join(', ').length < 3) break;
    const name = some && /^\p{Lu}[\p{Ll}'’-]+(?:\s+(?:(?:and|&)\s+)?\p{Lu}[\p{Ll}'’-]+)*$/u.test(x) && who.in(x, false) !== undefined;
    const said = sureOf(x) || name ? cap(x) : x;
    if (!(isLong(x) || sureOf(x) || name) || !aside(d, said, r, who)) break;
    ends.pop();
  }
  t = ends.join(', ');
  const wait = /^(.{4,}?)[,;]?\s+((?:once|after|as\s+soon\s+as)\s+(?!sales|hours|care|school|work\b|party|that\b|this\b).{3,})$/i.exec(t);
  if (wait !== null) {
    d.after.push(wait[2]!.replace(/^(?:once|after|as\s+soon\s+as)\s+/i, ''));
    t = wait[1]!;
  }
  if (/\bmilestone\b\s*:?/i.test(t) && t.length > 12) {
    d.event = true;
    t = t.replace(/^\s*milestone\s*:?\s*/i, '').replace(/\s*\(?\bmilestone\b\)?\s*$/i, '');
  }
  if (d.title === '') d.title = t;
  else if (t !== '' && t !== d.title) d.title = t;
  d.title = cap(
    d.title
      .replace(/^[\s:–—-]+|[\s:;,–—-]+$/g, '')
      .replace(/(?<![A-Z]|etc)\.$/, '')
      .trim(),
  );
  // a title that is a whole paragraph: its first sentence, the rest is a note
  if (d.title.length > 110) {
    const m = /^(.{12,110}?)(?:[.;:]\s|\s[–—-]\s|,\s)(.*)$/s.exec(d.title);
    if (m !== null) {
      d.notes.unshift(m[2]!);
      d.title = m[1]!;
    } else d.title = `${d.title.slice(0, 107).replace(/\s+\S*$/, '')}…`;
  }
  d.who = [...new Set(d.who)];
  return /\p{L}{2,}/u.test(d.title) ? d : undefined;
}

// ---- tables ---------------------------------------------------------------------------------------------------------------------------------
type Role = 'title' | 'who' | 'long' | 'when' | 'from' | 'to' | 'after' | 'status' | 'part' | 'no' | 'notes';
const HEADS: readonly (readonly [Role, RegExp])[] = [
  ['no', /^(?:#|no\.?|nr\.?|id|step\s*(?:#|no\.?)|task\s*(?:#|no\.?|id))$/i],
  ['after', /depend|must\s+follow|^follows?$|predecessor|prereq|^after$|waits?\s+(?:for|on)|blocked\s+by|^needs$|^requires$/i],
  ['who', /owner|respons|^who|assign|^lead|^person|^people$|^role$|^by\s+whom|accountable|^pic$|^done\s+by|contact|^resource\s+names?$/i],
  [
    'long',
    /durat|length|how\s+long|^est|effort|^(?:working|business|work|calendar)\s+days?$|days?\s*(?:needed|required)?$|^time(?:\s+(?:needed|required))?$|^weeks?\s+(?:needed|required)$/i,
  ],
  ['from', /^(?:planned\s+)?(?:start|begin|from)/i],
  ['to', /^(?:planned\s+)?(?:end|finish|due|deadline|complet(?:e|ion)|until|by(?:\s+when)?$|to$|target)/i],
  ['status', /status|progress|^done|^state$|complete\??$/i],
  ['when', /^(?:when|dates?|time\s?frame|timeline|timing|schedule|weeks?|week\s*#?|month|period|target\s+dates?|days?)\b/i],
  ['part', /^(?:phase|stage|workstream|area|category|section|group|part|theme|track|sprint)/i],
  ['notes', /note|comment|detail|remark|description|output|deliverable|why|cost|budget|risk|goal|outcome|result|priority|resource|tool/i],
];
const TITLES =
  /^(?:(?:key|main|core|action)\s+)?(?:tasks?|steps?|activit(?:y|ies)|actions?|what|to\s?-?do|items?|milestones?|deliverables?|work|jobs?|focus|description|task\s+name|name|action\s+items?|what\s+(?:happens|needs\s+to\s+(?:happen|be\s+done))|things?\s+to\s+do)$/i;
function rolesOf(head: readonly string[]): (Role | undefined)[] | undefined {
  const h = head.map((x) => clean(x));
  // "Focus" and "Name" are what is done only where nothing says it better
  const best = h.findIndex((x) =>
    /^(?:(?:key|main|core|action)\s+)?(?:tasks?|steps?|activit(?:y|ies)|actions?|action\s+items?|to\s?-?dos?|task\s+name|what)$/i.test(x),
  );
  const title = best >= 0 ? best : h.findIndex((x) => TITLES.test(x));
  const roles: (Role | undefined)[] = h.map((x, i) =>
    i === title ? 'title' : /^focus|^theme/i.test(x) ? 'part' : HEADS.find(([, re]) => re.test(x))?.[0],
  );
  if (title >= 0) return roles;
  // "Milestone date" is a day, "Deliverable" beside nothing better is what is done
  const second = roles.findIndex((r, i) => r === 'notes' && /deliverable|description|output/i.test(h[i]!));
  const part = roles.indexOf('part');
  const at = second >= 0 ? second : part;
  if (at < 0) return undefined;
  roles[at] = 'title';
  return roles;
}
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((x) => x.trim());
function tableSteps(rows: readonly (readonly string[])[], r: Rules, who: Who, part: Draft, out: Draft[], unused: Set<string>): boolean {
  const roles = rolesOf(rows[0]!);
  if (roles === undefined) return false;
  const used = roles.filter((x) => x !== undefined && x !== 'notes');
  if (used.length < 2 && rows.length < 4) return false;
  let phase = part.part;
  const plural =
    /s$/i.test(clean(rows[0]![roles.indexOf('title')]!)) || /^(?:what|focus|work)$/i.test(clean(rows[0]![roles.indexOf('title')]!));
  roles.forEach((x, i) => x === undefined && clean(rows[0]![i]!) !== '' && unused.add(clean(rows[0]![i]!)));
  for (const row of rows.slice(1)) {
    const get = (x: Role) => row.flatMap((c, i) => (roles[i] === x && clean(c) !== '' ? [c] : []));
    const raw = get('title')[0];
    const p = get('part')[0];
    if (p !== undefined) phase = clean(p).replace(/:$/, '');
    if (raw === undefined) {
      // a row with one cell only is a heading
      const one = row.map(clean).filter((c) => c !== '');
      if (one.length === 1) phase = one[0]!.replace(/:$/, '');
      continue;
    }
    if (/^(?:total|sum|buffer\s*$)/i.test(clean(raw))) continue;
    if (row.filter((c) => clean(c) !== '').length === 1 && row.length > 2 && /^\*\*|:$/.test(raw.trim())) {
      phase = clean(raw).replace(/:$/, '');
      continue;
    }
    const many = raw
      .split(/<br\s*\/?>|\s*[;•]\s+|(?:^|\s)[-–]\s(?=\p{Lu})/iu)
      .map((x) => x.replace(/^[-•*\s]+/, ''))
      .filter((x) => clean(x) !== '');
    const list =
      many.length > 1
        ? many
        : plural &&
            raw.split(',').length >= 2 &&
            !/\([^)]*,[^)]*\)/.test(raw) &&
            raw.split(/,\s*(?:and\s+)?/).every((x) => clean(x).length >= 4 && clean(x).split(/\s+/).length <= 7)
          ? raw.split(/,\s*(?:and\s+)?/)
          : [raw];
    const from = out.length;
    for (const one of list) {
      const d = stepOf(one, r, who);
      if (d === undefined) continue;
      if (phase !== undefined) d.part = phase;
      const no = get('no')[0];
      if (no !== undefined && list.length === 1) d.no = clean(no).replace(/^#/, '');
      for (const x of ['who', 'long', 'when', 'from', 'to', 'after', 'status'] as const)
        for (const c0 of get(x)) {
          // "3–4" under "Week" is weeks 3 to 4
          const unit = (x === 'long' ? /\b(week|month|day)s?\b/i : /^(week|month|day)/i).exec(clean(rows[0]![roles.indexOf(x)]!))?.[1];
          const over = clean(rows[0]![roles.indexOf(x)]!);
          const c =
            unit !== undefined && /^\W*\d{1,3}(?:\s*(?:-|–|to|&)\s*\d{1,3})?\W*$/.test(c0)
              ? x === 'long'
                ? `${c0} ${unit}s`
                : `${unit} ${c0}`
              : /^(?:week|w\/?c|wc)\s*(?:of|starting|commencing|beginning|from)?$/i.test(over) &&
                  /^\W*(?:\p{L}+\s+\d|\d{1,2}[\s./-])/u.test(c0) &&
                  !/^\W*week|[-–]|\bto\b/i.test(c0)
                ? `week of ${c0}`
                : c0;
          if (!piece(d, c, r, who, 'cell', x) && clean(c) !== '') d.notes.push(clean(c));
        }
      for (const c of get('notes')) d.notes.push(clean(c));
      if (list.length > 1) {
        delete d.days;
        if (d.from !== undefined && d.from !== d.to) d.loose = true;
      }
      if (d.counted === true) d.loose = true;
      d.row = out.length;
      out.push(d);
    }
    // a phase that says when, for those rows whose own cell is empty
    if (p !== undefined) {
      const probe: Draft = { title: '', who: [], after: [], notes: [] };
      if (stretchIn(p, r) !== undefined && piece(probe, stretchIn(p, r)!.said, r, who, 'label'))
        for (const d of out.slice(from))
          if (d.from === undefined && d.to === undefined)
            Object.assign(d, {
              ...(probe.from !== undefined ? { from: probe.from } : {}),
              ...(probe.to !== undefined ? { to: probe.to } : {}),
              ...(probe.counted === true ? { counted: true } : {}),
              loose: true,
            });
    }
  }
  return true;
}

// ---- the whole text --------------------------------------------------------------------------------------------------------------------------
const NO_STEPS =
  /^(?:\W|\d)*(?:(?:key|main|potential|possible|some|quick|top|important|critical|other|a\s+few|my|final|general)\s+)*(?:risks?|budget|costs?|assumptions?|success\s+(?:criteria|metrics?)|kpis?|metrics|notes?|tips?|caveats?|open\s+questions?|questions?|constraints?|scope|out\s+of\s+scope|overview|summary|background|context|goals?|objectives?|stakeholders?|roles?(?:\s+(?:and|&)\s+responsibilities)?|raci|team|resources?|tools?|communication(?:s)?(?:\s+plan)?|contingenc(?:y|ies)|dependenc(?:y|ies)|critical\s+path|watch\s*-?outs?|things\s+to\s+(?:watch|consider|keep\s+in\s+mind|note)|what\s+could\s+go\s+wrong|if\s+(?:things|something|you).*|why\s+this.*|how\s+to\s+use.*|what\s+i\s+need\s+from\s+you|next\s+steps?\s+for\s+me|a\s+note\s+on.*|legend|who.s\s+who|materials?(?:\s+list)?|shopping\s+list|packing\s+list|recommendations?|considerations?|buffers?|must[\s-]dos?\s+not\s+to\s+miss|priorit(?:y|ies)|at\s+a\s+glance|before\s+you\s+(?:start|begin))\b/i;
const PLAIN_END =
  /^(?:want|would\s+you|let\s+me\s+know|shall\s+i|do\s+you\s+want|if\s+you|i\s+can|i've|i\s+have|here(?:'s|\s+is|\s+are)|this\s+(?:plan|timeline|schedule)|note|the\s+(?:biggest|key|main|critical)|total|sure|certainly|of\s+course|great|happy|below|based|assuming|remember|good\s+luck|hope|feel\s+free)\b/i;
const HEAD = /^(#{1,6})\s+(.*)$/;
const BULLET = /^(\s*)(?:[-*+•‣◦▪●–]\s+|(?=(?:\[[ xX✓✔]?\]|☐|☑|✅|⬜)\s))(.*)$/u;
const NUMBER = /^(\s*)(\d{1,3}(?:\.\d{1,2})*(?=[.)])|\d{1,3}(?:\.\d{1,2})+(?=\s)|[a-zA-Z](?=[.)]))[.)]?\s+(.*)$/;

/** People who are said where only people stand, "Omar to choose", "(Omar)", "@omar", are people where they stand before a colon as well. */
function namesIn(text: string): string[] {
  const sure = new Set<string>();
  const lead: string[] = [];
  const often = new Map<string, number>();
  for (const l of text.split('\n')) {
    const t = clean(l.replace(/^[\s*•\d.)-]+/, ''));
    for (const m of [
      ...t.matchAll(/@(\p{L}[\p{L}'-]+)/gu),
      ...t.matchAll(/^(\p{Lu}[\p{Ll}'-]+)\s+(?:to|will|should)\s+(?!(?:the|a|an|all|our|your|my|each|every|other|new)\b)\p{Ll}/gu),
      ...t.matchAll(/\((\p{Lu}[\p{Ll}'-]+)\)\s*$/gu),
      ...t.matchAll(/\s[–—-]\s+(\p{Lu}[\p{Ll}'-]+)\s*$/gu),
    ])
      if (!NOT_NAME.test(m[1]!) && !VERB.test(m[1]!) && !NO_ONE.test(m[1]!) && !ROLE.test(m[1]!)) sure.add(cap(m[1]!));
    // whoever begins several lines does what stands on them
    const b = /^(\p{Lu}[\p{Ll}'-]+(?:\s\p{Lu}[\p{Ll}'-]+)?)\s*(?::|\s[–—-])\s+\p{Ll}/u.exec(t)?.[1];
    if (b !== undefined && !b.split(' ').some((w) => NOT_NAME.test(w) || VERB.test(w)) && !ROLE.test(b)) {
      often.set(b, (often.get(b) ?? 0) + 1);
      if (often.get(b) === 2) sure.add(b);
    }
    // "Farah maps the process", and "Farah tests it" further down
    const f =
      /^(\p{Lu}[\p{Ll}'-]+)(?:\s+(?:and|&)\s+(\p{Lu}[\p{Ll}'-]+)\s+\p{Ll}{2,}|\s+\p{Ll}{2,}s)\s+(?:the|a|an|our|all|it|them|with|\d)\b/u.exec(
        t,
      );
    for (const n of f === null ? [] : [f[1]!, ...(f[2] !== undefined ? [f[2]] : [])])
      if (!NOT_NAME.test(n) && !VERB.test(n) && !ROLE.test(n)) {
        often.set(`${n} does`, (often.get(`${n} does`) ?? 0) + 1);
        if (often.get(`${n} does`) === 2) sure.add(n);
      }
    const e = /,\s+(\p{Lu}[\p{Ll}'-]+)[.!]?$/u.exec(t)?.[1];
    if (e !== undefined && !NOT_NAME.test(e) && !VERB.test(e) && !NO_ONE.test(e) && !ROLE.test(e)) {
      often.set(e, (often.get(e) ?? 0) + 1);
      if (often.get(e) === 2) sure.add(e);
    }
    const c = /^(\p{Lu}[\p{Ll}'-]+):\s+\S/u.exec(t);
    if (c !== null && !NOT_NAME.test(c[1]!)) lead.push(c[1]!);
  }
  // where most of those before a colon are people, all of them are
  const all = new Set(lead);
  const known = [...all].filter((x) => sure.has(x)).length;
  return [...sure, ...(known > 0 && known >= all.size / 2 ? all : [])];
}
export function readRoad(text: string, o: ReadOptions): RoadRead | undefined {
  const known = new Set((o.people ?? []).map((p) => p.split(/\s+/)[0]!.toLowerCase()));
  // 1/15 can only be the fifteenth of January, and then 1/4 is the fourth
  const usual = [...text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?=\/|(?![\d/]))/g)];
  const months = usual.some((m) => Number(m[2]) > 12) ? true : usual.some((m) => Number(m[1]) > 12) ? false : o.monthFirst;
  const who = new Who([...(o.people ?? []), ...new Set(namesIn(text).filter((n) => !known.has(n.toLowerCase())))]);
  const work = o.work ?? [1, 2, 3, 4, 5];
  const base: DayRules = { today: o.today, ...(months !== undefined ? { monthFirst: months } : {}) };
  const all = text
    .normalize('NFKC')
    .replace(/\u00a0/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/\r\n?/g, '\n')
    // "Book the hall ... 2 days ... Ben"
    .replace(/[ \t]+(?:\.{3,}|…)[ \t]+/g, ' – ')
    .slice(0, 40_000);
  const goal = goalIn(all, base);
  const start = startIn(all, base);
  // week 1 begins where it was said to, or on the next Monday; with a day to reach and nothing else, as soon as can be
  const week1 = start ?? (weekday(o.today) === 1 ? o.today : isoOf(dayNo(o.today) + ((8 - weekday(o.today)) % 7 || 7)));
  const r: Rules = { ...base, first: week1, week: work.length, ...(goal?.day !== undefined ? { goal: goal.day } : {}) };
  const out: Draft[] = [];
  const skipped: string[] = [];
  const unused = new Set<string>();
  const lines = all.split('\n');
  let part: Draft = { title: '', who: [], after: [], notes: [] };
  let level = 0;
  let skip: number | undefined;
  let numbered = false;
  /** Steps that stand under another line, by how far they are set in. */
  let above: { indent: number; draft: Draft; at: number }[] = [];
  const title: string[] = [];
  const unmarked = !lines.some((l) => BULLET.test(l) || NUMBER.test(l) || /^\s*\|/.test(l));
  /** "Owner: Maya", "Due: 15 January": said of the step above it. */
  const says = (d: Draft, label: RegExpExecArray, whole: string): boolean => {
    const role =
      label[2] !== undefined
        ? 'who'
        : label[3] !== undefined
          ? 'long'
          : label[4] !== undefined
            ? /^start/i.test(label[4])
              ? 'from'
              : /^(?:end|due|deadline|by|finish|target)/i.test(label[4])
                ? 'to'
                : 'when'
            : label[5] !== undefined
              ? 'after'
              : label[6] !== undefined
                ? 'status'
                : undefined;
    if (role === undefined) return false;
    if (!piece(d, label[7]!, r, who, 'label', role)) d.notes.push(whole);
    return true;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === '' || /^\s*(?:-{3,}|\*{3,}|_{3,}|```\w*)\s*$/.test(line)) continue;
    // a table: rows with bars, or columns with tabs between them
    const bars = (l: string | undefined) => l !== undefined && /\|.*\S/.test(l) && cellsOf(l).length >= 2;
    const tabs = (l: string | undefined) => l !== undefined && /\S\t+\s*\S/.test(l);
    const sheet = commas(lines, i);
    if (sheet !== undefined) {
      if (skip === undefined && tableSteps(sheet, r, who, part, out, unused)) {
        above = [];
        i += sheet.length - 1;
        continue;
      }
    }
    if ((bars(line) && bars(lines[i + 1])) || (tabs(line) && tabs(lines[i + 1]))) {
      const isBar = bars(line);
      const rows: string[][] = [];
      let k = i;
      for (; k < lines.length && (isBar ? bars(lines[k]) || /^\s*\|/.test(lines[k]!) : tabs(lines[k])); k++) {
        const c = isBar ? cellsOf(lines[k]!) : lines[k]!.split('\t').map((x) => x.trim());
        if (!c.every((x) => /^:?-{2,}:?$/.test(x) || x === '')) rows.push(c);
      }
      if (skip === undefined && rows.length >= 2 && tableSteps(rows, r, who, part, out, unused)) above = [];
      i = k - 1;
      continue;
    }
    const h = HEAD.exec(line);
    const bullet = BULLET.exec(line);
    const num = bullet === null ? NUMBER.exec(line) : null;
    const boldLine = /^\s*((?:\*\*|__)(?:.+?)(?:\*\*|__)(?:\s*\([^()]*\))?)\s*:?\s*$/.exec(line);
    // "Week 1: sign the lease, hire a builder" has its steps in it; before a list, it is what the list is about
    const inline =
      bullet === null && num === null && h === null && !listNext(lines, i)
        ? /^\s*(?:\*\*)?([^:]{3,60}?)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.{4,})$/.exec(line)
        : null;
    const when = inline === null || /^\W*(?:phase|stage)/i.test(line) ? undefined : stretchIn(clean(inline[1]!), r);
    if (
      skip === undefined &&
      inline !== null &&
      when !== undefined &&
      when.said.length >= clean(inline[1]!).length * 0.45 &&
      !new RegExp(`^\\W*${GOAL_LABEL}\\b`, 'i').test(line)
    ) {
      const p: Draft = { title: '', who: [], after: [], notes: [] };
      piece(p, clean(inline[1]!), r, who, 'label');
      for (const one of rowOf(inline[2]!)) {
        const d = stepOf(one, r, who);
        if (d === undefined) continue;
        if (d.from === undefined && d.to === undefined) inherit(d, p);
        d.part = clean(inline[1]!);
        d.row = out.length;
        out.push(d);
      }
      above = [];
      continue;
    }
    // a line on its own that only says of what the next ones are
    const phaseLine =
      bullet === null && num === null && h === null
        ? /^\s*(?:\*\*)?((?:phase|stage|step|part|weeks?|month|day|sprint|milestone)\s+(?:[\dIVX]+|[A-H](?=[\s.:)–—-]))(?:\s*(?:-|–|to|&|and)\s*[\dIVX]+)?\b.{0,80}?)(?:\*\*)?:?\s*$/i.exec(
            line,
          )
        : null;
    const colon =
      bullet === null &&
      num === null &&
      h === null &&
      ((/:\s*$/.test(line) && line.trim().length <= 80) ||
        (new RegExp(`^\\s*(?:early\\s+|mid[\\s-]?|late\\s+)?${MONTH}(?:\\s+20\\d{2})?\\s*$`, 'i').test(line) && listNext(lines, i)));
    const deeper = (() => {
      for (let k = i + 1; k < lines.length; k++) {
        if (lines[k]!.trim() === '') continue;
        const b = BULLET.exec(lines[k]!) ?? NUMBER.exec(lines[k]!);
        return b === null ? undefined : b[1]!.replace(/\t/g, '    ').length;
      }
      return undefined;
    })();
    if (h !== null || boldLine !== null || phaseLine !== null || colon) {
      const words = clean((h?.[2] ?? boldLine?.[1] ?? phaseLine?.[1] ?? line).replace(/:\s*$/, ''));
      const deep = h !== null ? h[1]!.length : 7;
      if (skip !== undefined && deep > skip) continue;
      skip = undefined;
      if (
        (NO_STEPS.test(words) || (out.length > 2 && /^(?:immediate\s+)?next\s+steps?$/i.test(words))) &&
        !/\bphase|week\s*\d/i.test(words) &&
        !(goal !== undefined && words.includes(goal.said.trim()))
      ) {
        skip = deep;
        if (words.length <= 60) skipped.push(words);
        continue;
      }
      above = [];
      const d: Draft = { title: words, who: [], after: [], notes: [] };
      const s0 = stretchIn(words, r);
      const s =
        s0 !== undefined &&
        s0.rough !== true &&
        goal !== undefined &&
        out.length === 0 &&
        ((s0.to === goal.day && (s0.from ?? s0.to) === s0.to) || (s0.from === start && (s0.to ?? s0.from) === s0.from))
          ? undefined
          : s0;
      if (s !== undefined && (s.counted === true || /\d/.test(s.said) || /[(:–—-]/.test(words) || s.said.length >= words.length * 0.6)) {
        piece(d, s.said, r, who, 'label');
        const real = s.rough === true ? stretchIn(words.replace(s.said, ' '), base) : undefined;
        if (real !== undefined && !(goal !== undefined && real.to === goal.day && (real.from ?? real.to) === goal.day))
          Object.assign(d, { from: real.from, to: real.to ?? real.from, counted: undefined });
      }
      // "Phase 2 (Weeks 3–4)": "Phase 2" is counted by no calendar
      const name = words
        .replace(/\s*[([][^)\]]*[)\]]\s*$/, '')
        .replace(/^(?:(?:phase|stage|part|sprint)\s+[\dIVX]+\s*[:.–—-]+|\d{1,2}[.)])\s*/i, '')
        .trim();
      if (
        out.length === 0 &&
        title.length === 0 &&
        (s === undefined || h !== null || i === 0) &&
        !/^(?:phase|stage|week|month|day)\b/i.test(words)
      )
        title.push(words);
      if (deep <= level || level === 0 || h === null || deep > level) {
        if (h !== null && deep > level && level > 0 && d.from === undefined && part.from !== undefined)
          Object.assign(d, { from: part.from, to: part.to, counted: part.counted });
        part = { ...d, part: name === '' ? words : name };
      }
      if (h !== null) level = deep;
      // "### 1. Venue" with "Owner: Asha" and "Due: 15 January" under it is a step itself
      if (
        (!/^(?:phase|stage|weeks?|month|part|sprint)\b/i.test(words) || labelsOf(lines[i + 1] ?? '').length > 1) &&
        !(out.length === 0 && (h?.[1] === '#' || (title[0] === words && overOthers(lines, i, h?.[1]?.length)))) &&
        labelled(lines, i, r)
      ) {
        const step = stepOf(h?.[2] ?? boldLine?.[1] ?? words, r, who);
        if (step !== undefined) {
          step.row = out.length;
          out.push(step);
          above.push({ indent: -1, draft: step, at: out.length - 1 });
          part = { title: '', who: [], after: [], notes: [] };
        }
      }
      continue;
    }
    if (skip !== undefined) {
      // running text after a list ends what was left out only with the next heading
      continue;
    }
    if (bullet !== null || num !== null) {
      const indent = (bullet?.[1] ?? num![1]!).replace(/\t/g, '    ').length;
      const body = bullet?.[2] ?? num![3]!;
      if (num !== null && !/^[a-z]$/i.test(num[2]!)) numbered = true;
      while (above.length > 0 && above.at(-1)!.indent >= indent) above.pop();
      const up = above.at(-1);
      const label = LABEL.exec(clean(body));
      if (
        label !== null &&
        (up !== undefined ||
          (out.length > 0 && indent === 0 && /^(?:\*\*|__)/.test(body.trim()) && label[1] === undefined && lines[i - 1]!.trim() !== ''))
      )
        if (says(up?.draft ?? out.at(-1)!, label, clean(body))) continue;
      const d = stepOf(body, r, who);
      if (d === undefined) continue;
      if (num !== null && !/^[a-z]$/i.test(num[2]!)) d.no ??= num[2]!;
      if (up !== undefined) {
        // under a step that says something of its own these are its details; under a bare one they are the steps
        const p = up.draft;
        const own = (x: Draft) => x.who.length > 0 || x.days !== undefined || x.from !== undefined || x.to !== undefined;
        if (up.indent < 0) {
          p.notes.push(d.title);
          continue;
        }
        const bare = !own(p) || (own(d) && p.who.length === 0 && p.days === undefined);
        if (!bare || (p.notes.length > 0 && !own(d))) {
          p.notes.push(d.title);
          continue;
        }
        if (out[up.at] === p) {
          out.splice(up.at, 1);
          for (const a of above) if (a.at > up.at) a.at--;
          up.at = -1;
        }
        d.part = p.title;
        if (d.from === undefined && d.to === undefined) inherit(d, p);
      }
      if (d.part === undefined && part.part !== undefined) d.part = part.part;
      if (d.from === undefined && d.to === undefined) inherit(d, part);
      if (d.who.length === 0 && part.who.length > 0) d.who = [...part.who];
      d.row = out.length;
      out.push(d);
      if (deeper !== undefined && deeper > indent) above.push({ indent, draft: d, at: out.length - 1 });
      continue;
    }
    if (PLAIN_END.test(clean(line))) continue;
    // "Who: Marta · When: by 12 March · Needs: step 1"
    const row = labelsOf(line);
    if (row.length > 1 && out.length > 0) {
      for (const x of row) says(above.at(-1)?.draft ?? out.at(-1)!, x, x[0]);
      continue;
    }
    // "Owner: Maya" on a line of its own, right under the step
    const said = LABEL.exec(clean(line));
    if (
      said !== null &&
      said[1] === undefined &&
      out.length > 0 &&
      lines[i - 1]!.trim() !== '' &&
      says(above.at(-1)?.draft ?? out.at(-1)!, said, clean(line))
    )
      continue;
    // under a heading with days, in a text without any marks, each line is a step
    if (unmarked && (part.from !== undefined || part.to !== undefined) && line.trim().length <= 100 && !/[:?]$/.test(line.trim())) {
      const d = stepOf(line, r, who);
      if (d === undefined) continue;
      if (part.part !== undefined) d.part = part.part;
      if (d.from === undefined && d.to === undefined) inherit(d, part);
      d.row = out.length;
      out.push(d);
    }
  }
  let sentence = false;
  // lines without any mark before them, most of which say who or when
  if (out.length < 2) {
    const plain: Draft[] = [];
    let says = 0;
    for (const l of lines) {
      const t = l.trim();
      if (
        t === '' ||
        t.length > 160 ||
        HEAD.test(t) ||
        PLAIN_END.test(clean(t)) ||
        /^(?:hi|hello|hey|dear|thanks|thank\s+you|cheers|best|kind\s+regards|regards|we\s+(?:need|want|have|are))\b/i.test(t) ||
        /[:?]$/.test(t) ||
        (/!$/.test(t) && stretchIn(t, r) === undefined)
      )
        continue;
      const said = talk(t, r, who);
      const d = stepOf(said.text.replace(/!+$/, ''), r, who);
      if (d === undefined) continue;
      d.who = [...new Set([...said.who, ...d.who])];
      if (said.days !== undefined) d.days ??= said.days;
      if (said.on !== undefined && d.from === undefined && d.to === undefined) d.from = d.to = said.on;
      if (said.next === true && plain.length > 0) d.after.push(plain.at(-1)!.title);
      const own = d.who.length > 0 || d.days !== undefined || d.from !== undefined || d.to !== undefined || d.after.length > 0;
      if (own) says++;
      else if (plain.length === 0 || t.split(/\s+/).length > 14 || t.split(/\s+/).length < 2) {
        // before the first of them it is the heading
        if (plain.length === 0 && title.length === 0 && t.length <= 60 && !/[.,]$/.test(t)) title.push(t);
        continue;
      }
      d.row = plain.length;
      plain.push(d);
    }
    if (says >= 3 && says >= plain.length * 0.6) {
      out.length = 0;
      out.push(...plain);
    }
  }
  if (out.length < 2) {
    const said = saidSteps(all, r, who);
    if (said.length >= 2) {
      out.length = 0;
      out.push(...said);
      sentence = true;
      numbered = said.some((d) => d.row !== undefined);
    }
  }
  if (out.length === 0) return undefined;
  return put(out.slice(0, ROAD_LIMITS.steps), {
    goal,
    start,
    week1,
    numbered,
    sentence,
    skipped,
    unused: [...unused],
    title: title[0],
    all,
    r,
    work,
  });
}
const WORK =
  /^(?:look|ask|bring|draw|keep|handle|chase|borrow|rent|tidy|sell|cook|bake|drive|lead|record|film|translate|count|carry|load|wash|teach|tell|give|let|take|help|see|work|wait|map|sketch|cut|sand|paint)$/;
/** "Ben gets the permit", "Aisha can print the maps", "Ana and Ben agree the form": who, and what is done. */
function doing(t: string, who: Who, strict: boolean): { readonly who: string[]; readonly text: string } | undefined {
  const two = new RegExp(
    `^(${NAME}\\s+(?:and|&)\\s+${NAME})\\s+(?:(?:can|will|should|must|have\\s+to|need\\s+to)\\s+)?(\\p{Ll}{2,})\\s+(.+)$`,
    'u',
  ).exec(t);
  const can = new RegExp(
    `^(${NAME})\\s+(?:then\\s+)?(?:can|could|has\\s+to|have\\s+to|is\\s+going\\s+to|wants\\s+to|promised\\s+to|needs\\s+to|must|will|should)\\s+(?:then\\s+)?(\\p{Ll}{2,})\\s+(.+)$`,
    'u',
  ).exec(t);
  const does = new RegExp(`^(${NAME})\\s+(\\p{Ll}{2,}s)\\s+(.+)$`, 'u').exec(t);
  for (const [m, plain] of [
    [two, true],
    [can, true],
    [does, false],
  ] as const) {
    if (m === null || VERB.test(m[1]!)) continue;
    const verb = plain
      ? m[2]!
      : (DOES[m[2]!] ??
        (/ies$/.test(m[2]!)
          ? m[2]!.replace(/ies$/, 'y')
          : /(?:ss|sh|ch|x|z)es$/.test(m[2]!)
            ? m[2]!.replace(/es$/, '')
            : m[2]!.replace(/s$/, '')));
    const w = who.in(m[1]!, false);
    if (w === undefined || /^(?:be|have|is|ha|wa|need|and|or|of|for|to)$/.test(verb)) continue;
    const known = w.every((x) => who.known(x) !== undefined);
    // "Design reviews" is a thing, "Design reviews the page" is somebody at work
    if (!known && !(VERB.test(verb) || WORK.test(verb))) continue;
    if (!known && strict && !/^(?:the|an?|our|all|both|every|each|it|them)\b/i.test(m[3]!)) continue;
    return { who: w, text: `${cap(verb)} ${m[3]!}` };
  }
  return undefined;
}
const DOES: Readonly<Record<string, string>> = {
  does: 'do',
  goes: 'go',
  fixes: 'fix',
  finishes: 'finish',
  publishes: 'publish',
  washes: 'wash',
  fetches: 'fetch',
};
/**
 * "First Dan gets the permit, that takes about 6 weeks": who does it, what, and how long, out of a sentence. The word for what is done has to be
 * one that stands for work, so that "Painting takes a week" stays what it is.
 */
function talk(line: string, r: Rules, who: Who): { text: string; who: string[]; days?: number; on?: string; next?: true } {
  let t = clean(line).replace(/(?<!etc)\.$/, '');
  const out: { who: string[]; days?: number; on?: string; next?: true } = { who: [] };
  const lead =
    /^(?:and\s+)?(first(?:ly)?|second(?:ly)?|third(?:ly)?|then|next|after\s+that|afterwards|meanwhile|in\s+the\s+meantime|at\s+the\s+same\s+time|finally|lastly|also)\b,?\s+/i.exec(
      t,
    );
  if (lead !== null) {
    if (/^(?:then|next|after)/i.test(lead[1]!)) out.next = true;
    t = cap(t.slice(lead[0].length));
  }
  const eve = /^(?:on\s+)?the\s+day\s+(before|after),?\s+(.+)$/i.exec(t);
  if (eve !== null && r.goal !== undefined) {
    out.on = isoOf(dayNo(r.goal) + (/before/i.test(eve[1]!) ? -1 : 1));
    t = cap(eve[2]!);
  }
  const takes = /^(.{6,}?)[,;.]\s+(?:that|which|it|this)\s+(?:takes?|needs?|will\s+take)\s+(.+)$/i.exec(t);
  const l = takes === null ? undefined : lengthIn(takes[2]!, r.week);
  if (l !== undefined && l.at <= 14) {
    out.days = l.days;
    t = takes![1]!;
  }
  const doer = new RegExp(
    `^(.{6,}?)[,;.]\\s+(${NAME}|we|i)\\s+(?:do(?:es)?|will\\s+do|handles?|takes?\\s+care\\s+of|looks\\s+after)\\s+(?:that|it|this|them)$`,
    'u',
  ).exec(t);
  if (doer !== null) {
    const w = who.in(cap(doer[2]!), false);
    if (w !== undefined) {
      out.who.push(...w);
      t = doer[1]!;
    }
  }
  t = t.replace(/^We\s+(?:(?:have|need)\s+to\s+|must\s+|should\s+|will\s+)?(?=\p{Ll}{2,}\s)/u, '');
  const m = doing(t, who, false);
  if (m !== undefined) {
    out.who.push(...m.who);
    t = m.text;
  }
  return { text: t, ...out };
}
/** Rows with commas between their cells, where the first of them says what stands in each. */
function commas(lines: readonly string[], at: number): string[][] | undefined {
  const by = lines[at]!.includes(';') ? ';' : ',';
  const cut = (l: string): string[] =>
    [...l.matchAll(new RegExp(`(?:^|${by})(?:"((?:[^"]|"")*)"|([^${by}]*))`, 'g'))].map((m) =>
      (m[1]?.replace(/""/g, '"') ?? m[2] ?? '').trim(),
    );
  const head = cut(lines[at]!);
  if (head.length < 3 || head.some((x) => x.length > 40 || x === '')) return undefined;
  const roles = rolesOf(head);
  if (roles === undefined || roles.filter((x) => x !== undefined).length < 3) return undefined;
  const rows = [head];
  for (let k = at + 1; k < lines.length && lines[k]!.trim() !== ''; k++) {
    const c = cut(lines[k]!);
    if (c.length < 2 || c.length > head.length + 1) break;
    rows.push(c);
  }
  return rows.length >= 3 ? rows : undefined;
}
/** Whether a list or a table comes next. */
const listNext = (lines: readonly string[], at: number): boolean => {
  const l = lines.slice(at + 1).find((x) => x.trim() !== '');
  return l !== undefined && (BULLET.test(l) || NUMBER.test(l) || /^\s*\|/.test(l));
};
/** "Who: Marta · When: by 12 March · Time: 5 days": several labels on one line. */
function labelsOf(line: string): RegExpExecArray[] {
  const bits = clean(line).split(/\s+(?:[·•|]|\/{1,2}|–|—)\s+|\s*;\s+/);
  const read = bits.map((b) => LABEL.exec(b));
  return bits.length > 1 && read.every((x) => x !== null && x[1] === undefined) ? (read as RegExpExecArray[]) : [];
}
/** Whether this heading has others under it: it is over all of them. */
const overOthers = (lines: readonly string[], at: number, deep = 0): boolean =>
  deep > 0 && lines.slice(at + 1).some((l) => (HEAD.exec(l)?.[1]?.length ?? 0) > deep);
/** Whether what stands under this heading says who and by when of the heading itself. */
function labelled(lines: readonly string[], at: number, r: Rules): boolean {
  let n = 0;
  for (let k = at + 1; k < lines.length; k++) {
    const l = lines[k]!;
    if (l.trim() === '') continue;
    if (HEAD.test(l) || /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)\s*$/.test(l)) break;
    if (labelsOf(BULLET.exec(l)?.[2] ?? l).length > 1) return true;
    const m = LABEL.exec(clean(BULLET.exec(l)?.[2] ?? l));
    if (m === null) continue;
    if (m[1] !== undefined) return false;
    if (m[2] !== undefined || m[3] !== undefined || (m[4] !== undefined && stretchIn(m[7]!, r) !== undefined)) n++;
  }
  return n > 0;
}
/** "Sign the lease, hire a builder and paint": a row of things in one line. */
const rowOf = (s: string): string[] => {
  const t = clean(s).replace(/[.!]\s*$/, '');
  const semi = t.split(/\s*;\s*(?:and\s+)?/);
  if (semi.length > 1) return semi;
  // a comma inside brackets parts nothing
  const bits = t.split(/\s*,\s*(?![^()]*\))(?:and\s+|then\s+|&\s+)?/);
  const last = bits.at(-1)!;
  const and = bits.length > 1 ? /^(.{3,}?)\s+and\s+(\p{L}+\s?.{2,})$/u.exec(last) : null;
  return and !== null && and[1]!.split(/\s+/).length <= 4 ? [...bits.slice(0, -1), and[1]!, and[2]!] : bits;
};
/** Steps out of running words: "…: book the field, permits, volunteers", "first sign the lease, then paint". */
function saidSteps(text: string, r: Rules, who: Who): Draft[] {
  const t = clean(text.replace(/\n+/g, ' '));
  const list = (items: readonly string[], ordered: boolean): Draft[] =>
    items.flatMap((x, i) => {
      const d = stepOf(
        x.replace(
          ordered
            ? /^(?:and|then|finally|first(?:ly)?|second(?:ly)?|third(?:ly)?|next|after\s+that|lastly|also|to)\b,?\s+/i
            : /^(?:and|also|to)\s+/i,
          '',
        ),
        r,
        who,
      );
      return d === undefined || d.title.split(/\s+/).length > 14 ? [] : [{ ...d, ...(ordered ? { row: i } : {}) }];
    });
  // "first …, then …, finally …"
  if (/\bfirst(?:ly)?\b/i.test(t) && /\bthen\b|\bafter\s+that\b|\bnext\b/i.test(t)) {
    const from = t.slice(t.search(/\bfirst(?:ly)?\b/i));
    const bits = from
      .split(/(?:[.;,]\s*)?\b(?:and\s+)?(?:then|after\s+that|next|finally|lastly)\b,?\s+/i)
      .filter((x) => clean(x).length > 2);
    if (bits.length >= 2)
      return list(
        bits.map((x) => x.replace(/[\s,;.]+$/, '')),
        true,
      );
  }
  const colon = [...t.matchAll(/:\s+/g)]
    .map((m) => t.slice(m.index + m[0].length))
    .find((x) => rowOf(x.split(/(?<=[.!?])\s/)[0]!).length >= 2);
  if (colon !== undefined) return list(rowOf(colon.split(/(?<=[a-z)][.!?])\s+(?=\p{Lu})/u)[0]!), false);
  const need =
    /\b(?:we\s+(?:need|have|still\s+have)\s+to|i\s+(?:need|have)\s+to|we\s+need|the\s+steps\s+are|what\s+is\s+left\s+is|things\s+to\s+do\s+are|including|with)\s+(.+?)(?:[.!?](?:\s|$)|$)/i.exec(
      t,
    );
  if (need !== null && rowOf(need[1]!).length >= 3) return list(rowOf(need[1]!), false);
  // "audit, needs figures 3 weeks before, stock count 1 week before that"
  return [];
}

// ---- the day it is for, and what it is called --------------------------------------------------------------------------------------------------
const GOAL_LABEL =
  '(?:goal|exam|wedding|party|race|fair|festival|workshop|conference|performance|ceremony|concert|trip|target(?:\\s+date)?|deadline|due(?:\\s+date)?|launch(?:\\s+date)?|go[\\s-]?live(?:\\s+date)?|event(?:\\s+date)?|opening(?:\\s+(?:date|day))?|move(?:\\s+(?:date|day))?|moving\\s+(?:date|day)|(?:event|launch|opening|fair|race|show|party|festival|exam|start)\\s+(?:date|day)|wedding(?:\\s+(?:date|day))?|end\\s+date|completion(?:\\s+date)?|big\\s+day|date)';
const HAPPENS =
  '(?:open(?:s|ing)?|launch(?:es|ing)?|mov(?:e|es|ing)|start(?:s|ing)?|run(?:s|ning)?|hold(?:s|ing)?|host(?:s|ing)?|go(?:es|ing)?\\s+live|celebrat(?:e|es|ing)|is|are|takes?\\s+place|happens?|fair|festival|wedding|party|launch|opening|conference|workshop|exam|race|show|exhibition|event|concert|trip|audit|inspection|visit|day|dinner|tournament|camp|gala|market|meeting|ceremony|retreat|open\\s+day|move)';
function goalIn(text: string, c: DayRules): { readonly day: string; readonly before?: true; readonly said: string } | undefined {
  // only what is said around the steps, not in them
  const every = text.split('\n');
  const stop = every.findIndex(
    (l, i) =>
      /^\s*(?:#{1,6}\s+|\*\*)(?:\d|(?:phase|stage|weeks?|month|day|step)\b(?!-))/i.test(l) ||
      /^\s*\|/.test(l) ||
      (HEAD.test(l) && every.slice(0, i).some((x) => HEAD.test(x))),
  );
  const lines = (stop < 0 ? every : every.slice(0, stop)).filter(
    (l) =>
      !/^\s*\|/.test(l) &&
      !(BULLET.test(l) && !new RegExp(`^\\s*[-*•]\\s*(?:\\*\\*)?${GOAL_LABEL}`, 'i').test(l)) &&
      !/^\s*\d{1,3}[.)]\s/.test(l) &&
      !/\t.*\t/.test(l),
  );
  const head = clean(lines.slice(0, 14).join(' . '));
  const label = new RegExp(
    `(?<![\\p{L}])${GOAL_LABEL}\\s*(?::|=|\\s[–—-])\\s*(?:[^.:]{0,60}?(?:\\b(?:on|by|for|before)\\s+|[,(–—]\\s*))?(${DAY})`,
    'iu',
  ).exec(head);
  if (label !== null) {
    const d = oneDate(label[1]!.replace(/\.$/, ''), c);
    if (d !== undefined)
      return {
        day: d,
        ...(/deadline|due|end|completion|target|goal/i.test(label[0].split(/[:=–—-]/)[0]!) && !/\bon\s+/i.test(label[0])
          ? {}
          : { before: true as const }),
        said: label[0],
      };
  }
  // the heading over it all has the day in it: "Open day – Saturday 22 May"
  const top = clean(every.find((l) => l.trim() !== '') ?? '');
  const titled = new RegExp(
    `^(?!.*\\b(?:start|updated|week\\s+of|w/c)|\\W*(?:weeks?|phase|month|day|stage|sprint|step)\\s*\\d).{4,70}?\\s*[–—|,(:-]\\s*(${DAY})\\)?$`,
    'iu',
  ).exec(top);
  const inTitle = titled === null ? undefined : oneDate(titled[1]!, c);
  if (inTitle !== undefined && inTitle > c.today) return { day: inTitle, before: true, said: titled![1]! };
  for (const m of head.matchAll(
    new RegExp(
      `(?<![\\p{L}])(on|for|by|before|until|till|due|no\\s+later\\s+than|from|is|to|(?<=\\b(?:shop|course|season|term|school|class|festival|sale)\\s)start(?:s|ing)|(?<=\\b(?:lease|contract|term|offer)\\s)end(?:s|ing))\\s+(${DAY}|(?:the\\s+)?end\\s+of\\s+\\p{L}+|(?:this|next)\\s+\\p{L}+day)(?![\\p{L}\\d])`,
      'giu',
    ),
  )) {
    const w = m[1]!.toLowerCase();
    if (w === 'from' && !/\bback(?:wards?)?\s+from\b/i.test(head.slice(Math.max(0, m.index - 14), m.index + 5))) continue;
    if (w === 'to' && !/\b(?:up|run)\s+to\b/i.test(head.slice(Math.max(0, m.index - 6), m.index + 3))) continue;
    const before = head.slice(Math.max(0, m.index - 80), m.index);
    // "starting on 5 January" is where it begins
    if (
      /\b(?:start(?:s|ing)?|begin(?:s|ning)?|kick(?:s|ing)?\s?-?off|today\s+is|as\s+of|written|updated|dated)\s*$/i.test(before) &&
      !new RegExp(`\\b(?:shop|course|season|term|school|project)\\b[^.]{0,10}$`, 'i').test(before)
    )
      continue;
    let s = /end\s+of/i.test(m[2]!) ? stretchIn(m[2]!, c)?.to : oneDate(m[2]!, c);
    // "back from 24 December", said on the 28th: the next one is meant
    if (s !== undefined && s <= c.today && lines.length <= 2 && !/20\d{2}/.test(m[2]!)) s = `${Number(s.slice(0, 4)) + 1}${s.slice(4)}`;
    if (s === undefined || dayNo(s) <= dayNo(c.today)) continue;
    const by = /^(?:by|until|till|due|no)/.test(w);
    return { day: s, ...(by ? {} : { before: true as const }), said: m[0] };
  }
  // "the 13 June fair", "13 June launch"
  const plain = new RegExp(`(${DAY})\\s+${HAPPENS}`, 'iu').exec(head);
  const d = plain === null ? undefined : oneDate(plain[1]!, c);
  if (d !== undefined && d > c.today) return { day: d, before: true, said: plain![0] };
  // "before Easter", "by Christmas"
  const feast =
    /\b(by|before|until|for|at)\s+(easter|christmas|new\s+year(?:'s)?(?:\s+(?:day|eve))?|valentine'?s(?:\s+day)?|hallowe'?en)\b/i.exec(
      head,
    );
  const f = feast === null ? undefined : feastDay(feast[2]!, c.today);
  if (f !== undefined)
    return /^(?:by|before|until)/i.test(feast![1]!)
      ? { day: isoOf(dayNo(f) - 1), said: feast![0] }
      : { day: f, before: true, said: feast![0] };
  // "live in six weeks", "within three months"
  const away =
    lines.length > 2 || !/\b(?:live|ready|done|open\p{L}*|launch\p{L}*|finish\p{L}*|mov\p{L}+|plan|time\s?line|countdown)\b/iu.test(head)
      ? null
      : /\b(?:in|within)\s+(?:about\s+)?(\d{1,2}|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(days?|weeks?|months?)\b(?!\s+(?:before|ago|after))/i.exec(
          head,
        );
  const n = away === null ? 0 : count(away[1]!) * (/^d/i.test(away[2]!) ? 1 : /^w/i.test(away[2]!) ? 7 : 30);
  return n > 6 ? { day: isoOf(dayNo(c.today) + n), said: away![0] } : undefined;
}
/** The next one of a feast that everybody knows by name. */
function feastDay(name: string, today: string): string | undefined {
  const w = name.toLowerCase();
  const of = (y: number): string => {
    if (/^chr/.test(w)) return `${y}-12-25`;
    if (/^new/.test(w)) return /eve/.test(w) ? `${y}-12-31` : `${y}-01-01`;
    if (/^val/.test(w)) return `${y}-02-14`;
    if (/^hal/.test(w)) return `${y}-10-31`;
    // the Sunday after the first full moon of spring, counted the way the calendar does
    const a = y % 19;
    const b = Math.floor(y / 100);
    const c = y % 100;
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const k = h + l - 7 * m + 114;
    return `${y}-${String(Math.floor(k / 31)).padStart(2, '0')}-${String((k % 31) + 1).padStart(2, '0')}`;
  };
  const y = Number(today.slice(0, 4));
  return [of(y), of(y + 1)].find((d) => d > today);
}
function startIn(text: string, c: DayRules): string | undefined {
  const m = new RegExp(
    `(?<![\\p{L}])(?:start(?:s|ing)?(?:\\s+(?:date|day|on|from))?|kick(?:s|ing)?\\s?-?off(?:\\s+on)?|begin(?:s|ning)?(?:\\s+on)?|week\\s+1\\s+(?:is|starts|begins)(?:\\s+on)?)\\s*(?::|=|–|—)?\\s*(?:\\*\\*)?\\s*(${DAY})`,
    'iu',
  ).exec(
    text
      .split('\n')
      .filter((l) => !/^\s*\|/.test(l) && !/^\s+[-*•]/.test(l))
      .slice(0, 14)
      .join(' . '),
  );
  return m === null ? undefined : oneDate(m[1]!.replace(/\.$/, ''), c);
}
export const goalOf = (text: string, o: ReadOptions) =>
  goalIn(text, { today: o.today, ...(o.monthFirst !== undefined ? { monthFirst: o.monthFirst } : {}) });
const PLAN_WORDS =
  /\b(?:(?:project|action|event|launch|work|master|detailed|simple|full|rough|draft|high[\s-]level|step[\s-]by[\s-]step|week[\s-]by[\s-]week|\d+[\s-](?:week|day|month))\s+)*(?:plan|timeline|road\s?map|schedule|checklist|countdown|to-?do(?:\s+list)?)\b/gi;
/** What it is called: the heading over it, or what is planned in the words that asked for it. */
export function nameOf(text: string, title?: string): string {
  const cut = (s: string): string => {
    const t = clean(s)
      .replace(/\s+in\s+\S+\s+(?:days|weeks|months)\s*$/i, '')
      .replace(new RegExp(`\\s*[([]?(?:\\b(?:on|for|by|before|until|due|from|to|starting|opening|live)\\s+)*${DAY}[)\\]]?`, 'giu'), ' ')
      .replace(/\s*\([^)]*$/, '')
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    const inner = /^(.*?)\s*[:–—|-]\s+(.*)$/.exec(t);
    const best =
      inner === null
        ? t
        : new RegExp(PLAN_WORDS.source, 'i').test(inner[1]!)
          ? new RegExp(PLAN_WORDS.source, 'i').test(inner[2]!)
            ? inner[1]!
            : inner[2]!
          : inner[1]!;
    return best
      .replace(PLAN_WORDS, ' ')
      .replace(/,\s*(?:done|ready|finished|complete[d]?|live|all\s+done)\s*$/i, ' ')
      .replace(/^\s*(?:the|a|an|our|my|your|for|of|to)\b/i, ' ')
      .replace(/\s+(?:for|of|to|the|a|with)\s*$/i, ' ')
      .replace(/^\s*(?:for|of|to)\b\s*(?:the|a|an|our|my|your)?\b/i, ' ')
      .replace(/^\s*(?:the|a|an|our|my|your)\b/i, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
      .trim();
  };
  if (
    title !== undefined &&
    !/^(?:here|this|below|sure|ok(?:ay)?|so|hi|hello|dear|thanks?|right|great|alright|absolutely|certainly|of\s+course|\d)\b/i.test(title)
  ) {
    const t = cut(title);
    if (t.length >= 3 && t.length <= 60 && !NO_STEPS.test(t)) return cap(t);
  }
  const first = clean(text.split('\n').find((l) => l.trim() !== '' && !/^\s*[|]/.test(l)) ?? '');
  const said =
    /^(?:the\s+)?(?:plan|project|goal|timeline)\s*:\s*(.{4,90})$/i.exec(first) ??
    text
      .split('\n')
      .map((l) => /^\W*(?:the\s+)?(?:event|occasion|project|plan)(?:\s+name)?\W*:\W*(.{4,90})$/i.exec(clean(l)))
      .find((m) => m !== null) ??
    null;
  if (said !== null) {
    const t = cut(said[1]!);
    if (t.length >= 3 && t.length <= 60) return cap(t);
  }
  const m =
    /\b(?:plan|organi[sz]e|prepare(?:\s+for)?|get\s+ready\s+for|planning|timeline\s+(?:for|to|of)|schedule\s+for|(?:check\s?list|calendar)\s+(?:with\s+(?:dates|days)\s+)?for|(?:project\s+|action\s+)?plan\s+for|road\s?map\s+for|checklist\s+for|countdown\s+to)\s+(?:the\s+|our\s+|my\s+|a\s+|an\s+)?((?:(?!\b(?:on|by|for|before|until|with|live|due|in|so|what|who|from|starting|back(?:wards?)?)\b)[\p{L}\d'-]+\s*){1,8})/iu.exec(
      first,
    ) ??
    /\b(?:we(?:'re|\s+are)?|i(?:'m|\s+am)?)\s+(?:(?:(?:want|need|have|hope|plan)\s+to|must|should|will)\s+)?((?:open|launch|mov|start|hold|host|run|releas|publish|celebrat|renovat|build|replac|renew|chang|introduc|set\s+up|finish|complet|get|organi[sz]|prepar|updat|hand\s+in|submit|deliver|translat|print|clean|redecorat|paint|sell|buy)\p{L}*(?:\s+(?!on\b|by\b|for\b|before\b|until\b|in\b|with\b|and\b)[\p{L}\d'-]+){0,6})/iu.exec(
      first,
    ) ??
    /\bthe\s+((?:[\p{L}'-]+\s+){0,3}(?:fair|festival|launch|opening|wedding|move|party|conference|workshop|audit|inspection|event|website|concert|trip|exam|relocation|refit|renovation|open\s+day))\b/iu.exec(
      first,
    ) ??
    // "Our lease ends on 30 April", "when the garden opens"
    /\b(?:our|my|the)\s+((?:(?!\b(?:day|date|end)\b)[\p{L}'-]+\s+){1,3}(?:ends?|opens?|starts?|closes?|begins?|expires?))\b/iu.exec(
      first,
    ) ??
    // "so for the half marathon on 9 May"
    /\bfor\s+(?:the|our|my|your)\s+((?:(?!\b(?:on|by|this|that|we|which|who)\b)[\p{L}'-]+\s*){1,4})/iu.exec(first) ??
    // "our charity run is on 16 May", "the annual report is printed"
    /\b(?:our|my|the)\s+((?:(?!\b(?:day|date|end|what|who|is|are|has|have|must)\b)[\p{L}'-]+\s+){1,4})(?:is|are|has\s+to|have\s+to|must)\b/iu.exec(
      first,
    );
  const n = cap(
    (m?.[1] ?? '')
      .trim()
      .replace(/^to\s+/i, '')
      .replace(/^opening\b/i, 'open')
      .replace(/^launching\b/i, 'launch')
      .replace(/^moving\b/i, 'move')
      .replace(/^replacing\b/i, 'replace')
      .replace(/^(?:hosting|holding|running)\s+/i, ''),
  );
  return n.length >= 3 && n.length <= 60 ? n : 'Plan';
}

// ---- from drafts to steps ----------------------------------------------------------------------------------------------------------------------
interface Around {
  readonly goal: ReturnType<typeof goalIn>;
  readonly start: string | undefined;
  readonly week1: string;
  readonly numbered: boolean;
  readonly sentence: boolean;
  readonly skipped: readonly string[];
  readonly unused: readonly string[];
  readonly title: string | undefined;
  readonly all: string;
  readonly r: Rules;
  readonly work: readonly number[];
}
/** Words that say what is done, and nothing of what it is done to. */
const VERB =
  /^(?:sign|order|book|hire|install|paint|print|send|draft|write|review|approve|publish|launch|confirm|finali[sz]e|agree|get|buy|set|test|check|deliver|collect|prepare|design|build|create|make|plan|choose|pick|select|contact|call|invite|arrange|organi[sz]e|clean|move|pack|open|close|pay|start|finish|complete|do|run|hold|train|brief|update|announce|share|find|decide|define|assign|recruit|gather|post|put|fit|fix|remove|clear|measure|schedule|submit|receive|unpack|label|sort|register|apply|submit|talk|speak|listen|switch|reply|respond|report|return|commit|go|visit|meet|walk|recruit|proofread|copyedit|edit|migrate|develop|research|brainstorm|reserve|mail|pick|drop|hand|transfer|notify|final|first|second|initial|new|full|main|day|week)$/i;
function put(drafts: readonly Draft[], a: Around): RoadRead {
  const guessed = new Set<RoadRead['guessed'][number]>();
  const c = new Calendar({ work: a.work, closed: [] });
  const ids = drafts.map((_d, i) => `s${i + 1}`);
  // "the day" is no day to reach where much of the plan comes after it
  const past = a.goal === undefined ? 0 : drafts.filter((d) => (d.from ?? d.to ?? '') > a.goal!.day).length;
  const goal = past > 1 && past > drafts.length * 0.3 ? undefined : a.goal;
  // the last day anybody gave is what it is for, where nothing else was said
  const lastDay = drafts.reduce<string | undefined>(
    (x, d) => ((d.to ?? d.from) !== undefined && (x === undefined || (d.to ?? d.from)! > x) ? (d.to ?? d.from) : x),
    undefined,
  );
  const day = goal?.day ?? lastDay;
  if (goal === undefined && day !== undefined) guessed.add('day');
  if (drafts.some((d) => d.counted === true) && a.start === undefined) guessed.add('start');
  const unknown: string[] = [];
  const links: Link[][] = drafts.map(() => []);
  const words = drafts.map((d) => new Set(stemsOf(d.title)));
  const byNo = new Map(drafts.flatMap((d, i) => (d.no === undefined ? [] : [[d.no.toLowerCase(), i] as const])));
  const find = (ref: string, me: number): number[] => {
    const t = clean(ref).replace(/^(?:the|all|both)\s+/i, '');
    if (/^(?:all|everything|all\s+(?:the\s+)?(?:above|others?|previous.*))$/i.test(clean(ref)) || /^above$/i.test(t))
      return drafts.map((_d, i) => i).filter((i) => i < me);
    if (/^(?:previous|the\s+one\s+before|prior)(?:\s+(?:step|task))?$/i.test(t)) return me > 0 ? [me - 1] : [];
    // "1, 2 and 4", "#3", "Tasks 2–4", "T3"
    if (/^(?:(?:steps?|tasks?|no\.?|#|t)?\s*(?:\d{1,3}(?:\.\d{1,2})*|[A-Z]\d{0,2})\s*(?:,|&|and|;|\+|-|–|to|\/|$)\s*)+$/i.test(t)) {
      const out: number[] = [];
      for (const m of t.matchAll(/(\d{1,3}(?:\.\d{1,2})*|\b[A-Z]\d{0,2}\b)(?:\s*(?:-|–|to)\s*(?:steps?|tasks?|#|t)?\s*(\d{1,3}))?/gi)) {
        const x =
          byNo.get(m[1]!.toLowerCase()) ??
          byNo.get(`t${m[1]!.toLowerCase()}`) ??
          (byNo.size === 0 && /^\d+$/.test(m[1]!) ? Number(m[1]) - 1 : undefined);
        if (x === undefined || drafts[x] === undefined) continue;
        out.push(x);
        if (m[2] !== undefined)
          for (let k = Number(m[1]) + 1; k <= Number(m[2]); k++) if (byNo.get(String(k)) !== undefined) out.push(byNo.get(String(k))!);
      }
      return out.filter((i) => i !== me);
    }
    const one = (s: string): number | undefined => {
      const w = stemsOf(s).filter((x) => !GLUE.has(x));
      if (w.length === 0) return undefined;
      const low = clean(s).toLowerCase();
      const exact = drafts.findIndex((d, i) => i !== me && d.title.toLowerCase() === low);
      if (exact >= 0) return exact;
      let best = -1;
      let score = 0;
      let tie = false;
      words.forEach((has, i) => {
        if (i === me) return;
        const n = w.filter((x) => has.has(x)).length;
        const every = low.split(/[^\p{L}\p{N}]+/u).filter(
          (x) =>
            x.length > 1 &&
            drafts[i]!.title.toLowerCase()
              .split(/[^\p{L}\p{N}]+/u)
              .includes(x),
        ).length;
        const v =
          0.05 * every + n / Math.max(1, Math.min(w.length, 4)) + (n > 0 ? n / (10 * Math.max(1, has.size)) : 0) + (i < me ? 0.01 : 0);
        if (n > 0 && v > score + 1e-9) [best, score, tie] = [i, v, false];
        else if (n > 0 && Math.abs(v - score) < 1e-9) tie = true;
      });
      return best >= 0 && score >= 0.45 && !tie ? best : undefined;
    };
    const whole = one(t);
    if (whole !== undefined && !/[,;]|\band\b|&/.test(t)) return [whole];
    const bits = t.split(/\s*(?:,|;|&|\+|\band\b)\s*/i).filter((x) => x.length > 1);
    const got = bits.map(one);
    if (bits.length > 1 && got.every((x) => x !== undefined)) return [...new Set(got as number[])];
    return whole !== undefined ? [whole] : (got.filter((x) => x !== undefined) as number[]);
  };
  drafts.forEach((d, i) => {
    for (const ref of d.after) {
      const at = find(ref, i);
      if (at.length === 0) unknown.push(clean(ref).slice(0, 60));
      for (const x of at) if (!links[i]!.some((l) => l.on === ids[x])) links[i]!.push({ on: ids[x]! });
    }
  });
  const said = links.some((l) => l.length > 0);
  const dated = drafts.filter((d) => d.from !== undefined || d.to !== undefined).length;
  if (!said && dated <= drafts.length / 4 && a.numbered && drafts.every((d) => d.row !== undefined) && !a.sentence) {
    // a numbered list without days is done from top to bottom
    drafts.forEach((_d, i) => i > 0 && links[i]!.push({ on: ids[i - 1]!, guess: true }));
    if (drafts.length > 1) guessed.add('order');
  } else if (!said && a.sentence && drafts.every((d) => d.row !== undefined) && drafts.length > 1) {
    drafts.forEach((_d, i) => i > 0 && links[i]!.push({ on: ids[i - 1]!, guess: true }));
  } else if (!said) {
    // the same thing is ordered before it is put in: two steps about one thing, the later one waits
    const often = new Map<string, number>();
    for (const w of words) for (const x of w) often.set(x, (often.get(x) ?? 0) + 1);
    drafts.forEach((d, i) => {
      const own = [...words[i]!].filter(
        (x) =>
          !VERB.test(x) && !GLUE.has(x) && x.length > 2 && often.get(x)! >= 2 && often.get(x)! <= Math.max(2, Math.ceil(drafts.length / 4)),
      );
      if (own.length === 0) return;
      let best: number | undefined;
      drafts.forEach((e, j) => {
        if (j === i || !own.some((x) => words[j]!.has(x))) return;
        const [mine, theirs] = [d.from ?? d.to, e.to ?? e.from];
        const earlier = mine !== undefined && theirs !== undefined ? theirs < mine : dated === 0 && j < i;
        if (earlier && (best === undefined || (theirs ?? '') >= (drafts[best]!.to ?? drafts[best]!.from ?? ''))) best = j;
      });
      if (best !== undefined) links[i]!.push({ on: ids[best]!, guess: true });
    });
    // one behind the other on the calendar, and nothing beside it: it waits for that one
    if (drafts.length >= 3 && dated === drafts.length) {
      const end = (d: Draft) => d.to ?? d.from!;
      const from = (d: Draft) => d.from ?? d.to!;
      drafts.forEach((d, i) => {
        if (links[i]!.length > 0) return;
        const before = drafts.map((e, j) => ({ e, j })).filter(({ e, j }) => j !== i && end(e) < from(d));
        const last = before.reduce<string>((x, { e }) => (end(e) > x ? end(e) : x), '');
        const at = before.filter(({ e }) => end(e) === last);
        const beside = drafts.filter((e, j) => j !== i && from(e) === from(d)).length;
        if (at.length === 1 && beside === 0 && c.between(last, c.next(from(d))) <= 1) links[i]!.push({ on: ids[at[0]!.j]!, guess: true });
      });
    }
    if (links.some((l) => l.length > 0)) guessed.add('links');
  }
  const parts = new Set(drafts.map((d) => d.part ?? ''));
  let steps = drafts.map((d, i): Step => {
    // the day itself
    const hard = d.hard === true || (day !== undefined && d.from === day && (d.to ?? d.from) === day);
    return {
      id: ids[i]!,
      title: d.title,
      ...(d.part !== undefined && d.part !== '' && parts.size > 1 ? { part: d.part } : {}),
      who: d.who,
      ...(d.days !== undefined ? { days: d.days } : {}),
      ...(d.from !== undefined ? { from: d.from } : {}),
      ...(d.to !== undefined && (d.from === undefined || d.to >= d.from) ? { to: d.to } : {}),
      ...(d.loose === true && d.from !== undefined && !hard ? { loose: true as const } : {}),
      ...(hard ? { hard: true as const } : {}),
      ...(d.event === true ? { event: true as const } : {}),
      after: links[i]!.slice(0, ROAD_LIMITS.links),
      ...(d.notes.length > 0 ? { notes: d.notes.filter((x) => x !== '').slice(0, 8) } : {}),
      ...(d.done === true ? { done: d.to !== undefined && d.to < a.r.today ? d.to : a.r.today } : {}),
      ...(d.going === true && d.done !== true ? { begun: d.from !== undefined && d.from < a.r.today ? d.from : a.r.today } : {}),
    };
  });
  // what waits in a ring waits for nothing that was only guessed
  const { ring } = inOrder(steps);
  if (ring.length > 0) steps = steps.map((s) => (ring.includes(s.id) ? { ...s, after: s.after.filter((l) => l.guess !== true) } : s));
  const first = drafts.every((d) => d.from !== undefined)
    ? drafts.reduce<string | undefined>((x, d) => (x === undefined || d.from! < x ? d.from : x), undefined)
    : undefined;
  const name = nameOf(a.all, a.title);
  return {
    name: name === 'Plan' ? (steps.find((s) => s.hard === true && s.title.length <= 60)?.title ?? name) : name,
    ...(day !== undefined ? { day } : {}),
    ...(goal?.before === true ? { before: true as const } : {}),
    ...((a.start ?? first) !== undefined
      ? { start: a.start !== undefined && (first === undefined || a.start < first) ? a.start : first! }
      : {}),
    steps,
    guessed: [...guessed],
    skipped: [...new Set(a.skipped)].slice(0, 8),
    unknown: [...new Set(unknown)].slice(0, 8),
    unused: a.unused.slice(0, 8),
  };
}
