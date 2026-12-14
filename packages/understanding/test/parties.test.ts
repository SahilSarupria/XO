/**
 * K18 — inside and outside parties told apart without any member's address: the organisation's own domain is read from where it
 * lists its own people, from public mail services (private individuals), and from what a list is called. Measured on a labelled
 * set of 28 lists in 8 organisations; the bar is 90%.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveOrganisation, groupDatasets, inferOwnDomains, type ConstructionDoc } from '../src/index.js';

type Party = 'internal' | 'external';
interface Org {
  readonly lists: readonly { readonly name: string; readonly rows: readonly (readonly string[])[]; readonly party: Party }[];
}

const people = (n: number, domain: string, prefix: string) =>
  Array.from({ length: n }, (_, k) => [`${prefix}${k + 1}`, `${prefix.toLowerCase()}${k + 1}@${domain}`]);

const ORGS: readonly Org[] = [
  // a broker: staff at their own domain, clients at companies, an account manager column naming staff
  {
    lists: [
      { name: 'Staff.csv', party: 'internal', rows: [['Name', 'Email'], ...people(5, 'brokerco.example', 'S')] },
      {
        name: 'Clients.csv',
        party: 'external',
        rows: [
          ['Client', 'Email', 'Account manager'],
          ...Array.from({ length: 6 }, (_, k) => [`C${k}`, `c${k}@firm${k}.example`, `s${(k % 5) + 1}@brokerco.example`]),
        ],
      },
      {
        name: 'Carriers.csv',
        party: 'external',
        rows: [['Carrier', 'Email'], ...people(4, 'carrier.example', 'K').map((r, k) => [r[0]!, `desk@carrier${k}.example`])],
      },
    ],
  },
  // a bakery: customers at public mail services, the team at the bakery's domain
  {
    lists: [
      { name: 'Book1.xlsx', party: 'external', rows: [['Customer', 'Email'], ...people(6, 'gmail.com', 'P')] },
      { name: 'Rota.csv', party: 'internal', rows: [['Team member', 'Email'], ...people(4, 'bakehouse.example', 'T')] },
      { name: 'Orders.csv', party: 'external', rows: [['Order', 'Customer email'], ...people(6, 'yahoo.com', 'O')] },
    ],
  },
  // an agency: no staff list, but the same domain owns the "Assigned to" column in two lists
  {
    lists: [
      {
        name: 'Projects.csv',
        party: 'external',
        rows: [
          ['Project', 'Client email', 'Assigned to'],
          ...Array.from({ length: 5 }, (_, k) => [`P${k}`, `pm@brand${k}.example`, `a${k % 3}@agency.example`]),
        ],
      },
      {
        name: 'Tickets.csv',
        party: 'external',
        rows: [
          ['Ticket', 'Requester', 'Owner'],
          ...Array.from({ length: 5 }, (_, k) => [`T${k}`, `help@shop${k}.example`, `a${k % 3}@agency.example`]),
        ],
      },
      { name: 'Freelancers.csv', party: 'external', rows: [['Name', 'Email'], ...people(4, 'outlook.com', 'F')] },
    ],
  },
  // a clinic-like practice described with no domain words: people, and the companies that pay
  {
    lists: [
      { name: 'People.csv', party: 'internal', rows: [['Name', 'Email'], ...people(5, 'practice.example', 'D')] },
      {
        name: 'Payers.csv',
        party: 'external',
        rows: [['Payer', 'Email'], ...Array.from({ length: 4 }, (_, k) => [`Y${k}`, `claims@payer${k}.example`])],
      },
      { name: 'Visitors.csv', party: 'external', rows: [['Visitor', 'Email'], ...people(5, 'hotmail.com', 'V')] },
      { name: 'Shifts.csv', party: 'internal', rows: [['Shift', 'Handled by'], ...people(5, 'practice.example', 'D')] },
    ],
  },
  // a manufacturer: suppliers and buyers at companies, employees at its domain
  {
    lists: [
      { name: 'Employees.xlsx', party: 'internal', rows: [['Employee', 'Work email'], ...people(6, 'makers.example', 'E')] },
      {
        name: 'Suppliers.xlsx',
        party: 'external',
        rows: [['Supplier', 'Email'], ...Array.from({ length: 5 }, (_, k) => [`U${k}`, `sales@supp${k}.example`])],
      },
      {
        name: 'Buyers.xlsx',
        party: 'external',
        rows: [['Buyer', 'Email'], ...Array.from({ length: 5 }, (_, k) => [`B${k}`, `buy@retail${k}.example`])],
      },
      { name: 'Approvals.csv', party: 'internal', rows: [['Item', 'Approved by'], ...people(4, 'makers.example', 'E')] },
    ],
  },
  // a firm whose lists have no addresses at all: told by their names
  {
    lists: [
      {
        name: 'Team.csv',
        party: 'internal',
        rows: [
          ['Name', 'Phone'],
          ['A', '1'],
          ['B', '2'],
        ],
      },
      {
        name: 'Customers.csv',
        party: 'external',
        rows: [
          ['Customer', 'Phone'],
          ['C', '3'],
          ['D', '4'],
        ],
      },
      {
        name: 'Leads.csv',
        party: 'external',
        rows: [
          ['Lead', 'Phone'],
          ['E', '5'],
          ['F', '6'],
        ],
      },
    ],
  },
  // a school-like body described generically: staff and the contacts it writes to
  {
    lists: [
      { name: 'Staff list.csv', party: 'internal', rows: [['Name', 'Email'], ...people(5, 'academy.example', 'R')] },
      { name: 'Contacts.csv', party: 'external', rows: [['Contact', 'Email'], ...people(6, 'gmail.com', 'G')] },
      {
        name: 'Vendors.csv',
        party: 'external',
        rows: [['Vendor', 'Email'], ...Array.from({ length: 4 }, (_, k) => [`W${k}`, `ops@vendor${k}.example`])],
      },
      { name: 'Reviewers.csv', party: 'internal', rows: [['Reviewer', 'Email'], ...people(3, 'academy.example', 'R')] },
    ],
  },
  // a consultancy: partners named in a sheet with an unhelpful name, but its domain recurs as the owner of the work
  {
    lists: [
      { name: 'Sheet1.xlsx', party: 'internal', rows: [['Name', 'Email'], ...people(4, 'consult.example', 'N')] },
      {
        name: 'Engagements.csv',
        party: 'external',
        rows: [
          ['Engagement', 'Client contact', 'Owner'],
          ...Array.from({ length: 5 }, (_, k) => [`E${k}`, `cfo@co${k}.example`, `n${(k % 4) + 1}@consult.example`]),
        ],
      },
      {
        name: 'Proposals.csv',
        party: 'external',
        rows: [
          ['Proposal', 'Prospect email', 'Prepared by'],
          ...Array.from({ length: 4 }, (_, k) => [`R${k}`, `ceo@new${k}.example`, `n${(k % 4) + 1}@consult.example`]),
        ],
      },
      {
        name: 'Partners.csv',
        party: 'external',
        rows: [['Partner firm', 'Email'], ...Array.from({ length: 3 }, (_, k) => [`Q${k}`, `hello@ally${k}.example`])],
      },
    ],
  },
];

test('K18: inside and outside parties told apart without member addresses, at least 90% of a labelled set', async () => {
  let right = 0;
  let total = 0;
  const wrong: string[] = [];
  for (const [o, org] of ORGS.entries()) {
    const docs: ConstructionDoc[] = org.lists.map((l, k) => ({
      sourceId: `o${o}_${k}`,
      filename: l.name,
      rows: l.rows.map((r) => [...r]),
    }));
    const model = await deriveOrganisation({ datasets: groupDatasets(docs), files: [], members: [], asOf: '2026-12-01' });
    assert.equal(model.entityTypes.length, org.lists.length);
    for (const [k, l] of org.lists.entries()) {
      const e = model.entityTypes[k];
      total++;
      if (e?.party === l.party) right++;
      else wrong.push(`${l.name}: ${e?.party ?? 'missing'} (${e?.partyBasis ?? ''}) not ${l.party}`);
    }
  }
  assert.equal(total, 28);
  const share = right / total;
  assert.ok(share >= 0.9, `${right} of ${total}: ${wrong.join(' | ')}`);
});

test('K18: a domain mostly met where outside parties are listed is never taken as the organisation’s own', () => {
  const r = inferOwnDomains([
    { list: 'Clients', header: 'Email', addresses: ['a@big.example', 'b@big.example', 'c@big.example'] },
    { list: 'Orders', header: 'Customer email', addresses: ['a@big.example', 'd@big.example'] },
    { list: 'Staff', header: 'Email', addresses: ['me@mine.example', 'you@mine.example'] },
    { list: 'Staff', header: 'Email', addresses: ['x@gmail.com'] },
  ]);
  assert.deepEqual([...r.domains], ['mine.example']);
});

test('K18: member addresses still decide when there are any', async () => {
  const docs: ConstructionDoc[] = [
    { sourceId: 'm1', filename: 'Staff.csv', rows: [['Name', 'Email'], ...people(3, 'other.example', 'Z')] },
  ];
  const model = await deriveOrganisation({
    datasets: groupDatasets(docs),
    files: [],
    members: [{ email: 'boss@mine.example' } as never],
    asOf: '2026-12-01',
  });
  assert.equal(model.entityTypes[0]!.party, 'external', 'the members say the organisation is mine.example');
  assert.equal(model.people.domainsInferred, undefined);
});
