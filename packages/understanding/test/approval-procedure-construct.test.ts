import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalRulesIn,
  asksForApproval,
  asksForProcedure,
  constructApproval,
  constructProcedure,
  ruleFor,
  type ConstructionDoc,
} from '../src/index.js';

// A made-up workshop with no pack: people raise purchase requests; the owner set who approves what.
const requests: ConstructionDoc = {
  sourceId: 'q1',
  filename: 'purchase_requests_may.xlsx',
  rows: [
    ['Request No', 'Raised By', 'Item', 'Amount'],
    ['PR-201', 'Dana', 'Gloves', '300.00'],
    ['PR-202', 'Eli', 'Lathe parts', '12500.00'],
    ['PR-203', 'Dana', 'Saw blades', '4200.00'],
    ['PR-204', 'Fen', 'Compressor', '65000.00'],
  ],
};
const rota: ConstructionDoc = {
  sourceId: 'r1',
  filename: 'staff_rota.xlsx',
  rows: [
    ['Name', 'Shift', 'Hours'],
    ['Dana', 'Early', '8'],
    ['Eli', 'Late', '8'],
  ],
};

test('approval rules: only what a sentence states, with its numbers and approver', () => {
  assert.ok(asksForApproval('Route purchase requests for approval'));
  assert.ok(!asksForApproval('Reconcile the ledger'));
  assert.deepEqual(approvalRulesIn('Anything over 10,000 needs approval from the finance manager.', 'k1'), [
    { above: 10000, approver: 'finance manager', evidence: 'k1' },
  ]);
  assert.deepEqual(approvalRulesIn('Up to 500 needs no approval.', 'k2'), [{ upTo: 500, evidence: 'k2' }]);
  assert.deepEqual(
    approvalRulesIn('Requests up to 10k can be approved by the team lead; the director approves anything over 50,000.', 'k3'),
    [
      { upTo: 10000, approver: 'team lead', evidence: 'k3' },
      { above: 50000, approver: 'director', evidence: 'k3' },
    ],
  );
  assert.deepEqual(approvalRulesIn('Every purchase needs sign-off from the owner.', 'k4'), [{ approver: 'owner', evidence: 'k4' }]);
  assert.deepEqual(approvalRulesIn('We like approvals to be quick.', 'k5'), []);
  // the most senior rule that covers an amount decides
  const rules = [
    { upTo: 500, evidence: 'a' },
    { above: 500, approver: 'team lead', evidence: 'b' },
    { above: 50000, approver: 'director', evidence: 'c' },
  ];
  assert.equal(ruleFor(rules, 300)?.evidence, 'a');
  assert.equal(ruleFor(rules, 4200)?.approver, 'team lead');
  assert.equal(ruleFor(rules, 65000)?.approver, 'director');
});

test('approval: the requests, the rules, and how today’s requests fall under them', () => {
  const rules = [
    ...approvalRulesIn('Up to 500 needs no approval.', 'knowledge k1'),
    ...approvalRulesIn('Anything over 500 needs approval from the team lead.', 'knowledge k2'),
    ...approvalRulesIn('Anything over 50,000 needs approval from the director.', 'knowledge k3'),
  ];
  const r = constructApproval([requests, rota], rules, 'Route purchase requests for approval');
  assert.equal(r.outcome, 'composed');
  if (r.outcome !== 'composed') return;
  const p = r.plan;
  assert.equal(p.requests.label, 'Purchase requests');
  assert.equal(p.key, 'request no');
  assert.equal(p.amount, 'amount');
  assert.equal(p.requester, 'raised by');
  assert.deepEqual(
    p.bands.map((b) => [b.rule.approver ?? 'none', b.rows]),
    [
      ['none', 1],
      ['team lead', 2],
      ['director', 1],
    ],
  );
  assert.equal(p.uncovered, 0);
  assert.deepEqual(p.warnings, []);
});

test('approval: no rule is a question, never a guess; an amount no rule covers goes to a person', () => {
  const none = constructApproval([requests], [], 'approve purchases');
  assert.equal(none.outcome, 'needs_clarification');
  if (none.outcome === 'composed') return;
  assert.match(none.why, /nothing XO knows says who approves what/);
  const partial = constructApproval([requests], approvalRulesIn('Anything over 10,000 needs approval from the director.', 'k'));
  if (partial.outcome !== 'composed') return assert.fail();
  assert.equal(partial.plan.uncovered, 2);
  assert.ok(partial.plan.warnings[0]!.startsWith('2 of 4 requests in Purchase requests fall under no rule'));
  const noTable = constructApproval([rota], approvalRulesIn('Anything over 1 needs approval from the owner.', 'k'));
  assert.equal(noTable.outcome, 'gap');
});

test('procedure: the goal’s steps in order, a send always after a person approves it, and what XO cannot do named', () => {
  assert.ok(asksForProcedure('reconcile, then chase what is overdue'));
  assert.ok(!asksForProcedure('reconcile the ledger'));
  assert.deepEqual(
    constructProcedure('Each month reconcile the ledger, draft chasers for what is overdue, let me approve them, then send them').steps.map(
      (s) => s.op,
    ),
    ['run', 'draft_chasers', 'approve', 'send_chasers'],
  );
  const added = constructProcedure('Chase what is overdue and send the reminders');
  assert.deepEqual(
    added.steps.map((s) => [s.op, s.added === true]),
    [
      ['run', true],
      ['draft_chasers', false],
      ['approve', true],
      ['send_chasers', false],
    ],
  );
  assert.deepEqual(added.warnings, ['XO added an approval before sending: nothing is sent without a person approving it']);
  // "before" and "after" keep the person's own order
  assert.deepEqual(
    constructProcedure('Chase what is overdue, but let me approve before sending').steps.map((s) => s.op),
    ['run', 'draft_chasers', 'approve', 'send_chasers'],
  );
  const esc = constructProcedure('Send the chasers after I approve them, then escalate to the principal officer');
  assert.deepEqual(
    esc.steps.map((s) => s.op),
    ['run', 'draft_chasers', 'approve', 'send_chasers', 'escalate'],
  );
  assert.equal(esc.steps.at(-1)!.target, 'principal officer');
  assert.deepEqual(constructProcedure('Reconcile, then order pizza').notBuilt, ['order pizza']);
});
