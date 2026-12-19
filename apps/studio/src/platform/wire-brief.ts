/** A9: the caller's daily brief in a workspace: their choice, and today's brief as it would be sent. */
import { arr, bool, num, obj, optStr, str } from './wire';

export interface DailyBriefView {
  readonly preference: {
    readonly on: boolean;
    readonly hour: number;
    readonly timeZone: string;
    readonly todayDone: boolean;
    readonly dueNow: boolean;
    readonly lastSentAt?: string;
  };
  /** Whether this XO sends mail at all. */
  readonly mail: 'on' | 'off';
  /** Whether there is an email address for the caller. */
  readonly address: boolean;
  readonly brief: {
    readonly since: string;
    readonly until: string;
    readonly needsYou: readonly string[];
    readonly xoDid: readonly string[];
    readonly atRisk: readonly string[];
    readonly empty: boolean;
  };
}

const lines = (v: unknown, path: string) => arr(v, path).map((x, i) => str(x, `${path}[${i}]`));

export function parseDailyBrief(v: unknown): DailyBriefView {
  const o = obj(v, 'body');
  const p = obj(o['preference'], 'preference');
  const b = obj(o['brief'], 'brief');
  const lastSentAt = optStr(p['lastSentAt'], 'preference.lastSentAt');
  return {
    preference: {
      on: bool(p['on'], 'preference.on'),
      hour: num(p['hour'], 'preference.hour'),
      timeZone: str(p['timeZone'], 'preference.timeZone'),
      todayDone: bool(p['todayDone'], 'preference.todayDone'),
      dueNow: bool(p['dueNow'], 'preference.dueNow'),
      ...(lastSentAt !== undefined ? { lastSentAt } : {}),
    },
    mail: o['mail'] === 'on' ? 'on' : 'off',
    address: o['address'] === true,
    brief: {
      since: str(b['since'], 'brief.since'),
      until: str(b['until'], 'brief.until'),
      needsYou: lines(b['needsYou'], 'brief.needsYou'),
      xoDid: lines(b['xoDid'], 'brief.xoDid'),
      atRisk: lines(b['atRisk'], 'brief.atRisk'),
      empty: bool(b['empty'], 'brief.empty'),
    },
  };
}
