/** ADR 0168 — "below 5 °C", "between 3.0 and 3.5 bar", "6.5–7.5", "at least 200 GB": the figures a reading is held against. */
import { COLD, MEASURED, UNITS } from './lexicon/words.js';

export interface Limits {
  readonly min?: number;
  readonly max?: number;
  readonly over?: true;
  readonly under?: true;
  readonly unit?: string;
  readonly said: string;
  readonly at: number;
}
const N = String.raw`([-−–]?\d{1,3}(?:[ ,]\d{3})+(?:\.\d+)?|[-−–]?\d+(?:[.,]\d+)?)`;
const num = (s: string): number => {
  const t = s.replace(/[−–]/g, '-').replace(/\s/g, '');
  return Number(/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.'));
};
/** How long something takes, a day or a time of day is no reading. */
const TIMEY =
  /^\s*(?:[-–]\s*)?(?:min(?:ute)?s?|mins?|h|hrs?|hours?|sec(?:ond)?s?|days?|weeks?|months?|years?|times?|x|am|pm|a\.m\.|p\.m\.|o'?clock|:\d|st\b|nd\b|rd\b|th\b|people|persons)\b/i;
const U = String.raw`(?:\s?(°\s?[CF]?\b|°|%|€|£|\$|₹|[a-zA-Z][a-zA-Z/]{0,11}(?:\s(?:c|f|celsius|fahrenheit)\b)?))?`;
const MAX = String.raw`(?:(?:strictly\s+)?below|under|less than|lower than|colder than|cooler than|lighter than|shorter than|smaller than|fewer than|max(?:imum|\.)?(?:\s+of)?|at most|no more than|not more than|not (?:be |go |get |rise |climb |fall |drop |sink )?(?:above|over|warmer than|higher than|exceed)|never (?:be |go |get |rise |climb |fall |drop |sink )?(?:above|over|exceed)|up to|≤|<=|<)`;
const MIN = String.raw`(?:above|over|more than|higher than|warmer than|hotter than|greater than|at least|min(?:imum|\.)?(?:\s+of)?|no less than|not less than|not (?:be |go |get |rise |climb |fall |drop |sink )?(?:under|below|colder than|lower than|less than)|never (?:be |go |get |rise |climb |fall |drop |sink )?(?:below|under)|(?:should|must|has to|needs? to) reach|≥|>=|>)`;
const UNDER = /^\W*(?:strictly\s+)?(?:below|under|less|lower|colder|cooler|lighter|shorter|smaller|fewer|<(?!=))/i;
const OVER = /^\W*(?:above|over|more|higher|warmer|hotter|greater|>(?!=))/i;
/** "Hand over 2 keys", "turn over", "left over". */
const HANDED = /\b(?:hand|hands|handed|go|goes|turn|take|carry|walk|pull|look|start|roll|left|all|think|run|bring|pass|give)\s+$/i;
const MONEY = String.raw`[€£$₹]?\s?`;

export function unitIn(text: string): string | undefined {
  for (const [u, r] of UNITS) if (r.test(text)) return u;
  return undefined;
}
const unitOf = (raw: string | undefined, text: string): string | undefined => {
  const t = raw?.trim() ?? '';
  if (t !== '') {
    const u = unitIn(`1 ${t}`);
    if (u !== undefined) return u === '°' ? '°C' : u;
    if (
      /^(?:in|on|at|and|or|to|is|if|then|per|of|for|the|a|by|it|we|before|after|with|when|as|from|every|each|please|call|high|deep|long|wide)$/i.test(
        t,
      )
    )
      return undefined;
    if (/^\p{L}{3,}$/u.test(t)) return t.toLowerCase();
  }
  // "Check the flour stock (bags)"
  const own = /\((\p{L}{2,12})\)\s*$/u.exec(text)?.[1];
  const whole = unitIn(text) ?? own?.toLowerCase();
  return whole === '°' ? '°C' : whole;
};
/** The unit something comes in where nobody says it: a temperature is in degrees. */
export const usual = (text: string): string | undefined => MEASURED.find(([r]) => r.test(text))?.[1];
export const measured = (text: string): boolean => MEASURED.some(([r]) => r.test(text));

/** "should not fall below 3", "never let it go under 2", "no lower than 5": the word before turns it round. */
const NOT = /\b(?:not|never|no|don'?t|mustn'?t|shouldn'?t|can'?t|cannot|without)\s+(?:[a-z]+\s+){0,4}$/i;
export function limitsIn(text: string): Limits | undefined {
  const l = limitsSaid(text);
  if (l === undefined || (l.min !== undefined) === (l.max !== undefined)) return l;
  const before = text.normalize('NFKC').replace(/’/g, "'").slice(0, l.at);
  if (/^(?:not|no|never)\b/i.test(l.said) || !NOT.test(before)) return l;
  const { min, max, over: _o, under: _u, ...rest } = l;
  return max !== undefined ? { ...rest, min: max } : { ...rest, max: min! };
}
function limitsSaid(text: string): Limits | undefined {
  const t = text.normalize('NFKC');
  const got = (
    m: RegExpExecArray,
    o: { min?: string | undefined; max?: string | undefined; unit?: string | undefined },
  ): Limits | undefined => {
    if (TIMEY.test(t.slice(m.index + m[0].length - (o.unit?.length ?? 0) - (o.unit !== undefined ? 1 : 0)).trimStart())) return undefined;
    if (o.unit !== undefined && TIMEY.test(` ${o.unit}`)) return undefined;
    const unit = unitOf(o.unit, t) ?? usual(t);
    return {
      ...(o.min !== undefined ? { min: num(o.min) } : {}),
      ...(o.max !== undefined ? { max: num(o.max) } : {}),
      ...(o.min !== undefined && o.max === undefined && OVER.test(m[0]) ? { over: true as const } : {}),
      ...(o.max !== undefined && o.min === undefined && UNDER.test(m[0]) ? { under: true as const } : {}),
      ...(unit !== undefined ? { unit } : COLD.test(t) ? { unit: '°C' } : {}),
      said: m[0].trim(),
      at: m.index,
    };
  };
  // "order more if fewer than 3 are left": said of what to do, and no limit
  if (/\b(?:if|when)\b[^.]{0,24}\b(?:fewer|less|more|under|over|below|above|only)\b/i.test(t)) return undefined;
  const tries: (() => Limits | undefined)[] = [
    () => {
      // "28 °C ± 1", "target: 134 °C"
      const m = new RegExp(String.raw`${N}${U}\s*(?:±|\+\/-|\+-)\s*(\d+(?:[.,]\d+)?)`, 'i').exec(t);
      if (m === null) return undefined;
      const [n, d] = [num(m[1]!), num(m[3]!)];
      return got(m, { min: String(Math.round((n - d) * 1e6) / 1e6), max: String(Math.round((n + d) * 1e6) / 1e6), unit: m[2] });
    },
    () => {
      if (/\d\s*\S{0,10}\s+or\s+(?:higher|more|above|over|warmer|lower|less|below|under|colder|fewer)\b/i.test(t)) return undefined;
      const m = new RegExp(
        String.raw`\b(?:target|set ?point|expected|should (?:be|read|show)|must (?:be|read|show))\s*[:=]?\s*(?:exactly\s+)?${N}${U}(?![a-zA-Z])(?!\s*(?:-|–|to|or|and|±)\s*\d)(?![\d.,]*\d)(?!\s+or\b)`,
        'i',
      ).exec(t);
      return m === null ? undefined : got(m, { min: m[1], max: m[1], unit: m[2] });
    },
    () => {
      const m = new RegExp(String.raw`\b(?:between|from)\s+${MONEY}${N}${U}\s+(?:and|to)\s+${MONEY}${N}${U}`, 'i').exec(t);
      return m === null ? undefined : got(m, order(m[1]!, m[3]!, m[4] ?? m[2]));
    },
    () => {
      // "18–24 °C", "60 to 80 %", "(6.5-7.5)": only of something that is measured, or with a unit that says so
      const m = new RegExp(String.raw`(?<![\d.,:/-])${N}${U}\s*(?:-|–|—|to|bis)\s*${N}${U}(?!\s*[\d:/])`, 'i').exec(t);
      if (m === null) return undefined;
      const unit = m[4] ?? m[2];
      const real = unit !== undefined && unitIn(`1 ${unit}`) !== undefined;
      if (!real && !measured(t)) return undefined;
      return got(m, order(m[1]!, m[3]!, real ? unit : undefined));
    },
    () => {
      const m = new RegExp(String.raw`(?:\b|(?<=\s|^|\())${MAX}\s+(?:the\s+)?${MONEY}${N}${U}`, 'i').exec(
        t.replace(/([≤<]=?)(?=\d)/g, '$1 '),
      );
      return m === null || /\bnot\s+$/i.test(t.slice(0, m.index)) ? undefined : got(m, { max: m[1], unit: m[2] });
    },
    () => {
      const m = new RegExp(String.raw`(?:\b|(?<=\s|^|\())${MIN}\s+(?:the\s+)?${MONEY}${N}${U}`, 'i').exec(
        t.replace(/([≥>]=?)(?=\d)/g, '$1 '),
      );
      return m === null || /\bnot\s+$/i.test(t.slice(0, m.index)) || HANDED.test(t.slice(0, m.index))
        ? undefined
        : got(m, { min: m[1], unit: m[2] });
    },
    () => {
      const m = new RegExp(String.raw`${N}${U}\s+or\s+(higher|more|above|over|warmer|lower|less|below|under|colder|fewer)\b`, 'i').exec(t);
      return m === null
        ? undefined
        : got(m, /higher|more|above|over|warmer/i.test(m[3]!) ? { min: m[1], unit: m[2] } : { max: m[1], unit: m[2] });
    },
    () => {
      const m = new RegExp(String.raw`${N}${U}\s*(max(?:imum)?|min(?:imum)?)\b\.?`, 'i').exec(t);
      // "every 10 min" is a time
      return m === null || (/^min$/i.test(m[3]!) && m[2] === undefined)
        ? undefined
        : got(m, /^max/i.test(m[3]!) ? { max: m[1], unit: m[2] } : { min: m[1], unit: m[2] });
    },
  ];
  for (const f of tries) {
    const l = f();
    if (l !== undefined && (l.min === undefined || Number.isFinite(l.min)) && (l.max === undefined || Number.isFinite(l.max))) return l;
  }
  return undefined;
}
const order = (a: string, b: string, unit: string | undefined): { min: string; max: string; unit?: string | undefined } => {
  const swap = num(a) > num(b);
  return { min: swap ? b : a, max: swap ? a : b, unit };
};
const plain = (n: number): string => String(Math.round(n * 1e6) / 1e6);
const stuck = (u: string): boolean => /^[°%]/.test(u);
/** "4.5 °C", "£ 120", "6 bags". */
export const withUnit = (n: number | string, unit: string | undefined): string => {
  const s = typeof n === 'number' ? plain(n) : n;
  return unit === undefined ? s : /^[€£$₹]$/.test(unit) ? `${unit}${s}` : `${s}${stuck(unit) ? (unit === '%' ? '' : ' ') : ' '}${unit}`;
};
/** "below 5 °C", "18 to 24 °C", "at least 6 bags". */
export function limitWords(x: {
  readonly min?: number;
  readonly max?: number;
  readonly over?: true;
  readonly under?: true;
  readonly unit?: string;
}): string {
  if (x.min !== undefined && x.max !== undefined)
    return x.min === x.max ? withUnit(x.min, x.unit) : `${plain(x.min)} to ${withUnit(x.max, x.unit)}`;
  return x.max !== undefined
    ? `${x.under === true ? 'below' : 'up to'} ${withUnit(x.max, x.unit)}`
    : x.min !== undefined
      ? `${x.over === true ? 'above' : 'at least'} ${withUnit(x.min, x.unit)}`
      : '';
}
/** Whether a reading is as it should be. */
export const within = (
  n: number,
  x: { readonly min?: number; readonly max?: number; readonly over?: true; readonly under?: true },
): boolean =>
  (x.min === undefined || (x.over === true ? n > x.min : n >= x.min)) &&
  (x.max === undefined || (x.under === true ? n < x.max : n <= x.max));
