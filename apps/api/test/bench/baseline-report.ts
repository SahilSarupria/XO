/**
 * E1 and E5 — the reconciliation benchmark's report: every arm on the same months, scored by the same scorer, side by side.
 *
 * XO is scored cumulatively (everything reconciled so far), because that is how it keeps the work; the other arms one month at a
 * time, given that month's files. The deterministic part (XO and the automation tool) is the same every run of a seed, so it is
 * committed (`evaluation/reports/reconcile-baselines.md`) and checked; the model and agent arms need a provider key, and are
 * reported when run.
 */
import type { Score } from '../../../../packages/evaluation/sets/reconcile-bench/bench.js';

export type ArmName = 'xo' | 'automation' | 'model' | 'agent';

export interface BenchRow {
  readonly trial: number;
  readonly arm: ArmName;
  readonly month: string;
  readonly score: Score;
  readonly modelCalls: number;
  /** XO: questions a person answered this month; the automation tool: steps a person configured (the first month). */
  readonly personSteps: number;
  readonly toolCalls?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cost?: number;
  readonly latencyMs: number;
  readonly bytesSentToModel: number;
  readonly parsed?: boolean;
  /** The automation tool: what stopped, and files no flow picked up. */
  readonly failures?: readonly string[];
}

export const ARM_TITLE: Readonly<Record<ArmName, string>> = {
  xo: 'XO',
  automation: 'An automation tool (a flow built once)',
  model: 'A model given the files',
  agent: 'A general agent with tools',
};

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

export interface ArmSummary {
  readonly runs: number;
  readonly exactRuns: number;
  readonly recordAccuracy: number;
  readonly wrongClaims: number;
  readonly fabricated: number;
  readonly totalsRight: string;
  readonly modelCalls: number;
  readonly personSteps: number;
  readonly tokens: number;
  readonly cost?: number;
  readonly bytesSentToModel: number;
  readonly medianLatencyMs: number;
  readonly unparsed: number;
  readonly failures: number;
  /** Per month: exact runs of runs. */
  readonly byMonth: readonly { readonly month: string; readonly exact: number; readonly runs: number; readonly accuracy: number }[];
}

export function summariseArm(rows: readonly BenchRow[], arm: ArmName): ArmSummary | undefined {
  const rs = rows.filter((r) => r.arm === arm);
  if (rs.length === 0) return undefined;
  const months = [...new Set(rs.map((r) => r.month))];
  return {
    runs: rs.length,
    exactRuns: rs.filter((r) => r.score.exact).length,
    recordAccuracy: sum(rs.map((r) => r.score.correct)) / Math.max(1, sum(rs.map((r) => r.score.total))),
    wrongClaims: sum(rs.map((r) => r.score.wrongClaims)),
    fabricated: sum(rs.map((r) => r.score.fabricated)),
    totalsRight: `${sum(rs.map((r) => r.score.totalsRight))} of ${sum(rs.map((r) => r.score.parties))}`,
    modelCalls: sum(rs.map((r) => r.modelCalls)),
    personSteps: sum(rs.map((r) => r.personSteps)),
    tokens: sum(rs.map((r) => (r.inputTokens ?? 0) + (r.outputTokens ?? 0))),
    ...(rs.some((r) => r.cost !== undefined) ? { cost: sum(rs.map((r) => r.cost ?? 0)) } : {}),
    bytesSentToModel: sum(rs.map((r) => r.bytesSentToModel)),
    medianLatencyMs: [...rs.map((r) => r.latencyMs)].sort((a, b) => a - b)[Math.floor(rs.length / 2)]!,
    unparsed: rs.filter((r) => r.parsed === false).length,
    failures: sum(rs.map((r) => r.failures?.length ?? 0)),
    byMonth: months.map((m) => {
      const ms = rs.filter((r) => r.month === m);
      return {
        month: m,
        exact: ms.filter((r) => r.score.exact).length,
        runs: ms.length,
        accuracy: sum(ms.map((r) => r.score.correct)) / Math.max(1, sum(ms.map((r) => r.score.total))),
      };
    }),
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * The report in Markdown. `deterministic`: only what is the same on every run of the seed (no latency, no tokens), for the
 * committed copy; the arms not run are named with what they need.
 */
export function renderBaselines(input: {
  readonly rows: readonly BenchRow[];
  readonly seeds: readonly number[];
  readonly months: readonly string[];
  readonly model?: string;
  readonly deterministic: boolean;
}): string {
  const arms: ArmName[] = ['xo', 'automation', 'model', 'agent'];
  const s = Object.fromEntries(arms.map((a) => [a, summariseArm(input.rows, a)])) as Record<ArmName, ArmSummary | undefined>;
  const ran = arms.filter((a) => s[a] !== undefined);
  const lines: string[] = [];
  lines.push('# Reconciliation: XO next to a model, a general agent and an automation tool');
  lines.push('');
  lines.push(
    `The same goal on the same generated months (${input.months.join(', ')}; seed${input.seeds.length === 1 ? '' : 's'} ${input.seeds.join(', ')}), scored by the same scorer (\`packages/evaluation/sets/reconcile-bench\`). In the last month one insurer (${'Birch Assurance'}) changes its statement layout. Everything is invented; only generated data is ever sent to a model.`,
  );
  lines.push('');
  lines.push(
    input.deterministic
      ? 'This copy holds the arms that need no model (XO and the automation tool): they give the same result on every run, and a test checks this file against the code. Run `npm run bench:vs-model -w @xo/api` with a provider key to add the model and agent arms.'
      : `Model: ${input.model ?? 'none'}.`,
  );
  lines.push('');
  lines.push(`| Measure | ${ran.map((a) => ARM_TITLE[a]).join(' | ')} |`);
  lines.push(`| --- | ${ran.map(() => '---').join(' | ')} |`);
  const row = (label: string, f: (x: ArmSummary) => string) => lines.push(`| ${label} | ${ran.map((a) => f(s[a]!)).join(' | ')} |`);
  row('Months exactly right', (x) => `${x.exactRuns} of ${x.runs}`);
  for (const [i, m] of input.months.entries())
    row(`… ${m}`, (x) => {
      const b = x.byMonth[i];
      return b === undefined ? '—' : `${b.exact} of ${b.runs} (${pct(b.accuracy)} of records)`;
    });
  row('Records right', (x) => pct(x.recordAccuracy));
  row('Wrong claims', (x) => String(x.wrongClaims));
  row('Reconciliations invented (an insurer the register does not cover)', (x) => String(x.fabricated));
  row('Totals right', (x) => x.totalsRight);
  row('Model calls', (x) => String(x.modelCalls));
  row('Steps a person took', (x) => String(x.personSteps));
  row('Steps that stopped, files not picked up', (x) => String(x.failures));
  row('Answers not in the shape asked', (x) => String(x.unparsed));
  if (!input.deterministic) {
    row('Tokens', (x) => String(x.tokens));
    row('Cost (at the configured prices)', (x) => (x.cost === undefined ? '—' : `$${x.cost.toFixed(4)}`));
    row('Bytes sent to a model', (x) => String(x.bytesSentToModel));
    row('Median time per month', (x) => `${(x.medianLatencyMs / 1000).toFixed(1)} s`);
  }
  lines.push('');
  lines.push('## How each arm works');
  lines.push('');
  lines.push(
    '- **XO** composes the workflow from the goal, reads each file, and asks a person what a document is and which column holds what, once per layout, and to confirm how the files relate. When a sender’s layout changes, it asks again rather than guess. It keeps the work, so it is scored on everything reconciled so far. The person’s answers are counted as steps.',
  );
  lines.push(
    '- **An automation tool** runs a flow a person built once from the first month: the columns of each statement and of the register, skipping the totals row, and leaving an insurer the register does not cover unchecked (each mapping and rule counted as a step). It runs with no model. A column it was built on that is not there stops that step, loudly; it never guesses.',
  );
  lines.push(
    '- **A model given the files** gets each month’s files whole as text, with the same rules, in one call, at temperature 0 (ADR 0086).',
  );
  lines.push(
    '- **A general agent** gets the same rules and general tools (list the files, read rows a page at a time, arithmetic), decides what to read, and answers; each month starts afresh, as a chat does.',
  );
  lines.push('');
  for (const a of ['model', 'agent'] as const)
    if (s[a] === undefined)
      lines.push(`- ${ARM_TITLE[a]}: not run here (it needs a provider key: \`XO_BENCH_PROVIDER\`, \`XO_BENCH_MODEL\` and the key).`);
  if (s.automation !== undefined) {
    const failures = [...new Set(input.rows.filter((r) => r.arm === 'automation').flatMap((r) => r.failures ?? []))];
    if (failures.length > 0) {
      lines.push('');
      lines.push('What stopped the automation tool:');
      lines.push('');
      for (const f of failures) lines.push(`- ${f}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * M9: the arms that need no model, as data for the public comparison page: their summaries without what varies run to run
 * (latency), with the seed and months. Committed as `evaluation/reports/reconcile-baselines.json` and checked like the Markdown.
 */
export function deterministicSummary(input: {
  readonly rows: readonly BenchRow[];
  readonly seeds: readonly number[];
  readonly months: readonly string[];
}) {
  const strip = (s: ArmSummary | undefined) => {
    if (s === undefined) return null;
    const { medianLatencyMs: _l, ...rest } = s;
    return rest;
  };
  return {
    format: 'xo-bench-baselines/1',
    benchmark: 'reconcile-bench (ADR 0086, 0106)',
    data: 'generated: 6 invented insurers, 3 covered by the register, 3 months; in the last month one insurer changes its statement layout',
    seeds: input.seeds,
    months: input.months,
    arms: { xo: strip(summariseArm(input.rows, 'xo')), automation: strip(summariseArm(input.rows, 'automation')) },
    notRun: { model: 'needs a provider key', agent: 'needs a provider key' },
  };
}
