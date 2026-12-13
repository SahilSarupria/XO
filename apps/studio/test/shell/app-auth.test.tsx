import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { decodeCredential, encodeCredential } from '../../src/auth/envelope';
import type { OidcConfig } from '../../src/auth/oidc';
import type { SystemBrowserLogin } from '../../src/auth/oidcSession';
import { CredentialStoreError, createWebShellServices, type ShellServices } from '../../src/shell/services';
import { FakeIdp } from '../fakeIdp';
import { FakeXo } from '../fakeXo';
import { withShell } from '../shell';

const oidc: OidcConfig = { issuer: 'https://idp.test', clientId: 'studio', scopes: ['openid', 'offline_access'] };

interface Harness {
  idp: FakeIdp;
  api: FakeXo;
  store: Map<string, string>;
  shell: ShellServices;
  fetchImpl: (i: string, init?: RequestInit) => Promise<Response>;
  failLoad: boolean;
  failSave: boolean;
  browserOpened: string[];
}

function harness(): Harness {
  const idp = new FakeIdp();
  const api = new FakeXo();
  const store = new Map<string, string>();
  const h: Harness = {
    idp,
    api,
    store,
    failLoad: false,
    failSave: false,
    browserOpened: [],
    fetchImpl: (i, init) => (i.startsWith('https://idp.test') ? idp.fetch(i, init) : api.fetch(i, init)),
    shell: undefined as never,
  };
  let opened = '';
  const login: SystemBrowserLogin = {
    begin: async () => ({ redirectUri: 'http://127.0.0.1:50000/callback' }),
    openBrowser: async (u) => {
      opened = u;
      h.browserOpened.push(u);
    },
    awaitCallback: async () => idp.authorize(opened),
  };
  h.shell = {
    kind: 'desktop',
    capabilities: { persistentCredentials: true, systemBrowserLogin: true },
    login,
    credentials: {
      load: async () => {
        if (h.failLoad) throw new CredentialStoreError('unavailable', 'no keychain');
        return store.get('k') ?? null;
      },
      save: async (v) => {
        if (h.failSave) throw new CredentialStoreError('unavailable', 'no keychain');
        store.set('k', v);
      },
      clear: async () => void store.delete('k'),
    },
  };
  return h;
}

const renderApp = (h: Harness, extra: { devSignIn?: boolean } = {}) =>
  render(withShell(<App fetchImpl={h.fetchImpl} oidc={oidc} {...extra} />, h.shell));

describe('production sign-in (OIDC) through the app', () => {
  it("Continue with Google goes through XO's own sign-in in the system browser, never straight to the configured provider", async () => {
    // Since the unified sign-in (ADR 0062, 0077), a desktop app with a generic OIDC configuration starts every provider through XO:
    // XO holds the provider's client, so Studio never talks to the identity provider directly and never stores its tokens.
    const h = harness();
    const user = userEvent.setup();
    renderApp(h);
    await user.click(await screen.findByRole('button', { name: /continue with google/i }));
    await waitFor(() => expect(h.api.calls.some((c) => c.method === 'POST' && c.path === '/auth/oauth/start')).toBe(true));
    const start = h.api.calls.find((c) => c.path === '/auth/oauth/start');
    expect(start?.body).toMatchObject({ provider: 'google', redirectUri: 'http://127.0.0.1:50000/callback' });
    expect(h.idp.calls).toHaveLength(0); // the configured identity provider is never called
    expect(h.browserOpened).toHaveLength(0); // this XO cannot start Google sign-in, so no browser opens
    expect(await screen.findByText(/could not be started|isn’t set up on this server/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(switch account|sign out)$/i })).not.toBeInTheDocument();
    expect(h.store.has('k')).toBe(false);
  });

  it('restores from a stored refresh token', async () => {
    const h = harness();
    h.store.set(
      'k',
      encodeCredential({ kind: 'oidc-refresh', refreshToken: h.idp.seedRefresh(), issuer: oidc.issuer, clientId: oidc.clientId }),
    );
    renderApp(h);
    await waitFor(() => expect(screen.getByRole('button', { name: /^(switch account|sign out)$/i })).toBeInTheDocument());
  });

  it('a revoked stored refresh token is discarded and the user told', async () => {
    const h = harness();
    h.store.set('k', encodeCredential({ kind: 'oidc-refresh', refreshToken: 'rt_revoked', issuer: oidc.issuer, clientId: oidc.clientId }));
    renderApp(h);
    expect(await screen.findByText(/no longer valid/i)).toBeInTheDocument();
    expect(h.store.has('k')).toBe(false);
  });

  it('an unreachable identity provider does NOT delete the stored credential', async () => {
    const h = harness();
    const kept = encodeCredential({
      kind: 'oidc-refresh',
      refreshToken: h.idp.seedRefresh(),
      issuer: oidc.issuer,
      clientId: oidc.clientId,
    });
    h.store.set('k', kept);
    h.idp.tokenDown = 'network';
    renderApp(h);
    expect(await screen.findByText(/could not reach the identity provider/i)).toBeInTheDocument();
    expect(h.store.get('k')).toBe(kept);
  });

  it('a stored token for a different issuer/client is discarded, never sent to the configured provider', async () => {
    const h = harness();
    h.store.set('k', encodeCredential({ kind: 'oidc-refresh', refreshToken: 'rt_x', issuer: 'https://other.test', clientId: 'studio' }));
    renderApp(h);
    expect(await screen.findByText(/settings have changed/i)).toBeInTheDocument();
    expect(h.store.has('k')).toBe(false);
    expect(h.idp.calls.length).toBe(0);
  });

  it('says so when secure storage is unavailable on load, and still allows signing in', async () => {
    const h = harness();
    h.failLoad = true;
    renderApp(h);
    expect(await screen.findByText(/secure storage is unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue with google/i })).toBeInTheDocument();
  });
});

describe('development sign-in is explicit and can be switched off', () => {
  it('is labelled as development-only', async () => {
    const h = harness();
    renderApp(h);
    expect(await screen.findByRole('form', { name: /development sign-in/i })).toBeInTheDocument();
    expect(screen.getByText(/not for production use/i)).toBeInTheDocument();
  });
  it('is absent when disabled; the OIDC option remains', async () => {
    const h = harness();
    renderApp(h, { devSignIn: false });
    expect(await screen.findByRole('button', { name: /continue with google/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/access key/i)).not.toBeInTheDocument();
  });
  it('a stored dev key is refused and cleared when dev sign-in is disabled', async () => {
    const h = harness();
    h.store.set('k', encodeCredential({ kind: 'dev-key', key: h.api.validKey }));
    renderApp(h, { devSignIn: false });
    await screen.findByRole('button', { name: /continue with google/i });
    expect(h.store.has('k')).toBe(false);
  });
  it('web shell with OIDC configured still shows every sign-in option; Google uses the unified redirect flow, not the desktop listener', async () => {
    const h = harness();
    render(withShell(<App fetchImpl={h.fetchImpl} oidc={oidc} devSignIn={false} />, createWebShellServices()));
    expect(await screen.findByRole('button', { name: /continue with google/i })).toBeInTheDocument();
    expect(screen.queryByText(/not yet available in the browser/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/access key/i)).not.toBeInTheDocument();
  });
});
