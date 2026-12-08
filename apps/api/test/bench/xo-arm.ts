/**
 * ADR 0086 — the XO arm of the reconciliation benchmark, through the real API: compose the workflow from a goal, add each month's
 * files, run, and let a simulated person answer XO's questions the way the business would (they know which column of their own
 * documents holds what), then confirm the relationship XO proposes. Counts what the person had to do and what models were used.
 */
import type { BenchMonth, PartyAnswer } from '../../../../packages/evaluation/sets/reconcile-bench/bench.js';
import type { TestServer } from '../test-helpers.js';

export interface XoMonthResult {
  readonly label: string;
  /** Questions a person answered this month (what the document is, which column holds what). */
  readonly questions: number;
  /** XO's first proposal for the document's role was what the person said. */
  readonly proposalsRight: number;
  readonly relationshipConfirmations: number;
  readonly modelCalls: number;
  readonly latencyMs: number;
  /** Everything XO has reconciled so far (all months), as one answer. */
  readonly answer: PartyAnswer[];
}

type Q = { sourceId: string; filename: string; proposals: { schemaId: string }[] };

const CATEGORY = {
  matched: 'matched',
  underpaid: 'lower',
  overpaid: 'higher',
  missing_from_reported: 'missing',
  unexpected_in_reported: 'unexpected',
} as const;

export async function runXoArm(server: TestServer, months: readonly BenchMonth[], goal: string): Promise<XoMonthResult[]> {
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const comp = (await server.request('POST', `${base}/compositions`, { goal })).json<{
    composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] };
  }>().composition;
  const pick = comp.candidates.find((c) => c.blueprint.id === 'insurance_broking.brokerage_reconciliation') ?? comp.candidates[0]!;
  const extId = (
    await server.request('POST', `${base}/compositions/${comp.compositionId}/approve`, { digest: pick.digest, acceptUnscored: true })
  ).json<{ extension: { extensionId: string } }>().extension.extensionId;
  const E = `${base}/extensions/${extId}`;
  const out: XoMonthResult[] = [];
  for (const m of months) {
    const started = Date.now();
    const byName = new Map(m.files.map((f) => [f.filename, f]));
    for (const f of m.files)
      await server.request('POST', `${base}/sources?filename=${encodeURIComponent(f.filename)}`, Buffer.from(f.content));
    await server.request('POST', `${E}/run`, {});
    let questions = 0;
    let proposalsRight = 0;
    for (let guard = 0; guard < 50; guard++) {
      const ext = (await server.request('GET', E)).json<{ extension: { questions?: Q[] } }>().extension;
      const q = ext.questions?.[0];
      if (q === undefined) break;
      const f = byName.get(q.filename);
      questions++;
      if (f === undefined) {
        await server.request('POST', `${E}/questions/${q.sourceId}`, { decision: 'set_aside' });
        continue;
      }
      const schemaId = f.role === 'register' ? 'insurance_broking.policy_register' : 'insurance_broking.brokerage_lines';
      if (q.proposals[0]?.schemaId === schemaId) proposalsRight++;
      const table = f.role === 'register' ? 'policies' : 'lines';
      const r = await server.request('POST', `${E}/questions/${q.sourceId}`, {
        decision: 'confirm',
        schemaId,
        columnMaps: { [table]: f.truthColumns },
      });
      if (r.status !== 200) throw new Error(`the simulated person's answer was refused: ${r.bodyText}`);
    }
    let relationshipConfirmations = 0;
    const ext = (await server.request('GET', E)).json<{
      extension: {
        reconciliation?: { relationship: { status: string; proposals?: { referenceColumn: string; reportedColumn: string }[] } };
      };
    }>().extension;
    const rel = ext.reconciliation?.relationship;
    if (rel?.status === 'awaiting_confirmation' && rel.proposals?.[0] !== undefined) {
      relationshipConfirmations++;
      await server.request('POST', `${E}/relationship`, {
        decision: 'confirm',
        referenceColumn: rel.proposals[0].referenceColumn,
        reportedColumn: rel.proposals[0].reportedColumn,
      });
    }
    const res = (await server.request('GET', `${E}/results`)).json<{
      reconciliation: {
        parties: { party: string; reconciled: boolean; reportedTotal: number }[];
        result?: {
          results: { key: string; category: keyof typeof CATEGORY | 'ambiguous'; expected?: number; reported?: number; party?: string }[];
        };
      } | null;
    }>().reconciliation;
    const value = (await server.request('GET', `${E}/value`)).json<{ value: { model: { calls: number } } }>().value;
    const answer: PartyAnswer[] = (res?.parties ?? []).map((p) => ({
      party: p.party,
      checked: p.reconciled,
      reportedTotal: p.reportedTotal,
      records: (res?.result?.results ?? [])
        .filter((r) => r.party === p.party && r.category !== 'ambiguous')
        .map((r) => ({
          key: r.key,
          category: CATEGORY[r.category as keyof typeof CATEGORY],
          ...(r.expected !== undefined ? { ours: r.expected } : {}),
          ...(r.reported !== undefined ? { theirs: r.reported } : {}),
        })),
    }));
    out.push({
      label: m.label,
      questions,
      proposalsRight,
      relationshipConfirmations,
      modelCalls: value.model.calls,
      latencyMs: Date.now() - started,
      answer,
    });
  }
  return out;
}
