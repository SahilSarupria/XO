/**
 * Phase 3.2 — a made-up insurance broker, for dress rehearsals and the dummy experiment. Everything is invented: the broker, the
 * insurers, the insured and every number. Its shape follows the pilot (docs/pilot/AASTHA_BROKERAGE_RECONCILIATION.md):
 *
 * - three mailboxes on three kinds of provider: a free webmail that offers POP3 only, the company's own domain (IMAP) and a
 *   Hotmail-like address read through Microsoft Graph;
 * - each insurer emails a payment advice on the 2nd of the month: the amount, the date and the bank reference, no policies;
 * - every brokerage statement is downloaded by hand from the insurer's portal into one folder, a few days later;
 * - the broker's own policy register, uploaded.
 *
 * The data is built relative to `today`, two payment months back, so a rehearsal always runs on the present.
 */
import { xlsx } from './xlsx.js';

export interface MadeUpMail {
  readonly mailbox: 'webmail' | 'company' | 'hotmail';
  readonly raw: string;
  readonly receivedAt: string;
  readonly subject: string;
  /** What a payment advice says, and what the payment pays, by construction (for labelled evaluation). */
  readonly truth?: {
    readonly insurer: string;
    readonly amount: number;
    readonly paymentDate: string;
    readonly utr: string;
    readonly pays: readonly string[];
  };
}
export interface MadeUpStatement {
  readonly filename: string;
  /** An .xlsx workbook, as the insurer's portal exports it. */
  readonly content: Uint8Array;
  readonly downloadedAt: string;
  readonly insurer: string;
  readonly month: 'A' | 'B';
  readonly policies: readonly string[];
  /** What the statement says, by construction (for labelled evaluation). */
  readonly truth?: {
    readonly insurer: string;
    readonly statementNumber: string;
    readonly paymentDate: string;
    readonly utr: string;
    readonly gross: number;
    readonly tds: number;
    readonly net: number;
    readonly lines: readonly { readonly policy: string; readonly withGst: number }[];
  };
}
export interface MadeUpBroker {
  readonly broker: string;
  readonly addresses: { readonly webmail: string; readonly company: string; readonly hotmail: string };
  readonly insurers: readonly { readonly name: string; readonly mailbox: MadeUpMail['mailbox']; readonly contact: string }[];
  readonly register: string;
  /** The register's policies, by construction. */
  readonly policies: readonly { readonly number: string; readonly insurer: string; readonly withGst: number; readonly issued: string }[];
  readonly mail: readonly MadeUpMail[];
  readonly statements: readonly MadeUpStatement[];
  /** Policies left unpaid, and the one paid short, as the ledger should find them. */
  readonly unpaid: readonly string[];
  readonly shortPaid: string;
  /** A statement someone retyped, whose lines do not add up to its total: it must wait for a person, never reach the ledger. */
  readonly badStatement: MadeUpStatement;
  readonly months: { readonly A: string; readonly B: string };
}

const INSURERS = [
  { name: 'Bharat Shield General Insurance', code: 'BSG', mailbox: 'webmail' as const, domain: 'bharatshield.example' },
  { name: 'Kaveri Assurance', code: 'KAV', mailbox: 'webmail' as const, domain: 'kaveri-assurance.example' },
  { name: 'Northstar General Insurance', code: 'NSG', mailbox: 'company' as const, domain: 'northstar-gi.example' },
  { name: 'Lotus Health Insurance', code: 'LHI', mailbox: 'company' as const, domain: 'lotushealth.example' },
  { name: 'Deccan Mutual General Insurance', code: 'DMG', mailbox: 'hotmail' as const, domain: 'deccanmutual.example' },
];
const INSURED = ['Mehta Textiles', 'R. Iyer', 'Sunrise Hospital', 'K. Banerjee', 'Gupta Logistics', 'A. Kulkarni'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const r2 = (n: number) => Math.round(n * 100) / 100;
const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
const day = (y: number, m: number, d: number, h = 9) => new Date(Date.UTC(y, m, d, h, 0, 0));

/**
 * `latePayer`: one insurer pays last month late (on the 20th, after the policies fell due), and its statement is downloaded three
 * days after that, as a real month has. The dress rehearsal leaves it off; the dummy shadow run turns it on.
 */
export function madeUpBroker(today = new Date(), options: { readonly latePayer?: boolean } = {}): MadeUpBroker {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  // A: two months back (paid then for policies issued the month before); B: last month
  const A = new Date(Date.UTC(y, m - 2, 1));
  const B = new Date(Date.UTC(y, m - 1, 1));
  const issuedA = new Date(Date.UTC(y, m - 3, 10));
  const issuedB = new Date(Date.UTC(y, m - 2, 10));
  const label = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const addresses = {
    webmail: 'sahyog.accounts@webmail.example',
    company: 'accounts@sahyog-brokers.example',
    hotmail: 'sahyog.brokers@hotmail.example',
  };
  const allPolicies: { number: string; insurer: string; withGst: number; issued: string }[] = [];
  const registerRows: string[] = ['Policy No,Insurer,Insured,Net Premium,Brokerage %,Brokerage incl GST,Issue Date'];
  const mail: MadeUpMail[] = [];
  const statements: MadeUpStatement[] = [];
  const unpaid: string[] = [];
  let shortPaid = '';
  INSURERS.forEach((ins, i) => {
    const policies = [0, 1, 2, 3, 4, 5].map((k) => {
      const premium = 40_000 + i * 7_500 + k * 12_250;
      const rate = [10, 12.5, 15][(i + k) % 3]!;
      const brokerage = r2((premium * rate) / 100);
      return {
        number: `${ins.code}/${k < 3 ? issuedA.getUTCFullYear() : issuedB.getUTCFullYear()}/${String(1000 + i * 10 + k)}`,
        insured: INSURED[(i + k) % INSURED.length]!,
        premium,
        rate,
        brokerage,
        withGst: r2(brokerage * 1.18),
        issued: k < 3 ? issuedA : issuedB,
      };
    });
    for (const p of policies)
      allPolicies.push({ number: p.number, insurer: ins.name, withGst: p.withGst, issued: p.issued.toISOString().slice(0, 10) });
    for (const p of policies)
      registerRows.push(`${p.number},${ins.name},${p.insured},${p.premium},${p.rate},"${inr(p.withGst)}",${dmy(p.issued)}`);
    for (const [month, start, paidSet] of [
      ['A', A, policies.slice(0, 3)],
      ['B', B, policies.slice(3, 5)], // the sixth policy is left unpaid
    ] as const) {
      const lines = paidSet.map((p) => {
        // one insurer pays one policy short in month B
        const short = month === 'B' && i === 1 && p === paidSet[0];
        if (short) shortPaid = p.number;
        const brokerage = short ? r2(p.brokerage * 0.6) : p.brokerage;
        return { p, brokerage, withGst: r2(brokerage * 1.18) };
      });
      const gross = r2(lines.reduce((s, l) => s + l.withGst, 0));
      const tds = r2(lines.reduce((s, l) => s + l.brokerage, 0) * 0.1);
      const net = r2(gross - tds);
      const late = options.latePayer === true && month === 'B' && i === 3;
      const paidOn = day(start.getUTCFullYear(), start.getUTCMonth(), late ? 20 : 2, 9);
      const utr = `UTR${ins.code}${start.getUTCFullYear()}${String(start.getUTCMonth() + 1).padStart(2, '0')}${String(4000 + i)}`;
      const subject = `Payment advice - brokerage ${label(start)} - ${ins.name}`;
      const contact = `payments@${ins.domain}`;
      const to = addresses[ins.mailbox];
      const body = [
        'Dear Sir/Madam,',
        '',
        `We have credited your account towards brokerage for ${label(start)}.`,
        '',
        `Insurer: ${ins.name}`,
        `Amount credited: Rs. ${inr(net)}`,
        `Payment date: ${dmy(paidOn)}`,
        `UTR No: ${utr}`,
        '',
        'The policy-wise statement is available on our intermediary portal.',
        '',
        'Regards,',
        `Accounts, ${ins.name}`,
      ].join('\r\n');
      mail.push({
        mailbox: ins.mailbox,
        subject,
        receivedAt: paidOn.toISOString(),
        truth: { insurer: ins.name, amount: net, paymentDate: paidOn.toISOString().slice(0, 10), utr, pays: paidSet.map((p) => p.number) },
        raw:
          `From: ${ins.name} Accounts <${contact}>\r\nTo: ${to}\r\nSubject: ${subject}\r\nDate: ${paidOn.toUTCString()}\r\n` +
          `Message-ID: <advice-${ins.code}-${month}@${ins.domain}>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`,
      });
      // the statement is downloaded by hand, three or four days later
      const downloadedAt = day(start.getUTCFullYear(), start.getUTCMonth(), late ? 23 : 5 + (i % 2), 18);
      statements.push({
        filename: `${ins.name} Brokerage Statement ${label(start)}.xlsx`,
        insurer: ins.name,
        month,
        downloadedAt: downloadedAt.toISOString(),
        policies: paidSet.map((p) => p.number),
        truth: {
          insurer: ins.name,
          statementNumber: `BS-${ins.code}-${start.getUTCFullYear()}${String(start.getUTCMonth() + 1).padStart(2, '0')}`,
          paymentDate: paidOn.toISOString().slice(0, 10),
          utr,
          gross,
          tds,
          net,
          lines: lines.map((l) => ({ policy: l.p.number, withGst: l.withGst })),
        },
        content: xlsx('Statement', [
          ['Insurer', ins.name],
          ['Statement No', `BS-${ins.code}-${start.getUTCFullYear()}${String(start.getUTCMonth() + 1).padStart(2, '0')}`],
          ['Payment Date', dmy(paidOn)],
          ['UTR No', utr],
          ['Total Brokerage', gross],
          ['TDS', tds],
          ['Net Amount Paid', net],
          [],
          ['Policy No', 'Insured', 'Brokerage incl GST'],
          ...lines.map((l) => [l.p.number, l.p.insured, l.withGst]),
        ]),
      });
    }
    unpaid.push(policies[5]!.number);
  });
  const bad = statements[0]!;
  const { truth: _badTruth, ...badRest } = bad;
  const badStatement: MadeUpStatement = {
    ...badRest,
    filename: `${bad.insurer} Brokerage Statement retyped.xlsx`,
    content: xlsx('Statement', [
      ['Insurer', bad.insurer],
      ['Statement No', 'BS-RETYPED-1'],
      ['Payment Date', '02/01/2026'],
      ['UTR No', 'UTRRETYPED0001'],
      ['Total Brokerage', 99999],
      ['TDS', 0],
      ['Net Amount Paid', 99999],
      [],
      ['Policy No', 'Insured', 'Brokerage incl GST'],
      [bad.policies[0]!, 'Mehta Textiles', 1180],
    ]),
  };
  return {
    broker: 'Sahyog Insurance Brokers Pvt. Ltd. (made up)',
    badStatement,
    addresses,
    insurers: INSURERS.map((i) => ({ name: i.name, mailbox: i.mailbox, contact: `payments@${i.domain}` })),
    register: `${registerRows.join('\n')}\n`,
    policies: allPolicies,
    mail,
    statements,
    unpaid,
    shortPaid,
    months: { A: label(A), B: label(B) },
  };
}
