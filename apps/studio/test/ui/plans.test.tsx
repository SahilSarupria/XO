/**
 * ADR 0089 in Studio: a goal that is not a comparison or a ledger is planned from XO's own steps. The card says what it does, what
 * XO found, the emails it would write, what to check and what it cannot do; the wording can change before it is used; once used,
 * a run shows every email, waits for approval, and says that nothing goes while sending is off.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Compose } from '../../src/ui/ComposeDesigns';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const email = (label: string, to: string, file: string) => ({
  records: [0],
  label,
  to: [to],
  subject: 'Your plan, ' + label,
  body: `Hello ${label},\n\nYour training plan is attached.`,
  attachments: [{ sourceId: 's', name: file, sha256: 'x', mediaType: 'application/pdf', size: 10 }],
});

const design = (designId: string, subject: string) => ({
  designId,
  digest: `dg-${designId}`,
  name: 'Training plans to members',
  goal: 'Send every member their own training plan',
  trace: {
    kind: 'plan',
    origin: 'model',
    steps: [
      'Read the records in “Members” (new documents of the same layout are read at every run)',
      'Find each record’s own files: a file belongs to a record when its name or its folder holds the record’s “Member No”',
      'Draft one email per address, to “Email”, with the record’s files attached',
      'A person approves exactly what would be sent: each email’s recipient, subject and attachments',
    ],
    evidence: ['“Members”: 4 records in 1 document today', 'of 4 records: 3 have one file, 0 several, 1 none (5 files looked at)'],
    warnings: ['1 record has no file: nothing is sent to them'],
    notBuilt: ['“text them”: text messages need a messaging connection; XO sends email only'],
    dropped: ['the condition on “Belt Colour”: no such column'],
    preview: [
      email('Noor Achebe', 'noor@climb.example', 'Training plan GY-2201.pdf'),
      email('Otto Lind', 'otto@climb.example', 'plan.pdf'),
    ].map((m) => ({ ...m, subject: subject.replace('{Member}', m.label) })),
    plan: { message: { to: 'Email', subject, body: 'Hello {Member},', attach: true, send: true }, report: undefined },
  },
});

describe('a workflow XO planned from a goal', () => {
  it('says what it does and shows its emails; the wording can change; once used, a run waits for approval', async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/workspaces/w1/compositions')
        return reply(412, {
          error: {
            code: 'XO_PRECONDITION_FAILED',
            message: 'XO cannot build this kind of workflow yet. Today XO sets up two kinds of work.',
          },
        });
      if (path === '/workspaces/w1/workflow-designs') return reply(201, { designs: [design('wd_1', 'Your plan, {Member}')] });
      if (path === '/workspaces/w1/workflow-designs/wd_1/wording') return reply(201, { design: design('wd_2', 'Climb on, {Member}') });
      if (path === '/workspaces/w1/workflow-designs/wd_2/approve') return reply(201, { workflow: { workflowId: 'cwf_1' } });
      if (path === '/workspaces/w1/constructed-workflows' && method === 'GET')
        return reply(200, {
          workflows: [
            {
              workflowId: 'cwf_1',
              name: 'Training plans to members',
              approvedAt: '2026-12-09T00:00:00Z',
              trace: design('wd_2', 'x').trace,
            },
          ],
        });
      if (path === '/workspaces/w1/credentials') return reply(200, { credentials: [] });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/sending') return reply(200, { sending: { state: 'off' } });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs')
        return reply(201, {
          run: { runId: 'run_1', state: 'waiting', waitingFor: [{ runId: 'run_1:0', approvalId: 'ap_1', summary: '2 emails' }] },
        });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1/messages')
        return reply(200, {
          messages: {
            records: 4,
            read: 4,
            drafts: [
              { draftId: 'pd_1', status: 'drafted', ...email('Noor Achebe', 'noor@climb.example', 'Training plan GY-2201.pdf') },
              { draftId: 'pd_2', status: 'drafted', ...email('Otto Lind', 'otto@climb.example', 'plan.pdf') },
            ].map((d) => ({ ...d, attachments: d.attachments.map((a) => ({ name: a.name, size: a.size })) })),
            notDrafted: [{ label: 'Quin Doyle', why: 'no address in “Email”' }],
            alreadySent: [],
          },
          sending: { state: 'off' },
        });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Send every member their own training plan');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const card = within(await screen.findByRole('article', { name: 'Training plans to members' }));
    expect(card.getByText('Planned with your model, checked against your documents')).toBeInTheDocument();
    expect(card.getByRole('list', { name: 'What it does' })).toHaveTextContent('A person approves exactly what would be sent');
    expect(card.getByText('“Members”: 4 records in 1 document today.')).toBeInTheDocument();
    expect(card.getByText('Your plan, Noor Achebe')).toBeInTheDocument();
    expect(card.getByText('Training plan GY-2201.pdf')).toBeInTheDocument();
    expect(card.getByText(/text messages need a messaging connection/)).toBeInTheDocument();
    expect(card.getByText('1 part left out, because your documents do not support it')).toBeInTheDocument();

    // other wording: a new design replaces the card's
    await user.click(card.getByRole('button', { name: 'Change the wording' }));
    const subject = card.getByLabelText('Subject');
    await user.clear(subject);
    await user.type(subject, 'Climb on, {{Member}');
    await user.click(card.getByRole('button', { name: 'Use this wording' }));
    expect(await card.findByText('Climb on, Noor Achebe')).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith('/wording'))?.body).toMatchObject({ subject: 'Climb on, {Member}' });

    // the warning is acknowledged before it can be used
    expect(card.getByRole('button', { name: 'Use this workflow' })).toBeDisabled();
    await user.click(card.getByLabelText(/I have checked these/));
    await user.click(card.getByRole('button', { name: 'Use this workflow' }));
    expect(calls.find((c) => c.path.endsWith('/wd_2/approve'))?.body).toEqual({ digest: 'dg-wd_2', acknowledgeWarnings: true });

    // in use: a run waits, every email is shown, and nothing goes while sending is off
    const inUse = within(await screen.findByRole('article', { name: 'Workflow in use' }));
    await user.click(inUse.getByRole('button', { name: 'Run it now' }));
    expect((await inUse.findByText(/Read them before they go\./)).parentElement).toHaveTextContent('while it is off nothing goes');
    expect(inUse.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(inUse.getByText('noor@climb.example', { exact: false })).toBeInTheDocument();
    expect(inUse.getByText('Sending is off: approved emails wait.')).toBeInTheDocument();
    expect(inUse.getByText('Quin Doyle: no address in “Email”')).toBeInTheDocument();
  });
});
