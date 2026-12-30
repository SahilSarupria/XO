import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { FakeSources } from '../fakeSources';
import { agentCommands, syncReportLines } from '../../src/domain/sourceConnections';
import { openScreen, workspaceReady, openCreated } from './nav';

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

describe('Connect: the workspace’s folders and drives (UW-12a)', () => {
  it('offers only what this instance can connect, and says why the rest is missing', async () => {
    const { api, sources } = setup();
    await open(sources, api);
    expect(screen.getByText('Nothing is connected to this workspace yet.')).toBeInTheDocument();
    const add = screen.getByRole('group', { name: 'Connect a folder or drive' });
    expect(within(add).getByRole('button', { name: "Connect another computer's folder" })).toBeInTheDocument();
    expect(within(add).getByRole('button', { name: 'Connect Google Drive' })).toBeInTheDocument();
    expect(within(add).queryByRole('button', { name: /OneDrive/ })).toBeNull();
    expect(within(add).getByText(/OneDrive or SharePoint is not set up on this XO instance yet/)).toBeInTheDocument();
    // no XO_SOURCE_FOLDER_ROOTS here: the option is still shown, saying how to allow it, never silently missing
    expect(within(add).queryByRole('button', { name: 'Connect a folder on this computer' })).toBeNull();
    expect(within(add).getByText(/XO is not allowed to read folders on this computer yet/)).toBeInTheDocument();
    // The personal Connect service is not served by this instance, so its screens (and their errors) do not show.
    expect(screen.queryByText(/connect your first source/i)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a folder on a computer: a one-time code and the exact commands; the page carries on by itself once the agent pairs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { api, sources } = setup();
      const user = await open(sources, api);
      await user.click(screen.getByRole('button', { name: "Connect another computer's folder" }));
      await user.click(screen.getByRole('button', { name: 'Get a pairing code' }));
      const steps = await screen.findByRole('region', { name: 'Pair the computer' });
      expect(within(steps).getByText('ABCD-EFGH-JKMN-PQ21')).toBeInTheDocument();
      expect(
        within(steps).getByText('xo agent pair --server https://xo.acme.example --code ABCD-EFGH-JKMN-PQ21 --folder "<the folder>"'),
      ).toBeInTheDocument();
      expect(within(steps).getByText('xo agent install')).toBeInTheDocument();
      expect(screen.getByText('Waiting for the computer to pair.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull(); // nothing to sync until it pairs
      expect(sources.calls.find((c) => c.method === 'POST' && c.path.endsWith('/source-connections'))?.body).toEqual({
        kind: 'agent_folder',
      });

      sources.agentPairs(sources.connections[0]!['connectionId'] as string);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_100);
      });
      expect(await screen.findByRole('heading', { name: 'Renewals' })).toBeInTheDocument();
      expect(screen.getByText(/Paired with “office-pc”/)).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Pair the computer' })).toBeNull(); // the code is gone once used
      expect(screen.getByText('Left out, never read: 1 hidden files.')).toBeInTheDocument();
      expect(screen.getByText(/sends changes a few seconds after they happen/)).toBeInTheDocument();

      // Sync now is a request the agent picks up; pairing again gives a new code.
      await user.click(screen.getByRole('button', { name: 'Sync now' }));
      expect(await screen.findByText(/A sync has been asked for; the agent picks it up within a minute/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Pair a different computer' }));
      await waitFor(() => expect(sources.calls.some((c) => c.path.endsWith('/agent/pair'))).toBe(true));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a drive: connect an account (read-only), choose a folder by browsing, then confirm what XO found', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { api, sources } = setup();
      const user = await open(sources, api);
      await user.click(screen.getByRole('button', { name: 'Connect Google Drive' }));
      await user.click(await screen.findByRole('button', { name: 'Connect a Google account' }));
      const link = await screen.findByRole('link', { name: 'Open Google to allow read-only access' });
      expect(link).toHaveAttribute('href', 'https://accounts.google.com/o/oauth2/v2/auth?state=s1&scope=openid');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      // K14: on Google, read-only form responses too, so a Google Form in the folder is read as its answers
      expect(sources.calls.find((c) => c.path.endsWith('/credentials/oauth'))?.body).toEqual({
        provider: 'google',
        capabilities: ['files.read', 'forms.read'],
      });

      sources.consentCompletes('google');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_100);
      });
      await user.click(await screen.findByRole('button', { name: 'Look inside My Drive' }));
      await user.click(await screen.findByRole('button', { name: 'Connect Renewals' }));
      expect(await screen.findByRole('heading', { name: 'Renewals' })).toBeInTheDocument();
      expect(sources.calls.find((c) => c.method === 'POST' && c.path.endsWith('/source-connections'))?.body).toEqual({
        kind: 'google_drive',
        credentialId: sources.accounts[0]!['credentialId'],
        folder: 'fld1',
      });
      expect(screen.getByText('Up to date')).toBeInTheDocument();
      expect(screen.getByText(/Left out, never read: 1 shortcuts to places outside the folder/)).toBeInTheDocument();
      // C14: Google tells XO of changes as they happen
      expect(screen.getByLabelText('Changes as they happen')).toHaveTextContent(
        /^New and changed files reach XO moments after they arrive: Google tells XO of each change, most recently /,
      );

      const found = screen.getByRole('region', { name: 'What XO found' });
      await user.click(within(found).getByRole('button', { name: 'Yes, that is right' }));
      await waitFor(() => expect(within(found).getByText('You confirmed this.')).toBeInTheDocument());

      await user.selectOptions(screen.getByRole('combobox', { name: 'How often XO syncs' }), 'Every hour');
      await waitFor(() =>
        expect(sources.calls.find((c) => c.path.endsWith('/schedule'))?.body).toEqual({ sync: { mode: 'interval', everyMinutes: 60 } }),
      );
      expect(await screen.findByText('Synced every 1 hour.')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retire asks first and says what it does; the list no longer shows it', async () => {
    const { api, sources } = setup();
    sources.consentCompletes('google');
    const user = await open(sources, api);
    await user.click(screen.getByRole('button', { name: 'Connect Google Drive' }));
    await user.click(await screen.findByRole('button', { name: 'Look inside My Drive' }));
    await user.click(await screen.findByRole('button', { name: 'Connect Renewals' }));
    await user.click(await screen.findByRole('button', { name: 'Retire' }));
    const ask = screen.getByRole('alertdialog', { name: 'Retire this connection?' });
    expect(within(ask).getByText(/Nothing is changed where the files live/)).toBeInTheDocument();
    expect(sources.calls.some((c) => c.path.endsWith('/retire'))).toBe(false);
    await user.click(within(ask).getByRole('button', { name: 'Retire it' }));
    expect(await screen.findByText('Retired')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to folders and drives' }));
    expect(await screen.findByText('Nothing is connected to this workspace yet.')).toBeInTheDocument();
  });

  it('a folder on this computer: chosen by browsing the allowed folders, or typed; a refusal is shown, not hidden', async () => {
    const { api, sources } = setup();
    sources.options = { ...sources.options, localFolder: { available: true } };
    const user = await open(sources, api);
    await user.click(screen.getByRole('button', { name: 'Connect a folder on this computer' }));
    // typed, outside what is allowed: refused, and the reason shown
    await user.click(await screen.findByText('Or type the folder’s path'));
    await user.type(screen.getByLabelText('Folder path'), '/home/elsewhere');
    await user.click(screen.getByRole('button', { name: 'Connect folder' }));
    const refused = await screen.findByRole('alert');
    expect(within(refused).getByText('the folder is not inside a folder this instance allows')).toBeInTheDocument();
    // browsed: the allowed folder, then the subfolder, then connect it
    const chooser = screen.getByRole('group', { name: 'Choose a folder' });
    await user.click(within(chooser).getByRole('button', { name: 'shared' }));
    await user.click(await within(chooser).findByRole('button', { name: 'Claims' }));
    expect(await within(chooser).findByText('4 files XO can read here')).toBeInTheDocument();
    await user.click(within(chooser).getByRole('button', { name: 'Connect this folder' }));
    expect(await screen.findByRole('heading', { name: 'Claims' })).toBeInTheDocument();
    expect(sources.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/source-connections')).at(-1)?.body).toEqual({
      kind: 'local_folder',
      root: '/srv/xo/shared/Claims',
    });
  });

  it('a server without source connections shows nothing of them', async () => {
    const { api, sources } = setup();
    sources.absent = true;
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={sources.fetch} />));
    await user.type(screen.getByLabelText(/access key/i), api.validKey);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText(/workspace name/i), 'Old');
    await user.click(screen.getByRole('button', { name: /create workspace/i }));
    await openCreated(user);
    await workspaceReady('Old');
    await openScreen(user, 'Connect');
    await screen.findByRole('heading', { name: 'Connect' });
    await waitFor(() => expect(sources.calls.some((c) => c.path.endsWith('/options'))).toBe(true));
    expect(screen.queryByRole('heading', { name: 'Folders and drives' })).toBeNull();
  });
});

describe('source connection wording', () => {
  it('says what a sync did, what it left out and what failed, in counts only', () => {
    expect(
      syncReportLines({
        at: '2026-11-17T09:00:00Z',
        outcome: 'partial',
        added: 2,
        changed: 1,
        unchanged: 4,
        removed: 1,
        failed: { refused_at_door: 1 },
        skipped: { sensitive_name: 2, native_not_exportable: 1 },
        truncated: 'max_files',
      }).slice(1),
    ).toEqual([
      'The folder is larger than XO lists at once, so nothing was retired for being absent.',
      'Left out, never read: 2 files whose names look like passwords or keys; 1 Google files XO cannot export (such as Slides).',
      '1 file could not be read or stored.',
    ]);
  });
  it('says why files could not be read when the server gives a reason', () => {
    const lines = syncReportLines({
      at: '2026-11-17T09:00:00Z',
      outcome: 'partial',
      added: 0,
      changed: 0,
      unchanged: 0,
      removed: 0,
      failed: { outside_scope: 16 },
      skipped: {},
      problems: ['a file cannot be opened (EACCES)'],
    });
    expect(lines).toContain('16 files could not be read or stored.');
    expect(lines).toContain('Why: a file cannot be opened (EACCES).');
  });
  it('fills in the address when the instance has one, and says what to put otherwise', () => {
    expect(agentCommands(undefined, 'ABCD-EFGH-JKMN-PQRS').pair).toBe(
      'xo agent pair --server <this XO address> --code ABCD-EFGH-JKMN-PQRS --folder "<the folder>"',
    );
  });

  it('a mailbox (Phase 1.1): a free Rediffmail address is read over POP3 with its password, from a chosen date', async () => {
    const { api, sources } = setup();
    const user = await open(sources, api);
    await user.click(screen.getByRole('button', { name: 'Connect a mailbox' }));
    await user.type(screen.getByLabelText('Email address'), 'aastha9ins@rediffmail.com');
    // POP3 is what free Rediffmail offers; Outlook is not set up here, so it is not offered at all.
    expect(screen.getByRole('radio', { name: /mailbox password \(POP3\)/ })).toBeChecked();
    expect(screen.queryByRole('radio', { name: /Outlook/ })).toBeNull();
    expect(screen.getByLabelText('Mail server')).toHaveValue('pop.rediffmail.com');
    expect(screen.getByLabelText('Port')).toHaveValue('995');
    await user.type(screen.getByLabelText('Password (or app password)'), 'p0p-secret');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText(/POP3 reads the inbox only/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Read mail received from'));
    await user.type(screen.getByLabelText('Read mail received from'), '2026-10-01');
    await user.click(screen.getByRole('button', { name: 'Connect this mailbox' }));
    expect(await screen.findByRole('heading', { name: 'aastha9ins@rediffmail.com' })).toBeInTheDocument();
    // Testing it against the server says what it found, in counts and dates only.
    await user.click(screen.getByRole('button', { name: 'Test the connection' }));
    expect(await screen.findByText(/Connected\. 12 messages in the last seven days/)).toBeInTheDocument();
    expect(sources.calls.find((c) => c.path.endsWith('/credentials/basic'))?.body).toEqual({
      provider: 'pop3',
      username: 'aastha9ins@rediffmail.com',
      host: 'pop.rediffmail.com',
      password: 'p0p-secret',
      capabilities: ['message.read'],
    });
    expect(sources.calls.find((c) => c.method === 'POST' && c.path.endsWith('/source-connections'))?.body).toEqual({
      kind: 'mailbox',
      mailbox: {
        protocol: 'pop3',
        credentialId: sources.accounts[0]!['credentialId'],
        address: 'aastha9ins@rediffmail.com',
        folders: [],
        since: '2026-10-01',
      },
    });
  });

  it('an IMAP mailbox: choose the folders XO reads', async () => {
    const { api, sources } = setup();
    const user = await open(sources, api);
    await user.click(screen.getByRole('button', { name: 'Connect a mailbox' }));
    await user.type(screen.getByLabelText('Email address'), 'sukhvinder@instaraksha.example');
    expect(screen.getByRole('radio', { name: /mailbox password \(IMAP\)/ })).toBeChecked();
    await user.type(screen.getByLabelText('Mail server'), 'imap.instaraksha.example');
    await user.type(screen.getByLabelText('Password (or app password)'), 'imap-secret');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Statements' }));
    expect(screen.getByRole('checkbox', { name: 'INBOX' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Connect this mailbox' }));
    expect(await screen.findByRole('heading', { name: 'sukhvinder@instaraksha.example (INBOX, Statements)' })).toBeInTheDocument();
  });

  it('a company domain whose mail is delivered to Google is read with a Google sign-in, and says what an administrator may need', async () => {
    const { api, sources } = setup();
    const user = await open(sources, api);
    await user.click(screen.getByRole('button', { name: 'Connect a mailbox' }));
    await user.type(screen.getByLabelText('Email address'), 'accounts@workspace-mail.example');
    expect(await screen.findByText('This looks like Google Workspace.')).toBeInTheDocument();
    expect(screen.getByText('Sign in with the company Google account.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('radio', { name: /Sign in to Gmail/ })).toBeChecked());
  });

  it('the directory lists everything XO can connect to, and says what is not set up here', async () => {
    const { api, sources } = setup();
    const user = await open(sources, api);
    await user.click(screen.getByText('Everything XO can connect to'));
    const mail = screen.getByRole('region', { name: 'Mailboxes XO reads' });
    expect(within(mail).getByText('Mailbox that offers only POP3')).toBeInTheDocument();
    expect(within(mail).getByText('For example free Rediffmail.')).toBeInTheDocument();
    expect(within(mail).getByText('Microsoft sign-in is not set up on this XO yet.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Systems a workflow step can use' })).toBeInTheDocument();
  });
});
