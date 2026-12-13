import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { greetingFor } from '../../src/ui/home/parts';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { chooseFromMenu, openMenu, openScreen, workspaceReady, openCreated } from './nav';
import { sectionOf } from '../../src/ui/sectionRoute';

async function open(): Promise<ReturnType<typeof userEvent.setup>> {
  const api = new FakeXo();
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Ops');
  return user;
}
beforeEach(() => window.localStorage.clear());

describe('greeting', () => {
  it('names the part of the day and the person by their first name', () => {
    expect(greetingFor(new Date(2026, 9, 19, 9), 'Priya')).toBe('Good morning, Priya');
    expect(greetingFor(new Date(2026, 9, 19, 14), undefined)).toBe('Good afternoon');
    expect(greetingFor(new Date(2026, 9, 19, 21), 'Priya')).toMatch(/Good evening/);
  });
});

describe('workspace menu', () => {
  it('holds workspace, Settings, detail level and Sign out; Escape closes it and returns focus to the card', async () => {
    const user = await open();
    const menu = await openMenu(user);
    for (const name of ['+ New workspace', 'All workspaces', 'Settings', 'Sign out'])
      expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', { name: 'Ops' })).toHaveAttribute('aria-checked', 'true');
    expect(within(menu).getByRole('menuitemradio', { name: 'User mode' })).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /workspace menu/i })).toHaveFocus();
  });
  it('Settings opens from it, with General first, and Sign out ends the session', async () => {
    const user = await open();
    await chooseFromMenu(user, 'Settings');
    expect(sectionOf(window.location)).toBe('settings');
    const tabs = screen.getByRole('tablist', { name: 'Settings sections' });
    expect(within(tabs).getAllByRole('tab')[0]).toHaveTextContent('General');
    await user.click(within(tabs).getByRole('tab', { name: 'Models and runtime' }));
    expect(await screen.findByRole('heading', { name: 'Runtime status' })).toBeInTheDocument();
    expect(await screen.findByText(/Air-gapped mode/)).toBeInTheDocument();
    // Offered only where the platform says it can honour it: the default deployment runs on this machine.
    expect(await screen.findByRole('radio', { name: /Private server/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /This computer/ })).toBeEnabled();
    await chooseFromMenu(user, 'Sign out');
    // Signing out lands on the sign-in page. The development access-key form is not part of it unless the address asks for it.
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByText(/Ops/)).not.toBeInTheDocument();
  });
});

describe('Library, Audit log and Home as designed', () => {
  it('Library filters are All, Installed and Made by me; with nothing published it says so instead of showing invented entries', async () => {
    const user = await open();
    await openScreen(user, 'Library');
    const filters = screen.getByRole('group', { name: 'Filter the library' });
    expect(
      within(filters)
        .getAllByRole('button')
        .map((b) => b.textContent?.replace(/\s*\d+$/, '')),
    ).toEqual(['All', 'Installed', 'Made by me']);
    expect(await screen.findByText('No XOs here yet')).toBeInTheDocument();
    expect(screen.queryByText('Sample')).not.toBeInTheDocument(); // nothing fabricated next to real entries
    await user.click(within(filters).getByRole('button', { name: /Made by me/ }));
    expect(screen.getByText('No XOs here yet')).toBeInTheDocument();
  });
  it('Audit log reads the platform log: filter chips, export as evidence, real Roles and Integrity, no invented retention', async () => {
    const user = await open();
    await openScreen(user, 'Audit log');
    const chips = screen.getByRole('group', { name: 'Filter events' });
    expect(within(chips).getByRole('button', { name: 'All events' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(chips).getByRole('button', { name: 'Access denied' })).not.toHaveAttribute('aria-disabled');
    expect(await screen.findByRole('table', { name: 'Audit events' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export evidence (JSON)' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /SOC 2/ })).not.toBeInTheDocument(); // an export is evidence, not a certification
    const side = screen.getByRole('complementary', { name: 'Roles and integrity' });
    expect(await within(side).findByText('Chain intact')).toBeInTheDocument();
    expect(within(side).getByText(/tamper-evident, not tamper-proof/)).toBeInTheDocument();
    expect(within(side).getByText(/no policy has been declared by the operator/)).toBeInTheDocument();
    expect(within(side).queryByText(/\d+ years/)).not.toBeInTheDocument(); // no invented retention
  });
  it('Home greets the person, and shows counts only when there is work to count', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: /^Good (morning|afternoon|evening)/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /need you/ })).not.toBeInTheDocument();
  });
});
