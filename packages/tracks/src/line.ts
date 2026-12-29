/**
 * ADR 0173 — one line out of a sentence: "Mrs Kay, standing lamp, flickers, ready by Friday", "I lent the projector to Tom until Friday", "Acme Bakery wants 20
 * chairs, call them Monday". What is said goes where its kind belongs; nothing is made up, and words that found no place are kept as a note.
 */
import { NAME } from '@xo/agreed';
import { MONEY_NAME, NUMBER_NAME, PAID_FIGURE } from './lexicon/words.js';
import { LIMITS, type Field, type Track } from './model.js';
import { cap, listOf, root, rootsOf, singular, squash } from './names.js';
import { stateOf } from './read.js';
import { stageIn, stageSaid } from './stage.js';
import { dayIn, EMAIL, figure, money, PHONE, valueFor } from './values.js';

export interface LineRead {
  readonly values: Readonly<Record<string, string>>;
  readonly stage?: string;
  /** What found no place of its own. */
  readonly note?: string;
}
const WHO = `(?:(?:my|our|the)\\s+)?${NAME}(?:\\s+\\p{Lu}[\\p{L}&'’-]+){0,2}(?:\\s+(?:and|&)\\s+${NAME})?|(?:my|our|the)\\s+(?:neighbours?|brother|sister|mother|father|mum|dad|boss|landlord|supplier|gardener|cleaner|plumber|electrician|school|club|church|printer|caterer|office|bank|council|insurance)(?:\\s+next door)?`;
const GIVE = new RegExp(
  `^(?:(?:i|we|${NAME})\\s+)?(?:have\\s+|has\\s+|just\\s+|'ve\\s+)*(?:lent|loaned|gave|given|handed|rented|passed)(?:\\s+out)?\\s+(?<rest>.+)$`,
  'isu',
);
const TOOK = new RegExp(
  `^(?<who>${WHO})\\s+(?:has\\s+|have\\s+|just\\s+|also\\s+)*(?:borrowed|took|taken|got|has|have|is taking|picked up|is borrowing)\\s+(?<what>.+)$`,
  'su',
);
const WITH = new RegExp(`^(?<what>.+?)\\s+(?:is|are|went|goes)\\s+(?:now\\s+|out\\s+)?(?:with|to|at)\\s+(?<who>${WHO})$`, 'su');
const WANTS = new RegExp(
  `^(?<who>${WHO})\\s+(?:also\\s+|really\\s+)?(?:wants?|needs?|would like|asked (?:for|about|us for|if)|asks (?:for|about)|ordered|requested|reported|says(?: that)?|said(?: that)?|complained (?:that|about)|applied (?:for|as)|is interested in|is looking for|booked|enquired about|suggested|told us(?: that)?|noticed(?: that)?|mentioned(?: that)?)\\s+(?:that\\s+)?(?<what>.+)$`,
  'su',
);
const OWNS = new RegExp(`^(?<who>${NAME})(?:'s|s'|’s)\\s+(?<what>\\p{Ll}.+)$`, 'su');
const ISNAME = new RegExp(`^(?:${NAME})(?:\\s+\\p{Lu}[\\p{L}'’&.-]*){0,3}$`, 'u');
const LABEL = /^(\p{L}[^:=]{0,40}?)\s*[:=]\s*(.+)$/su;
const ARTICLE = /^(?:the|a|an|our|my|one|some)\s+/i;
export const plainThing = (s: string): string => cap(squash(s).replace(ARTICLE, '').replace(/[\s,.;:–—-]+$/, '').replace(/^[\s,.;:–—-]+/, '')); // prettier-ignore

/** The parts of what was said: commas, semicolons, dashes and sentences, but not the comma in 1,200. */
export function partsOf(text: string): string[] {
  const safe = text.replace(/(\d),(\d{3})(?!\d)/g, '$1\u0001$2').replace(/(\d)\.(\d)/g, '$1\u0002$2').replace(/\b(Mr|Mrs|Ms|Dr|St|No|approx|ca)\./gi, '$1\u0002'); // prettier-ignore
  return listOf(
    safe
      .replace(/(?<=[\p{L}\d)%])[.!]\s+(?=\S)/gu, ', ')
      .replace(/\s[–—-]\s/g, ', ')
      .replace(/\s\|\s/g, ', '),
    false,
  )
    .map((x) =>
      x
        .replace(/\u0001/g, ',')
        .replace(/\u0002/g, '.')
        .trim(),
    )
    .filter((x) => x !== '');
}
const verb = (w: string): string => w.toLowerCase().replace(/(?:ing|es|ed|s|d|e)$/, '');
const labelled = (name: string, said: string): boolean => {
  const [a, b] = [rootsOf(name), rootsOf(said)];
  return name.toLowerCase() === said.toLowerCase().trim() || (b.length > 0 && b.every((w) => a.includes(w)) && b.length >= Math.min(a.length, 2)) || (a.length > 0 && a.length === b.length && a.every((w) => b.includes(w))); // prettier-ignore
};
const HOW_MANY = /\b(?:how many|quantity|qty|number of|count|pieces|units|amount)\b/i;
class Filler {
  readonly values: Record<string, string> = {};
  stage: string | undefined;
  readonly rest: string[] = [];
  constructor(
    private readonly t: Track,
    private readonly today: string,
  ) {}
  free(kind: Field['kind'], ok: (f: Field) => boolean = () => true): Field | undefined {
    return this.t.fields.find((f) => f.kind === kind && this.values[f.id] === undefined && ok(f));
  }
  put(f: Field | undefined, raw: string): boolean {
    if (f === undefined || this.values[f.id] !== undefined) return false;
    const v = valueFor(f, raw, this.today);
    if ('problem' in v || v.value === '') return false;
    this.values[f.id] = f.kind === 'text' || f.kind === 'person' ? cap(v.value) : v.value;
    return true;
  }
  /** "Priority: high", "phone 0171 …", "budget 300". */
  label(p: string): boolean {
    const m = LABEL.exec(p);
    const f = m === null ? undefined : this.t.fields.find((x) => labelled(x.name, m[1]!));
    if (f !== undefined) return this.put(f, m![2]!);
    if (m !== null && /^(?:status|stage|state)$/i.test(m[1]!.trim())) {
      this.stage = stageSaid(this.t, m[2]!) ?? this.stage;
      return this.stage !== undefined;
    }
    for (const x of this.t.fields) {
      if (this.values[x.id] !== undefined) continue;
      const name = x.name.toLowerCase().replace(/\?$/, '');
      const low = p.toLowerCase();
      // the name first, then what it is; a name of one common word needs a value of its kind behind it
      const at = low.startsWith(`${name} `) ? name.length : -1;
      if (at > 0) {
        const v = p.slice(at).replace(/^\s*(?:is|are|was|=|:)?\s*/i, '');
        if (
          x.kind === 'text' &&
          name.split(' ').length < 2 &&
          !/^(?:role|where|room|size|colou?r|source|notes?|link|address|location|topic|subject|title)$/.test(name)
        )
          continue;
        if (this.put(x, v)) return true;
      }
      if (x.kind === 'number' && !MONEY_NAME.test(x.name)) {
        // "4 people" is how many people
        const c = /(-?\d[\d.,]*)\s*(\p{L}+)/u.exec(p);
        if (c !== null && rootsOf(x.name).includes(root(c[2]!.toLowerCase())) && this.put(x, c[1]!)) {
          const left = squash(p.replace(c[0], ' '));
          if (left !== '' && !/^(?:for|with|and|of)$/i.test(left)) this.part(left);
          return true;
        }
      }
    }
    return false;
  }
  /** Days go to the day they are about. */
  day(p: string): string {
    const x = dayIn(p, this.today);
    if (x === undefined) return p;
    const dates = this.t.fields.filter((f) => f.kind === 'date' && this.values[f.id] === undefined);
    if (dates.length === 0) return p;
    const own = dates.find((f) => rootsOf(f.name).some((w) => rootsOf(p).includes(w)));
    const back = x.day < this.today;
    const f = own ?? (back ? dates.find((d) => d.due !== true) : (dates.find((d) => d.due === true) ?? dates[0]));
    if (f === undefined) return p;
    this.values[f.id] = x.day;
    const [before, after] = [p.slice(0, x.at), p.slice(x.at + x.said.length)];
    // "ready by Friday", "call them on Monday" say only what the day is for
    const lead =
      /(?:^|[,\s]+)(?:(?:to be |will be |should be |is |are |needs? (?:it |them |to be )?)?(?:ready|back|done|due|finished|needed|wanted|promised|expected|returned|starts?|starting|renews|expires|ends|runs(?: out)?|valid|good|(?:(?:next|first|new) )?(?:call|visit|contact|check)(?: (?:them|him|her|again|back))?|follow(?:ing)? up|from|as)?)\s*$/i.exec(
        before,
      );
    const kept = lead !== null && (own !== undefined || lead[0].trim() !== '') ? before.slice(0, lead.index) : before;
    // the words are kept where the day was not all they said
    if (lead !== null && /\b(?:call|visit|follow)/i.test(lead[0]) && own === undefined && rootsOf(f.name).every((w) => !/^(?:next|call|visit|contact|follow|due|step)/.test(w))) return `${p}`; // prettier-ignore
    return squash(`${kept} ${after}`).replace(/^[,;\s]+|[,;\s]+$/g, '');
  }
  part(given: string): void {
    let p = squash(given);
    if (p === '') return;
    if (this.label(p)) return;
    for (const re of [EMAIL, PHONE]) {
      const m = re.exec(p);
      if (m === null) continue;
      const f = this.free('contact', (x) => (re === EMAIL ? !/phone|mobile|number|cell/i.test(x.name) : !/mail/i.test(x.name)));
      if (this.put(f, m[0]))
        p = squash(p.replace(m[0], ' ').replace(/\b(?:phone|tel|telephone|mobile|e-?mail|mail|number|on|at)\b\s*[:.]?\s*$/i, ' '));
    }
    // "Tom Reed: toaster does not heat"
    const led = /^([^:]{2,60}):\s+(.+)$/s.exec(p);
    if (led !== null && !/\d$/.test(led[1]!)) {
      this.part(led[1]!);
      this.part(led[2]!);
      return;
    }
    // "used by the office", "Dev uses it"
    for (const f of this.t.fields) {
      const v =
        f.kind === 'person' && this.values[f.id] === undefined
          ? /^who\s+(?:\p{L}+\s+)??(\p{L}{3,}?)(?:s|es)?(?:\s+(?:it|them|that))?$/iu.exec(f.name)
          : null;
      if (v === null) continue;
      const w = p.split(/\s+/).find((x) => verb(x) === verb(v[1]!));
      if (w === undefined) continue;
      const who = squash(p.replace(w, ' ').replace(/\b(?:is|are|it|them|by|will|the one who)\b/gi, ' '));
      if (who !== '' && who.split(' ').length <= 4 && this.put(f, who)) return;
    }
    const before = p;
    p = this.day(p);
    if (p === '') return;
    if (p !== before && this.label(p)) return;
    const st = stageSaid(this.t, p, true);
    if (st !== undefined && this.stage === undefined) {
      this.stage = st;
      return;
    }
    for (const f of this.t.fields) {
      if (this.values[f.id] !== undefined) continue;
      if (f.kind === 'choice' && f.choices !== undefined) {
        const c = f.choices.find((x) =>
          new RegExp(`(?<![\\p{L}\\d])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(p),
        );
        const urgent =
          /^priority|urgency$/i.test(f.name) && /\b(?:urgent|asap|important|emergency)\b/i.test(p)
            ? /\bnot (?:that |so |very )?(?:urgent|important)\b/i.test(p)
              ? f.choices[0]
              : f.choices.at(-1)
            : undefined;
        if (c === undefined && urgent === undefined) continue;
        this.values[f.id] = (c ?? urgent)!;
        p = squash(p.replace(new RegExp(`(?:\\b${f.name}\\b\\s*:?\\s*)?${(c ?? '\\b(?:not\\s+)?(?:very\\s+|that\\s+|so\\s+)?(?:urgent|asap)\\b').replace(/[.*+^$()|[\]]/g, (z) => (c === undefined ? z : `\\${z}`))}(?:\\s*${f.name}\\b)?`, 'iu'), ' ')); // prettier-ignore
        if (/^[\s,.!-]*$/.test(p)) return;
      } else if (f.kind === 'yes_no') {
        const w = rootsOf(f.name);
        const has = rootsOf(p);
        if (w.length > 0 && w.every((x) => has.includes(x)) && has.length <= w.length + 2) {
          this.values[f.id] = /\b(?:not|no|n't|never|un\p{L}+|without|isn't|hasn't)\b/iu.test(p) ? 'No' : 'Yes';
          return;
        }
      }
    }
    // "1,020 a month" is money without its sign
    const each = /(\d[\d.,]*)\s*(?:(?:a|per|\/)\s*(?:month|week|year|night|hour)|monthly|pcm|p\.?m\.?)(?=\s|$)/i.exec(p);
    if (
      each !== null &&
      money(p) === undefined &&
      !/\b(?:at|from|until)\s*$/i.test(p.slice(0, each.index)) &&
      Number(each[1]!.replace(/[.,]/g, '')) > 12
    ) {
      const f = this.free('number', (x) => x.unit !== undefined || MONEY_NAME.test(x.name) || /rent/i.test(x.name));
      if (this.put(f, each[1]!)) {
        p = squash(p.replace(each[0], ' '));
        if (/^(?:rent|costs?|price|for)?$/i.test(p)) return;
      }
    }
    const m = money(p);
    if (m !== undefined) {
      const f = this.free('number', (x) => x.unit !== undefined || MONEY_NAME.test(x.name) || PAID_FIGURE.test(x.name));
      if (this.put(f, m.value)) {
        p = squash(
          p
            .replace(
              new RegExp(
                `${m.said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*(?:(?:a|per|each|every|/)\\s*(?:month|year|week|day|hour|piece|person|head)|monthly|yearly|each|p\\.?a\\.?|pcm))?`,
                'i',
              ),
              ' ',
            )
            .replace(/\b(?:for|at|costs?|worth|of|about|around|budget(?: of)?|paid)\s*$/i, ' ')
            .replace(/^\s*(?:for|at|costs?|worth|of|about|around|paid)\b/i, ' '),
        );
        if (p === '' || /^(?:costs?|price|worth|amount|deposit|each|a month|per month|monthly|a year)$/i.test(p)) return;
      }
    }
    if (figure(p) !== undefined && this.put(this.free('number', (x) => !MONEY_NAME.test(x.name)) ?? this.free('number'), p)) return;
    // "spoke to Green Leaf Café", "met Lena"
    const met = new RegExp(`^(?:(?:i|we)\\s+)?(?:just\\s+)?(?:called|phoned|rang|e-?mailed|wrote to|spoke (?:to|with)|talked (?:to|with)|met(?: with)?|contacted|messaged|visited|asked|heard from|interviewed)\\s+(?<who>${WHO})(?:\\s*(?:from .+|again|today))?$`, 'su').exec(p)?.groups; // prettier-ignore
    if (met !== undefined && this.free('person') !== undefined) {
      this.put(this.free('person'), met['who']!.replace(/^the\s+/i, ''));
      this.stage ??= stageIn(this.t, p)?.stage;
      return;
    }
    // whose it is and what it is, said in one go
    for (const re of [TOOK, WANTS, OWNS]) {
      const g = re.exec(p)?.groups;
      if (g === undefined || this.free('person') === undefined || this.free('text') === undefined) continue;
      if (re === TOOK && !this.t.stages.some((s) => stateOf(s.name) === 'out')) continue;
      this.put(this.free('person'), g['who']!.replace(/^the\s+/i, ''));
      this.thing(g['what']!);
      return;
    }
    const to = new RegExp(`^(?<what>.+?)[\\s,]+(?:for|from|by|to|with)\\s+(?<who>${WHO})$`, 'su').exec(p)?.groups;
    if (
      to !== undefined &&
      this.free('person') !== undefined &&
      this.free('text') !== undefined &&
      !/\b(?:asked|waiting|thanks|ready|because)$/i.test(to['what']!)
    ) {
      this.put(this.free('person'), to['who']!.replace(/^the\s+/i, ''));
      this.thing(to['what']!);
      return;
    }
    const alone = p.replace(/^(?:for|from|by|to|with|at)\s+/i, '');
    if (ISNAME.test(alone) && this.free('person') !== undefined && !this.leadsWithText(alone)) {
      this.put(this.free('person'), alone);
      return;
    }
    this.thing(p);
  }
  /** "Lamp" at the beginning of a line of things is no person. */
  private leadsWithText(p: string): boolean {
    const first = this.t.fields.find((f) => f.kind === 'text' || f.kind === 'person');
    return first?.kind === 'text' && this.values[first.id] === undefined && !/\s/.test(p) && Object.keys(this.values).length === 0 && !/^(?:Mr|Mrs|Ms|Dr)\b/.test(p); // prettier-ignore
  }
  private thing(given: string): void {
    // "wants 20 chairs", said of somebody named before
    const p = this.t.fields.some((f) => f.kind === 'person' && this.values[f.id] !== undefined)
      ? given.replace(
          /^(?:(?:he|she|they|who)\s+)?(?:wants?|needs?|would like|asked for|asks for|is looking for|are looking for|ordered|is interested in|are interested in)\s+(?!to\b)/i,
          '',
        )
      : given;
    let v = plainThing(p);
    if (v === '') return;
    // "300 bags", where how many has a column of its own
    const many = /^(\d[\d.,]*)\s+(\p{L}.+)$/u.exec(v);
    if (many !== null && this.free('text') !== undefined && this.put(this.free('number', (x) => HOW_MANY.test(x.name)), many[1]!)) v = cap(many[2]!); // prettier-ignore
    const f = this.free('text') ?? (Object.keys(this.values).length === 0 ? this.free('person') : undefined);
    if (f !== undefined && v.length <= LIMITS.value) this.values[f.id] = v;
    else this.rest.push(EMAIL.test(p) ? p : cap(p));
  }
}
/** What was said about lending: what, to whom. */
function given(s: string): { readonly what: string; readonly who: string } | undefined {
  const g = GIVE.exec(s)?.groups;
  if (g !== undefined) {
    const to = new RegExp(`^(?<what>.+?)\\s+to\\s+(?<who>${WHO})$`, 'su').exec(g['rest']!)?.groups;
    if (to !== undefined) return { what: to['what']!, who: to['who']! };
    const two = new RegExp(`^(?<who>${NAME})\\s+(?<what>(?:the|a|an|our|my|one|two|three|\\d+)\\s+.+)$`, 'su').exec(g['rest']!)?.groups;
    if (two !== undefined) return { what: two['what']!, who: two['who']! };
  }
  for (const re of [TOOK, WITH]) {
    const m = re.exec(s)?.groups;
    if (m !== undefined) return { what: m['what']!, who: m['who']! };
  }
  return undefined;
}
export const LENDS = (t: Track): boolean => t.stages.some((s) => stateOf(s.name) === 'out');
/** "the projector … to Tom" said where things are lent out. */
export const lentIn = (text: string, today: string): boolean => {
  const x = dayIn(text, today);
  const s = squash(x === undefined ? text : `${text.slice(0, x.at)} ${text.slice(x.at + x.said.length)}`).replace(/[.!\s,]+$/, '');
  return given(s) !== undefined;
};
export function readLine(text: string, t: Track, o: { readonly today: string }): LineRead {
  const f = new Filler(t, o.today);
  let s = squash(text).replace(/[.!\s]+$/, '');
  if (LENDS(t)) {
    // the day first: "to Tom until Friday"
    const x = dayIn(s, o.today);
    const due = t.fields.find((y) => y.kind === 'date' && y.due === true);
    const bare = x === undefined || due === undefined ? s : squash(`${s.slice(0, x.at)} ${s.slice(x.at + x.said.length)}`).replace(/\s*(?:,|and)?\s*(?:(?:he|she|they) )?(?:needs? it|brings? (?:it|them) back|back|returns? it|due back|has it)?\s*$/i, ''); // prettier-ignore
    const g = given(bare.split(/,\s*/)[0]!);
    if (g !== undefined) {
      const [what, who] = [t.fields.find((y) => y.kind === 'text'), t.fields.find((y) => y.kind === 'person')];
      f.put(what, plainThing(g.what));
      f.put(who, g.who.replace(/^the\s+/i, ''));
      if (x !== undefined && due !== undefined) f.values[due.id] = x.day;
      s = bare.split(/,\s*/).slice(1).join(', ');
    }
  }
  for (const p of partsOf(s)) f.part(p);
  const stage = f.stage;
  return { values: f.values, ...(stage !== undefined ? { stage } : {}), ...(f.rest.length > 0 ? { note: f.rest.join('. ').slice(0, LIMITS.note) } : {}) }; // prettier-ignore
}
export { NUMBER_NAME, singular };
