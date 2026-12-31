/**
 * E5 — the automation-tool arm of the reconciliation benchmark: the same goal done the way an automation tool (a no-code flow of
 * triggers, lookups and branches) does it. A person builds the flow once, from the first month's files and the same rules the other
 * arms are given: for each insurer's statement, which column holds the policy number and which the brokerage; the register's
 * columns; skip a row whose first cell is "Total"; an insurer with no register rows is not checked. The flow then runs on every
 * month exactly as built, with no model.
 *
 * It is the strongest fair version of such a flow: it fails loudly, never silently. A statement whose configured column is not
 * there stops that step (the run says so, and that insurer is left unanswered); a file no flow was built for is not picked up.
 * It counts what the person had to configure, so it can be set next to the questions XO asks.
 */
import type { BenchFile, BenchMonth, Category, PartyAnswer } from '../../../../packages/evaluation/sets/reconcile-bench/bench.js';

/** What the person configured: one step per mapping or rule they set. */
export interface AutomationFlow {
  readonly register: { readonly filenamePrefix: string; readonly policy: string; readonly amount: string; readonly insurer: string };
  /** Per insurer: the statement file it arrives as (by name prefix) and the two columns read from it. */
  readonly statements: readonly {
    readonly insurer: string;
    readonly filenamePrefix: string;
    readonly policy: string;
    readonly amount: string;
  }[];
  readonly skipFirstCell: string;
  readonly uncheckedWhenNotInRegister: boolean;
  readonly configurationSteps: number;
}

/** The flow a person builds from the first month: they know their own documents (the same knowledge XO's person has). */
export function buildFlow(first: BenchMonth): AutomationFlow {
  const register = first.files.find((f) => f.role === 'register')!;
  const statements = first.files
    .filter((f): f is BenchFile & { insurer: string } => f.role === 'statement' && f.insurer !== undefined)
    .map((f) => ({
      insurer: f.insurer,
      filenamePrefix: `${f.insurer.replace(/ /g, '_')}_`,
      policy: f.truthColumns['policy_number']!,
      amount: f.truthColumns['brokerage']!,
    }));
  return {
    register: {
      filenamePrefix: 'Premium_Register_',
      policy: register.truthColumns['policy_number']!,
      amount: register.truthColumns['brokerage_with_gst']!,
      insurer: register.truthColumns['insurer']!,
    },
    statements,
    skipFirstCell: 'Total',
    uncheckedWhenNotInRegister: true,
    // the register's trigger and three columns, each statement's trigger and two columns, and the two rules
    configurationSteps: 4 + statements.length * 3 + 2,
  };
}

export interface AutomationMonthResult {
  readonly label: string;
  readonly answer: PartyAnswer[];
  /** Steps that stopped, with the tool's reason (a configured column not found). */
  readonly failedSteps: readonly string[];
  /** Files that arrived and no flow picked up. */
  readonly notPickedUp: readonly string[];
  readonly modelCalls: 0;
  readonly latencyMs: number;
}

const paise = (v: string | number | undefined): number | undefined => {
  if (v === undefined || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
};

/** The header row of a table: the first row that has the configured columns, as a tool's "header row" setting finds it. */
function headerRowOf(rows: readonly (readonly (string | number)[])[], want: readonly string[]): number {
  const at = rows.findIndex((r) => want.every((w) => r.map(String).includes(w)));
  return at;
}

export function runFlow(flow: AutomationFlow, month: BenchMonth): AutomationMonthResult {
  const started = Date.now();
  const failedSteps: string[] = [];
  const register = month.files.find((f) => f.filename.startsWith(flow.register.filenamePrefix));
  // register rows by insurer
  const ours = new Map<string, Map<string, number>>();
  if (register === undefined) failedSteps.push('the register did not arrive');
  else {
    const want = [flow.register.policy, flow.register.amount, flow.register.insurer];
    const h = headerRowOf(register.rows, want);
    if (h < 0)
      failedSteps.push(`${register.filename}: column ${want.find((w) => !register.rows.some((r) => r.map(String).includes(w)))} not found`);
    else {
      const head = register.rows[h]!.map(String);
      const [pc, ac, ic] = want.map((w) => head.indexOf(w));
      for (const r of register.rows.slice(h + 1)) {
        const key = String(r[pc!] ?? '').trim();
        const amount = paise(r[ac!]);
        const insurer = String(r[ic!] ?? '').trim();
        if (key === '' || amount === undefined || insurer === '') continue;
        if (!ours.has(insurer)) ours.set(insurer, new Map());
        ours.get(insurer)!.set(key, amount);
      }
    }
  }
  const answer: PartyAnswer[] = [];
  const pickedUp = new Set<string>(register !== undefined ? [register.filename] : []);
  for (const s of flow.statements) {
    const file = month.files.find((f) => f.filename.startsWith(s.filenamePrefix));
    if (file === undefined) continue;
    pickedUp.add(file.filename);
    const head = file.rows[0]?.map(String) ?? [];
    const missingCol = [s.policy, s.amount].find((c) => !head.includes(c));
    if (missingCol !== undefined) {
      failedSteps.push(`${file.filename}: column "${missingCol}" not found`);
      continue;
    }
    const pc = head.indexOf(s.policy);
    const ac = head.indexOf(s.amount);
    const theirs = new Map<string, number>();
    let reportedTotal = 0;
    for (const r of file.rows.slice(1)) {
      if (String(r[0] ?? '').trim() === flow.skipFirstCell) continue;
      const key = String(r[pc] ?? '').trim();
      const amount = paise(r[ac]);
      if (key === '' || amount === undefined) continue;
      theirs.set(key, amount);
      reportedTotal += amount;
    }
    const reg = ours.get(s.insurer);
    if (reg === undefined && flow.uncheckedWhenNotInRegister) {
      answer.push({ party: s.insurer, checked: false, records: [], reportedTotal });
      continue;
    }
    const records: { key: string; category: Category; ours?: number; theirs?: number }[] = [];
    for (const [key, o] of reg ?? new Map<string, number>()) {
      const t = theirs.get(key);
      if (t === undefined) records.push({ key, category: 'missing', ours: o });
      else records.push({ key, category: t === o ? 'matched' : t < o ? 'lower' : 'higher', ours: o, theirs: t });
    }
    for (const [key, t] of theirs) if (!(reg ?? new Map()).has(key)) records.push({ key, category: 'unexpected', theirs: t });
    answer.push({ party: s.insurer, checked: true, records, reportedTotal });
  }
  return {
    label: month.label,
    answer,
    failedSteps,
    notPickedUp: month.files.map((f) => f.filename).filter((n) => !pickedUp.has(n)),
    modelCalls: 0,
    latencyMs: Date.now() - started,
  };
}
