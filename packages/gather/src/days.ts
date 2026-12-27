/** ADR 0146 — "by Friday", "before 3 January", "within two weeks": the day something is wanted by. */
const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const N: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ten: 10,
  fourteen: 14,
};
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);
export const plusDays = (day: string, n: number): string => iso(at(day) + n * 86_400_000);
export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / 86_400_000);

export interface ByWhen {
  readonly day: string;
  /** The words that said it. */
  readonly said: string;
}
const MONTH = `(${MONTHS.join('|')})[a-z]*`;
const LEAD = '(?:no\\s+later\\s+than|at\\s+the\\s+latest\\s+(?:by|on)|(?:in|within)\\s+the\\s+next|by|before|until|till|within|in)';
const OF_THEM =
  /\b(?:(?:who|that|which|whose)\s+(?:\S+\s+){0,2}\S+|arriving|starting|leaving|ending|coming|due|expiring|joining|booked(?:\s+in)?|staying|visiting|renewing|running\s+out|finishing)\s*$/i;
export function byWhen(text: string, today: string): ByWhen | undefined {
  const t = at(today);
  const wd = new Date(t).getUTCDay();
  const find = (re: string): RegExpExecArray | null => {
    for (const m of text.matchAll(new RegExp(`[\\s,]*\\b${LEAD}\\s+${re}`, 'gi'))) {
      // "guests arriving in the next 14 days for …": that says who, and not by when
      const before = text.slice(0, m.index);
      const after = text.slice(m.index + m[0].length);
      // "from everyone who has none, by Friday" says when again: the comma, or a clause that is over, ends what is said of them
      const over = /^\s*,/.test(m[0]) || /\b(?:none|nothing|one|it|yet|them|theirs)\s*$/i.test(before);
      if (!(!over && OF_THEM.test(before) && (/\S/.test(after) || /\bfrom\s+\S.*$/i.test(before)))) return m as RegExpExecArray;
    }
    return null;
  };
  let m = find(
    `(?:(this|next|the\\s+coming)\\s+)?(${DAYS.join('|')})\\b(?:\\s+(?:at\\s+the\\s+latest|evening|night|morning|afternoon|noon))?`,
  );
  if (m !== null) {
    const ahead = (DAYS.indexOf(m[2]!.toLowerCase()) - wd + 7) % 7 || 7;
    // "next Friday", said early in the week, is the one of the week after
    const far = /next/i.test(m[1] ?? '') && ahead < 5 && wd !== 0 ? 7 : 0;
    return { day: iso(t + (ahead + far) * 86_400_000), said: m[0] };
  }
  m = find(`(?:the\\s+)?end\\s+of\\s+${MONTH}\\b`);
  if (m !== null) {
    const x = new Date(t);
    const mo = MONTHS.indexOf(m[1]!.toLowerCase());
    return { day: iso(Date.UTC(x.getUTCFullYear() + (mo < x.getUTCMonth() ? 1 : 0), mo + 1, 0)), said: m[0] };
  }
  m = find('(today|tonight|tomorrow)\\b');
  if (m !== null) return { day: iso(t + (m[1]!.toLowerCase() === 'tomorrow' ? 1 : 0) * 86_400_000), said: m[0] };
  m = find('(?:the\\s+)?end\\s+of\\s+(?:the\\s+|this\\s+|next\\s+)?(day|week|month|year)\\b');
  if (m !== null) {
    const d = new Date(t);
    const next = /next/i.test(m[0]);
    const day =
      m[1]!.toLowerCase() === 'day'
        ? t
        : m[1]!.toLowerCase() === 'week'
          ? t + (((5 - wd + 7) % 7) + (next ? 7 : 0)) * 86_400_000
          : m[1]!.toLowerCase() === 'month'
            ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + (next ? 2 : 1), 0)
            : Date.UTC(d.getUTCFullYear() + (next ? 1 : 0), 11, 31);
    return { day: iso(day), said: m[0] };
  }
  m = find(`(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b\\.?(?:,?\\s+(\\d{4}))?`) ?? null;
  let d = m === null ? undefined : { day: Number(m[1]), month: MONTHS.indexOf(m[2]!.toLowerCase()), year: m[3] };
  if (m === null) {
    m = find(`${MONTH}\\.?\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`);
    if (m !== null) d = { day: Number(m[2]), month: MONTHS.indexOf(m[1]!.toLowerCase()), year: m[3] };
  }
  if (m !== null && d !== undefined && d.day >= 1 && d.day <= 31) {
    const y = d.year !== undefined ? Number(d.year) : new Date(t).getUTCFullYear();
    let ms = Date.UTC(y, d.month, d.day);
    if (d.year === undefined && ms < t) ms = Date.UTC(y + 1, d.month, d.day);
    if (new Date(ms).getUTCDate() === d.day) return { day: iso(ms), said: m[0] };
  }
  m = find('the\\s+(\\d{1,2})(?:st|nd|rd|th)\\b');
  if (m !== null && Number(m[1]) >= 1 && Number(m[1]) <= 31) {
    const x = new Date(t);
    for (const k of [0, 1, 2]) {
      const ms = Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + k, Number(m[1]));
      if (ms > t && new Date(ms).getUTCDate() === Number(m[1])) return { day: iso(ms), said: m[0] };
    }
  }
  m = find(
    '(\\d{1,3}|an?|one|two|three|four|five|six|seven|ten|fourteen|(?:a\\s+)?(?:couple\\s+of|few))\\s+(day|week|fortnight|month)s?\\b',
  );
  if (m !== null) {
    const n = N[m[1]!.toLowerCase()] ?? (/couple/i.test(m[1]!) ? 2 : /few/i.test(m[1]!) ? 3 : Number(m[1]));
    const each = { day: 1, week: 7, fortnight: 14, month: 30 }[m[2]!.toLowerCase()]!;
    return { day: iso(t + n * each * 86_400_000), said: m[0] };
  }
  m = find('(next\\s+week|next\\s+month|(?:the\\s+)?weekend|christmas|new\\s+year)\\b');
  if (m !== null) {
    const w = m[1]!.toLowerCase();
    const x = new Date(t);
    const y = x.getUTCFullYear();
    const next = (mo: number, da: number) => (Date.UTC(y, mo, da) > t ? Date.UTC(y, mo, da) : Date.UTC(y + 1, mo, da));
    const ms = /week$/.test(w)
      ? t + (((1 - wd + 7) % 7 || 7) + (/before/i.test(m[0]) ? -1 : 4)) * 86_400_000
      : /month/.test(w)
        ? Date.UTC(y, x.getUTCMonth() + 1, 1)
        : /weekend/.test(w)
          ? t + ((5 - wd + 7) % 7 || 7) * 86_400_000
          : /christmas/.test(w)
            ? next(11, 24)
            : next(11, 31);
    return { day: iso(ms), said: m[0] };
  }
  return undefined;
}
/** "remind them every three days", "chase them after a week": how often, in days. */
export function remindIn(text: string): { readonly days?: number; readonly said: string } | undefined {
  const m =
    /(?<=\S)[\s,;.]*(?:\b(?:and|then|also)\s+)*\b(?:remind|chase|nudge|follow\s+up(?:\s+with)?|keep\s+(?:reminding|asking|chasing|after))\b(?:\s+(?:them|everyone|everybody|anyone|whoever|those|the\s+(?:rest|others|ones)|people|him|her|on\s+(?:it|this)))?((?:(?!\band\s+then\b)[^.;])*)$/i.exec(
      text,
    );
  if (m === null) return undefined;
  const rest = m[1]!;
  const often = /\b(once|twice|two\s+times|three\s+times)\s+(?:a|every|per)\s+(week|month)\b/i.exec(rest);
  if (often !== null) {
    const k = /once/i.test(often[1]!) ? 1 : /three/i.test(often[1]!) ? 3 : 2;
    return { days: Math.round((/week/i.test(often[2]!) ? 7 : 28) / k) - (k > 1 ? 1 : 0), said: m[0] };
  }
  const d =
    /\b(?:every|after|each|in)\s+(?:(\d{1,2}|an?|one|two|three|four|five|six|seven|ten|other|few|a\s+few|couple\s+of|a\s+couple\s+of)\s+)?(day|week|fortnight)s?\b/i.exec(
      rest,
    );
  if (d === null)
    return { said: m[0], ...(/\b(?:daily|each\s+day)\b/i.test(rest) ? { days: 1 } : /\bweekly\b/i.test(rest) ? { days: 7 } : {}) };
  const w = (d[1] ?? 'one').toLowerCase();
  const n = w === 'other' ? 2 : /few/.test(w) ? 3 : /couple/.test(w) ? 2 : (N[w] ?? Number(w));
  return { days: Math.max(1, Math.min(60, n * { day: 1, week: 7, fortnight: 14 }[d[2]!.toLowerCase()]!)), said: m[0] };
}
