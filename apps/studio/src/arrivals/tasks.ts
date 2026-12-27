/**
 * ADR 0138 — the scheduled tasks somebody has in another assistant: in a download, as the files a desktop app keeps, or in a list that was
 * pasted. Told apart by shape: a name, when it runs, and what the assistant was told to do.
 */
export interface TaskFound {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly cron?: string;
  /** When, in words, where there is no cron line. */
  readonly when?: string;
}
type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (o: Rec, keys: readonly string[]): string => {
  for (const k of keys) if (typeof o[k] === 'string' && (o[k] as string).trim() !== '') return (o[k] as string).trim();
  return '';
};
export const CRON = /^(?:[\d*/,-]+\s+){2}[\d*/,?-]+\s+[\d*/,a-z-]+\s+[\d*/,?a-z-]+$/i;
const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
/** "weekly", day 1, "09:00": how a form keeps it. */
function said(o: Rec): string {
  const every = text(o, ['frequency', 'type', 'every', 'interval', 'recurrence', 'repeat']).toLowerCase();
  const time = text(o, ['time', 'at', 'timeOfDay', 'time_of_day']);
  const d = o['dayOfWeek'] ?? o['day_of_week'] ?? o['weekday'] ?? o['day'];
  const day = typeof d === 'number' ? DAYS[d % 7]! : typeof d === 'string' ? d.toLowerCase() : '';
  const at = time !== '' ? ` at ${time}` : '';
  if (/week ?day/.test(every)) return `every weekday${at}`;
  if (/hour/.test(every)) return 'every hour';
  if (/week/.test(every)) return `every ${DAYS.includes(day) ? day : 'week'}${at}`;
  if (/month/.test(every)) return `every month${at}`;
  if (/da(?:y|ily)/.test(every)) return `every day${at}`;
  return '';
}
/** A record as a task, or nothing where it is something else. */
export function taskOf(o: Rec): Omit<TaskFound, 'id'> | undefined {
  const s = o['schedule'] ?? o['trigger'] ?? o['recurrence'];
  const cron = [
    text(o, ['cronExpression', 'cron_expression', 'cron', 'schedule_cron']),
    typeof s === 'string' ? s.trim() : '',
    isRec(s) ? text(s, ['cron', 'cronExpression', 'expression', 'cron_expression']) : '',
  ].find((c) => CRON.test(c));
  const when =
    cron !== undefined
      ? ''
      : typeof s === 'string'
        ? s.trim()
        : isRec(s)
          ? said(s)
          : text(o, ['when', 'runs']) || (o['frequency'] !== undefined ? said(o) : '');
  const prompt = text(o, ['prompt', 'instructions', 'task_prompt', 'initial_message', 'message', 'instruction']);
  const name = text(o, ['name', 'title', 'display_name', 'id', 'taskId', 'task_id']);
  if ((cron === undefined && when === '') || (prompt === '' && name === '')) return undefined;
  return {
    name: (name || prompt).slice(0, 200),
    prompt: prompt.slice(0, 20_000),
    ...(cron !== undefined ? { cron } : {}),
    ...(when !== '' ? { when: when.slice(0, 200) } : {}),
  };
}
/** Every task in what a file holds, however deep the list of them lies. */
export function tasksIn(v: unknown, depth = 0): Omit<TaskFound, 'id'>[] {
  if (depth > 3) return [];
  if (Array.isArray(v)) return v.flatMap((x) => (isRec(x) ? (taskOf(x) !== undefined ? [taskOf(x)!] : tasksIn(x, depth + 1)) : []));
  if (!isRec(v)) return [];
  const own = depth > 0 ? taskOf(v) : undefined;
  if (own !== undefined) return [own];
  return Object.entries(v)
    .filter(
      ([k, x]) =>
        (typeof x === 'object' && x !== null && (depth > 0 || /task|schedul|routine|recurr/i.test(k) || Array.isArray(x))) || depth > 0,
    )
    .flatMap(([, x]) => tasksIn(x, depth + 1));
}
const WHEN =
  /\b(?:every|each|daily|weekly|monthly|hourly|weekdays?|mon(?:day)?s?|tues(?:day)?s?|wed(?:nesday)?s?|thurs(?:day)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?|at\s+\d{1,2})\b/i;
/** A pasted list: "name | when | what", or a paragraph for each that says when. */
export function tasksInText(t: string): Omit<TaskFound, 'id'>[] {
  const plain = t.replace(/^```\w*\n?|\n?```\s*$/gm, '').trim();
  const rows = plain
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.replace(/\*\*|`/g, '').trim()),
    )
    .filter((c) => c.length >= 3 && !/^[-:\s]+$/.test(c[0]!) && !(/^name$/i.test(c[0]!) && /when|schedule|runs/i.test(c[1]!)));
  if (rows.length > 0)
    return rows.map((c) => ({
      name: c[0]!.slice(0, 200),
      prompt: c.slice(2).join(' | '),
      ...(CRON.test(c[1]!) ? { cron: c[1]! } : { when: c[1]!.slice(0, 200) }),
    }));
  return plain
    .split(/\n\s*\n|\n(?=\s*(?:[-*•]|\d+[.)])\s)/)
    .map((p) =>
      p
        .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((p) => p.length > 8 && WHEN.test(p))
    .slice(0, 40)
    .map((p) => {
      const m = /^([^:.]{3,60}):\s+(.{8,})$/.exec(p);
      return { name: (m?.[1] ?? p).slice(0, 120), prompt: m?.[2] ?? p, when: p.slice(0, 200) };
    });
}
