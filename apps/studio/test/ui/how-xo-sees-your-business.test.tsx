/**
 * ADR 0091 — How XO sees your business, in What XO knows: the lists and documents XO understands, the questions it could not
 * settle, answering one (which becomes approved knowledge), and forgetting what was said. A domain no pack describes (a dance
 * school), with a workbook nobody renamed.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openScreen, workspaceReady, openCreated } from './nav';

async function open(api: FakeXo) {
  window.history.replaceState(null, '', '#/home');
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Studio Steps');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Studio Steps');
  await openScreen(user, 'What XO knows');
  await screen.findByRole('heading', { name: 'How XO sees your business' });
  return user;
}

const seeded = () => {
  const api = new FakeXo();
  api.organisation.entityTypes = [
    {
      id: 'et_0000000000000001',
      name: 'Sheet1',
      nameFrom: 'derived',
      nameUninformative: true,
      aliases: [],
      documents: [{ filename: 'Book1.xlsx' }],
      records: 42,
      key: 'Pupil No',
      label: 'Pupil',
      contact: { email: 'Parent Email' },
      party: 'external',
      confirmed: false,
    },
  ];
  api.organisation.documentKinds = [
    {
      id: 'dk_0000000000000001',
      name: 'Grades',
      nameFrom: 'derived',
      aliases: [],
      files: 40,
      examples: ['P-01.pdf'],
      belongsTo: { entityTypeId: 'et_0000000000000001', columns: ['Pupil No'], recordsWithFile: 40, records: 42, from: 'derived' },
    },
    {
      id: 'dk_0000000000000002',
      name: 'Quotation',
      nameFrom: 'derived',
      aliases: [],
      files: 4,
      examples: ['scan_001.pdf'],
      toldBy: 'content',
    },
  ];
  api.organisation.questions = [
    {
      id: 'q_1',
      kind: 'name-things',
      about: { entityTypeId: 'et_0000000000000001' },
      question: 'What is one row of “Sheet1”? (42 rows, named by “Pupil”)',
      why: 'its file and sheet names do not say what it holds',
      suggestions: [],
    },
    {
      id: 'q_2',
      kind: 'confirm-owner',
      about: { documentKindId: 'dk_0000000000000001', entityTypeId: 'et_0000000000000001' },
      question: 'Are the files in “Grades” each “Sheet1” record’s own, found by “Pupil No”?',
      why: 'XO matched them by name and folder',
      suggestions: ['Sheet1'],
    },
  ];
  return api;
};

describe('How XO sees your business', () => {
  it('shows what XO understands, asks what it could not tell, and keeps the answer as knowledge', async () => {
    const api = seeded();
    const user = await open(api);
    expect(screen.getByLabelText('What XO sees')).toHaveTextContent(
      '1 list of things your business keeps (1 not yet named), and 2 kinds of document; 40 of 44 files are matched to whoever they belong to.',
    );
    const things = screen.getByRole('list', { name: 'Things your business keeps' });
    expect(within(things).getByText('Sheet1 (not named yet)')).toBeInTheDocument();
    expect(
      within(things).getByText(
        /42 rows in Book1\.xlsx; each told apart by “Pupil No”; reached by “Parent Email”; outside your organisation/,
      ),
    ).toBeInTheDocument();
    const kinds = screen.getByRole('list', { name: 'Kinds of documents' });
    expect(within(kinds).getByText(/Each belongs to one of Sheet1, found by “Pupil No”: 40 of 42 have one/)).toBeInTheDocument();
    // K1: a kind told apart by what its files say, not by their names
    expect(within(kinds).getByLabelText('Documents: Quotation')).toHaveTextContent(/Told apart by what they say, not by their names/);

    const questions = screen.getByRole('list', { name: 'Questions about your business' });
    const first = within(questions).getAllByLabelText('A question about your business')[0]!;
    await user.type(within(first).getByLabelText('What one row is'), 'Pupils');
    await user.type(within(first).getByLabelText(/Other words your people use/), 'student, dancer');
    await user.click(within(first).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.organisation.answers).toEqual([
        { about: 'entity-type', entityTypeId: 'et_0000000000000001', name: 'Pupils', aliases: ['student', 'dancer'] },
      ]),
    );
    expect(await screen.findByText('Saved. XO will read goals with these words.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Things your business keeps' })).getByText('Pupils')).toBeInTheDocument();
    expect(screen.getByText('Also called: student, dancer')).toBeInTheDocument();

    const said = screen.getByRole('list', { name: 'What you told XO' });
    expect(within(said).getByText(/are Pupils/)).toBeInTheDocument();
    await user.click(within(said).getByRole('button', { name: 'Forget' }));
    await waitFor(() => expect(api.organisation.forgotten).toEqual(['clm_1']));
    expect(await screen.findByText('Forgotten. XO will ask again if it needs to.')).toBeInTheDocument();
  });

  it('documents that are not anyone’s own are said to be shared', async () => {
    const api = seeded();
    const user = await open(api);
    const q = screen
      .getAllByLabelText('A question about your business')
      .find((x) => within(x).queryByText(/Are the files in “Grades”/) !== null)!;
    await user.click(within(q).getByRole('button', { name: 'No, they are shared' }));
    await waitFor(() =>
      expect(api.organisation.answers).toEqual([{ about: 'document-kind', documentKindId: 'dk_0000000000000001', shared: true }]),
    );
    expect(await screen.findByText(/Shared, not anyone’s own/)).toBeInTheDocument();
  });

  it('K3: which column tells the rows apart, and whether two lists hold the same things, are answered on the screen', async () => {
    const api = seeded();
    api.organisation.entityTypes.push(
      {
        id: 'et_0000000000000002',
        name: 'Visits',
        nameFrom: 'derived',
        nameUninformative: false,
        aliases: [],
        documents: [{ filename: 'visits.csv' }],
        records: 30,
        party: 'unknown',
        confirmed: false,
      },
      {
        id: 'et_0000000000000003',
        name: 'Roster',
        nameFrom: 'derived',
        nameUninformative: false,
        aliases: [],
        documents: [{ filename: 'roster.csv' }],
        records: 42,
        key: 'Pupil No',
        party: 'unknown',
        confirmed: false,
      },
    );
    api.organisation.questions = [
      {
        id: 'q_3',
        kind: 'no-key',
        about: { entityTypeId: 'et_0000000000000002' },
        question: 'Which column of “Visits” tells one row from another?',
        why: 'no column is filled and different on every row',
        suggestions: ['Ref'],
      },
      {
        id: 'q_4',
        kind: 'same-things',
        about: { entityTypeId: 'et_0000000000000001', otherEntityTypeId: 'et_0000000000000003' },
        question: 'Are “Sheet1” and “Roster” lists of the same things? (42 share a “Pupil No”)',
        why: 'they share most of their identifiers and several columns',
        suggestions: [],
      },
    ];
    const user = await open(api);
    const key = screen
      .getAllByLabelText('A question about your business')
      .find((x) => within(x).queryByText(/Which column of “Visits”/) !== null)!;
    await user.click(within(key).getByRole('button', { name: '“Ref”' }));
    await waitFor(() => expect(api.organisation.answers).toEqual([{ about: 'key', entityTypeId: 'et_0000000000000002', column: 'Ref' }]));
    expect(await screen.findByText('Saved. XO tells the rows apart by “Ref”.')).toBeInTheDocument();
    const things = screen.getByRole('list', { name: 'Things your business keeps' });
    expect(within(things).getByText(/30 rows in visits\.csv; each told apart by “Ref” \(you said\)/)).toBeInTheDocument();

    const same = screen
      .getAllByLabelText('A question about your business')
      .find((x) => within(x).queryByText(/lists of the same things/) !== null)!;
    await user.click(within(same).getByRole('button', { name: 'Yes, the same things' }));
    await waitFor(() =>
      expect(api.organisation.answers.at(-1)).toEqual({
        about: 'same-things',
        entityTypeId: 'et_0000000000000001',
        otherEntityTypeId: 'et_0000000000000003',
        same: true,
      }),
    );
    expect(await screen.findByText('Saved. XO treats them as the same things.')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Things your business keeps' })).getByText('The same things as “Roster” (you said).'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Questions about your business' })).toBeNull();
  });

  it('K3: “no single column does” is an answer too', async () => {
    const api = seeded();
    api.organisation.entityTypes[0]!['key'] = undefined;
    api.organisation.questions = [
      {
        id: 'q_3',
        kind: 'no-key',
        about: { entityTypeId: 'et_0000000000000001' },
        question: 'Which column of “Sheet1” tells one row from another?',
        why: 'no column is filled and different on every row',
        suggestions: [],
      },
    ];
    const user = await open(api);
    await user.click(screen.getByRole('button', { name: 'No single column does' }));
    await waitFor(() => expect(api.organisation.answers).toEqual([{ about: 'key', entityTypeId: 'et_0000000000000001', column: null }]));
    expect(await screen.findByText(/no single column tells them apart \(you said\)/)).toBeInTheDocument();
  });

  it('with nothing kept yet, says what to add', async () => {
    await open(new FakeXo());
    expect(screen.getByLabelText('What XO sees')).toHaveTextContent('No lists yet.');
  });
});

describe('ADR 0094: your organisation’s rules', () => {
  it('lists the rules, adds one with what it applies to and when, and retires one', async () => {
    const api = seeded();
    api.capabilityList = [
      {
        id: 'records.record.create',
        family: 'records',
        title: 'Create a record in another system',
        state: 'authorized',
        sideEffect: 'write',
        approval: 'per_run',
        inputs: [],
        outputs: [],
        means: [],
      },
    ];
    const user = await open(api);
    const rules = within(
      await screen
        .findByRole('region', { name: 'Your organisation’s rules' })
        .catch(() => screen.getByLabelText('Add a rule').closest('section')!),
    );
    expect(await rules.findByText('No rule yet.')).toBeInTheDocument();
    const form = within(screen.getByRole('form', { name: 'Add a rule' }));
    await user.type(form.getByLabelText('Its name'), 'Claims mean a person');
    await user.selectOptions(form.getByLabelText('XO must not do'), 'thing:records.record.create');
    await user.type(form.getByLabelText(/^When/), 'claims_last_year > 0');
    await user.type(form.getByLabelText('Because'), 'a person renews those');
    await user.type(form.getByLabelText(/^In force from/), '2027-01-01');
    await user.click(form.getByRole('button', { name: 'Add the rule' }));
    const rule = await screen.findByLabelText('Rule: Claims mean a person');
    expect(rule).toHaveTextContent(
      'XO does not do “Create a record in another system” when Claims last year is more than 0, because a person renews those.',
    );
    expect(rule).toHaveTextContent('In force from 2027-01-01.');
    expect(api.xoRequests.at(-1)?.body).toEqual({
      name: 'Claims mean a person',
      applies: { kind: 'capability', id: 'records.record.create' },
      when: 'claims_last_year > 0',
      because: 'a person renews those',
      from: '2027-01-01',
    });
    // V10: a rule that asks a person to check first, with its place in the order, and where it overlaps the first
    api.policyOverlaps = [
      {
        policyIds: ['clm_1', 'clm_2'],
        names: ['Claims mean a person', 'Big claims are checked'],
        conditions: 'may',
        decidedBy: 'clm_1',
        inWords: '“Claims mean a person” and “Big claims are checked” both apply. Where both hold, “Claims mean a person” forbids it.',
      },
    ];
    await user.type(form.getByLabelText('Its name'), 'Big claims are checked');
    await user.selectOptions(form.getByLabelText('What happens'), 'review');
    await user.selectOptions(form.getByLabelText('A person checks'), 'thing:records.record.create');
    await user.type(form.getByLabelText(/^When/), 'claims_last_year > 5');
    await user.type(form.getByLabelText('Because'), 'an underwriter looks');
    await user.type(form.getByLabelText(/^Order/), '2');
    await user.click(form.getByRole('button', { name: 'Add the rule' }));
    const checked = await screen.findByLabelText('Rule: Big claims are checked');
    expect(checked).toHaveTextContent(
      '2nd · Big claims are checked' +
        'A person checks “Create a record in another system” before XO does it when Claims last year is more than 5, because an underwriter looks.',
    );
    expect(checked).toHaveTextContent('Overlaps one other rule');
    expect(api.xoRequests.at(-1)?.body).toEqual({
      name: 'Big claims are checked',
      effect: 'review',
      order: 2,
      applies: { kind: 'capability', id: 'records.record.create' },
      when: 'claims_last_year > 5',
      because: 'an underwriter looks',
    });
    expect(
      within(screen.getByLabelText('Where rules overlap')).getByText(/Where both hold, “Claims mean a person” forbids it\./),
    ).toBeInTheDocument();
    api.policyOverlaps = [];

    await user.click(within(rule).getByRole('button', { name: 'More for Claims mean a person' }));
    await user.click(screen.getByRole('menuitem', { name: 'Retire…' }));
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Retire “Claims mean a person”?' })).getByRole('button', { name: 'Retire the rule' }),
    );
    await waitFor(() => expect(screen.queryByLabelText('Rule: Claims mean a person')).toBeNull());
  });
});
