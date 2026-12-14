/** X11 — each XO's quality in production: agreement, overrides, abstentions over 30 days, and an alert on a 10-point drop. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LedgerRecord } from '@xo/decision-ledger';
import { agreeWithRun, checkXoQuality, overrideRow, xoDecisionRecords, xoQuality } from '../src/learning/xo-quality.js';
import { decisionLedger } from '../src/learning/decisions.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { withTempDir } from './test-helpers.js';

const DAY = 86_400_000;
const now = new Date('2026-12-14T12:00:00Z');

/** A run of `n` decisions on `xo`, `daysAgo` days back, `agreed` of them agreed with, the rest overridden. */
function run(xo: string, runId: string, daysAgo: number, n: number, agreed: number, abstained = 0): LedgerRecord[] {
  const at = new Date(now.getTime() - daysAgo * DAY).toISOString();
  const rows = Array.from({ length: n + abstained }, (_, k) => ({ outputs: { ok: String(k % 2 === 0) }, decided: k < n }));
  const d = xoDecisionRecords(xo, runId, 'u1', rows, 'rule', at);
  const out: LedgerRecord[] = [...d];
  for (let k = 0; k < n; k++)
    out.push({
      type: 'outcome',
      id: `o.${runId}.${k}`,
      at,
      decision: d[k]!.id,
      ...(k < agreed ? { outcome: 'confirmed' as const } : { outcome: 'corrected' as const, answer: 'overridden' }),
    });
  return out;
}

test('X11: 30-day agreement, override and abstention rates per XO, and a 10-point drop', () => {
  const records = [
    ...run('renewals', 'run_aaaaaaaa01', 45, 30, 28), // before: 93% agreement
    ...run('renewals', 'run_aaaaaaaa02', 5, 30, 24, 10), // last 30 days: 80%, 10 abstentions of 40
    ...run('claims', 'run_bbbbbbbb01', 40, 25, 24),
    ...run('claims', 'run_bbbbbbbb02', 3, 25, 23), // 96% → 92%: no alert
    ...run('quiet', 'run_cccccccc01', 50, 5, 5),
    ...run('quiet', 'run_cccccccc02', 2, 5, 1), // a big drop on too few decisions: no alert
    ...run('old', 'run_dddddddd01', 90, 30, 30), // outside both windows
  ];
  const q = xoQuality(records, now);
  assert.deepEqual(
    q.map((x) => x.xo),
    ['xo:claims', 'xo:quiet', 'xo:renewals'],
  );
  const r = q.find((x) => x.xo === 'xo:renewals')!;
  assert.deepEqual(r.last, {
    decisions: 40,
    abstained: 10,
    agreed: 24,
    overridden: 6,
    agreementRate: 0.8,
    overrideRate: 0.2,
    abstentionRate: 0.25,
  });
  assert.equal(r.before.agreementRate, 0.933);
  assert.equal(r.dropped, true);
  assert.equal(q.find((x) => x.xo === 'xo:claims')!.dropped, false);
  assert.equal(q.find((x) => x.xo === 'xo:quiet')!.dropped, false);
  // the ledger holds a digest of what the XO said, never its values
  assert.doesNotMatch(JSON.stringify(records), /"ok":"true"/);
});

test('X11: approving a run agrees with its XO decisions; an override corrects one row; the daily check alerts once a week', async () => {
  await withTempDir('xo-quality-', async (dir) => {
    const w = { workspaceId: 'ws_quality' } as WorkspaceRecord;
    const dc = { dataRootDir: dir } as Parameters<typeof decisionLedger>[1];
    const l = decisionLedger(w, dc);
    const at = new Date(now.getTime() - DAY).toISOString();
    await l.append(
      xoDecisionRecords(
        'renewal_desk',
        'run_eeeeeeee01',
        'u1',
        [
          { outputs: { eligible: 'true' }, decided: true },
          { outputs: { eligible: 'false' }, decided: true },
          { outputs: {}, decided: false },
        ],
        'rule',
        at,
      ),
    );
    assert.equal(await overrideRow(w, dc, 'run_eeeeeeee01', 1, at), 1);
    assert.equal(
      await agreeWithRun(w, dc, 'run_eeeeeeee01', at),
      1,
      'the overridden row stays overridden; the abstention is not agreed with',
    );
    assert.equal(await agreeWithRun(w, dc, 'run_eeeeeeee01', at), 0, 'agreeing twice counts once');
    assert.equal(await overrideRow(w, dc, 'run_eeeeeeee01', 0, at), 1, 'a person can still override an agreed decision');
    const [q] = xoQuality((await l.read()).records, now);
    assert.deepEqual([q!.last.agreed, q!.last.overridden, q!.last.abstained], [0, 2, 1]);

    // the daily check: a drop alerts once, not again within a week, and again after it
    await l.append([...run('renewal_desk', 'run_eeeeeeee02', 45, 30, 29), ...run('renewal_desk', 'run_eeeeeeee03', 2, 30, 20)]);
    const alerts: string[] = [];
    const record = async (x: { xo: string; last: { agreementRate?: number } }) => {
      alerts.push(`${x.xo}:${x.last.agreementRate}`);
    };
    assert.deepEqual(await checkXoQuality(w, dc, now, record), ['xo:renewal_desk']);
    assert.deepEqual(await checkXoQuality(w, dc, new Date(now.getTime() + 2 * DAY), record), []);
    assert.equal(alerts.length, 1);
    assert.match(alerts[0]!, /^xo:renewal_desk:0\.6/);
    assert.deepEqual(await checkXoQuality(w, dc, new Date(now.getTime() + 8 * DAY), record), ['xo:renewal_desk']);
  });
});
