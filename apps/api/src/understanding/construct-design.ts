/**
 * Workflow construction (ADR 0080) — the third level of composition: a design XO builds from what the workspace holds, when no
 * pack describes the work. It is not a new planner (ADR 0043): it produces the same thing a pack does, a blueprint (data), which
 * then goes through the same checks, the same shadow scoring on a labelled month, the same approval and the same runtime.
 *
 * What it builds from:
 *   - the workspace's documents: their layouts become datasets and schemas, their identifiers and amounts the relationship;
 *   - the workspace's approved knowledge: a remembered layout names its dataset, and an approved claim that says what is checked
 *     against what ("each … is checked against the …") is a hint;
 *   - the goal, read as a hint the same way;
 *   - a model, when the workspace allows one: it sees dataset names, headers and value shapes, never a value, and its answer is a
 *     hint verified against the data like any other (ADR 0075: a model's proposal has no authority);
 *   - XO's capabilities: a constructed design uses only what XO runs itself (reading documents, comparing records); what it
 *     would take to go further (chasing differences) is reported, never assumed.
 *
 * An approved constructed design is pinned by digest, installed like any other, and saved as the workspace's own pattern, so the
 * same goal later selects it deterministically: model-assisted once, deterministic from then on.
 */
import type { Blueprint } from '@xo/blueprints';
import type { FieldDef } from '@xo/document-fields';
import {
  asksToCompare,
  asksToTrack,
  constructComparison,
  constructLedger,
  constructionId,
  ledgerConstructionId,
  termsIn,
  fingerprintOf,
  layoutSimilarity,
  profileRows,
  readFrame,
  schemaOf,
  type ComparisonPlan,
  type ConstructionDoc,
  type ConstructionHint,
  type Dataset,
  type DueRule,
  type LedgerPlan,
  type PaymentTerms,
} from '@xo/understanding';
import type { IntakeRule } from '@xo/ledger';
import { documentInputOf } from '../document-fields/input.js';
import { executableClaims } from '../learning/learned-corrections.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { documentFieldsStore } from '../routes/document-field-routes.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { confirmedLayouts } from './layouts.js';

export interface ConstructionTrace {
  readonly version: 'xo.construction.trace.v1';
  /** What kind of work was built: comparing records (ADR 0080) or a ledger of owed and received items (ADR 0081). */
  readonly kind?: 'comparison' | 'ledger';
  readonly outcome: 'composed' | 'gap' | 'needs_clarification';
  readonly datasets: readonly {
    readonly id: string;
    readonly label: string;
    readonly documents: number;
    readonly columns: readonly string[];
    readonly named?: string;
  }[];
  readonly plan?: {
    readonly reference: string;
    readonly reported: string;
    readonly key: { readonly reference: string; readonly reported: string };
    readonly amount: { readonly reference: string; readonly reported: string };
    readonly party?: string;
    readonly counts: ComparisonPlan['counts'];
    readonly score: number;
    readonly origins: readonly string[];
    readonly evidence: readonly string[];
    readonly overruled: readonly string[];
    /** True only when the amount columns agree on at least half of the shared records. */
    readonly amountVerified: boolean;
    /** What a person must check before using it; approving needs `acknowledgeWarnings: true` when there are any. */
    readonly warnings: readonly string[];
  };
  /** A constructed ledger's reading (ADR 0081): when items fall due, when receipts came in, and who chasers would go to. */
  readonly ledger?: {
    readonly due: string;
    readonly receivedDate: string;
    readonly receivedParty?: string;
    readonly parties: number;
    readonly contacts: readonly { readonly party: string; readonly addresses: readonly string[]; readonly from: string }[];
  };
  readonly unused: readonly string[];
  readonly capabilities: { readonly used: readonly string[]; readonly notConstructed: readonly string[] };
  readonly why?: string;
  readonly next?: string;
}

export interface ConstructedDesign {
  readonly blueprint: Blueprint;
  readonly trace: ConstructionTrace;
}

export interface ConstructionModel {
  propose(r: {
    readonly system: string;
    readonly brief: string;
    readonly goal: string;
  }): Promise<{ readonly answer: string; readonly truncated: boolean }>;
}

const SYSTEM =
  'You read a business goal and a list of datasets (their names, headers and the shape of their values, never a value). Answer with one JSON object: {"reference": dataset id, "reported": dataset id, "keys": {"reference": header, "reported": header}, "amounts": {"reference": header, "reported": header}}, choosing the dataset that is checked (reported) and the one it is checked against (reference), the headers that identify a record in each, and the headers of the amounts to compare. Use only ids and headers from the brief. Reply with JSON only.';

const CURRENCY: readonly [RegExp, string][] = [
  [/₹|\brs\.?|\binr\b/i, 'INR'],
  [/\$|\busd\b/i, 'USD'],
  [/€|\beur\b/i, 'EUR'],
  [/£|\bgbp\b/i, 'GBP'],
];

/** Reads the documents a construction can use: every distinct table of each current source. */
export async function documentsOf(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  sources: readonly SourceRecord[],
  /** K17: how many of the latest sources are read, and how many tables kept in all (200 and 400 unless the caller needs more). */
  limits: { readonly sources?: number; readonly tables?: number } = {},
): Promise<{ docs: ConstructionDoc[]; text: string }> {
  const store = new FsSourceStore(workspaceSourcesStore(w, dc));
  const docs: ConstructionDoc[] = [];
  const maxTables = limits.tables ?? 400;
  let text = '';
  for (const r of sources.slice(-(limits.sources ?? 200))) {
    if (r.extension === '.eml') continue;
    const bytes = await store.getContent(r.sourceId);
    if (!bytes.ok) continue;
    const input = documentInputOf(r.extension, bytes.value, r.originalFilename);
    if ('problem' in input) continue;
    // every table of a workbook is a candidate dataset: the related one may be on any sheet. The reader gives a sheet both as its
    // whole grid and as the table found in it, so one table per layout is kept (the one with the most records)
    const byLayout = new Map<string, { table: NonNullable<typeof input.tables>[number]; records: number }>();
    for (const table of (input.tables ?? []).filter((t) => t.rows.length >= 2)) {
      const p = profileRows(table.rows, 0, table.name);
      if (p === undefined) continue;
      const id = fingerprintOf(p).id;
      if ((byLayout.get(id)?.records ?? -1) < p.records) byLayout.set(id, { table, records: p.records });
    }
    for (const { table } of [...byLayout.values()].slice(0, 20)) {
      if (docs.length >= maxTables) break;
      docs.push({
        sourceId: r.sourceId,
        filename: r.originalFilename,
        rows: table.rows,
        ...(table.name !== undefined ? { sheet: table.name } : {}),
      });
      if (text.length < 20_000) text += table.rows.flat().join(' ').slice(0, 2000);
    }
  }
  return { docs, text };
}

const words = (goal: string): string[] =>
  [
    ...new Set(
      goal
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter(
          (w) =>
            w.length >= 4 &&
            ![
              'against',
              'with',
              'reconcile',
              'match',
              'compare',
              'check',
              'verify',
              'every',
              'month',
              'their',
              'from',
              'that',
              'this',
              'what',
              'they',
            ].includes(w),
        ),
    ),
  ].slice(0, 4);

const FOLLOW_UP_SUBJECT = 'Outstanding: {count} items, {currency} {total}';
const FOLLOW_UP_BODY =
  'Hello {party},\n\nOur records show these items are still outstanding:\n{items}\n\nTotal: {currency} {total}.\n\nPlease arrange payment, or tell us if any of these is held up, and quote {case} in your reply.\n\nThank you.';

const dueInWords = (due: DueRule | undefined, header: (k: string) => string): string =>
  due === undefined
    ? 'not known: no item is ever called overdue, and nothing is chased'
    : 'column' in due
      ? `the “${header(due.column)}” column${due.how === 'later' ? ' (the later date on every row)' : ''}`
      : `${due.days} days after “${header(due.from)}”`;

/** Ledger designs (ADR 0081): what is owed, what came in, due dates, parties and their addresses, from the documents. */
function ledgerDesigns(i: {
  readonly goal: string;
  readonly docs: readonly ConstructionDoc[];
  readonly hints: readonly ConstructionHint[];
  readonly terms: PaymentTerms | undefined;
  readonly relabel: (d: Dataset) => Dataset;
  readonly summary: (d: Dataset) => ConstructionTrace['datasets'][number];
  readonly currency: string;
}): { designs: ConstructedDesign[]; trace?: ConstructionTrace } {
  const r = constructLedger(i.docs, i.hints, i.terms);
  const capabilities = (p?: LedgerPlan) => ({
    used: [
      'read documents and their tables',
      'keep a ledger of what is owed and what was received, matched by identifier',
      ...(p?.due !== undefined
        ? [
            'open a case for each party with overdue items, and draft a chaser that a person approves before it is sent, only to the addresses shown',
          ]
        : []),
    ],
    notConstructed: [
      'sending a chaser without a person: XO drafts each one, and a person sends it',
      ...(p !== undefined && p.due === undefined ? ['chasing: no due date is known, so nothing is overdue'] : []),
    ],
  });
  if (r.outcome !== 'composed')
    return {
      designs: [],
      trace: {
        version: 'xo.construction.trace.v1',
        kind: 'ledger',
        outcome: r.outcome,
        datasets: r.datasets.map(i.summary),
        unused: [],
        capabilities: capabilities(),
        why: r.why,
        next: r.next,
      },
    };
  const designs: ConstructedDesign[] = [];
  const pairs = new Set<string>();
  for (const raw of r.plans) {
    if (designs.length >= 2) break;
    const undecided = raw.warnings.some((x) => x.startsWith('the data does not say which side is owed'));
    if (pairs.has(`${raw.expected.id}>${raw.received.id}`)) continue;
    if (designs.length > 0 && !undecided) break;
    pairs.add(`${raw.expected.id}>${raw.received.id}`);
    const plan = { ...raw, expected: i.relabel(raw.expected), received: i.relabel(raw.received) };
    const cid = ledgerConstructionId(plan);
    const prefix = `built.${cid}`;
    const exp0 = schemaOf(plan.expected, prefix, {
      key: plan.key.expected,
      amount: plan.amount.expected,
      ...(plan.party !== undefined ? { party: plan.party } : {}),
    });
    const rec0 = schemaOf(plan.received, prefix, { key: plan.key.received, amount: plan.amount.received });
    if (exp0.schema.id === rec0.schema.id) continue;
    const exp = { ...exp0, schema: { ...exp0.schema, dateOrder: plan.dateOrder.expected } };
    // a receipt that names no item is still money in (booked as unmatched), so the received side's identifier is not required
    const recKey = rec0.columnOf[plan.key.received]!;
    const rec = {
      ...rec0,
      schema: {
        ...rec0.schema,
        dateOrder: plan.dateOrder.received,
        tables: rec0.schema.tables.map((t) => ({
          ...t,
          columns: t.columns.map((c): FieldDef => {
            if (c.name !== recKey) return c;
            const { required: _required, ...rest } = c;
            return rest;
          }),
        })),
      },
    };
    const ec = (k: string) => exp.columnOf[k]!;
    const expectedRule: IntakeRule = {
      as: 'expected',
      table: 'rows',
      reference: { column: ec(plan.key.expected) },
      amount: { column: ec(plan.amount.expected) },
      party: plan.party !== undefined ? { column: ec(plan.party) } : { value: plan.expected.label },
      ...(plan.due !== undefined
        ? 'column' in plan.due
          ? { dueDate: { column: ec(plan.due.column) } }
          : { dueFrom: { column: ec(plan.due.from) }, dueAfterDays: plan.due.days }
        : {}),
    };
    const receivedRule: IntakeRule = {
      as: 'received',
      table: 'rows',
      amount: { column: rec.columnOf[plan.amount.received]! },
      date: { column: rec.columnOf[plan.receivedDate]! },
      references: { column: recKey },
      ...(plan.receivedParty !== undefined ? { party: { column: rec.columnOf[plan.receivedParty]! } } : {}),
    };
    const header = (d: Dataset, k: string) => d.profile.columns.find((c) => c.key === k)?.header ?? k;
    const warnings = [
      ...plan.warnings,
      ...(i.currency === 'XXX'
        ? ['no currency symbol was found in the documents, so amounts and chasers show none (XXX): check which currency they are in']
        : []),
    ];
    const name = `What is owed in ${plan.expected.label}, and what came in`;
    const goalWords = words(`${i.goal} ${plan.expected.label}`);
    const blueprint: Blueprint = {
      id: `built.${cid}`,
      name,
      goal: i.goal.trim().slice(0, 300),
      goalWords: goalWords.length > 0 ? goalWords : ['owed'],
      schemas: [exp.schema, rec.schema],
      routing: {
        [exp.schema.id]: { layouts: [{ id: plan.expected.fingerprint.id, keys: [...plan.expected.fingerprint.keys] }] },
        [rec.schema.id]: { layouts: [{ id: plan.received.fingerprint.id, keys: [...plan.received.fingerprint.keys] }] },
      },
      ledger: {
        name,
        policy: { currency: i.currency },
        intake: { [exp.schema.id]: expectedRule, [rec.schema.id]: receivedRule },
        ...(plan.due !== undefined
          ? {
              followUp: {
                contacts: Object.fromEntries(plan.contacts.map((c) => [c.party, [...c.addresses]])),
                subject: FOLLOW_UP_SUBJECT,
                body: FOLLOW_UP_BODY,
                chaseAfterDaysOverdue: 0,
                rechaseAfterDays: 7,
                escalateAfterChasers: 2,
                escalateTo: 'the person who approved this workflow',
              },
            }
          : {}),
      },
    };
    designs.push({
      blueprint,
      trace: {
        version: 'xo.construction.trace.v1',
        kind: 'ledger',
        outcome: 'composed',
        datasets: r.datasets.map(i.summary),
        plan: {
          reference: plan.expected.label,
          reported: plan.received.label,
          key: { reference: header(plan.expected, plan.key.expected), reported: header(plan.received, plan.key.received) },
          amount: { reference: header(plan.expected, plan.amount.expected), reported: header(plan.received, plan.amount.received) },
          ...(plan.party !== undefined ? { party: header(plan.expected, plan.party) } : {}),
          counts: plan.counts,
          score: plan.score,
          origins: plan.origins,
          evidence: plan.evidence,
          overruled: plan.overruled,
          amountVerified: plan.amount.verified,
          warnings,
        },
        ledger: {
          due: dueInWords(plan.due, (k) => header(plan.expected, k)),
          receivedDate: header(plan.received, plan.receivedDate),
          ...(plan.receivedParty !== undefined ? { receivedParty: header(plan.received, plan.receivedParty) } : {}),
          parties: plan.parties.length,
          contacts: plan.contacts,
        },
        unused: r.datasets.filter((d) => d.id !== plan.expected.id && d.id !== plan.received.id).map((d) => i.relabel(d).label),
        capabilities: capabilities(plan),
      },
    });
  }
  return { designs };
}

/** The designs XO can construct for a goal from the workspace's documents and knowledge, best first, with their traces. */
export async function constructDesigns(i: {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly goal: string;
  readonly sources: readonly SourceRecord[];
  readonly model?: ConstructionModel;
}): Promise<{ readonly designs: readonly ConstructedDesign[]; readonly trace?: ConstructionTrace; readonly modelProblem?: string }> {
  const compare = asksToCompare(i.goal);
  const track = asksToTrack(i.goal);
  if (!compare && !track) return { designs: [] };
  const { docs, text } = await documentsOf(i.workspace, i.dataConfig, i.sources);
  const first = constructComparison(docs);
  // knowledge: a remembered layout names its dataset (a person said what those documents are)
  const named = new Map<string, string>();
  const store = documentFieldsStore(i.workspace, i.dataConfig);
  for (const l of await confirmedLayouts(i.workspace, i.dataConfig))
    for (const d of first.datasets)
      if (!named.has(d.id) && layoutSimilarity(l.layout.fingerprint.keys, d.fingerprint.keys) >= (l.threshold ?? 0.8)) {
        const s = await store.schema(l.layout.schemaId);
        if (s !== undefined) named.set(d.id, s.label);
      }
  const relabel = (d: Dataset): Dataset => (named.has(d.id) ? { ...d, label: named.get(d.id)! } : d);
  const datasets = first.datasets.map(relabel);
  const hints: ConstructionHint[] = [];
  const g = readFrame(i.goal, datasets, 'goal');
  if (g !== undefined) hints.push(g);
  // knowledge: approved claims that say what is checked against what
  for (const c of await executableClaims(i.workspace, i.dataConfig, (c) =>
    /\b(?:against|reconcil|compar|match|tie\s+out)/i.test(c.text),
  ).catch(() => []))
    for (const sentence of c.text.split(/(?<=[.!?])\s+/)) {
      const h = readFrame(sentence, datasets, 'knowledge', `approved knowledge says “${sentence.trim().slice(0, 160)}” (${c.id})`);
      if (h !== undefined) hints.push(h);
    }
  // a model's reading, verified like any other hint
  let modelProblem: string | undefined;
  if (i.model !== undefined && datasets.length >= 2) {
    const brief = JSON.stringify({
      datasets: datasets.map((d) => ({
        id: d.id,
        name: d.label,
        documents: d.documents.length,
        columns: d.profile.columns.map((c) => ({ header: c.header, shape: c.dominant })),
      })),
    });
    try {
      const a = await i.model.propose({ system: SYSTEM, brief, goal: i.goal });
      const v = a.truncated
        ? undefined
        : (JSON.parse(
            a.answer
              .trim()
              .replace(/^```(?:json)?\s*/i, '')
              .replace(/\s*```$/, ''),
          ) as Record<string, unknown>);
      const ids = new Set(datasets.map((d) => d.id));
      const pair = (x: unknown): { reference: string; reported: string } | undefined => {
        const o = x as Record<string, unknown> | undefined;
        return typeof o?.['reference'] === 'string' &&
          typeof o['reported'] === 'string' &&
          o['reference'].length <= 200 &&
          o['reported'].length <= 200
          ? { reference: o['reference'], reported: o['reported'] }
          : undefined;
      };
      if (v !== undefined && typeof v === 'object' && v !== null) {
        const keys = pair(v['keys']);
        const amounts = pair(v['amounts']);
        const reference = typeof v['reference'] === 'string' && ids.has(v['reference']) ? v['reference'] : undefined;
        const reported = typeof v['reported'] === 'string' && ids.has(v['reported']) ? v['reported'] : undefined;
        if (reference !== undefined || reported !== undefined)
          hints.push({
            origin: 'model',
            ...(reference !== undefined ? { reference } : {}),
            ...(reported !== undefined ? { reported } : {}),
            ...(keys !== undefined ? { keys } : {}),
            ...(amounts !== undefined ? { amounts } : {}),
            evidence: 'a model read the goal and the datasets’ headers',
          });
        else modelProblem = 'the model named no dataset from the brief';
      } else modelProblem = 'the model did not answer with a reading';
    } catch (e) {
      modelProblem = `the model could not be used: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  const summary = (d: Dataset) => ({
    id: d.id,
    label: relabel(d).label,
    documents: d.documents.length,
    columns: d.profile.columns.map((c) => c.header),
    ...(named.has(d.id) ? { named: 'a person confirmed this layout' } : {}),
  });
  const currency = CURRENCY.find(([re]) => re.test(text))?.[1] ?? 'XXX';
  // a ledger (ADR 0081): when the goal asks to keep track of what is owed and follow it up
  let ledger: { designs: ConstructedDesign[]; trace?: ConstructionTrace } = { designs: [] };
  if (track) {
    // a payment term is stated, never assumed: in the goal, or in approved knowledge
    let terms = termsIn(i.goal, `the goal says “${i.goal.trim().slice(0, 160)}”`);
    if (terms === undefined)
      for (const c of await executableClaims(i.workspace, i.dataConfig, (c) => /\bdays?\b|\bnet\s*\d/i.test(c.text)).catch(() => [])) {
        for (const sentence of c.text.split(/(?<=[.!?])\s+/)) {
          terms = termsIn(sentence, `approved knowledge says “${sentence.trim().slice(0, 160)}” (${c.id})`);
          if (terms !== undefined) break;
        }
        if (terms !== undefined) break;
      }
    ledger = ledgerDesigns({ goal: i.goal, docs, hints, terms, relabel, summary, currency });
  }
  if (!compare)
    return {
      designs: ledger.designs,
      ...(ledger.designs.length === 0 && ledger.trace !== undefined ? { trace: ledger.trace } : {}),
      ...(modelProblem !== undefined ? { modelProblem } : {}),
    };
  const r = constructComparison(docs, hints);
  const capabilities = {
    used: ['read documents and their tables', 'compare records by identifier and amount'],
    notConstructed: [
      'chasing differences by message: XO’s follow-up works on a ledger of what is owed and what came in, which a record comparison does not create; ask for it in the goal (“… and chase what is overdue”) and XO builds a ledger design',
    ],
  };
  if (r.outcome !== 'composed')
    return {
      designs: ledger.designs,
      trace: {
        version: 'xo.construction.trace.v1',
        kind: 'comparison',
        outcome: r.outcome,
        datasets: r.datasets.map(summary),
        unused: [],
        capabilities,
        why: r.why,
        next: r.next,
      },
      ...(modelProblem !== undefined ? { modelProblem } : {}),
    };
  const designs: ConstructedDesign[] = [];
  // the best plan, and a second only when it is a different comparison (not a layout the first already reads) or the other
  // reading of a direction the data does not decide
  const covered = new Set<string>();
  const pairs = new Set<string>();
  for (const raw of r.plans) {
    if (designs.length >= 2) break;
    const undecided = raw.warnings.some((x) => x.startsWith('the data does not say which is the reference'));
    if (raw.amount === undefined || pairs.has(`${raw.reference.id}>${raw.reported.id}`)) continue;
    if (!undecided && (covered.has(raw.reported.id) || covered.has(raw.reference.id))) continue;
    pairs.add(`${raw.reference.id}>${raw.reported.id}`);
    const plan = { ...raw, reference: relabel(raw.reference), reported: relabel(raw.reported) };
    const cid = constructionId(plan);
    const prefix = `built.${cid}`;
    const ref = schemaOf(plan.reference, prefix, {
      key: plan.key.reference,
      amount: plan.amount!.reference,
      ...(plan.party !== undefined ? { party: plan.party } : {}),
    });
    const rep0 = schemaOf(plan.reported, prefix, { key: plan.key.reported, amount: plan.amount!.reported });
    if (ref.schema.id === rep0.schema.id) continue;
    // other layouts that report against the same reference (another counterparty's own format) join the reported side: their
    // key and amount headers become names of the same columns, and their layouts place their documents
    const also = r.plans.filter(
      (q) =>
        q.reference.id === raw.reference.id &&
        q.reported.id !== raw.reported.id &&
        q.amount !== undefined &&
        q.amount.verified &&
        q.reported.id !== raw.reference.id,
    );
    const keyCol = rep0.columnOf[plan.key.reported]!;
    const amountCol = rep0.columnOf[plan.amount!.reported]!;
    const extraNames =
      (col: string, headers: readonly string[]) =>
      (c: FieldDef): FieldDef =>
        c.name === col ? { ...c, aliases: [...new Set([...(c.aliases ?? []), ...headers])] } : c;
    const alsoKey = also.map((q) => q.reported.profile.columns.find((c) => c.key === q.key.reported)!.header);
    const alsoAmount = also.map((q) => q.reported.profile.columns.find((c) => c.key === q.amount!.reported)!.header);
    const rep = {
      ...rep0,
      schema: {
        ...rep0.schema,
        description:
          also.length > 0
            ? `${rep0.schema.description} Also read from ${also.length} other layout${also.length === 1 ? '' : 's'} that report against the same reference.`
            : rep0.schema.description,
        tables: rep0.schema.tables.map((t) => ({
          ...t,
          columns: t.columns.map(extraNames(keyCol, alsoKey)).map(extraNames(amountCol, alsoAmount)),
        })),
      },
    };
    const header = (d: Dataset, key: string) => d.profile.columns.find((c) => c.key === key)?.header ?? key;
    const blueprint: Blueprint = {
      id: `built.${cid}`,
      name: `${plan.reported.label} against ${plan.reference.label}`,
      goal: i.goal.trim().slice(0, 300),
      goalWords:
        words(`${i.goal} ${plan.reported.label} ${plan.reference.label}`).length > 0
          ? words(`${i.goal} ${plan.reported.label} ${plan.reference.label}`)
          : ['reconcil'],
      schemas: [ref.schema, rep.schema],
      routing: {
        [ref.schema.id]: { layouts: [{ id: plan.reference.fingerprint.id, keys: [...plan.reference.fingerprint.keys] }] },
        [rep.schema.id]: {
          layouts: [plan.reported, ...also.map((q) => q.reported)].map((d) => ({ id: d.fingerprint.id, keys: [...d.fingerprint.keys] })),
        },
      },
      reconcile: {
        reference: {
          schema: ref.schema.id,
          table: 'rows',
          key: ref.columnOf[plan.key.reference]!,
          amount: ref.columnOf[plan.amount!.reference]!,
          ...(plan.party !== undefined ? { party: ref.columnOf[plan.party]! } : {}),
        },
        reported: {
          schema: rep.schema.id,
          table: 'rows',
          key: rep.columnOf[plan.key.reported]!,
          amount: rep.columnOf[plan.amount!.reported]!,
        },
        referenceName: `the ${plan.reference.label.toLowerCase()}`,
      },
      ledger: { name: `${plan.reported.label} against ${plan.reference.label}`, policy: { currency }, intake: {} },
    };
    for (const d of [plan.reference, plan.reported, ...also.map((q) => q.reported)]) covered.add(d.id);
    designs.push({
      blueprint,
      trace: {
        version: 'xo.construction.trace.v1',
        kind: 'comparison',
        outcome: 'composed',
        datasets: r.datasets.map(summary),
        plan: {
          reference: plan.reference.label,
          reported: plan.reported.label,
          key: { reference: header(plan.reference, plan.key.reference), reported: header(plan.reported, plan.key.reported) },
          amount: { reference: header(plan.reference, plan.amount!.reference), reported: header(plan.reported, plan.amount!.reported) },
          ...(plan.party !== undefined ? { party: header(plan.reference, plan.party) } : {}),
          counts: plan.counts,
          score: plan.score,
          origins: plan.origins,
          evidence: [
            ...plan.evidence,
            ...also.map(
              (q) =>
                `${relabel(q.reported).label} also reports against ${plan.reference.label}: ${q.counts.matched} shared identifiers; read as ${plan.reported.label} (“${q.reported.profile.columns.find((c) => c.key === q.key.reported)!.header}”, “${q.reported.profile.columns.find((c) => c.key === q.amount!.reported)!.header}”)`,
            ),
          ],
          overruled: plan.overruled,
          amountVerified: plan.amount!.verified,
          warnings: plan.warnings,
        },
        unused: r.datasets
          .filter((d) => d.id !== plan.reference.id && d.id !== plan.reported.id && !also.some((q) => q.reported.id === d.id))
          .map((d) => relabel(d).label),
        capabilities,
      },
    });
  }
  // asked to keep track and follow up: the ledger first; asked only to compare: the comparison first
  return { designs: [...ledger.designs, ...designs], ...(modelProblem !== undefined ? { modelProblem } : {}) };
}
