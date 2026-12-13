/**
 * Phase 1.3 (ADR 0070) — turning a document's field reading into ledger items. An intake rule says, in the schema's own field
 * names, which values are the reference, the amount, the date and the party. Rules are data (a pack supplies them); nothing here
 * knows a document type.
 *
 * Only values the reading actually read are used. A row missing a value the rule needs is skipped and reported, never filled in.
 */
import { keyOf } from './ledger.js';
import type { Evidence, ExpectedItem, ReceivedItem, ReceivedLine } from './model.js';
import type { DocumentReading, ReadValue } from '@xo/document-fields';

/** Where a value comes from: a column of the row, a field of the document, or a constant the rule states. */
export type Pick = { readonly column: string } | { readonly field: string } | { readonly value: string | number };

export type IntakeRule =
  | {
      readonly as: 'expected';
      readonly table: string;
      readonly reference: Pick;
      readonly amount: Pick;
      readonly party: Pick;
      readonly dueDate?: Pick;
      /** Days after a date to take as the due date, when the document gives no due date (with `dueFrom`). */
      readonly dueAfterDays?: number;
      readonly dueFrom?: Pick;
      readonly period?: Pick;
      readonly base?: Pick;
      readonly rate?: Pick;
    }
  | {
      readonly as: 'received';
      /** Each row of this table is one receipt (a account statement). Absent: the document is one receipt (an advice). */
      readonly table?: string;
      readonly amount: Pick;
      readonly date: Pick;
      readonly party?: Pick;
      readonly paymentReference?: Pick;
      readonly references?: Pick;
      /** The receipt broken down by reference (an advice's own table). */
      readonly lines?: { readonly table: string; readonly reference: string; readonly amount: string; readonly rate?: string };
      /** Look for references in the document's words too. */
      readonly searchText?: boolean;
    };

export function validIntakeRule(v: unknown): v is IntakeRule {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  const pick = (p: unknown, optional = false): boolean =>
    p === undefined
      ? optional
      : typeof p === 'object' &&
        p !== null &&
        Object.keys(p).length === 1 &&
        (typeof (p as Record<string, unknown>)['column'] === 'string' ||
          typeof (p as Record<string, unknown>)['field'] === 'string' ||
          ['string', 'number'].includes(typeof (p as Record<string, unknown>)['value']));
  if (r['as'] === 'expected')
    return (
      typeof r['table'] === 'string' &&
      pick(r['reference']) &&
      pick(r['amount']) &&
      pick(r['party']) &&
      ['dueDate', 'dueFrom', 'period', 'base', 'rate'].every((k) => pick(r[k], true)) &&
      (r['dueAfterDays'] === undefined || (Number.isInteger(r['dueAfterDays']) && (r['dueAfterDays'] as number) >= 0))
    );
  if (r['as'] === 'received') {
    const lines = r['lines'] as Record<string, unknown> | undefined;
    return (
      (r['table'] === undefined || typeof r['table'] === 'string') &&
      pick(r['amount']) &&
      pick(r['date']) &&
      ['party', 'paymentReference', 'references'].every((k) => pick(r[k], true)) &&
      (lines === undefined ||
        (typeof lines['table'] === 'string' && typeof lines['reference'] === 'string' && typeof lines['amount'] === 'string')) &&
      (r['searchText'] === undefined || typeof r['searchText'] === 'boolean')
    );
  }
  return false;
}

export interface IntakeResult {
  readonly expected: readonly ExpectedItem[];
  readonly received: readonly ReceivedItem[];
  /** Rows (1-based, or 0 for the document) skipped, and why. */
  readonly skipped: readonly { readonly row: number; readonly why: string }[];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export function intake(
  rule: IntakeRule,
  reading: DocumentReading & { readonly sourceId: string; readonly sourceDigestSha256: string },
  text: string,
): IntakeResult {
  const skipped: { row: number; why: string }[] = [];
  const get = (
    p: Pick | undefined,
    row?: Readonly<Record<string, ReadValue>>,
  ): ReadValue | { value: string | number; quote?: undefined } | undefined => {
    if (p === undefined) return undefined;
    if ('value' in p) return { value: p.value };
    if ('field' in p) return reading.fields[p.field];
    return row?.[p.column];
  };
  const evidence = (locator: string, quote?: string): Evidence => ({
    sourceId: reading.sourceId,
    digestSha256: reading.sourceDigestSha256,
    locator,
    ...(quote !== undefined ? { quote } : {}),
  });
  const str = (v: { value: string | number } | undefined) => (v === undefined ? undefined : String(v.value));
  const num = (v: { value: string | number } | undefined) => (typeof v?.value === 'number' ? v.value : undefined);

  if (rule.as === 'expected') {
    const rows = reading.tables[rule.table] ?? [];
    if (rows.length === 0) skipped.push({ row: 0, why: `no rows of ${rule.table} were read` });
    const expected: ExpectedItem[] = [];
    rows.forEach((row, i) => {
      const reference = str(get(rule.reference, row));
      const amount = num(get(rule.amount, row));
      const party = str(get(rule.party, row));
      if (reference === undefined || amount === undefined || party === undefined) {
        skipped.push({
          row: i + 1,
          why: `${reference === undefined ? 'the reference' : amount === undefined ? 'the amount' : 'the party'} was not read`,
        });
        return;
      }
      let dueDate = str(get(rule.dueDate, row));
      const from = str(get(rule.dueFrom, row));
      if (dueDate === undefined && from !== undefined && rule.dueAfterDays !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(from))
        dueDate = new Date(Date.parse(from) + rule.dueAfterDays * 86_400_000).toISOString().slice(0, 10);
      const period = str(get(rule.period, row));
      const base = num(get(rule.base, row));
      const rate = num(get(rule.rate, row));
      const quoted = get(rule.amount, row);
      expected.push({
        id: `exp:${keyOf(party)}:${keyOf(reference)}`,
        reference,
        party,
        amount: r2(amount),
        ...(dueDate !== undefined ? { dueDate } : {}),
        ...(period !== undefined ? { period: period.slice(0, 7) } : {}),
        ...(base !== undefined ? { base } : {}),
        ...(rate !== undefined ? { rate } : {}),
        evidence: [evidence(`table:${rule.table}:${i + 1}`, quoted?.quote)],
      });
    });
    return { expected, received: [], skipped };
  }

  const docRows: (Readonly<Record<string, ReadValue>> | undefined)[] =
    rule.table !== undefined ? [...(reading.tables[rule.table] ?? [])] : [undefined];
  const received: ReceivedItem[] = [];
  docRows.forEach((row, i) => {
    const at = rule.table !== undefined ? i + 1 : 0;
    const amount = num(get(rule.amount, row));
    const date = str(get(rule.date, row));
    if (amount === undefined || date === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      skipped.push({ row: at, why: amount === undefined ? 'the amount was not read' : 'the date was not read' });
      return;
    }
    const party = str(get(rule.party, row));
    const paymentReference = str(get(rule.paymentReference, row));
    const references = (str(get(rule.references, row)) ?? '')
      .split(/[,;\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    let lines: ReceivedLine[] | undefined;
    if (rule.lines !== undefined && rule.table === undefined) {
      const ls = reading.tables[rule.lines.table] ?? [];
      const built = ls.map((l) => ({
        reference: str(l[rule.lines!.reference]),
        amount: num(l[rule.lines!.amount]),
        rate: rule.lines!.rate !== undefined ? num(l[rule.lines!.rate]) : undefined,
      }));
      if (built.some((b) => b.reference === undefined || b.amount === undefined)) {
        skipped.push({
          row: 0,
          why: `a line of ${rule.lines.table} lacks a reference or an amount, so the receipt is recorded without lines`,
        });
      } else if (built.length > 0)
        lines = built.map((b) => ({ reference: b.reference!, amount: b.amount!, ...(b.rate !== undefined ? { rate: b.rate } : {}) }));
    }
    const rowText =
      row === undefined
        ? text
        : Object.values(row)
            .map((v) => String(v.value))
            .join(' ');
    received.push({
      id:
        paymentReference !== undefined
          ? `rcv:ref:${keyOf(paymentReference)}:${r2(amount)}`
          : `rcv:${reading.sourceDigestSha256.slice(0, 16)}${at > 0 ? `:${at}` : ''}`,
      date,
      amount: r2(amount),
      ...(party !== undefined ? { party } : {}),
      ...(paymentReference !== undefined ? { paymentReference } : {}),
      references,
      ...(lines !== undefined ? { lines } : {}),
      ...(rule.searchText === true ? { text: rowText.slice(0, 20_000) } : {}),
      evidence: [evidence(rule.table !== undefined ? `table:${rule.table}:${at}` : 'document', get(rule.amount, row)?.quote)],
    });
  });
  return { expected: [], received, skipped };
}
