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
  // C4: a named system XO has a recipe for is available, with how to connect it; once connected, its integration does the work
  const sf = state(NONE, 'records.record.update').means.find((m) => m.providerId === 'salesforce')!;
  assert.equal(sf.state, 'available');
  assert.match(sf.why, /Connect Salesforce under Settings → Your systems/);
  const connected: typeof NONE = {
    ...NONE,
    integrations: [
      {
        integrationId: 'int_bbbbbbbbbbbbbbbbbbbbbbbb',
        name: 'Salesforce',
        system: 'crm',
        recipe: 'salesforce',
        operations: [{ operationId: 'op_1', capability: 'records.record.update', label: 'Set status', verified: true }],
      },
    ],
  };
  const means = state(connected, 'records.record.update').means;
  assert.equal(state(connected, 'records.record.update').state, 'authorized');
  assert.equal(means.filter((m) => m.providerId === 'salesforce').length, 0, 'the recipe is not offered again once connected');
  assert.equal(means[0]!.integrationId, 'int_bbbbbbbbbbbbbbbbbbbbbbbb');
  // a named vendor with no recipe yet: said, with the way around it
  const xero = state(NONE, 'finance.bill.void').means.find((m) => m.providerId === 'xero')!;
  assert.equal(xero.state, 'unavailable');
  assert.match(xero.why, /declare it as an integration/);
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

test('a state said as a describing word picks the rows as "those who are" does; a word naming a kind of thing does not', () => {
  const cond = (goal: string) => readNeeds(goal).needs.map((n) => [n.condition?.words, n.condition?.polarity]);
  assert.deepEqual(cond('Create a quote in PolicyDesk for each eligible policy'), [['eligible', 'yes']]);
  assert.deepEqual(cond('Send a reminder for all unpaid invoices'), [['paid', 'no']]);
  assert.deepEqual(cond('Update the status in the CRM for every approved application'), [['approved', 'yes']]);
  assert.deepEqual(cond('Create a record in the CRM for each overdue account'), [['overdue', 'yes']]);
  // the same reading as the long form
  assert.deepEqual(cond('Create a quote in PolicyDesk for those who are eligible'), [['eligible', 'yes']]);
  // a kind of thing, not a state: no condition
  assert.deepEqual(cond('Create an invoice in Ledgerly for each client order'), [[undefined, undefined]]);
  assert.deepEqual(cond('Send a summary for each sales team'), [[undefined, undefined]]);
  assert.deepEqual(cond('Create a folder for each new building'), [['new', 'yes']]);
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
  assert.deepEqual(p.uses[0]!.outputs, { Paid: 'Paid', 'Amount paid': 'Amount paid', 'Paid on': 'Paid on', 'Payment id': 'Payment id' });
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

test('ADR 0093: a goal worded far from XO’s words is read through a model’s proposal, and the proposal is checked, not trusted', async () => {
  const { acceptProposals, openClauses, proposalBrief, withProposals } = await import('../src/index.js');
  const goal = 'Find out from Ledgerly whether each member has settled up. Thank the ones who did by email';
  const reading = readNeeds(goal);
  const first = discover(reading.needs, resolveCapabilities(GYM), ROWS, GYM);
  const open = openClauses(reading, first);
  assert.ok(open.length >= 1, JSON.stringify(reading));
  const brief = proposalBrief(open, ROWS, GYM);
  // the model sees headers and roles, contracts and operation names: no value of any row
  assert.deepEqual(
    brief.columns.map((c) => c.header),
    ['Member ID', 'Full Name', 'Email', 'Fee'],
  );
  assert.ok(brief.capabilities.every((c) => !c.id.startsWith('orchestration.')));
  const settle = brief.clauses.find((c) => /settled/.test(c.text))!;
  const thank = brief.clauses.find((c) => /thank/i.test(c.text));
  assert.ok(thank !== undefined, 'a condition no read answers (“the ones who did”) is open to a proposal');
  const answer = {
    needs: [
      { clause: settle.id, capability: 'finance.payment.verify', object: 'member', system: 'ledgerly' },
      { clause: thank.id, capability: 'communication.email.send', condition: { words: 'did', polarity: 'yes', means: 'paid' } },
      { clause: 'c99', capability: 'finance.payment.initiate' }, // not a clause it was given
    ],
  };
  const { needs, refused } = acceptProposals(brief, answer);
  assert.equal(refused.length, 0, JSON.stringify(refused));
  const all = withProposals(goal, reading, needs);
  const found = discover(all, resolveCapabilities(GYM), ROWS, GYM);
  const plan = synthesize(found, ROWS);
  const verify = plan.uses.find((u) => u.capability === 'finance.payment.verify');
  assert.ok(verify !== undefined, JSON.stringify(plan));
  assert.equal(verify.means.name, 'Ledgerly');
  const email = plan.uses.find((u) => u.capability === 'communication.email.send');
  assert.ok(email !== undefined, JSON.stringify(plan));
  assert.deepEqual(email.when, { column: 'Paid', is: 'yes' });
  assert.ok(plan.said.some((s) => /the workspace’s model read it/.test(s)));
});

test('ADR 0093: a proposal is refused when it invents words, a capability, a flag, or acts on every row when the goal picked some', async () => {
  const { acceptProposals, proposalBrief } = await import('../src/index.js');
  const brief = proposalBrief(['wire the refund to those who complained', 'square things away with Ledgerly'], ROWS, GYM);
  const [a, b] = brief.clauses;
  const cases: [unknown, RegExp][] = [
    [{ clause: b!.id, capability: 'finance.payment.teleport' }, /does not have/],
    [{ clause: b!.id, capability: 'orchestration.schedule.run' }, /does not have/],
    [{ clause: b!.id, capability: 'finance.payment.verify', system: 'stripe' }, /does not say/],
    [{ clause: a!.id, capability: 'finance.refund.initiate' }, /will not do it for every row/],
    [
      { clause: a!.id, capability: 'finance.refund.initiate', condition: { words: 'complained', polarity: 'yes', means: 'vip' } },
      /no read/,
    ],
    [{ clause: a!.id, capability: 'finance.refund.initiate', condition: { words: 'angry', polarity: 'yes' } }, /does not say/],
    [{ clause: b!.id, capability: '' }, /found nothing/],
  ];
  for (const [p, why] of cases) {
    const r = acceptProposals(brief, { needs: [p] });
    assert.equal(r.needs.length, 0, JSON.stringify(p));
    assert.match(r.refused[0]?.why ?? '', why, JSON.stringify(p));
  }
  // one clause may ask for several things; a read over every row needs no condition, the change for some rows does
  const both = proposalBrief(['make sure Ledgerly knows who settled up and drop a note to the ones who did'], ROWS, GYM);
  const two = acceptProposals(both, {
    needs: [
      { clause: 'c1', capability: 'finance.payment.verify', system: 'ledgerly' },
      { clause: 'c1', capability: 'communication.email.send', object: 'note', condition: { words: 'did', polarity: 'yes', means: 'paid' } },
    ],
  });
  assert.equal(two.refused.length, 0, JSON.stringify(two.refused));
  assert.deepEqual(
    two.needs.map((n) => n.proposed?.capability),
    ['finance.payment.verify', 'communication.email.send'],
  );
  // garbage is nothing, never a throw
  assert.deepEqual(acceptProposals(brief, 'not json').needs, []);
  assert.deepEqual(acceptProposals(brief, { needs: [null, 3, { clause: {} }] }).needs, []);
});

test('ADR 0093: a change can take what an earlier read found: a refund names the payment the read returned', () => {
  const PAYMENTS: WorkspaceMeans = {
    ...NONE,
    integrations: [
      {
        integrationId: 'int_bbbbbbbbbbbbbbbbbbbbbbbb',
        name: 'Stripe',
        system: 'payments',
        operations: [
          { operationId: 'op_v', capability: 'finance.payment.verify', label: 'Find payment', verified: true },
          { operationId: 'op_r', capability: 'finance.refund.initiate', label: 'Refund', verified: true },
        ],
      },
    ],
  };
  const rows: RowShape = {
    columns: [
      { header: 'Order', role: 'identifier' },
      { header: 'Email', role: 'email' },
      { header: 'Total', role: 'money' },
    ],
  };
  // said in the other order on purpose: the read is still found first
  const goal = 'Refund each payment in Stripe for those who have paid, after you verify each order’s payment in Stripe';
  const d = discover(readNeeds(goal).needs, resolveCapabilities(PAYMENTS), rows, PAYMENTS);
  const p = synthesize(d, rows);
  const refund = p.uses.find((u) => u.capability === 'finance.refund.initiate');
  assert.ok(refund !== undefined, JSON.stringify(p.said));
  assert.deepEqual(refund.inputs['payment'], { column: 'Payment id' });
  // what was paid, as the payment system read it, over what the list says was due
  assert.deepEqual(refund.inputs['amount'], { column: 'Amount paid' });
  assert.deepEqual(refund.when, { column: 'Paid', is: 'yes' });
});

test('ADR 0093: an installed XO’s decision is a capability: filled by the columns that name its facts, conditioning a later change', async () => {
  const { packageCapabilities, decisionCapabilityId } = await import('../src/index.js');
  const pkg = packageCapabilities({
    name: 'renewal_desk',
    version: '1.2.0',
    safetyRules: 1,
    decisions: [
      {
        id: 'renewal_eligibility',
        description: 'Decide whether a policy is eligible for renewal',
        inputs: [
          { name: 'days_to_renewal', type: 'number', description: 'days until it lapses' },
          { name: 'claims_last_year', type: 'number', description: 'claims in the last year' },
        ],
        outputs: [
          { name: 'eligible', type: 'boolean' },
          { name: 'reason', type: 'string' },
        ],
      },
    ],
  });
  const { packageProviders } = await import('../src/index.js');
  assert.deepEqual(registryProblems({ contracts: pkg.contracts, providers: packageProviders({ ...NONE, packages: [pkg] }) }), []);
  const id = decisionCapabilityId('renewal_desk', 'renewal_eligibility');
  const desk: WorkspaceMeans = {
    ...NONE,
    packages: [pkg],
    integrations: [
      {
        integrationId: 'int_cccccccccccccccccccccccc',
        name: 'PolicyDesk',
        system: 'crm',
        operations: [{ operationId: 'op_q', capability: 'records.record.create', label: 'Create renewal quote', verified: true }],
      },
    ],
  };
  const rows: RowShape = {
    columns: [
      { header: 'Policy No', role: 'identifier' },
      { header: 'Holder', role: 'name' },
      { header: 'Claims Paid', role: 'money' },
      { header: 'Claims Last Year', role: 'quantity' },
      { header: 'Days To Renewal', role: 'quantity' },
    ],
  };
  const resolved = resolveCapabilities(desk);
  const decision = resolved.find((r) => r.contract.id === id)!;
  assert.equal(decision.state, 'authorized');
  assert.deepEqual(decision.means[0]!.package, { name: 'renewal_desk', version: '1.2.0', tree: 'renewal_eligibility' });
  const goal = 'Check which policies are eligible for renewal, then create a renewal quote in PolicyDesk for those who are eligible';
  const d = discover(readNeeds(goal).needs, resolved, rows, desk);
  const p = synthesize(d, rows);
  assert.deepEqual(
    p.uses.map((u) => [u.capability, u.when?.column ?? null, u.when?.is ?? null]),
    [
      [id, null, null],
      ['records.record.create', 'Eligible', 'yes'],
    ],
    p.said.join('\n'),
  );
  // each fact from the column that names it, never from one that merely has the right kind of value
  assert.deepEqual(p.uses[0]!.inputs, { days_to_renewal: { column: 'Days To Renewal' }, claims_last_year: { column: 'Claims Last Year' } });
  assert.equal(p.uses[0]!.means.package?.version, '1.2.0');
  // stopped like anything else
  const held = resolveCapabilities({ ...desk, stopped: [`cap:${id}`] }).find((r) => r.contract.id === id)!;
  assert.equal(held.state, 'unavailable');
});

test('ADR 0094: a question two installed XOs answer is put to both, and a change happens only where they agree', async () => {
  const { packageCapabilities } = await import('../src/index.js');
  const decision = (pkg: string) =>
    packageCapabilities({
      name: pkg,
      version: '1.0.0',
      safetyRules: 0,
      decisions: [
        {
          id: 'renewal_eligibility',
          description: 'Decide whether a policy is eligible for renewal',
          inputs: [{ name: 'days_to_renewal', type: 'number', description: 'days until it lapses' }],
          outputs: [{ name: 'eligible', type: 'boolean' }],
        },
      ],
    });
  const desk: WorkspaceMeans = {
    ...NONE,
    packages: [decision('renewal_desk'), decision('risk_desk')],
    integrations: [
      {
        integrationId: 'int_dddddddddddddddddddddddd',
        name: 'PolicyDesk',
        system: 'crm',
        operations: [{ operationId: 'op_q', capability: 'records.record.create', label: 'Create renewal quote', verified: true }],
      },
    ],
  };
  const rows: RowShape = {
    columns: [
      { header: 'Policy No', role: 'identifier' },
      { header: 'Days To Renewal', role: 'quantity' },
    ],
  };
  const goal = 'Check which policies are eligible for renewal, then create a renewal quote in PolicyDesk for those who are eligible';
  const p = synthesize(discover(readNeeds(goal).needs, resolveCapabilities(desk), rows, desk), rows);
  const reads = p.uses.filter((u) => u.kind === 'read');
  assert.deepEqual(reads.map((u) => u.means.name).sort(), ['renewal_desk', 'risk_desk']);
  const quote = p.uses.find((u) => u.capability === 'records.record.create')!;
  assert.ok(quote.when !== undefined);
  assert.equal(quote.agree?.length, 1, JSON.stringify(quote));
  assert.notEqual(quote.agree![0]!.column, quote.when!.column);
  assert.equal(quote.agree![0]!.is, 'yes');
  assert.ok(p.said.some((x) => /XO acts only where they agree/.test(x)));
});

test('G3: "find the members due for renewal" over the workspace’s own Members list adds no read in another system', () => {
  const CRM: WorkspaceMeans = {
    ...NONE,
    integrations: [
      {
        integrationId: 'int_bbbbbbbbbbbbbbbbbbbbbbbb',
        name: 'ClubDesk',
        system: 'crm',
        operations: [{ operationId: 'op_find', capability: 'records.record.find', label: 'Find member', verified: true }],
      },
    ],
  };
  const resolved = resolveCapabilities(CRM);
  const own = discover(
    readNeeds('Find the members due for renewal').needs,
    resolved,
    { ...ROWS, columns: [...ROWS.columns, { header: 'Renewal Date', role: 'date' }], label: 'Members' },
    CRM,
  );
  assert.ok(
    own.every((d) => d.chosen?.capability.contract.id !== 'records.record.find'),
    'the rows already are the members: no read elsewhere',
  );
  // asked for something the rows do not hold, the other system is read
  const more = discover(readNeeds('Find the members’ loyalty points').needs, resolved, { ...ROWS, label: 'Members' }, CRM);
  assert.equal(more[0]?.chosen?.capability.contract.id, 'records.record.find');
  // named, the other system is read
  const named = discover(readNeeds('Find each member in ClubDesk').needs, resolved, { ...ROWS, label: 'Members' }, CRM);
  assert.equal(named[0]?.chosen?.capability.contract.id, 'records.record.find');
});
