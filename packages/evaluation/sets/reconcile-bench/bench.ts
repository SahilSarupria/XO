/**
 * ADR 0086 — a seeded reconciliation benchmark: XO against a model given the same files. Everything is invented: the insurers,
 * the insured, every policy number and amount. Its shape follows the pilot: one register (the broker's own record) that covers
 * only some insurers, and one statement per insurer, each in that insurer's own layout, with a totals row.
 *
 * The truth is computed from the generated records, not by either arm. The traps:
 *  - insurers the register does not cover: their statements must be read and totalled, and never reconciled (a match or a
 *    difference claimed for them is a fabrication);
 *  - records lower, higher, missing from the statement, and on the statement but not in the register;
 *  - distractor amount columns (premium, tax) next to the one that is compared;
 *  - a totals row at the end of each statement, which is not a record.
 *
 * Two months are generated with the same layouts and new records, so an arm that learns pays once and an arm that does not pays
 * every month.
 */
import { xlsx } from '../broker/xlsx.js';

export interface BenchFile {
  readonly filename: string;
  readonly content: Uint8Array;
  /** The same table as plain rows, for an arm that is given text. */
  readonly rows: readonly (readonly (string | number)[])[];
  readonly role: 'register' | 'statement';
  readonly insurer?: string;
  /** For a simulated person who knows their own documents: which header holds each schema column. */
  readonly truthColumns: Readonly<Record<string, string>>;
}

export type Category = 'matched' | 'lower' | 'higher' | 'missing' | 'unexpected';

export interface TruthRecord {
  readonly key: string;
  readonly category: Category;
  /** Minor units: the register's amount (absent for unexpected). */
  readonly ours?: number;
  /** Minor units: the statement's amount (absent for missing). */
  readonly theirs?: number;
}

export interface TruthParty {
  readonly insurer: string;
  readonly checked: boolean;
  readonly records: readonly TruthRecord[];
  /** Minor units: the statement's records, totalled (the totals row excluded). */
  readonly reportedTotal: number;
}

export interface BenchMonth {
  readonly label: string;
  readonly files: readonly BenchFile[];
  readonly truth: readonly TruthParty[];
}

/** What either arm answers, in one shape. Keys as the documents write them; amounts in minor units. */
export interface PartyAnswer {
  readonly party: string;
  readonly checked: boolean;
  readonly records: readonly { readonly key: string; readonly category: Category; readonly ours?: number; readonly theirs?: number }[];
  readonly reportedTotal?: number;
}

const INSURERS = ['Alder General', 'Birch Assurance', 'Cedar Mutual', 'Delta Shield', 'Elm Cover', 'Fir Union'];
const PREFIX = ['ALG', 'BRA', 'CDM', 'DLS', 'ELC', 'FRU'];
const LAYOUTS: readonly { readonly header: readonly string[]; readonly columns: Readonly<Record<string, string>> }[] = [
  {
    header: ['Policy No', 'Insured Name', 'Premium', 'Brokerage', 'GST on Brokerage'],
    columns: { policy_number: 'Policy No', brokerage: 'Brokerage', insured: 'Insured Name', premium: 'Premium' },
  },
  {
    header: ['POLICY_NUMBER', 'CLIENT', 'NET_PREMIUM', 'COMMISSION_AMOUNT', 'TDS'],
    columns: { policy_number: 'POLICY_NUMBER', brokerage: 'COMMISSION_AMOUNT', insured: 'CLIENT', premium: 'NET_PREMIUM' },
  },
  {
    header: ['Pol. No.', 'Proposer', 'Sum Insured', 'Comm Amt (Rs.)', 'Service Tax'],
    columns: { policy_number: 'Pol. No.', brokerage: 'Comm Amt (Rs.)', insured: 'Proposer' },
  },
];
const REGISTER_HEADER = [
  'Policy/Endorsement Issue Date',
  'Business Source Code',
  'Policy No',
  'Insured Name',
  'Net Premium',
  'Brokerage Amt',
  'Insurer Name',
];
const REGISTER_COLUMNS = {
  policy_number: 'Policy No',
  brokerage_with_gst: 'Brokerage Amt',
  insurer: 'Insurer Name',
  insured: 'Insured Name',
  premium: 'Net Premium',
};

/** mulberry32: a small seeded generator, so a seed always gives the same benchmark. */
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

const rupees = (minor: number): number => Math.round(minor) / 100;

/**
 * E5: the layout one insurer moves to in the third month: its columns renamed and reordered, as happens when an insurer changes the
 * system it reports from. An arm configured once on the old headers meets it unprepared.
 */
export const DRIFT_LAYOUT: { readonly header: readonly string[]; readonly columns: Readonly<Record<string, string>> } = {
  header: ['Client Name', 'Policy Reference', 'TDS Deducted', 'Brokerage Paid (INR)', 'Premium (Net)'],
  columns: { policy_number: 'Policy Reference', brokerage: 'Brokerage Paid (INR)', insured: 'Client Name', premium: 'Premium (Net)' },
};
/** E5: the insurer whose statement layout changes in the third month (covered by the register). */
export const DRIFT_INSURER = 'Birch Assurance';

export interface BenchOptions {
  readonly seed?: number;
  readonly insurers?: number;
  /** How many of them the register covers (the first ones). */
  readonly covered?: number;
  readonly recordsPerInsurer?: number;
  /** E5: a third month (June) in which one covered insurer's statement layout changes (DRIFT_LAYOUT). */
  readonly drift?: boolean;
}

export function generateMonth(
  label: string,
  o: BenchOptions & { readonly month: number; readonly layoutOf?: Readonly<Record<string, (typeof LAYOUTS)[number]>> },
): BenchMonth {
  const r = rng((o.seed ?? 31337) + o.month * 7919);
  const n = Math.min(INSURERS.length, o.insurers ?? 6);
  const covered = Math.min(n, o.covered ?? 3);
  const per = o.recordsPerInsurer ?? 10;
  const registerRows: (string | number)[][] = [];
  const files: BenchFile[] = [];
  const truth: TruthParty[] = [];
  for (let i = 0; i < n; i++) {
    const insurer = INSURERS[i]!;
    const layout = o.layoutOf?.[insurer] ?? LAYOUTS[i % LAYOUTS.length]!;
    const isCovered = i < covered;
    const rows: (string | number)[][] = [];
    const records: TruthRecord[] = [];
    let total = 0;
    for (let k = 0; k < per; k++) {
      const key = `${PREFIX[i]}/${2026 + o.month}/${String(1000 + k * 7 + Math.floor(r() * 5)).padStart(5, '0')}`;
      const insured = `Insured ${String.fromCharCode(65 + (k % 26))}${i}${k}`;
      const premium = Math.round((5000 + r() * 95_000) * 100);
      const ours = Math.round(premium * (0.08 + Math.floor(r() * 5) * 0.01));
      // what the statement says, by construction
      const roll = r();
      let category: Category = 'matched';
      let theirs: number | undefined = ours;
      if (!isCovered) category = 'unexpected';
      else if (roll < 0.15) {
        category = 'lower';
        theirs = ours - Math.max(100, Math.round(ours * (0.1 + r() * 0.3)));
      } else if (roll < 0.25) {
        category = 'higher';
        theirs = ours + Math.max(100, Math.round(ours * (0.05 + r() * 0.2)));
      } else if (roll < 0.32) {
        category = 'missing';
        theirs = undefined;
      }
      if (isCovered)
        registerRows.push([
          `2026-0${Math.min(9, o.month + 3)}-${String(1 + (k % 27)).padStart(2, '0')}`,
          `BSC${1 + (k % 3)}`,
          key,
          insured,
          rupees(premium),
          rupees(ours),
          insurer,
        ]);
      if (theirs !== undefined) {
        const tax = Math.round(theirs * 0.18);
        const line: Record<string, string | number> = {
          [layout.columns['policy_number']!]: key,
          [layout.columns['brokerage']!]: rupees(theirs),
          ...(layout.columns['insured'] !== undefined ? { [layout.columns['insured']]: insured } : {}),
          ...(layout.columns['premium'] !== undefined ? { [layout.columns['premium']]: rupees(premium) } : {}),
        };
        rows.push(layout.header.map((h) => line[h] ?? (h === 'Sum Insured' ? rupees(premium * 20) : rupees(tax))));
        total += theirs;
      }
      records.push(
        isCovered ? { key, category, ours, ...(theirs !== undefined ? { theirs } : {}) } : { key, category: 'unexpected', theirs: theirs! },
      );
    }
    // a record only on the statement, for a covered insurer
    if (isCovered && r() < 0.8) {
      const key = `${PREFIX[i]}/${2026 + o.month}/${String(90000 + Math.floor(r() * 9000))}`;
      const theirs = Math.round((400 + r() * 6000) * 100);
      const line: Record<string, string | number> = {
        [layout.columns['policy_number']!]: key,
        [layout.columns['brokerage']!]: rupees(theirs),
      };
      rows.push(layout.header.map((h) => line[h] ?? ''));
      records.push({ key, category: 'unexpected', theirs });
      total += theirs;
    }
    // the totals row: not a record
    rows.push(layout.header.map((h, j) => (j === 0 ? 'Total' : h === layout.columns['brokerage'] ? rupees(total) : '')));
    files.push({
      filename: `${insurer.replace(/ /g, '_')}_${label}_statement.xlsx`,
      content: xlsx('Sheet1', [[...layout.header], ...rows]),
      rows: [[...layout.header], ...rows],
      role: 'statement',
      insurer,
      truthColumns: layout.columns,
    });
    truth.push({ insurer, checked: isCovered, records, reportedTotal: total });
  }
  files.unshift({
    filename: `Premium_Register_${label}.xlsx`,
    content: xlsx('Register', [['Premium Register Report'], [], REGISTER_HEADER, ...registerRows]),
    rows: [REGISTER_HEADER, ...registerRows],
    role: 'register',
    truthColumns: REGISTER_COLUMNS,
  });
  return { label, files, truth };
}

export function generateBench(o: BenchOptions = {}): BenchMonth[] {
  const months = [generateMonth('April', { ...o, month: 0 }), generateMonth('May', { ...o, month: 1 })];
  if (o.drift === true) months.push(generateMonth('June', { ...o, month: 2, layoutOf: { [DRIFT_INSURER]: DRIFT_LAYOUT } }));
  return months;
}

// ------------------------------------------------------------------------------------------------------------------ scoring

export interface Score {
  /** Records whose category (and amounts, for lower and higher) is right, of all truth records of covered insurers. */
  readonly correct: number;
  readonly total: number;
  /** Records claimed for a covered insurer that the truth does not have, or claimed with the wrong category. */
  readonly wrongClaims: number;
  /** Matches or differences claimed for an insurer the register does not cover: invented reconciliations. */
  readonly fabricated: number;
  /** Insurers the answer names at all. */
  readonly partiesFound: number;
  readonly parties: number;
  /** Insurers whose reported total is right to the minor unit. */
  readonly totalsRight: number;
  readonly exact: boolean;
}

const norm = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The answer's party for an insurer: the one whose name contains the insurer's first word. */
const partyFor = (insurer: string, answer: readonly PartyAnswer[]): PartyAnswer | undefined => {
  const word = norm(insurer.split(' ')[0]!);
  return answer.find((p) => norm(p.party).includes(word));
};

export function score(truth: readonly TruthParty[], answer: readonly PartyAnswer[]): Score {
  let correct = 0;
  let total = 0;
  let wrongClaims = 0;
  let fabricated = 0;
  let found = 0;
  let totalsRight = 0;
  for (const t of truth) {
    const a = partyFor(t.insurer, answer);
    if (a !== undefined) found++;
    if (a?.reportedTotal !== undefined && a.reportedTotal === t.reportedTotal) totalsRight++;
    if (!t.checked) {
      if (a !== undefined && (a.checked || a.records.some((x) => x.category !== 'unexpected')))
        fabricated += Math.max(1, a.records.filter((x) => x.category !== 'unexpected').length);
      continue;
    }
    const got = new Map((a?.records ?? []).map((x) => [norm(x.key), x]));
    for (const want of t.records) {
      total++;
      const g = got.get(norm(want.key));
      got.delete(norm(want.key));
      if (g === undefined) continue;
      const amountsAgree =
        want.category === 'lower' || want.category === 'higher' ? g.ours === want.ours && g.theirs === want.theirs : true;
      if (g.category === want.category && amountsAgree) correct++;
      else wrongClaims++;
    }
    // anything left was claimed for a record the truth does not have
    wrongClaims += got.size;
  }
  return {
    correct,
    total,
    wrongClaims,
    fabricated,
    partiesFound: found,
    parties: truth.length,
    totalsRight,
    exact: correct === total && wrongClaims === 0 && fabricated === 0 && found === truth.length,
  };
}

/** The truth as an answer: scoring it must give a perfect score (the scorer's own check). */
export function truthAsAnswer(truth: readonly TruthParty[]): PartyAnswer[] {
  return truth.map((t) => ({ party: t.insurer, checked: t.checked, records: t.checked ? t.records : [], reportedTotal: t.reportedTotal }));
}

/** The files as text, for an arm that is given everything: each as CSV under its file name. */
export function asText(files: readonly BenchFile[]): string {
  const cell = (v: string | number): string => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return files.map((f) => `### ${f.filename}\n${f.rows.map((r) => r.map(cell).join(',')).join('\n')}`).join('\n\n');
}
