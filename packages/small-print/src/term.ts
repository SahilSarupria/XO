/** ADR 0176 — how long an agreement lasts, whether it goes on by itself, and how much notice ends it: found in the sentences that say so. */
import { AGREEMENT, CHANGES, ENDS } from './lexicon/words.js';
import type { Block, Place, Said, Side, Span, Term } from './model.js';
import { sentencesOf } from './text.js';
import { daysIn, lastDay, noticeBy, SPAN, spanOf, spansIn } from './times.js';

const MONTHS = 'january february march april may june july august september october november december'.split(' ');

const ABOUT = new RegExp(`\\b(?:this|the|your|our|an?|current|initial|minimum|fixed|hire|rental)\\s+(?:\\p{L}+\\s+){0,2}(?:${AGREEMENT})\\b|\\b(?:term|duration|period|start date|end date|commencement|expiry|contract period|contract length|valid)\\b|^it\\b`, 'iu'); // prettier-ignore
const START =
  /\b(?:start(?:s|ing|ed)?(?: date| on| from)?|begin(?:s|ning)?|commenc(?:es|ing|ed|ement)(?: date)?|effective(?: date| from| as of)?|with effect from|takes? effect|runs? from|valid from|in force from|(?:enters?|comes?) into force(?: on)?|from)\b/i;
const LASTS = new RegExp(
  `(?:\\b(?:for|lasts?|of|is|be|runs?|remain(?:s)? in force for|continues? for|duration|length)\\s*:?\\s+(?:a\\s+|an\\s+|the\\s+)?(?:(?:fixed|initial|minimum|total|further|full|first|contract)\\s+)*(?:(?:term|period|duration)\\s+of\\s+)?)${SPAN}`,
  'iu',
);
const NOTICE = new RegExp(
  `${SPAN}\\s+(?:(?:prior|advance|written|clear|full|advanced)\\s*(?:,|and)?\\s*)*(?:notice|warning)\\b|\\bnotice\\s+(?:period\\s+)?(?:of|is)\\s+(?:at\\s+least\\s+|not\\s+less\\s+than\\s+|a\\s+minimum\\s+of\\s+)?${SPAN}|\\b(?:notice|notify|tell|inform|let)\\b[^.;]{0,60}?(?:at\\s+least|not\\s+less\\s+than|no\\s+later\\s+than|a\\s+minimum\\s+of)\\s+${SPAN}\\s+(?:before|prior|in\\s+advance|ahead)|\\b(?:terminat|cancel|notif|object|ended|give\\s+notice)\\w*\\b[^.;]{0,60}?${SPAN}\\s+(?:before|prior\\s+to|in\\s+advance\\s+of|ahead\\s+of)\\s+(?:the\\s+|its\\s+|it\\s+)?(?:\\p{L}+\\s+)?(?:end|ends|expir\\w+|renew\\w*|anniversary|term)\\b|\\b(?:at\\s+least|not\\s+less\\s+than|no\\s+later\\s+than)\\s+${SPAN}\\s+(?:before|prior\\s+to|in\\s+advance\\s+of|ahead\\s+of)\\s+(?:the\\s+)?(?:end|expiry|renewal|expiration|anniversary)`,
  'iu',
);
const TRIAL = /\b(?:probation\w*|trial)\b/i;
const RENEW = /\b(?:renew(?:s|ed|al)?|extend(?:s|ed)?|roll(?:s|ed)?\s+over|continue(?:s|d)?|prolong(?:s|ed)?)\b/i;
export interface Sayer {
  /** Whose sentence it is, by its first words. */
  readonly who: (subject: string) => Side | undefined;
}
export function termOf(
  blocks: readonly Block[],
  today: string,
  w: Sayer,
  o: { readonly monthFirst?: boolean; readonly letter: boolean },
): Term {
  const out: { start?: Said<string>; startOpen?: Said<string>; length?: Said<Span>; end?: { day: string; at: Place }; renews?: Said<Span | true>; notice: (Said<Span> & { to: 'end' | 'any'; who: Side; after?: true })[]; breaks: (Said<Span> & { day: string; who: Side })[] } = { notice: [], breaks: [] }; // prettier-ignore
  let no = false;
  blocks.forEach((b, i) => {
    if (b.head === true) return;
    const under = head(blocks, i);
    const inTerm = /\b(?:term|duration|renewal|period|length|commencement|start|dates?)\b/i.test(under);
    let before = '';
    for (const s of sentencesOf(b.text)) {
      const t = s.text;
      const at: Place = { b: i, from: s.at, to: s.at + t.length };
      const about =
        (ABOUT.test(t) || inTerm) &&
        (!o.letter || new RegExp(`\\b(?:${AGREEMENT})\\b`, 'i').test(t.replace(/\bterms?\b/gi, ' ')) || /^valid\b/i.test(t));
      const may = /\b(?:may|can|is entitled to|has the right to|right to|option to)\b/i.test(t);
      const days = daysIn(t, today, o.monthFirst);
      const key = /^([^:]{3,40}):\s/.exec(t)?.[1] ?? '';
      // "Unit B14 is yours from 1 February"
      if (!o.letter && out.start === undefined && !CHANGES.test(t)) {
        const d = /\b(?:is|are) yours\b|\byou (?:can|may) (?:use|have|move)\b/i.test(t)
          ? days.find((x) => /from/i.test(x.lead ?? x.said))
          : undefined;
        if (d !== undefined) out.start = { value: d.day, at };
      }
      if (about && !CHANGES.test(t)) {
        // "from 1 May 2027 to 30 April 2028"
        const both = days.find(
          (d) => d.to !== undefined && (/^(?:from|between)/i.test(d.said) || /period|term|dates?|duration/i.test(key + under)),
        );
        if (both !== undefined && out.start === undefined && !/\b(?:break|holiday|closed)\b/i.test(t)) {
          out.start = { value: both.day, at };
          out.end ??= { day: both.to!, at };
        }
        for (const d of days) {
          if (d.to !== undefined) continue;
          const before =
            (s.at === 0 && under.length <= 24 ? `${under}: ` : '') + t.slice(Math.max(0, d.at - 48), d.at) + d.said.slice(0, d.said.length);
          if (
            o.letter &&
            !new RegExp(`\\b(?:${AGREEMENT})\\b[^.;]{0,60}\\b(?:ends?|expires?|runs? out|terminates?|renew(?:al|s|ed)?)\\b`, 'i').test(t)
          )
            continue;
          const ends = /\b(?:end(?:s|ing)?|expir\w+|until|till|terminat\w+|up to|finish(?:es)?|runs? out|last day|valid until|end date)\b[^,;]{0,30}$/i.test(before.slice(0, before.length - 8)) || /\b(?:until|till|to|up to)\b/i.test(d.lead ?? '') || /\b(?:end|expiry|expires)\b/i.test(key); // prettier-ignore
          if (ends && (may || (d.lead === 'by' && /\bnotice\b/i.test(t)))) continue;
          if (ends) out.end ??= { day: d.day, at };
          else if (/\brenewal\s+(?:date\s*)?(?:is\s+)?(?:on|:)\s*$/i.test(t.slice(0, d.at) + d.said.slice(0, d.said.search(/\d/)))) out.start ??= { value: d.day, at };
          else if (START.test(before) && !/\b(?:made|dated|signed)\b/i.test(before) && !(o.letter && !new RegExp(`\\b(?:${AGREEMENT})\\b`, 'i').test(t))) out.start ??= { value: d.day, at }; // prettier-ignore
        }
        if (
          days.length === 0 &&
          out.start === undefined &&
          /\b(?:starts?|commences?|begins?|effective|takes? effect|comes? into force)\b/i.test(t)
        ) {
          const m =
            /\b(?:(?:the\s+)?date\s+of\s+(?:the\s+)?(?:last\s+|final\s+)?(?:signature|signing|acceptance)|(?:on|upon|when)\s+(?:it\s+is\s+)?(?:sign(?:ing|ed|ature)|accept(?:ance|ed))[^,.;]{0,40}|when\s+(?:both|all)\s+(?:parties|sides)\s+[^,.;]{0,40})/i.exec(
              t,
            );
          if (m !== null) out.startOpen ??= { value: m[0], at };
        }
        const l = LASTS.exec(t);
        if (
          l !== null &&
          out.length === undefined &&
          !/\b(?:notice|within|warranty|guarantee|interest|every|after|probation\w*|trial|holiday|leave|absence|further)\b/i.test(
            t.slice(Math.max(0, l.index - 30), l.index + l[0].length + 12),
          ) &&
          !(RENEW.test(t.slice(0, l.index)) && /automatic|further|successive|additional/i.test(t))
        ) {
          const v = spanOf(l[1]!, l[2], l[3]!);
          if (v !== undefined && !(v.unit === 'day' && v.n < 3)) out.length = { value: v, at };
        }
      }
      if (
        RENEW.test(t) &&
        (/\bautomatic/i.test(t) ||
          /\b(?:further|successive|additional|another)\b/i.test(t) ||
          /\broll(?:s|ed)?\s+over\b/i.test(t) ||
          /\b(?:is|shall be|will be)\s+(?:tacitly\s+|automatically\s+)?(?:prolonged|extended|renewed)\s+(?:by|for)\b/i.test(t) ||
          /\bcontinues?\b.*\b(?:until|unless)\b/i.test(t)) &&
        !/\bif you (?:wish|want|would like)\b/i.test(t)
      ) {
        if (/\b(?:not|never|no)\b[^,.;]{0,25}\b(?:renew|extend|automatic|continue|roll)/i.test(t)) no = true;
        else if (out.renews === undefined) {
          const m = RENEW.exec(t)!;
          const span = spansIn(t.slice(m.index)).find(
            (x) => !/notice|before|prior/i.test(t.slice(m.index + x.at + x.said.length, m.index + x.at + x.said.length + 22)),
          );
          out.renews = { value: span?.span ?? true, at };
        }
      }
      const n = NOTICE.exec(t);
      const told = before;
      before = t;
      if (
        n !== null &&
        (ENDS.test(t) || ENDS.test(told) || RENEW.test(t) || /\b(?:notice|terminat|cancel|end)/i.test(under)) &&
        !CHANGES.test(t) &&
        !/\b(?:visit|inspect|enter|access)\b/i.test(t)
      ) {
        const g = n.slice(1);
        const k = [0, 3, 6, 9, 12].find((x) => g[x] !== undefined);
        const v = k === undefined ? undefined : spanOf(g[k]!, g[k + 1], g[k + 2]!);
        if (v !== undefined) {
          // "may end the lease on 31 March 2030 by giving six months' notice"
          const day = days.find((d) => d.to === undefined && d.day > today)?.day;
          if (may && day !== undefined && ENDS.test(t)) {
            out.breaks.push({ value: v, at, day, who: w.who(t.slice(0, 60)) ?? 'both' });
            continue;
          }
          const end = /\b(?:before|prior\s+to|to\s+expire\s+(?:at|on)|ahead\s+of|in\s+advance\s+of|by)\s+(?:the\s+|its\s+|it\s+)?(?:end|expir\w+|renew\w*|anniversary|current|next|then|initial)/i.test(t) || (RENEW.test(t) && /\bunless\b/i.test(t)); // prettier-ignore
          if (TRIAL.test(t) && !/\b(?:after|following|once)\s+(?:the\s+|your\s+)?(?:probation|trial)/i.test(t)) continue;
          const first =
            !end &&
            /\b(?:after|once|following)\s+(?:the\s+|this\s+|that\s+|your\s+)?(?:first|initial|minimum|fixed|that|this|\d+|\p{L}+ (?:weeks|months|years))\b|\bafterwards?\b|\bthen\b|\bfrom then on\b/iu.test(
              t,
            ) &&
            !TRIAL.test(t);
          out.notice.push({ value: v, at, ...(first ? { after: true as const } : {}), to: end && !/\bat any time\b/i.test(t) ? 'end' : 'any', who: w.who(/\bunless\s+(.{2,40}?)\s+(?:gives?|notif|tells?|cancel|terminat|provid)/i.exec(t)?.[1] ?? /\b(you|we|either (?:party|side)|both (?:parties|sides)|the \p{L}+|\p{Lu}\p{L}+)\s+(?:(?:can|could|may|must|shall|will|should)\s+)?(?:also\s+)?(?:giv|notif|tell|inform|terminat|cancel|end|leav)/iu.exec(t)?.[1] ?? t.slice(0, 60)) ?? 'both' }); // prettier-ignore
        }
      }
    }
  });
  // "Without notice by 30 September of the second year it is prolonged": a day instead of a stretch, counted back from the end
  if (
    out.notice.length === 0 &&
    out.renews !== undefined &&
    out.start !== undefined &&
    (out.length !== undefined || out.end !== undefined)
  ) {
    const { b, from, to } = out.renews.at;
    const t = blocks[b]!.text.slice(0, to);
    const m = new RegExp(`\\b(?:without|unless|if (?:no|not)|no|not)\\b[^.;]{0,60}\\b(?:notice|terminat\\w*|cancel\\w*|ended)\\b[^.;]{0,30}\\b(?:by|before|until)\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS.join('|')})\\b`, 'i').exec(t.slice(from)); // prettier-ignore
    const end = out.end?.day ?? lastDay(out.start.value, out.length!.value);
    if (m !== null) {
      const md = `${String(MONTHS.indexOf(m[2]!.toLowerCase()) + 1).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
      const day = [end.slice(0, 4), String(Number(end.slice(0, 4)) - 1)].map((y) => `${y}-${md}`).find((d) => d <= end)!;
      const months = Array.from({ length: 12 }, (_v, k) => k + 1).find((n) => noticeBy(end, { n, unit: 'month' }) === day);
      const n = Math.round((Date.parse(end) - Date.parse(day)) / 86_400_000);
      out.notice.push({ value: months !== undefined ? { n: months, unit: 'month' } : { n, unit: 'day' }, at: out.renews.at, to: 'end', who: 'both' }); // prettier-ignore
    }
  }
  const { notice, breaks, ...rest } = out;
  return {
    ...rest,
    ...(no ? { renews: undefined } : {}),
    ...(notice.length > 0 ? { notice } : {}),
    ...(breaks.length > 0 ? { breaks } : {}),
  } as Term;
}
/** The last line over a paragraph. */
export function head(blocks: readonly Block[], i: number): string {
  for (let k = i - 1; k >= 0 && k > i - 40; k--) if (blocks[k]!.head === true) return blocks[k]!.text;
  return '';
}
