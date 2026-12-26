import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CALENDAR_API_HOSTS,
  FolderError,
  calendarSourceReader,
  calendarWindowStart,
  googleCalendarPort,
  graphCalendarPort,
  validCalendarLocation,
  zonedToUtc,
  type CalendarPort,
  type DriveHttp,
} from '../src/index.js';

const http = (pages: [string, unknown][]): DriveHttp & { seen: string[] } => {
  const seen: string[] = [];
  return {
    seen,
    async getJson(url) {
      seen.push(url);
      const hit = pages.find(([k]) => url.includes(k));
      if (hit === undefined) throw new Error(`unexpected ${url}`);
      return hit[1];
    },
    async getBytes() {
      throw new Error('not used');
    },
    async getPublicBytes() {
      throw new Error('not used');
    },
  };
};

describe('calendar source connections (K2)', () => {
  it('validates where a calendar connection reads from', () => {
    const ok = { protocol: 'google_calendar', credentialId: 'cred_1', address: 'a@b.example', calendars: [], since: '2026-11-01' };
    assert.equal(validCalendarLocation(ok), true);
    assert.equal(validCalendarLocation({ ...ok, protocol: 'caldav' }), false);
    assert.equal(validCalendarLocation({ ...ok, address: 'nobody' }), false);
    assert.equal(validCalendarLocation({ ...ok, calendars: ['../../etc'] }), false, 'not a calendar id');
    assert.equal(validCalendarLocation({ ...ok, since: 'soon' }), false);
    assert.deepEqual(CALENDAR_API_HOSTS.google_calendar, ['www.googleapis.com']);
    // a few days' overlap with what is already held, never before the configured start
    assert.equal(calendarWindowStart(ok as never, '2026-12-20T00:00:00.000Z'), '2026-12-17T00:00:00.000Z');
    assert.equal(calendarWindowStart(ok as never, '2026-11-02T00:00:00.000Z'), '2026-11-01T00:00:00.000Z');
  });

  it('reads Microsoft Graph events, a series as one event with its RRULE, times in UTC, following only Graph links', async () => {
    const h = http([
      [
        'skiptoken=2',
        {
          value: [
            {
              id: 'B',
              subject: 'Ad hoc',
              start: { dateTime: '2026-12-10T09:00:00.0000000', timeZone: 'Asia/Kolkata' },
              lastModifiedDateTime: '2026-12-02T00:00:00Z',
              attendees: [],
            },
          ],
          '@odata.nextLink': 'https://evil.example/steal',
        },
      ],
      [
        '/me/calendar/events',
        {
          value: [
            {
              id: 'A',
              subject: 'Month-end close review',
              start: { dateTime: '2026-11-03T05:30:00.0000000', timeZone: 'UTC' },
              end: { dateTime: '2026-11-03T06:00:00.0000000', timeZone: 'UTC' },
              isAllDay: false,
              recurrence: { pattern: { type: 'absoluteMonthly', interval: 1, dayOfMonth: 3 }, range: { type: 'noEnd' } },
              organizer: { emailAddress: { name: 'Acme', address: 'accounts@acme.example' } },
              attendees: [{ emailAddress: { address: 'cfo@acme.example', name: 'CFO' } }],
              bodyPreview: 'Agenda: close',
              lastModifiedDateTime: '2026-12-01T00:00:00Z',
              isCancelled: false,
            },
            { id: 'no-start', subject: 'broken', lastModifiedDateTime: '2026-12-01T00:00:00Z' },
          ],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendar/events?skiptoken=2',
        },
      ],
    ]);
    const r = await graphCalendarPort([], h).list('2026-11-15T00:00:00Z', 100);
    assert.deepEqual(
      r.events.map((e) => [e.id, e.start, e.rrule]),
      [
        ['A', '2026-11-03T05:30:00.000Z', 'FREQ=MONTHLY;BYMONTHDAY=3'],
        ['B', '2026-12-10T03:30:00.000Z', undefined],
      ],
    );
    assert.equal(r.events[0]!.organizer?.email, 'accounts@acme.example');
    assert.match(decodeURIComponent(h.seen[0]!), /lastModifiedDateTime ge 2026-11-15T00:00:00.000Z/);
    assert.equal(h.seen.length, 2, 'a next link off Graph is not followed');
    assert.equal(
      h.seen.every((u) => u.startsWith('https://graph.microsoft.com/')),
      true,
    );
    assert.throws(() => graphCalendarPort(['../x'], h), FolderError);
  });

  it('reads Google Calendar events as series (singleEvents=false), all-day dates, cancelled ones marked', async () => {
    const h = http([
      [
        'pageToken=p2',
        {
          items: [
            {
              id: 'g2',
              summary: 'Holiday',
              start: { date: '2026-12-25' },
              end: { date: '2026-12-26' },
              updated: '2026-12-03T00:00:00Z',
              status: 'cancelled',
            },
          ],
        },
      ],
      [
        '/calendars/primary/events',
        {
          items: [
            {
              id: 'g1',
              summary: 'Sales call',
              start: { dateTime: '2026-12-02T11:30:00+05:30' },
              recurrence: ['EXDATE:20261223T060000Z', 'RRULE:FREQ=WEEKLY;BYDAY=WE'],
              organizer: { email: 'me@acme.example' },
              attendees: [{ email: 'priya@brightlabs.example', displayName: 'Priya' }],
              updated: '2026-12-01T00:00:00Z',
            },
          ],
          nextPageToken: 'p2',
        },
      ],
    ]);
    const r = await googleCalendarPort([], h).list('2026-11-15T00:00:00Z', 100);
    assert.deepEqual(
      r.events.map((e) => [e.id, e.start, e.allDay, e.rrule ?? null, e.cancelled]),
      [
        ['g1', '2026-12-02T06:00:00.000Z', false, 'FREQ=WEEKLY;BYDAY=WE', false],
        ['g2', '2026-12-25T00:00:00.000Z', true, null, true],
      ],
    );
    assert.match(h.seen[0]!, /singleEvents=false/);
    assert.match(h.seen[0]!, /updatedMin=2026-11-15T00%3A00%3A00.000Z/);
  });

  it('a reader gives each event as one .ics item with a stable key, within a window (no removals)', async () => {
    const port: CalendarPort = {
      async list() {
        return {
          events: [
            {
              id: 'evt/1',
              calendar: 'main',
              summary: 'Review: Q4 / plan',
              start: '2026-12-02T06:00:00.000Z',
              allDay: false,
              rrule: 'FREQ=WEEKLY;BYDAY=WE',
              attendees: [{ email: 'a@b.example', name: 'A, B' }],
              updatedAt: '2026-12-01T00:00:00.000Z',
              cancelled: false,
            },
          ],
          truncated: true,
        };
      },
    };
    const reader = calendarSourceReader(port, '2026-11-01T00:00:00.000Z');
    const l = await reader.list();
    assert.equal(l.window, true);
    assert.equal(l.truncated, 'max_files');
    assert.deepEqual(
      l.items.map((i) => [i.key, i.name, i.extension]),
      [['cal/main/evt_1', '2026-12-02 Review  Q4   plan.ics'.replace(/\s+/g, ' '), '.ics']],
    );
    const ics = new TextDecoder().decode(await reader.read(l.items[0]!));
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /\r\nRRULE:FREQ=WEEKLY;BYDAY=WE\r\n/);
    assert.match(ics, /ATTENDEE;CN="A, B":mailto:a@b.example/);
    await assert.rejects(() => calendarSourceReader(port, 'x').read(l.items[0]!), FolderError, 'read before list');
  });

  it('turns a wall-clock time in a named zone into an instant, across a daylight-saving change', () => {
    assert.equal(zonedToUtc('2026-07-01T09:00:00', 'Europe/London'), '2026-07-01T08:00:00.000Z');
    assert.equal(zonedToUtc('2026-12-01T09:00:00', 'Europe/London'), '2026-12-01T09:00:00.000Z');
    assert.equal(zonedToUtc('2026-12-01T09:00:00', 'Asia/Kolkata'), '2026-12-01T03:30:00.000Z');
    assert.equal(zonedToUtc('2026-12-01T09:00:00', 'Not/AZone'), undefined);
  });
});
