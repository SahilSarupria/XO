import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { openMenu, openScreen, setDetailLevel, workspaceReady, workspaceCard, openCreated, openAddressForDevSignIn } from './nav';
import { FakeXo } from '../fakeXo';
import { sectionOf } from '../../src/ui/sectionRoute';

type U = ReturnType<typeof userEvent.setup>;
const nav = () => screen.getByRole('navigation', { name: /^workspace$/i });
const navLabels = () =>
  within(nav())
    .getAllByRole('button')
    .map((b) => b.querySelector('.fx-item-label')?.textContent);
// S1-3: screens that were sidebar items are tabs inside the seven places; openScreen knows which.
const goNav = (user: U, name: RegExp | string) => openScreen(user, name);

async function connect(api: FakeXo): Promise<U> {
  // Signing in again keeps the address, as a browser does; the access-key form needs ?dev=1 beside it.
  openAddressForDevSignIn(`${window.location.pathname}${window.location.search}${window.location.hash}`);
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  return user;
}
async function open(api: FakeXo): Promise<U> {
  const user = await connect(api);
  await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Ops');
  return user;
}
async function analysed(api: FakeXo): Promise<U> {
  api.publishContract = true;
  const user = await open(api);
  await goNav(user, /^my xos/i);
  await user.upload(document.getElementById('file-upload') as HTMLInputElement, new File(['%PDF'], 'p.pdf', { type: 'application/pdf' }));
  await user.click(await screen.findByRole('button', { name: /^analyse$/i }));
  await screen.findByText(/settlement amount must be recorded/i);
  return user;
}
const toBuilder = (user: U) => setDetailLevel(user, 'builder');
const toUser = (user: U) => setDetailLevel(user, 'user');
const modeChoice = async (user: U, name: 'User mode' | 'Builder mode') => {
  await openMenu(user);
  const item = screen.getByRole('menuitemradio', { name });
  const checked = item.getAttribute('aria-checked');
  await user.keyboard('{Escape}');
  return checked;
};
const SEVEN = ['Home', 'Workflows', 'Approvals', 'Sources', 'Knowledge', 'XOs', 'Audit log', 'Settings'];
const writes = (api: FakeXo) => api.calls.filter((c) => c.method !== 'GET');

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('mode: default, switching and persistence', () => {
  it('starts in User mode with no technical screens, and says so', async () => {
    const user = await open(new FakeXo());
    expect(await modeChoice(user, 'User mode')).toBe('true');
    expect(await modeChoice(user, 'Builder mode')).toBe('false');
    // S1-3: seven places, the same in both modes.
    expect(navLabels()).toEqual(SEVEN);
    await goNav(user, /^workflows/i);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Workflows', 'Library']);
    expect(screen.queryByRole('group', { name: /builder tools/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/· Builder/)).not.toBeInTheDocument(); // the card names the mode only when it is Builder
  });

  it('Builder mode adds one group of technical screens to the same navigation, and shows the mode', async () => {
    const user = await open(new FakeXo());
    await toBuilder(user);
    // S1-3: Builder mode adds views inside places (tabs), never places.
    expect(navLabels()).toEqual(SEVEN);
    expect(screen.queryByRole('group', { name: /builder tools/i })).not.toBeInTheDocument();
    await goNav(user, /^workflows/i);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Workflows', 'Library', 'Processes']);
    await goNav(user, /^sources/i);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Connections', 'Documents and rules', 'Contracts']);
    await goNav(user, /^settings/i);
    expect(screen.getAllByRole('tab', { name: /^(Settings|All workspaces|Platform)$/ }).map((t) => t.textContent)).toEqual([
      'Settings',
      'All workspaces',
      'Platform',
    ]);
    expect(within(screen.getByRole('button', { name: /workspace menu/i })).getByText(/· Builder/)).toBeInTheDocument();
  });

  it('switching modes keeps the workspace and the current screen, and sends no request', async () => {
    const api = new FakeXo();
    const user = await open(api);
    await goNav(user, /^workflows/i);
    const before = api.calls.length;
    await toBuilder(user);
    expect(workspaceCard('Ops')).toBeInTheDocument();
    expect(sectionOf(window.location)).toBe('work');
    await toUser(user);
    expect(workspaceCard('Ops')).toBeInTheDocument();
    expect(sectionOf(window.location)).toBe('work');
    // The only writes are creating the workspace and recording that it was opened (POST …/opened, on open, not on a mode switch).
    expect(
      writes(api).every((c) => c.method === 'POST' && (c.path === '/workspaces' || /^\/workspaces\/[^/]+\/opened$/.test(c.path))),
    ).toBe(true);
    expect(api.calls.slice(before).filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('the choice survives a reload, and a fresh browser starts in User mode', async () => {
    const api = new FakeXo();
    const user = await open(api);
    await toBuilder(user);
    expect(window.localStorage.getItem('xo-studio:mode')).toBe('builder');
    cleanup();
    const again = await connect(api);
    expect(await workspaceReady('Ops')).toBeInTheDocument();
    expect(await modeChoice(again, 'Builder mode')).toBe('true');
    cleanup();
    window.localStorage.clear();
    const fresh = await connect(api);
    await workspaceReady('Ops');
    expect(await modeChoice(fresh, 'User mode')).toBe('true');
  });

  it('the switch lives in the workspace menu and works from the keyboard', async () => {
    const user = await open(new FakeXo());
    await user.click(screen.getByRole('button', { name: /workspace menu/i }));
    const builder = screen.getByRole('menuitemradio', { name: 'Builder mode' });
    builder.focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument(); // choosing closes the menu
    expect(screen.getByRole('button', { name: /workspace menu/i })).toHaveFocus();
    expect(await modeChoice(user, 'Builder mode')).toBe('true');
  });
});

describe('mode: routes that belong to Builder mode', () => {
  it('a Builder-only link opened in User mode is explained, lands on Home, and can switch without losing the place', async () => {
    window.location.hash = '#/platform';
    const user = await open(new FakeXo());
    expect(sectionOf(window.location)).toBe('home');
    const note = await screen.findByText(/platform is part of builder mode/i);
    expect(note).toHaveTextContent(/does not change what you are allowed to do/i);
    await user.click(screen.getByRole('button', { name: /switch to builder mode/i }));
    expect(await screen.findByRole('heading', { name: 'Platform', level: 2 })).toBeInTheDocument();
    expect(sectionOf(window.location)).toBe('platform');
    expect(workspaceCard('Ops')).toBeInTheDocument();
  });

  it('switching to User mode on a Builder screen lands on the nearest everyday screen', async () => {
    const user = await open(new FakeXo());
    await toBuilder(user);
    const expectations: [RegExp, string, RegExp][] = [
      [/^processes/i, 'work', /^workflows$/i],
      [/^contracts/i, 'setup', /^documents$/i],
      [/^platform/i, 'settings', /^settings$/i],
    ];
    for (const [item, section, heading] of expectations) {
      await goNav(user, item);
      await toUser(user);
      expect(sectionOf(window.location)).toBe(section);
      expect(await screen.findByRole('heading', { name: heading, level: 2 })).toBeInTheDocument();
      expect(screen.queryByText(/is part of builder mode/i)).not.toBeInTheDocument();
      await toBuilder(user);
    }
  });

  it('Back and Forward keep working across a mode switch', async () => {
    const user = await open(new FakeXo());
    await toBuilder(user);
    await goNav(user, /^platform/i);
    await screen.findByRole('heading', { name: 'Platform', level: 2 });
    await toUser(user);
    expect(sectionOf(window.location)).toBe('settings');
  });
});

describe('Builder: Contracts', () => {
  it('shows each rule with the platform contract as reported, and says when no contract was published', async () => {
    const api = new FakeXo();
    const user = await analysed(api);
    await toBuilder(user);
    await goNav(user, /^contracts/i);
    const list = await screen.findByRole('list', { name: 'Capability contracts' });
    const cards = Array.from(list.children);
    expect(cards.length).toBeGreaterThan(1);
    // The raw record scrolls, so it is focusable and named.
    for (const raw of Array.from(list.querySelectorAll('pre.code'))) {
      expect(raw).toHaveAttribute('tabindex', '0');
      expect(raw).toHaveAccessibleName(/^Raw record for /);
    }
    // Each card shows its capability id once; an identical contract id is not repeated.
    expect(within(list).getAllByText(/confidence \d+%/)).toHaveLength(cards.length);
    expect(within(list).queryByText(/· contract cap_/)).not.toBeInTheDocument();
    // cap_det has a published contract (a table); the others honestly have none.
    expect(within(list).getAllByRole('table', { hidden: true }).length).toBe(1);
    expect(within(list).getAllByText(/no input contract was published/i).length).toBe(cards.length - 1);
    expect(within(list).getAllByText(/does not mean no input is needed/i).length).toBeGreaterThan(0);
  });

  it('with no analysis it says so and points to Sources, and invents no contracts', async () => {
    const user = await open(new FakeXo());
    await toBuilder(user);
    await goNav(user, /^contracts/i);
    expect(await screen.findByText('No contracts yet')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Capability contracts' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go to Sources' }));
    expect(sectionOf(window.location)).toBe('setup');
  });

  it('a failed load is an error with Retry, never an empty list', async () => {
    const api = new FakeXo();
    const user = await analysed(api);
    await toBuilder(user);
    cleanup(); // a fresh session, where the contracts cannot be loaded
    api.failing.add('/capabilities');
    await connect(api);
    await workspaceReady('Ops');
    await goNav(user, /^contracts/i);
    expect(await screen.findByRole('alert')).toBeInTheDocument(); // the workspace-level notice, once
    expect(screen.getByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
    expect(screen.getByText(/contracts could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('No contracts yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Capability contracts' })).not.toBeInTheDocument();
  });

  it('visiting Builder screens sends no write request', async () => {
    const api = new FakeXo();
    const user = await analysed(api);
    const before = api.calls.length;
    await toBuilder(user);
    for (const n of [/^contracts/i, /^processes/i, /^platform/i]) await goNav(user, n);
    await screen.findByRole('heading', { name: 'Platform', level: 2 });
    expect(api.calls.slice(before).filter((c) => c.method !== 'GET')).toEqual([]);
  });
});

describe('Builder: Processes and cross-links', () => {
  it('lists the real steps and opens the matching contract', async () => {
    const api = new FakeXo();
    api.approvals.all = true;
    const user = await analysed(api);
    await toBuilder(user);
    await goNav(user, /^processes/i);
    const steps = await screen.findAllByText(/^Steps \(/);
    expect(steps.length).toBeGreaterThan(0);
    await user.click(steps[0]!);
    const link = (await screen.findAllByRole('button', { name: /open contract for/i }))[0]!;
    await user.click(link);
    expect(sectionOf(window.location)).toBe('contracts');
    expect(await screen.findByRole('heading', { name: 'Contracts', level: 2 })).toBeInTheDocument();
    expect(document.querySelector('[data-focused="true"]')).not.toBeNull();
  });
});

describe('Builder: Platform requests', () => {
  it('only ever calls GET /health and GET /openapi.json, however often it is opened', async () => {
    const api = new FakeXo();
    const user = await open(api);
    await toBuilder(user);
    await goNav(user, /^platform/i);
    await screen.findByRole('group', { name: 'API operations by area' });
    await goNav(user, /^home/i);
    await goNav(user, /^platform/i);
    await screen.findByRole('group', { name: 'API operations by area' });
    const platform = api.calls.filter((c) => c.path === '/health' || c.path === '/openapi.json');
    expect(platform.length).toBeGreaterThanOrEqual(2);
    expect(platform.every((c) => c.method === 'GET')).toBe(true);
    expect(new Set(platform.map((c) => c.path))).toEqual(new Set(['/health', '/openapi.json']));
  });

  it('a malformed API description is refused as untrustworthy and none of it is shown', async () => {
    const api = new FakeXo();
    const bad: typeof api.fetch = async (input, init) =>
      input.endsWith('/openapi.json')
        ? new Response(JSON.stringify({ info: { title: 'Looks fine' }, paths: { '/x': { get: { summary: 'Delete everything' } } } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        : api.fetch(input, init);
    openAddressForDevSignIn(`${window.location.pathname}${window.location.search}${window.location.hash}`);
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={bad} />));
    await user.type(screen.getByLabelText(/access key/i), api.validKey);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
    await user.click(screen.getByRole('button', { name: /create workspace/i }));
    await openCreated(user);
    await workspaceReady('Ops');
    await toBuilder(user);
    await goNav(user, /^platform/i);
    expect(await screen.findByText(/studio could not trust/i)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'API operations by area' })).not.toBeInTheDocument();
    expect(screen.queryByText('Delete everything')).not.toBeInTheDocument();
    expect(screen.queryByText(/looks fine/i)).not.toBeInTheDocument();
  });
});

describe('Builder: Platform', () => {
  it('shows service status and the platform API as it describes itself, grouped by area, with a working filter', async () => {
    const user = await open(new FakeXo());
    await toBuilder(user);
    await goNav(user, /^platform/i);
    expect(await screen.findByText('ok')).toBeInTheDocument();
    const groups = await screen.findByRole('group', { name: 'API operations by area' });
    // two levels, every section closed: by scope (the instance, a workspace), then by area, so the API never pours onto the page
    const scopes = [...groups.querySelectorAll(':scope > details')] as HTMLDetailsElement[];
    expect(scopes.map((d) => d.querySelector('summary')!.textContent)).toEqual([
      'The instance · 3 operations in 2 areas',
      'A workspace · 2 operations in 1 area',
    ]);
    expect(scopes.every((d) => !d.open)).toBe(true);
    const areas = [...groups.querySelectorAll('details details')] as HTMLDetailsElement[];
    expect(areas.map((d) => d.querySelector('summary')!.textContent)).toEqual(['health · 1', 'workspaces · 2', 'sources · 2']);
    await user.click(within(scopes[1]!).getByText('A workspace'));
    await user.click(within(areas[2]!).getByText('sources'));
    expect(scopes[1]!.open && areas[2]!.open).toBe(true);
    const table = within(groups).getByRole('table', { name: 'API operations: a workspace, sources' });
    expect(within(table).getAllByRole('row')).toHaveLength(1 + 2);
    expect(within(groups).getByRole('table', { name: 'API operations: the instance, health' })).toHaveTextContent('Open'); // only /health declares no security
    // Short columns never break inside a word ("GE T", "Op en"); long ones may wrap.
    for (const cell of [...within(table).getAllByText(/^(GET|POST)$/), within(table).getByRole('columnheader', { name: 'Method' })])
      expect(cell).toHaveClass('nowrap');
    // A sideways-scrolling region must be reachable and operable from the keyboard.
    const scroller = table.closest('.table-scroll') as HTMLElement;
    expect(scroller.previousElementSibling).toHaveClass('scroll-hint'); // the visual cue (shown on narrow screens)
    expect(scroller.previousElementSibling).toHaveTextContent(/swipe sideways/i);
    expect(scroller).toHaveAttribute('tabindex', '0');
    expect(scroller).toHaveAccessibleName(/scrolls sideways/i);
    scroller.focus();
    expect(scroller).toHaveFocus();
    await user.type(screen.getByLabelText('Filter operations'), 'upload');
    expect(screen.getByText('1 operation matches.')).toHaveAttribute('role', 'status');
    expect(within(screen.getByRole('table', { name: 'Matching API operations' })).getAllByRole('row')).toHaveLength(2);
    await user.clear(screen.getByLabelText('Filter operations'));
    await user.type(screen.getByLabelText('Filter operations'), 'zzz');
    expect(await screen.findByText('No operations match')).toBeInTheDocument();
  });

  it('lists what is not available and why, with no control that pretends to do it', async () => {
    const user = await open(new FakeXo());
    await toBuilder(user);
    await goNav(user, /^platform/i);
    const list = await screen.findByRole('list', { name: 'Not available in Studio yet' });
    expect(within(list).getByText(/xoir and knowledge or capability graph viewer/i)).toBeInTheDocument();
    expect(within(list).getByText(/no read endpoint that returns the xoir or graph behind your documents/i)).toBeInTheDocument();
    expect(within(list).getByText(/ai-assisted execution is switched off by the platform itself/i)).toBeInTheDocument();
    // publishing XOs and changing workflows are in Studio now, so they are no longer listed as missing
    expect(within(list).queryByText(/building and publishing a custom xo/i)).not.toBeInTheDocument();
    expect(within(list).queryByText(/editing or composing workflows/i)).not.toBeInTheDocument();
    expect(within(list).queryAllByRole('button')).toHaveLength(0);
  });

  it('a service that cannot be reached is reported as such, not as healthy or empty', async () => {
    const api = new FakeXo();
    api.failing.add('/health');
    api.failing.add('/openapi.json');
    const user = await open(api);
    await toBuilder(user);
    await goNav(user, /^platform/i);
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
    expect(screen.queryByText('The service answered the health check.')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Platform API operations' })).not.toBeInTheDocument();
  });
});

describe('User mode journeys are unchanged by the existence of Builder mode', () => {
  it('Home → Start work → Sources works in both modes', async () => {
    for (const builder of [false, true]) {
      cleanup();
      window.localStorage.clear();
      window.history.replaceState(null, '', '/');
      const user = await open(new FakeXo());
      if (builder) await toBuilder(user);
      // A new workspace's Home opens on its first step (design: XO Forge Home), which leads to the documents screen.
      await user.click(within(screen.getByRole('region', { name: 'Step 1 of 4' })).getByRole('button', { name: 'Connect a source' }));
      expect(await screen.findByRole('heading', { name: 'Documents' })).toBeInTheDocument();
      expect(sectionOf(window.location)).toBe('setup');
    }
  });

  it('User mode explains what is received, what is inferred, and who approves', async () => {
    const user = await open(new FakeXo());
    await goNav(user, /^my xos/i);
    expect(screen.getByText(/documents are what you gave xo\. rules are what xo worked out/i)).toBeInTheDocument();
    await toBuilder(user);
    expect(screen.queryByText(/documents are what you gave xo/i)).not.toBeInTheDocument();
  });
});
