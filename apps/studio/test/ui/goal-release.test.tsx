/**
 * G2j in Studio: a design whose kind of goal has not passed its release test says so; where the instance enforces the test, it
 * cannot be used yet.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Compose } from '../../src/ui/ComposeDesigns';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const design = (gate: 'warn' | 'enforce') => ({
  designId: 'wd_1',
  digest: 'dg-1',
  name: 'Timetable news',
  goal: 'Email each member in Pune about the new timetable',
  trace: {
    kind: 'plan',
    origin: 'goal',
    steps: ['Read the rows of “Members”', 'Keep only rows whose “City” is “Pune”', 'Draft one email per address, to “Email”'],
    evidence: [],
    warnings: [],
    notBuilt: [],
    preview: [],
    plan: { message: { to: 'Email', subject: 'New timetable', body: 'Hello {Member},', attach: false, send: true } },
    release: {
      gate,
      released: false,
      approvable: gate !== 'enforce',
      kinds: [{ kind: 'message', released: false, why: 'its goals are synthetic: only real goals release a kind' }],
    },
  },
});

async function open(gate: 'warn' | 'enforce') {
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    if (path === '/workspaces/w1/compositions')
      return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'XO cannot build this kind of workflow yet.' } });
    if (path === '/workspaces/w1/workflow-designs' && init?.method === 'POST') return reply(201, { designs: [design(gate)] });
    if (path === '/workspaces/w1/constructed-workflows') return reply(200, { workflows: [] });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${path}` } });
  };
  const user = userEvent.setup();
  render(
    <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
      <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
    </SessionProvider>,
  );
  await user.type(screen.getByLabelText('What should the workflow do?'), 'Email each member in Pune about the new timetable');
  await user.click(screen.getByRole('button', { name: 'Find a way' }));
  return within(await screen.findByRole('article', { name: 'Timetable news' }));
}

describe('G2j: the release test of a kind of work', () => {
  it('says the kind has not passed its test, and the workflow can still be used', async () => {
    const card = await open('warn');
    const test = within(card.getByRole('group', { name: 'Release test' }));
    expect(test.getByText('Not yet passed')).toBeInTheDocument();
    expect(test.getByText(/^Writing to each record/)).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Use this workflow' })).toBeEnabled();
  });
  it('where the instance enforces the test, the workflow cannot be used yet', async () => {
    const card = await open('enforce');
    expect(within(card.getByRole('group', { name: 'Release test' })).getByText('Held')).toBeInTheDocument();
    expect(card.getByText(/cannot be used yet/)).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Use this workflow' })).toBeDisabled();
  });
});
