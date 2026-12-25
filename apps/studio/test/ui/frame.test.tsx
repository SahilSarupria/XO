import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { chooseFromMenu, openScreen, workspaceReady, workspaceCard, openCreated } from './nav';
import { sectionOf } from '../../src/ui/sectionRoute';

async function open(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Claims Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Claims Ops');
  return user;
}

describe('app frame', () => {
  it('puts workspace, sections and account controls in the left panel, details on the right', async () => {
    await open(new FakeXo());
    const panel = screen.getByRole('complementary', { name: /xo forge/i });
    expect(within(panel).getByRole('navigation', { name: /^workspace$/i })).toBeInTheDocument();
    // Workspace, Settings, detail level and Sign out are behind the workspace card, not spread over the sidebar.
    expect(within(panel).getByRole('button', { name: /workspace menu/i })).toHaveAttribute('aria-haspopup', 'menu');
    expect(within(panel).queryByRole('button', { name: /sign out/i })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('group', { name: /detail level/i })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('combobox', { name: 'Workspace' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('main')).not.toBeInTheDocument();
    // S1-3: the page is named for the place, in the content area; the workspace's name is on the sidebar card.
    expect(screen.getByRole('main')).toContainElement(screen.getByRole('heading', { name: 'Home', level: 1 }));
    expect(panel).toContainElement(workspaceCard('Claims Ops'));
  });

  it('marks the current section in the sidebar', async () => {
    const user = await open(new FakeXo());
    const home = screen.getByRole('button', { name: 'Home' });
    expect(home).toHaveAttribute('aria-current', 'page');
    await openScreen(user, 'Work');
    expect(screen.getByRole('button', { name: 'Workflows' })).toHaveAttribute('aria-current', 'page');
    expect(home).not.toHaveAttribute('aria-current');
  });

  it('opens the panel from Menu on small screens and closes it after choosing a section', async () => {
    const user = await open(new FakeXo());
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    await openScreen(user, 'Work');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    await user.click(menu);
    await user.keyboard('{Escape}');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the first-run guide with the real current step, and nothing invented', async () => {
    await open(new FakeXo());
    const guide = await screen.findByRole('region', { name: 'Getting started' });
    const steps = within(guide).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    expect(steps[0]).toHaveAttribute('aria-current', 'step');
    expect(steps[1]).not.toHaveAttribute('aria-current');
    expect(within(steps[0]!).getByText('Connect one source')).toBeInTheDocument();
    // The same real step is offered once, in the Step 1 card.
    const start = screen.getByRole('region', { name: 'Step 1 of 4' });
    expect(within(start).getByRole('button', { name: /Connect a source/ })).toBeInTheDocument();
  });

  it('names the nine places as designed', async () => {
    await open(new FakeXo());
    const nav = screen.getByRole('navigation', { name: /^workspace$/i });
    const labels = within(nav)
      .getAllByRole('button')
      .map((b) => b.querySelector('.fx-item-label')?.textContent);
    // S1-3: eight places; Goals came with ADR 0102. Settings is one of them now (it is also still in the workspace menu).
    expect(labels).toEqual(['Home', 'Goals', 'Workflows', 'Approvals', 'Sources', 'Knowledge', 'XOs', 'Audit log', 'Settings']);
  });

  it('shows where you are in the sidebar, with no breadcrumb or mode badge, and keeps the page named for screen readers', async () => {
    const user = await open(new FakeXo());
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
    expect(screen.queryByText('User mode')).not.toBeInTheDocument();
    expect(workspaceCard('Claims Ops')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { name: 'Home', level: 1 })).toBeInTheDocument();
    await openScreen(user, 'Work');
    expect(screen.getByRole('button', { name: 'Workflows' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { name: 'Workflows', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current');
  });

  it('Workspaces lists the real workspaces, marks the current one, and can start a new one', async () => {
    const api = new FakeXo();
    const user = await open(api);
    await chooseFromMenu(user, 'All workspaces');
    expect(await screen.findByRole('heading', { name: 'Workspaces', level: 2 })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Your workspaces' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText('Current')).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: /^open/i })).not.toBeInTheDocument();
    expect(within(list).getByText('Your role:')).toBeInTheDocument();
    expect(within(list).getByText('Members:')).toBeInTheDocument();
    expect(within(list).queryByText('Declared region:')).not.toBeInTheDocument(); // none declared, so nothing is invented
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'New workspace' }));
    expect(await screen.findByLabelText(/workspace name/i)).toBeInTheDocument();
  });

  it('has Approvals and Audit log as separate sidebar sections, each keeping the route it always had', async () => {
    const user = await open(new FakeXo());
    await user.click(screen.getByRole('button', { name: /^approvals/i }));
    expect(screen.getByRole('button', { name: /^approvals/i })).toHaveAttribute('aria-current', 'page');
    expect(sectionOf(window.location)).toBe('tasks');
    await user.click(screen.getByRole('button', { name: /^audit log/i }));
    expect(sectionOf(window.location)).toBe('audit');
    expect(screen.getByRole('button', { name: /^audit log/i })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /^approvals/i })).not.toHaveAttribute('aria-current');
  });

  it('lights one sidebar item at a time: Activity, runs included, is the Audit log item’s place, and Workflows does not claim it', async () => {
    const user = await open(new FakeXo());
    await user.click(screen.getByRole('button', { name: /^audit log/i }));
    // Activity's other tab is the runs
    await user.click(within(screen.getByRole('main')).getByRole('tab', { name: 'Runs' }));
    expect(sectionOf(window.location)).toBe('activity');
    const lit = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'page');
    expect(lit.map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim())).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^audit log/i })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /^workflows/i })).not.toHaveAttribute('aria-current');
  });
});
