/**
 * ADR 0092 — Settings → What XO can do: what XO can do here and why; Settings → Your systems: declaring another system with a
 * sealed key, declaring an operation, and checking it before XO uses it (a change is confirmed by its exact request; nothing is
 * sent); Settings → Data and residency: kept versions.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { chooseFromMenu, workspaceReady, openCreated } from './nav';

async function openTab(user: ReturnType<typeof userEvent.setup>, tab: string) {
  await user.click(within(screen.getByRole('tablist', { name: 'Settings sections' })).getByRole('tab', { name: tab }));
}

async function open(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Crag Gym');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Crag Gym');
  await chooseFromMenu(user, 'Settings');
  await user.click(within(screen.getByRole('tablist', { name: 'Settings sections' })).getByRole('tab', { name: 'What XO can do' }));
  await screen.findByRole('heading', { name: 'What XO can do here' });
  return user;
}
beforeEach(() => window.localStorage.clear());

const cap = (
  id: string,
  family: string,
  title: string,
  state: string,
  sideEffect: string,
  providerName: string,
  why: string,
  inputs: string[] = [],
) => ({
  id,
  family,
  title,
  state,
  sideEffect,
  approval: sideEffect === 'none' ? 'never' : 'per_run',
  inputs: inputs.map((name) => ({ name, required: true })),
  outputs: [{ name: 'Paid' }],
  means: [{ providerName, why, state }],
});

describe('What XO can do', () => {
  it('says what XO can do here and why, by family and by state', async () => {
    const api = new FakeXo();
    api.capabilityList = [
      cap('data.rows.filter', 'data', 'Keep only the rows a condition describes', 'authorized', 'none', 'XO', 'XO does this itself'),
      cap(
        'finance.payment.verify',
        'finance',
        'Verify whether a payment was received',
        'available',
        'none',
        'Your own system (a declared integration)',
        'A manager declares the system once',
        ['reference'],
      ),
      cap(
        'communication.text.send',
        'communication',
        'Send each record a text message',
        'available',
        'irreversible',
        'Your own system (a declared integration)',
        'A manager declares the system once',
        ['phone', 'text'],
      ),
    ];
    const user = await open(api);
    const money = await screen.findByRole('list', { name: 'Money' });
    expect(within(money).getByText('Verify whether a payment was received')).toBeInTheDocument();
    expect(within(money).getByText('Needs a connection')).toBeInTheDocument();
    const messages = screen.getByRole('list', { name: 'Messages' });
    expect(within(messages).getByText(/cannot be undone · approved every run/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Can do now (1)' }));
    expect(screen.queryByRole('list', { name: 'Money' })).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Lists and rows' })).toBeInTheDocument();
  });

  it('declares a system, an operation, and checks a change by confirming its exact request', async () => {
    const api = new FakeXo();
    api.capabilityList = [
      cap(
        'records.record.create',
        'records',
        'Create a record in another system',
        'available',
        'write',
        'Your own system',
        'A manager declares the system once',
        ['reference'],
      ),
    ];
    const user = await open(api);
    await openTab(user, 'Your systems');
    const form = await screen.findByRole('form', { name: 'Declare an integration' });
    await user.type(within(form).getByLabelText('Name people will use'), 'Ledgerly');
    await user.selectOptions(within(form).getByLabelText('What kind of system'), 'accounting');
    await user.type(within(form).getByLabelText(/https address/), 'https://api.ledgerly.example/v1');
    await user.type(within(form).getByLabelText(/Key \(kept sealed/), 'secret-key-123');
    await user.click(within(form).getByRole('button', { name: 'Declare integration' }));
    await waitFor(() => expect(api.integrationList.length).toBe(1));
    expect(api.integrationRequests[0]!.body).toEqual({
      name: 'Ledgerly',
      system: 'accounting',
      url: 'https://api.ledgerly.example/v1',
      auth: { kind: 'bearer' },
      key: 'secret-key-123',
    });
    const integration = await screen.findByLabelText('Integration: Ledgerly');
    expect(within(integration).getByText(/accounting · api\.ledgerly\.example/)).toBeInTheDocument();
    expect(screen.queryByText('secret-key-123')).not.toBeInTheDocument();

    const op = within(integration).getByRole('form', { name: 'Declare an operation' });
    await user.type(within(op).getByLabelText('Your name for it'), 'Add member');
    await user.clear(within(op).getByLabelText(/^Path/));
    await user.type(within(op).getByLabelText(/^Path/), '/records');
    await user.clear(within(op).getByLabelText(/Body fields/));
    await user.type(within(op).getByLabelText(/Body fields/), '{{"ref": "{{reference}"}');
    await user.click(within(op).getByRole('button', { name: 'Declare operation' }));
    await waitFor(() =>
      expect(api.integrationRequests.at(-1)!.body).toEqual({
        capability: 'records.record.create',
        label: 'Add member',
        method: 'POST',
        path: '/records',
        body: { ref: '{reference}' },
        outputs: {},
      }),
    );
    const ops = await screen.findByRole('list', { name: 'Operations of Ledgerly' });
    expect(within(ops).getByText('Not checked')).toBeInTheDocument();
    const check = within(ops).getByRole('form', { name: 'Check this operation' });
    await user.type(within(check).getByLabelText('Sample reference'), 'M-9');
    await user.click(within(check).getByRole('button', { name: 'Check' }));
    const request = await within(check).findByLabelText('The request XO would send');
    expect(within(request).getByText(/"path": "\/records"/)).toBeInTheDocument();
    await user.click(within(request).getByRole('button', { name: 'This is the request the system expects' }));
    await waitFor(() => expect((api.integrationRequests.at(-1)!.body as { confirm?: string }).confirm).toBe('sha256:abc'));
    expect(await within(screen.getByRole('list', { name: 'Operations of Ledgerly' })).findByText('Checked')).toBeInTheDocument();
  });
});

describe('ADR 0093: applications and kept versions', () => {
  it('attaches an application, shows its key once, applies an upgrade it shows, and keeps a version of the business', async () => {
    const api = new FakeXo();
    const user = await open(api);
    await openTab(user, 'Your systems');
    await screen.findByText('No application yet.');
    const form = screen.getByRole('form', { name: 'Attach an application' });
    await user.type(within(form).getByLabelText('Its address'), 'https://desk.example.com/api');
    await user.type(within(form).getByLabelText(/The header its key goes in/), 'X-Desk-Key');
    await user.type(within(form).getByLabelText('Its key'), 'k-123');
    await user.click(within(form).getByRole('button', { name: 'Attach' }));
    await screen.findByText('xoapp.ws.app_1.secret');
    expect(await screen.findByLabelText('Application: PolicyDesk')).toBeTruthy();

    // the application changed: what would change is shown, and a manager applies it
    api.applicationList[0]!['pending'] = {
      digest: 'sha256:up',
      version: '2.0.0',
      diff: { added: [], removed: [], changed: ['create_quote'] },
    };
    await user.click(screen.getByRole('button', { name: 'Look for changes now' }));
    await screen.findByText(/changed: create_quote \(to be checked again\)/);
    await user.click(screen.getByRole('button', { name: 'Apply 2.0.0' }));
    await waitFor(() => expect(api.applicationList[0]!['version']).toBe('2.0.0'));

    await openTab(user, 'Data and residency');
    await user.click(await screen.findByRole('button', { name: 'Keep a version now' }));
    await screen.findByText(/2 things said · 0 rules · 1 workflow · 1 application/);
  });
});

describe('ADR 0094: expertise installed here, applications in full, kept versions moved by hand', () => {
  it('lists each XO’s decisions and the workflows pinned to an older version, and tries two decisions at once', async () => {
    const api = new FakeXo();
    api.xoList = [
      {
        name: 'desk_a',
        version: '1.3.0',
        safetyRules: 1,
        decisions: [
          {
            decision: 'd1',
            title: 'Decide whether a policy is eligible for renewal',
            facts: [{ name: 'days_to_renewal', type: 'number', description: 'days left' }],
            answers: ['Eligible'],
          },
        ],
        judgments: [{ judgment: 'j1', title: 'Judge whether the damage is covered', facts: [{ name: 'damage_description' }] }],
        workflows: [{ workflowId: 'cwf_1', name: 'Renewal quotes', approvedWith: '1.2.0', current: false }],
      },
      {
        name: 'desk_b',
        version: '1.0.0',
        safetyRules: 0,
        decisions: [
          {
            decision: 'd2',
            title: 'Decide whether a policy is eligible for renewal',
            facts: [{ name: 'days_to_renewal', type: 'number', description: '' }],
            answers: ['Eligible'],
          },
        ],
        judgments: [],
        workflows: [],
      },
    ];
    const user = await open(api);
    const xo = within(await screen.findByLabelText('XO: desk_a'));
    expect(xo.getByText(/Judges with your model: Judge whether the damage is covered/)).toBeInTheDocument();
    expect(
      xo.getByText(/“Renewal quotes” was approved with 1\.2\.0 and stops before this step until it is designed again/),
    ).toBeInTheDocument();
    const form = within(screen.getByRole('form', { name: 'Try a decision' }));
    await user.click(form.getByLabelText(/desk_b:/));
    await user.type(form.getByLabelText(/days to renewal/), '10');
    await user.click(form.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText(/They disagree on “Eligible” \(desk_a: yes, desk_b: no\)/)).toBeInTheDocument();
    expect(api.xoRequests.at(-1)?.body).toEqual({ decisions: ['d1', 'd2'], facts: { days_to_renewal: '10' } });
  });

  it('shows an application’s checks, mapping, the workflows an upgrade touches, its events, a new key, and takes in a kept version', async () => {
    const api = new FakeXo();
    api.capabilityList = [];
    const user = await open(api);
    await openTab(user, 'Your systems');
    const form = await screen.findByRole('form', { name: 'Attach an application' });
    await user.type(within(form).getByLabelText('Its address'), 'https://desk.example.com/api');
    await user.click(within(form).getByRole('button', { name: 'Attach' }));
    const app = within(await screen.findByLabelText('Application: PolicyDesk'));
    expect(await app.findByText('Not checked')).toBeInTheDocument();
    expect(app.getByLabelText('How PolicyDesk’s data maps')).toHaveTextContent(
      'Its policy records are your “Policies”, matched by “Policy No”.',
    );

    api.applicationList[0]!['pending'] = {
      digest: 'sha256:up',
      version: '2.0.0',
      diff: { added: [], removed: [], changed: ['create_quote'] },
    };
    api.applicationList[0]!['affects'] = [{ workflowId: 'cwf_1', name: 'Renewal quotes' }];
    await user.click(app.getByRole('button', { name: 'Look for changes now' }));
    expect(await screen.findByText('Workflows it touches: “Renewal quotes”.')).toBeInTheDocument();

    await user.click(app.getByRole('button', { name: 'Give it a new key' }));
    expect(await screen.findByText('xoapp.ws.app_1.second')).toBeInTheDocument();
    await user.click(app.getByRole('button', { name: 'Detach…' }));
    expect(app.getByText(/Detach PolicyDesk\? Workflows that use it stop before it\./)).toBeInTheDocument();
    await user.click(app.getByRole('button', { name: 'Keep it' }));

    await openTab(user, 'Data and residency');
    await user.click(await screen.findByText('Take in a kept version'));
    const take = within(screen.getByRole('form', { name: 'Take in a kept version' }));
    await user.upload(take.getByLabelText('The file'), new File([new Uint8Array([1, 2, 3])], 'organisation-1.0.0.xo'));
    await user.click(take.getByRole('button', { name: 'Take it in for review' }));
    const done = await screen.findByLabelText('What was taken in');
    expect(done).toHaveTextContent(
      '3 things said and 1 rule wait for review under What XO knows; nothing is used until someone approves it.',
    );
    expect(done).toHaveTextContent('PolicyDesk 1.0.0, desk_a 1.0.0 (from the Library)');
    expect((api.xoRequests.at(-1)?.body as { archive: string }).archive).toBe('AQID');
  });
});

describe('C11: a database of the business’s own', () => {
  it('declares a database by its connection string, a statement, and checks a change by trying it and rolling it back', async () => {
    const api = new FakeXo();
    api.capabilityList = [
      cap('records.record.create', 'records', 'Create a record in another system', 'available', 'write', 'Your own system', 'Declare it', [
        'reference',
      ]),
    ];
    const user = await open(api);
    await openTab(user, 'Your systems');
    await user.click(await screen.findByText('Declare any other system by hand'));
    await user.selectOptions(screen.getByLabelText('How XO reaches it'), 'Its database (PostgreSQL or SQLite)');
    const form = screen.getByRole('form', { name: 'Declare a database' });
    await user.type(within(form).getByLabelText('Name people will use'), 'Club DB');
    const conn = within(form).getByLabelText(/Connection string \(kept sealed/);
    expect(conn).toHaveAttribute('type', 'password');
    await user.type(conn, 'postgres://xo:pw@db.club.example:5432/club?sslmode=require');
    await user.click(within(form).getByRole('button', { name: 'Declare database' }));
    await waitFor(() => expect(api.integrationList.length).toBe(1));
    expect(api.integrationRequests[0]!.body).toEqual({
      name: 'Club DB',
      system: 'crm',
      database: { engine: 'postgres', connection: 'postgres://xo:pw@db.club.example:5432/club?sslmode=require' },
    });
    const integration = await screen.findByLabelText('Integration: Club DB');
    expect(within(integration).getByText(/crm · PostgreSQL · db\.club\.example\/club/)).toBeInTheDocument();
    expect(screen.queryByText(/xo:pw/)).not.toBeInTheDocument();

    const st = within(integration).getByRole('form', { name: 'Declare a statement' });
    await user.type(within(st).getByLabelText('Your name for it'), 'Add member');
    await user.type(
      within(st).getByLabelText('The INSERT, UPDATE or DELETE it runs'),
      'INSERT INTO members (ref) VALUES ($1) RETURNING id',
    );
    await user.type(within(st).getByLabelText('Its values, in order'), '{{reference}');
    await user.clear(within(st).getByLabelText('Where each output is'));
    await user.type(within(st).getByLabelText('Where each output is'), '{{"Record id": "/id"}');
    await user.click(within(st).getByRole('button', { name: 'Declare statement' }));
    await waitFor(() =>
      expect(api.integrationRequests.at(-1)!.body).toEqual({
        capability: 'records.record.create',
        label: 'Add member',
        statement: { sql: 'INSERT INTO members (ref) VALUES ($1) RETURNING id', params: ['{reference}'] },
        outputs: { 'Record id': '/id' },
      }),
    );
    expect(await within(integration).findByText(/INSERT INTO members \(ref\) VALUES \(\$1\) RETURNING id/)).toBeInTheDocument();
    const check = within(integration).getByRole('form', { name: 'Check this operation' });
    await user.type(within(check).getByLabelText('Sample reference'), 'M-9');
    await user.click(within(check).getByRole('button', { name: 'Check' }));
    const tried = await within(integration).findByLabelText('What it would do');
    expect(tried).toHaveTextContent(
      'Tried and rolled back With this sample it would change 1 row, and would give back id 7. Nothing was changed.',
    );
    expect(within(integration).getByText(/values: \["M-9"\]/)).toBeInTheDocument();
    await user.click(within(integration).getByRole('button', { name: 'This is the statement the database expects' }));
    expect(await within(integration).findByText('Checked')).toBeInTheDocument();
  });
});

describe('C9: what an application defines itself, reviewed before anything uses it', () => {
  it('shows each own contract in full, accepts one by its digest, stops using another, and sets how often XO looks', async () => {
    const api = new FakeXo();
    api.capabilityList = [];
    const user = await open(api);
    await openTab(user, 'Your systems');
    const form = await screen.findByRole('form', { name: 'Attach an application' });
    await user.type(within(form).getByLabelText('Its address'), 'https://hub.example.com/api');
    await user.click(within(form).getByRole('button', { name: 'Attach' }));
    await screen.findByLabelText('Application: PolicyDesk');
    const own = (review: string) => ({
      name: 'award_points',
      capability: 'records.policydesk_points.award',
      title: 'Award loyalty points to a member',
      sideEffect: 'write',
      digest: 'sha256:award',
      review,
      inputs: [
        { name: 'Member', type: 'string', required: true, description: 'who gets them' },
        { name: 'Note', type: 'string', required: false, description: 'why' },
      ],
      outputs: [{ name: 'Award', type: 'string', description: 'the award made' }],
      approval: 'per_run',
      verification: { kind: 'read_back', using: 'records.policydesk_points.find', compare: ['Points'] },
      reversibility: { kind: 'reversible', by: 'records.policydesk_points.revoke' },
      postconditions: ['the member has the points'],
      operations: ['Award points'],
    });
    api.applicationList[0]!['contracts'] = [
      own('proposed'),
      {
        ...own('accepted'),
        name: 'find_award',
        title: 'Find an award',
        sideEffect: 'none',
        approval: 'never',
        verification: { kind: 'none' },
        reversibility: { kind: 'none' },
        digest: 'sha256:find',
      },
    ];
    api.applicationList[0]!['syncEveryMinutes'] = 60;
    api.applicationList[0]!['reachable'] = false;
    await user.click(screen.getByRole('button', { name: 'Look for changes now' }));
    const section = within(await screen.findByRole('region', { name: 'What PolicyDesk defines itself' }));
    expect(section.getByText(/1 waits for review\./)).toBeInTheDocument();
    const award = within(section.getByText('Award loyalty points to a member').closest('li')!);
    expect(award.getByText('Waiting for review')).toBeInTheDocument();
    expect(
      award.getByText(
        /It changes something\. XO reads it back afterwards and compares “Points”\. It can be undone when a person cancels a run\. A person approves it every run\./,
      ),
    ).toBeInTheDocument();
    expect(award.getByText(/Takes Member, Note \(if there is one\); gives Award\. Done by “Award points”\./)).toBeInTheDocument();
    expect(
      screen.getByText(/XO could not reach PolicyDesk the last time it looked for changes; it tries again every hour\./),
    ).toBeInTheDocument();
    await user.click(award.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(api.applicationList[0]!['contracts'][0]['review']).toBe('accepted'));
    expect(api.xoRequests.find((r) => r.path.endsWith('/contracts/award_points/review'))?.body).toEqual({
      decision: 'accept',
      digest: 'sha256:award',
    });
    const find = within(section.getByText('Find an award').closest('li')!);
    expect(find.getByText('Accepted')).toBeInTheDocument();
    expect(find.getByText(/It only reads\. It only reads: nothing to check\. It changes nothing\./)).toBeInTheDocument();
    await user.click(find.getByRole('button', { name: 'Stop using it' }));
    await waitFor(() => expect(api.applicationList[0]!['contracts'][1]['review']).toBe('rejected'));
    // how often XO looks for changes
    await user.selectOptions(screen.getByLabelText('XO looks for changes'), 'every 15 minutes');
    await waitFor(() => expect(api.applicationList[0]!['syncEveryMinutes']).toBe(15));
  });
});

describe('ADR 0092: what a goal would need, before anything is built', () => {
  it('reads the goal into needs and says which can be done now, what is missing, and what was not read', async () => {
    const api = new FakeXo();
    const user = await open(api);
    const form = screen.getByRole('form', { name: 'What would a goal need' });
    await user.type(within(form).getByLabelText(/The goal, in your words/), 'email each member and update their status in the CRM');
    await user.click(within(form).getByRole('button', { name: 'Show what it needs' }));
    const needs = await screen.findByRole('list', { name: 'What it needs' });
    const items = within(needs).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Can do now Send an email through Gmail');
    expect(items[1]).toHaveTextContent('Needs a connection Update a CRM record — connect a CRM first');
    expect(items[2]).toHaveTextContent('Nothing here does this a fax service connected here');
    expect(screen.getByText(/It is about your members \(Name, Email\)/)).toBeInTheDocument();
    expect(screen.getByText(/Not read as a need: “make it nice”/)).toBeInTheDocument();
    expect(api.goalNeedsAsked).toEqual(['email each member and update their status in the CRM']);
  });
});
