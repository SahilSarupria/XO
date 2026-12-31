/**
 * X20 (XO_PROTOCOL §4) — this instance's conformance, per role. The Distribution client, Loader and Benchmark Engine suites
 * (`@xo/conformance`) run against this instance's own implementations once per process, and their reports are published at
 * `GET /registry/v1/conformance`. The Registry role is checked from outside — by another instance (Library → Other XO registries →
 * Check conformance), by `xo conformance registry`, or by anyone's client — since a registry is what others see of it.
 */
import {
  checkBenchmarkEngine,
  checkDistribution,
  checkLoader,
  PROTOCOL_VERSION,
  SUITE_VERSION,
  type BenchmarkEngine,
  type RoleReport,
} from '@xo/conformance';
import { randomBytes } from 'node:crypto';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';
import { readSuite, scoreAnswer, type Expected } from '../library/suite.js';
import {
  SCORE_REPORT_TYPE,
  SCORER,
  signScoreReport,
  verifyScoreReport,
  type ScoreStatement,
  type SignedScoreReport,
} from '../library/score-reports.js';

/** This instance's benchmark engine (X3's suite reader and scorer, X6's signed reports) as the conformance suite drives it. */
export function xoBenchmarkEngine(key: ApprovalSigningKey): BenchmarkEngine {
  return {
    name: 'xo-suite-runner (X3) with signed score reports (X6)',
    readSuite(bytes) {
      const s = readSuite(bytes);
      return { digest: s.digest, taskIds: s.tasks.map((t) => t.id) };
    },
    score(expected, got) {
      return scoreAnswer(expected as Expected, got).correct;
    },
    async issue(input) {
      const now = new Date().toISOString();
      const statement: ScoreStatement = {
        _type: SCORE_REPORT_TYPE,
        reportId: `scr_${randomBytes(8).toString('hex')}`,
        xo: { name: 'xo-conformance-probe', version: '1.0.0', packageId: `sha256:${'0'.repeat(64)}` },
        suite: { name: 'conformance', digest: input.suiteDigest, taskIds: input.taskIds, origin: 'xo' },
        hostModel: { provider: 'conformance', model: 'none', family: 'generic' },
        answeredBy: [],
        scorer: SCORER,
        results: { scored: input.taskIds.length, withXo: input.withXo, alone: input.alone, byCategory: {} },
        run: { runId: `sr_${'0'.repeat(24)}`, startedAt: now, finishedAt: now },
        runner: { keyId: key.keyId, instance: null },
        issuedAt: now,
      };
      return signScoreReport(statement, key);
    },
    verify(report) {
      const v = verifyScoreReport(report);
      return v.ok ? { ok: true, statement: v.statement as unknown as Record<string, unknown> } : { ok: false, why: v.why };
    },
    tamper(report) {
      const r = report as SignedScoreReport;
      const st = JSON.parse(Buffer.from(r.envelope.payload, 'base64').toString('utf8')) as ScoreStatement;
      const changed = {
        ...st,
        results: { ...st.results, withXo: st.results.withXo >= 50 ? st.results.withXo - 10 : st.results.withXo + 10 },
      };
      return { ...r, envelope: { ...r.envelope, payload: Buffer.from(JSON.stringify(changed)).toString('base64') } };
    },
  };
}

export interface InstanceConformance {
  readonly suite: typeof SUITE_VERSION;
  readonly protocol: typeof PROTOCOL_VERSION;
  readonly checkedAt: string;
  /** Roles this instance implements, and whether each suite that runs here passed. */
  readonly roles: {
    readonly registry: { readonly implemented: boolean; readonly checkedFrom: 'outside'; readonly how: string };
    readonly distribution: RoleReport;
    readonly loader: RoleReport;
    readonly benchmark: RoleReport;
  };
}

let cached: Promise<InstanceConformance> | undefined;

/** The self-check, run once per process (the implementations do not change while it runs). */
export function instanceConformance(key: () => Promise<ApprovalSigningKey>, hosting: boolean): Promise<InstanceConformance> {
  cached ??= (async () => {
    const [distribution, loader, benchmark] = [
      await checkDistribution(),
      await checkLoader(),
      await checkBenchmarkEngine(xoBenchmarkEngine(await key())),
    ];
    return {
      suite: SUITE_VERSION,
      protocol: PROTOCOL_VERSION,
      checkedAt: new Date().toISOString(),
      roles: {
        registry: {
          implemented: hosting,
          checkedFrom: 'outside',
          how: 'run the registry suite against one of this instance’s catalogues: xo conformance registry <catalogue address>, or Check conformance in another instance’s Library',
        },
        distribution,
        loader,
        benchmark,
      },
    };
  })();
  cached.catch(() => {
    cached = undefined;
  });
  return cached;
}
