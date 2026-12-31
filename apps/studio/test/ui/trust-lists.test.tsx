/**
 * L6 in Studio: an organisation's catalogue vouches for a signer, revokes a key as retired or compromised, and says how long its
 * trust list may be relied on; a workspace relies on a connected catalogue's trust list, sees whether it is fresh, reads it again
 * (and is told what that changed), stops relying on it, and revokes its own signing keys.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { OrganizationPanel } from '../../src/ui/OrganizationPanel';
import { WorkspaceTrust } from '../../src/ui/TrustLists';
import { SessionProvider } from '../../src/ui/session';
import type { Workspace } from '../../src/platform/wire';

const reply = (status: number, body: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Call = { method: string; path: string; body?: Record<string, unknown> };

const PEM = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAq8r0bA3n1sM2r6p0dE1xZ7o0bVqk3m1f9s0VbE2w4yA=\n-----END PUBLIC KEY-----';
const AUTHOR = {
  keyId: 'ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  signerDid: 'did:xo:author',
  publicKeyPem: PEM,
  notBefore: '2026-12-01T00:00:00.000Z',
  status: 'active',
  addedAt: '2026-12-01T00:00:00.000Z',
};
const ANCHOR = {
  anchorId: 'ta_0123456789abcdef',
  registryId: 'hr_0123456789abcdef',
  url: 'https://xo.acme.example/registry/v1/catalogues/org_9',
  catalogue: { id: 'org_9', name: 'Acme Standards' },
  sequence: 2,
  issuedAt: '2026-12-31T00:00:00.000Z',
  fetchedAt: '2026-12-31T00:00:00.000Z',
  maxAgeHours: 24,
  signers: [AUTHOR],
  addedBy: 'me',
  addedAt: '2026-12-31T00:00:00.000Z',
  stale: false,
  pinnedKeyIds: ['k1'],
};

function rig() {
  const calls: Call[] = [];
  let signers: Record<string, unknown>[] = [];
  let anchors: Record<string, unknown>[] = [];
  let keys = [{ keyId: 'ed25519:bbbb', signerDid: 'did:xo:me', status: 'active', inForce: true, notBefore: '2026-12-01T00:00:00.000Z' }];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = decodeURIComponent(u.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, ...(body !== undefined ? { body } : {}) });
    if (path === '/organizations' && method === 'GET')
      return reply(200, {
        organizations: [
          { orgId: 'org_9', name: 'Acme Standards', role: 'owner', personal: false, memberCount: 1, createdAt: '2026-12-01T00:00:00.000Z' },
        ],
      });
    if (path === '/organizations/org_9' && method === 'GET')
      return reply(200, {
        orgId: 'org_9',
        name: 'Acme Standards',
        role: 'owner',
        personal: false,
        memberCount: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        members: [],
      });
    if (path === '/organizations/org_9/registry' && method === 'GET')
      return reply(200, { hosting: true, catalogue: 'org_9', url: null, visibility: 'private', tokens: [], packages: 1 });
    if (path === '/organizations/org_9/registry/signers' && method === 'GET')
      return reply(200, { sequence: signers.length, maxAgeHours: 24, delayHours: 72, signers });
    if (path === '/organizations/org_9/registry/signers' && method === 'POST') {
      const s = { ...AUTHOR, signerDid: String(body?.['signerDid']), comment: body?.['comment'], inForce: true };
      signers = [...signers, s];
      return reply(201, { signer: s });
    }
    if (path === `/organizations/org_9/registry/signers/${AUTHOR.keyId}/revoke` && method === 'POST') {
      const s = {
        ...signers[0]!,
        status: 'revoked',
        inForce: false,
        revokedAt: '2026-12-31T02:00:00.000Z',
        revocation: { reason: body?.['reason'], ...(body?.['comment'] !== undefined ? { comment: body['comment'] } : {}) },
      };
      signers = [s];
      return reply(200, { signer: s });
    }
    if (path === '/organizations/org_9/registry/signers/settings' && method === 'PUT')
      return reply(200, { sequence: 3, maxAgeHours: body?.['maxAgeHours'] });
    if (path === '/workspaces/ws_1/trust-anchors' && method === 'GET') return reply(200, { anchors });
    if (path === '/workspaces/ws_1/trust-anchors' && method === 'POST') {
      anchors = [ANCHOR];
      return reply(201, { anchor: ANCHOR });
    }
    if (path === `/workspaces/ws_1/trust-anchors/${ANCHOR.anchorId}/refresh` && method === 'POST') {
      const a = { ...ANCHOR, sequence: 3, signers: [{ ...AUTHOR, status: 'revoked', revocation: { reason: 'compromised' } }] };
      anchors = [a];
      return reply(200, { anchor: a, revoked: [{ keyId: AUTHOR.keyId, signerDid: 'did:xo:author', reason: 'compromised' }], added: 0 });
    }
    if (path === `/workspaces/ws_1/trust-anchors/${ANCHOR.anchorId}` && method === 'DELETE') {
      anchors = [];
      return reply(200, { anchor: ANCHOR });
    }
    if (path === '/workspaces/ws_1/hosted-registries' && method === 'GET')
      return reply(200, {
        registries: [
          {
            registryId: 'hr_0123456789abcdef',
            url: ANCHOR.url,
            name: 'Acme Standards',
            visibility: 'private',
            withToken: true,
            access: 'read',
            addedBy: 'me',
            addedAt: 'x',
          },
        ],
      });
    if (path === '/workspaces/ws_1/signing-keys' && method === 'GET') return reply(200, { keys });
    if (path === '/workspaces/ws_1/signing-keys/ed25519:bbbb' && method === 'DELETE') {
      keys = [{ ...keys[0]!, status: 'revoked', inForce: false }];
      return reply(200, { key: keys[0] });
    }
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetchImpl, calls };
}

const admin = { workspaceId: 'ws_1', name: 'Beta Lending', role: 'admin' } as unknown as Workspace;
const viewer = { workspaceId: 'ws_1', name: 'Beta Lending', role: 'viewer' } as unknown as Workspace;

describe('L6: trust lists', () => {
  it('a catalogue vouches for a signer, revokes the key with a reason, and sets how long its list may be relied on', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OrganizationPanel />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('Signers we vouch for'));
    const panel = await screen.findByLabelText('Signers this catalogue vouches for');
    expect(await within(panel).findByText('You vouch for no one yet.')).toBeInTheDocument();
    await user.click(within(panel).getByText('Vouch for a signer'));
    await user.type(within(panel).getByLabelText('Their identity'), 'did:xo:author');
    await user.type(within(panel).getByLabelText(/Their public key/), 'not a key');
    expect(within(panel).getByText(/Paste the whole public key/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Vouch for this key' })).toBeDisabled();
    await user.clear(within(panel).getByLabelText(/Their public key/));
    await user.click(within(panel).getByLabelText(/Their public key/));
    await user.paste(PEM);
    await user.type(within(panel).getByLabelText(/How you checked it/), 'on a video call');
    await user.click(within(panel).getByRole('button', { name: 'Vouch for this key' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent('did:xo:author’s key is on the list and in force now.');
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/registry/signers'))?.body).toEqual({
      signerDid: 'did:xo:author',
      publicKeyPem: PEM,
      comment: 'on a video call',
    });
    const table = await within(panel).findByRole('table', { name: 'Signers this catalogue vouches for' });
    expect(within(table).getByText('In force')).toBeInTheDocument();

    // a further key for the same signer waits its delay, and the form says so before it is sent
    await user.type(within(panel).getByLabelText('Their identity'), 'did:xo:author');
    expect(within(panel).getByRole('note')).toHaveTextContent('a new one is in force only after 72 hours');
    await user.clear(within(panel).getByLabelText('Their identity'));

    // revoked as compromised: the consequence is said before it is done
    await user.selectOptions(within(table).getByLabelText('Why did:xo:author’s key is revoked'), 'compromised');
    await user.type(within(table).getByLabelText('A note on revoking did:xo:author’s key'), 'laptop stolen');
    await user.click(within(table).getByRole('button', { name: 'Revoke' }));
    expect(screen.getByText(/Nothing did:xo:author signed with this key is trusted any more/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark it compromised' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/revoke'))?.body).toEqual({ reason: 'compromised', comment: 'laptop stolen' }),
    );
    expect(await within(panel).findByText('Compromised')).toBeInTheDocument();
    expect(within(panel).getByText('laptop stolen')).toBeInTheDocument();

    await user.click(within(panel).getByText('How long the list may be relied on'));
    const hours = within(panel).getByLabelText('Hours');
    await user.clear(hours);
    await user.type(hours, '900');
    expect(within(panel).getByText('From 1 to 720 hours.')).toBeInTheDocument();
    await user.clear(hours);
    await user.type(hours, '12');
    await user.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/signers/settings'))?.body).toEqual({ maxAgeHours: 12 }));
  });

  it('a workspace relies on a catalogue’s list, reads it again, is told a key was compromised, and stops relying on it', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <WorkspaceTrust workspace={admin} />
      </SessionProvider>,
    );
    expect(await screen.findByText('This workspace relies on no catalogue’s trust list.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Rely on its list' }));
    expect(await screen.findByRole('status')).toHaveTextContent('now relies on Acme Standards’s trust list (list 2, 1 key in it)');
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/trust-anchors'))?.body).toEqual({
      registryId: 'hr_0123456789abcdef',
    });
    const table = await screen.findByRole('table', { name: 'Trust lists this workspace relies on' });
    expect(within(table).getByText('Fresh')).toBeInTheDocument();
    expect(within(table).getByText('did:xo:author')).toBeInTheDocument();
    // once relied on, the catalogue is no longer offered again
    expect(screen.getByText(/connect it first with a token/)).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Read it again' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'did:xo:author’s key is compromised: nothing it signed is trusted here any more.',
    );
    expect(await within(table).findByText('no one in force')).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Stop relying on it' }));
    expect(screen.getByText(/XOs that relied on them stop deciding/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Stop relying on it' }).at(-1)!);
    expect(await screen.findByText('This workspace relies on no catalogue’s trust list.')).toBeInTheDocument();

    // its own keys: revoked from here
    const keys = await screen.findByRole('table', { name: 'Signing keys registered in this workspace' });
    await user.click(within(keys).getByRole('button', { name: 'Revoke' }));
    await user.click(screen.getByRole('button', { name: 'Revoke the key' }));
    expect(await within(keys).findByText('Revoked')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/workspaces/ws_1/signing-keys/ed25519:bbbb')).toBe(true);
  });

  it('a viewer sees the lists but changes nothing, and is told why', async () => {
    const { fetchImpl } = rig();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <WorkspaceTrust workspace={viewer} />
      </SessionProvider>,
    );
    expect(await screen.findByText(/relying on a catalogue’s trust list/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rely on its list' })).not.toBeInTheDocument();
    const keys = await screen.findByRole('table', { name: 'Signing keys registered in this workspace' });
    expect(within(keys).queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
  });
});
