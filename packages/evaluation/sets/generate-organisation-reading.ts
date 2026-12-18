/**
 * K1 — writes the synthetic organisation-reading set (sets/organisation-reading/): six lists of a small arts studio as their owners
 * export them (headers as people type them, sheets nobody renamed) and fifteen documents named by a scanner, with the truth for
 * every column and document in labels.json. The truth is what each column and document IS, written before XO was run on the set;
 * it says nothing about what XO is expected to do. Run: `node --import tsx sets/generate-organisation-reading.ts`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./organisation-reading/', import.meta.url));
const csv = (rows: readonly (readonly (string | number)[])[]) =>
  `${rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',')).join('\n')}\n`;

const people = ['Asha Rao', 'Ben Ortiz', 'Chen Wei', 'Dina Shah', 'Eli Park', 'Fay Gold', 'Gita Iyer', 'Hari Das', 'Ines Roy', 'Jai Menon'];
const code = (i: number) => `M-${1001 + i}`;
const mail = (p: string) => `${p.split(' ')[0]!.toLowerCase()}@mail.example`;

const lists: { path: string; rows: (string | number)[][]; columns: Record<string, string | string[]> }[] = [
  {
    path: 'lists/Book1.csv',
    rows: [
      ['Member Code', 'Full Name', 'Email', 'Mobile', 'Joined on', 'Plan', 'Status', 'Monthly Fee', 'Notes', 'Is active'],
      ...people.map((p, i) => [
        code(i),
        p,
        mail(p),
        `98200${String(10000 + i * 137)}`,
        `2025-0${(i % 9) + 1}-1${i % 10}`,
        ['Basic', 'Plus', 'Basic', 'Studio'][i % 4]!,
        ['Active', 'Paused', 'Active', 'Left'][i % 4]!,
        [900, 1400, 900, 2200][i % 4]!,
        ['ok', 'prefers evenings', 'ok', 'call before renewing'][i % 4]!,
        ['Yes', 'No'][i % 2]!,
      ]),
    ],
    columns: {
      'Member Code': 'identifier',
      'Full Name': 'name',
      Email: 'email',
      Mobile: 'phone',
      'Joined on': 'date',
      Plan: 'category',
      Status: 'status',
      'Monthly Fee': 'money',
      Notes: 'text',
      'Is active': 'flag',
    },
  },
  {
    path: 'lists/export (3).csv',
    rows: [
      ['Booking No', 'Member Code', 'Session date', 'Seats', 'Paid?', 'Amount', 'Remarks'],
      ...Array.from({ length: 12 }, (_, i) => [
        5001 + i,
        code(i % 7),
        `2026-0${(i % 6) + 4}-0${(i % 9) + 1}`,
        [1, 2, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11][i]!,
        ['Paid', 'Not paid', 'Paid'][i % 3]!,
        [600, 1200, 2400, 1800][i % 4]!,
        ['ok', 'ok', 'wants a refund', 'ok'][i % 4]!,
      ]),
    ],
    columns: {
      'Booking No': 'identifier',
      'Member Code': ['reference', 'identifier'],
      'Session date': 'date',
      Seats: 'quantity',
      'Paid?': 'flag',
      Amount: 'money',
      Remarks: 'text',
    },
  },
  {
    path: 'lists/stock.csv',
    rows: [
      ['Item code', 'Item', 'Category', 'Qty', 'Unit price', 'Reorder level', 'Supplier', 'Website'],
      ...['Clay 5kg', 'Glaze blue', 'Glaze white', 'Kiln shelf', 'Brush set', 'Canvas A3', 'Easel', 'Apron'].map((it, i) => [
        `00${410 + i}`,
        it,
        ['Ceramics', 'Ceramics', 'Ceramics', 'Kiln', 'Painting', 'Painting', 'Painting', 'Studio'][i]!,
        [40, 12, 9, 6, 25, 60, 4, 18][i]!,
        [320, 540, 540, 2100, 450, 90, 3200, 380][i]!,
        [10, 4, 4, 2, 8, 20, 1, 6][i]!,
        ['Mitti Supplies', 'Mitti Supplies', 'Mitti Supplies', 'Kilnworks', 'Rangrez', 'Rangrez', 'Rangrez', 'Rangrez'][i]!,
        [
          'mitti.example',
          'mitti.example',
          'mitti.example',
          'kilnworks.example',
          'rangrez.example',
          'rangrez.example',
          'rangrez.example',
          'rangrez.example',
        ][i]!,
      ]),
    ],
    columns: {
      'Item code': 'identifier',
      Item: 'name',
      Category: 'category',
      Qty: 'quantity',
      'Unit price': 'money',
      'Reorder level': 'quantity',
      Supplier: 'category',
      Website: 'url',
    },
  },
  {
    path: 'lists/staff.csv',
    rows: [
      ['Emp ID', 'Name', 'Work email', 'Department', 'Phone', 'Start date', 'Salary'],
      ['E-01', 'Kiran Joshi', 'kiran@studio.example', 'Teaching', '+91 98200 11111', '2023-04-01', 42000],
      ['E-02', 'Lea Fernandes', 'lea@studio.example', 'Teaching', '+91 98200 22222', '2023-09-15', 40000],
      ['E-03', 'Mo Khan', 'mo@studio.example', 'Front desk', '+91 98200 33333', '2024-01-10', 28000],
      ['E-04', 'Nina Paul', 'nina@studio.example', 'Teaching', '+91 98200 44444', '2024-06-01', 41000],
      ['E-05', 'Om Sethi', 'om@studio.example', 'Front desk', '+91 98200 55555', '2025-02-20', 27000],
    ],
    columns: {
      'Emp ID': 'identifier',
      Name: 'name',
      'Work email': 'email',
      Department: 'category',
      Phone: 'phone',
      'Start date': 'date',
      Salary: 'money',
    },
  },
  {
    path: 'lists/visits.csv',
    rows: [
      ['Visit #', 'Site pincode', 'Visited by', 'Duration hours', 'Rating', 'Outcome', 'Feedback'],
      ...Array.from({ length: 10 }, (_, i) => [
        i + 1,
        ['400614', '411001', '400601'][i % 3]!,
        ['Kiran Joshi', 'Lea Fernandes', 'Kiran Joshi', 'Nina Paul'][i % 4]!,
        [2, 3, 1, 4, 2, 5, 3, 6, 2, 1][i]!,
        [4, 5, 3, 4, 5, 4, 2, 5, 4, 3][i]!,
        ['Booked', 'Follow up', 'Booked', 'No interest'][i % 4]!,
        ['liked the space', 'asked about fees', 'liked the space', 'no comment'][i % 4]!,
      ]),
    ],
    columns: {
      'Visit #': 'identifier',
      'Site pincode': 'identifier',
      'Visited by': ['category', 'reference'],
      'Duration hours': 'quantity',
      Rating: 'quantity',
      Outcome: 'status',
      Feedback: 'text',
    },
  },
  {
    path: 'lists/Sheet2.csv',
    rows: [
      ['Ref', 'Customer', 'Discount %', 'Total', 'Due date', 'Created by', 'Comments'],
      ...Array.from({ length: 8 }, (_, i) => [
        `Q-${301 + i}`,
        people[i]!,
        [0, 5, 10, 5, 15, 0, 10, 5][i]!,
        `₹${4500 + i * 250}`,
        `2026-07-${String(5 + i * 3).padStart(2, '0')}`,
        ['Kiran Joshi', 'Mo Khan', 'Kiran Joshi', 'Mo Khan'][i % 4]!,
        ['ok', 'ok', 'revise after call', 'ok'][i % 4]!,
      ]),
    ],
    columns: {
      Ref: 'identifier',
      Customer: ['name', 'reference'],
      'Discount %': 'percent',
      Total: 'money',
      'Due date': 'date',
      'Created by': ['category', 'reference'],
      Comments: 'text',
    },
  },
];

const LETTERHEAD = 'KALA STUDIO\n2nd floor, Lake Road, Thane 400601\n';
const docs: { name: string; text: string; kind: string }[] = [];
['Asha', 'Ben', 'Chen', 'Dina'].forEach((w, i) =>
  docs.push({
    name: `scan_00${i + 1}.txt`,
    kind: 'quotation',
    text: `${LETTERHEAD}QUOTATION\nQuote No: Q-${301 + i}    Date: 0${i + 1}/06/2026\nTo: ${w}\nItem    Qty    Rate    Amount\nWheel class (8 sessions) 1 6400 6400\nValid until: 30/07/2026\nTerms and conditions\nPrepared by: Kiran`,
  }),
);
['Mitti', 'Kilnworks', 'Rangrez', 'Mitti'].forEach((w, i) =>
  docs.push({
    name: `scan_01${i + 1}.txt`,
    kind: 'delivery note',
    text: `${w.toUpperCase()} SUPPLIES\nDELIVERY NOTE\nDelivery No: D-${71 + i}\nDelivered to: Kala Studio\nVehicle: MH04 ${i + 1}00\nGoods received in good condition\nReceived by: ________`,
  }),
);
['Ines', 'Jai', 'Kavya', 'Lalit'].forEach((w, i) =>
  docs.push({
    name: `WhatsApp Image 2026-05-0${i + 1}.txt`,
    kind: 'membership form',
    text: `${LETTERHEAD}MEMBERSHIP FORM\nName: ${w}\nDate of birth: 0${i + 1}/0${i + 2}/1999\nPhone: 98200 0000${i}\nPlan chosen: Basic\nEmergency contact: ${w} family\nSignature of member: ________\nI agree to the studio rules`,
  }),
);
[1, 2, 3].forEach((n) =>
  docs.push({
    name: `scan_02${n}.txt`,
    kind: 'letter',
    text: `Dear Sir,\nWe write to confirm that the arrangement for the coming term number ${n} will remain as we agreed when we last spoke, and that nothing further is needed from you at this time.\nYours faithfully`,
  }),
);

mkdirSync(`${ROOT}lists`, { recursive: true });
mkdirSync(`${ROOT}documents`, { recursive: true });
for (const l of lists) writeFileSync(`${ROOT}${l.path}`, csv(l.rows));
for (const d of docs) writeFileSync(`${ROOT}documents/${d.name}`, d.text);
writeFileSync(
  `${ROOT}labels.json`,
  `${JSON.stringify(
    {
      format: 'xo-organisation-reading-set/1',
      id: 'organisation-reading-synthetic',
      version: '1',
      provenance: 'synthetic',
      labelledBy: 'author of K1',
      labelledWith: 'construction',
      asOf: '2026-06-15',
      description:
        'Six lists of a small arts studio, exported as their owners keep them, and fifteen documents a scanner named, labelled by what each column and document is. Written by the author of K1 alongside it: a measure of the method, not the acceptance (that needs a blind set of 30 real workbooks).',
      workbooks: lists.map((l) => ({ path: l.path, columns: l.columns })),
      documents: { folder: 'documents', kinds: Object.fromEntries(docs.map((d) => [d.name, d.kind])) },
    },
    null,
    2,
  )}\n`,
);
