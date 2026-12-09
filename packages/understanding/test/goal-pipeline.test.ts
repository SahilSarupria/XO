/**
 * ADR 0090: goals of different kinds, in domains no pack describes, read into pipelines without a model and bound to the documents.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bindPlan,
  dueSlot,
  executePlan,
  groupDatasets,
  proposalFromModel,
  readGoal,
  type BoundPlan,
  type ConstructionDoc,
  type Judge,
  type PlanFile,
  type PlanWorkspace,
  type Stage,
} from '../src/index.js';

const TODAY = '2026-06-15';
const ops = (p: BoundPlan) => p.stages.map((s) => s.op);
const stage = <K extends Stage['op']>(p: BoundPlan, op: K) => p.stages.find((s): s is Extract<Stage, { op: K }> => s.op === op);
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
const me = { id: 'owner@bakery.example', email: 'owner@bakery.example', me: true };

// a wholesale bakery's orders
const orders: ConstructionDoc = {
  sourceId: 'o1',
  filename: 'orders_june.xlsx',
  rows: [
    ['Order No', 'Customer', 'Order Value', 'Order Date'],
    ['B-100', 'Corner Cafe', '1200', '2026-06-01'],
    ['B-101', 'Hill Deli', '800', '2026-06-02'],
    ['B-102', 'Corner Cafe', '600', '2026-06-03'],
    ['B-103', 'Park Kiosk', '300', '2026-06-04'],
    ['B-104', 'Hill Deli', '900', '2026-06-05'],
    ['B-105', 'Mill Hotel', '2500', '2026-06-06'],
  ],
};

test('pipeline: totals per customer, the top three, emailed to me every Monday at 9 (my time zone)', async () => {
  const ws: PlanWorkspace = { datasets: groupDatasets([orders]), files: [file('o1', 'orders_june.xlsx')], members: [me] };
  const goal = 'Every Monday at 9am, tell me the total order value per customer, top 3';
  const p = readGoal(goal, ws, { timezone: 'Asia/Kolkata' });
  const b = await bindPlan(p, ws, goal, TODAY, { timezone: 'Asia/Kolkata' });
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') return;
  assert.deepEqual(ops(b.plan), ['records', 'group', 'sort']);
  assert.deepEqual(stage(b.plan, 'group'), {
    op: 'group',
    by: ['Customer'],
    measures: [{ fn: 'sum', column: 'Order Value', as: 'Total Order Value' }],
  });
  assert.deepEqual(
    b.batch.items.map((i) => [i.values['Customer'], i.values['Total Order Value']]),
    [
      ['Mill Hotel', '2500'],
      ['Corner Cafe', '1800'],
      ['Hill Deli', '1700'],
    ],
  );
  assert.deepEqual(b.plan.alert?.to, [me.id]);
  assert.equal(b.plan.alert?.onlyWhenFound, false);
  assert.deepEqual(b.plan.triggers?.schedule, { every: 'week', weekday: 1, timezone: 'Asia/Kolkata', at: '09:00' });
  assert.match(b.batch.alert!.body, /Customer: Mill Hotel · Total Order Value: 2500/);
  assert.ok(
    b.steps.some((s) => s.startsWith('Runs every Monday at 09:00 (Asia/Kolkata)')),
    b.steps.join(' | '),
  );
  // Monday 15 June 2026, 09:05 in Kolkata is 03:35 UTC: due; 08:55 is not
  assert.equal(dueSlot(b.plan.triggers!.schedule!, new Date('2026-06-15T03:35:00Z')), '2026-06-15T09:00');
  assert.equal(dueSlot(b.plan.triggers!.schedule!, new Date('2026-06-15T03:25:00Z')), undefined);
});

test('pipeline: each new document read by the model, filed into folders by what it says, when new ones arrive', async () => {
  const files = [
    file('d1', 'scan_0001.pdf', 'Inbox', '2026-06-10T08:00:00Z'),
    file('d2', 'scan_0002.pdf', 'Inbox', '2026-06-11T08:00:00Z'),
    file('d3', 'price list.pdf', 'Reference', '2026-06-01T08:00:00Z'),
  ];
  const texts: Record<string, string> = {
    d1: 'DELIVERY NOTE\nSupplier: Grain Co\nDelivered: 10 June 2026\nTotal: 4,200',
    d2: 'DELIVERY NOTE\nSupplier: Dairy Fresh\nDelivered: 11 June 2026\nTotal: 1,150',
    d3: 'Price list 2026',
  };
  const ws: PlanWorkspace = { datasets: [], files, textOf: async (id) => texts[id] };
  const asked: string[][] = [];
  const judge: Judge = async (r) => {
    asked.push(r.items.map((i) => i.text ?? ''));
    return new Map(
      r.items.map((i) => {
        const t = i.text ?? '';
        return [
          i.key,
          {
            Supplier: /Supplier: (.*)/.exec(t)?.[1] ?? '',
            'Delivery Date': /Delivered: (.*)/.exec(t)?.[1] ?? '',
            Total: /Total: (.*)/.exec(t)?.[1] ?? '',
          },
        ];
      }),
    );
  };
  const goal =
    'When a new delivery note comes in, read the supplier, delivery date and total from each note and file it into folders by supplier';
  const p = readGoal(goal, ws);
  const b = await bindPlan(p, ws, goal, TODAY, { judge });
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') return;
  assert.deepEqual(ops(b.plan), ['documents', 'judge']);
  assert.equal(stage(b.plan, 'documents')?.onlyNew, true);
  assert.deepEqual(stage(b.plan, 'judge')?.into, ['Supplier', 'Delivery Date', 'Total']);
  assert.deepEqual(b.plan.filing, { folder: '{Supplier}' });
  assert.equal(b.plan.triggers?.onNew, true);
  assert.ok(
    asked[0]!.every((t) => t.includes('DELIVERY NOTE')),
    'the model read the notes',
  );
  // a run with the model: the notes (named “delivery”, or about it) are filed by supplier
  const run = await executePlan(b.plan, ws, { today: TODAY, judge });
  assert.ok(!('problem' in run));
  if ('problem' in run) return;
  assert.deepEqual(
    run.filings.map((f) => [f.name, f.folder]),
    [
      ['scan_0001.pdf', 'Grain Co'],
      ['scan_0002.pdf', 'Dairy Fresh'],
    ],
  );
  // only new: the next run takes nothing it already took
  const again = await executePlan(b.plan, ws, { today: TODAY, judge, seen: new Set(run.documentsSeen) });
  assert.ok(!('problem' in again) && again.items.length === 0);
  // with no model, the plan still binds and says the columns would stay empty
  const noModel = await bindPlan(p, ws, goal, TODAY);
  assert.ok(noModel.outcome === 'composed' && noModel.warnings.some((w) => w.includes('no model is chosen')));
});

test('pipeline: each tenant’s required documents checked, and those missing any are asked for them', async () => {
  const tenants: ConstructionDoc = {
    sourceId: 't1',
    filename: 'tenants.csv',
    rows: [
      ['Unit', 'Tenant', 'Email'],
      ['A-1', 'Rosa Diaz', 'rosa@flat.example'],
      ['A-2', 'Omar Haddad', 'omar@flat.example'],
    ],
  };
  const files = [
    file('t1', 'tenants.csv'),
    file('f1', 'Lease A-1 signed.pdf', 'Leases'),
    file('f2', 'Lease A-2 signed.pdf', 'Leases'),
    file('f3', 'A-1 ID proof.pdf', 'ID'),
    file('f4', 'A-1 deposit receipt.pdf', 'Receipts'),
  ];
  const ws: PlanWorkspace = { datasets: groupDatasets([tenants]), files };
  const goal = 'Check every tenant has a signed lease, an ID proof and a deposit receipt, and email those missing any of them';
  const p = readGoal(goal, ws);
  assert.equal(p.notPossible.length, 0, 'a signed lease is a document, not a signature to collect');
  const b = await bindPlan(p, ws, goal, TODAY);
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') return;
  assert.deepEqual(ops(b.plan), ['records', 'check_files', 'filter']);
  assert.deepEqual(
    b.batch.items.map((i) => [i.values['Tenant'], i.values['Missing']]),
    [['Omar Haddad', 'ID proof, deposit receipt']],
  );
  assert.equal(b.batch.messages[0]!.to[0], 'omar@flat.example');
  assert.match(b.batch.messages[0]!.body, /We do not yet have: ID proof, deposit receipt/);
  assert.equal(b.plan.message?.send, true);
});

test('pipeline: two lists combined without duplicates, as a table', async () => {
  const north: ConstructionDoc = {
    sourceId: 'n',
    filename: 'suppliers_north.csv',
    rows: [
      ['Supplier', 'Email'],
      ['Grain Co', 'g@x.example'],
      ['Dairy Fresh', 'd@x.example'],
    ],
  };
  const south: ConstructionDoc = {
    sourceId: 's',
    filename: 'suppliers_south.csv',
    rows: [
      ['Supplier', 'Email'],
      ['Grain Co', 'g@x.example'],
      ['Salt Works', 's@x.example'],
    ],
  };
  const ws: PlanWorkspace = { datasets: groupDatasets([north, south]), files: [] };
  const goal = 'Combine the north and south supplier lists, remove duplicates and give me the list';
  const p = readGoal(goal, ws);
  const b = await bindPlan(p, ws, goal, TODAY);
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') return;
  // the two files share a layout: one dataset of both documents, so nothing is left to combine
  assert.deepEqual(b.batch.items.map((i) => i.values['Supplier']).sort(), ['Dairy Fresh', 'Grain Co', 'Salt Works']);
  assert.ok(b.plan.report !== undefined);
});

test('pipeline: a model’s steps of every kind are read; unknown ones are said', () => {
  const m = proposalFromModel(
    JSON.stringify({
      steps: [
        { op: 'documents', words: ['enquiry'], onlyNew: true },
        { op: 'judge', task: 'classify', into: ['Category'], labels: ['sales', 'support', 'spam'], instruction: 'Sort it.' },
        { op: 'filter', column: 'Category', test: 'not_equals', value: 'spam' },
        { op: 'call_destination', destination: 'dst_1', fields: ['File', 'Category'] },
        { op: 'alert', recipients: ['me'], onlyWhenFound: true },
        { op: 'trigger', onNew: true, schedule: { every: 'day', at: '18:00' } },
        { op: 'fax' },
      ],
    }),
  );
  assert.deepEqual(
    m.proposal!.steps.map((s) => s.op),
    ['documents', 'judge', 'filter', 'call_destination', 'alert', 'trigger'],
  );
  assert.ok(m.problems.some((x) => x.includes('fax')));
});
