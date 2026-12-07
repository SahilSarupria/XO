/**
 * Workflow construction (ADR 0080), end to end through the real API, in a domain no pack describes: carriers bill for shipments,
 * and the business checks each carrier's invoices against its own shipment manifest. Each carrier uses its own layout; one carrier
 * is not in the manifest at all; an unrelated staff rota sits in the same folder. Nothing in XO knows any of these words.
 *
 * XO builds the design from the documents (datasets, schemas, relationship, amounts, party), with evidence. A person approves it.
 * It runs like any other workflow; a carrier with no reference is named, never counted as reconciled. The approved design is then
 * the workspace's own pattern: the same goal selects it next time, with no construction and no model.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const MANIFEST = xlsx('Manifest', [
  ['Consignment', 'Carrier', 'Agreed Charge', 'Ship Date'],
  ['CN-50001', 'Alpha Freight', 1200, '02/04/2026'],
  ['CN-50002', 'Alpha Freight', 800, '03/04/2026'],
  ['CN-50003', 'Alpha Freight', 450.5, '04/04/2026'],
  ['CN-50004', 'Alpha Freight', 300, '05/04/2026'],
  ['CN-60001', 'Beta Lines', 990, '05/04/2026'],
  ['CN-60002', 'Beta Lines', 310, '06/04/2026'],
]);
const ALPHA_APR = xlsx('Invoice', [
  ['Alpha Freight Ltd — Invoice'],
  [],
  ['Ref', 'Desc', 'Billed', 'Tax'],
  ['CN-50001', 'pallets', 1200, 216],
  ['CN-50002', 'boxes', 850, 153],
]);
const ALPHA_MAY = xlsx('Invoice', [
  ['Ref', 'Desc', 'Billed', 'Tax'],
  ['CN-50003', 'crates', 450.5, 81.09],
  ['CN-59999', 'crates', 100, 18],
]);
// another carrier, its own layout
const BETA = xlsx('Bill', [
  ['Consignment No', 'Route', 'Freight Amount'],
  ['CN-60001', 'North', 990],
  ['CN-60002', 'South', 300],
]);
// a carrier the manifest does not cover, on the same billing layout as Beta
const GAMMA = xlsx('Bill', [
  ['Consignment No', 'Route', 'Freight Amount'],
  ['CN-70001', 'East', 500],
]);
const ROTA = xlsx('Rota', [
  ['Name', 'Shift', 'Hours'],
  ['Person A', 'Early', 8],
  ['Person B', 'Late', 8],
]);

type Candidate = {
  digest: string;
  from: string;
  blueprint: { id: string; name: string; goalWords: string[] };
  construction?: {
    outcome: string;
    plan: {
      reference: string;
      reported: string;
      key: Record<string, string>;
      amount: Record<string, string>;
      party?: string;
      counts: Record<string, number>;
      origins: string[];
      evidence: string[];
      overruled: string[];
    };
    unused: string[];
    capabilities: { used: string[]; notConstructed: string[] };
  };
};

async function start(dir: string, extra: Partial<Parameters<typeof TestServer.start>[0]> = {}) {
  const server = await TestServer.start({ workspaceDataDir: dir, ...extra });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const upload = async (name: string, bytes: Uint8Array) => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes));
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  return { server, base, upload };
}

test('construction: a design no pack describes, built from the documents, approved, run, and reused as a pattern', async () => {
  await withTempDir('xo-construct-', async (dir) => {
    const { server, base, upload } = await start(dir);
    try {
      await upload('shipment_manifest_q2.xlsx', MANIFEST);
      const a1 = await upload('alpha_freight_invoice_apr.xlsx', ALPHA_APR);
      const a2 = await upload('alpha_freight_invoice_may.xlsx', ALPHA_MAY);
      const b1 = await upload('beta_lines_bill_apr.xlsx', BETA);
      const g1 = await upload('gamma_cargo_bill_apr.xlsx', GAMMA);
      const rota = await upload('staff_rota.xlsx', ROTA);

      const goal = 'Check our carrier invoices against the shipment manifest';
      const comp = await server.request('POST', `${base}/compositions`, { goal });
      assert.equal(comp.status, 201, comp.bodyText);
      const c = comp.json<{ composition: { compositionId: string; candidates: Candidate[] } }>().composition;
      assert.deepEqual(
        c.candidates.map((x) => x.from),
        ['constructed'],
        'no pack fits this goal; XO built one',
      );
      const built = c.candidates[0]!;
      const t = built.construction!;
      assert.equal(t.plan.reference, 'Shipment manifest');
      assert.equal(t.plan.reported, 'Alpha freight invoice');
      assert.deepEqual(t.plan.key, { reference: 'Consignment', reported: 'Ref' });
      assert.deepEqual(t.plan.amount, { reference: 'Agreed Charge', reported: 'Billed' });
      assert.equal(t.plan.party, 'Carrier');
      assert.ok(t.plan.origins.includes('structure') && t.plan.origins.includes('goal'), JSON.stringify(t.plan.origins));
      assert.ok(
        t.plan.evidence.some((e) => /^Bill also reports against Shipment manifest: 2 shared identifiers/.test(e)),
        JSON.stringify(t.plan.evidence),
      );
      assert.deepEqual(t.unused, ['Staff rota']);
      assert.ok(
        t.capabilities.notConstructed.some((x) => x.startsWith('chasing differences')),
        'what it does not build is said',
      );

      const ap = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
        digest: built.digest,
        acceptUnscored: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const extId = ap.json<{ extension: { extensionId: string; relationship?: unknown } }>().extension.extensionId;
      assert.ok(
        ap.json<{ extension: { relationship?: unknown } }>().extension.relationship !== undefined,
        'the approved join is the design’s',
      );

      const run = (await server.request('POST', `${base}/extensions/${extId}/run`, {})).json<{
        coverage: { status: string; byKind: Record<string, number> };
        questions: { sourceId: string; proposals: { schemaId: string }[] }[];
        reconciliation: { coverageLabel: string; documents: { reconciled: number }; result?: { counts: Record<string, number> } };
      }>();
      // every document of the design's layouts is placed by it; only the unrelated rota is asked about
      assert.deepEqual(
        run.questions.map((q) => q.sourceId),
        [rota],
      );
      assert.equal(run.reconciliation.documents.reconciled, 3);
      assert.deepEqual(run.reconciliation.result!.counts, {
        matched: 3,
        underpaid: 1,
        overpaid: 1,
        missing_from_reported: 1,
        unexpected_in_reported: 1,
        ambiguous: 0,
      });
      void [a1, a2, b1];

      // the carrier the manifest does not cover is named as awaiting its reference: never counted as reconciled
      await server.request('POST', `${base}/extensions/${extId}/questions/${rota}`, { decision: 'set_aside' });
      const ext = (await server.request('GET', `${base}/extensions/${extId}`)).json<{
        extension: {
          coverage: { status: string; byKind: Record<string, number> };
          reconciliation: { request?: string; coverageLabel: string };
        };
      }>().extension;
      assert.equal(ext.coverage.status, 'incomplete');
      assert.equal(ext.coverage.byKind['awaiting_reference'], 1);
      assert.match(
        ext.reconciliation.request!,
        /1 of 4 reported documents have nothing to check against yet: each is placed under its sender with its totals below\. Add the shipment manifest covering gamma[^.]* to reconcile it\./,
      );
      assert.match(ext.reconciliation.coverageLabel, /1 document from 1 sender with nothing to check against yet, placed and totalled/);
      void g1;

      // the same goal again: the approved design is a pattern now, selected by words; nothing is built twice
      const again = (await server.request('POST', `${base}/compositions`, { goal })).json<{ composition: { candidates: Candidate[] } }>()
        .composition;
      assert.equal(again.candidates[0]!.from, 'pattern');
      assert.equal(again.candidates[0]!.blueprint.id, built.blueprint.id);
      assert.ok(!again.candidates.some((x) => x.from === 'constructed'));
    } finally {
      await server.stop();
    }
  });
});

test('construction: nothing to compare is said plainly; a goal XO does not build for points at what it can', async () => {
  await withTempDir('xo-construct-gap-', async (dir) => {
    const { server, base, upload } = await start(dir);
    try {
      await upload('shipment_manifest_q2.xlsx', MANIFEST);
      await upload('staff_rota.xlsx', ROTA);
      const r = await server.request('POST', `${base}/compositions`, { goal: 'Check our carrier invoices against the shipment manifest' });
      assert.equal(r.status, 412);
      assert.match(
        r.bodyText,
        /XO tried to build one from the workspace's documents: XO found 2 kinds of table \(Shipment manifest, Staff rota\) but no two of them share identifiers/,
      );
      const other = await server.request('POST', `${base}/compositions`, { goal: 'Send the weekly newsletter' });
      assert.equal(other.status, 412);
      assert.match(other.bodyText, /XO builds a design itself only for comparing records/);
    } finally {
      await server.stop();
    }
  });
});

test('construction: a model’s reading is a hint verified against the data; one the data contradicts is not followed', async () => {
  for (const answer of ['good', 'contradicted'] as const) {
    await withTempDir('xo-construct-model-', async (dir) => {
      let brief = '';
      const provider = {
        id: 'ollama',
        describeCapabilities: () => ({
          providerId: 'ollama',
          models: ['m'],
          supportsStreaming: false,
          supportsStructuredOutput: true,
          supportsVision: false,
          maxContextTokens: 20_000,
        }),
        complete: async (req: unknown) => {
          brief = JSON.stringify(req);
          // datasets are listed in the order their documents arrived: the manifest, the invoice, the rota
          const [manifestId, alphaId, rotaId] = [...new Set([...brief.matchAll(/ds_[0-9a-f]{12}/g)].map((m) => m[0]))];
          const text =
            answer === 'good'
              ? JSON.stringify({
                  reference: manifestId,
                  reported: alphaId,
                  keys: { reference: 'Consignment', reported: 'Ref' },
                  amounts: { reference: 'Agreed Charge', reported: 'Billed' },
                })
              : JSON.stringify({ reference: rotaId, reported: alphaId });
          return { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' as const };
        },
      };
      const { server, base, upload } = await start(dir, {
        chatProviderFactory: (id: string) => (id === 'ollama' ? (provider as never) : undefined),
      });
      try {
        await server.request('PUT', `${base}/settings`, {
          model: { primary: { provider: 'ollama', model: 'llama3' } },
          modelSteps: { mode: 'local' },
        });
        await upload('shipment_manifest_q2.xlsx', MANIFEST);
        await upload('alpha_freight_invoice_apr.xlsx', ALPHA_APR);
        await upload('staff_rota.xlsx', ROTA);
        // a goal that names nothing, so only structure and the model speak
        const c = (await server.request('POST', `${base}/compositions`, { goal: 'Reconcile these for me' })).json<{
          composition: { candidates: Candidate[] };
        }>().composition;
        const built = c.candidates.find((x) => x.from === 'constructed')!;
        assert.ok(!brief.includes('CN-5000'), 'the model saw names, headers and shapes, never a value');
        if (answer === 'good') assert.deepEqual(built.construction!.plan.origins, ['structure', 'model']);
        else {
          assert.deepEqual(built.construction!.plan.origins, ['structure']);
          assert.ok(built.construction!.plan.overruled.some((o) => o.startsWith('a model read') && o.includes('not followed')));
        }
      } finally {
        await server.stop();
      }
    });
  }
});

/**
 * What the data cannot settle is never passed over: amounts chosen by name only, a direction the data does not decide, and a
 * reference with no column that says whose each row is. Each is a warning; approving needs it acknowledged; the results say what
 * "only in the reference" can and cannot mean. The reference sits on one sheet of a workbook with other sheets.
 */
test('construction: unverified amounts, an undecided direction and an unknown party are warnings a person must acknowledge', async () => {
  const { xlsb } = await import('../../../packages/compiler/test/tabular/xlsb-builder.js');
  await withTempDir('xo-construct-warn-', async (dir) => {
    const { server, base, upload } = await start(dir);
    try {
      // a workbook: a rota on the first sheet, the register (no party column) on the second
      await upload(
        'operations.xlsb',
        xlsb([
          {
            name: 'Rota',
            rows: [
              ['Name', 'Shift', 'Hours'],
              ['Person A', 'Early', 8],
              ['Person B', 'Late', 8],
            ],
          },
          {
            name: 'Register',
            rows: [
              ['Consignment', 'Declared Value'],
              ['CN-50001', 50000],
              ['CN-50002', 70000],
              ['CN-50003', 20000],
              ['CN-90001', 10000],
            ],
          },
        ]),
      );
      // the charges billed have nothing to do with the declared values: no amounts agree
      await upload('alpha_freight_invoice_apr.xlsx', ALPHA_APR);
      await upload('alpha_freight_invoice_may.xlsx', ALPHA_MAY);
      const c = (await server.request('POST', `${base}/compositions`, { goal: 'Check our carrier invoices against the register' })).json<{
        composition: {
          compositionId: string;
          candidates: (Candidate & { construction: { plan: { warnings: string[]; amountVerified: boolean } } })[];
        };
      }>().composition;
      const built = c.candidates.find((x) => x.from === 'constructed')!;
      const p = built.construction.plan;
      assert.equal(p.reference, 'Register', 'found on the workbook’s second sheet');
      assert.equal(p.amountVerified, false);
      assert.ok(
        p.warnings.some((w) => w.startsWith('the amount columns were chosen by their names only')),
        JSON.stringify(p.warnings),
      );
      assert.ok(p.warnings.some((w) => w.startsWith('no column in Register says whose each record is')));

      const refused = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
        digest: built.digest,
        acceptUnscored: true,
      });
      assert.equal(refused.status, 412);
      assert.match(refused.bodyText, /points the data could not settle: .*acknowledgeWarnings: true/);
      const ap = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
        digest: built.digest,
        acceptUnscored: true,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const extId = ap.json<{ extension: { extensionId: string } }>().extension.extensionId;
      const run = (await server.request('POST', `${base}/extensions/${extId}/run`, {})).json<{
        reconciliation: { coverageLabel: string };
      }>();
      assert.match(
        run.reconciliation.coverageLabel,
        /1 record is only in the register; nothing in it says whose they are, so they may belong to parties that sent nothing\./,
      );
    } finally {
      await server.stop();
    }
  });
});

test('construction: when the data does not say which side is the reference, both readings are offered, each with a warning', async () => {
  await withTempDir('xo-construct-dir-', async (dir) => {
    const { server, base, upload } = await start(dir);
    try {
      await upload(
        'ledger_export.xlsx',
        xlsx('L', [
          ['Doc No', 'Value', 'Owner'],
          ['DOC-1001', 10, 'X'],
          ['DOC-1002', 20, 'X'],
          ['DOC-1003', 30, 'Y'],
        ]),
      );
      await upload(
        'bank_lines.xlsx',
        xlsx('B', [
          ['Reference', 'Amount'],
          ['DOC-1001', 10],
          ['DOC-1002', 20],
          ['DOC-1004', 40],
        ]),
      );
      const c = (await server.request('POST', `${base}/compositions`, { goal: 'Reconcile these for me' })).json<{
        composition: { candidates: (Candidate & { construction: { plan: { reference: string; warnings: string[] } } })[] };
      }>().composition;
      const built = c.candidates.filter((x) => x.from === 'constructed');
      assert.deepEqual(new Set(built.map((x) => x.construction.plan.reference)), new Set(['Ledger', 'Bank lines']));
      for (const b of built)
        assert.ok(b.construction.plan.warnings.some((w) => w.startsWith('the data does not say which is the reference')));
      // naming the sides settles it: one design, no direction warning
      const named = (
        await server.request('POST', `${base}/compositions`, { goal: 'Check the bank lines against the ledger export' })
      ).json<{
        composition: { candidates: (Candidate & { construction: { plan: { reference: string; warnings: string[] } } })[] };
      }>().composition;
      const top = named.candidates.find((x) => x.from === 'constructed')!;
      assert.equal(top.construction.plan.reference, 'Ledger');
      assert.ok(!top.construction.plan.warnings.some((w) => w.startsWith('the data does not say')));
    } finally {
      await server.stop();
    }
  });
});
