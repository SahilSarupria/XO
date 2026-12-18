/**
 * K1 — XO reads what a column means from its values and its header together, and tells kinds of document apart by what they say
 * when their names and folders say nothing. Each case is also read "as before K1" (`structureOnly`) to show what changed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contentSimilarity,
  deriveOrganisation,
  groupDatasets,
  headerSays,
  kindsByContent,
  readContent,
  type ConstructionDoc,
  type OrganisationModel,
  type PlanFile,
} from '../src/index.js';

const TODAY = '2026-06-15';
const file = (sourceId: string, name: string, folder?: string): PlanFile => ({
  sourceId,
  name,
  ...(folder !== undefined ? { folder } : {}),
  extension: name.slice(name.lastIndexOf('.')).toLowerCase(),
  sha256: `sha-${sourceId}`,
  size: 100,
  mediaType: 'application/octet-stream',
  receivedAt: `2026-05-${String(10 + (Number(sourceId.replace(/\D/g, '') || 0) % 20)).padStart(2, '0')}T09:00:00Z`,
});

// a hardware shop's order book: headers in the words people actually type
const orders: ConstructionDoc = {
  sourceId: 'l1',
  filename: 'orders.xlsx',
  rows: [
    ['Sr No', 'Customer', 'Customer No', 'Pincode', 'Qty', 'Discount %', 'Remarks', 'Paid?', 'Website', 'Amount'],
    ['1', 'Asha Rao', '101', '400614', '3', '5', 'ok', 'Paid', 'asharao.example', '1,200'],
    ['2', 'Ben Ortiz', '102', '411001', '7', '10', 'call back', 'Not paid', 'ortiz.example', '3,400'],
    ['3', 'Chen Wei', '101', '400614', '2', '0', 'ok', 'Paid', 'chenwei.example', '800'],
    ['4', 'Dina Shah', '103', '411001', '9', '5', 'ok', 'Not paid', 'dinashah.example', '5,100'],
    ['5', 'Eli Park', '102', '400614', '4', '15', 'call back', 'Paid', 'elipark.example', '1,950'],
    ['6', 'Fay Gold', '104', '411001', '6', '10', 'ok', 'Paid', 'faygold.example', '2,700'],
    ['7', 'Gita Iyer', '103', '400614', '1', '0', 'ok', 'Not paid', 'gitaiyer.example', '450'],
    ['8', 'Hari Das', '104', '411001', '8', '5', 'call back', 'Paid', 'haridas.example', '4,000'],
  ],
};

const roles = (m: OrganisationModel) => Object.fromEntries(m.entityTypes[0]!.attributes.map((a) => [a.header, a.role]));

test('K1: a header settles what values alone cannot, and the values win when the two disagree', async () => {
  const datasets = groupDatasets([orders]);
  const now = await deriveOrganisation({ datasets, files: [], asOf: TODAY });
  const before = await deriveOrganisation({ datasets, files: [], asOf: TODAY, structureOnly: true });
  const r = roles(now);
  assert.equal(r['Sr No'], 'identifier');
  assert.equal(r['Customer No'], 'identifier', 'repeating whole numbers the header calls a number are codes');
  assert.equal(r['Pincode'], 'identifier', 'a postal code is a code');
  assert.equal(r['Qty'], 'quantity');
  assert.equal(r['Discount %'], 'percent');
  assert.equal(r['Remarks'], 'text', 'free text whose values repeat is not a category');
  assert.equal(r['Paid?'], 'flag');
  assert.equal(r['Website'], 'url');
  assert.equal(r['Amount'], 'money');
  const b = roles(before);
  assert.deepEqual(
    [b['Customer No'], b['Pincode'], b['Discount %'], b['Remarks'], b['Paid?'], b['Website']],
    ['quantity', 'quantity', 'quantity', 'category', 'category', 'text'],
    'what XO read from values alone',
  );
  const qty = now.entityTypes[0]!.attributes.find((a) => a.header === 'Customer No')!;
  assert.equal(qty.headerSays, 'identifier');
  assert.match(qty.basis, /header \(“Customer No”\) says they are codes/);
  assert.equal(before.entityTypes[0]!.attributes.find((a) => a.header === 'Customer No')!.headerSays, undefined);
});

test('K1: when the header and the values disagree, the values win and the basis says so', async () => {
  const sheet: ConstructionDoc = {
    sourceId: 'l9',
    filename: 'tasks.xlsx',
    rows: [
      ['Task', 'Amount', 'Owner'],
      ['T-1', 'open', 'Kiran'],
      ['T-2', 'closed', 'Lea'],
      ['T-3', 'open', 'Kiran'],
      ['T-4', 'open', 'Mo'],
      ['T-5', 'closed', 'Lea'],
      ['T-6', 'open', 'Kiran'],
    ],
  };
  const m = await deriveOrganisation({ datasets: groupDatasets([sheet]), files: [], asOf: TODAY });
  const a = m.entityTypes[0]!.attributes.find((x) => x.header === 'Amount')!;
  assert.equal(a.role, 'category');
  assert.match(a.basis, /suggests an amount of money, but its values do not/);
});

test('K1: what a header says, in the plain words of business lists', () => {
  const said = (h: string) => headerSays(h)?.role;
  assert.equal(said('Phone number'), 'phone');
  assert.equal(said('Email sent'), 'email');
  assert.equal(said('Number of seats'), 'quantity');
  assert.equal(said('Due date'), 'date');
  assert.equal(said('Created on'), 'date');
  assert.equal(said('Created by'), 'category');
  assert.equal(said('customerId'), 'identifier');
  assert.equal(said('Total quantity'), 'quantity');
  assert.equal(said('Is active'), 'flag');
  assert.equal(said('Contact person'), 'name');
  assert.equal(said('Username'), 'identifier');
  assert.equal(said('Colour'), undefined);
});

// documents on three forms, named by the scanner, all carrying the shop's letterhead
const LETTERHEAD = 'SHARMA TRADING CO\n14 Market Road, Pune 411001\n';
const quotation = (n: number, who: string) =>
  `${LETTERHEAD}QUOTATION\nQuote No: Q-${n}    Date: 0${n}/03/2026\nTo: ${who}\nItem    Qty    Rate    Amount\nCement bags 10 380 3800\nValid until: 30/04/2026\nTerms and conditions\nPrepared by: Ravi`;
const delivery = (n: number, who: string) =>
  `${LETTERHEAD}DELIVERY NOTE\nDelivery No: D-${n}\nDelivered to: ${who}\nVehicle: MH12 AB ${n}00\nGoods received in good condition\nReceived by: ________`;
const letter = (n: number) =>
  `Dear Sir,\nWe write to confirm that the schedule for the coming quarter number ${n} will remain as agreed in our earlier conversation, and that nothing further is needed from your side at this time.\nYours faithfully`;

function shop(): { files: PlanFile[]; texts: Map<string, string> } {
  const texts = new Map<string, string>();
  const files: PlanFile[] = [];
  const add = (id: string, name: string, text: string | undefined, folder?: string) => {
    files.push(file(id, name, folder));
    if (text !== undefined) texts.set(id, text);
  };
  ['Asha', 'Ben', 'Chen', 'Dina'].forEach((w, i) => add(`q${i + 1}`, `scan_00${i + 1}.pdf`, quotation(i + 1, w)));
  ['Eli', 'Fay', 'Gita'].forEach((w, i) => add(`d${i + 1}`, `scan_01${i + 1}.pdf`, delivery(i + 1, w)));
  add('x1', 'scan_021.pdf', letter(1));
  add('x2', 'scan_022.pdf', letter(2));
  add('p1', 'IMG_2210.jpg', undefined);
  return { files, texts };
}

test('K1: files the scanner named are told apart by the form they are written on, and named by its heading', async () => {
  const { files, texts } = shop();
  const textOf = async (id: string) => texts.get(id);
  const m = await deriveOrganisation({ datasets: [], files, asOf: TODAY, textOf });
  const byName = new Map(m.documentKinds.map((k) => [k.name, k]));
  assert.deepEqual(byName.get('Quotation')?.sourceIds, ['q1', 'q2', 'q3', 'q4']);
  assert.deepEqual(byName.get('Delivery note')?.sourceIds, ['d1', 'd2', 'd3']);
  assert.equal(byName.get('Quotation')!.toldBy, 'content');
  assert.ok(byName.get('Quotation')!.signature.content!.includes('quotation'));
  assert.ok(![...byName.keys()].some((n) => /sharma/i.test(n)), 'a letterhead every kind carries names none of them');
  // the letters say too little of a form to tell, and the photo has no text: they stay where their names put them
  const rest = m.documentKinds
    .filter((k) => k.toldBy !== 'content')
    .flatMap((k) => k.sourceIds)
    .sort();
  assert.deepEqual(rest, ['p1', 'x1', 'x2']);
  assert.ok(
    m.vocabulary.some((v) => v.word === 'quotation' && v.refersTo.id === byName.get('Quotation')!.id),
    'goals can name it',
  );
  // as before K1: the scanner's word "scan" was the only thing that told them apart
  const before = await deriveOrganisation({ datasets: [], files, asOf: TODAY, textOf, structureOnly: true });
  assert.ok(before.documentKinds.every((k) => k.toldBy !== 'content'));
  assert.equal(before.documentKinds.find((k) => k.sourceIds.includes('q1'))!.sourceIds.length, 9);
  // no more questions about whose the files are than before they were told apart: the largest kind is asked first
  const whose = (x: OrganisationModel) => x.questions.filter((q) => q.kind === 'whose-documents' || q.kind === 'confirm-owner');
  assert.equal(whose(m).length, whose(before).length);
  assert.equal(whose(m)[0]!.about.documentKindId, byName.get('Quotation')!.id);
  const answered = await deriveOrganisation({
    datasets: [],
    files,
    asOf: TODAY,
    textOf,
    knowledge: { documentKinds: [{ documentKindId: byName.get('Quotation')!.id, shared: true, from: 'confirmed' }] },
  });
  assert.equal(whose(answered)[0]!.about.documentKindId, byName.get('Delivery note')!.id, 'the next is asked once one is answered');
});

test('K1: a folder that says what its files are is left as it is; one that says nothing is read', async () => {
  const { files, texts } = shop();
  const textOf = async (id: string) => texts.get(id);
  const filed = (folder: string) => files.map((f) => (f.sourceId === 'p1' ? f : { ...f, folder }));
  const kept = await deriveOrganisation({ datasets: [], files: filed('Contracts'), asOf: TODAY, textOf });
  assert.ok(kept.documentKinds.some((k) => k.name === 'Contracts' && k.files === 9));
  assert.ok(kept.documentKinds.every((k) => k.toldBy !== 'content'));
  const read = await deriveOrganisation({ datasets: [], files: filed('Documents'), asOf: TODAY, textOf });
  assert.ok(read.documentKinds.some((k) => k.name === 'Quotation' && k.toldBy === 'content'));
});

test('K1: what was said about a kind still applies when content takes it over or its form drifts a little', async () => {
  const { files, texts } = shop();
  const textOf = async (id: string) => texts.get(id);
  const onlyQuotes = files.filter((f) => f.sourceId.startsWith('q'));
  const before = await deriveOrganisation({ datasets: [], files: onlyQuotes, asOf: TODAY, structureOnly: true });
  const oldId = before.documentKinds[0]!.id;
  const m = await deriveOrganisation({
    datasets: [],
    files: onlyQuotes,
    asOf: TODAY,
    textOf,
    knowledge: { documentKinds: [{ documentKindId: oldId, name: 'Quotes we sent', from: 'confirmed' }] },
  });
  assert.equal(m.documentKinds.length, 1);
  assert.equal(m.documentKinds[0]!.name, 'Quotes we sent', 'the kind it took over keeps its name');
  const content = m.documentKinds[0]!.signature.content!;
  // a fifth quotation with an extra line moves the signature; the name said for the old one still finds it
  const drifted = new Map(texts).set('q5', `${quotation(5, 'Hari')}\nDelivery terms: ex works`);
  const later = await deriveOrganisation({
    datasets: [],
    files: [...onlyQuotes, file('q5', 'scan_005.pdf')],
    asOf: TODAY,
    textOf: async (id) => drifted.get(id),
    knowledge: { documentKinds: [{ documentKindId: 'dk_gone', name: 'Quotes we sent', content, from: 'confirmed' }] },
  });
  assert.equal(later.documentKinds[0]!.name, 'Quotes we sent');
  assert.ok(contentSimilarity(content, later.documentKinds[0]!.signature.content!) >= 0.6);
});

test('K1: content kinds are the same whatever order the documents come in', () => {
  const { texts } = shop();
  const readings = [...texts].map(([id, t]) => readContent(id, t)).filter((r) => r !== undefined);
  const a = kindsByContent(readings);
  const b = kindsByContent([...readings].reverse());
  assert.deepEqual(a, b);
  assert.equal(readContent('x', 'Dear Sir,\nThank you.'), undefined, 'too little of a form to tell');
});
