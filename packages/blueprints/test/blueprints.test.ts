import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkBlueprint,
  digestOf,
  MAIN_RELATIONSHIP,
  modelCandidate,
  patternCandidates,
  relationshipsOf,
  routeDocument,
  shadowScore,
  type Blueprint,
  type LabelledDocument,
} from '../src/index.js';

// A generic pattern: invoices raised to customers, and remittance advices that pay them.
const pattern: Blueprint = {
  id: 'pack.receivables',
  name: 'Receivables reconciliation',
  goal: 'reconcile what customers owe against what they pay',
  goalWords: ['reconcil', 'receivable'],
  schemas: [
    {
      id: 'pack.invoice_register',
      version: 1,
      label: 'Invoice register',
      description: 'Invoices raised to customers.',
      fields: [],
      tables: [
        {
          name: 'invoices',
          label: 'Invoices',
          minRows: 1,
          columns: [
            { name: 'number', type: 'identifier', label: 'Invoice number', aliases: ['Invoice No'], required: true },
            { name: 'customer', type: 'text', label: 'Customer', required: true },
            { name: 'amount', type: 'money', label: 'Amount', required: true },
          ],
        },
      ],
      checks: [],
    },
    {
      id: 'pack.remittance',
      version: 1,
      label: 'Remittance advice',
      description: 'A customer’s notice of a payment.',
      fields: [
        { name: 'payer', type: 'text', label: 'Payer', required: true },
        { name: 'paid_on', type: 'date', label: 'Paid on', required: true },
        { name: 'total', type: 'money', label: 'Total', required: true },
      ],
      tables: [
        {
          name: 'lines',
          label: 'Lines',
          columns: [
            { name: 'number', type: 'identifier', label: 'Invoice No', required: true },
            { name: 'amount', type: 'money', label: 'Amount', required: true },
          ],
        },
      ],
      checks: [],
    },
  ],
  routing: { 'pack.invoice_register': { filename: ['register'] }, 'pack.remittance': { filename: ['remit', 'advice'] } },
  ledger: {
    name: 'Receivables',
    policy: { currency: 'INR', tolerance: 1 },
    intake: {
      'pack.invoice_register': {
        as: 'expected',
        table: 'invoices',
        reference: { column: 'number' },
        amount: { column: 'amount' },
        party: { column: 'customer' },
      },
      'pack.remittance': {
        as: 'received',
        amount: { field: 'total' },
        date: { field: 'paid_on' },
        party: { field: 'payer' },
        lines: { table: 'lines', reference: 'number', amount: 'amount' },
      },
    },
  },
};

const csv = (rows: string[][]) => ({ text: rows.map((r) => r.join(': ')).join('\n'), tables: [{ rows }] });
const docs: LabelledDocument[] = [
  {
    sourceId: 's1',
    digestSha256: 'a'.repeat(64),
    shape: { filename: 'register.csv', text: '', headers: ['Invoice No'] },
    input: csv([
      ['Invoice No', 'Customer', 'Amount'],
      ['I-1', 'North', '100'],
      ['I-2', 'North', '60'],
      ['I-3', 'South', '40'],
    ]),
  },
  {
    sourceId: 's2',
    digestSha256: 'b'.repeat(64),
    shape: { filename: 'remittance-north.csv', text: '', headers: [] },
    input: csv([
      ['Payer', 'North'],
      ['Paid on', '05/11/2026'],
      ['Total', '160'],
      ['Invoice No', 'Amount'],
      ['I-1', '100'],
      ['I-2', '60'],
    ]),
  },
  {
    sourceId: 's3',
    digestSha256: 'c'.repeat(64),
    shape: { filename: 'advice-south.csv', text: '', headers: [] },
    input: csv([
      ['Payer', 'South'],
      ['Paid on', '06/11/2026'],
      ['Total', '41'],
    ]),
  },
  { sourceId: 's4', digestSha256: 'd'.repeat(64), shape: { filename: 'holiday-photo.jpg', text: '', headers: [] }, input: { text: '' } },
];

describe('composing an extension (Phase 2.1)', () => {
  it('checks a blueprint: every schema routed and fed, every rule naming fields of the right types', () => {
    assert.deepEqual(checkBlueprint(pattern), []);
    const broken = {
      ...pattern,
      ledger: {
        ...pattern.ledger,
        intake: { ...pattern.ledger.intake, 'pack.remittance': { as: 'received', amount: { field: 'payer' }, date: { field: 'paid_on' } } },
      },
    };
    assert.deepEqual(checkBlueprint(broken), ['ledger.intake.pack.remittance: amount is a text, not money or number']);
    assert.match(checkBlueprint({ ...pattern, routing: {} }).join(), /routing for pack.invoice_register/);
  });

  it('G16: a blueprint may reconcile further relationships, each with its own id and name, never one twice', () => {
    const reference = { schema: 'pack.invoice_register', table: 'invoices', key: 'number', amount: 'amount', party: 'customer' };
    const reported = { schema: 'pack.remittance', table: 'lines', key: 'number', amount: 'amount' };
    const both: Blueprint = {
      ...pattern,
      reconcile: { reference, reported },
      alsoReconcile: [{ id: 'by_amount', name: 'Remitted lines against the register, by amount', reference, reported: { ...reported } }],
    };
    // the same columns of the same two documents twice is one relationship, refused
    assert.match(checkBlueprint(both).join(), /alsoReconcile\[0\] repeats a relationship/);
    // the same two kinds of document on other columns is a second relationship
    const twice: Blueprint = {
      ...pattern,
      schemas: pattern.schemas.map((s) =>
        s.id !== 'pack.invoice_register'
          ? s
          : {
              ...s,
              tables: s.tables.map((t) => ({ ...t, columns: [...t.columns, { name: 'tax', type: 'money' as const, label: 'Tax' }] })),
            },
      ),
      reconcile: { reference, reported },
      alsoReconcile: [{ id: 'tax', name: 'Tax remitted', reference: { ...reference, amount: 'tax' }, reported }],
    };
    assert.deepEqual(checkBlueprint(twice), []);
    assert.deepEqual(
      relationshipsOf(twice).map((r) => [r.id, r.name ?? null, r.spec.reference.amount]),
      [
        [MAIN_RELATIONSHIP, null, 'amount'],
        ['tax', 'Tax remitted', 'tax'],
      ],
    );
    assert.deepEqual(relationshipsOf(pattern), []);
    const problems = (also: unknown, withMain = true) =>
      checkBlueprint({ ...twice, ...(withMain ? {} : { reconcile: undefined }), alsoReconcile: also }).join(' | ');
    assert.match(problems([{ ...twice.alsoReconcile![0]!, id: MAIN_RELATIONSHIP }]), /id is a lower-case identifier other than "main"/);
    assert.match(problems([twice.alsoReconcile![0]!, twice.alsoReconcile![0]!]), /alsoReconcile\[1\]\.id repeats tax/);
    assert.match(problems([{ ...twice.alsoReconcile![0]!, name: ' ' }]), /alsoReconcile\[0\]\.name says what it reconciles/);
    assert.match(
      problems([{ ...twice.alsoReconcile![0]!, reported: { ...reported, amount: 'number' } }]),
      /alsoReconcile\[0\]\.amount|alsoReconcile\[0\]\.reported\.amount is not an amount column/,
    );
    assert.match(problems(twice.alsoReconcile, false), /alsoReconcile adds to reconcile, which is missing/);
    assert.match(problems([]), /a list of one to four relationships/);
  });

  it('routes documents by the blueprint, and leaves alone what it cannot tell', () => {
    assert.equal(routeDocument(docs[1]!.shape, pattern.routing), 'pack.remittance');
    assert.equal(routeDocument(docs[3]!.shape, pattern.routing), undefined);
  });

  it('scores candidates in shadow on a labelled month; the digest pins exactly one design', async () => {
    const labels = {
      matches: [
        { sourceId: 's2', references: ['I-1', 'I-2'] },
        { sourceId: 's3', references: ['I-3'] },
      ],
    };
    const cands = patternCandidates('Please reconcile our receivables every week', [pattern]);
    assert.deepEqual(
      cands.map((c) => c.id),
      ['pack.receivables', 'pack.receivables.tolerance-10'],
    );
    const strict = await shadowScore(cands[0]!, docs, labels, '2026-11-30');
    assert.deepEqual([strict.correct, strict.falseMatches, strict.missed, strict.unrouted], [2, 0, 1, ['s4']]);
    // the loose candidate does not match the South advice either: it quotes no reference, and amounts alone never match
    const loose = await shadowScore(cands[1]!, docs, labels, '2026-11-30');
    assert.equal(loose.falseMatches, 0);
    assert.notEqual(digestOf(cands[0]!), digestOf(cands[1]!));
    assert.equal(
      digestOf({ ...cands[0]!, proven: { at: 'x', documents: 1, correct: 1, missed: 0 } }),
      digestOf(cands[0]!),
      'proof is not content',
    );
    // a wrong label shows up as a false match, and the candidate is out
    const wrong = await shadowScore(
      cands[0]!,
      docs,
      {
        matches: [
          { sourceId: 's2', references: ['I-1'] },
          { sourceId: 's3', references: [] },
        ],
      },
      '2026-11-30',
    );
    assert.equal(wrong.eligible, false);
  });

  it('a model’s candidate is checked like any other, and sees shapes, never values', async () => {
    let brief = '';
    const model = (answer: unknown) => ({
      propose: async (r: { brief: string }) => {
        brief = r.brief;
        return { answer: JSON.stringify(answer), truncated: false };
      },
    });
    const ok = await modelCandidate(
      'reconcile receivables',
      [pattern],
      [{ filename: 'remittance-north.csv', headers: ['Payer', 'Total'] }],
      model({ ...pattern, id: 'pack.receivables.local' }),
    );
    assert.equal(ok.blueprint?.id, 'pack.receivables.local.model');
    assert.ok(brief.includes('remittance-north.csv: Payer | Total') && !brief.includes('160'));
    const bad = await modelCandidate('x', [pattern], [], model({ ...pattern, schemas: [] }));
    assert.equal(bad.blueprint, undefined);
    assert.ok(bad.problems.length > 0);
  });
});
