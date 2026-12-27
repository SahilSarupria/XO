/**
 * ADR 0138 — a scheduled task of another assistant, and what it becomes here: a page written at that time, a figure said at that time, or
 * work on a list with its approval. Each is tried on what the workspace holds before it is offered, and what XO has no means for is said.
 * Nothing is switched on: a person does that, one at a time.
 */
import { readAsk } from '@xo/drafts';
import { scheduleIn, scheduleWords, type Schedule } from '@xo/understanding';
import { askForPicture } from '../ask/pictures.js';
import { question, tellIn } from '../ask/ways.js';
import { beginning, tryPage } from '../drafts/service.js';
import { askForWays, type Where } from '../ways/service.js';
import type { WatchOn } from './service.js';

export const TASKS = 40;
export interface TaskIn {
  readonly name: string;
  /** What the assistant was told to do. */
  readonly prompt: string;
  readonly cron?: string;
  /** When, in words, where there is no cron line. */
  readonly when?: string;
}
export interface TaskBecomes {
  readonly name: string;
  readonly schedule?: Schedule;
  readonly when?: string;
  /** Why the time is not the same here, or not known. */
  readonly whenWhy?: string;
  readonly is: 'page' | 'figure' | 'work' | 'nothing';
  /** What it gives today. */
  readonly line?: string;
  /** What to keep, with one tap. */
  readonly on?: WatchOn;
  /** What to say in the chat for work on a list, whose approval belongs to a person. */
  readonly ask?: string;
  /** A part of it XO leaves out, or all of it. */
  readonly without?: string;
}

const NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** A cron line as a time XO keeps: every hour, day, weekday, week or month. What it cannot be is said, with the nearest there is. */
export function cronTime(cron: string, timezone: string): { readonly schedule?: Schedule; readonly why?: string } {
  const f = cron.trim().toLowerCase().split(/\s+/);
  if (f.length !== 5) return { why: 'its time cannot be read' };
  const [mi, h, dom, mon, dow] = f as [string, string, string, string, string];
  const two = (s: string) => s.padStart(2, '0');
  const days = dow === '*' || dow === '?' ? '*' : dow.replace(/[a-z]{3}/g, (d) => String(NAMES.indexOf(d))).replace(/\b7\b/g, '0');
  if (mon !== '*' || !/^\d{1,2}$/.test(mi))
    return /^\*(?:\/\d+)?$/.test(mi)
      ? { schedule: { every: 'hour', timezone }, why: 'more often than every hour is once an hour here' }
      : { why: 'its time cannot be read' };
  if (/^\*(?:\/1)?$/.test(h)) return { schedule: { every: 'hour', at: `00:${two(mi)}`, timezone } };
  const first = /^(\d{1,2})(?:,|$)/.exec(h)?.[1];
  if (first === undefined) return { schedule: { every: 'hour', timezone }, why: 'every few hours is once an hour here' };
  const at = `${two(first)}:${two(mi)}`;
  const more = h.includes(',') ? { why: `several times a day is once here, at ${at}` } : {};
  if (dom !== '*' && dom !== '?') {
    const d = Number(/^\d{1,2}/.exec(dom)?.[0] ?? '1');
    return {
      schedule: { every: 'month', day: Math.min(28, Math.max(1, d)), at, timezone },
      ...(d > 28 ? { why: `day ${d} is not in every month: day 28 here` } : more),
    };
  }
  if (days === '*') return { schedule: { every: 'day', at, timezone }, ...more };
  if (days === '1-5' || days === '1,2,3,4,5') return { schedule: { every: 'day', working: true, at, timezone }, ...more };
  const one = /^[0-6]$/.test(days) ? Number(days) : undefined;
  if (one !== undefined) return { schedule: { every: 'week', weekday: one, at, timezone }, ...more };
  const start = Number(/[0-6]/.exec(days)?.[0] ?? '1');
  return { schedule: { every: 'week', weekday: start, at, timezone }, why: 'several days a week is one day here' };
}

/** What XO has no means for, by what the words ask it to look at. */
const OUTSIDE: readonly (readonly [RegExp, string])[] = [
  [
    /\b(?:search|browse|check|scan|look)\b.{0,30}\b(?:web|internet|online|google|websites?|news|reddit|twitter|linkedin)\b|\b(?:latest|top|today['’]?s)\s+(?:\w+\s+)?(?:news|headlines)\b|\bweather\b|\bcompetitors?\b/i,
    'it looks things up on the web',
  ],
  [/\b(?:my|our|the)\s+(?:inbox|calendar|e-?mails?)\b|\bunread\b|\bgmail\b|\boutlook\b/i, 'it reads an inbox or a calendar'],
  [/\bslack\b|\bteams\s+channel\b|\bnotion\b|\bjira\b|\bgithub\b|\bpull\s+requests?\b|\brepo(?:sitory)?\b/i, 'it works in another app'],
];
/** The part that says what is wanted: the first sentence, the first two, or all of a short one. Steps for a model after that are not needed. */
function asksIn(prompt: string): string[] {
  const t = prompt
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/^#+\s.*$/gm, ' ')
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*(?:you\s+are\s+[^.\n]+[.\n]|(?:hi|hello)[^.\n]{0,40}[.,\n])/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const s = t.split(/(?<=[.!?])\s+/).filter((x) => x !== '');
  return [
    ...new Set(
      [s[0] ?? '', s.slice(0, 2).join(' '), ...s.slice(1, 6), t.length <= 500 ? t : '']
        .map((x) => x.replace(/[.!]+$/, '').trim())
        .filter((x) => x.length >= 6 && x.length <= 600),
    ),
  ];
}
export async function becomes(c: Where, by: string, tasks: readonly TaskIn[], timezone: string, now = new Date()): Promise<TaskBecomes[]> {
  const out: TaskBecomes[] = [];
  for (const t of tasks) out.push(await one(c, by, t, timezone, now));
  return out;
}
async function one(c: Where, by: string, t: TaskIn, timezone: string, now: Date): Promise<TaskBecomes> {
  const said = t.cron !== undefined ? cronTime(t.cron, timezone) : { schedule: scheduleIn(t.when ?? t.prompt, timezone) };
  const schedule = said.schedule;
  const time = {
    ...(schedule !== undefined ? { schedule, when: scheduleWords(schedule) } : {}),
    ...('why' in said && said.why !== undefined
      ? { whenWhy: said.why }
      : schedule === undefined
        ? { whenWhy: 'it does not say when' }
        : {}),
  };
  const at: Schedule = schedule ?? { every: 'day', at: '09:00', timezone };
  const outside = OUTSIDE.find(([re]) => re.test(t.prompt))?.[1];
  const without = outside !== undefined ? { without: outside } : {};
  for (const a of asksIn(t.prompt)) {
    if (OUTSIDE.some(([re]) => re.test(a))) continue;
    const told = tellIn(a, timezone);
    const ask = told !== undefined ? told.ask : a;
    if (told?.kind !== 'figure') {
      const words = readAsk(ask) !== undefined ? ask : `write ${ask}`;
      const r = readAsk(words);
      // a letter to somebody is no thing to write again every week
      const p = r === undefined || r.what === 'message' || r.what === 'paper' ? undefined : await tryPage(c, words, now);
      if (p !== undefined && p.facts.some((f) => f.from.kind === 'figure' || f.from.kind === 'text'))
        return {
          name: t.name,
          ...time,
          is: 'page',
          line: `${p.title}. ${beginning(p)}`.slice(0, 240),
          on: { kind: 'page', ask: words, schedule: at },
          ...without,
        };
    }
    const pic = (await askForPicture(c, question(ask), undefined, undefined, now)).asked.drawn;
    if (pic !== undefined) {
      const on: WatchOn =
        told?.kind === 'figure'
          ? { kind: 'figure', view: pic.view, than: told.than, n: told.n }
          : { kind: 'regular', view: pic.view, schedule: at };
      return {
        name: t.name,
        ...time,
        is: 'figure',
        line: `${pic.picture.title}. ${pic.picture.says ?? ''}`.trim().slice(0, 240),
        on,
        ...without,
      };
    }
    const ways = await askForWays(c, by, a, { timezone, now });
    if (ways?.want !== undefined && ways.unused.length <= 3) {
      const every =
        schedule !== undefined && ways.want.when.kind === 'now' ? `, ${scheduleWords(schedule).replace(/\s*\([^)]*\)$/, '')}` : '';
      return {
        name: t.name,
        ...time,
        is: 'work',
        line: `${ways.list?.name ?? ''}: ${ways.rows?.count ?? 0} today. ${ways.ways[0]?.title ?? ''}`.trim(),
        ask: `${a}${every}`,
        ...without,
      };
    }
  }
  return { name: t.name, ...time, is: 'nothing', without: outside ?? 'nothing here says what it needs: add the file it works from' };
}
