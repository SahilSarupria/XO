/**
 * Settings > Privacy and data, and Connected accounts (ADR 0037, ADR 0042, ADR 0036, S9, S12): what is kept from hosted models and
 * a checker showing what a model would see; how long things are kept, a dry run and a clean-up; who XO may email; deleting the
 * workspace with a signed certificate; revoking an account and giving a new app password. A viewer is offered none of the changes.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectedAccounts } from '../../src/ui/ConnectedAccounts';
import { PrivacyPanel } from '../../src/ui/PrivacyPanel';
import { SessionProvider } from '../../src/ui/session';
import type { Workspace } from '../../src/platform/wire';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Call = { method: string; path: string; body?: unknown };

function fake(calls: Call[]) {
  let protectRev = 3;
  let rulesRev = 1;
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = decodeURIComponent(new URL(String(input), 'http://x').pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    calls.push({ method, path, ...(typeof init?.body === 'string' && init.body !== '' ? { body: JSON.parse(init.body) } : {}) });
    const W = '/workspaces/ws_1';
    if (path === `${W}/data-protection` && method === 'GET')
      return reply(200, {
        settings: {
          schema: 'xo.data-protection/1',
          revision: protectRev,
          values: [{ value: 'Kapoor', kind: 'name' }],
          protectColumns: ['Client'],
          ignoreColumns: [],
        },
        dictionary: {
          knownValues: 412,
          truncated: false,
          columns: [{ sourceId: 'src_1', recordSet: 'Policies', header: 'Insured name', kind: 'name', values: 400 }],
          unreadableSources: ['src_9'],
        },
      });
    if (path === `${W}/data-protection` && method === 'PUT') {
      protectRev += 1;
      return reply(200, { settings: { revision: protectRev } });
    }
    if (path === `${W}/data-protection/scan`)
      return reply(200, {
        blocked: true,
        hits: [{ entity: 'name', detector: 'dictionary', start: 6, end: 18, hash: 'h' }],
        masked: 'Renew [NAME] policy before Friday.',
      });
    if (path === `${W}/retention`)
      return reply(200, {
        instance: { defaults: { runs: 365, previews: 30, conversations: 180 }, maxDays: 730 },
        workspace: { previews: 14 },
        effective: { runs: 365, previews: 14, conversations: 180 },
        kept: { sources: 'until you delete them, or the workspace' },
        lastSweep: {
          at: '2026-12-12T02:00:00.000Z',
          dryRun: false,
          limits: {},
          removed: { runs: { items: 2, files: 4 }, previews: { items: 0, files: 0 }, conversations: { items: 0, files: 0 } },
          keptUnfinished: 0,
        },
      });
    if (path === `${W}/retention/sweep`) {
      const dry = (JSON.parse(String(init?.body)) as { dryRun: boolean }).dryRun;
      return reply(200, {
        report: {
          at: '2026-12-13T10:00:00.000Z',
          dryRun: dry,
          limits: {},
          removed: { runs: { items: 5, files: 9 }, previews: { items: 1, files: 1 }, conversations: { items: 0, files: 0 } },
          keptUnfinished: 1,
        },
      });
    }
    if (path === `${W}/settings` && method === 'GET') return reply(200, settingsView(7));
    if (path === `${W}/settings` && method === 'PUT') return reply(200, settingsView(8));
    if (path === `${W}/email/recipient-rules` && method === 'GET')
      return reply(200, { revision: rulesRev, addresses: ['ops@client.example'], domains: [] });
    if (path === `${W}/email/recipient-rules` && method === 'PUT') {
      rulesRev += 1;
      const b = JSON.parse(String(init?.body)) as { addresses: string[]; domains: string[] };
      return reply(200, { revision: rulesRev, addresses: b.addresses, domains: b.domains });
    }
    if (path === W && method === 'DELETE')
      return reply(200, {
        deleted: 'ws_1',
        certificate: {
          schema: 'xo.deletion-certificate.v1',
          certificateId: 'del_00112233445566778899',
          subject: { kind: 'workspace', id: 'ws_1' },
          erasedAt: '2026-12-13T10:00:00.000Z',
          complete: true,
          workspaces: [],
          checks: [],
          retained: [],
          requestedBy: 'u',
          requestedAt: 'x',
          signature: { alg: 'Ed25519', keyId: 'k', value: 'v' },
        },
      });
    if (path === `${W}/credentials`)
      return reply(200, {
        credentials: [
          {
            credentialId: 'cred_g',
            kind: 'oauth2',
            provider: 'google',
            capabilities: ['message.send'],
            scopes: ['s'],
            accountLabel: 'desk@acme.example',
            state: 'active',
            createdAt: '2026-12-01T10:00:00.000Z',
            createdBy: { kind: 'user', id: 'u' },
            updatedAt: 'x',
          },
          {
            credentialId: 'cred_b',
            kind: 'basic',
            provider: 'zoho',
            capabilities: ['message.read'],
            scopes: [],
            username: 'claims@acme.example',
            host: 'imap.zoho.in',
            state: 'active',
            createdAt: '2026-12-02T10:00:00.000Z',
            createdBy: { kind: 'user', id: 'u' },
            updatedAt: 'x',
          },
        ],
      });
    // G2g: the providers this XO can connect, and the consent for filing into a drive
    if (path === `${W}/credentials/providers`)
      return reply(200, {
        oauth: [
          {
            provider: 'google',
            displayName: 'Google',
            configured: true,
            providerRevocation: true,
            capabilities: [
              { capability: 'message.send', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.send'] },
              { capability: 'files.write', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/drive.file'] },
            ],
          },
          {
            provider: 'microsoft',
            displayName: 'Microsoft',
            configured: false,
            providerRevocation: false,
            capabilities: [{ capability: 'files.write', scopes: ['openid', 'email', 'offline_access', 'Files.ReadWrite'] }],
          },
        ],
      });
    if (path === `${W}/credentials/oauth` && method === 'POST')
      return reply(201, {
        authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=s1',
        expiresAt: '2026-12-30T12:00:00.000Z',
        scopes: ['openid', 'email', 'https://www.googleapis.com/auth/drive.file'],
      });
    if (path === `${W}/credentials/cred_g/revoke`)
      return reply(200, {
        credential: {
          credentialId: 'cred_g',
          kind: 'oauth2',
          provider: 'google',
          capabilities: [],
          scopes: [],
          state: 'revoked',
          createdAt: 'x',
        },
        providerRevocation: 'performed',
      });
    if (path === `${W}/credentials/cred_b/rotate`)
      return reply(200, {
        credential: {
          credentialId: 'cred_b',
          kind: 'basic',
          provider: 'zoho',
          capabilities: ['message.read'],
          scopes: [],
          state: 'active',
          createdAt: 'x',
        },
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
}
const settingsView = (revision: number) => ({
  settings: {
    revision,
    runtime: { location: 'cloud' },
    model: { primary: null, fallback: null },
    airGapped: false,
    residency: { region: null },
    trust: { requireSignedPackages: false },
    notifications: { onEscalation: true, onRunFailure: true, onWorkflowComplete: false },
  },
  effect: {
    runtime: { availableLocations: ['cloud'] },
    model: { providers: [] },
    trust: { requireSignedPackages: { note: 'n' } },
    residency: { note: 'n', enforced: false },
  },
});

const ws = (over: Partial<Workspace> = {}): Workspace => ({
  workspaceId: 'ws_1',
  name: 'Renewals',
  createdAt: '2026-12-01T10:00:00.000Z',
  role: 'admin',
  isOwner: true,
  ...over,
});

function show(ui: React.ReactNode, calls: Call[]) {
  render(
    <SessionProvider apiKey="k" fetchImpl={fake(calls)} onSignOut={() => undefined}>
      {ui}
    </SessionProvider>,
  );
}

describe('privacy and data', () => {
  let saved: string[] = [];
  beforeEach(() => {
    saved = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows what is protected, saves a change against the revision it loaded, and checks a text', async () => {
    const calls: Call[] = [];
    show(<PrivacyPanel workspace={ws()} />, calls);
    const user = userEvent.setup();
    expect(await screen.findByText(/XO knows/)).toHaveTextContent('XO knows 412 values to protect');
    expect(screen.getByText('1 spreadsheet could not be read for this.')).toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'Columns of your spreadsheets that identify someone' })).getByText('Insured name'),
    ).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save what is protected' });
    expect(save).toBeDisabled();
    const ignore = within(screen.getByRole('group', { name: 'Never treat these columns as identifying' }));
    await user.type(ignore.getByLabelText('Never treat these columns as identifying'), 'Product name{Enter}');
    await user.click(screen.getByRole('button', { name: 'Remove Client' }));
    await user.type(screen.getByLabelText('A value to protect'), 'PRJ-ORION');
    await user.selectOptions(screen.getByLabelText('Kind'), 'identifier');
    await user.click(screen.getByRole('button', { name: 'Add the value' }));
    await user.click(save);
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      values: [
        { value: 'Kapoor', kind: 'name' },
        { value: 'PRJ-ORION', kind: 'identifier' },
      ],
      protectColumns: [],
      ignoreColumns: ['Product name'],
      expectedRevision: 3,
    });
    await user.type(screen.getByLabelText('Text to check'), 'Renew Anita Kapoor policy before Friday.');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('1 protected value (name) would be replaced.')).toBeInTheDocument();
    expect(screen.getByText('Renew [NAME] policy before Friday.')).toBeInTheDocument();
  });

  it('keeps things as long as chosen, says what a clean-up would remove, and removes it after confirming', async () => {
    const calls: Call[] = [];
    show(<PrivacyPanel workspace={ws()} />, calls);
    const user = userEvent.setup();
    await user.click(screen.getByText('How long XO keeps things', { selector: 'summary' }));
    const runs = await screen.findByLabelText('Workflow runs (days)');
    expect(screen.getByLabelText('Previews (days)')).toHaveValue('14');
    expect(screen.getByText(/Last clean-up .*: Removed 2 workflow runs\./)).toBeInTheDocument();
    await user.type(runs, '9999');
    expect(screen.getByText('A whole number of days, 1 to 730.')).toBeInTheDocument();
    await user.clear(runs);
    await user.type(runs, '90');
    await user.clear(screen.getByLabelText('Previews (days)'));
    await user.click(screen.getByRole('button', { name: 'Save the limits' }));
    expect(calls.find((c) => c.method === 'PUT' && c.path.endsWith('/settings'))?.body).toEqual({
      expectedRevision: 7,
      retention: { runs: 90, previews: null, conversations: null },
    });
    await user.click(screen.getByRole('button', { name: 'See what is past its limit' }));
    expect(
      await screen.findByText('Past its limit now: 5 workflow runs, 1 previews. 1 unfinished run is kept until they finish.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clean up now' }));
    await user.click(within(screen.getByRole('group', { name: 'Remove it now' })).getByRole('button', { name: 'Remove it now' }));
    expect(await screen.findByText(/^Removed 5 workflow runs/)).toBeInTheDocument();
    expect(calls.filter((c) => c.path.endsWith('/retention/sweep')).map((c) => c.body)).toEqual([{ dryRun: true }, { dryRun: false }]);
  });

  it('saves who XO may email, and deletes the workspace with a certificate to keep', async () => {
    const calls: Call[] = [];
    const gone = vi.fn();
    show(<PrivacyPanel workspace={ws()} onWorkspaceGone={gone} />, calls);
    const user = userEvent.setup();
    await user.click(screen.getByText('Who XO may email', { selector: 'summary' }));
    const domains = within(await screen.findByRole('group', { name: 'Domains XO may email' }));
    await user.type(domains.getByLabelText('Domains XO may email'), 'Client.Example{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save who XO may email' }));
    expect(calls.find((c) => c.method === 'PUT' && c.path.endsWith('/recipient-rules'))?.body).toEqual({
      addresses: ['ops@client.example'],
      domains: ['client.example'],
      expectedRevision: 1,
    });
    await user.click(screen.getByText('Delete this workspace', { selector: 'summary' }));
    await user.click(screen.getByRole('button', { name: 'Delete this workspace' }));
    const ask = within(screen.getByRole('group', { name: 'Delete the workspace' }));
    await user.type(ask.getByLabelText(/to confirm/), 'Renewals');
    await user.click(ask.getByRole('button', { name: 'Delete the workspace' }));
    expect(calls.find((c) => c.method === 'DELETE')?.body).toEqual({ confirm: 'Renewals' });
    expect(await screen.findByText('Renewals was erased.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download the certificate' }));
    expect(saved).toEqual(['del_00112233445566778899.json']);
    await user.click(screen.getByRole('button', { name: 'Back to your workspaces' }));
    expect(gone).toHaveBeenCalled();
  });

  it('a viewer can check a text but changes nothing, and is not offered deletion', async () => {
    const calls: Call[] = [];
    show(<PrivacyPanel workspace={ws({ role: 'viewer', isOwner: false })} />, calls);
    expect(await screen.findByLabelText('Text to check')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save what is protected' })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/data-protection') && c.method === 'GET')).toBe(false);
    expect(screen.queryByText('Delete this workspace', { selector: 'summary' })).not.toBeInTheDocument();
  });
});

describe('connected accounts', () => {
  it('lists accounts without secrets, revokes one after confirming, and gives a new app password', async () => {
    const calls: Call[] = [];
    show(<ConnectedAccounts workspace={ws()} />, calls);
    const user = userEvent.setup();
    const table = within(await screen.findByRole('table', { name: 'Connected accounts' }));
    expect(table.getByText('desk@acme.example')).toBeInTheDocument();
    expect(table.getByText('send email')).toBeInTheDocument();
    const google = table.getByText('desk@acme.example').closest('tr')!;
    await user.click(within(google).getByRole('button', { name: 'Revoke' }));
    await user.click(within(google).getByRole('button', { name: 'Revoke desk@acme.example' }));
    expect(await screen.findByText(/The provider confirmed it no longer lets XO in/)).toBeInTheDocument();
    const zoho = table.getByText('claims@acme.example').closest('tr')!;
    await user.click(within(zoho).getByRole('button', { name: 'New app password' }));
    await user.type(screen.getByLabelText('New app password for claims@acme.example'), 'app-pass-2');
    await user.click(screen.getByRole('button', { name: 'Use the new password' }));
    expect(calls.find((c) => c.path.endsWith('/cred_b/rotate'))?.body).toEqual({ password: 'app-pass-2' });
    expect(await screen.findByText('claims@acme.example now uses the new app password.')).toBeInTheDocument();
  });

  it('a viewer sees the accounts and no action', async () => {
    show(<ConnectedAccounts workspace={ws({ role: 'viewer', isOwner: false })} />, []);
    const table = within(await screen.findByRole('table', { name: 'Connected accounts' }));
    expect(table.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'File documents into a drive' })).not.toBeInTheDocument();
  });

  it('G2g: connects a drive for filing, asking for exactly the narrow permission, only from a provider this XO set up', async () => {
    const calls: Call[] = [];
    show(<ConnectedAccounts workspace={ws()} />, calls);
    const user = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'File documents into a drive' })).toBeInTheDocument();
    expect(screen.getByText(/only after a person approves which documents go into which folder/)).toBeInTheDocument();
    const connect = await screen.findByRole('button', { name: 'Connect Google Drive for filing' });
    // Microsoft is not set up on this XO: not offered
    expect(screen.queryByRole('button', { name: 'Connect OneDrive for filing' })).not.toBeInTheDocument();
    await user.click(connect);
    expect(calls.find((c) => c.path.endsWith('/credentials/oauth') && c.method === 'POST')?.body).toEqual({
      provider: 'google',
      capabilities: ['files.write'],
    });
    const open = await screen.findByRole('link', { name: 'Open Google Drive to allow filing' });
    expect(open).toHaveAttribute('href', 'https://accounts.google.com/o/oauth2/v2/auth?state=s1');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    const asked = within(await screen.findByRole('list', { name: 'Permissions asked of Google' }));
    expect(asked.getByText('https://www.googleapis.com/auth/drive.file')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Waiting for you to allow it/);
  });
});
