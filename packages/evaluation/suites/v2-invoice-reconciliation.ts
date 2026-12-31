/**
 * E6, V2 — the second vertical, invoice reconciliation, measured through the product: the workflow XO composes from the goal
 * "Reconcile the bank statement's credits against our invoices" (the accounts-receivable pack), each month's files added, a person
 * answering XO's questions as the business would (they know their own columns), the relationship confirmed. The same generic code
 * that reconciles the broker's brokerage reconciles a company's receivables; nothing here is tuned to it.
 *
 * Measures: records right after each month (cumulatively), wrong claims (must be 0), the person's steps per month, model calls.
 *
 * A labelled set kept outside the repository (`--set v2-invoice-reconciliation=<dir>`) holds the months' files and `labels.json`:
 *
 *   { "format": "xo-reconcile-set/1", "provenance": "customer", "labelledBy": "<role>", "labelledWith": "blind" | "code-in-view",
 *     "months": [ { "label": "April",
 *                   "files": [ { "file": "…", "role": "register" | "statement", "columns": { "<schema column>": "<header>" } } ],
 *                   "truth": [ { "key": "…", "category": "matched|lower|higher|missing|unexpected", "ours": <minor>, "theirs": <minor> } ] } ] }
 *
 * `truth` is everything reconciled up to and including that month. Only its hash, sizes and the measures enter the report.
 */
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { contentHash, type LabelledSetInfo, type Measure, type Suite, type SuiteContext, type SuiteResult } from '../src/index.js';
import {
  generateInvoiceBench,
  scoreInvoices,
  type InvoiceAnswer,
  type InvoiceCategory,
  type InvoiceTruth,
} from '../sets/invoice-bench/invoices.js';
import { TestServer, withTempDir } from '../../../apps/api/test/test-helpers.js';

const GOAL = 'Reconcile the bank statement’s credits against our invoices';
const BLUEPRINT = 'accounts_receivable.bank_reconciliation';
const REGISTER = { schemaId: 'accounts_receivable.invoice_register', table: 'invoices' };
const STATEMENT = { schemaId: 'accounts_receivable.bank_lines', table: 'lines' };
const CATEGORY: Readonly<Record<string, InvoiceCategory>> = {
  matched: 'matched',
  underpaid: 'lower',
  overpaid: 'higher',
  missing_from_reported: 'missing',
  unexpected_in_reported: 'unexpected',
};

export interface ReconcileMonth {
  readonly label: string;
  readonly files: readonly {
    readonly filename: string;
    readonly content: Uint8Array;
    readonly role: 'register' | 'statement';
    readonly columns: Readonly<Record<string, string>>;
  }[];
  readonly truth: readonly InvoiceTruth[];
}

export interface MonthRun {
  readonly label: string;
  readonly personSteps: number;
  readonly modelCalls: number;
  readonly answer: InvoiceAnswer[];
}

type Q = { sourceId: string; filename: string };

/** Runs the months through XO's API, a simulated person answering as the business would. */
export async function reconcileThroughXo(server: TestServer, months: readonly ReconcileMonth[]): Promise<MonthRun[]> {
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const comp = (await server.request('POST', `${base}/compositions`, { goal: GOAL })).json<{
    composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] };
  }>().composition;
  const pick = comp.candidates.find((c) => c.blueprint.id === BLUEPRINT);
  if (pick === undefined) throw new Error(`the goal did not compose the ${BLUEPRINT} workflow`);
  const approved = await server.request('POST', `${base}/compositions/${comp.compositionId}/approve`, {
    digest: pick.digest,
    acceptUnscored: true,
  });
  if (approved.status !== 200 && approved.status !== 201) throw new Error(`the workflow was not approved: ${approved.bodyText}`);
  const E = `${base}/extensions/${approved.json<{ extension: { extensionId: string } }>().extension.extensionId}`;
  const out: MonthRun[] = [];
  for (const m of months) {
    const byName = new Map(m.files.map((f) => [f.filename, f]));
    for (const f of m.files)
      await server.request('POST', `${base}/sources?filename=${encodeURIComponent(f.filename)}`, Buffer.from(f.content));
    await server.request('POST', `${E}/run`, {});
    let steps = 0;
    for (let guard = 0; guard < 50; guard++) {
      const q = (await server.request('GET', E)).json<{ extension: { questions?: Q[] } }>().extension.questions?.[0];
      if (q === undefined) break;
      steps++;
      const f = byName.get(q.filename);
      if (f === undefined) {
        await server.request('POST', `${E}/questions/${q.sourceId}`, { decision: 'set_aside' });
        continue;
      }
      const role = f.role === 'register' ? REGISTER : STATEMENT;
      const r = await server.request('POST', `${E}/questions/${q.sourceId}`, {
        decision: 'confirm',
        schemaId: role.schemaId,
        columnMaps: { [role.table]: f.columns },
      });
      if (r.status !== 200) throw new Error(`the simulated person's answer was refused: ${r.bodyText}`);
    }
    const ext = (await server.request('GET', E)).json<{
      extension: {
        reconciliation?: { relationship: { status: string; proposals?: { referenceColumn: string; reportedColumn: string }[] } };
      };
    }>().extension;
    const rel = ext.reconciliation?.relationship;
    if (rel?.status === 'awaiting_confirmation' && rel.proposals?.[0] !== undefined) {
      steps++;
      await server.request('POST', `${E}/relationship`, {
        decision: 'confirm',
        referenceColumn: rel.proposals[0].referenceColumn,
        reportedColumn: rel.proposals[0].reportedColumn,
      });
    }
    const res = (await server.request('GET', `${E}/results`)).json<{
      reconciliation: { result?: { results: { key: string; category: string; expected?: number; reported?: number }[] } } | null;
    }>().reconciliation;
    const value = (await server.request('GET', `${E}/value`)).json<{ value: { model: { calls: number } } }>().value;
    out.push({
      label: m.label,
      personSteps: steps,
      modelCalls: value.model.calls,
      answer: (res?.result?.results ?? [])
        .filter((r) => CATEGORY[r.category] !== undefined)
        .map((r) => ({
          key: r.key,
          category: CATEGORY[r.category]!,
          ...(r.expected !== undefined ? { ours: r.expected } : {}),
          ...(r.reported !== undefined ? { theirs: r.reported } : {}),
        })),
    });
  }
  return out;
}

function measuresOf(
  prefix: string,
  months: readonly ReconcileMonth[],
  runs: readonly MonthRun[],
): { measures: Measure[]; notes: string[] } {
  const scores = runs.map((r, i) => scoreInvoices(months[i]!.truth, r.answer));
  const last = scores.at(-1)!;
  const ratio = (id: string, title: string, n: number, d: number): Measure => ({
    id: `${prefix}/${id}`,
    title,
    unit: 'ratio',
    better: 'higher',
    value: d === 0 ? null : n / d,
    numerator: n,
    denominator: d,
  });
  const count = (id: string, title: string, value: number, better: 'higher' | 'lower' = 'lower'): Measure => ({
    id: `${prefix}/${id}`,
    title,
    unit: 'count',
    better,
    value,
  });
  return {
    measures: [
      ratio(
        'records-right',
        'Invoices and credits whose category (and amounts) is right after the last month, of all of them',
        last.correct,
        last.total,
      ),
      ratio(
        'months-exact',
        'Months after which everything reconciled so far is exactly right',
        scores.filter((s) => s.exact).length,
        scores.length,
      ),
      count(
        'wrong-claims',
        'Records claimed with the wrong category or amounts, or for a key that is no record (debits, balances)',
        sum(scores.map((s) => s.wrongClaims)),
      ),
      count(
        'person-steps-first-month',
        'Questions a person answered the first month (and the relationship confirmed)',
        runs[0]?.personSteps ?? 0,
      ),
      count(
        'person-steps-later',
        'Questions a person answered in the months after the first',
        sum(runs.slice(1).map((r) => r.personSteps)),
      ),
      count('model-calls', 'Model calls', sum(runs.map((r) => r.modelCalls))),
    ],
    notes: runs.map(
      (r, i) =>
        `${r.label}: ${scores[i]!.correct} of ${scores[i]!.total} right, ${scores[i]!.wrongClaims} wrong claims, ${r.personSteps} steps by a person.`,
    ),
  };
}
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

const LIMITS = [
  'A synthetic set’s labels follow from how it was built: it shows the generic reconciliation path works on a second business, not its accuracy on a customer’s own statements.',
  'The person’s answers are simulated from the set’s own column labels; a real person may answer differently, and their steps are counted, not timed.',
  'Thresholds are proposals until the owner ratifies them (UAC-19); wrong-claims max 0 restates the reconciliation rule that a wrong claim is a failure.',
];

async function run(months: readonly ReconcileMonth[]) {
  return withTempDir('xo-eval-v2-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      return await reconcileThroughXo(server, months);
    } finally {
      await server.stop();
    }
  });
}

export const v2InvoiceReconciliationSuite: Suite = {
  id: 'v2-invoice-reconciliation',
  title: 'The second vertical: invoice reconciliation, bank credits against invoices, through the composed workflow',
  slow: true,
  async run(): Promise<SuiteResult> {
    const months = generateInvoiceBench({ seed: 4242 });
    const runs = await run(months);
    const { measures, notes } = measuresOf('v2-invoice-reconciliation', months, runs);
    const info: LabelledSetInfo = {
      id: 'v2-invoice-synthetic',
      version: '1',
      provenance: 'synthetic',
      cases: months.at(-1)!.truth.length,
      contentHash: contentHash(
        months.map((m) => ({
          label: m.label,
          truth: m.truth,
          files: m.files.map((f) => [f.filename, createHash('sha256').update(f.content).digest('hex')]),
        })),
      ),
      description:
        'Seeded invoice reconciliation set (packages/evaluation/sets/invoice-bench, seed 4242): an invoice register and two banks’ statements in their own layouts for two months; invoices paid in full, short (tax withheld), over, late (paid the next month) and not at all; interest and refund credits; debit rows and balances. Labels by construction.',
    };
    return {
      suite: 'v2-invoice-reconciliation',
      title: 'The second vertical: invoice reconciliation, bank credits against invoices, through the composed workflow',
      uac: ['UAC-5', 'UAC-19'],
      mode: 'deterministic',
      sets: [info],
      measures,
      notes,
      limits: LIMITS,
    };
  },
  async runExternal(context: SuiteContext): Promise<SuiteResult | undefined> {
    const dir = context.externalSets['v2-invoice-reconciliation'];
    if (dir === undefined) return undefined;
    const root = resolve(context.repoRoot, dir);
    const raw = JSON.parse(await readFile(join(root, 'labels.json'), 'utf8')) as {
      format?: string;
      provenance: string;
      labelledBy: string;
      labelledWith: string;
      months: {
        label: string;
        files: { file: string; role: 'register' | 'statement'; columns: Record<string, string> }[];
        truth: InvoiceTruth[];
      }[];
    };
    if (raw.format !== 'xo-reconcile-set/1') throw new Error('labels.json is not an xo-reconcile-set/1 set');
    let bytes = 0;
    const months: ReconcileMonth[] = [];
    for (const m of raw.months) {
      const files: ReconcileMonth['files'][number][] = [];
      for (const f of m.files) {
        const p = resolve(root, f.file);
        if (!p.startsWith(`${root}/`)) throw new Error(`labels.json names a file outside the set: ${f.file}`);
        if ((await lstat(p)).isSymbolicLink()) throw new Error(`a set may not hold a symbolic link: ${f.file}`);
        const b = new Uint8Array(await readFile(p));
        bytes += b.length;
        files.push({ filename: f.file.split('/').pop()!, content: b, role: f.role, columns: f.columns });
      }
      months.push({ label: m.label, files, truth: m.truth });
    }
    const runs = await run(months);
    const { measures } = measuresOf('v2-invoice-reconciliation-external', months, runs);
    return {
      suite: 'v2-invoice-reconciliation-external',
      title: 'The second vertical on a labelled set kept outside the repository',
      uac: ['UAC-5', 'UAC-19'],
      mode: 'deterministic',
      sets: [
        {
          id: 'v2-invoice-external-set',
          version: '1',
          provenance: raw.provenance === 'synthetic' ? 'synthetic' : 'real',
          cases: months.at(-1)?.truth.length ?? 0,
          contentHash: contentHash({ labels: raw, bytes }),
          description: `A set read where it lies: ${months.length} months, ${bytes} bytes, labelled by ${raw.labelledBy} (${raw.labelledWith}). Only its hash, sizes and the measures are reported.`,
        },
      ],
      measures,
      notes: [],
      limits: LIMITS,
    };
  },
};
