import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { App } from '../../src/ui/App';
import { ChooseWorkspace } from '../../src/ui/ChooseWorkspace';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { workspaceReady } from './nav';

const claims = {
  workspaceId: 'ws_a',
  name: 'Claims Ops',
  createdAt: '2026-10-01T09:00:00Z',
  kind: 'team',
  role: 'viewer',
  isOwner: false,
  memberCount: 3,
};
const renewals = {
  workspaceId: 'ws_b',
  name: 'Renewals',
  createdAt: '2026-10-02T09:00:00Z',
  lastOpenedAt: '2026-11-30T09:00:00Z',
  kind: 'team',
  role: 'admin',
  isOwner: true,
  region: 'in-mumbai',
};
const two = () => [{ ...claims }, { ...renewals }];

const handlers = () => ({ onOpen: vi.fn(), onCreate: vi.fn(), onSwitchAccount: vi.fn(), onSkipNext: vi.fn(), onLeave: vi.fn() });
const show = (over: Partial<Parameters<typeof ChooseWorkspace>[0]> = {}) => {
  const h = handlers();
  const view = render(<ChooseWorkspace workspaces={two() as never} skipNext {...h} {...over} />);
  return { ...h, ...view };
};

async function signIn(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  return user;
}

describe('Choose a workspace screen', () => {
  it('puts the last opened workspace first, and shows only what the platform provided', () => {
    show({ greeting: 'Priya', email: 'priya@lawfirm.com' });
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome back, Priya' })).toHaveFocus();
    expect(screen.getByRole('button', { name: /^Open Renewals, last opened/ })).toHaveTextContent('Mumbai');
    const other = screen.getByRole('button', { name: 'Open Claims Ops' });
    expect(other).toHaveTextContent('3 members');
    expect(other).toHaveTextContent('Not opened yet');
    expect(screen.getByText('priya@lawfirm.com')).toBeInTheDocument();
    expect(screen.queryByText(/offline|private server/i)).not.toBeInTheDocument();
  });

  it('opens by click and by number key, and Create / Switch account / the skip choice call their handlers', async () => {
    const user = userEvent.setup();
    const h = show();
    await user.keyboard('2');
    expect(h.onOpen).toHaveBeenCalledWith('ws_a', 'open');
    await user.click(screen.getByRole('button', { name: /create a workspace/i }));
    expect(h.onCreate).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Switch account' }));
    expect(h.onSwitchAccount).toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: /skip this screen and open Renewals/i }));
    expect(h.onSkipNext).toHaveBeenCalledWith(false);
  });

  it('offers in each menu only what the person can do there', async () => {
    const user = userEvent.setup();
    const h = show();
    await user.click(screen.getByRole('button', { name: 'Options for Renewals' }));
    expect(screen.getAllByRole('menuitem').map((e) => e.textContent)).toEqual(['Members', 'Settings']);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Options for Claims Ops' }));
    expect(screen.getAllByRole('menuitem').map((e) => e.textContent)).toEqual(['Members', 'Leave workspace']);
    await user.click(screen.getByRole('menuitem', { name: 'Leave workspace' }));
    expect(h.onLeave).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws_a' }));
  });

  it('has no accessibility violations on the list, the create form and the first-time screen', async () => {
    const rules = { rules: { 'color-contrast': { enabled: false } } };
    const ids = async (el: Element) => (await axe.run(el, rules)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`);
    const { container, unmount } = show({ invitations: [{ invitationId: 'i1', workspaceId: 'w9', workspaceName: 'HR', role: 'viewer' }] });
    expect(await ids(container)).toEqual([]);

    unmount(); // one screen in the document at a time
    const user = userEvent.setup();
    const api = new FakeXo();
    const app = render(withShell(<App fetchImpl={api.fetch} />));
    await user.type(within(app.container).getByLabelText(/access key/i), api.validKey);
    await user.click(within(app.container).getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Welcome to XO Forge' });
    expect(await ids(app.container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: /more options/i }));
    expect(await ids(app.container)).toEqual([]);
  });
});

describe('Arriving', () => {
  it('shows the list when nothing has been opened, opens the one chosen and records it', async () => {
    const api = new FakeXo();
    api.workspaces.push({ ...claims }, { ...renewals, lastOpenedAt: undefined as never });
    const user = await signIn(api);
    await user.click(await screen.findByRole('button', { name: /^Open Claims Ops/ }));
    expect(await workspaceReady('Claims Ops')).toBeInTheDocument();
    expect(api.opened).toContain('ws_a');
    expect(window.location.pathname).toContain('ws_a');
  });

  it('skips to the last opened workspace, unless the person turned that off', async () => {
    const api = new FakeXo();
    api.workspaces.push(...two());
    await signIn(api);
    expect(await workspaceReady('Renewals')).toBeInTheDocument();
  });

  it('does not skip when the person turned it off', async () => {
    window.localStorage.setItem('xo.studio.skipChooser', '0');
    const api = new FakeXo();
    api.workspaces.push(...two());
    await signIn(api);
    expect(await screen.findByRole('button', { name: /^Open Renewals/ })).toBeInTheDocument();
  });

  it('does not interrupt a person who has exactly one workspace', async () => {
    const api = new FakeXo();
    api.workspaces.push({ ...claims });
    await signIn(api);
    expect(await workspaceReady('Claims Ops')).toBeInTheDocument();
  });

  it('opens Members from the menu', async () => {
    window.localStorage.setItem('xo.studio.skipChooser', '0');
    const api = new FakeXo();
    api.workspaces.push(...two());
    const user = await signIn(api);
    await user.click(await screen.findByRole('button', { name: 'Options for Renewals' }));
    await user.click(screen.getByRole('menuitem', { name: 'Members' }));
    expect(await screen.findByRole('tab', { name: 'Members', selected: true })).toBeInTheDocument();
  });
});

describe('Invitations and leaving, with Undo', () => {
  const invitation = { invitationId: 'inv_1', workspaceId: 'ws_f', workspaceName: 'Finance Audit', role: 'reviewer' };

  it('is not sent when undone', async () => {
    const api = new FakeXo();
    api.workspaces.push({ ...claims });
    api.myInvitations = [invitation];
    const user = await signIn(api);
    await user.click(await screen.findByRole('button', { name: 'Accept invitation to Finance Audit' }));
    expect(screen.getByRole('button', { name: 'Open Finance Audit' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByRole('button', { name: 'Open Finance Audit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept invitation to Finance Audit' })).toBeInTheDocument();
    expect(api.answered).toEqual([]);
  });

  it('is sent as soon as the person moves on', async () => {
    const api = new FakeXo();
    api.workspaces.push({ ...claims });
    api.myInvitations = [invitation];
    const user = await signIn(api);
    await user.click(await screen.findByRole('button', { name: 'Accept invitation to Finance Audit' }));
    await user.click(screen.getByRole('button', { name: 'Open Finance Audit' }));
    expect(await workspaceReady('Finance Audit')).toBeInTheDocument();
    expect(api.answered).toEqual(['accept inv_1']);
  });

  it('declines and leaves after the Undo time has passed', async () => {
    window.localStorage.setItem('xo.studio.skipChooser', '0');
    const api = new FakeXo();
    api.workspaces.push(...two());
    api.myInvitations = [invitation];
    const user = await signIn(api);
    await user.click(await screen.findByRole('button', { name: 'Decline invitation to Finance Audit' }));
    await user.click(screen.getByRole('button', { name: 'Options for Claims Ops' }));
    await user.click(screen.getByRole('menuitem', { name: 'Leave workspace' }));
    expect(screen.queryByRole('button', { name: 'Open Claims Ops' })).not.toBeInTheDocument();
    await waitFor(() => expect(api.answered).toEqual(['decline inv_1', 'left ws_a']), { timeout: 8000 });
  }, 15000);
});

describe('Create a workspace', () => {
  it('checks the name and the invites before sending anything', async () => {
    window.localStorage.setItem('xo.studio.skipChooser', '0');
    const api = new FakeXo();
    api.me = { email: 'priya@lawfirm.com' };
    api.workspaces.push(...two());
    const user = await signIn(api);
    await user.click(await screen.findByRole('button', { name: /create a workspace/i }));
    await user.type(screen.getByLabelText('Workspace name'), 'renewals');
    await user.type(screen.getByLabelText('Teammate email'), 'ananya@lawfirm{Enter}');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));
    const summary = screen.getByRole('alert');
    expect(summary).toHaveTextContent('2 things to fix');
    expect(summary).toHaveTextContent('already have a workspace called');
    expect(summary).toHaveTextContent('looks incomplete');
    expect(api.workspaces).toHaveLength(2);
    expect(within(screen.getByLabelText('Role')).queryByRole('option', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('turns invitations off for a personal workspace', async () => {
    const api = new FakeXo();
    const user = await signIn(api);
    await user.click(await screen.findByRole('button', { name: /more options/i }));
    await user.click(screen.getByRole('radio', { name: /^Personal/ }));
    expect(screen.getByLabelText('Teammate email')).toBeDisabled();
    expect(screen.getByText(/switch to team to invite people/i)).toBeInTheDocument();
  });
});
