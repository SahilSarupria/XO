/**
 * ADR 0091 — the organisation model, derived from structure in domains no pack describes, with file names that say nothing, then
 * with what the organisation said about it laid over it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveOrganisation,
  describeOrganisation,
  groupDatasets,
  isUninformativeName,
  namedIn,
  organisationBrief,
  roleInOrganisation,
  resolveDocumentKind,
  resolveEntityType,
  type ConstructionDoc,
  type OrganisationModel,
  type PlanFile,
} from '../src/index.js';

const TODAY = '2026-06-15';
const file = (sourceId: string, name: string, folder?: string, receivedAt?: string): PlanFile => ({
  sourceId,
  name,
  ...(folder !== undefined ? { folder } : {}),
  extension: name.slice(name.lastIndexOf('.')).toLowerCase(),
  sha256: `sha-${sourceId}`,
  size: 100,
  mediaType: 'application/octet-stream',
  ...(receivedAt !== undefined ? { receivedAt } : {}),
});

// a climbing gym: its members kept in a workbook nobody renamed, its coaches, and the sessions they run
const book1: ConstructionDoc = {
  sourceId: 'l1',
  filename: 'Book1.xlsx',
  sheet: 'Sheet1',
  rows: [
    ['Member ID', 'Full Name', 'Email', 'Joined', 'Renewal Due', 'Status', 'Fee'],
    ['M-1001', 'Asha Rao', 'asha@mail.example', '2025-01-10', '2026-06-20', 'Active', '₹1,200'],
    ['M-1002', 'Ben Ortiz', 'ben@mail.example', '2025-02-11', '2026-07-30', 'Active', '₹1,200'],
    ['M-1003', 'Chen Wei', 'chen@other.example', '2025-03-12', '2026-05-01', 'Lapsed', '₹900'],
    ['M-1004', 'Dina Shah', 'dina@mail.example', '2025-04-13', '2026-09-15', 'Active', '₹1,500'],
    ['M-1005', 'Eli Park', 'eli@mail.example', '2025-05-14', '2026-06-01', 'Lapsed', '₹900'],
    ['M-1006', 'Fay Gold', 'fay@mail.example', '2025-06-15', '2026-06-25', 'Active', '₹1,200'],
  ],
};
const coaches: ConstructionDoc = {
  sourceId: 'l2',
  filename: 'coaches.xlsx',
  rows: [
    ['Coach', 'Work Email', 'Phone'],
    ['Kiran', 'kiran@crag.example', '+91 98200 11111'],
    ['Lea', 'lea@crag.example', '+91 98200 22222'],
    ['Mo', 'mo@crag.example', '+91 98200 33333'],
  ],
};
const sessions: ConstructionDoc = {
  sourceId: 'l3',
  filename: 'sessions.csv',
  rows: [
    ['Session', 'Member', 'Held On', 'Minutes'],
    ['S1', 'M-1001', '2026-01-05', '60'],
    ['S2', 'M-1001', '2026-02-05', '90'],
    ['S3', 'M-1002', '2026-03-05', '60'],
    ['S4', 'M-1004', '2026-04-05', '45'],
    ['S5', 'M-1006', '2026-05-05', '60'],
    ['S6', 'M-1002', '2026-06-05', '60'],
  ],
};
const files: PlanFile[] = [
  file('l1', 'Book1.xlsx'),
  file('l2', 'coaches.xlsx'),
  file('l3', 'sessions.csv'),
  file('f1', 'M-1001.pdf', 'Plans', '2026-01-02T10:00:00Z'),
  file('f2', 'M-1002.pdf', 'Plans', '2026-02-02T10:00:00Z'),
  file('f3', 'M-1004.pdf', 'Plans', '2026-03-02T10:00:00Z'),
  file('f4', 'M-1006.pdf', 'Plans', '2026-04-02T10:00:00Z'),
  file('f5', 'house rules.pdf'),
];
const members = [{ id: 'owner', email: 'owner@crag.example', me: true }];

async function gym(knowledge?: Parameters<typeof deriveOrganisation>[0]['knowledge']): Promise<OrganisationModel> {
  return deriveOrganisation({
    datasets: groupDatasets([book1, coaches, sessions]),
    files,
    members,
    asOf: TODAY,
    ...(knowledge !== undefined ? { knowledge } : {}),
  });
}

const thing = (m: OrganisationModel, file: string) => m.entityTypes.find((e) => e.documents.some((d) => d.filename === file))!;
const role = (m: OrganisationModel, file: string, header: string) => thing(m, file).attributes.find((a) => a.header === header);

test('things it keeps: keys, names, contacts and what each column is, from structure alone', async () => {
  const m = await gym();
  assert.equal(m.entityTypes.length, 3);
  const members = thing(m, 'Book1.xlsx');
  assert.equal(members.nameUninformative, true, members.name);
  assert.equal(members.key, 'Member ID');
  assert.equal(members.label, 'Full Name');
  assert.deepEqual(members.contact, { email: 'Email' });
  assert.equal(members.records, 6);
  assert.equal(role(m, 'Book1.xlsx', 'Fee')?.role, 'money');
  assert.equal(role(m, 'Book1.xlsx', 'Joined')?.timing?.kind, 'history');
  // a due date some rows have passed
  assert.deepEqual(role(m, 'Book1.xlsx', 'Renewal Due')?.timing, { past: 2, next30: 2, later: 2, kind: 'spans' });
  assert.equal(role(m, 'Book1.xlsx', 'Status')?.role, 'status');
  assert.deepEqual(role(m, 'Book1.xlsx', 'Status')?.states, [
    { value: 'Active', rows: 4 },
    { value: 'Lapsed', rows: 2 },
  ]);
  assert.equal(role(m, 'coaches.xlsx', 'Phone')?.role, 'phone');
  assert.equal(role(m, 'sessions.csv', 'Minutes')?.role, 'quantity');
});

test('inside and outside parties are told by the organisation’s own email domain', async () => {
  const m = await gym();
  assert.equal(thing(m, 'coaches.xlsx').party, 'internal');
  assert.equal(thing(m, 'Book1.xlsx').party, 'external');
  assert.equal(thing(m, 'sessions.csv').party, 'unknown');
  assert.deepEqual(m.people, { members: 1, domains: ['crag.example'] });
});

test('how things relate: a column of one list holding another list’s keys is a many-to-one reference', async () => {
  const m = await gym();
  const s = thing(m, 'sessions.csv');
  const b = thing(m, 'Book1.xlsx');
  const r = m.relationships.find((x) => x.from.entityTypeId === s.id);
  assert.ok(r, JSON.stringify(m.relationships));
  assert.deepEqual([r.from.header, r.to.entityTypeId, r.to.header, r.cardinality], ['Member', b.id, 'Member ID', 'many-to-one']);
  assert.equal(role(m, 'sessions.csv', 'Member')?.role, 'reference');
  assert.equal(role(m, 'sessions.csv', 'Member')?.refersTo?.entityTypeId, b.id);
  assert.ok(s.activity !== undefined && s.activity.column === 'Held On', JSON.stringify(s.activity));
});

test('kinds of documents and whose they are, measured', async () => {
  const m = await gym();
  const plans = m.documentKinds.find((k) => k.signature.folder === 'Plans')!;
  assert.equal(plans.files, 4);
  assert.equal(plans.name, 'Plans');
  assert.equal(plans.belongsTo?.entityTypeId, thing(m, 'Book1.xlsx').id);
  assert.deepEqual(plans.belongsTo?.columns, ['Member ID']);
  assert.equal(plans.belongsTo?.recordsWithFile, 4);
  assert.equal(plans.belongsTo?.perRecord, 'one');
  assert.equal(plans.arrival?.first, '2026-01-02');
  const loose = m.documentKinds.find((k) => k.sourceIds.includes('f5'))!;
  assert.equal(loose.belongsTo, undefined);
  assert.equal(m.coverage.filesWithOwner, 4);
});

test('what structure cannot settle is asked, the most consequential first', async () => {
  const m = await gym();
  const kinds = m.questions.map((q) => q.kind);
  assert.ok(kinds.includes('name-things'), kinds.join());
  assert.ok(kinds.includes('confirm-owner'), kinds.join());
  const named = m.questions.find((q) => q.kind === 'name-things')!;
  assert.equal(named.about.entityTypeId, thing(m, 'Book1.xlsx').id);
  assert.match(named.question, /What is one row of/);
  // the ids stay the same for the same workspace
  assert.deepEqual(
    (await gym()).questions.map((q) => q.id),
    m.questions.map((q) => q.id),
  );
  assert.equal((await gym()).digest, m.digest);
});

test('what a person said is laid over the structure and outranks it; the word they use resolves', async () => {
  const before = await gym();
  const layout = thing(before, 'Book1.xlsx').layout;
  // nothing in the workspace says "client" or "climber"
  assert.equal(resolveEntityType(before, ['client']), undefined);
  const plansId = before.documentKinds.find((k) => k.signature.folder === 'Plans')!.id;
  const after = await gym({
    entityTypes: [{ layout, name: 'Climbers', aliases: ['client', 'member'], from: 'confirmed' }],
    documentKinds: [{ documentKindId: plansId, name: 'Training plans', from: 'confirmed' }],
    terms: [{ word: 'programme', refersTo: { kind: 'document-kind', id: plansId }, from: 'learned' }],
  });
  const climbers = thing(after, 'Book1.xlsx');
  assert.equal(climbers.name, 'Climbers');
  assert.equal(climbers.nameFrom, 'confirmed');
  assert.equal(climbers.confirmed, true);
  assert.equal(resolveEntityType(after, ['clients'])?.element.id, climbers.id);
  assert.equal(resolveEntityType(after, ['climber'])?.from, 'confirmed');
  assert.equal(resolveDocumentKind(after, ['plan'])?.element.id, plansId);
  assert.equal(resolveDocumentKind(after, ['programme'])?.from, 'learned');
  assert.ok(!after.questions.some((q) => q.kind === 'name-things'), JSON.stringify(after.questions));
  assert.notEqual(after.digest, before.digest);
  // a layout that gained a column is still the same thing
  const grown: ConstructionDoc = { ...book1, rows: book1.rows.map((r, i) => [...r, i === 0 ? 'Notes' : '']) };
  const again = await deriveOrganisation({
    datasets: groupDatasets([grown, coaches, sessions]),
    files,
    members,
    asOf: TODAY,
    knowledge: { entityTypes: [{ layout, name: 'Climbers', from: 'confirmed' }] },
  });
  assert.equal(thing(again, 'Book1.xlsx').name, 'Climbers');
});

test('a document kind a person said is shared has no owner and is not asked about', async () => {
  const before = await gym();
  const plansId = before.documentKinds.find((k) => k.signature.folder === 'Plans')!.id;
  const m = await gym({ documentKinds: [{ documentKindId: plansId, shared: true, from: 'confirmed' }] });
  const plans = m.documentKinds.find((k) => k.id === plansId)!;
  assert.equal(plans.shared, true);
  assert.equal(plans.belongsTo, undefined);
  assert.ok(!m.questions.some((q) => q.about.documentKindId === plansId));
});

test('a rejected relationship is not a reference', async () => {
  const before = await gym();
  const r = before.relationships[0]!;
  const m = await gym({ relationships: [{ relationshipId: r.id, status: 'rejected' }] });
  assert.equal(m.relationships.find((x) => x.id === r.id)?.status, 'rejected');
  assert.equal(role(m, 'sessions.csv', r.from.header)?.role === 'reference', false);
});

test('folders named per record are owners, not kinds; the words file names share are the kind', async () => {
  // a home-repair contractor: one folder per customer, each with a quote and some photos
  const people: ConstructionDoc = {
    sourceId: 'c1',
    filename: 'export (3).csv',
    rows: [
      ['Name', 'Email', 'Street'],
      ['Ana Lee', 'ana@x.example', '1 Elm'],
      ['Ben Ortiz', 'ben@x.example', '2 Oak'],
      ['Cara Diaz', 'cara@x.example', '3 Ash'],
      ['Dev Patel', 'dev@x.example', '4 Fir'],
      ['Eve Nash', 'eve@x.example', '5 Yew'],
    ],
  };
  const fs: PlanFile[] = [
    file('c1', 'export (3).csv'),
    ...['Ana Lee', 'Ben Ortiz', 'Cara Diaz', 'Dev Patel', 'Eve Nash'].flatMap((n, i) => [
      file(`q${i}`, 'quote.pdf', n),
      file(`p${i}`, `photo ${i}.jpg`, n),
    ]),
  ];
  const m = await deriveOrganisation({ datasets: groupDatasets([people]), files: fs, asOf: TODAY });
  const e = m.entityTypes[0]!;
  assert.equal(e.nameUninformative, true);
  const quotes = m.documentKinds.find((k) => k.signature.words.includes('quote'))!;
  assert.ok(quotes, JSON.stringify(m.documentKinds.map((k) => k.signature)));
  assert.equal(quotes.files, 5);
  assert.equal(quotes.belongsTo?.entityTypeId, e.id);
  assert.equal(quotes.belongsTo?.recordsWithFile, 5);
  const photos = m.documentKinds.find((k) => k.signature.words.includes('photo'))!;
  assert.equal(photos.belongsTo?.recordsWithFile, 5);
});

test('the brief a model may see carries names, roles and counts, never a value, a state, a file name or an address', async () => {
  const m = await gym();
  const brief = JSON.stringify(organisationBrief(m));
  for (const secret of ['Asha', 'M-1001', 'asha@', 'Active', 'Lapsed', '1,200', 'house rules', 'crag.example', '98200'])
    assert.ok(!brief.includes(secret), `brief holds ${secret}`);
  assert.match(brief, /"role":"money"/);
  assert.match(brief, /unnamed list/);
  const said = describeOrganisation(m).join('\n');
  assert.match(said, /6 .* each told apart by “Member ID”/);
});

test('names that say nothing', () => {
  for (const n of ['Book1', 'Sheet 2', 'export (3)', 'Table with Name', 'Copy of data', '2026-06-01', 'Untitled spreadsheet'])
    assert.equal(isUninformativeName(n), true, n);
  for (const n of ['Members', 'Orders june', 'Coaches', 'Stock levels']) assert.equal(isUninformativeName(n), false, n);
});

// ---------------------------------------------------------------------------------------------------------------------------
// Goals read through the organisation model

import { bindPlan, readGoal, type PlanWorkspace } from '../src/index.js';

test('a goal in the organisation’s own words: wrong list before it is understood, the right list and files after', async () => {
  // more coaches than members, so a reader going by size alone picks the wrong list
  const staff: ConstructionDoc = {
    ...coaches,
    rows: [
      coaches.rows[0]!,
      ...['Kiran', 'Lea', 'Mo', 'Noor', 'Omar', 'Pia', 'Quin'].map((n, i) => [n, `${n.toLowerCase()}@crag.example`, `+91 98200 1000${i}`]),
    ],
  };
  const datasets = groupDatasets([book1, staff, sessions]);
  const goal = 'Send each climber their programme';
  const base: PlanWorkspace = { datasets, files, members };
  const blind = await bindPlan(readGoal(goal, base), base, goal, TODAY);
  const blindList = blind.outcome === 'composed' && blind.plan.stages[0]?.op === 'records' ? blind.plan.stages[0].label : undefined;
  assert.notEqual(blindList, datasets.find((d) => d.documents[0]?.filename === 'Book1.xlsx')!.label);

  const derived = await deriveOrganisation({ datasets, files, members, asOf: TODAY });
  const book = thing(derived, 'Book1.xlsx');
  const plansId = derived.documentKinds.find((k) => k.signature.folder === 'Plans')!.id;
  const organisation = await deriveOrganisation({
    datasets,
    files,
    members,
    asOf: TODAY,
    knowledge: {
      entityTypes: [{ layout: book.layout, name: 'Climbers', from: 'confirmed' }],
      terms: [{ word: 'programme', refersTo: { kind: 'document-kind', id: plansId }, from: 'learned' }],
    },
  });
  const ws: PlanWorkspace = { ...base, organisation };
  const p = readGoal(goal, ws);
  const b = await bindPlan(p, ws, goal, TODAY);
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') return;
  const records = b.plan.stages[0];
  assert.ok(records?.op === 'records' && records.layout.join() === book.layout.join(), JSON.stringify(records));
  const match = b.plan.stages.find((s) => s.op === 'match_files');
  assert.ok(match?.op === 'match_files' && match.columns.join() === 'Member ID', JSON.stringify(match));
  // four climbers have their plan; the house rules go to nobody
  const attached = b.batch.items.flatMap((i) => i.files.map((f) => f.sourceId)).sort();
  assert.deepEqual(attached, ['f1', 'f2', 'f3', 'f4']);
  assert.equal(b.batch.messages.length, 4);
});

test('K16: a process’s own words link it to the lists and documents they name, a person’s word first; a word two lists share links neither', async () => {
  const before = await gym();
  const layout = thing(before, 'Book1.xlsx').layout;
  const plansId = before.documentKinds.find((k) => k.signature.folder === 'Plans')!.id;
  const m = await gym({
    entityTypes: [{ layout, name: 'Climbers', aliases: ['member'], from: 'confirmed' }],
    documentKinds: [{ documentKindId: plansId, name: 'Training plans', from: 'confirmed' }],
  });
  const text = 'Renewals. Two weeks before the renewal date, remind each member and attach their training plan.';
  const named = namedIn(m, text);
  assert.deepEqual(
    named.lists.map((l) => [l.element.name, l.words, l.from]),
    [['Climbers', ['member'], 'confirmed']],
  );
  assert.deepEqual(
    named.documents.map((d) => [d.element.name, d.from]),
    [['Training plans', 'confirmed']],
  );
  // words that name nothing the organisation keeps link nothing
  assert.deepEqual(namedIn(m, 'Clean the chalk buckets every Friday.').lists, []);
  // a word two lists are both known by names neither
  const ambiguous = await gym({
    entityTypes: [
      { layout, name: 'Climbers', aliases: ['regular'], from: 'confirmed' },
      { layout: thing(before, 'coaches.xlsx').layout, name: 'Coaches', aliases: ['regular'], from: 'confirmed' },
    ],
  });
  assert.deepEqual(namedIn(ambiguous, 'Call each regular').lists, []);
  assert.deepEqual(
    namedIn(ambiguous, 'Call each regular climber').lists.map((l) => l.element.name),
    ['Climbers'],
  );
});

test('K16: a role a step states is found among the organisation’s own people, by the value of a team column or a list’s name; never guessed', async () => {
  const staff: ConstructionDoc = {
    sourceId: 'l4',
    filename: 'staff.xlsx',
    rows: [
      ['Name', 'Work Email', 'Team'],
      ['Kiran', 'kiran@crag.example', 'Front desk'],
      ['Lea', 'lea@crag.example', 'Accounts'],
      ['Mo', 'mo@crag.example', 'Accounts'],
      ['Nia', 'nia@crag.example', 'Coaching'],
      ['Oz', 'oz@crag.example', 'Front desk'],
      ['Pia', 'pia@crag.example', 'Coaching'],
    ],
  };
  const m = await deriveOrganisation({
    datasets: groupDatasets([book1, staff, sessions]),
    files: [...files, file('l4', 'staff.xlsx')],
    members,
    asOf: TODAY,
  });
  const team = thing(m, 'staff.xlsx');
  assert.equal(team.party, 'internal');
  assert.deepEqual(roleInOrganisation(m, 'the accounts team'), {
    entityTypeId: team.id,
    list: team.name,
    column: 'Team',
    value: 'Accounts',
    people: 2,
  });
  assert.equal(roleInOrganisation(m, 'Front Desk')?.value, 'Front desk');
  // the members are outside parties: a role is never found among them, and a role no list holds is not guessed
  assert.equal(roleInOrganisation(m, 'the compliance officer'), undefined);
  assert.equal(roleInOrganisation(m, 'Active'), undefined);
});
