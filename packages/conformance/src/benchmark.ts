/**
 * XO_PROTOCOL §12 — the Benchmark Engine role: scoring is deterministic for structured items (§12.3), a suite is identified by its
 * tasks, not their serialisation, and a score report carries what is needed to re-run and dispute it, signed so a changed report is
 * found (§12.5).
 */
import { Checks, must, type RoleReport } from './report.js';

export interface BenchmarkEngine {
  readonly name: string;
  /** The suite's runnable tasks and its digest. */
  readSuite(bytes: Uint8Array): { readonly digest: string; readonly taskIds: readonly string[] };
  /** Whether an answer is right for a task's expected answer. */
  score(expected: unknown, got: unknown): boolean;
  /** Issues a signed report for a run of these tasks with these scores. */
  issue(input: {
    readonly suiteDigest: string;
    readonly taskIds: readonly string[];
    readonly withXo: number;
    readonly alone: number;
  }): Promise<unknown>;
  /** Checks a report: the statement when it verifies. */
  verify(
    report: unknown,
  ): { readonly ok: true; readonly statement: Record<string, unknown> } | { readonly ok: false; readonly why: string };
  /** The same report with its scores changed but its signature kept (to check that a change is found). */
  tamper(report: unknown): unknown;
}

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

export async function checkBenchmarkEngine(engine: BenchmarkEngine): Promise<RoleReport> {
  const checks = new Checks();
  const suite = {
    suite: 'conformance',
    items: [
      { id: 'A', category: 'c', input: 'one', expected: { decision: 'yes', amount: 10 } },
      { id: 'B', category: 'c', input: 'two', expected: 'no' },
    ],
  };
  await checks.run('benchmark.deterministic', '§12.3 structured items are scored deterministically', () => {
    const a = engine.score({ decision: 'yes', amount: 10 }, { amount: 10, decision: 'yes' });
    const b = engine.score({ decision: 'yes', amount: 10 }, { amount: 10, decision: 'yes' });
    must(a === true && b === true, 'the same right answer (keys in another order) was not scored right twice');
    must(engine.score({ decision: 'yes', amount: 10 }, { decision: 'yes', amount: 11 }) === false, 'a wrong field was scored right');
    return 'the same answers score the same, whatever the key order';
  });
  await checks.run('benchmark.suite-identity', '§12.9 a suite is identified by its tasks, not by how they are written', () => {
    const one = engine.readSuite(enc(suite));
    const reordered = engine.readSuite(
      new TextEncoder().encode(
        JSON.stringify(
          {
            items: suite.items.map((i) => ({ expected: i.expected, input: i.input, category: i.category, id: i.id })),
            suite: 'conformance',
          },
          null,
          2,
        ),
      ),
    );
    must(one.digest === reordered.digest, 'the same tasks, written differently, have different digests');
    const changed = engine.readSuite(enc({ ...suite, items: [suite.items[0], { ...suite.items[1], expected: 'yes' }] }));
    must(changed.digest !== one.digest, 'changing an expected answer did not change the digest');
    must(one.taskIds.join(',') === 'A,B', `the suite's tasks read as ${one.taskIds.join(',')}`);
    return `digest ${one.digest.slice(0, 16)}…`;
  });
  let report: unknown;
  await checks.run('benchmark.report-detail', '§12.5 a report carries what is needed to re-run and dispute it', async () => {
    const s = engine.readSuite(enc(suite));
    report = await engine.issue({ suiteDigest: s.digest, taskIds: s.taskIds, withXo: 100, alone: 50 });
    const v = engine.verify(report);
    must(v.ok, `the engine's own report does not verify: ${v.ok ? '' : v.why}`);
    const st = v.statement;
    const suiteOf = st['suite'] as { digest?: unknown; taskIds?: unknown } | undefined;
    must(suiteOf?.digest === s.digest, 'the report does not name the suite by its digest');
    must(Array.isArray(suiteOf?.taskIds) && (suiteOf!.taskIds as unknown[]).length === 2, 'the report does not name the tasks asked');
    must(typeof st['scorer'] === 'string', 'the report does not name its scorer and version');
    must(typeof st['issuedAt'] === 'string', 'the report has no time');
    must(typeof (st['runner'] as { keyId?: unknown } | undefined)?.keyId === 'string', 'the report does not name its signer');
    return 'suite digest, task ids, scorer, time and signer are named';
  });
  await checks.run('benchmark.report-signed', '§12.5 a changed report is found', () => {
    must(report !== undefined, 'no report to check');
    const tampered = engine.tamper(report);
    must(JSON.stringify(tampered) !== JSON.stringify(report), 'the engine’s tamper changed nothing, so nothing was tested');
    const v = engine.verify(tampered);
    must(!v.ok, 'a report with its scores changed still verified');
    return `refused: ${v.ok ? '' : v.why}`;
  });
  return checks.report('benchmark', engine.name);
}
