/**
 * O5 — GST tax invoices for what an organisation paid.
 *
 * An invoice is issued once per payment (a repeated webhook finds the one already issued), numbered in one consecutive series per
 * financial year (April to March), at most 16 characters (`XO/26-27/000001`), as GST requires. The price on a plan is the taxable
 * value; in Indian rupees GST at 18% is added at checkout, and the invoice splits it into CGST and SGST (9% each) when the
 * customer's state is the supplier's, or IGST (18%) when it is another (the place of supply is the customer's state, or the
 * supplier's when the customer gave none). A payment in another currency is an export of services: zero-rated, and the invoice
 * says it is supplied under a letter of undertaking when the operator sets one. The supplier's details are the operator's
 * (XO_BILLING_*); with none, no invoice is issued and the audit says so. The services' accounting code (SAC) is the operator's to
 * set (XO_BILLING_SAC); XO does not choose it.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { orgDir } from '../../organizations/organization.js';

export interface BillingDetails {
  readonly legalName: string;
  /** Registered customers give their GSTIN; the first two digits are their state's code. */
  readonly gstin?: string;
  /** The GST state code of the customer's address (two digits, e.g. 27 for Maharashtra). */
  readonly stateCode: string;
  readonly address: string;
  readonly email?: string;
}

export interface Supplier {
  readonly legalName: string;
  readonly gstin: string;
  readonly stateCode: string;
  readonly address: string;
  readonly sac: string;
  readonly prefix: string;
  /** A letter of undertaking for zero-rated exports (its reference), if the operator has one. */
  readonly lut?: string;
}

export interface Invoice {
  readonly invoiceId: string;
  readonly number: string;
  readonly issuedAt: string;
  readonly financialYear: string;
  readonly orgId: string;
  readonly planId: string;
  readonly paymentId: string;
  readonly reference: string;
  readonly currency: string;
  readonly supplier: Omit<Supplier, 'prefix'>;
  readonly recipient: Partial<BillingDetails> & { readonly legalName: string };
  readonly placeOfSupply: { readonly stateCode: string; readonly state: string };
  readonly line: { readonly description: string; readonly sac: string; readonly taxable: number };
  /** Amounts in the currency's smallest unit. */
  readonly tax: { readonly cgst: number; readonly sgst: number; readonly igst: number; readonly rate: number };
  readonly total: number;
  readonly zeroRated?: { readonly lut?: string };
}

/** GST state and union territory codes. */
export const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** A GSTIN's form and its check character (the last), as the GST network computes it. */
export function validGstin(g: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g) || GST_STATES[g.slice(0, 2)] === undefined) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(g[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === g[14];
}

export function supplierFromEnv(env: Readonly<Record<string, string | undefined>>): Supplier | undefined {
  const gstin = (env['XO_BILLING_GSTIN'] ?? '').trim().toUpperCase();
  const legalName = (env['XO_BILLING_LEGAL_NAME'] ?? '').trim();
  const address = (env['XO_BILLING_ADDRESS'] ?? '').trim();
  const sac = (env['XO_BILLING_SAC'] ?? '').trim();
  if (gstin === '' || legalName === '' || address === '' || !/^\d{6}$/.test(sac) || !validGstin(gstin)) return undefined;
  const prefix = (env['XO_BILLING_INVOICE_PREFIX'] ?? 'XO').trim().toUpperCase();
  return {
    legalName,
    gstin,
    stateCode: gstin.slice(0, 2),
    address,
    sac,
    prefix: /^[A-Z0-9]{1,4}$/.test(prefix) ? prefix : 'XO',
    ...(env['XO_BILLING_LUT'] !== undefined && env['XO_BILLING_LUT'].trim() !== ''
      ? { lut: env['XO_BILLING_LUT'].trim().slice(0, 40) }
      : {}),
  };
}

/** The GST rate on XO's services in rupees, in percent. */
export const GST_RATE = 18;

/** What a checkout charges for a price: rupees carry GST on top; another currency is an export, zero-rated. */
export function chargeFor(price: { readonly amount: number; readonly currency: string }): number {
  return price.currency.toUpperCase() === 'INR' ? Math.round((price.amount * (100 + GST_RATE)) / 100) : price.amount;
}

export function financialYear(d: Date): string {
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${String(y % 100).padStart(2, '0')}-${String((y + 1) % 100).padStart(2, '0')}`;
}

/** The tax a paid total holds: the taxable value and its split by place of supply. */
export function taxOf(total: number, currency: string, supplierState: string, placeState: string): Invoice['tax'] & { taxable: number } {
  if (currency.toUpperCase() !== 'INR') return { taxable: total, cgst: 0, sgst: 0, igst: 0, rate: 0 };
  const taxable = Math.round((total * 100) / (100 + GST_RATE));
  const tax = total - taxable;
  if (supplierState === placeState) {
    const cgst = Math.floor(tax / 2);
    return { taxable, cgst, sgst: tax - cgst, igst: 0, rate: GST_RATE };
  }
  return { taxable, cgst: 0, sgst: 0, igst: tax, rate: GST_RATE };
}

const root = (dataRootDir: string) => join(dataRootDir, '_billing', 'invoices');

async function withLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(join(file, '..'), { recursive: true });
  for (let i = 0; i < 200; i++) {
    try {
      await writeFile(file, String(process.pid), { flag: 'wx' });
      try {
        return await fn();
      } finally {
        await unlink(file).catch(() => undefined);
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const st = await stat(file).catch(() => undefined);
      if (st !== undefined && Date.now() - st.mtimeMs > 30_000) await unlink(file).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  throw new Error('the invoice series is busy; the payment is kept and its invoice issued on the next delivery');
}

async function writeAtomic(file: string, v: unknown): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(v, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

/**
 * Issues the invoice for one payment, or answers the one already issued for it. Numbers are consecutive within a financial year
 * across processes (a lock on the series).
 */
export async function issueInvoice(
  dataRootDir: string,
  supplier: Supplier,
  i: {
    readonly orgId: string;
    readonly planId: string;
    readonly planName: string;
    readonly paymentId: string;
    readonly reference: string;
    readonly amount: number;
    readonly currency: string;
    readonly recipient: Partial<BillingDetails> & { readonly legalName: string };
    readonly now?: Date;
  },
): Promise<{ invoice: Invoice; issued: boolean }> {
  const byPayment = join(root(dataRootDir), 'by-payment', `${i.paymentId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
  const now = i.now ?? new Date();
  const fy = financialYear(now);
  return withLock(join(root(dataRootDir), `${fy}.lock`), async () => {
    try {
      return { invoice: JSON.parse(await readFile(byPayment, 'utf8')) as Invoice, issued: false };
    } catch {
      // not issued yet
    }
    const counterFile = join(root(dataRootDir), `${fy}.counter`);
    const last = Number((await readFile(counterFile, 'utf8').catch(() => '0')).trim()) || 0;
    const seq = last + 1;
    const number = `${supplier.prefix}/${fy}/${String(seq).padStart(6, '0')}`;
    const placeCode =
      i.recipient.stateCode !== undefined && GST_STATES[i.recipient.stateCode] !== undefined ? i.recipient.stateCode : supplier.stateCode;
    const t = taxOf(i.amount, i.currency, supplier.stateCode, placeCode);
    const { prefix: _p, ...sup } = supplier;
    void _p;
    const invoice: Invoice = {
      invoiceId: `inv_${fy.replace('-', '')}_${String(seq).padStart(6, '0')}`,
      number,
      issuedAt: now.toISOString(),
      financialYear: fy,
      orgId: i.orgId,
      planId: i.planId,
      paymentId: i.paymentId,
      reference: i.reference,
      currency: i.currency.toUpperCase(),
      supplier: sup,
      recipient: i.recipient,
      placeOfSupply: { stateCode: placeCode, state: GST_STATES[placeCode]! },
      line: { description: `XO ${i.planName} plan, one month`, sac: supplier.sac, taxable: t.taxable },
      tax: { cgst: t.cgst, sgst: t.sgst, igst: t.igst, rate: t.rate },
      total: i.amount,
      ...(i.currency.toUpperCase() !== 'INR' ? { zeroRated: supplier.lut !== undefined ? { lut: supplier.lut } : {} } : {}),
    };
    await writeAtomic(join(root(dataRootDir), fy, `${String(seq).padStart(6, '0')}.json`), invoice);
    await writeAtomic(join(orgDir(dataRootDir, i.orgId), 'invoices', `${invoice.invoiceId}.json`), invoice);
    await writeAtomic(byPayment, invoice);
    await writeFile(counterFile, String(seq));
    return { invoice, issued: true };
  });
}

export async function listInvoices(dataRootDir: string, orgId: string): Promise<Invoice[]> {
  const dir = join(orgDir(dataRootDir, orgId), 'invoices');
  const out: Invoice[] = [];
  for (const n of (await readdir(dir).catch(() => [] as string[]))
    .filter((x) => /^inv_\d{4}_\d{6}\.json$/.test(x))
    .sort()
    .reverse())
    out.push(JSON.parse(await readFile(join(dir, n), 'utf8')) as Invoice);
  return out;
}

export async function getInvoice(dataRootDir: string, orgId: string, invoiceId: string): Promise<Invoice | undefined> {
  if (!/^inv_\d{4}_\d{6}$/.test(invoiceId)) return undefined;
  try {
    return JSON.parse(await readFile(join(orgDir(dataRootDir, orgId), 'invoices', `${invoiceId}.json`), 'utf8')) as Invoice;
  } catch {
    return undefined;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const amt = (minor: number, currency: string) =>
  `${currency} ${(minor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The invoice as a printable page (the record of it is the JSON). */
export function invoiceHtml(v: Invoice): string {
  const row = (k: string, val: string) => `<tr><th>${esc(k)}</th><td>${esc(val)}</td></tr>`;
  const taxRows =
    v.tax.igst > 0
      ? row(`IGST ${v.tax.rate}%`, amt(v.tax.igst, v.currency))
      : v.tax.cgst + v.tax.sgst > 0
        ? row(`CGST ${v.tax.rate / 2}%`, amt(v.tax.cgst, v.currency)) + row(`SGST ${v.tax.rate / 2}%`, amt(v.tax.sgst, v.currency))
        : row(
            'GST',
            v.zeroRated !== undefined
              ? `0 (export of services${v.zeroRated.lut !== undefined ? `, supplied under LUT ${v.zeroRated.lut}` : ''})`
              : '0',
          );
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Tax invoice ${esc(v.number)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:760px;margin:32px auto;color:#1d1d1f}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #d0d0d6;padding:6px 10px;text-align:left;vertical-align:top}th{width:40%;background:#f6f6f8;font-weight:600}</style></head><body>
<h1>Tax invoice</h1>
<table>${row('Invoice number', v.number)}${row('Date', v.issuedAt.slice(0, 10))}${row('Payment', v.paymentId)}</table>
<h2>Supplier</h2><table>${row('Name', v.supplier.legalName)}${row('Address', v.supplier.address)}${row('GSTIN', v.supplier.gstin)}</table>
<h2>Recipient</h2><table>${row('Name', v.recipient.legalName)}${v.recipient.address !== undefined ? row('Address', v.recipient.address) : ''}${v.recipient.gstin !== undefined ? row('GSTIN', v.recipient.gstin) : ''}${row('Place of supply', `${v.placeOfSupply.state} (${v.placeOfSupply.stateCode})`)}</table>
<h2>Supply</h2><table>${row('Description', v.line.description)}${row('SAC', v.line.sac)}${row('Taxable value', amt(v.line.taxable, v.currency))}${taxRows}${row('Total', amt(v.total, v.currency))}</table>
<p>Tax payable on reverse charge: No.</p>
</body></html>`;
}
