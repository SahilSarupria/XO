/**
 * M6 — the help centre: the three topics customers need first are there, every place an article sends people to is one of
 * Studio's places, search finds by every word, `/help/<article>` is a page anyone can open, and the sidebar's Help opens it beside
 * the work.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HELP_ARTICLES, articleById, searchHelp } from '../../src/help/articles';
import { HelpCentre, HelpPage, helpRoute } from '../../src/ui/HelpCentre';
import { PLACES } from '../../src/ui/places';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openCreated, workspaceReady } from './nav';

beforeEach(() => window.localStorage.clear());
afterEach(() => window.history.replaceState(null, '', '/'));

describe('help centre (M6)', () => {
  it('covers getting started, how XO decides and privacy; every article is whole and points at real places', () => {
    for (const id of ['getting-started', 'how-xo-decides', 'privacy']) expect(articleById(id), id).toBeDefined();
    const places = new Set([...PLACES.map((p) => p.label), 'Library']);
    const ids = new Set(HELP_ARTICLES.map((a) => a.id));
    expect(ids.size).toBe(HELP_ARTICLES.length);
    for (const a of HELP_ARTICLES) {
      expect(a.sections.length, a.id).toBeGreaterThan(0);
      for (const p of a.places) expect(places.has(p), `${a.id} names “${p}”`).toBe(true);
      for (const r of a.related) expect(ids.has(r), `${a.id} relates to “${r}”`).toBe(true);
      for (const s of a.sections)
        expect((s.paragraphs ?? []).length + (s.steps ?? []).length + (s.points ?? []).length, `${a.id}: ${s.heading}`).toBeGreaterThan(0);
    }
  });

  it('search needs every word, and ranks a title above a passing mention', () => {
    expect(searchHelp('').length).toBe(HELP_ARTICLES.length);
    expect(searchHelp('privacy')[0]!.id).toBe('privacy');
    expect(searchHelp('invitation link').map((a) => a.id)).toEqual(['roles']);
    expect(searchHelp('zebra crossing')).toEqual([]);
  });

  it('lists topics by group, opens an article with its related ones, and says when nothing matches', async () => {
    const user = userEvent.setup();
    render(<HelpCentre />);
    expect(screen.getByRole('region', { name: 'Start here' })).toHaveTextContent('Getting started');
    await user.type(screen.getByLabelText('Search help'), 'who may email');
    expect(screen.queryByRole('button', { name: /Getting started/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Privacy in plain words/ }));
    expect(screen.getByRole('heading', { level: 2, name: 'Privacy in plain words' })).toBeInTheDocument();
    expect(screen.getByText(/XO replaces names, addresses, phone numbers and identifiers with their kind/)).toBeInTheDocument();
    await user.click(within(screen.getByRole('navigation', { name: 'Related help' })).getByRole('button', { name: 'Members and roles' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Members and roles' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '← All help topics' }));
    await user.clear(screen.getByLabelText('Search help'));
    await user.type(screen.getByLabelText('Search help'), 'zebra');
    expect(screen.getByRole('status')).toHaveTextContent('Nothing in help matches “zebra”');
  });

  it('/help/<article> is a page for anyone; moving between articles keeps the address', async () => {
    expect(helpRoute('/help')).toEqual({});
    expect(helpRoute('/help/privacy')).toEqual({ article: 'privacy' });
    expect(helpRoute('/w/ws_1/home')).toBeUndefined();
    const user = userEvent.setup();
    let left = false;
    render(<HelpPage article="how-xo-decides" signedIn={false} onLeave={() => (left = true)} />);
    expect(screen.getByRole('heading', { level: 2, name: 'How XO decides' })).toBeInTheDocument();
    expect(document.title).toBe('How XO decides · XO help');
    await user.click(within(screen.getByRole('navigation', { name: 'Related help' })).getByRole('button', { name: /Approvals/ }));
    expect(window.location.pathname).toBe('/help/approvals');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(left).toBe(true);
  });

  it('the app shows help at /help without signing in, and the sign-in page links to it', async () => {
    window.history.replaceState(null, '', '/help/getting-started');
    const api = new FakeXo();
    const user = userEvent.setup();
    const { unmount } = render(withShell(<App fetchImpl={api.fetch} />));
    expect(await screen.findByRole('heading', { level: 2, name: 'Getting started' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(window.location.pathname).toBe('/');
    expect(await screen.findByRole('link', { name: 'getting started' })).toHaveAttribute('href', '/help/getting-started');
    unmount();
  });

  it('the sidebar’s Help opens the help centre beside the work, and it closes again', async () => {
    const api = new FakeXo();
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={api.fetch} />));
    await user.type(screen.getByLabelText(/access key/i), api.validKey);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
    await user.click(screen.getByRole('button', { name: /create workspace/i }));
    await openCreated(user);
    await workspaceReady('Ops');
    await user.click(screen.getAllByRole('button', { name: 'Help' })[0]!);
    const sheet = await screen.findByRole('dialog', { name: 'Help' });
    await user.click(within(sheet).getByRole('button', { name: /Getting started/ }));
    expect(within(sheet).getByRole('heading', { level: 2, name: 'Getting started' })).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: 'Open help in its own page' })).toHaveAttribute('href', '/help/getting-started');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Help' })).not.toBeInTheDocument();
  });
});
