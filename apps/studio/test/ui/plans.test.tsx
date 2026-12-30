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
          run: {
            runId: 'run_1',
            state: 'waiting',
            waitingFor: [{ runId: 'run_1:0', approvalId: 'ap_1', summary: '2 emails', digest: 'a'.repeat(64) }],
          },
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
    expect((await inUse.findByText(/Read them before they go\./)).parentElement).toHaveTextContent('while it is off none goes');
    expect(inUse.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(inUse.getByText('noor@climb.example', { exact: false })).toBeInTheDocument();
    expect(inUse.getByText('Sending is off: no email goes until it is switched on.')).toBeInTheDocument();
    expect(inUse.getByText('Quin Doyle: no address in “Email”')).toBeInTheDocument();
  });
});

describe('a workflow XO planned that sends rows elsewhere and runs on its own', () => {
  it('shows the rows it would work on, says when it runs, and approves rows for the destination', async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const plan = {
      stages: [{ op: 'documents' }, { op: 'judge' }],
      destination: { id: 'dst_1', name: 'Order Desk', event: 'xo.record', fields: ['File', 'Category'] },
      triggers: { onNew: true },
    };
    const trace = {
      kind: 'plan',
      origin: 'goal',
      steps: [
        'Take each new document since the last run',
        'A person approves exactly what would leave the workspace: each row sent to “Order Desk”',
      ],
      evidence: ['3 documents not yet seen today'],
      warnings: [],
      notBuilt: [],
      table: { headers: ['File', 'Category'], rows: [['enquiry_1.txt', 'sales']], total: 3 },
      plan,
    };
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/workspaces/w1/compositions')
        return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'XO cannot build this kind of workflow yet.' } });
      if (path === '/workspaces/w1/workflow-designs')
        return reply(201, { designs: [{ designId: 'wd_1', digest: 'd1', name: 'Sort new enquiries', goal: 'g', trace }] });
      if (path === '/workspaces/w1/workflow-designs/wd_1/approve') return reply(201, { workflow: { workflowId: 'cwf_1' } });
      if (path === '/workspaces/w1/constructed-workflows')
        return reply(200, { workflows: [{ workflowId: 'cwf_1', name: 'Sort new enquiries', approvedAt: '2026-12-09T00:00:00Z', trace }] });
      if (path === '/workspaces/w1/credentials') return reply(200, { credentials: [] });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/triggers' && method === 'GET')
        return reply(200, { triggers: { onNew: true, paused: false } });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/triggers') return reply(200, { paused: true });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs' && method === 'GET') return reply(200, { runs: [] });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs')
        return reply(201, {
          run: {
            runId: 'run_1',
            state: 'waiting',
            waitingFor: [{ runId: 'run_1:0', approvalId: 'ap_1', summary: '3 rows', digest: 'b'.repeat(64) }],
          },
        });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1/messages')
        return reply(200, {
          messages: {
            records: 3,
            read: 3,
            drafts: [],
            notDrafted: [],
            alreadySent: [],
            calls: [
              { label: 'enquiry_1.txt', status: 'prepared' },
              { label: 'enquiry_2.txt', status: 'prepared' },
              { label: 'enquiry_3.txt', status: 'prepared' },
            ],
            table: { headers: ['File', 'Category'], rows: [['enquiry_1.txt', 'sales']], total: 3 },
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
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Sort each incoming enquiry and post it to the Order Desk');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const card = within(await screen.findByRole('article', { name: 'Sort new enquiries' }));
    expect(card.getByRole('table', { name: 'The rows it would work on today' })).toHaveTextContent('enquiry_1.txt');
    expect(card.getByText('…and 2 more rows.')).toBeInTheDocument();
    await user.click(card.getByRole('button', { name: 'Use this workflow' }));
    const inUse = within(await screen.findByRole('article', { name: 'Workflow in use' }));
    expect(await inUse.findByText(/Runs when new documents arrive\./)).toBeInTheDocument();
    await user.click(inUse.getByRole('button', { name: 'Run it now' }));
    expect(await inUse.findByRole('button', { name: 'Approve and send 3 rows to Order Desk' })).toBeInTheDocument();
    expect(inUse.getByText('enquiry_2.txt: waiting for approval')).toBeInTheDocument();
    await user.click(inUse.getByRole('button', { name: 'Pause automatic runs' }));
    expect(calls.find((c) => c.method === 'PUT' && c.path.endsWith('/triggers'))?.body).toEqual({ paused: true });
  });
});

describe('G2g: documents filed into a person’s own drive', () => {
  it('lists each document and its folder before approving, files on approval, and shows each read back with its link', async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const plan = {
      stages: [{ op: 'records' }, { op: 'match_files' }],
      filing: { folder: 'Certificates', drive: { id: 'cred_1', name: 'Google Drive of ops@acme.example', provider: 'google' } },
    };
    const trace = {
      kind: 'plan',
      origin: 'goal',
      steps: [
        'File each row’s documents into the folder “Certificates” in “Google Drive of ops@acme.example” (folders XO makes there), and read each one back; a document already filed there is not filed again',
        'A person approves exactly what would leave the workspace: each document filed into “Google Drive of ops@acme.example”',
      ],
      evidence: ['2 documents would be filed today into “Google Drive of ops@acme.example”'],
      warnings: [],
      notBuilt: [],
      plan,
    };
    let filed = false;
    const files = () => [
      filed
        ? {
            name: 'Asha Rao certificate.pdf',
            folder: 'Certificates',
            size: 30,
            status: 'filed',
            filedAs: 'Asha Rao certificate.pdf',
            checked: 'name, size, MD5 and folder',
            link: 'https://drive.google.com/file/d/f1/view',
          }
        : { name: 'Asha Rao certificate.pdf', folder: 'Certificates', size: 30, status: 'prepared' },
      filed
        ? {
            name: 'Ben Ortiz certificate.pdf',
            folder: 'Certificates',
            size: 30,
            status: 'unknown',
            why: 'reading it back: its MD5 differs',
          }
        : { name: 'Ben Ortiz certificate.pdf', folder: 'Certificates', size: 30, status: 'prepared' },
    ];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = decodeURIComponent(new URL(String(input), 'http://x').pathname.replace(/^\/api/, ''));
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/workspaces/w1/compositions')
        return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'XO cannot build this kind of workflow yet.' } });
      if (path === '/workspaces/w1/workflow-designs')
        return reply(201, { designs: [{ designId: 'wd_1', digest: 'd1', name: 'Certificates to the drive', goal: 'g', trace }] });
      if (path === '/workspaces/w1/workflow-designs/wd_1/approve') return reply(201, { workflow: { workflowId: 'cwf_1' } });
      if (path === '/workspaces/w1/constructed-workflows')
        return reply(200, {
          workflows: [{ workflowId: 'cwf_1', name: 'Certificates to the drive', approvedAt: '2026-12-30T00:00:00Z', trace }],
        });
      if (path === '/workspaces/w1/credentials') return reply(200, { credentials: [] });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/triggers' && method === 'GET')
        return reply(200, { triggers: { onNew: false, paused: false } });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs' && method === 'GET') return reply(200, { runs: [] });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs')
        return reply(201, {
          run: {
            runId: 'run_1',
            state: 'waiting',
            waitingFor: [
              {
                runId: 'run_1:0',
                approvalId: 'ap_1',
                summary: 'File these? 2 documents into Google Drive of ops@acme.example: Certificates (2).',
                digest: 'c'.repeat(64),
              },
            ],
          },
        });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1:0/approvals/ap_1') {
        filed = true;
        return reply(200, { run: { runId: 'run_1', state: 'completed', waitingFor: [] } });
      }
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1/messages')
        return reply(200, {
          messages: {
            records: 2,
            read: 2,
            drafts: [],
            notDrafted: [],
            alreadySent: [],
            calls: [],
            ...(filed ? { filed: 1 } : {}),
            filing: {
              drive: 'Google Drive of ops@acme.example',
              provider: 'google',
              alreadyFiled: 0,
              notPrepared: [],
              ...(filed
                ? {
                    summary:
                      '1 document filed into Google Drive of ops@acme.example, each read back (name, size, MD5 and folder). 1 document XO cannot tell: check it in the drive.',
                  }
                : {}),
              files: files(),
            },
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
    await user.type(screen.getByLabelText('What should the workflow do?'), 'File each member’s certificate into Google Drive');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const card = within(await screen.findByRole('article', { name: 'Certificates to the drive' }));
    await user.click(card.getByRole('button', { name: 'Use this workflow' }));
    const inUse = within(await screen.findByRole('article', { name: 'Workflow in use' }));
    await user.click(inUse.getByRole('button', { name: 'Run it now' }));
    const approve = await inUse.findByRole('button', { name: 'Approve and file 2 documents into Google Drive of ops@acme.example' });
    expect(inUse.getByText(/Approving files exactly 2 documents into Google Drive of ops@acme\.example\./)).toBeInTheDocument();
    expect(inUse.getByRole('button', { name: 'Don’t file' })).toBeInTheDocument();
    const list = within(inUse.getByRole('list', { name: 'Documents for Google Drive of ops@acme.example' }));
    expect(list.getByText('Certificates/Asha Rao certificate.pdf')).toBeInTheDocument();
    expect(list.getAllByText('Waiting for the approval')).toHaveLength(2);
    await user.click(approve);
    expect(calls.find((c) => c.path.endsWith('/approvals/ap_1'))?.body).toMatchObject({ action: 'approve', digest: 'c'.repeat(64) });
    expect(await inUse.findByText(/1 document filed into Google Drive of ops@acme\.example, each read back/)).toBeInTheDocument();
    const after = within(inUse.getByRole('list', { name: 'Documents for Google Drive of ops@acme.example' }));
    expect(after.getByText('Filed')).toBeInTheDocument();
    expect(after.getByText(/Read back: name, size, MD5 and folder\./)).toBeInTheDocument();
    expect(after.getByRole('link', { name: 'Open in the drive' })).toHaveAttribute('href', 'https://drive.google.com/file/d/f1/view');
    expect(after.getByText('Check it in the drive')).toBeInTheDocument();
    expect(after.getByText(/its MD5 differs/)).toBeInTheDocument();
  });
});

describe('ADR 0094: a design says who does each part', () => {
  it('names the installed XO and its version, the application, what changes, and where several XOs must agree', async () => {
    const trace = {
      kind: 'plan',
      origin: 'goal',
      steps: ['Read the records in “Policies”'],
      evidence: [],
      warnings: [],
      notBuilt: [],
      capabilities: {
        uses: [
          {
            title: 'Decide whether a policy is eligible for renewal',
            kind: 'read',
            means: { name: 'renewal_desk', package: { version: '1.2.0' } },
          },
          {
            title: 'Decide whether a policy is eligible for renewal',
            kind: 'read',
            means: { name: 'risk_desk', package: { version: '1.0.0' } },
          },
          {
            title: 'Create a record in another system',
            kind: 'effect',
            means: { name: 'PolicyDesk' },
            when: { column: 'Eligible', is: 'yes' },
            agree: [{ column: 'Eligible (risk_desk)', is: 'yes', by: 'risk_desk' }],
          },
        ],
      },
    };
    const fetchImpl = async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/w1/compositions')
        return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'XO cannot build this kind of workflow yet.' } });
      if (path === '/workspaces/w1/workflow-designs')
        return reply(201, { designs: [{ designId: 'wd_1', digest: 'd1', name: 'Renewal quotes', goal: 'g', trace }] });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Quote the eligible renewals in PolicyDesk');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const card = within(await screen.findByRole('article', { name: 'Renewal quotes' }));
    const parts = within(card.getByRole('list', { name: 'Who does each part' })).getAllByRole('listitem');
    expect(parts[0]).toHaveTextContent('renewal_desk 1.2.0 · finds out, changes nothing');
    expect(parts[2]).toHaveTextContent('PolicyDesk · changes something, so a person approves every run · only where “Eligible is yes”');
    expect(parts[2]).toHaveTextContent('only where risk_desk agree; a disagreement goes to a person');
  });

  it('G2d: says which parts run at the same time', async () => {
    const trace = {
      kind: 'plan',
      origin: 'goal',
      steps: ['Read the records in “Claims”'],
      evidence: [],
      warnings: [],
      notBuilt: [],
      capabilities: {
        uses: [
          { id: 'u1', title: 'Judge whether the damage described is covered', kind: 'read', means: { name: 'claims_review' } },
          { id: 'u2', title: 'Judge whether the claim is urgent', kind: 'read', means: { name: 'urgency_check' } },
        ],
        together: [['u1', 'u2']],
      },
    };
    const fetchImpl = async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/w1/compositions')
        return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'XO cannot build this kind of workflow yet.' } });
      if (path === '/workspaces/w1/workflow-designs')
        return reply(201, { designs: [{ designId: 'wd_1', digest: 'd1', name: 'Claims', goal: 'g', trace }] });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Judge each claim’s cover and urgency');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const card = within(await screen.findByRole('article', { name: 'Claims' }));
    expect(card.getByText('These run at the same time, neither waiting for the other:')).toBeInTheDocument();
    expect(
      within(card.getByRole('list', { name: 'Run at the same time' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Judge whether the damage described is covered.', 'Judge whether the claim is urgent.']);
  });

  it('ADR 0095: says whether the goal needs an XO, and why, and that a gap is only noted', async () => {
    const trace = {
      kind: 'plan',
      origin: 'goal',
      steps: ['Read the records in “Contracts”'],
      evidence: [],
      warnings: [],
      notBuilt: [],
      classification: {
        situation: 'no_xo',
        headline: 'No installed XO covers this: reading what the text in “Indemnity Clause” says needs professional judgment.',
        factors: [
          { factor: 'judgment', says: 'a part needs judgment: reading what the text in “Indemnity Clause” says' },
          { factor: 'domain_knowledge', says: 'no installed XO has the expertise for it' },
        ],
        xos: [],
        gap: { clause: 'flag those', needs: 'reading what the text says', signature: 'clause indemnity', topic: 'Indemnity Clause' },
        proposalId: 'xop_1',
        proposalStage: 'detected',
        seen: 2,
      },
    };
    const fetchImpl = async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/w1/compositions')
        return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'XO cannot build this kind of workflow yet.' } });
      if (path === '/workspaces/w1/workflow-designs')
        return reply(201, { designs: [{ designId: 'wd_1', digest: 'd1', name: 'Contracts', goal: 'g', trace }] });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Flag the unlimited indemnities');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const group = within(await screen.findByRole('group', { name: 'Does this need an XO?' }));
    expect(group.getByText('No installed XO covers this')).toBeInTheDocument();
    expect(group.getAllByRole('listitem')).toHaveLength(2);
    expect(group.getByText(/seen in 2 goals/)).toBeInTheDocument();
    expect(group.getByText(/nothing is installed unless a manager approves it/)).toBeInTheDocument();
  });
});
