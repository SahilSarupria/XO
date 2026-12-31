/**
 * E6, V2 — a seeded invoice reconciliation set: a company's invoice register against the credits on its bank statements, two months,
 * two banks in their own layouts. Everything is invented: the customers, every invoice number and amount.
 *
 * The truth is computed from the generated records, never by an arm. What it tests:
 *  - invoices paid in full, paid short (tax withheld at source), paid over, and not paid;
 *  - credits whose reference is no invoice (interest, a refund received, a deposit with no reference);
 *  - debit rows (payments out) on the same statement, with a cheque number where a credit has its reference: not records;
 *  - an opening and a closing balance row;
 *  - an invoice raised in the first month and paid in the second.
 * Reconciled cumulatively: what is true after both months is that every invoice so far is matched against every credit so far.
 */
import { xlsx } from '../broker/xlsx.js';

export type InvoiceCategory = 'matched' | 'lower' | 'higher' | 'missing' | 'unexpected';

export interface InvoiceTruth {
  readonly key: string;
  readonly category: InvoiceCategory;
  /** Minor units: the invoice total (absent for unexpected). */
  readonly ours?: number;
  /** Minor units: the credit (absent for missing). */
  readonly theirs?: number;
}

export interface InvoiceFile {
  readonly filename: string;
  readonly content: Uint8Array;
  readonly role: 'register' | 'statement';
  /** For a simulated person who knows their own documents: which header holds each schema column. */
  readonly columns: Readonly<Record<string, string>>;
}

export interface InvoiceMonth {
  readonly label: string;
  readonly files: readonly InvoiceFile[];
  /** Everything reconciled so far (this month and the ones before). */
  readonly truth: readonly InvoiceTruth[];
}

export interface InvoiceAnswer {
  readonly key: string;
  readonly category: InvoiceCategory;
  readonly ours?: number;
  readonly theirs?: number;
}

const CUSTOMERS = [
  'Kestrel Foods',
  'Lumen Retail',
  'Marlow Textiles',
  'Nimbus Clinics',
  'Orchard Hotels',
  'Pioneer Motors',
  'Quarry Cement',
  'Riverside Schools',
];
const REGISTER_HEADER = ['Invoice No', 'Bill To', 'Invoice Date', 'Due Date', 'Taxable Value', 'GST', 'Invoice Total'];
export const REGISTER_COLUMNS = {
  invoice_number: 'Invoice No',
  customer: 'Bill To',
  amount: 'Invoice Total',
  invoice_date: 'Invoice Date',
  due_date: 'Due Date',
};
const BANKS = [
  {
    name: 'Harbour Bank',
    header: ['Txn Date', 'Narration', 'Ref No', 'Debit', 'Credit', 'Balance'],
    columns: { reference: 'Ref No', amount: 'Credit', date: 'Txn Date', narration: 'Narration' },
  },
  {
    name: 'Inland Bank',
    header: ['Value Date', 'Particulars', 'Cheque/Ref No', 'Withdrawal', 'Deposit', 'Balance'],
    columns: { reference: 'Cheque/Ref No', amount: 'Deposit', date: 'Value Date', narration: 'Particulars' },
  },
] as const;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rupees = (minor: number) => Math.round(minor) / 100;

export interface InvoiceBenchOptions {
  readonly seed?: number;
  readonly invoicesPerMonth?: number;
}

interface Credit {
  readonly bank: number;
  readonly key: string;
  readonly amount: number;
  readonly customer?: string;
  readonly date: string;
}

/** Two months of invoices and bank statements, with the cumulative truth after each. */
export function generateInvoiceBench(o: InvoiceBenchOptions = {}): InvoiceMonth[] {
  const r = rng(o.seed ?? 4242);
  const per = o.invoicesPerMonth ?? 24;
  const months: InvoiceMonth[] = [];
  const invoices = new Map<string, { customer: string; total: number }>();
  const credits = new Map<string, number>();
  let carried: Credit[] = [];
  const balance = [5_000_000_00, 2_000_000_00];
  for (const [m, label] of ['April', 'May'].entries()) {
    const registerRows: (string | number)[][] = [];
    const paid: Credit[] = [...carried];
    carried = [];
    for (let k = 0; k < per; k++) {
      const key = `NW/${26 + m}-${27 + m}/${String(101 + m * 100 + k).padStart(4, '0')}`;
      const customer = CUSTOMERS[Math.floor(r() * CUSTOMERS.length)]!;
      const taxable = Math.round((20_000 + r() * 480_000) * 100);
      const gst = Math.round(taxable * 0.18);
      const total = taxable + gst;
      const day = String(1 + (k % 27)).padStart(2, '0');
      const month = String(4 + m).padStart(2, '0');
      registerRows.push([
        key,
        customer,
        `2026-${month}-${day}`,
        `2026-${String(5 + m).padStart(2, '0')}-${day}`,
        rupees(taxable),
        rupees(gst),
        rupees(total),
      ]);
      invoices.set(key, { customer, total });
      const roll = r();
      const bank = r() < 0.5 ? 0 : 1;
      const date = `2026-${month}-${String(Math.min(28, 2 + k)).padStart(2, '0')}`;
      if (roll < 0.55) paid.push({ bank, key, amount: total, customer, date });
      else if (roll < 0.7)
        paid.push({ bank, key, amount: total - Math.round(taxable * 0.02), customer, date }); // tax withheld at source
      else if (roll < 0.76) paid.push({ bank, key, amount: total + Math.max(100, Math.round(total * 0.01)), customer, date });
      else if (roll < 0.84 && m === 0) carried.push({ bank, key, amount: total, customer, date: '2026-05-06' }); // paid next month
      // else: not paid
    }
    // credits that are no invoice
    paid.push({ bank: 0, key: `INT/${2604 + m}`, amount: Math.round((800 + r() * 2000) * 100), date: `2026-0${4 + m}-28` });
    paid.push({ bank: 1, key: `RFD-${7000 + m}`, amount: Math.round((3000 + r() * 9000) * 100), date: `2026-0${4 + m}-15` });
    for (const c of paid) credits.set(c.key, (credits.get(c.key) ?? 0) + c.amount);
    const files: InvoiceFile[] = [
      {
        filename: `Invoice_Register_${label}_2026.xlsx`,
        content: xlsx('Invoices', [['Sales Invoice Register'], [`For ${label} 2026`], [...REGISTER_HEADER], ...registerRows]),
        role: 'register',
        columns: REGISTER_COLUMNS,
      },
    ];
    for (const [b, bank] of BANKS.entries()) {
      const rows: (string | number)[][] = [[`${bank.name} — current account statement`], [`Period: ${label} 2026`], [...bank.header]];
      const first = `2026-0${4 + m}-01`;
      rows.push([first, 'Opening balance', '', '', '', rupees(balance[b]!)]);
      const lines = paid.filter((c) => c.bank === b).sort((x, y) => x.date.localeCompare(y.date) || x.key.localeCompare(y.key));
      let debitNo = 0;
      for (const c of lines) {
        balance[b] = balance[b]! + c.amount;
        rows.push([
          c.date,
          c.customer !== undefined
            ? `NEFT CR ${c.customer.toUpperCase()}`
            : c.key.startsWith('INT')
              ? 'INTEREST CREDIT'
              : 'REFUND RECEIVED',
          c.key,
          '',
          rupees(c.amount),
          rupees(balance[b]!),
        ]);
        if (r() < 0.4) {
          const out = Math.round((5000 + r() * 60_000) * 100);
          balance[b] = balance[b]! - out;
          rows.push([c.date, 'CHQ PAID TO VENDOR', `CHQ${String(4500 + debitNo++ + m * 50)}`, rupees(out), '', rupees(balance[b]!)]);
        }
      }
      rows.push([`2026-0${4 + m}-30`, 'Closing balance', '', '', '', rupees(balance[b]!)]);
      files.push({
        filename: `${bank.name.replace(/ /g, '_')}_Statement_${label}_2026.xlsx`,
        content: xlsx('Statement', rows),
        role: 'statement',
        columns: bank.columns,
      });
    }
    const truth: InvoiceTruth[] = [];
    for (const [key, inv] of invoices) {
      const got = credits.get(key);
      truth.push(
        got === undefined
          ? { key, category: 'missing', ours: inv.total }
          : { key, category: got === inv.total ? 'matched' : got < inv.total ? 'lower' : 'higher', ours: inv.total, theirs: got },
      );
    }
    for (const [key, amount] of credits) if (!invoices.has(key)) truth.push({ key, category: 'unexpected', theirs: amount });
    months.push({ label, files, truth });
  }
  return months;
}

export interface InvoiceScore {
  readonly correct: number;
  readonly total: number;
  /** Records claimed with the wrong category or amounts, or claimed for a key the truth does not have. */
  readonly wrongClaims: number;
  readonly exact: boolean;
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function scoreInvoices(truth: readonly InvoiceTruth[], answer: readonly InvoiceAnswer[]): InvoiceScore {
  const got = new Map(answer.map((a) => [norm(a.key), a]));
  let correct = 0;
  let wrong = 0;
  for (const t of truth) {
    const a = got.get(norm(t.key));
    got.delete(norm(t.key));
    if (a === undefined) continue;
    const amounts = t.category === 'lower' || t.category === 'higher' ? a.ours === t.ours && a.theirs === t.theirs : true;
    if (a.category === t.category && amounts) correct++;
    else wrong++;
  }
  wrong += got.size;
  return { correct, total: truth.length, wrongClaims: wrong, exact: correct === truth.length && wrong === 0 };
}

/** The truth as an answer: scored, it must be exact (the scorer's own check). */
export const truthAsInvoiceAnswer = (truth: readonly InvoiceTruth[]): InvoiceAnswer[] => truth.map((t) => ({ ...t }));
