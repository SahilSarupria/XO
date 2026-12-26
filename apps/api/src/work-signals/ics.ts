/**
 * K2 — reading a calendar event file (`.ics`, RFC 5545): its VEVENTs' title, times, repeat rule, organiser, attendees, description and
 * place, and the event in plain words for reading like any document. Lines are unfolded and values unescaped; a file that is not
 * iCalendar yields no events.
 */

export interface IcsPerson {
  readonly name?: string;
  readonly email?: string;
}

export interface IcsEvent {
  readonly uid: string;
  readonly summary: string;
  /** ISO date-time (UTC) or date (`YYYY-MM-DD`) for an all-day event. */
  readonly start?: string;
  readonly end?: string;
  readonly allDay: boolean;
  readonly rrule?: string;
  readonly organizer?: IcsPerson;
  readonly attendees: readonly IcsPerson[];
  readonly description?: string;
  readonly location?: string;
  /** When the event was last changed (LAST-MODIFIED, else DTSTAMP): the day its words were written. */
  readonly modified?: string;
  readonly cancelled: boolean;
}

const unescape = (v: string) => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function when(params: string, v: string): { at?: string; allDay: boolean } {
  if (/VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(v)) {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
    return m === null ? { allDay: true } : { at: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (m === null) return { allDay: false };
  // a time with no Z is the event's local time; read as UTC, said as such (XO's own calendar files are always UTC)
  return { at: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`, allDay: false };
}

function personOf(params: string, v: string): IcsPerson {
  const cn = /CN="?([^";:]+)"?/i.exec(params)?.[1]?.trim();
  const email = /^mailto:(.+)$/i.exec(v)?.[1]?.trim().toLowerCase();
  return { ...(cn !== undefined && cn !== '' ? { name: cn } : {}), ...(email !== undefined && email.includes('@') ? { email } : {}) };
}

export function parseIcs(text: string): IcsEvent[] {
  const lines = text
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '')
    .split(/\r?\n/);
  const events: IcsEvent[] = [];
  let cur: Record<string, unknown> | undefined;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^BEGIN:VEVENT$/i.test(line)) {
      cur = { attendees: [] as IcsPerson[] };
      continue;
    }
    if (/^END:VEVENT$/i.test(line)) {
      if (cur !== undefined) {
        const start = cur['start'] as { at?: string; allDay: boolean } | undefined;
        const end = cur['end'] as { at?: string } | undefined;
        events.push({
          uid: String(cur['uid'] ?? ''),
          summary: String(cur['summary'] ?? ''),
          ...(start?.at !== undefined ? { start: start.at } : {}),
          ...(end?.at !== undefined ? { end: end.at } : {}),
          allDay: start?.allDay === true,
          ...(typeof cur['rrule'] === 'string' ? { rrule: cur['rrule'] } : {}),
          ...(cur['organizer'] !== undefined ? { organizer: cur['organizer'] as IcsPerson } : {}),
          attendees: cur['attendees'] as IcsPerson[],
          ...(typeof cur['description'] === 'string' ? { description: cur['description'] } : {}),
          ...(typeof cur['location'] === 'string' ? { location: cur['location'] } : {}),
          ...(typeof (cur['modified'] ?? cur['stamp']) === 'string' ? { modified: (cur['modified'] ?? cur['stamp']) as string } : {}),
          cancelled: String(cur['status'] ?? '').toUpperCase() === 'CANCELLED',
        });
      }
      cur = undefined;
      continue;
    }
    if (cur === undefined) continue;
    const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (colon <= 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [name, ...rest] = head.split(';');
    const params = rest.join(';');
    switch ((name ?? '').toUpperCase()) {
      case 'UID':
        cur['uid'] = unescape(value);
        break;
      case 'SUMMARY':
        cur['summary'] = unescape(value);
        break;
      case 'DTSTART':
        cur['start'] = when(params, value);
        break;
      case 'DTEND':
        cur['end'] = when(params, value);
        break;
      case 'RRULE':
        cur['rrule'] = value.trim();
        break;
      case 'LAST-MODIFIED':
      case 'DTSTAMP': {
        const t = when('', value.trim()).at;
        if (t !== undefined && t.length > 10) cur[name!.toUpperCase() === 'DTSTAMP' ? 'stamp' : 'modified'] = t;
        break;
      }
      case 'ORGANIZER':
        cur['organizer'] = personOf(params, value);
        break;
      case 'ATTENDEE':
        (cur['attendees'] as IcsPerson[]).push(personOf(params, value));
        break;
      case 'DESCRIPTION':
        cur['description'] = unescape(value);
        break;
      case 'LOCATION':
        cur['location'] = unescape(value);
        break;
      case 'STATUS':
        cur['status'] = value.trim();
        break;
    }
  }
  return events;
}

const DAY: Readonly<Record<string, string>> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
};
const ORD: Readonly<Record<string, string>> = { '1': 'first', '2': 'second', '3': 'third', '4': 'fourth', '-1': 'last' };
const UNIT: Readonly<Record<string, [string, string]>> = {
  DAILY: ['day', 'days'],
  WEEKLY: ['week', 'weeks'],
  MONTHLY: ['month', 'months'],
  YEARLY: ['year', 'years'],
};

/** An RRULE in plain words ("every week on Monday", "every month on day 5", "every 2 weeks on Tuesday and Thursday"). */
export function rruleInWords(rrule: string): string | undefined {
  const p = Object.fromEntries(
    rrule
      .split(';')
      .map((x) => x.split('=') as [string, string])
      .filter((x) => x.length === 2)
      .map(([k, v]) => [k.toUpperCase(), v]),
  );
  const unit = UNIT[p['FREQ'] ?? ''];
  if (unit === undefined) return undefined;
  const n = Number(p['INTERVAL'] ?? '1');
  let s = n > 1 ? `every ${n} ${unit[1]}` : `every ${unit[0]}`;
  if (p['BYDAY'] !== undefined) {
    const days = p['BYDAY'].split(',').map((d) => {
      const m = /^([+-]?\d)?([A-Z]{2})$/.exec(d);
      if (m === null) return d;
      const day = DAY[m[2]!] ?? m[2]!;
      return m[1] !== undefined ? `the ${ORD[m[1].replace('+', '')] ?? m[1]} ${day}` : day;
    });
    s += ` on ${days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : days[0]}`;
  } else if (p['BYMONTHDAY'] !== undefined) s += ` on day ${p['BYMONTHDAY']}`;
  if (p['COUNT'] !== undefined) s += `, ${p['COUNT']} times`;
  if (p['UNTIL'] !== undefined) s += `, until ${p['UNTIL'].slice(0, 4)}-${p['UNTIL'].slice(4, 6)}-${p['UNTIL'].slice(6, 8)}`;
  return s;
}

const who = (p: IcsPerson) => (p.name !== undefined && p.email !== undefined ? `${p.name} <${p.email}>` : (p.name ?? p.email ?? ''));

/** A calendar file in plain words, one paragraph an event, for reading like any document. */
export function icsToText(text: string): string {
  return parseIcs(text)
    .map((e) =>
      [
        `Event: ${e.summary || 'no title'}${e.cancelled ? ' (cancelled)' : ''}.`,
        e.start !== undefined
          ? `When: ${e.allDay ? e.start : e.start.replace('T', ' ').replace(/:\d\d\.\d{3}Z$/, ' UTC')}${e.end !== undefined && !e.allDay ? ` to ${e.end.slice(11, 16)} UTC` : ''}.`
          : '',
        e.rrule !== undefined ? `Repeats: ${rruleInWords(e.rrule) ?? e.rrule}.` : '',
        e.organizer !== undefined ? `Organiser: ${who(e.organizer)}.` : '',
        e.attendees.length > 0 ? `Invited: ${e.attendees.map(who).join(', ')}.` : '',
        e.location !== undefined ? `Where: ${e.location}.` : '',
        e.description !== undefined ? `\n${e.description}` : '',
      ]
        .filter((x) => x !== '')
        .join('\n'),
    )
    .join('\n\n');
}
