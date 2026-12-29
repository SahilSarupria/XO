import { daysIn } from '@xo/small-print';

/** The first day that is named in what somebody says of a paper: "on 1 March", "yesterday". */
export function dayIn(text: string, today: string): string | undefined {
  const off = /\btoday\b/i.test(text) ? 0 : /\byesterday\b/i.test(text) ? -1 : /\btomorrow\b/i.test(text) ? 1 : undefined;
  if (off !== undefined) return new Date(Date.parse(`${today}T00:00:00Z`) + off * 86_400_000).toISOString().slice(0, 10);
  // told of what was: a day some weeks ago is meant, and not the next one of that name
  return daysIn(`was ${text}`, today)[0]?.day;
}
