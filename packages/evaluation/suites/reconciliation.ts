/**
 * R12, R17 — the reconciliation vertical, measured on a labelled set: the path a workflow extension actually runs (route each
 * document by the blueprint, read its fields by the schema, record it in the ledger, let the matcher match), scored against labels
 * a person wrote (or, for the synthetic set, labels that follow from how it was built).
 *
 * The pilot's must-pass gates it measures (docs/pilot/AASTHA_BROKERAGE_RECONCILIATION.md):
 * - gate 2: false matches, 0;
 * - gate 3: payment-document fields read correctly, at least 97%, every miss reported;
 * - gate 5: payment documents seen but not recorded, 0.
 *
 * Deterministic: no model is asked. The model fallback for fields the rules cannot read is measured live, separately.
 *
 * A labelled set kept outside the repository (`--set reconciliation=<dir>`) holds the documents and `labels.json`:
 *
 *   { "provenance": "customer", "labelledBy": "…", "labelledWith": "…", "pack": "<pack .json, relative to the set>",
 *     "blueprint": "<blueprint id in the pack>",
 *     "documents": [ { "file": "…", "schema": "<schema id>" | null,
 *                      "fields": { "<name>": <value> }, "tables": { "<table>": [ { "<column>": <value> } ] },
 *                      "pays": [ "<reference>" ] } ] }
 *
 * `schema: null` is a document that is not one of the blueprint's kinds (it must not be routed). `pays` lists, for a document of a
 * payment, every reference that payment pays: any automatic match outside it is a false match.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createDefaultSourceFrontendRegistry, parseEmail, type CanonicalSource, type DocumentSection } from '@xo/compiler';
import { readDocumentFields, type DocumentInput, type DocumentReading, type DocumentSchema } from '@xo/document-fields';
import { intake, ledgerState, matchEvents, proposeMatches, type IntakeRule, type LedgerEvent, type LedgerPolicy } from '@xo/ledger';
import { routeDocument, type DocumentShape } from '@xo/blueprints';
import { contentHash, type LabelledSetInfo, type Measure, type Suite, type SuiteContext, type SuiteResult } from '../src/index.js';
import { madeUpBroker } from '../sets/broker/made-up-broker.js';

type Cell = string | number;
export interface ReconciliationLabels {
  readonly provenance: string;
  readonly labelledBy: string;
  readonly labelledWith: string;
  readonly documents: readonly {
    readonly file: string;
    readonly schema: string | null;
    readonly fields?: Readonly<Record<string, Cell>>;
    readonly tables?: Readonly<Record<string, readonly Readonly<Record<string, Cell>>[]>>;
    readonly pays?: readonly string[];
  }[];
}
interface Blueprint {
  readonly id: string;
  readonly schemas: readonly DocumentSchema[];
  readonly routing: Parameters<typeof routeDocument>[1];
  readonly ledger: { readonly policy: LedgerPolicy; readonly intake: Readonly<Record<string, IntakeRule>> };
}

// The compiler's readers, as the API uses them (apps/api/src/document-fields/input.ts): the same reading of the same bytes.
const registry = createDefaultSourceFrontendRegistry();
function sourceInput(file: string, bytes: Uint8Array): unknown {
  const ext = extname(file).toLowerCase();
  if (ext === '.pdf' || ext === '.docx' || ext === '.xlsx' || ext === '.eml') return { kind: ext.slice(1), bytes, sourcePath: file };
  if (ext === '.csv') return { kind: 'structured', format: 'csv', text: new TextDecoder().decode(bytes), sourcePath: file };
  if (ext === '.html' || ext === '.htm') return { kind: 'html', html: new TextDecoder().decode(bytes), sourcePath: file };
  return { kind: 'document', text: new TextDecoder().decode(bytes), sourcePath: file };
}
/** A file as the API reads it into a document for reading fields (the compiler's readers, then its text and tables). */
export function inputOf(file: string, bytes: Uint8Array): DocumentInput | undefined {
  const r = registry.ingest(sourceInput(file, bytes) as Parameters<typeof registry.ingest>[0]);
  if (!r.ok) return undefined;
  const src: CanonicalSource = r.value;
  if (src.content.kind !== 'document') return undefined;
  const c = src.content;
  const tables: { name?: string; rows: string[][] }[] = [];
  for (const sheet of c.tables?.sheets ?? []) {
    const width = Math.max(0, ...sheet.rows.flatMap((row) => row.cells.map((x) => x.column)));
    tables.push({
      ...(sheet.name !== undefined ? { name: sheet.name } : {}),
      rows: sheet.rows.map((row) => {
        const out = Array.from({ length: width }, () => '');
        for (const cell of row.cells)
          out[cell.column - 1] = cell.kind === 'date' && cell.date !== undefined ? cell.date.iso.slice(0, 10) : cell.raw;
        return out;
      }),
    });
  }
  let current: string[][] | undefined;
  const walk = (s: DocumentSection): void => {
    for (const b of s.blocks) {
      if (b.kind !== 'table_row') {
        current = undefined;
        continue;
      }
      if (current === undefined || b.tableStart === true) {
        current = [];
        tables.push({ rows: current });
      }
      current.push([...b.cells]);
    }
    for (const sub of s.subsections) {
      current = undefined;
      walk(sub);
    }
  };
  walk(c.parsed.root);
  return { text: c.plainText, tables };
}

function shapeOf(file: string, bytes: Uint8Array, input: DocumentInput): DocumentShape {
  let email: DocumentShape['email'];
  if (file.toLowerCase().endsWith('.eml')) {
    const m = parseEmail(bytes);
    email = { ...(m.from !== undefined ? { from: m.from } : {}), ...(m.subject !== undefined ? { subject: m.subject } : {}) };
  }
  const headers = (input.tables ?? []).flatMap((t) => t.rows.slice(0, 5).flat()).filter((c) => c.trim() !== '');
  return { filename: file, text: input.text.slice(0, 5000), headers, ...(email !== undefined ? { email } : {}) };
}

const norm = (v: Cell): string => (typeof v === 'number' ? v.toFixed(2) : v.trim().toLowerCase().replace(/\s+/g, ' '));
const same = (got: Cell | undefined, want: Cell): boolean => {
  if (got === undefined) return false;
  if (typeof want === 'number' || typeof got === 'number') {
    const a = typeof got === 'number' ? got : Number(String(got).replace(/[^0-9.-]/g, ''));
    const b = typeof want === 'number' ? want : Number(String(want).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.005;
  }
  return norm(got) === norm(want);
};

export interface Measured {
  readonly measures: Measure[];
  readonly notes: string[];
}

/** Runs the vertical over labelled documents. `files` maps a file name to its bytes. */
export async function measureReconciliation(
  blueprint: Blueprint,
  labels: ReconciliationLabels,
  files: ReadonlyMap<string, Uint8Array>,
): Promise<Measured> {
  const schemas = new Map(blueprint.schemas.map((s) => [s.id, s]));
  let routedRight = 0;
  let fieldsLabelled = 0;
  let fieldsRight = 0;
  const misses: string[] = [];
  const events: LedgerEvent[] = [];
  const at = '2000-01-01T00:00:00.000Z';
  const notRecorded: string[] = [];
  const paysBySource = new Map<string, ReadonlySet<string>>();
  const keyOf = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

  for (const doc of labels.documents) {
    const bytes = files.get(doc.file);
    const input = bytes === undefined ? undefined : inputOf(doc.file, bytes);
    const routed =
      input === undefined || bytes === undefined ? undefined : routeDocument(shapeOf(doc.file, bytes, input), blueprint.routing);
    if ((routed ?? null) === doc.schema) routedRight++;
    else misses.push(`${doc.file}: routed to ${routed ?? 'nothing'}, labelled ${doc.schema ?? 'not one of the kinds'}`);
    if (doc.schema === null) continue;
    if (doc.pays !== undefined) paysBySource.set(doc.file, new Set(doc.pays.map(keyOf)));
    const schema = schemas.get(doc.schema);
    let reading: DocumentReading | undefined;
    if (input !== undefined && schema !== undefined) reading = await readDocumentFields(input, schema);
    for (const [name, want] of Object.entries(doc.fields ?? {})) {
      fieldsLabelled++;
      if (same(reading?.fields[name]?.value, want)) fieldsRight++;
      else misses.push(`${doc.file}: field ${name} not read as labelled`);
    }
    for (const [table, rows] of Object.entries(doc.tables ?? {}))
      rows.forEach((row, i) => {
        for (const [col, want] of Object.entries(row)) {
          fieldsLabelled++;
          if (same(reading?.tables[table]?.[i]?.[col]?.value, want)) fieldsRight++;
          else misses.push(`${doc.file}: ${table} row ${i + 1} ${col} not read as labelled`);
        }
      });
    // recorded as the extension would (a reading that needs review is held, so it counts as not recorded)
    const rule = blueprint.ledger.intake[doc.schema];
    if (reading === undefined || rule === undefined || reading.status === 'needs_review') {
      notRecorded.push(doc.file);
      continue;
    }
    const digest = createHash('sha256').update(bytes!).digest('hex');
    const items = intake(rule, { ...reading, sourceId: doc.file, sourceDigestSha256: digest }, input?.text ?? '');
    if (items.expected.length + items.received.length === 0) notRecorded.push(doc.file);
    for (const item of items.expected) events.push({ type: 'expected.recorded', at, item });
    for (const item of items.received) events.push({ type: 'received.recorded', at, item });
  }

  // the matcher, as the extension applies it (repeatedly, until it makes no new match)
  const asOf = '2999-12-31';
  for (let round = 0; round < 5; round++) {
    const { matches } = proposeMatches(events, blueprint.ledger.policy, asOf);
    if (matches.length === 0) break;
    events.push(...matchEvents(matches, at));
  }
  const st = ledgerState(events, blueprint.ledger.policy, asOf);
  const refOf = new Map(st.expected.map((x) => [x.id, keyOf(x.reference)]));
  let matched = 0;
  let falseMatches = 0;
  const truePairs = new Set<string>();
  for (const m of st.matches.values()) {
    const r = st.received.find((x) => x.id === m.receivedId);
    // a payment read from two documents (the advice and the statement) is one receipt: what it pays is what either says
    const allowed = new Set((r?.evidence ?? []).flatMap((e) => [...(paysBySource.get(e.sourceId) ?? [])]));
    for (const a of m.allocations) {
      matched++;
      const ref = refOf.get(a.expectedId) ?? '';
      if (allowed.has(ref)) truePairs.add(`${m.receivedId}|${ref}`);
      else {
        falseMatches++;
        misses.push(`a payment was matched to a reference it does not pay`);
      }
    }
  }
  let labelledPairs = 0;
  const seen = new Set<string>();
  for (const r of st.received) {
    const allowed = new Set(r.evidence.flatMap((e) => [...(paysBySource.get(e.sourceId) ?? [])]));
    for (const ref of allowed)
      if (!seen.has(`${r.id}|${ref}`) && st.expected.some((x) => keyOf(x.reference) === ref)) {
        seen.add(`${r.id}|${ref}`);
        labelledPairs++;
      }
  }
  const payments = labels.documents.filter((d) => d.schema !== null).length;
  const ratio = (id: string, title: string, n: number, d: number): Measure => ({
    id: `reconciliation/${id}`,
    title,
    unit: 'ratio',
    better: 'higher',
    value: d === 0 ? null : n / d,
    numerator: n,
    denominator: d,
  });
  const count = (id: string, title: string, value: number): Measure => ({
    id: `reconciliation/${id}`,
    title,
    unit: 'count',
    better: 'lower',
    value,
  });
  return {
    measures: [
      ratio(
        'routing',
        'Documents routed to the labelled kind (or to none, when labelled as not one of the kinds)',
        routedRight,
        labels.documents.length,
      ),
      ratio('field-accuracy', 'Labelled fields and table cells read as labelled (gate 3)', fieldsRight, fieldsLabelled),
      count('false-matches', 'Automatic matches of a payment to a reference it does not pay (gate 2)', falseMatches),
      ratio('match-recall', 'Labelled payment-to-reference pairs the matcher made by itself', truePairs.size, labelledPairs),
      count('not-recorded', 'Documents of the blueprint’s kinds that reached nothing in the ledger (gate 5)', notRecorded.length),
    ],
    notes: [
      `${labels.documents.length} documents (${payments} of the blueprint's kinds), ${fieldsLabelled} labelled values, ${matched} allocations made by the rules.`,
      ...misses.slice(0, 40),
      ...(misses.length > 40 ? [`and ${misses.length - 40} more`] : []),
      ...notRecorded.map((f) => `not recorded: ${f}`),
    ],
  };
}

const PACK = fileURLToPath(new URL('../../../apps/api/config/blueprint-packs/insurance-broking.json', import.meta.url));
function packBlueprint(path: string, id?: string): Blueprint {
  const pack = JSON.parse(readFileSync(path, 'utf8')) as { blueprints: Blueprint[] };
  const b = id === undefined ? pack.blueprints[0] : pack.blueprints.find((x) => x.id === id);
  if (b === undefined) throw new Error(`no blueprint ${id ?? ''} in ${path}`);
  return b;
}

/** The made-up broker as a labelled set: labels by construction. Fixed to one day, so the set (and its hash) never changes. */
export function syntheticBrokerSet(): { labels: ReconciliationLabels; files: Map<string, Uint8Array> } {
  const broker = madeUpBroker(new Date('2026-11-30T12:00:00Z'));
  const files = new Map<string, Uint8Array>();
  const documents: ReconciliationLabels['documents'][number][] = [];
  files.set('Policy register.csv', new TextEncoder().encode(broker.register));
  documents.push({
    file: 'Policy register.csv',
    schema: 'insurance_broking.policy_register',
    tables: { policies: broker.policies.map((p) => ({ policy_number: p.number, insurer: p.insurer, brokerage_with_gst: p.withGst })) },
  });
  for (const s of broker.statements) {
    files.set(s.filename, s.content);
    const t = s.truth!;
    documents.push({
      file: s.filename,
      schema: 'insurance_broking.brokerage_statement',
      fields: {
        insurer: t.insurer,
        statement_number: t.statementNumber,
        payment_date: t.paymentDate,
        utr: t.utr,
        gross: t.gross,
        tds: t.tds,
        net_paid: t.net,
      },
      tables: { lines: t.lines.map((l) => ({ policy_number: l.policy, brokerage_with_gst: l.withGst })) },
      pays: t.lines.map((l) => l.policy),
    });
  }
  broker.mail.forEach((m, i) => {
    const file = `mail-${String(i + 1).padStart(2, '0')}.eml`;
    files.set(file, new TextEncoder().encode(m.raw));
    const t = m.truth!;
    documents.push({
      file,
      schema: 'insurance_broking.payment_advice',
      fields: { insurer: t.insurer, amount: t.amount, payment_date: t.paymentDate, utr: t.utr },
      pays: t.pays,
    });
  });
  // mail that is not about payments must not be routed
  const newsletter =
    'From: Newsletter <news@insurance-weekly.example>\r\nTo: accounts@sahyog-brokers.example\r\nSubject: This week in general insurance\r\nDate: Mon, 02 Nov 2026 09:00:00 GMT\r\nMessage-ID: <n1@insurance-weekly.example>\r\nContent-Type: text/plain\r\n\r\nRates, claims and a new product from a big insurer.\r\n';
  files.set('mail-news.eml', new TextEncoder().encode(newsletter));
  documents.push({ file: 'mail-news.eml', schema: null });
  return { labels: { provenance: 'synthetic', labelledBy: 'construction', labelledWith: 'construction', documents }, files };
}

const LIMITS = [
  'Deterministic reading only: no model is asked here. How the model fallback reads the fields the rules miss is not measured yet: it needs a chosen model and a set whose documents may be sent to it.',
  'A synthetic set’s labels follow from how it was built; it shows the path holds together, not accuracy on a customer’s documents (R12, R17 need Aastha’s labelled month).',
  'Thresholds are proposals until the owner ratifies them (UAC-19); false-matches max 0 and not-recorded max 0 restate the pilot’s must-pass gates.',
];

export const reconciliationSuite: Suite = {
  id: 'reconciliation',
  title: 'The reconciliation vertical: route, read, record and match, against labels',
  async run(): Promise<SuiteResult> {
    const { labels, files } = syntheticBrokerSet();
    const { measures, notes } = await measureReconciliation(packBlueprint(PACK), labels, files);
    const info: LabelledSetInfo = {
      id: 'reconciliation-made-up-broker',
      version: '1',
      provenance: 'synthetic',
      cases: labels.documents.length,
      contentHash: contentHash({ labels, files: [...files].map(([n, b]) => [n, createHash('sha256').update(b).digest('hex')]) }),
      description:
        'The made-up broker of the dress rehearsal (packages/evaluation/sets/broker), fixed at 30 November 2026: a policy register, ten brokerage statements, ten payment advices by mail (one paid short) and a newsletter. Labels by construction.',
    };
    return {
      suite: 'reconciliation',
      title: 'The reconciliation vertical: route, read, record and match, against labels',
      uac: ['UAC-5', 'UAC-19'],
      mode: 'deterministic',
      sets: [info],
      measures,
      notes,
      limits: LIMITS,
    };
  },
  async runExternal(context: SuiteContext): Promise<SuiteResult | undefined> {
    const dir = context.externalSets['reconciliation'];
    if (dir === undefined) return undefined;
    const root = resolve(context.repoRoot, dir);
    const raw = JSON.parse(await readFile(join(root, 'labels.json'), 'utf8')) as ReconciliationLabels & {
      pack: string;
      blueprint?: string;
    };
    const files = new Map<string, Uint8Array>();
    let bytes = 0;
    for (const d of raw.documents) {
      const p = join(root, d.file);
      if (!p.startsWith(root)) throw new Error(`labels.json names a file outside the set: ${d.file}`);
      const b = await readFile(p);
      bytes += b.length;
      files.set(d.file, new Uint8Array(b));
    }
    const listed = (await readdir(root)).length;
    const { measures } = await measureReconciliation(packBlueprint(resolve(root, raw.pack), raw.blueprint), raw, files);
    return {
      suite: 'reconciliation-external',
      title: 'The reconciliation vertical on a labelled set kept outside the repository',
      uac: ['UAC-5', 'UAC-19'],
      mode: 'deterministic',
      sets: [
        {
          id: 'reconciliation-external-set',
          version: '1',
          provenance: raw.provenance === 'synthetic' ? 'synthetic' : 'real',
          cases: raw.documents.length,
          contentHash: contentHash({ labels: raw, files: [...files].map(([n, b]) => [n, createHash('sha256').update(b).digest('hex')]) }),
          description: `A set read where it lies: ${files.size} documents of ${listed} entries, ${bytes} bytes, labelled by ${raw.labelledBy} (${raw.labelledWith}). Only its hash, sizes and the measures are reported; which values were missed is not, so no customer value leaves the set.`,
        },
      ],
      measures: measures.map((m) => ({ ...m, id: m.id.replace('reconciliation/', 'reconciliation-external/') })),
      notes: [],
      limits: LIMITS,
    };
  },
};
