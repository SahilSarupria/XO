/**
 * Phase 2.2 (ADR 0074) — a ledger's data as dashboard datasets, and the dashboard generated from it.
 *
 * The datasets are the ledger's own: items, receipts, exceptions, cases, suggestions. The generated dashboard picks its tiles from
 * what the ledger has: no case tiles without follow-up, a deduction tile only when the policy names deductions. It uses the words of
 * the documents that feed it: the party is called what the source's schema calls that column (an "Supplier", a "Customer").
 */
import type { Catalogue, DashboardSpec, Data, Row, Tile } from '@xo/dashboards';
import type { CaseView, ExpectedView, LedgerException, ReceivedView } from '@xo/ledger';
import type { DocumentSchema } from '@xo/document-fields';
import type { LedgerDefinition } from './store.js';

export function ledgerCatalogue(partyWord: string): Catalogue {
  return [
    {
      name: 'items',
      label: 'Amounts expected',
      fields: {
        reference: { label: 'Reference', type: 'text' },
        party: { label: partyWord, type: 'text' },
        amount: { label: 'Amount', type: 'money' },
        received: { label: 'Received', type: 'money' },
        outstanding: { label: 'Outstanding', type: 'money' },
        status: { label: 'Status', type: 'status' },
        dueDate: { label: 'Due', type: 'date' },
        daysOverdue: { label: 'Days overdue', type: 'number' },
        ageingBucket: { label: 'Days overdue (band)', type: 'text' },
        period: { label: 'Period', type: 'text' },
        because: { label: 'Why', type: 'text' },
      },
    },
    {
      name: 'receipts',
      label: 'Amounts received',
      fields: {
        date: { label: 'Date', type: 'date' },
        party: { label: partyWord, type: 'text' },
        amount: { label: 'Amount', type: 'money' },
        unallocated: { label: 'Not yet matched', type: 'money' },
        status: { label: 'Status', type: 'status' },
        paymentReference: { label: 'Payment reference', type: 'text' },
      },
    },
    {
      name: 'exceptions',
      label: 'Waiting for a person',
      fields: {
        kind: { label: 'What', type: 'status' },
        detail: { label: 'Detail', type: 'text' },
        party: { label: partyWord, type: 'text' },
      },
    },
    {
      name: 'cases',
      label: 'Follow-ups',
      fields: {
        party: { label: partyWord, type: 'text' },
        status: { label: 'Status', type: 'status' },
        outstanding: { label: 'Outstanding', type: 'money' },
        chasersSent: { label: 'Chasers sent', type: 'number' },
        next: { label: 'Next', type: 'text' },
      },
    },
    {
      name: 'suggestions',
      label: 'Suggestions',
      fields: {
        title: { label: 'Suggestion', type: 'text' },
        minutesPerMonth: { label: 'Minutes saved a month', type: 'number' },
        status: { label: 'Status', type: 'status' },
      },
    },
  ];
}

/** What the source schemas call the party: the label of the column or field an intake rule takes the party from. */
export function partyWordOf(d: LedgerDefinition, schemas: readonly DocumentSchema[]): string {
  for (const [schemaId, rule] of Object.entries(d.intake)) {
    if (rule.as !== 'expected' || !('column' in rule.party)) continue;
    const col = rule.party.column;
    const label = schemas
      .find((s) => s.id === schemaId)
      ?.tables.find((t) => t.name === rule.table)
      ?.columns.find((c) => c.name === col)?.label;
    if (label !== undefined) return label;
  }
  return 'Party';
}

export function ledgerData(
  state: { readonly expected: readonly ExpectedView[]; readonly received: readonly ReceivedView[] },
  exceptions: readonly LedgerException[],
  cases: readonly CaseView[],
  suggestions: readonly {
    readonly id: string;
    readonly title: string;
    readonly saving: { readonly minutesPerMonth: number };
    readonly status: string;
  }[],
): Data {
  const party = new Map(state.received.map((r) => [r.id, r.party]));
  const row = (o: Record<string, unknown> & { id: string }): Row =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v))) as Row;
  return {
    items: state.expected.map((x) =>
      row({
        id: x.id,
        reference: x.reference,
        party: x.party,
        amount: x.amount,
        received: x.received,
        outstanding: x.outstanding,
        status: x.status,
        dueDate: x.dueDate,
        daysOverdue: x.daysOverdue,
        ageingBucket: x.ageingBucket,
        period: x.period,
        because: x.because,
      }),
    ),
    receipts: state.received.map((r) =>
      row({
        id: r.id,
        date: r.date,
        party: r.party,
        amount: r.amount,
        unallocated: r.unallocated,
        status: r.status,
        paymentReference: r.paymentReference,
      }),
    ),
    exceptions: exceptions.map((e) =>
      row({ id: e.id, kind: e.kind, detail: e.detail, party: e.receivedId !== undefined ? party.get(e.receivedId) : undefined }),
    ),
    cases: cases.map((c) =>
      row({ id: c.caseId, party: c.party, status: c.status, outstanding: c.outstanding, chasersSent: c.chasersSent, next: c.next }),
    ),
    suggestions: suggestions.map((s) => row({ id: s.id, title: s.title, minutesPerMonth: s.saving.minutesPerMonth, status: s.status })),
  };
}

/** The dashboard a ledger starts with, from what it has. Two views: the people who do the work, and the person who owns it. */
export function generateLedgerDashboard(d: LedgerDefinition, partyWord: string): DashboardSpec {
  const open: Tile['filter'] = [{ field: 'outstanding', op: 'gt', value: 0 }];
  const work: Tile[] = [
    { kind: 'metric', title: 'Outstanding', dataset: 'items', op: 'sum', field: 'outstanding', filter: open },
    {
      kind: 'metric',
      title: 'Overdue',
      dataset: 'items',
      op: 'sum',
      field: 'outstanding',
      filter: [{ field: 'status', op: 'eq', value: 'overdue' }],
    },
    { kind: 'metric', title: 'Waiting for a person', dataset: 'exceptions', op: 'count' },
    {
      kind: 'metric',
      title: 'Received, not yet matched',
      dataset: 'receipts',
      op: 'sum',
      field: 'unallocated',
      filter: [{ field: 'unallocated', op: 'gt', value: 0 }],
    },
    { kind: 'table', title: 'Waiting for a person', dataset: 'exceptions', columns: ['kind', 'party', 'detail'], limit: 20 },
    {
      kind: 'table',
      title: 'Overdue, oldest first',
      dataset: 'items',
      columns: ['reference', 'party', 'outstanding', 'dueDate', 'daysOverdue'],
      filter: [{ field: 'status', op: 'eq', value: 'overdue' }],
      sort: { field: 'daysOverdue', dir: 'desc' },
      limit: 25,
    },
    {
      kind: 'bars',
      title: 'Days overdue',
      dataset: 'items',
      groupBy: 'ageingBucket',
      op: 'sum',
      field: 'outstanding',
      filter: [{ field: 'status', op: 'eq', value: 'overdue' }],
    },
  ];
  if ((d.policy.deductions ?? []).length > 0)
    work.push({
      kind: 'table',
      title: 'Paid less a deduction',
      dataset: 'items',
      columns: ['reference', 'party', 'amount', 'received', 'because'],
      filter: [{ field: 'status', op: 'eq', value: 'short_by_deduction' }],
      limit: 25,
    });
  if (d.followUp !== undefined)
    work.push({
      kind: 'table',
      title: 'Follow-ups',
      dataset: 'cases',
      columns: ['party', 'status', 'outstanding', 'next'],
      filter: [{ field: 'status', op: 'neq', value: 'resolved' }],
      limit: 25,
    });
  const owner: Tile[] = [
    { kind: 'metric', title: 'Outstanding', dataset: 'items', op: 'sum', field: 'outstanding', filter: open },
    {
      kind: 'metric',
      title: 'Overdue',
      dataset: 'items',
      op: 'sum',
      field: 'outstanding',
      filter: [{ field: 'status', op: 'eq', value: 'overdue' }],
    },
    {
      kind: 'bars',
      title: `Outstanding by ${partyWord.toLowerCase()}`,
      dataset: 'items',
      groupBy: 'party',
      op: 'sum',
      field: 'outstanding',
      filter: open,
      limit: 10,
    },
    { kind: 'bars', title: 'Where things stand', dataset: 'items', groupBy: 'status', op: 'count' },
    {
      kind: 'table',
      title: 'Suggestions',
      dataset: 'suggestions',
      columns: ['title', 'minutesPerMonth', 'status'],
      sort: { field: 'minutesPerMonth', dir: 'desc' },
      limit: 10,
    },
  ];
  return {
    version: 1,
    title: d.name,
    views: [
      { role: 'accounts', title: 'Day to day', tiles: work },
      { role: 'owner', title: 'Overview', tiles: owner },
    ],
  };
}
