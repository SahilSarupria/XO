/**
 * K5 — reading the same fields out of documents written in English, in Hindi, and in a mix of Hindi and English, on the path the
 * API reads them (the compiler's readers, then the schema's labels and tables; no model), scored against labels.
 *
 * The question is whether a document in Hindi is read as well as the same document in English: field accuracy for each language,
 * and how far Hindi and mixed documents fall behind English (the register's gate: within 5 points). A value read wrong is counted
 * on its own: it is worse than one not read.
 *
 * The in-repo set is synthetic: twenty records, each written as an English, a Hindi and a mixed document, with the label wordings,
 * digits (Devanagari and 0–9), month names, rupee forms and colon styles Indian forms use. It is written with the reader in view.
 * A real set, labelled blind, is read where it lies with `--set multilingual-reading=<dir>`:
 *
 *   { "provenance": "real", "labelledBy": "…", "labelledWith": "blind", "schema": "<schema .json, relative to the set>",
 *     "documents": [ { "file": "…", "language": "en" | "hi" | "mixed",
 *                      "fields": { "<name>": <value> }, "tables": { "<table>": [ { "<column>": <value> } ] } } ] }
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { normalizeText, readDocumentFields, validateSchema, type DocumentSchema, type ReadValue } from '@xo/document-fields';
import { contentHash, type Measure, type Suite, type SuiteContext, type SuiteResult } from '../src/index.js';
import { inputOf } from './reconciliation.js';

type Cell = string | number;
type Language = 'en' | 'hi' | 'mixed';
const LANGUAGES: readonly Language[] = ['en', 'hi', 'mixed'];
const LANGUAGE_NAME: Readonly<Record<Language, string>> = { en: 'English', hi: 'Hindi', mixed: 'mixed Hindi and English' };

interface LabelledDocument {
  readonly file: string;
  readonly language: Language;
  readonly fields?: Readonly<Record<string, Cell>>;
  readonly tables?: Readonly<Record<string, readonly Readonly<Record<string, Cell>>[]>>;
}
interface MultilingualLabels {
  readonly provenance: string;
  readonly labelledBy: string;
  readonly labelledWith: string;
  readonly documents: readonly LabelledDocument[];
}

/** The schema of the synthetic set: a receipt, and a statement of amounts due. Generic words only. */
export const RECEIPT: DocumentSchema = {
  id: 'evaluation.receipt',
  version: 1,
  label: 'Receipt',
  description: 'A receipt for money received from a customer, or a statement of what customers owe.',
  fields: [
    { name: 'customer_name', type: 'text', label: 'Customer name', aliases: ['Name', 'Name of customer'] },
    { name: 'reference_number', type: 'identifier', label: 'Reference number', aliases: ['Ref No', 'Reference No'] },
    { name: 'amount', type: 'money', label: 'Amount', aliases: ['Amount (Rs.)', 'Amount received'] },
    { name: 'payment_date', type: 'date', label: 'Payment date', aliases: ['Date of payment', 'Paid on'] },
    {
      name: 'mode',
      type: 'enum',
      label: 'Payment mode',
      aliases: ['Mode of payment', 'Paid by'],
      options: ['cash', 'cheque', 'upi', 'neft'],
      optionAliases: { cash: ['नकद'], cheque: ['चेक'], upi: ['यूपीआई'], neft: ['एनईएफटी'] },
    },
    { name: 'mobile', type: 'identifier', label: 'Mobile number', aliases: ['Mobile No', 'Phone'] },
    { name: 'branch', type: 'text', label: 'Branch' },
  ],
  tables: [
    {
      name: 'lines',
      label: 'Amounts due',
      columns: [
        { name: 'customer_name', type: 'text', label: 'Customer name', aliases: ['Name', 'Name of customer'], required: true },
        { name: 'amount', type: 'money', label: 'Amount', aliases: ['Amount (Rs.)'], required: true },
        { name: 'due_date', type: 'date', label: 'Due date', aliases: ['Due on'] },
      ],
    },
  ],
  checks: [],
};

// ------------------------------------------------------------------------------------------------------------ the set

const PEOPLE: readonly [string, string][] = [
  ['Sunita Sharma', 'सुनीता शर्मा'],
  ['Rajesh Kumar', 'राजेश कुमार'],
  ['Anita Desai', 'अनीता देसाई'],
  ['Mohammed Iqbal', 'मोहम्मद इक़बाल'],
  ['Priya Nair', 'प्रिया नायर'],
  ['Vikram Singh', 'विक्रम सिंह'],
  ['Kavita Joshi', 'कविता जोशी'],
  ['Arjun Mehta', 'अर्जुन मेहता'],
  ['Lakshmi Iyer', 'लक्ष्मी अय्यर'],
  ['Harpreet Kaur', 'हरप्रीत कौर'],
  ['Sanjay Patil', 'संजय पाटिल'],
  ['Meena Gupta', 'मीना गुप्ता'],
  ['Ravi Verma', 'रवि वर्मा'],
  ['Farah Khan', 'फ़राह ख़ान'],
  ['Deepak Rao', 'दीपक राव'],
  ['Neha Bansal', 'नेहा बंसल'],
  ['Suresh Yadav', 'सुरेश यादव'],
  ['Pooja Reddy', 'पूजा रेड्डी'],
  ['Amit Chauhan', 'अमित चौहान'],
  ['Rekha Pillai', 'रेखा पिल्लई'],
];
const BRANCHES: readonly [string, string][] = [
  ['Andheri', 'अंधेरी'],
  ['Pune Camp', 'पुणे कैंप'],
  ['Lucknow', 'लखनऊ'],
  ['Jaipur', 'जयपुर'],
  ['Indore', 'इंदौर'],
];
const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const MONTHS_HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const MODES = ['cash', 'cheque', 'upi', 'neft'] as const;
const MODE_EN: Readonly<Record<(typeof MODES)[number], string>> = { cash: 'Cash', cheque: 'Cheque', upi: 'UPI', neft: 'NEFT' };
const MODE_HI: Readonly<Record<(typeof MODES)[number], string>> = { cash: 'नकद', cheque: 'चेक', upi: 'यूपीआई', neft: 'एनईएफटी' };

const DEV = '०१२३४५६७८९';
const dev = (s: string) => s.replace(/[0-9]/g, (d) => DEV[+d]!);
const grouped = (n: number) => {
  const [int, frac] = n.toFixed(2).split('.') as [string, string];
  const last = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest === '' ? last : `${rest},${last}`}${frac === '00' ? '' : `.${frac}`}`;
};
const pick = <T>(xs: readonly T[], i: number): T => xs[i % xs.length]!;

interface Rec {
  readonly name: [string, string];
  readonly ref: string;
  readonly amount: number;
  readonly date: { readonly y: number; readonly m: number; readonly d: number };
  readonly mode: (typeof MODES)[number];
  readonly mobile: string;
  readonly branch: [string, string];
}
const recordOf = (i: number): Rec => ({
  name: PEOPLE[i]!,
  ref: `RC/${2026 + (i % 2)}/${String(1001 + i * 37).padStart(5, '0')}`,
  amount: [25000, 12500, 18750, 9999.5, 4200, 150000, 7300, 63250.75, 880, 31000][i % 10]! + Math.floor(i / 10) * 1000,
  date: { y: 2026 + (i % 3 === 2 ? 1 : 0), m: ((i * 5) % 12) + 1, d: ((i * 7) % 27) + 1 },
  mode: pick(MODES, i),
  mobile: `98${String(20123456 + i * 791).padStart(8, '0')}`,
  branch: pick(BRANCHES, i),
});
const isoOf = (r: Rec) => `${r.date.y}-${String(r.date.m).padStart(2, '0')}-${String(r.date.d).padStart(2, '0')}`;
const numeric = (r: Rec, sep = '/') => `${String(r.date.d).padStart(2, '0')}${sep}${String(r.date.m).padStart(2, '0')}${sep}${r.date.y}`;

const SEPARATORS = [': ', ' : ', ' :- ', ' - '];

/** One record as a receipt in a language: its lines, and the fields a person would label in it. */
function receiptOf(r: Rec, lang: Language, i: number): { text: string; fields: Record<string, Cell> } {
  const sep = pick(SEPARATORS, i);
  const line = (label: string, value: string) => `${label}${sep}${value}`;
  const hindiValues = lang === 'hi' || (lang === 'mixed' && i % 2 === 1);
  const devDigits = lang === 'hi' && i % 2 === 0;
  const d = (s: string) => (devDigits ? dev(s) : s);
  const name = hindiValues ? r.name[1] : r.name[0];
  const branch = hindiValues ? r.branch[1] : r.branch[0];
  const amount =
    lang === 'en'
      ? pick(
          [
            `Rs. ${grouped(r.amount)}`,
            `₹ ${grouped(r.amount)}`,
            `INR ${grouped(r.amount)}`,
            `Rs ${grouped(r.amount)}/- (Rupees in words only)`,
          ],
          i,
        )
      : lang === 'hi'
        ? pick(
            [
              `रु. ${d(grouped(r.amount))}/-`,
              `₹ ${d(grouped(r.amount))}`,
              `${d(grouped(r.amount))} रुपये`,
              `रु ${d(grouped(r.amount))}/- (शब्दों में रुपये मात्र)`,
            ],
            i,
          )
        : pick([`Rs. ${grouped(r.amount)}/-`, `₹${dev(grouped(r.amount))}`, `${grouped(r.amount)} रुपये`, `रु. ${grouped(r.amount)}`], i);
  const date =
    lang === 'en'
      ? pick(
          [
            numeric(r),
            `${r.date.d} ${MONTHS_EN[r.date.m - 1]} ${r.date.y}`,
            `${MONTHS_EN[r.date.m - 1]!.slice(0, 3)} ${r.date.d}, ${r.date.y}`,
            numeric(r, '-'),
          ],
          i,
        )
      : lang === 'hi'
        ? pick(
            [
              d(`${r.date.d} ${MONTHS_HI[r.date.m - 1]} ${r.date.y}`),
              d(numeric(r)),
              d(numeric(r, '-')),
              `${MONTHS_HI[r.date.m - 1]} ${d(String(r.date.d))}, ${d(String(r.date.y))}`,
            ],
            i,
          )
        : pick(
            [
              `${r.date.d} ${MONTHS_EN[r.date.m - 1]!.slice(0, 3)} ${r.date.y}`,
              `${dev(String(r.date.d))} ${MONTHS_HI[r.date.m - 1]} ${r.date.y}`,
              numeric(r),
              `${r.date.d} ${MONTHS_HI[r.date.m - 1]} ${r.date.y}`,
            ],
            i,
          );
  const mode = lang === 'en' || (lang === 'mixed' && i % 2 === 0) ? MODE_EN[r.mode] : MODE_HI[r.mode];
  const mobile = d(r.mobile);
  const labels: Readonly<Record<Language, Readonly<Record<string, readonly string[]>>>> = {
    en: {
      customer_name: ['Customer name', 'Name of customer', 'Customer Name', 'Name'],
      reference_number: ['Reference number', 'Ref No', 'Reference No.'],
      amount: ['Amount', 'Amount (Rs.)', 'Amount received'],
      payment_date: ['Payment date', 'Date of payment', 'Paid on'],
      mode: ['Payment mode', 'Mode of payment', 'Paid by'],
      mobile: ['Mobile number', 'Mobile No', 'Phone'],
      branch: ['Branch'],
    },
    hi: {
      customer_name: ['ग्राहक का नाम', 'नाम', 'ग्राहक नाम'],
      reference_number: ['संदर्भ संख्या', 'रेफरेंस नंबर', 'संदर्भ क्रमांक'],
      amount: ['राशि', 'राशि (रु.)', 'रकम', 'राशि (₹)'],
      payment_date: ['भुगतान की तारीख', 'भुगतान तिथि', 'भुगतान दिनांक'],
      mode: ['भुगतान का माध्यम', 'भुगतान माध्यम'],
      mobile: ['मोबाइल नंबर', 'मोबाइल संख्या', 'फ़ोन'],
      branch: ['शाखा'],
    },
    mixed: {
      customer_name: ['Customer का नाम', 'Grahak ka naam', 'Customer name', 'ग्राहक का नाम'],
      reference_number: ['Reference संख्या', 'Ref No', 'रेफरेंस नंबर'],
      amount: ['Amount (रु.)', 'Rashi', 'राशि', 'Amount'],
      payment_date: ['Payment की तारीख', 'Bhugtan ki tareekh', 'Payment date', 'भुगतान तिथि'],
      mode: ['Payment mode', 'भुगतान का माध्यम', 'Payment का माध्यम'],
      mobile: ['Mobile नंबर', 'Mobile No', 'मोबाइल नंबर'],
      branch: ['Branch', 'शाखा'],
    },
  };
  const l = labels[lang];
  const title = lang === 'en' ? 'RECEIPT' : lang === 'hi' ? 'रसीद' : 'Receipt / रसीद';
  const lines = [
    title,
    line(pick(l['customer_name']!, i), name),
    line(pick(l['reference_number']!, i + 1), r.ref),
    line(pick(l['amount']!, i), amount),
    line(pick(l['payment_date']!, i + 2), date),
    line(pick(l['mode']!, i), mode),
    line(pick(l['mobile']!, i + 1), mobile),
    line(pick(l['branch']!, i), branch),
    '',
    lang === 'en' ? 'Thank you for your payment.' : lang === 'hi' ? 'आपके भुगतान के लिए धन्यवाद।' : 'Payment के लिए धन्यवाद।',
  ];
  return {
    text: lines.join('\n'),
    fields: {
      customer_name: name,
      reference_number: r.ref,
      amount: r.amount,
      payment_date: isoOf(r),
      mode: r.mode,
      mobile,
      branch,
    },
  };
}

/** Three records as a statement table (CSV), headed in a language, with its total row. */
function statementOf(rs: readonly Rec[], lang: Language, i: number): { csv: string; rows: Record<string, Cell>[] } {
  const header =
    lang === 'en'
      ? pick(
          [
            ['Customer name', 'Amount', 'Due date'],
            ['Name', 'Amount (Rs.)', 'Due on'],
          ],
          i,
        )
      : lang === 'hi'
        ? pick(
            [
              ['ग्राहक का नाम', 'राशि (रु.)', 'देय तिथि'],
              ['नाम', 'रकम', 'देय तारीख'],
            ],
            i,
          )
        : pick(
            [
              ['Customer name', 'राशि', 'Due तिथि'],
              ['Grahak ka naam', 'Amount (रु.)', 'देय तिथि'],
            ],
            i,
          );
  const hi = lang === 'hi' || (lang === 'mixed' && i % 2 === 1);
  const d = (s: string) => (lang === 'hi' && i % 2 === 0 ? dev(s) : s);
  const q = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = rs.map((r) => ({ customer_name: hi ? r.name[1] : r.name[0], amount: r.amount, due_date: isoOf(r) }));
  const lines = [
    header.map(q).join(','),
    ...rs.map((r, k) =>
      [
        hi ? r.name[1] : r.name[0],
        d(grouped(r.amount)),
        k % 2 === 0
          ? d(numeric(r))
          : hi
            ? d(`${r.date.d} ${MONTHS_HI[r.date.m - 1]} ${r.date.y}`)
            : `${r.date.d} ${MONTHS_EN[r.date.m - 1]} ${r.date.y}`,
      ]
        .map(q)
        .join(','),
    ),
    [lang === 'en' ? 'Total' : lang === 'hi' ? 'कुल' : 'Total / कुल', d(grouped(rs.reduce((a, r) => a + r.amount, 0))), '']
      .map(q)
      .join(','),
  ];
  return { csv: `${lines.join('\n')}\n`, rows };
}

export function syntheticMultilingualSet(): { labels: MultilingualLabels; files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const documents: LabelledDocument[] = [];
  const enc = (s: string) => new TextEncoder().encode(s);
  for (const lang of LANGUAGES)
    for (let i = 0; i < 20; i++) {
      // every fourth document is a statement table; the rest are receipts
      if (i % 4 === 3) {
        const s = statementOf([recordOf(i), recordOf((i + 7) % 20), recordOf((i + 13) % 20)], lang, i);
        const file = `${lang}/statement-${String(i + 1).padStart(2, '0')}.csv`;
        files.set(file, enc(s.csv));
        documents.push({ file, language: lang, tables: { lines: s.rows } });
      } else {
        const rec = receiptOf(recordOf(i), lang, i);
        const file = `${lang}/receipt-${String(i + 1).padStart(2, '0')}.txt`;
        files.set(file, enc(rec.text));
        documents.push({ file, language: lang, fields: rec.fields });
      }
    }
  return { labels: { provenance: 'synthetic', labelledBy: 'construction', labelledWith: 'construction', documents }, files };
}

// ------------------------------------------------------------------------------------------------------------ scoring

const same = (read: ReadValue | undefined, want: Cell): boolean | undefined => {
  if (read === undefined) return undefined;
  if (typeof want === 'number') return typeof read.value === 'number' && Math.abs(read.value - want) < 0.005;
  return typeof read.value === 'string' && normalizeText(read.value).toLowerCase() === normalizeText(String(want)).toLowerCase();
};

interface Tally {
  documents: number;
  labelled: number;
  right: number;
  wrong: number;
}

export async function measureMultilingual(
  schema: DocumentSchema,
  labels: MultilingualLabels,
  files: ReadonlyMap<string, Uint8Array>,
): Promise<{ measures: Measure[]; notes: string[]; tally: Readonly<Record<Language, Tally>> }> {
  const tally: Record<Language, Tally> = {
    en: { documents: 0, labelled: 0, right: 0, wrong: 0 },
    hi: { documents: 0, labelled: 0, right: 0, wrong: 0 },
    mixed: { documents: 0, labelled: 0, right: 0, wrong: 0 },
  };
  const missed = new Map<string, number>();
  const note = (k: string) => missed.set(k, (missed.get(k) ?? 0) + 1);
  for (const doc of labels.documents) {
    const t = tally[doc.language];
    t.documents++;
    const bytes = files.get(doc.file);
    const input = bytes === undefined ? undefined : inputOf(doc.file, bytes);
    const reading = input === undefined ? undefined : await readDocumentFields(input, schema);
    for (const [field, want] of Object.entries(doc.fields ?? {})) {
      t.labelled++;
      const ok = same(reading?.fields[field], want);
      if (ok === true) t.right++;
      else if (ok === false) {
        t.wrong++;
        note(`${LANGUAGE_NAME[doc.language]}: ${field} read wrong`);
      } else note(`${LANGUAGE_NAME[doc.language]}: ${field} not read`);
    }
    for (const [table, rows] of Object.entries(doc.tables ?? {})) {
      const got = reading?.tables[table] ?? [];
      rows.forEach((row, k) => {
        for (const [column, want] of Object.entries(row)) {
          t.labelled++;
          const ok = same(got[k]?.[column], want);
          if (ok === true) t.right++;
          else if (ok === false) {
            t.wrong++;
            note(`${LANGUAGE_NAME[doc.language]}: ${table}.${column} read wrong`);
          } else note(`${LANGUAGE_NAME[doc.language]}: ${table}.${column} not read`);
        }
      });
      if (got.length > rows.length) {
        t.wrong += got.length - rows.length;
        note(`${LANGUAGE_NAME[doc.language]}: ${table} has rows that are not records`);
      }
    }
  }
  const ratio = (t: Tally) => (t.labelled === 0 ? null : t.right / t.labelled);
  const en = ratio(tally.en);
  const measures: Measure[] = [];
  for (const lang of LANGUAGES) {
    const t = tally[lang];
    measures.push({
      id: `multilingual-reading/${lang}/field-accuracy`,
      title: `Fields read right, ${LANGUAGE_NAME[lang]} documents`,
      unit: 'ratio',
      better: 'higher',
      value: ratio(t),
      numerator: t.right,
      denominator: t.labelled,
    });
  }
  for (const lang of ['hi', 'mixed'] as const) {
    const r = ratio(tally[lang]);
    measures.push({
      id: `multilingual-reading/${lang}/gap-to-english`,
      title: `How far ${LANGUAGE_NAME[lang]} documents fall behind English (points of field accuracy; 0 when not behind)`,
      unit: 'ratio',
      better: 'lower',
      value: en === null || r === null ? null : Math.max(0, Math.round((en - r) * 10000) / 10000),
    });
  }
  measures.push({
    id: 'multilingual-reading/wrong-values',
    title: 'Values read wrong, in any language (a wrong value is worse than one not read)',
    unit: 'count',
    better: 'lower',
    value: LANGUAGES.reduce((n, l) => n + tally[l].wrong, 0),
  });
  const notes = [...missed]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([k, n]) => `${k}: ${n}`);
  return { measures, notes, tally };
}

const LIMITS = [
  'Deterministic reading only (labels and tables): no model is asked. A model reads Hindi as it reads English; its values are kept only when their quote says them, and the quote check now reads Indian digits, months and the rupee.',
  'The in-repo set is synthetic and written with the reader in view: it shows the forms Indian documents use are read, not accuracy on a customer’s documents. The gate needs a blind set of at least 20 Hindi and 20 mixed documents (`--set multilingual-reading=<dir>`).',
  'Scanned Hindi documents depend on OCR with the Hindi language data installed; this suite reads text documents and CSV tables.',
  'Labels in Hindi and Marathi are compared word by word with a list of common words of business forms and by the consonants of English loanwords written in Devanagari. Other scripts are read by the aliases a pack gives.',
  'Thresholds are proposals until the owner ratifies them (UAC-19).',
];

export const multilingualReadingSuite: Suite = {
  id: 'multilingual-reading',
  title: 'Documents in English, Hindi and mixed Hindi-English, read field by field',
  async run(): Promise<SuiteResult> {
    const { labels, files } = syntheticMultilingualSet();
    const { measures, notes } = await measureMultilingual(RECEIPT, labels, files);
    return {
      suite: 'multilingual-reading',
      title: 'Documents in English, Hindi and mixed Hindi-English, read field by field',
      uac: ['UAC-5', 'UAC-19'],
      mode: 'deterministic',
      sets: [
        {
          id: 'multilingual-reading-synthetic',
          version: '1',
          provenance: 'synthetic',
          cases: labels.documents.length,
          contentHash: contentHash({ labels, files: [...files].map(([n, b]) => [n, createHash('sha256').update(b).digest('hex')]) }),
          description:
            'Twenty records, each a receipt (15) or a three-line statement table (5), written in English, in Hindi (Devanagari digits in half) and in a mix (Hindi labels, English labels, Hindi typed in English letters). Labels by construction.',
        },
      ],
      measures,
      notes,
      limits: LIMITS,
    };
  },
  async runExternal(context: SuiteContext): Promise<SuiteResult | undefined> {
    const dir = context.externalSets['multilingual-reading'];
    if (dir === undefined) return undefined;
    const root = resolve(context.repoRoot, dir);
    const raw = JSON.parse(await readFile(join(root, 'labels.json'), 'utf8')) as MultilingualLabels & { schema: string };
    const schemaPath = resolve(root, raw.schema);
    if (!schemaPath.startsWith(root)) throw new Error('labels.json names a schema outside the set');
    const schema = validateSchema(JSON.parse(await readFile(schemaPath, 'utf8')));
    for (const d of raw.documents)
      if (!LANGUAGES.includes(d.language)) throw new Error(`labels.json: ${d.file} has language "${String(d.language)}" (en, hi or mixed)`);
    const files = new Map<string, Uint8Array>();
    for (const d of raw.documents) {
      const p = join(root, d.file);
      if (!p.startsWith(root)) throw new Error(`labels.json names a file outside the set: ${d.file}`);
      files.set(d.file, new Uint8Array(await readFile(p)));
    }
    const { measures, tally } = await measureMultilingual(schema, raw, files);
    return {
      suite: 'multilingual-reading-external',
      title: 'Documents in English, Hindi and mixed Hindi-English, on a labelled set kept outside the repository',
      uac: ['UAC-5', 'UAC-19'],
      mode: 'deterministic',
      sets: [
        {
          id: 'multilingual-reading-external-set',
          version: '1',
          provenance: raw.provenance === 'synthetic' ? 'synthetic' : 'real',
          cases: raw.documents.length,
          contentHash: contentHash({ labels: raw, files: [...files].map(([n, b]) => [n, createHash('sha256').update(b).digest('hex')]) }),
          description: `A set read where it lies: ${tally.en.documents} English, ${tally.hi.documents} Hindi and ${tally.mixed.documents} mixed documents, labelled by ${raw.labelledBy} (${raw.labelledWith}). Only its hash, counts and the measures are reported; which values were missed is not, so no customer value leaves the set.`,
        },
      ],
      measures: measures.map((m) => ({ ...m, id: m.id.replace('multilingual-reading/', 'multilingual-reading-external/') })),
      notes: [],
      limits: LIMITS,
    };
  },
};
