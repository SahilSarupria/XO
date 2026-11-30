import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changeByAsking, checkSpec, resolveView, type Catalogue, type DashboardSpec } from '../src/index.js';

const catalogue: Catalogue = [
  {
    name: 'items',
    label: 'Items',
    fields: {
      reference: { label: 'Reference', type: 'text' },
      party: { label: 'Party', type: 'text' },
      outstanding: { label: 'Outstanding', type: 'money' },
      status: { label: 'Status', type: 'status' },
      daysOverdue: { label: 'Days overdue', type: 'number' },
    },
  },
];
const data = {
  items: [
    { id: 'a', reference: 'R1', party: 'North', outstanding: 100, status: 'overdue', daysOverdue: 40 },
    { id: 'b', reference: 'R2', party: 'North', outstanding: 50, status: 'part_paid', daysOverdue: 5 },
    { id: 'c', reference: 'R3', party: 'South', outstanding: 0, status: 'paid' },
  ],
};
const spec: DashboardSpec = {
  version: 1,
  title: 'Receivable',
  views: [
    {
      role: 'accounts',
      title: 'Accounts',
      tiles: [
        { kind: 'metric', title: 'Outstanding', dataset: 'items', op: 'sum', field: 'outstanding' },
        {
          kind: 'metric',
          title: 'Overdue items',
          dataset: 'items',
          op: 'count',
          filter: [{ field: 'status', op: 'eq', value: 'overdue' }],
        },
        { kind: 'bars', title: 'By party', dataset: 'items', groupBy: 'party', op: 'sum', field: 'outstanding' },
        {
          kind: 'table',
          title: 'Oldest',
          dataset: 'items',
          columns: ['reference', 'daysOverdue'],
          sort: { field: 'daysOverdue', dir: 'desc' },
          limit: 1,
        },
      ],
    },
  ],
};

describe('dashboards (Phase 2.2)', () => {
  it('resolves every tile with the items behind each number', () => {
    assert.deepEqual(checkSpec(spec, catalogue), []);
    const v = resolveView(spec, 'accounts', data, catalogue);
    const [total, overdue, bars, table] = v.tiles;
    assert.deepEqual(total, {
      kind: 'metric',
      title: 'Outstanding',
      value: 150,
      format: 'money',
      itemIds: ['a', 'b', 'c'],
      dataset: 'items',
    });
    assert.equal(overdue?.kind === 'metric' && overdue.value, 1);
    assert.deepEqual(bars?.kind === 'bars' && bars.bars, [
      { label: 'North', value: 150, itemIds: ['a', 'b'] },
      { label: 'South', value: 0, itemIds: ['c'] },
    ]);
    assert.deepEqual(table?.kind === 'table' && [table.rows, table.total], [[{ id: 'a', reference: 'R1', daysOverdue: 40 }], 3]);
  });

  it('refuses tiles that name fields the data does not have, or sum text', () => {
    const bad = {
      ...spec,
      views: [
        {
          ...spec.views[0]!,
          tiles: [
            { kind: 'metric', title: 'x', dataset: 'items', op: 'sum', field: 'party' },
            { kind: 'table', title: 'y', dataset: 'nope', columns: ['a'] },
          ],
        },
      ],
    };
    assert.deepEqual(checkSpec(bad, catalogue), [
      'views[0].tiles[0]: field party is not a number',
      'views[0].tiles[1]: dataset is one of items',
    ]);
  });

  it('is changed by asking: the model proposes, the check decides, the version moves on', async () => {
    const model = (answer: unknown) => ({ propose: async () => ({ answer: JSON.stringify(answer), truncated: false }) });
    const wanted = {
      ...spec,
      views: [
        {
          ...spec.views[0]!,
          tiles: [
            ...spec.views[0]!.tiles,
            { kind: 'metric', title: 'Paid', dataset: 'items', op: 'count', filter: [{ field: 'status', op: 'eq', value: 'paid' }] },
          ],
        },
      ],
    };
    const ok = await changeByAsking(spec, 'add a count of paid items', catalogue, model(wanted));
    assert.ok('spec' in ok && ok.spec.version === 2 && ok.spec.views[0]!.tiles.length === 5);
    const refused = await changeByAsking(
      spec,
      'show their bank balance',
      catalogue,
      model({ ...spec, views: [{ ...spec.views[0]!, tiles: [{ kind: 'metric', title: 'Bank', dataset: 'bank', op: 'count' }] }] }),
    );
    assert.deepEqual(refused, {
      problem: 'the proposed dashboard does not fit the data',
      details: ['views[0].tiles[0]: dataset is one of items'],
    });
    assert.deepEqual(await changeByAsking(spec, 'anything', catalogue, undefined), {
      problem: 'changing a dashboard by asking needs a model, and none may be used here',
    });
  });
});
