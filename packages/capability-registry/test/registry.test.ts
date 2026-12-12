/**
 * ADR 0092 — the capability registry: its contracts keep their rules, each workspace's states follow from what it connected,
 * declared, checked and stopped, and a goal's needs are found among the contracts before any means is chosen. The businesses here
 * (a climbing gym with an accounting system it declared, a bakery, a clinic's front desk) are made up; nothing is specific to them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATALOGUE,
  PROVIDERS,
  contractById,
  contractProblems,
  discover,
  readNeeds,
  registryProblems,
  resolveCapabilities,
  synthesize,
  type CapabilityContract,
  type RowShape,
  type WorkspaceMeans,
} from '../src/index.js';

const NONE: WorkspaceMeans = { mailboxes: [], drives: [], destinations: [], integrations: [], model: false, members: 1 };
const GYM: WorkspaceMeans = {
  ...NONE,
  mailSending: 'google',
  destinations: [{ id: 'dst_1', name: 'Front desk', kind: 'chat' }],
  integrations: [
    {
      integrationId: 'int_aaaaaaaaaaaaaaaaaaaaaaaa',
      name: 'Ledgerly',
      system: 'accounting',
      operations: [
        { operationId: 'op_verify', capability: 'finance.payment.verify', label: 'Check payment', verified: true },
        { operationId: 'op_bill', capability: 'finance.bill.create', label: 'Create invoice', verified: false },
        { operationId: 'op_pay', capability: 'finance.payment.initiate', label: 'Pay out', verified: false },
      ],
    },
  ],
};
const ROWS: RowShape = {
  columns: [
    { header: 'Member ID', role: 'identifier' },
    { header: 'Full Name', role: 'name' },
    { header: 'Email', role: 'email' },
    { header: 'Fee', role: 'money' },
  ],
};
const state = (w: WorkspaceMeans, id: string) => resolveCapabilities(w).find((r) => r.contract.id === id)!;

test('the catalogue and the providers keep every rule', () => {
  assert.deepEqual(registryProblems(), []);
  assert.ok(CATALOGUE.length >= 35, String(CATALOGUE.length));
  assert.equal(new Set(CATALOGUE.map((c) => c.family)).size, 9);
  // a named vendor is never claimed as built
  for (const p of PROVIDERS.filter((x) => x.via === 'vendor'))
    assert.ok(
      p.bindings.every((b) => b.status === 'planned'),
      p.id,
    );
});

test('a contract that could do harm unseen, twice or silently is refused', () => {
  const base = contractById('records.record.update')!;
  const bad = (over: Partial<CapabilityContract>) => contractProblems({ ...base, ...over } as CapabilityContract);
  assert.match(bad({ approval: 'never' }).join('|'), /approved by a person every run/);
  assert.match(bad({ idempotency: 'natural' }).join('|'), /never done twice/);
  assert.match(bad({ verification: { kind: 'none', why: '' } }).join('|'), /check it happened/);
  assert.match(bad({ reversibility: { kind: 'reversible', by: 'records.record.teleport' } }).join('|'), /not in the catalogue/);
  const pay = contractById('finance.payment.initiate')!;
  assert.match(
    contractProblems({ ...pay, failure: { ...pay.failure, retryable: ['timeout_before_send'] } }).join('|'),
    /refused it outright/,
  );
  assert.match(contractProblems({ ...pay, moneyInput: 'payee' }).join('|'), /money input/);
  assert.match(contractProblems({ ...pay, id: 'pay' }).join('|'), /<family>\.<object>\.<verb>/);
});

test('states follow what the workspace connected, declared, checked and stopped', () => {
  assert.equal(state(NONE, 'communication.email.send').state, 'available');
  assert.equal(state(GYM, 'communication.email.send').state, 'authorized');
  assert.equal(state(GYM, 'communication.email.send').means[0]!.providerId, 'google_workspace');
  assert.equal(state(GYM, 'communication.chat.post').means[0]!.destinationId, 'dst_1');
  assert.equal(state(GYM, 'finance.payment.verify').state, 'authorized');
  assert.equal(state(GYM, 'finance.bill.create').state, 'unverified');
  assert.match(state(GYM, 'finance.bill.create').means[0]!.why, /not checked yet/);
  assert.equal(state(GYM, 'records.record.update').state, 'available');
  // a named vendor's adapter is not built: said, with the way around it
  const sf = state(NONE, 'records.record.update').means.find((m) => m.providerId === 'salesforce')!;
  assert.equal(sf.state, 'unavailable');
  assert.match(sf.why, /declare it as an integration/);
  assert.equal(state(NONE, 'communication.text.send').state, 'available');
  assert.equal(state(NONE, 'orchestration.wait.timer').state, 'unavailable');
  // the model's judgments need a model
  assert.equal(state(NONE, 'decisions.rows.classify').state, 'available');
  assert.equal(state({ ...NONE, model: true }, 'decisions.rows.classify').state, 'authorized');
  // an emergency stop on the integration or on the capability holds it
  assert.equal(state({ ...GYM, stopped: ['int_aaaaaaaaaaaaaaaaaaaaaaaa'] }, 'finance.payment.verify').state, 'unavailable');
  assert.equal(state({ ...GYM, stopped: ['xo.communication_email_send'] }, 'communication.email.send').state, 'unavailable');
});

test('needs are read from the goal’s own clauses: verb, object, system, and the rows each is for', () => {
  const r = readNeeds(
    'Every Monday verify each member’s payment in Ledgerly, then send a receipt to those who have paid and a reminder to the rest.',
  );
  assert.deepEqual(
    r.needs.map((n) => [n.verb, n.object, n.system?.words, n.condition?.words, n.condition?.polarity]),
    [
      ['verify', 'member payment', 'ledgerly', undefined, undefined],
      ['send', 'receipt', undefined, 'paid', 'yes'],
      ['send', 'reminder', undefined, 'paid', 'no'],
    ],
  );
  // the order of the words is not the order of the work: "after you verify" is its own clause
  assert.deepEqual(
    readNeeds('Send a receipt to those who have paid, after you verify each payment in Ledgerly').needs.map((n) => n.verb),
    ['send', 'verify'],
  );
  const crm = readNeeds('Update their status in the CRM when the form arrives').needs[0]!;
  assert.deepEqual([crm.verb, crm.object, crm.system?.kind, crm.condition], ['update', 'status', 'crm', undefined]);
  assert.deepEqual(readNeeds('Teleport the pallets to the warehouse').unread, ['Teleport the pallets to the warehouse']);
});

test('discovery: the need first, then the means; only an authorized means with every input filled is chosen', () => {
  const resolved = resolveCapabilities(GYM);
  const [verify, receipt, reminder] = discover(
    readNeeds('Verify each member’s payment in Ledgerly, then send a receipt to those who have paid and a reminder to the rest').needs,
    resolved,
    ROWS,
    GYM,
  );
  assert.equal(verify!.chosen?.capability.contract.id, 'finance.payment.verify');
  assert.equal(verify!.chosen?.means?.integrationId, 'int_aaaaaaaaaaaaaaaaaaaaaaaa');
  assert.deepEqual(verify!.chosen?.inputs.find((i) => i.input === 'reference')?.from, { column: 'Member ID' });
  assert.ok(verify!.chosen!.matched.includes('system'));
  assert.equal(receipt!.chosen?.capability.contract.id, 'communication.email.send');
  assert.equal(reminder!.chosen?.capability.contract.id, 'communication.email.send');
});

test('synthesis: reads add columns, changes run only for the rows their condition picks', () => {
  const resolved = resolveCapabilities(GYM);
  const d = discover(
    readNeeds('Send a receipt to those who have paid and a reminder to the rest, after you verify each payment in Ledgerly').needs,
    resolved,
    ROWS,
    GYM,
  );
  const p = synthesize(d, ROWS);
  assert.deepEqual(
    p.uses.map((u) => [u.capability, u.kind, u.when?.column, u.when?.is]),
    [
      ['finance.payment.verify', 'read', undefined, undefined],
      ['communication.email.send', 'effect', 'Paid', 'yes'],
      ['communication.email.send', 'effect', 'Paid', 'no'],
    ],
  );
  assert.deepEqual(p.uses[0]!.outputs, { Paid: 'Paid', 'Amount paid': 'Amount paid', 'Paid on': 'Paid on' });
  assert.deepEqual(p.uses[1]!.inputs['to'], { column: 'Email' });
  assert.match(String((p.uses[1]!.inputs['body'] as { text: string }).text), /\{Full Name\}/);
  assert.ok(
    p.said.some((s) => s.includes('only for rows where “Paid” is no')),
    p.said.join('\n'),
  );
});

test('a capability that cannot run here is a gap with what closes it, and an authorized alternative when one fits', () => {
  const resolved = resolveCapabilities(GYM);
  const [sms] = discover(readNeeds('Text each member a reminder').needs, resolved, ROWS, GYM);
  assert.equal(sms!.chosen, undefined);
  assert.equal(sms!.candidates[0]!.capability.contract.id, 'communication.text.send');
  assert.equal(sms!.alternative?.capability.contract.id, 'communication.email.send');
  const p = synthesize([sms!], ROWS);
  assert.equal(p.gaps.length, 1);
  assert.equal(p.uses[0]?.capability, 'communication.email.send');

  // declared but not checked: never run
  const [bill] = discover(readNeeds('Create an invoice in Ledgerly for each member').needs, resolved, ROWS, GYM);
  assert.equal(bill!.chosen, undefined);
  assert.equal(bill!.candidates[0]!.capability.contract.id, 'finance.bill.create');
  assert.ok(bill!.candidates[0]!.matched.includes('own words'), JSON.stringify(bill!.candidates[0]!.matched));
  assert.match(bill!.candidates[0]!.gaps.join(' '), /not checked yet/);

  // nothing in the catalogue: proposed, never invented
  const [fax] = discover(readNeeds('Send a fax to each supplier').needs, resolved, ROWS, GYM);
  assert.equal(fax!.candidates.length, 0);
  assert.match(fax!.proposed ?? '', /no capability/);
  assert.equal(synthesize([fax!], ROWS).uses.length, 0);
});

test('a condition no read can answer is left out, not guessed', () => {
  const resolved = resolveCapabilities(GYM);
  const d = discover(readNeeds('Send a receipt to those who have paid').needs, resolved, ROWS, GYM);
  const p = synthesize(d, ROWS);
  assert.equal(p.uses.length, 0);
  assert.match(p.gaps[0]!.why, /cannot tell which rows/);
});

test('the same need in differently equipped businesses gets different means', () => {
  const need = readNeeds('Post each new order to the team').needs;
  const chat = discover(need, resolveCapabilities(GYM), ROWS, GYM)[0]!;
  assert.equal(chat.chosen?.capability.contract.id, 'communication.chat.post');
  const bare = discover(need, resolveCapabilities(NONE), ROWS, NONE)[0]!;
  assert.equal(bare.chosen, undefined);
  assert.match(bare.candidates[0]!.gaps.join(' '), /Destinations/);
});
