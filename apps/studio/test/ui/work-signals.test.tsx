import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { FakeSources } from '../fakeSources';
import { openScreen, workspaceReady, openCreated } from './nav';
import { parseWorkSignals } from '../../src/platform/wire-work-signals';
import { parseCalendarAccounts, parseConnectionOptions } from '../../src/platform/wire-sources';
import { SUPPORTED_UPLOAD_EXTENSIONS } from '../../src/platform/client';
import { readFileSync } from 'node:fs';
import { SessionProvider } from '../../src/ui/session';
import { WorkSignalsPanel } from '../../src/ui/WorkSignals';
import { join } from 'node:path';

async function open(sources: FakeSources, api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={sources.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Renewals Desk');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Renewals Desk');
  await openScreen(user, 'Connect');
  await screen.findByRole('heading', { level: 2, name: 'Sources' });
  return user;
}
const setup = () => {
  const api = new FakeXo();
  return { api, sources: new FakeSources(api.fetch) };
};

describe('K2: a calendar as a read-only source, and what mail and calendars show', () => {
  it('connects a Google calendar with a read-only sign-in; Outlook is not offered where it is not set up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { api, sources } = setup();
      const user = await open(sources, api);
      await user.click(screen.getByRole('button', { name: 'Connect a calendar' }));
      expect(screen.getByRole('heading', { name: 'Connect a calendar' })).toBeInTheDocument();
      expect(screen.getByText(/never adds, changes, accepts or declines anything in the calendar/)).toBeInTheDocument();
      await user.type(screen.getByLabelText('Email address of the calendar'), 'ops@acme.example');
      // one calendar is set up here: no choice to make, and Outlook is not offered
      expect(screen.queryByRole('radio', { name: /Outlook/ })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Sign in to Google Calendar' }));
      const link = await screen.findByRole('link', { name: 'Open Google to allow read-only access to the calendar' });
      expect(link).toHaveAttribute('href', expect.stringContaining('accounts.google.com'));
      expect(sources.calls.find((c) => c.path.endsWith('/credentials/oauth'))?.body).toEqual({
        provider: 'google',
        capabilities: ['calendar.read'],
      });
      // a sign-in that can read files is not one that can read a calendar
      sources.consentCompletes('google');
      sources.calendarConsentCompletes('google');
      await vi.advanceTimersByTimeAsync(4000);
      await user.click(await screen.findByRole('button', { name: 'Use ops@acme.example' }));
      await user.clear(screen.getByLabelText('Read events changed from'));
      await user.type(screen.getByLabelText('Read events changed from'), '2026-10-01');
      await user.click(screen.getByRole('button', { name: 'Connect this calendar' }));
      expect(await screen.findByRole('heading', { name: 'ops@acme.example' })).toBeInTheDocument();
      expect(screen.getByText(/Calendar · 1 event · read-only/)).toBeInTheDocument();
      expect(screen.getByText(/Google Calendar, ops@acme\.example: the main calendar, events changed from/)).toBeInTheDocument();
      expect(sources.calls.find((c) => c.method === 'POST' && c.path.endsWith('/source-connections'))?.body).toEqual({
        kind: 'calendar',
        calendar: {
          protocol: 'google_calendar',
          credentialId: sources.accounts[1]!['credentialId'],
          address: 'ops@acme.example',
          calendars: [],
          since: '2026-10-01',
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads mail and calendars on request, shows each proposal with its quote, and a person confirms or dismisses', async () => {
    const { api, sources } = setup();
    const user = await open(sources, api);
    const panel = screen.getByRole('region', { name: 'What your mail and calendars show' });
    expect(within(panel).getByText('Nothing has been read yet.')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Read mail and calendars' }));
    expect(await within(panel).findByText(/Read 6 messages and 2 calendar events from/)).toBeInTheDocument();
    expect(within(panel).getByText(/The team’s own mail is acme\.example\./)).toBeInTheDocument();
    const scan = sources.calls.find((c) => c.path.endsWith('/work-signals/scan'))!;
    expect(Object.keys(scan.body!).sort()).toEqual(['from', 'to']);

    for (const h of ['Work that repeats', 'Deadlines', 'What the team promised', 'Who the work is with'])
      expect(within(panel).getByRole('heading', { level: 4, name: h })).toBeInTheDocument();
    expect(within(panel).getByRole('tab', { name: /Waiting for you/ })).toHaveAttribute('aria-selected', 'true');
    // each one says where it came from, in the writer's own words
    const deadline = within(panel)
      .getByText(/^Due 2026-12-15:/)
      .closest('li')!;
    expect(within(deadline).getByText('Please send the signed agreement by 15 December 2026.').tagName).toBe('BLOCKQUOTE');
    expect(within(deadline).getByText(/agreement\.eml/)).toBeInTheDocument();

    await user.click(within(deadline).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(within(panel).queryByText(/^Due 2026-12-15:/)).toBeNull());
    const party = within(panel)
      .getByText(/^brightlabs\.example is an organisation/)
      .closest('li')!;
    await user.click(within(party).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(within(panel).queryByText(/^brightlabs\.example is an organisation/)).toBeNull());
    expect(sources.calls.filter((c) => c.path.endsWith('/decision')).map((c) => [c.path.split('/').at(-2), c.body])).toEqual([
      ['sig_dl1', { decision: 'accept' }],
      ['sig_pt1', { decision: 'dismiss' }],
    ]);

    await user.click(within(panel).getByRole('tab', { name: /Confirmed/ }));
    const confirmed = within(panel)
      .getByText(/^Due 2026-12-15:/)
      .closest('li')!;
    expect(within(confirmed).getByText(/Confirmed .* by sally\./)).toBeInTheDocument();
    await user.click(within(confirmed).getByRole('button', { name: 'Decide again' }));
    await waitFor(() => expect(within(panel).getByText('Nothing confirmed yet.')).toBeInTheDocument());

    // a second read keeps every decision already made
    await user.click(within(panel).getByText('Read them again'));
    await user.click(within(panel).getByRole('button', { name: 'Read mail and calendars' }));
    await user.click(await within(panel).findByRole('tab', { name: /Dismissed/ }));
    expect(within(panel).getByText(/^brightlabs\.example is an organisation/)).toBeInTheDocument();
  });

  it('the team’s own addresses are checked before reading', async () => {
    const { api, sources } = setup();
    const user = await open(sources, api);
    const panel = screen.getByRole('region', { name: 'What your mail and calendars show' });
    await user.type(within(panel).getByLabelText(/The team’s own addresses/), 'not-an-address');
    expect(within(panel).getByText('Each one is an email address.')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Read mail and calendars' })).toBeDisabled();
    await user.clear(within(panel).getByLabelText(/The team’s own addresses/));
    await user.type(within(panel).getByLabelText(/The team’s own addresses/), 'accounts@acme.example, ops@acme.example');
    await user.click(within(panel).getByRole('button', { name: 'Read mail and calendars' }));
    await within(panel).findByText(/Read 6 messages/);
    expect(sources.calls.find((c) => c.path.endsWith('/work-signals/scan'))!.body!['ownAddresses']).toEqual([
      'accounts@acme.example',
      'ops@acme.example',
    ]);
  });

  it('a viewer sees what was found, with its quotes, but cannot read again or decide', async () => {
    const { api, sources } = setup();
    sources.scanned = {
      scannedAt: '2026-12-26T10:00:00.000Z',
      window: { from: '2026-11-25', to: '2026-12-26' },
      read: { messages: 6, events: 2, skipped: 1 },
    };
    sources.signals = sources.found.map((f) => ({ ...f, status: 'proposed', firstSeen: '2026-12-26T10:00:00.000Z' }));
    render(
      <SessionProvider apiKey={api.validKey} fetchImpl={sources.fetch} onSignOut={() => undefined}>
        <WorkSignalsPanel ws="w1" role="viewer" />
      </SessionProvider>,
    );
    const panel = await screen.findByRole('region', { name: 'What your mail and calendars show' });
    expect(within(panel).getByText(/1 file could not be read/)).toBeInTheDocument();
    expect(within(panel).getByText('We will send the revised quote by Friday.')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Read mail and calendars' })).toBeNull();
    expect(
      within(panel).getByText(/Viewer access does not include reading mail and calendars or confirming what they show/),
    ).toBeInTheDocument();
  });

  it('hides itself on a server without it', async () => {
    const { api, sources } = setup();
    sources.signalsAbsent = true;
    await open(sources, api);
    expect(screen.queryByRole('region', { name: 'What your mail and calendars show' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('K2: reading what the server says', () => {
  it('parses proposals, and refuses a kind it does not know', () => {
    const v = parseWorkSignals({
      ownDomains: ['acme.example'],
      signals: [
        {
          signalId: 's1',
          kind: 'recurring',
          statement: 'x',
          details: { every: 'every week on Monday', what: 'Review' },
          evidence: [{ sourceId: 'src_1', filename: 'a.ics', quote: 'RRULE:FREQ=WEEKLY' }],
          status: 'proposed',
          firstSeen: '2026-12-26T00:00:00Z',
        },
      ],
    });
    expect(v.signals[0]!.every).toBe('every week on Monday');
    expect(() => parseWorkSignals({ signals: [{ ...v.signals[0], kind: 'gossip', details: {} }] })).toThrow();
  });

  it('a calendar sign-in is told apart from a mail or file sign-in; an older server offers no calendars', () => {
    expect(
      parseCalendarAccounts({
        credentials: [
          { credentialId: 'c1', provider: 'google', capabilities: ['files.read'], state: 'active' },
          { credentialId: 'c2', provider: 'google', capabilities: ['calendar.read'], state: 'active', accountLabel: 'ops@acme.example' },
          { credentialId: 'c3', provider: 'microsoft', capabilities: ['mail.read', 'calendar.read'], state: 'active' },
        ],
      }).map((a) => [a.credentialId, a.protocol]),
    ).toEqual([
      ['c2', 'google_calendar'],
      ['c3', 'microsoft_graph'],
    ]);
    expect(parseConnectionOptions({ localFolder: { available: false }, drives: [], agent: { available: false } }).calendars).toEqual([]);
  });

  it('uploads accept every type the server reads', () => {
    const api = readFileSync(join(__dirname, '../../../api/src/sources/source.ts'), 'utf8');
    const block = api.slice(
      api.indexOf('export const SUPPORTED_EXTENSIONS'),
      api.indexOf(']);', api.indexOf('export const SUPPORTED_EXTENSIONS')),
    );
    const server = [...block.matchAll(/'(\.[a-z0-9]+)'/g)].map((m) => m[1]!).sort();
    expect([...SUPPORTED_UPLOAD_EXTENSIONS].sort()).toEqual(server);
  });
});
