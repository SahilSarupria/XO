// E7: the release gate against the committed scorecard.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { compareReports, renderRegressionCheck, type EvaluationReport } from '../src/index.js';

const committed = JSON.parse(readFileSync(new URL('../../../evaluation/report.json', import.meta.url), 'utf8')) as EvaluationReport;

const withMeasure = (r: EvaluationReport, id: string, value: number): EvaluationReport => ({
  ...r,
  suites: r.suites.map((s) => ({ ...s, measures: s.measures.map((m) => (m.id === id ? { ...m, value } : m)) })),
});

test('E7: the committed scorecard against itself has no regression', () => {
  const c = compareReports(committed, committed);
  assert.deepEqual(c.regressions, []);
  assert.deepEqual(c.improvements, []);
});

test('E7: a deterministic measure that got worse fails; better is reported; a changed set or a live suite is not compared', () => {
  const det = committed.suites.find(
    (s) => s.mode === 'deterministic' && s.measures.some((m) => m.better === 'higher' && m.value !== null && m.value > 0),
  )!;
  const m = det.measures.find((x) => x.better === 'higher' && x.value !== null && x.value > 0)!;
  const worse = compareReports(committed, withMeasure(committed, m.id, m.value! - 0.01));
  assert.deepEqual(worse.regressions, [{ measure: m.id, before: m.value, after: m.value! - 0.01 }]);
  assert.match(renderRegressionCheck(worse), /fails the release gate/);
  const better = compareReports(withMeasure(committed, m.id, m.value! - 0.01), committed);
  assert.equal(better.regressions.length, 0);
  assert.equal(better.improvements.length, 1);
  const changedSet: EvaluationReport = {
    ...committed,
    suites: committed.suites.map((s) =>
      s.suite === det.suite
        ? { ...s, sets: s.sets.map((x) => ({ ...x, contentHash: 'other' })), measures: s.measures.map((x) => ({ ...x, value: 0 })) }
        : s,
    ),
  };
  const c = compareReports(committed, changedSet);
  assert.equal(c.regressions.filter((r) => r.measure.startsWith(`${det.suite}/`)).length, 0);
  assert.ok(c.notCompared.some((n) => n.suite === det.suite && /sets changed/.test(n.why)));
  const live: EvaluationReport = {
    ...committed,
    suites: committed.suites.map((s) =>
      s.suite === det.suite ? { ...s, mode: 'live' as const, measures: s.measures.map((x) => ({ ...x, value: 0 })) } : s,
    ),
  };
  assert.ok(compareReports(committed, live).notCompared.some((n) => n.suite === det.suite && /live/.test(n.why)));
});
