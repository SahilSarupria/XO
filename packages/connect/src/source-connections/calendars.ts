/**
 * K2 — a calendar as a source connection. Each event becomes one `.ics` item (an iCalendar VEVENT: what it is called, when, how it
 * repeats, who organises it and who is invited, its description and place), so recurring work, the people it involves and the dates
 * in it can be read like any other document. XO reads; it never accepts, declines, creates, moves or deletes an event.
 *
 * A calendar is read as a window, like a mailbox: the events changed since a date (series masters with their repeat rule, and single
 * events), oldest first, so a large calendar is walked forward from the newest change already held.
 *
 * Two ways in, one shape: Microsoft Graph (Microsoft 365, Outlook.com) and the Google Calendar API, over the same authorised-HTTP
 * port the cloud drives and mailboxes use, with the `calendar.read` sign-in. Graph is asked for times in UTC (`Prefer:
 * outlook.timezone="UTC"`, sent by the connection); an answer in another zone is converted when the zone is an IANA one.
 */
import {
  DEFAULT_FOLDER_LIMITS,
  FolderError,
  fileSkipReason,
  type FolderItem,
  type FolderLimits,
  type FolderListing,
  type FolderSkipReason,
  type SourceReader,
} from './folder-reader.js';
import type { DriveHttp } from './cloud-drives.js';

export type CalendarProtocol = 'microsoft_graph' | 'google_calendar';
export const CALENDAR_PROTOCOLS: readonly CalendarProtocol[] = ['microsoft_graph', 'google_calendar'];

/** Where a calendar connection reads from. */
export interface CalendarLocation {
  readonly protocol: CalendarProtocol;
  readonly credentialId: string;
  /** The account's address, as its owner knows it. */
  readonly address: string;
  /** Calendar ids. Empty means the person's main calendar. */
  readonly calendars: readonly string[];
  /** Nothing changed before this date is read (ISO date). */
  readonly since: string;
}

/** One event as a calendar API returns it, in the shape XO keeps. */
export interface CalendarEvent {
  readonly id: string;
  readonly calendar: string;
  readonly summary: string;
  readonly start: string;
  readonly end?: string;
  readonly allDay: boolean;
  /** RFC 5545 RRULE value, without the `RRULE:` prefix. */
  readonly rrule?: string;
  readonly organizer?: { readonly name?: string; readonly email?: string };
  readonly attendees: readonly { readonly name?: string; readonly email?: string }[];
  readonly description?: string;
  readonly location?: string;
  readonly updatedAt: string;
  readonly cancelled: boolean;
}

export interface CalendarPort {
  /** The OLDEST `max` events changed on or after `since`, oldest first, `truncated` when there were more. */
  list(since: string, max: number): Promise<{ events: readonly CalendarEvent[]; truncated: boolean }>;
}

export const CALENDAR_LIMITS = Object.freeze({ maxEventsPerSync: 1000, maxDescriptionChars: 8000 });
export const CALENDAR_OVERLAP_DAYS = 3;
/** Hosts each API lives on: the egress allowlist for a calendar connection is exactly this. */
export const CALENDAR_API_HOSTS: Readonly<Record<CalendarProtocol, readonly string[]>> = {
  microsoft_graph: ['graph.microsoft.com'],
  google_calendar: ['www.googleapis.com'],
};

const CALENDAR_ID_CHARS = /^[A-Za-z0-9=_+/.@#-]{1,512}$/;
/** A calendar id as Graph (base64-like) and Google (an address-like id) give them; never a path. */
const validCalendarId = (c: string): boolean => CALENDAR_ID_CHARS.test(c) && !c.includes('..') && !c.startsWith('/');

export function validCalendarLocation(m: unknown): m is CalendarLocation {
  if (typeof m !== 'object' || m === null) return false;
  const x = m as Record<string, unknown>;
  const calendars = x['calendars'];
  return (
    CALENDAR_PROTOCOLS.includes(x['protocol'] as CalendarProtocol) &&
    typeof x['credentialId'] === 'string' &&
    typeof x['address'] === 'string' &&
    /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(x['address']) &&
    typeof x['since'] === 'string' &&
    !Number.isNaN(Date.parse(x['since'])) &&
    Array.isArray(calendars) &&
    calendars.length <= 20 &&
    calendars.every((c) => typeof c === 'string' && validCalendarId(c))
  );
}

/** Where the next sync starts: the configured date, or a few days before the newest change already held, whichever is later. */
export function calendarWindowStart(c: CalendarLocation, newestHeld: string | undefined): string {
  const since = new Date(c.since).toISOString();
  if (newestHeld === undefined) return since;
  const back = new Date(Date.parse(newestHeld) - CALENDAR_OVERLAP_DAYS * 86_400_000).toISOString();
  return back > since ? back : since;
}

// ------------------------------------------------------------------------------------------------------------ iCalendar (RFC 5545)

const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Folds a content line at 75 octets (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let start = 0;
  let first = true;
  while (start < bytes.length) {
    let end = Math.min(bytes.length, start + (first ? 75 : 74));
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--; // never split a UTF-8 sequence
    out.push((first ? '' : ' ') + bytes.subarray(start, end).toString('utf8'));
    start = end;
    first = false;
  }
  return out.join('\r\n');
}
const stamp = (iso: string): string =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
const person = (p: { name?: string; email?: string }) =>
  `${p.name !== undefined && p.name !== '' ? `;CN="${p.name.replace(/"/g, "'")}"` : ''}:mailto:${p.email ?? 'unknown@invalid'}`;

/** One event as an iCalendar file. */
export function eventToIcs(e: CalendarEvent): Uint8Array {
  const when = (prop: string, v: string) => (e.allDay ? `${prop};VALUE=DATE:${v.slice(0, 10).replace(/-/g, '')}` : `${prop}:${stamp(v)}`);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//XO//calendar source//EN',
    'BEGIN:VEVENT',
    `UID:${esc(e.id)}`,
    `DTSTAMP:${stamp(e.updatedAt)}`,
    `LAST-MODIFIED:${stamp(e.updatedAt)}`,
    when('DTSTART', e.start),
    ...(e.end !== undefined ? [when('DTEND', e.end)] : []),
    ...(e.rrule !== undefined ? [`RRULE:${e.rrule}`] : []),
    `SUMMARY:${esc(e.summary)}`,
    ...(e.organizer !== undefined && e.organizer.email !== undefined ? [`ORGANIZER${person(e.organizer)}`] : []),
    ...e.attendees.filter((a) => a.email !== undefined).map((a) => `ATTENDEE${person(a)}`),
    ...(e.location !== undefined && e.location !== '' ? [`LOCATION:${esc(e.location)}`] : []),
    ...(e.description !== undefined && e.description !== ''
      ? [`DESCRIPTION:${esc(e.description.slice(0, CALENDAR_LIMITS.maxDescriptionChars))}`]
      : []),
    `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return new TextEncoder().encode(`${lines.map(fold).join('\r\n')}\r\n`);
}

const nameFor = (e: CalendarEvent): string => {
  const s =
    e.summary
      .replace(/[\u0000-\u001f/\\:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'No title';
  return `${e.start.slice(0, 10)} ${s}.ics`.replace(/^\.+/, '');
};
const ICS = new Set(['.ics']);

/** A calendar port as a source reader: each event one `.ics` item, keyed by the calendar's own id (stable across syncs). */
export function calendarSourceReader(port: CalendarPort, since: string, limits: FolderLimits = DEFAULT_FOLDER_LIMITS): SourceReader {
  const byKey = new Map<string, CalendarEvent>();
  return {
    async list(): Promise<FolderListing> {
      let listed;
      try {
        listed = await port.list(since, CALENDAR_LIMITS.maxEventsPerSync);
      } catch (e) {
        if (e instanceof FolderError) throw e;
        throw asFolderError(e, 'the calendar could not be listed');
      }
      const items: FolderItem[] = [];
      const skipped: Partial<Record<FolderSkipReason, number>> = {};
      for (const ev of listed.events) {
        const name = nameFor(ev);
        const bytes = eventToIcs(ev);
        const why = fileSkipReason(name, bytes.length, ICS, limits);
        if (why !== undefined) {
          skipped[why] = (skipped[why] ?? 0) + 1;
          continue;
        }
        const key = `cal/${ev.calendar.replace(/[\\\u0000/]/g, '_')}/${ev.id.replace(/[\\\u0000/]/g, '_')}`;
        byKey.set(key, ev);
        items.push({ key, name, extension: '.ics', sizeBytes: bytes.length, modifiedAt: ev.updatedAt, ref: ev.id });
      }
      return { items, skipped, window: true, ...(listed.truncated ? { truncated: 'max_files' as const } : {}) };
    },
    async read(item) {
      const ev = byKey.get(item.key);
      if (ev === undefined) throw new FolderError('item_missing', 'list the calendar before reading it');
      return eventToIcs(ev);
    },
  };
}

function asFolderError(e: unknown, what: string): FolderError {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  const msg = e instanceof Error ? e.message : String(e);
  if (code === 'DENIED' && /sign-in|credential|token|refused/i.test(msg)) return new FolderError('credential_unusable', `${what}: ${msg}`);
  return new FolderError('remote_unavailable', `${what}: ${msg}`);
}

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// ------------------------------------------------------------------------------------------------------------ Microsoft Graph

const GRAPH = 'https://graph.microsoft.com/v1.0';
const DAY_CODE: Readonly<Record<string, string>> = {
  sunday: 'SU',
  monday: 'MO',
  tuesday: 'TU',
  wednesday: 'WE',
  thursday: 'TH',
  friday: 'FR',
  saturday: 'SA',
};
const INDEX: Readonly<Record<string, number>> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 };

/** A Graph `patternedRecurrence` as an RRULE value (RFC 5545), or undefined when it is not one XO can state. */
export function graphRecurrenceToRrule(rec: unknown): string | undefined {
  const p = obj(obj(rec)['pattern']);
  const r = obj(obj(rec)['range']);
  const type = str(p['type']);
  const interval = typeof p['interval'] === 'number' && p['interval'] > 0 ? p['interval'] : 1;
  const days = arr(p['daysOfWeek'])
    .map((d) => DAY_CODE[String(d).toLowerCase()])
    .filter((d): d is string => d !== undefined);
  const idx = INDEX[String(p['index'] ?? 'first').toLowerCase()] ?? 1;
  const parts: string[] = [];
  switch (type) {
    case 'daily':
      parts.push('FREQ=DAILY');
      break;
    case 'weekly':
      parts.push('FREQ=WEEKLY');
      if (days.length > 0) parts.push(`BYDAY=${days.join(',')}`);
      break;
    case 'absoluteMonthly':
      parts.push('FREQ=MONTHLY');
      if (typeof p['dayOfMonth'] === 'number') parts.push(`BYMONTHDAY=${p['dayOfMonth']}`);
      break;
    case 'relativeMonthly':
      parts.push('FREQ=MONTHLY');
      if (days.length > 0) parts.push(`BYDAY=${days.map((d) => `${idx}${d}`).join(',')}`);
      break;
    case 'absoluteYearly':
      parts.push('FREQ=YEARLY');
      if (typeof p['month'] === 'number') parts.push(`BYMONTH=${p['month']}`);
      if (typeof p['dayOfMonth'] === 'number') parts.push(`BYMONTHDAY=${p['dayOfMonth']}`);
      break;
    case 'relativeYearly':
      parts.push('FREQ=YEARLY');
      if (typeof p['month'] === 'number') parts.push(`BYMONTH=${p['month']}`);
      if (days.length > 0) parts.push(`BYDAY=${days.map((d) => `${idx}${d}`).join(',')}`);
      break;
    default:
      return undefined;
  }
  if (interval !== 1) parts.splice(1, 0, `INTERVAL=${interval}`);
  if (str(r['type']) === 'endDate' && str(r['endDate']) !== undefined) parts.push(`UNTIL=${str(r['endDate'])!.replace(/-/g, '')}`);
  if (str(r['type']) === 'numbered' && typeof r['numberOfOccurrences'] === 'number') parts.push(`COUNT=${r['numberOfOccurrences']}`);
  return parts.join(';');
}

/** A wall-clock date-time in an IANA time zone as an instant; undefined when the zone is not one the runtime knows. */
export function zonedToUtc(local: string, zone: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(local);
  if (m === null) return undefined;
  const asUtc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0));
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return undefined;
  }
  // the zone's offset at that moment: format the UTC reading in the zone and compare
  const parts = Object.fromEntries(fmt.formatToParts(new Date(asUtc)).map((p) => [p.type, p.value]));
  const shown = Date.UTC(+parts['year']!, +parts['month']! - 1, +parts['day']!, +parts['hour']!, +parts['minute']!, +parts['second']!);
  return new Date(asUtc - (shown - asUtc)).toISOString();
}

const graphTime = (t: unknown): string | undefined => {
  const dt = str(obj(t)['dateTime']);
  if (dt === undefined) return undefined;
  if (/[zZ]$|[+-]\d\d:\d\d$/.test(dt)) return new Date(dt).toISOString();
  // asked for in UTC (the Prefer header the connection sends); otherwise the event's own zone, when it is an IANA one
  const tz = str(obj(t)['timeZone']) ?? 'UTC';
  if (/^(UTC|Etc\/UTC|tzone:\/\/Microsoft\/Utc)$/i.test(tz)) return new Date(`${dt.slice(0, 19)}Z`).toISOString();
  return zonedToUtc(dt, tz) ?? new Date(`${dt.slice(0, 19)}Z`).toISOString();
};

/** Microsoft 365 and Outlook.com through Graph (`Calendars.Read`). Calendars are ids; empty means the main calendar. */
export function graphCalendarPort(calendars: readonly string[], http: DriveHttp): CalendarPort {
  const wanted = calendars.length > 0 ? calendars : [''];
  for (const c of wanted) if (c !== '' && !validCalendarId(c)) throw new FolderError('root_invalid', 'that is not a calendar');
  return {
    async list(since, max) {
      const out: CalendarEvent[] = [];
      let truncated = false;
      for (const cal of wanted) {
        const base = cal === '' ? `${GRAPH}/me/calendar/events` : `${GRAPH}/me/calendars/${encodeURIComponent(cal)}/events`;
        let url: string | undefined =
          `${base}?$select=id,subject,start,end,isAllDay,recurrence,organizer,attendees,bodyPreview,location,lastModifiedDateTime,isCancelled,type` +
          `&$filter=${encodeURIComponent(`lastModifiedDateTime ge ${new Date(since).toISOString()}`)}&$orderby=${encodeURIComponent('lastModifiedDateTime asc')}&$top=100`;
        while (url !== undefined) {
          const page = obj(await http.getJson(url));
          for (const raw of arr(page['value'])) {
            const e = obj(raw);
            const id = str(e['id']);
            const start = graphTime(e['start']);
            const updated = str(e['lastModifiedDateTime']);
            if (id === undefined || start === undefined || updated === undefined) continue;
            const org = obj(obj(e['organizer'])['emailAddress']);
            const rrule = e['recurrence'] !== null && e['recurrence'] !== undefined ? graphRecurrenceToRrule(e['recurrence']) : undefined;
            const end = graphTime(e['end']);
            const location = str(obj(e['location'])['displayName']);
            const description = str(e['bodyPreview']);
            out.push({
              id,
              calendar: cal === '' ? 'main' : cal,
              summary: str(e['subject']) ?? '',
              start,
              ...(end !== undefined ? { end } : {}),
              allDay: e['isAllDay'] === true,
              ...(rrule !== undefined ? { rrule } : {}),
              ...(str(org['address']) !== undefined
                ? { organizer: { email: str(org['address'])!, ...(str(org['name']) !== undefined ? { name: str(org['name'])! } : {}) } }
                : {}),
              attendees: arr(e['attendees']).map((a) => {
                const ea = obj(obj(a)['emailAddress']);
                return {
                  ...(str(ea['address']) !== undefined ? { email: str(ea['address'])! } : {}),
                  ...(str(ea['name']) !== undefined ? { name: str(ea['name'])! } : {}),
                };
              }),
              ...(description !== undefined ? { description } : {}),
              ...(location !== undefined ? { location } : {}),
              updatedAt: new Date(updated).toISOString(),
              cancelled: e['isCancelled'] === true,
            });
          }
          const next = str(page['@odata.nextLink']);
          if (out.length >= max && next !== undefined) {
            truncated = true;
            break;
          }
          url = next !== undefined && next.startsWith(`${GRAPH}/`) ? next : undefined;
        }
      }
      out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      return { events: out.slice(0, max), truncated: truncated || out.length > max };
    },
  };
}

// ------------------------------------------------------------------------------------------------------- Google Calendar API

const GCAL = 'https://www.googleapis.com/calendar/v3';

const googleTime = (t: unknown): { at: string; allDay: boolean } | undefined => {
  const o = obj(t);
  const dt = str(o['dateTime']);
  if (dt !== undefined) return { at: new Date(dt).toISOString(), allDay: false };
  const d = str(o['date']);
  return d !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(d) ? { at: `${d}T00:00:00.000Z`, allDay: true } : undefined;
};

/** Google Calendar through its API (`calendar.events.readonly`). Calendars are ids; empty means `primary`. */
export function googleCalendarPort(calendars: readonly string[], http: DriveHttp): CalendarPort {
  const wanted = calendars.length > 0 ? calendars : ['primary'];
  for (const c of wanted) if (!validCalendarId(c)) throw new FolderError('root_invalid', 'that is not a calendar');
  return {
    async list(since, max) {
      const out: CalendarEvent[] = [];
      let truncated = false;
      for (const cal of wanted) {
        let pageToken: string | undefined;
        do {
          // singleEvents=false: a repeating event is one series with its RRULE, not each of its occurrences
          const url =
            `${GCAL}/calendars/${encodeURIComponent(cal)}/events?singleEvents=false&showDeleted=true&maxResults=250` +
            `&updatedMin=${encodeURIComponent(new Date(since).toISOString())}` +
            (pageToken !== undefined ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
          const page = obj(await http.getJson(url));
          for (const raw of arr(page['items'])) {
            const e = obj(raw);
            const id = str(e['id']);
            const start = googleTime(e['start']);
            const updated = str(e['updated']);
            if (id === undefined || start === undefined || updated === undefined) continue;
            const end = googleTime(e['end']);
            const rrule = arr(e['recurrence'])
              .map((x) => String(x))
              .find((x) => x.startsWith('RRULE:'))
              ?.slice('RRULE:'.length);
            const org = obj(e['organizer']);
            const description = str(e['description']);
            const location = str(e['location']);
            out.push({
              id,
              calendar: cal,
              summary: str(e['summary']) ?? '',
              start: start.at,
              ...(end !== undefined ? { end: end.at } : {}),
              allDay: start.allDay,
              ...(rrule !== undefined ? { rrule } : {}),
              ...(str(org['email']) !== undefined
                ? {
                    organizer: {
                      email: str(org['email'])!,
                      ...(str(org['displayName']) !== undefined ? { name: str(org['displayName'])! } : {}),
                    },
                  }
                : {}),
              attendees: arr(e['attendees']).map((a) => {
                const x = obj(a);
                return {
                  ...(str(x['email']) !== undefined ? { email: str(x['email'])! } : {}),
                  ...(str(x['displayName']) !== undefined ? { name: str(x['displayName'])! } : {}),
                };
              }),
              ...(description !== undefined ? { description } : {}),
              ...(location !== undefined ? { location } : {}),
              updatedAt: new Date(updated).toISOString(),
              cancelled: str(e['status']) === 'cancelled',
            });
          }
          pageToken = str(page['nextPageToken']);
          if (out.length >= max * 2 && pageToken !== undefined) {
            truncated = true;
            pageToken = undefined;
          }
        } while (pageToken !== undefined);
      }
      out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      return { events: out.slice(0, max), truncated: truncated || out.length > max };
    },
  };
}
