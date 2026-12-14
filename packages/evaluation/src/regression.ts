import type { EvaluationReport } from './report.js';

export interface Regression {
  readonly measure: string;
  readonly before: number;
  readonly after: number;
}

export interface RegressionCheck {
  /** Deterministic measures that got worse on the same labelled sets: these fail the release gate (E7). */
  readonly regressions: readonly Regression[];
  /** Measures that got better: the committed report should be rewritten (`npm run eval -- --write`) so the gate holds them. */
  readonly improvements: readonly Regression[];
  /** Suites not compared, and why (a live suite, a changed labelled set, absent from one side). */
  readonly notCompared: readonly { readonly suite: string; readonly why: string }[];
}

/**
 * E7 — a regression gate against the committed scorecard: every measure of a deterministic suite, on exactly the same labelled
 * sets (same content hashes), must be at least as good as the committed report says. Live suites (a real model) vary from run to
 * run and are judged by their thresholds only; a suite whose set changed is compared again once its new report is committed.
 */
export function compareReports(baseline: EvaluationReport, current: EvaluationReport): RegressionCheck {
  const regressions: Regression[] = [];
  const improvements: Regression[] = [];
  const notCompared: { suite: string; why: string }[] = [];
  const before = new Map(baseline.suites.map((s) => [s.suite, s]));
  for (const s of current.suites) {
    const b = before.get(s.suite);
    if (b === undefined) {
      notCompared.push({ suite: s.suite, why: 'not in the committed report' });
      continue;
    }
    if (s.mode !== 'deterministic' || b.mode !== 'deterministic') {
      notCompared.push({ suite: s.suite, why: 'live: judged by its thresholds' });
      continue;
    }
    const sets = (x: typeof s) =>
      x.sets
        .map((t) => `${t.id}@${t.contentHash}`)
        .sort()
        .join(',');
    if (sets(s) !== sets(b)) {
      notCompared.push({ suite: s.suite, why: 'its labelled sets changed: commit the new report' });
      continue;
    }
    const was = new Map(b.measures.map((m) => [m.id, m]));
    for (const m of s.measures) {
      const o = was.get(m.id);
      if (o === undefined || o.value === null || m.value === null) continue;
      const worse = m.better === 'higher' ? m.value < o.value - 1e-9 : m.value > o.value + 1e-9;
      const better = m.better === 'higher' ? m.value > o.value + 1e-9 : m.value < o.value - 1e-9;
      if (worse) regressions.push({ measure: m.id, before: o.value, after: m.value });
      else if (better) improvements.push({ measure: m.id, before: o.value, after: m.value });
    }
  }
  return { regressions, improvements, notCompared };
}

export function renderRegressionCheck(c: RegressionCheck): string {
  const pct = (v: number) => (v <= 1 && v >= 0 ? `${(v * 100).toFixed(1)}%` : String(v));
  const lines = ['## Against the committed scorecard', ''];
  lines.push(
    c.regressions.length === 0
      ? '- No deterministic measure got worse.'
      : `- **Worse than the committed scorecard** (this fails the release gate):\n${c.regressions.map((r) => `  - ${r.measure}: ${pct(r.before)} → ${pct(r.after)}`).join('\n')}`,
  );
  if (c.improvements.length > 0)
    lines.push(
      `- Better (commit the new report with \`npm run eval -- --write\` so the gate keeps it):\n${c.improvements.map((r) => `  - ${r.measure}: ${pct(r.before)} → ${pct(r.after)}`).join('\n')}`,
    );
  for (const n of c.notCompared) lines.push(`- Not compared: ${n.suite} (${n.why}).`);
  return `${lines.join('\n')}\n`;
}
