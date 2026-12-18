/**
 * G6 in Studio: a workflow is changed in plain words or field by field; the new version says exactly what changed (each step,
 * when it runs, today's rows) and is used only once approved; the earlier version is one click away.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Compose } from '../../src/ui/ComposeDesigns';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const design = (designId: string, extra: Record<string, unknown> = {}) => ({
  designId,
  digest: `dg-${designId}`,
  name: 'Renewal notices',
  goal: 'Email every client with a premium over 10000 their renewal notice',
  trace: {
    kind: 'plan',
    origin: 'goal',
    steps: ['Read the rows of “Policies”', 'Keep only rows whose “Premium” is over 10000', 'Draft one email per address, to “Email”'],
    evidence: ['“Policies”: 6 rows today'],
    warnings: [],
    notBuilt: [],
    preview: [],
    plan: { message: { to: 'Email', subject: 'Your renewal', body: 'Hello {Client},', attach: false, send: true } },
  },
  ...extra,
});
const EDIT = {
  from: 'wd_1',
  at: '2026-12-18T00:00:00Z',
  by: 'me',
  instruction: 'skip the Pune branch and send on Mondays at 9',
  read: 'words',
  understood: ['“skip the Pune branch”: keep only rows whose “Branch” is not “Pune”'],
  changes: [
    { kind: 'added', part: 'step', what: 'Keep only rows whose “Branch” is not “Pune”' },
    {
      kind: 'added',
      part: 'schedule',
      what: 'When it runs on its own',
      before: 'only when someone runs it',
      after: 'every Monday at 09:00',
    },
  ],
  rows: { before: 5, after: 4, left: 1, added: 0, leftExamples: ['Asha Rao'], addedExamples: [], emails: { before: 5, after: 4 } },
  replaces: 'cwf_1',
};
const EDITOR = {
  designId: 'wd_1',
  steps: [
    { at: 0, op: 'records', words: 'Read the rows of “Policies”', removable: false },
    {
      at: 1,
      op: 'filter',
      words: 'Keep only rows whose “Premium” is over 10000',
      removable: true,
      filter: { column: 'Premium', test: 'above', value: 10000 },
    },
  ],
  columns: [
    { column: 'Client', holds: 'text', values: ['Asha Rao', 'Ravi Shah'] },
    { column: 'Branch', holds: 'text', values: ['Delhi', 'Mumbai', 'Pune'] },
    { column: 'Premium', holds: 'amount' },
  ],
  email: { to: 'Email', subject: 'Your renewal', body: 'Hello {Client},', send: true, attach: false, canAttach: false },
  schedule: null,
  wait: null,
  followUp: null,
  canWait: true,
  canFollowUp: true,
};

function rig() {
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) as Record<string, unknown> } : {}) });
    if (path === '/workspaces/w1/compositions')
      return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'XO cannot build this kind of workflow yet.' } });
    if (path === '/workspaces/w1/workflow-designs') return reply(201, { designs: [design('wd_1')] });
    if (path === '/workspaces/w1/workflow-designs/wd_1' && method === 'GET') return reply(200, { design: design('wd_1') });
    if (path === '/workspaces/w1/workflow-designs/wd_1/editor') return reply(200, EDITOR);
    if (path === '/workspaces/w1/workflow-designs/wd_1/edits') {
      const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (b['instruction'] === 'make it friendlier')
        return reply(400, {
          error: { code: 'XO_INVALID_ARGUMENT', message: 'XO did not understand all of this change: “make it friendlier”' },
        });
      return reply(201, { design: design('wd_3', { edit: EDIT }), edit: EDIT });
    }
    if (path === '/workspaces/w1/workflow-designs/wd_3/approve') return reply(201, { workflow: { workflowId: 'cwf_2' } });
    if (path === '/workspaces/w1/constructed-workflows') return reply(200, { workflows: [] });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { calls, fetchImpl };
}

async function openCard(fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const user = userEvent.setup();
  render(
    <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
      <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
    </SessionProvider>,
  );
  await user.type(
    screen.getByLabelText('What should the workflow do?'),
    'Email every client with a premium over 10000 their renewal notice',
  );
  await user.click(screen.getByRole('button', { name: 'Find a way' }));
  const card = within(await screen.findByRole('article', { name: 'Renewal notices' }));
  return { user, card };
}

describe('changing a workflow XO built', () => {
  it('in plain words: the new version says what changed, and is used only once approved', async () => {
    const { calls, fetchImpl } = rig();
    const { user, card } = await openCard(fetchImpl);
    await user.click(card.getByRole('button', { name: 'Change it' }));
    await user.type(card.getByLabelText('Say what to change'), 'make it friendlier');
    await user.click(card.getByRole('button', { name: 'Make the change' }));
    expect(await card.findByText(/did not understand all of this change/)).toBeInTheDocument();

    const box = card.getByLabelText('Say what to change');
    await user.clear(box);
    await user.type(box, 'skip the Pune branch and send on Mondays at 9');
    await user.click(card.getByRole('button', { name: 'Make the change' }));
    const summary = within(await card.findByRole('region', { name: 'What this change does' }));
    expect(summary.getByText(/Changed from the earlier version/)).toHaveTextContent('“skip the Pune branch and send on Mondays at 9”');
    const changes = within(summary.getByRole('list', { name: 'What changed' }));
    expect(changes.getByText('Keep only rows whose “Branch” is not “Pune”')).toBeInTheDocument();
    expect(changes.getByText('every Monday at 09:00')).toBeInTheDocument();
    expect(summary.getByText(/Today it would work on/)).toHaveTextContent(
      '4 rows instead of 5; 1 row no longer (Asha Rao). 4 emails instead of 5.',
    );
    expect(summary.getByText(/replaces the workflow in use/)).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith('/wd_1/edits') && c.body?.['instruction'] !== 'make it friendlier')?.body).toMatchObject({
      instruction: 'skip the Pune branch and send on Mondays at 9',
    });

    await user.click(card.getByRole('button', { name: 'Use this version instead' }));
    expect(calls.find((c) => c.path.endsWith('/wd_3/approve'))?.body).toEqual({ digest: 'dg-wd_3' });
  });

  it('field by field: the change sent is exactly what was changed, and the earlier version is one click away', async () => {
    const { calls, fetchImpl } = rig();
    const { user, card } = await openCard(fetchImpl);
    await user.click(card.getByRole('button', { name: 'Change it' }));
    await user.click(card.getByRole('button', { name: 'Change it field by field' }));
    const form = within(await card.findByRole('form', { name: 'Change it field by field' }));
    await user.click(form.getByRole('button', { name: 'Preview the change' }));
    expect(form.getByRole('status')).toHaveTextContent('Nothing is changed yet.');

    await user.click(form.getByRole('button', { name: 'Remove' }));
    await user.selectOptions(form.getByLabelText('Column'), 'Branch');
    await user.selectOptions(form.getByLabelText('Condition'), 'not_equals');
    await user.selectOptions(form.getByLabelText('Value'), 'Pune');
    await user.click(form.getByRole('button', { name: 'Add' }));
    await user.selectOptions(form.getByLabelText('Runs'), 'week');
    await user.selectOptions(form.getByLabelText('Weekday'), '1');
    await user.click(form.getByLabelText(/Keep them as drafts/));
    await user.click(form.getByRole('button', { name: 'Preview the change' }));
    await card.findByRole('region', { name: 'What this change does' });
    const sent = calls.filter((c) => c.path.endsWith('/wd_1/edits')).at(-1)?.body;
    expect(sent?.['changes']).toEqual([
      { op: 'remove_step', at: 1 },
      { op: 'add_filter', filter: { column: 'Branch', test: 'not_equals', value: 'Pune' } },
      { op: 'schedule', schedule: expect.objectContaining({ every: 'week', at: '09:00', weekday: 1 }) },
      { op: 'sending', send: false },
    ]);

    await user.click(card.getByRole('button', { name: 'Back to the earlier version' }));
    expect(await card.findByRole('button', { name: 'Use this workflow' })).toBeInTheDocument();
    expect(card.queryByRole('region', { name: 'What this change does' })).toBeNull();
  });
});
