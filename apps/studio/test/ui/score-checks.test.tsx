/**
 * X6 in Studio: a workspace sees how far a catalogue's score can be trusted, its history and challenges, and challenges it with a
 * task set of its own; a publisher publishes its score; a verified runner re-runs a waiting challenge and follows it to its outcome;
 * an organisation sets its tolerance, makes a runner token with the runner's key and ends a challenge whose set is invalid.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { OrganizationPanel } from '../../src/ui/OrganizationPanel';
import { OtherRegistries } from '../../src/ui/OtherRegistries';
import { SessionProvider } from '../../src/ui/session';
import type { Workspace } from '../../src/platform/wire';

const reply = (status: number, body: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Call = { method: string; path: string; body?: Record<string, unknown> };

const PKG = 'sha256:' + 'a'.repeat(64);
const challenge = (over: Record<string, unknown>) => ({
  challengeId: 'chl_00000000000000c1',
  packageId: PKG,
  name: 'returns_desk',
  version: '1.0.0',
  disputedEntryId: 'sce_0000000000000001',
  claimed: 100,
  hostModel: { provider: 'ollama', model: 'm' },
  disputedSuite: { digest: 'd', taskIds: ['R1'] },
  challenger: { name: 'Consumer watchdog', anonymous: false },
  methodology: 'Gift-card returns.',
  set: { digest: 's', tasks: 5, name: 'gift' },
  state: 'open',
  openedAt: '2026-12-31T00:00:00.000Z',
  ...over,
});

function rig(access: 'read' | 'runner' = 'read') {
  const calls: Call[] = [];
  let jobState = 'running_original';
  let orgChallengeState = 'open';
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = decodeURIComponent(u.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, ...(body !== undefined ? { body } : {}) });
    if (path === '/organizations' && method === 'GET')
      return reply(200, {
        organizations: [
          { orgId: 'org_1', name: 'Acme', role: 'owner', personal: false, memberCount: 1, createdAt: '2026-12-01T00:00:00.000Z' },
        ],
      });
    if (path === '/organizations/org_1' && method === 'GET')
      return reply(200, {
        orgId: 'org_1',
        name: 'Acme',
        role: 'owner',
        personal: false,
        memberCount: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        members: [],
      });
    if (path === '/organizations/org_1/registry' && method === 'GET')
      return reply(200, { hosting: true, catalogue: 'org_1', url: null, visibility: 'private', tokens: [], packages: 1 });
    if (path === '/organizations/org_1/registry/tokens' && method === 'POST')
      return reply(201, {
        token: {
          tokenId: 'rt_0000000000000009',
          scope: body?.['scope'],
          label: body?.['label'],
          createdBy: 'me',
          createdAt: '2026-12-31T00:00:00.000Z',
        },
        secret: 'xoreg_runner_secret_shown_once_1234567890',
      });
    if (path === '/organizations/org_1/registry/verification' && method === 'GET')
      return reply(200, {
        tolerancePoints: 3,
        runners: [
          { tokenId: 'rt_0000000000000001', scope: 'runner', label: 'Verifier C', createdBy: 'me', createdAt: '2026-12-31T00:00:00.000Z' },
        ],
        challenges: [
          challenge({ state: orgChallengeState }),
          challenge({
            challengeId: 'chl_00000000000000c0',
            state: 'rejected',
            challenger: { name: 'Consumer watchdog' },
            outcome: {
              tolerancePoints: 3,
              original: { entryId: 'x', withXo: 100 },
              challenger: { entryId: 'y', withXo: 100 },
              deltaOriginal: 0,
              deltaChallenger: 0,
              decidedAt: '2026-12-31T00:00:00.000Z',
              why: 're-measured within 3 points',
            },
          }),
        ],
        challengers: [{ challenger: 'Consumer watchdog', challenges: 2, upheld: 0, rejected: 1, invalid: 0, open: 1 }],
      });
    if (path === '/organizations/org_1/registry/verification' && method === 'PUT')
      return reply(200, { tolerancePoints: body?.['tolerancePoints'] });
    if (path === '/organizations/org_1/registry/challenges/chl_00000000000000c1/invalid' && method === 'POST') {
      orgChallengeState = 'invalid';
      return reply(200, {
        challenge: challenge({ state: 'invalid', invalid: { by: 'me', reason: body?.['reason'], at: '2026-12-31T01:00:00.000Z' } }),
      });
    }
    if (path === '/organizations/org_1/registry/sales')
      return reply(200, {
        payments: 'none',
        platformBps: 0,
        xos: [],
        orders: [],
        settlement: { ledger: 'live', verified: true, balances: [], entries: [], entryCount: 0 },
      });

    // ---- the workspace
    if (path === '/workspaces/ws_1/hosted-registries' && method === 'GET')
      return reply(200, {
        registries: [
          {
            registryId: 'hr_0123456789abcdef',
            url: 'https://xo.acme.example/registry/v1/catalogues/org_1',
            name: 'Acme',
            visibility: 'private',
            withToken: true,
            access,
            addedBy: 'me',
            addedAt: '2026-12-31T00:00:00.000Z',
          },
        ],
      });
    if (path === '/workspaces/ws_1/hosted-registries/licenses') return reply(200, { licenses: [] });
    if (path === '/workspaces/ws_1/hosted-registries/verifications')
      return reply(200, {
        verifications: calls.some((c) => c.path.endsWith('/verify'))
          ? [
              {
                challengeId: 'chl_00000000000000c1',
                registryId: 'hr_0123456789abcdef',
                registryName: 'Acme',
                packageId: PKG,
                name: 'returns_desk',
                version: '1.0.0',
                model: 'ollama/m',
                state: (jobState = jobState === 'running_original' ? 'decided' : jobState),
                runs: {},
                ...(jobState === 'decided'
                  ? { outcome: { state: 'upheld', claimed: 100, original: 100, challenger: 60, revised: 60, why: 'below its claim' } }
                  : {}),
                by: 'me',
                startedAt: '2026-12-31T00:00:00.000Z',
                updatedAt: '2026-12-31T00:00:00.000Z',
              },
            ]
          : [],
      });
    const base = '/workspaces/ws_1/hosted-registries/hr_0123456789abcdef';
    if (path === `${base}/packages`)
      return reply(200, {
        packages: [
          {
            id: PKG,
            name: 'returns_desk',
            version: '1.0.0',
            summary: 'Decides returns',
            signed: true,
            here: true,
            dependencies: [],
            scores: [
              {
                entryId: 'sce_0000000000000003',
                model: 'ollama/m',
                withXo: 60,
                alone: 50,
                scored: 6,
                kind: 'revision',
                status: 'standing',
                certified: true,
                signedBy: 'Verifier C',
                reproduced: 0,
              },
            ],
          },
        ],
      });
    if (path === `${base}/updates`) return reply(200, { updates: [] });
    if (path === `${base}/packages/${PKG}/scores`)
      return reply(200, {
        tolerancePoints: 3,
        current: [
          {
            entryId: 'sce_0000000000000003',
            model: 'ollama/m',
            withXo: 60,
            alone: 50,
            scored: 6,
            kind: 'revision',
            status: 'standing',
            certified: true,
            signedBy: 'Verifier C',
            reproduced: 0,
          },
        ],
        history: [
          {
            entryId: 'sce_0000000000000003',
            model: 'ollama/m',
            withXo: 60,
            alone: 50,
            scored: 6,
            kind: 'revision',
            status: 'standing',
            certified: true,
            signedBy: 'Verifier C',
            reproduced: 0,
            suite: { origin: 'xo', tasks: 6 },
            submittedAt: '2026-12-31T00:00:00.000Z',
            history: [{ at: 'x', status: 'standing', why: 'revised by challenge chl_00000000000000c1, re-run by Verifier C' }],
          },
          {
            entryId: 'sce_0000000000000001',
            model: 'ollama/m',
            withXo: 100,
            alone: 50,
            scored: 6,
            kind: 'claim',
            status: 'overturned',
            certified: false,
            signedBy: null,
            reproduced: 1,
            suite: { origin: 'xo', tasks: 6 },
            submittedAt: '2026-12-30T00:00:00.000Z',
            history: [
              { at: 'a', status: 'standing', why: 'published' },
              { at: 'b', status: 'overturned', why: 'the XO scored 60% on the challenger’s set' },
            ],
          },
        ],
        challenges: [
          challenge({
            state: 'upheld',
            outcome: {
              tolerancePoints: 3,
              original: { entryId: 'x', withXo: 100 },
              challenger: { entryId: 'y', withXo: 60 },
              deltaOriginal: 0,
              deltaChallenger: 40,
              revised: 60,
              decidedAt: 'z',
              why: 'the XO scored 60% on the challenger’s set, 40 points below its claim of 100% (more than 3)',
            },
          }),
        ],
      });
    if (path === `${base}/challenges` && method === 'POST')
      return reply(201, {
        challenge: challenge({ challengeId: 'chl_00000000000000c9', disputedEntryId: String(body?.['entryId']), claimed: 60 }),
      });
    if (path === `${base}/challenges` && method === 'GET')
      return reply(200, { challenges: calls.some((c) => c.path.endsWith('/verify')) ? [] : [challenge({})] });
    if (path === `${base}/challenges/chl_00000000000000c1/verify` && method === 'POST')
      return reply(202, {
        verification: {
          challengeId: 'chl_00000000000000c1',
          registryId: 'hr_0123456789abcdef',
          registryName: 'Acme',
          packageId: PKG,
          name: 'returns_desk',
          version: '1.0.0',
          model: 'ollama/m',
          state: 'fetching',
          runs: {},
          by: 'me',
          startedAt: 'x',
          updatedAt: 'x',
        },
      });
    if (path === `${base}/scores` && method === 'POST')
      return reply(201, {
        score: {
          entryId: 'sce_0000000000000009',
          model: 'ollama/m',
          withXo: 83.3,
          alone: 33.3,
          scored: 6,
          kind: 'claim',
          status: 'standing',
          certified: false,
          signedBy: null,
          reproduced: 0,
        },
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetchImpl, calls };
}

const ws = { workspaceId: 'ws_1', name: 'Consumer watchdog', role: 'admin' } as unknown as Workspace;

async function search(user: ReturnType<typeof userEvent.setup>) {
  const card = await screen.findByRole('region', { name: 'Registry Acme' });
  await user.type(within(card).getByLabelText('Search Acme'), 'returns');
  await user.click(within(card).getByRole('button', { name: 'Search' }));
  return { card, results: await within(card).findByRole('list', { name: 'Found in Acme' }) };
}

describe('X6: score checks', () => {
  it('a workspace sees how far a score can be trusted and its history, and challenges it with its own task set', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries workspace={ws} local={[]} onChanged={() => undefined} />
      </SessionProvider>,
    );
    const { results } = await search(user);
    expect(within(results).getByRole('list', { name: 'Published scores' })).toHaveTextContent(
      '60% with it, 50% alone on ollama/m · Certified by Verifier C after a challenge',
    );
    expect(calls.some((c) => c.path.endsWith('/scores'))).toBe(false);
    await user.click(within(results).getByText('Scores and challenges for returns_desk'));
    const history = await within(results).findByRole('list', { name: 'Score history of returns_desk' });
    expect(history).toHaveTextContent('Overturned');
    expect(history).toHaveTextContent('Self-reported, reproduced by an independent runner');
    expect(within(results).getByRole('list', { name: 'Challenges to returns_desk' })).toHaveTextContent(
      'Consumer watchdog challenged the claim of 100% with 5 tasks',
    );
    expect(within(results).getByRole('list', { name: 'Challenges to returns_desk' })).toHaveTextContent(
      '40 points below its claim of 100% (more than 3).',
    );

    await user.click(within(results).getByText('Challenge this score'));
    const form = within(results).getByRole('form', { name: 'Challenge the score of returns_desk' });
    const set = { items: [1, 2, 3, 4, 5].map((n) => ({ id: `H${n}`, category: 'c', input: `case ${n}`, expected: 'refund' })) };
    await user.upload(
      within(form).getByLabelText(/Your task set/),
      new File([JSON.stringify(set)], 'held-out.json', { type: 'application/json' }),
    );
    await user.type(within(form).getByLabelText('How the cases were made and checked'), 'Held-out cases checked by two leads.');
    await waitFor(() => expect(within(form).getByRole('button', { name: 'Open the challenge' })).toBeEnabled());
    await user.click(within(form).getByRole('button', { name: 'Open the challenge' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/challenges'))?.body).toEqual({
        packageId: PKG,
        entryId: 'sce_0000000000000003',
        taskSet: set,
        methodology: 'Held-out cases checked by two leads.',
        challenger: 'Consumer watchdog',
      }),
    );
    expect(await within(form).findByRole('status')).toHaveTextContent('Your challenge is open.');
  });

  it('a publisher publishes its score; a verified runner re-runs a waiting challenge and sees its outcome', async () => {
    const { fetchImpl, calls } = rig('runner');
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries
          workspace={ws}
          local={[{ id: PKG, name: 'returns_desk', version: '1.0.0' } as never]}
          onChanged={() => undefined}
        />
      </SessionProvider>,
    );
    const card = await screen.findByRole('region', { name: 'Registry Acme' });
    await user.selectOptions(within(card).getByLabelText('XO to publish to Acme'), PKG);
    await user.click(within(card).getByRole('button', { name: 'Publish its score' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/scores'))?.body).toEqual({ packageId: PKG }));
    expect(await within(card).findByRole('status')).toHaveTextContent(
      'returns_desk score is published to Acme: 83.3% with it, 33.3% alone on ollama/m (self-reported until an independent runner re-runs it).',
    );

    const waiting = await within(card).findByRole('list', { name: 'Challenges waiting in Acme' });
    expect(waiting).toHaveTextContent('returns_desk 1.0.0: Consumer watchdog disputes 100% on ollama/m with 5 tasks');
    await user.click(within(waiting).getByRole('button', { name: 'Re-run the challenge to returns_desk' }));
    const mine = await within(card).findByRole('list', { name: 'Your re-runs for Acme' });
    await waitFor(() => expect(mine).toHaveTextContent('Decided'));
    expect(mine).toHaveTextContent(
      'Claimed 100%; re-measured 100% on its own tasks and 60% on the challenger’s set: the challenge is upheld.',
    );
  });

  it('an organisation sets its tolerance, makes a runner token with the runner’s key, and ends a challenge whose set is invalid', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OrganizationPanel />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('Score checks'));
    const panel = await screen.findByLabelText('Score checks');
    expect(await within(panel).findByText('Verified runners: Verifier C.')).toBeInTheDocument();
    const tol = within(panel).getByLabelText('A re-measured score may differ by (points)');
    await user.clear(tol);
    await user.type(tol, '2.5');
    await user.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT' && c.path.endsWith('/verification'))?.body).toEqual({ tolerancePoints: 2.5 }),
    );

    const table = within(panel).getByRole('table', { name: 'Challenges to the catalogue’s scores, newest first' });
    expect(table).toHaveTextContent('Waiting for a runner');
    expect(table).toHaveTextContent('100% own tasks · 100% their set');
    await user.type(within(table).getByLabelText('What is wrong with the set challenging returns_desk'), 'Answers contradict the policy.');
    await user.click(within(table).getByRole('button', { name: 'The set is invalid' }));
    await user.click(within(panel).getByRole('button', { name: 'End the challenge' }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/invalid'))?.body).toEqual({ reason: 'Answers contradict the policy.' }));
    await waitFor(() =>
      expect(within(panel).getByRole('table', { name: 'Challenges to the catalogue’s scores, newest first' })).toHaveTextContent(
        'Ended: set invalid',
      ),
    );
    expect(within(panel).getByRole('table', { name: 'Each challenger’s record' })).toHaveTextContent('Consumer watchdog');

    // a runner token is made with the runner server's signing key
    await user.click(screen.getByText('XO catalogue'));
    const cat = screen.getByLabelText('XO catalogue');
    await user.type(within(cat).getByLabelText('Who the token is for'), 'Verifier D');
    await user.selectOptions(within(cat).getByLabelText('What the token may do'), 'runner');
    expect(within(cat).getByRole('button', { name: 'Make a token' })).toBeDisabled();
    await user.type(
      within(cat).getByLabelText('The runner server’s signing key'),
      '-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----',
    );
    await user.click(within(cat).getByRole('button', { name: 'Make a token' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/organizations/org_1/registry/tokens')?.body).toEqual({
        scope: 'runner',
        label: 'Verifier D',
        publicKeyPem: '-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----',
      }),
    );
  });
});
