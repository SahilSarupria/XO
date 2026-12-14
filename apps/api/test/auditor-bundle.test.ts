/**
 * V5 — the auditor's bundle: signed history, rules, approvals, model calls and masked fields, verified offline by a script that
 * needs only Node; any change to it is caught.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
// @ts-expect-error a plain .mjs script with no types: it is what an auditor runs
import { verifyAuditorBundle } from '../../../scripts/verify-auditor-bundle.mjs';

const VERIFIER = join(import.meta.dirname, '../../../scripts/verify-auditor-bundle.mjs');

test('V5: an auditor’s bundle exports every section, verifies offline, and any change is caught', async () => {
  await withTempDir('xo-v5-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request(
        'POST',
        `${base}/sources?filename=customers.csv`,
        Buffer.from('Customer,Email,Balance\nCorner Cafe,cafe@corner.example,1200\nHill Deli,deli@hill.example,800\n'),
      );
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Email every customer their balance' });
      const d = made.json<{ designs: { designId: string; digest: string }[] }>().designs[0]!;
      assert.equal(
        (await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true }))
          .status,
        201,
      );
      const r = await server.request('GET', `${base}/audit/auditor-bundle`);
      assert.equal(r.status, 200, r.bodyText);
      const bundle = r.json<{
        format: string;
        sections: {
          history: { entries: unknown[] };
          rules: { workflowsFromGoals: { goal: string; digest: string }[] };
          approvals: { event: string }[];
          maskedFields: { note: string };
        };
        signature: { keyId: string };
      }>();
      assert.equal(bundle.format, 'xo.auditor-bundle.v1');
      assert.ok(bundle.sections.history.entries.length > 0);
      assert.equal(bundle.sections.rules.workflowsFromGoals[0]!.goal, 'Email every customer their balance');
      assert.ok(
        bundle.sections.approvals.some((a) => /approv/.test(a.event)),
        JSON.stringify(bundle.sections.approvals),
      );
      assert.match(bundle.sections.maskedFields.note, /no masked value/);
      assert.ok(!r.bodyText.includes('cafe@corner.example'), 'no value of the data is in it');

      // offline: the script on its own, in a fresh process, with the key id the operator gives out of band
      const file = join(dir, 'bundle.json');
      writeFileSync(file, r.bodyText);
      const out = execFileSync(process.execPath, [VERIFIER, file, '--key-id', bundle.signature.keyId], { encoding: 'utf8' });
      assert.match(out, /The bundle verifies\./);
      assert.match(out, /the Ed25519 signature verifies/);

      // tampering with any part is caught
      const t1 = JSON.parse(r.bodyText);
      t1.sections.rules.workflowsFromGoals[0].goal = 'Something else';
      assert.deepEqual(verifyAuditorBundle(t1).problems, ['section "rules" does not match its digest']);
      const t2 = JSON.parse(r.bodyText);
      t2.sections.history.entries[0].result = 'failed';
      t2.digests.history = `sha256:${(await import('node:crypto')).createHash('sha256').update(canonicalJson(t2.sections.history)).digest('hex')}`;
      const p2 = verifyAuditorBundle(t2).problems as string[];
      assert.ok(p2.includes('the signature does not verify'), p2.join(' | '));
      assert.ok(
        p2.some((p) => /chain is broken at entry/.test(p)),
        p2.join(' | '),
      );
      assert.deepEqual(verifyAuditorBundle(JSON.parse(r.bodyText), 'f'.repeat(32)).problems, [
        `the key id is not the one you were given (${'f'.repeat(32)})`,
      ]);
      let failed = false;
      try {
        const bad = join(dir, 'bad.json');
        writeFileSync(bad, JSON.stringify(t1));
        execFileSync(process.execPath, [VERIFIER, bad], { encoding: 'utf8' });
      } catch {
        failed = true;
      }
      assert.ok(failed, 'the script exits non-zero on a changed bundle');
    } finally {
      await server.stop();
    }
  });
});

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}
