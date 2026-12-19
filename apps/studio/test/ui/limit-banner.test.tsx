/** U7: a line on every screen before a plan limit stops work, and when one has. */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LimitBanner } from '../../src/ui/LimitBanner';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function rig(used: number, status = 200) {
  const paths: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    paths.push(path);
    if (path === '/organizations/org_1/usage')
      return status === 200
        ? reply(200, {
            plan: 'team',
            planName: 'Team',
            month: '2026-12',
            meters: [{ limit: 'storageBytes', used, allowed: 1000 * 1024 * 1024 }],
          })
        : reply(status, { error: { code: 'RUNTIME_PERMISSION_DENIED', message: 'not a member' } });
    return reply(404, {});
  };
  const onOpen = vi.fn();
  return { paths, onOpen, fetchImpl };
}

describe('limit banner (U7)', () => {
  it('near a limit: says how close and what happens at it; can be put away for now; opens the plan', async () => {
    const r = rig(900 * 1024 * 1024);
    render(
      <SessionProvider apiKey="k" fetchImpl={r.fetchImpl} onSignOut={() => undefined}>
        <LimitBanner workspaceId="ws_1" orgId="org_1" onOpen={r.onOpen} />
      </SessionProvider>,
    );
    expect(await screen.findByText('Near a plan limit')).toBeInTheDocument();
    expect(screen.getByText('Near a plan limit').closest('.k-banner')!.textContent).toContain(
      'Storage: 900.0 MB of 1000.0 MB used (90%). At the limit, new files will not be accepted.',
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'See plan and usage' }));
    expect(r.onOpen).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText('Near a plan limit')).toBeNull();
  });

  it('a reached limit stays: there is nothing to put away', async () => {
    const r = rig(1000 * 1024 * 1024);
    render(
      <SessionProvider apiKey="k" fetchImpl={r.fetchImpl} onSignOut={() => undefined}>
        <LimitBanner workspaceId="ws_1" orgId="org_1" onOpen={r.onOpen} />
      </SessionProvider>,
    );
    expect(await screen.findByText('A plan limit is reached')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
  });

  it('claims nothing when usage cannot be read, and asks nothing for a workspace outside an organisation', async () => {
    const r = rig(1000 * 1024 * 1024, 403);
    const { rerender } = render(
      <SessionProvider apiKey="k" fetchImpl={r.fetchImpl} onSignOut={() => undefined}>
        <LimitBanner workspaceId="ws_1" orgId="org_1" onOpen={r.onOpen} />
      </SessionProvider>,
    );
    await vi.waitFor(() => expect(r.paths).toContain('/organizations/org_1/usage'));
    expect(document.querySelector('.k-banner')).toBeNull();
    const before = r.paths.length;
    rerender(
      <SessionProvider apiKey="k" fetchImpl={r.fetchImpl} onSignOut={() => undefined}>
        <LimitBanner workspaceId="ws_2" orgId={undefined} onOpen={r.onOpen} />
      </SessionProvider>,
    );
    expect(document.querySelector('.k-banner')).toBeNull();
    expect(r.paths.length).toBe(before);
  });
});
