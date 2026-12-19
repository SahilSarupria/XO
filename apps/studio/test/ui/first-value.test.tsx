/**
 * U2 — the first-value path on Home: connect one source, see how XO sees the business, answer three of XO's questions where you
 * are, run one goal XO suggests. Every step's state is what the platform reports.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FirstValue, summaryOf, type FirstValueProps } from '../../src/ui/home/FirstValue';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const list = (id: string, name: string) => ({
  id,
  name,
  nameFrom: 'derived',
  aliases: [],
  documents: [{ filename: 'Book1.xlsx' }],
  records: 12,
  party: 'external',
  confirmed: false,
});
const q = (id: string, entityTypeId: string, other: string) => ({
  id,
  kind: 'same-things',
  about: { entityTypeId, otherEntityTypeId: other },
  question: `Are “${id}” lists the same things?`,
  why: 'they share a column',
  suggestions: [],
});

function rig(opts: { empty?: boolean; told?: number; questions?: number } = {}) {
  let told = opts.told ?? 0;
  let questions = opts.questions ?? 4;
  const posts: unknown[] = [];
  const body = () => ({
    organisation: {
      entityTypes: opts.empty === true ? [] : [list('et_1', 'Clients'), list('et_2', 'Accounts')],
      documentKinds:
        opts.empty === true ? [] : [{ id: 'dk_1', name: 'Contracts', nameFrom: 'derived', aliases: [], files: 5, examples: [] }],
      questions: Array.from({ length: questions }, (_, i) => q(`q${i + 1}`, 'et_1', 'et_2')),
    },
    said: [],
    statements: Array.from({ length: told }, (_, i) => ({
      claimId: `clm_${i}`,
      text: `said ${i}`,
      recordedAt: '2026-12-19T10:00:00.000Z',
    })),
  });
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    if (path === '/workspaces/ws_1/organisation') return reply(200, body());
    if (path === '/workspaces/ws_1/organisation/answers' && init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      told += 1;
      questions -= 1;
      return reply(200, body());
    }
    return reply(404, {});
  };
  return { fetchImpl, posts };
}

function show(r: ReturnType<typeof rig>, over: Partial<FirstValueProps> = {}) {
  const props: FirstValueProps = {
    workspaceId: 'ws_1',
    role: 'admin',
    hasSources: true,
    hasRun: false,
    suggestion: { label: 'Automate “Renewal reminders”', ask: 'Remind each client a month before renewal', fromBusiness: true },
    onConnect: vi.fn(),
    onSeeBusiness: vi.fn(),
    onStart: vi.fn(),
    ...over,
  };
  render(
    <SessionProvider apiKey="k" fetchImpl={r.fetchImpl} onSignOut={() => undefined}>
      <FirstValue {...props} />
    </SessionProvider>,
  );
  return props;
}

const steps = () => within(screen.getByRole('region', { name: 'Getting started' })).getAllByRole('listitem');

describe('first-value path (U2)', () => {
  it('an empty workspace starts at connecting one source, and asks nothing of the organisation yet', async () => {
    const r = rig();
    const fetchSpy = vi.fn(r.fetchImpl);
    const props = show({ ...r, fetchImpl: fetchSpy }, { hasSources: false });
    expect(steps()).toHaveLength(4);
    expect(steps()[0]).toHaveAttribute('aria-current', 'step');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Connect a source' }));
    expect(props.onConnect).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('while XO is still reading, it says so and claims nothing found', async () => {
    show(rig({ empty: true }));
    expect(await screen.findByText(/XO is reading what you connected/)).toBeInTheDocument();
    expect(steps()[1]).toHaveAttribute('aria-current', 'step');
  });

  it('shows what XO found, takes three answers in place, then suggests one goal to try', async () => {
    const r = rig({ told: 1 });
    const props = show(r);
    const user = userEvent.setup();
    expect(
      await screen.findByText(/XO found 2 lists \(Clients, Accounts\) and one kind of document \(Contracts\)\. It has 4 questions/),
    ).toBeInTheDocument();
    expect(steps()[2]).toHaveAttribute('aria-current', 'step');
    expect(steps()[2]!.textContent).toContain('(1 of 3)');
    await user.click(screen.getByRole('button', { name: 'Open how XO sees your business' }));
    expect(props.onSeeBusiness).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Ask me another' }));
    expect(screen.getByText('Are “q2” lists the same things?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, the same things' }));
    expect(await screen.findByText('Saved. XO treats them as the same things.')).toBeInTheDocument();
    expect(steps()[2]!.textContent).toContain('(2 of 3)');
    await user.click(screen.getByRole('button', { name: 'No, different things' }));
    expect(r.posts).toEqual([
      { about: 'same-things', entityTypeId: 'et_1', otherEntityTypeId: 'et_2', same: true },
      { about: 'same-things', entityTypeId: 'et_1', otherEntityTypeId: 'et_2', same: false },
    ]);

    // three told: the questions step is done and the suggested goal is offered
    expect(await screen.findByText(/From what XO found, it suggests:/)).toBeInTheDocument();
    expect(steps()[2]).toHaveAttribute('data-state', 'done');
    expect(steps()[3]).toHaveAttribute('aria-current', 'step');
    await user.click(screen.getByRole('button', { name: 'Try it' }));
    expect(props.onStart).toHaveBeenCalledWith('Remind each client a month before renewal');
  });

  it('the questions can be left for later; with no goal found in the business the person says what they want done', async () => {
    const props = show(rig(), { suggestion: undefined });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Answer later' }));
    await user.click(screen.getByRole('button', { name: 'Ask for an outcome' }));
    expect(props.onStart).toHaveBeenCalledWith('');
  });

  it('a viewer sees the questions but cannot answer them', async () => {
    show(rig(), { role: 'viewer' });
    expect(await screen.findByRole('button', { name: 'Yes, the same things' })).toBeDisabled();
  });

  it('summaryOf names at most three of each, then counts the rest', () => {
    const o = {
      things: ['A', 'B', 'C', 'D', 'E'].map((n) => ({ name: n })),
      documentKinds: [],
      questions: [],
    } as unknown as Parameters<typeof summaryOf>[0];
    expect(summaryOf(o)).toBe('XO found 5 lists (A, B, C and 2 more).');
  });
});
