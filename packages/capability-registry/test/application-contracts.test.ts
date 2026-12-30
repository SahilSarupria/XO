// C9: a capability an application defines itself, built with XO's rules, and what a workspace can do once a manager accepted it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applicationContracts,
  applicationSlug,
  candidatesFor,
  readNeeds,
  resolveCapabilities,
  workspaceCatalogue,
  type AppContractDeclaration,
  type WorkspaceMeans,
} from '../src/index.js';

const award: AppContractDeclaration = {
  name: 'award_points',
  family: 'records',
  object: 'points',
  verb: 'award',
  title: 'Award loyalty points to a member',
  verbs: ['award', 'give'],
  objects: ['points', 'loyalty points'],
  changes: 'write',
  inputs: [
    { name: 'Member', type: 'string', role: 'identifier', description: 'the member who gets them' },
    { name: 'Points', type: 'number', role: 'quantity', description: 'how many' },
  ],
  outputs: [{ name: 'Award id', type: 'string', role: 'identifier', description: 'the award the application made' }],
  verification: { kind: 'read_back', using: 'own:find_award', compare: ['Points'], receipt: 'Award id' },
  undo: 'own:revoke_award',
  postcondition: 'the member has the points',
};
const find: AppContractDeclaration = {
  name: 'find_award',
  family: 'records',
  object: 'points',
  verb: 'find',
  title: 'Find an award of loyalty points',
  verbs: ['find'],
  objects: ['award'],
  changes: false,
  inputs: [{ name: 'Award id', type: 'string', role: 'identifier', description: 'the award' }],
  outputs: [
    { name: 'Found', type: 'boolean', role: 'flag', description: 'whether it exists' },
    { name: 'Points', type: 'number', role: 'quantity', description: 'how many' },
  ],
};
const revoke: AppContractDeclaration = {
  name: 'revoke_award',
  family: 'records',
  object: 'points',
  verb: 'revoke',
  title: 'Take back an award of loyalty points',
  verbs: ['revoke'],
  objects: ['award'],
  changes: 'write',
  inputs: [{ name: 'Award id', type: 'string', role: 'identifier', description: 'the award' }],
  outputs: [{ name: 'Revoked', type: 'boolean', role: 'flag', description: 'whether it was taken back' }],
  verification: { kind: 'receipt', field: 'Revoked' },
};

test('C9: an application’s own contracts are built with XO’s rules and carry its name', () => {
  assert.equal(applicationSlug('Loyalty Hub 2'), 'loyalty_hub');
  assert.equal(applicationSlug('---'), 'app');
  const { contracts, problems } = applicationContracts({ name: 'Loyalty Hub' }, [award, find, revoke]);
  assert.deepEqual(problems, []);
  const a = contracts.find((c) => c.id === 'records.loyalty_hub_points.award')!;
  assert.ok(a, 'namespaced by the application');
  assert.equal(a.approval, 'per_run', 'a change is approved every run');
  assert.equal(a.idempotency, 'ledger+key', 'done once per row');
  assert.equal(a.failure.onUnknown, 'escalate');
  assert.deepEqual(a.reversibility, { kind: 'reversible', by: 'records.loyalty_hub_points.revoke' });
  assert.deepEqual(a.verification, {
    kind: 'read_back',
    using: 'records.loyalty_hub_points.find',
    compare: ['Points'],
    receipt: 'Award id',
  });
  assert.equal(a.inputs[0]!.required, true, 'inputs are required unless they say otherwise');
  assert.equal(a.outputs[0]!.required, false, 'outputs are optional unless they say otherwise');
  const f = contracts.find((c) => c.id === 'records.loyalty_hub_points.find')!;
  assert.equal(f.sideEffect, 'none');
  assert.equal(f.approval, 'never');
  assert.equal(contracts.find((c) => c.id.endsWith('.revoke'))!.reversibility.kind, 'changeable');
});

test('C9: what XO refuses in an application’s own contract', () => {
  const refuse = (d: Partial<AppContractDeclaration>, words: RegExp, others: AppContractDeclaration[] = []) => {
    const { contracts, problems } = applicationContracts({ name: 'Loyalty Hub' }, [
      { ...award, undo: undefined, verification: { kind: 'receipt', field: 'Award id' }, ...d } as AppContractDeclaration,
      ...others,
    ]);
    assert.ok(
      problems.some((p) => words.test(p.problem)),
      `${words}: ${JSON.stringify(problems)}`,
    );
    assert.equal(contracts.filter((c) => c.id.endsWith('points.award')).length, 0, 'a contract with a problem is not built');
  };
  refuse({ inputs: [{ name: 'Amount', type: 'number', role: 'money', description: 'paid' }] }, /does not move money/);
  refuse({ verification: undefined }, /checks it happened/);
  refuse({ family: 'orchestration' }, /not a family/);
  refuse({ family: 'data' }, /not a family/);
  refuse({ object: 'Points!' }, /object is one lower-case word/);
  refuse({ verification: { kind: 'receipt', field: 'Nope' } }, /receipt “Nope” is not an output/);
  refuse({ verification: { kind: 'read_back', using: 'own:missing', compare: ['Points'] } }, /neither one of its own contracts/);
  refuse({ verification: { kind: 'read_back', using: 'own:revoke_award', compare: ['Points'] } }, /read-back must itself be a read/, [
    revoke,
  ]);
  refuse({ verification: { kind: 'read_back', using: 'own:find_award', compare: ['Nope'] } }, /compares “Nope”/, [find]);
  refuse({ changes: 'irreversible', undo: 'own:revoke_award' }, /no undo/, [revoke]);
  refuse({ undo: 'own:find_award' }, /changes nothing/, [find]);
  refuse({ verbs: [] }, /1 to 12 verbs/);
  refuse(
    {
      inputs: [
        { name: 'Member', type: 'string', description: 'x' },
        { name: 'Member', type: 'string', description: 'y' },
      ],
    },
    /declared twice/,
  );
  refuse(
    { outputs: [{ name: 'Award id', type: 'string', role: 'name', description: 'x', says: { yes: ['y'], no: ['n'] } }] },
    /yes\/no words/,
  );
  const twice = applicationContracts({ name: 'X' }, [find, find]);
  assert.ok(twice.problems.some((p) => /defined twice/.test(p.problem)));
  // a read with an undo or a check is not a read
  assert.ok(
    applicationContracts({ name: 'X' }, [{ ...find, undo: 'own:revoke_award' }, revoke]).problems.some((p) =>
      /a read is not/.test(p.problem),
    ),
  );
  // XO's own contracts may be named: a read-back with one of XO's reads
  const xo = applicationContracts({ name: 'X' }, [
    { ...award, undo: undefined, verification: { kind: 'read_back', using: 'records.record.find', compare: ['Member'] } },
  ]);
  assert.deepEqual(xo.problems, []);
  assert.equal(xo.contracts[0]!.verification.kind === 'read_back' && xo.contracts[0]!.verification.using, 'records.record.find');
});

test('C9: an accepted contract is in the workspace’s catalogue, goals are read against it, and the application does it', () => {
  const { contracts } = applicationContracts({ name: 'Loyalty Hub' }, [award, find, revoke]);
  const integrationId = 'int_0123456789abcdef';
  const means: WorkspaceMeans = {
    mailboxes: [],
    drives: [],
    destinations: [],
    model: false,
    members: 1,
    integrations: [
      {
        integrationId,
        name: 'Loyalty Hub',
        system: 'any',
        operations: [
          { operationId: 'op_a', capability: 'records.loyalty_hub_points.award', label: 'Award points', verified: true },
          { operationId: 'op_f', capability: 'records.loyalty_hub_points.find', label: 'Find an award', verified: false },
        ],
      },
    ],
    applications: [{ name: 'Loyalty Hub', integrationId, contracts }],
  };
  const catalogue = workspaceCatalogue(means);
  assert.ok(catalogue.some((c) => c.id === 'records.loyalty_hub_points.award'));
  const resolved = resolveCapabilities(means);
  const a = resolved.find((r) => r.contract.id === 'records.loyalty_hub_points.award')!;
  assert.equal(a.state, 'authorized', 'a checked operation of an accepted contract may be used');
  assert.equal(a.means[0]!.integrationId, integrationId);
  assert.equal(a.means[0]!.providerName, 'Loyalty Hub');
  assert.equal(resolved.find((r) => r.contract.id === 'records.loyalty_hub_points.find')!.state, 'unverified', 'not checked yet');
  const revokeState = resolved.find((r) => r.contract.id === 'records.loyalty_hub_points.revoke')!;
  assert.equal(revokeState.state, 'available', 'no operation does it yet');
  assert.match(revokeState.means[0]!.why, /maps an operation to it/);
  const reading = readNeeds('Award loyalty points to each member', catalogue);
  const best = candidatesFor(
    reading.needs[0]!,
    resolved,
    {
      columns: [
        { header: 'Member', role: 'identifier' },
        { header: 'Points', role: 'quantity' },
      ],
    },
    means,
  )[0]!;
  assert.equal(best.capability.contract.id, 'records.loyalty_hub_points.award', 'a goal finds the application’s own contract');
  assert.equal(best.means?.state, 'authorized');
  // without the application (not accepted, or detached), nothing of it is anywhere
  const without = resolveCapabilities({ ...means, applications: [] });
  assert.ok(!without.some((r) => r.contract.id.includes('loyalty_hub')));
});
