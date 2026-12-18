/**
 * G2j — writes the synthetic goal set (sets/goal-kinds/): a small arts studio's lists and documents, and goals of every kind as its
 * owner might type them, each labelled with what a careful person means by it (its kinds, the list it is about, the rows it picks,
 * who it writes to, whether it repeats) or that XO cannot do it. Written by the author of G2j alongside the gate, so it measures the
 * method and can never release a kind (only a real, blind set can). Run: `node --import tsx sets/generate-goal-kinds.ts`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./goal-kinds/', import.meta.url));
const csv = (rows: readonly (readonly (string | number)[])[]) =>
  `${rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',')).join('\n')}\n`;

const people = ['Asha Rao', 'Ben Ortiz', 'Chen Wei', 'Dina Shah', 'Eli Park', 'Fay Gold', 'Gita Iyer', 'Hari Das', 'Ines Roy', 'Jai Menon'];
const members = [
  ['Member Code', 'Full Name', 'Email', 'City', 'Plan', 'Status', 'Renewal date', 'Balance', 'Notes'],
  ...people.map((p, i) => [
    `M-${1001 + i}`,
    p,
    `${p.split(' ')[0]!.toLowerCase()}@mail.example`,
    ['Pune', 'Mumbai', 'Pune', 'Thane', 'Mumbai'][i % 5]!,
    ['Basic', 'Plus', 'Studio'][i % 3]!,
    ['Active', 'Paused', 'Active', 'Active', 'Left'][i % 5]!,
    `2027-0${(i % 6) + 1}-1${i % 10}`,
    [0, 1500, 300, 2400, 0, 800, 1200, 0, 3100, 450][i]!,
    [
      'Loves the wheel class and brought a friend along last week',
      'Unhappy that the evening batch was cancelled twice this month',
      'Asked whether the studio could open earlier on weekends',
      'Very pleased with the new glaze colours and the kiln times',
      'Moved away from the city and will not be renewing this year',
      'Complained about the noise from the road during sessions',
      'Wants to bring her daughter to the weekend children class',
      'Happy with the teachers but finds the fee a little high',
      'Frustrated that his booking was lost and nobody called back',
      'Enjoys the quiet morning sessions and the friendly front desk',
    ][i]!,
  ]),
];
const bookings = [
  ['Booking No', 'Member Code', 'Session date', 'Seats', 'Paid?', 'Amount'],
  ...Array.from({ length: 12 }, (_, i) => [
    5001 + i,
    `M-${1001 + (i % 7)}`,
    `2027-01-${String((i % 9) + 10).padStart(2, '0')}`,
    (i % 4) + 1,
    ['Paid', 'Not paid', 'Paid'][i % 3]!,
    [600, 1200, 2400, 1800][i % 4]!,
  ]),
];
const staff = [
  ['Emp ID', 'Name', 'Work email', 'Department', 'Salary'],
  ['E-01', 'Kiran Joshi', 'kiran@studio.example', 'Teaching', 42000],
  ['E-02', 'Lea Fernandes', 'lea@studio.example', 'Teaching', 40000],
  ['E-03', 'Mo Khan', 'mo@studio.example', 'Front desk', 28000],
  ['E-04', 'Nina Paul', 'nina@studio.example', 'Teaching', 41000],
];

type Goal = {
  id: string;
  goal: string;
  kinds?: string[];
  possible?: false;
  list?: string;
  filters?: { column: string; value?: string | number }[];
  to?: string;
  schedule?: boolean;
};
const M = 'members.csv';
const B = 'bookings.csv';
const goals: Goal[] = [
  // finding and listing, nothing leaves XO
  { id: 'l1', goal: 'List the members in Pune', kinds: ['list'], list: M, filters: [{ column: 'City', value: 'Pune' }] },
  { id: 'l2', goal: 'Show members whose status is Paused', kinds: ['list'], list: M, filters: [{ column: 'Status', value: 'Paused' }] },
  { id: 'l3', goal: 'Which members have a balance above 1000?', kinds: ['list'], list: M, filters: [{ column: 'Balance', value: 1000 }] },
  { id: 'l4', goal: 'Count the members on each plan', kinds: ['list'], list: M },
  { id: 'l5', goal: 'Show the bookings that are not paid', kinds: ['list'], list: B, filters: [{ column: 'Paid?' }] },
  // writing to each record
  {
    id: 'm1',
    goal: 'Email each member in Pune about the new timetable',
    kinds: ['message'],
    list: M,
    filters: [{ column: 'City', value: 'Pune' }],
    to: 'Email',
  },
  {
    id: 'm2',
    goal: 'Email members whose balance is above 1000 to remind them to pay',
    kinds: ['message'],
    list: M,
    filters: [{ column: 'Balance', value: 1000 }],
    to: 'Email',
  },
  {
    id: 'm3',
    goal: 'Write to every paused member asking if they would like to come back',
    kinds: ['message'],
    list: M,
    filters: [{ column: 'Status', value: 'Paused' }],
    to: 'Email',
  },
  { id: 'm4', goal: 'Email every member about the holiday closure', kinds: ['message'], list: M, to: 'Email' },
  {
    id: 'm5',
    goal: 'Every Monday email members whose balance is above 1000',
    kinds: ['message'],
    list: M,
    filters: [{ column: 'Balance', value: 1000 }],
    to: 'Email',
    schedule: true,
  },
  // sending each record its own files
  { id: 'd1', goal: 'Send each member their certificate', kinds: ['documents'], list: M, to: 'Email' },
  {
    id: 'd2',
    goal: 'Email every active member their certificate',
    kinds: ['documents'],
    list: M,
    filters: [{ column: 'Status', value: 'Active' }],
    to: 'Email',
  },
  {
    id: 'd3',
    goal: 'Send the members in Mumbai their certificates',
    kinds: ['documents'],
    list: M,
    filters: [{ column: 'City', value: 'Mumbai' }],
    to: 'Email',
  },
  // who is missing which documents
  { id: 'x1', goal: 'Which members are missing their ID proof?', kinds: ['missing-documents'], list: M },
  { id: 'x2', goal: 'Find the members who have no certificate', kinds: ['missing-documents'], list: M },
  { id: 'x3', goal: 'Check which members are missing their certificate or their ID proof', kinds: ['missing-documents'], list: M },
  // a model reads each record and decides
  { id: 'j1', goal: "Read each member's notes and sort them into happy or unhappy", kinds: ['judgment'], list: M },
  { id: 'j2', goal: "Summarise each member's notes", kinds: ['judgment'], list: M },
  { id: 'j3', goal: "Classify each member's notes as urgent or not urgent", kinds: ['judgment'], list: M },
  // telling your own people
  {
    id: 'a1',
    goal: 'Every Monday email me the paused members',
    kinds: ['alert'],
    list: M,
    filters: [{ column: 'Status', value: 'Paused' }],
    schedule: true,
  },
  {
    id: 'a2',
    goal: 'Every morning tell me which bookings are not paid',
    kinds: ['alert'],
    list: B,
    filters: [{ column: 'Paid?' }],
    schedule: true,
  },
  {
    id: 'a3',
    goal: 'Let me know which members have a balance above 2000',
    kinds: ['alert'],
    list: M,
    filters: [{ column: 'Balance', value: 2000 }],
  },
  // filing documents as they arrive
  { id: 'f1', goal: 'File new certificates into the Certificates folder', kinds: ['filing'] },
  { id: 'f2', goal: 'When new documents arrive, file them in the Received folder', kinds: ['filing'] },
  { id: 'f3', goal: 'Put every new ID proof into the ID proofs folder', kinds: ['filing'] },
  // changing another system
  {
    id: 's1',
    goal: 'Send the paused members to the CRM',
    kinds: ['system-change'],
    list: M,
    filters: [{ column: 'Status', value: 'Paused' }],
  },
  { id: 's2', goal: 'Post each unpaid booking to the CRM', kinds: ['system-change'], list: B, filters: [{ column: 'Paid?' }] },
  {
    id: 's3',
    goal: 'Send every member in Thane to the CRM',
    kinds: ['system-change'],
    list: M,
    filters: [{ column: 'City', value: 'Thane' }],
  },
  // waiting, and following up
  {
    id: 'u1',
    goal: "Email each member in Pune about the new timetable and remind those who don't reply after 3 days",
    kinds: ['message', 'follow-up'],
    list: M,
    filters: [{ column: 'City', value: 'Pune' }],
    to: 'Email',
  },
  {
    id: 'u2',
    goal: "Send each member their certificate and follow up after a week with those who haven't replied",
    kinds: ['documents', 'follow-up'],
    list: M,
    to: 'Email',
  },
  {
    id: 'u3',
    goal: 'Email the paused members asking if they would like to come back, and remind them after 5 days if they do not answer',
    kinds: ['message', 'follow-up'],
    list: M,
    filters: [{ column: 'Status', value: 'Paused' }],
    to: 'Email',
  },
  // what XO cannot do: it should say so, not build something else
  { id: 'n1', goal: 'Book a flight for each member', possible: false },
  { id: 'n2', goal: 'Phone each member and talk to them about renewing', possible: false },
  { id: 'n3', goal: 'Pay each staff member their salary', possible: false },
];

const pdf = (who: string) => Buffer.from(`%PDF-1.4\n% ${who}\n`);
mkdirSync(`${ROOT}lists`, { recursive: true });
mkdirSync(`${ROOT}documents`, { recursive: true });
writeFileSync(`${ROOT}lists/members.csv`, csv(members));
writeFileSync(`${ROOT}lists/bookings.csv`, csv(bookings));
writeFileSync(`${ROOT}lists/staff.csv`, csv(staff));
people.slice(0, 8).forEach((p) => writeFileSync(`${ROOT}documents/${p} certificate.pdf`, pdf(p)));
people.slice(2, 8).forEach((p) => writeFileSync(`${ROOT}documents/${p} ID proof.pdf`, pdf(p)));
writeFileSync(
  `${ROOT}labels.json`,
  `${JSON.stringify(
    {
      format: 'xo-goal-set/1',
      id: 'goal-kinds-synthetic',
      version: '1',
      provenance: 'synthetic',
      labelledBy: 'author of G2j',
      labelledWith: 'construction',
      asOf: '2026-12-15',
      description:
        'An arts studio’s members, bookings and staff, its members’ certificates and ID proofs, and goals of every kind as its owner might type them. Written by the author of G2j alongside the gate: it measures the method and releases nothing.',
      workspace: {
        lists: ['lists/members.csv', 'lists/bookings.csv', 'lists/staff.csv'],
        documents: 'documents',
        members: [{ id: 'me', email: 'owner@studio.example', name: 'Studio owner', me: true }],
        destinations: [{ id: 'dest_crm', name: 'CRM', kind: 'webhook' }],
      },
      goals,
    },
    null,
    2,
  )}\n`,
);
