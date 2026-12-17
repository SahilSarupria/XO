/**
 * K17 — through the API, a workspace with 100 lists and 50,000 files: modelled in full by `GET /organisation` within ten minutes,
 * and served to a second process from the shared model without deriving it again. The workspace is seeded straight into its
 * source store (uploading 50,000 files one request at a time would measure the upload, not the model), so it runs only when asked:
 *
 *   XO_SCALE_TESTS=1 node --import tsx --test apps/api/test/organisation-scale.test.ts
 *
 * The same model at the same size is derived on every test run by packages/understanding/test/organisation-scale.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FsSourceStore } from '../src/sources/fs-source-store.js';
import { invalidateOrganisation } from '../src/organisation/organisation.js';
import { workspaceSourcesStore } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';

const WORDS = [
  'Alpha',
  'Bravo',
  'Cedar',
  'Delta',
  'Ember',
  'Fjord',
  'Grove',
  'Harbor',
  'Iris',
  'Juniper',
  'Kestrel',
  'Lumen',
  'Maple',
  'Nimbus',
  'Onyx',
  'Pine',
  'Quartz',
  'Raven',
  'Sage',
  'Tundra',
];
const noun = (i: number) => `${WORDS[i % 20]}${WORDS[Math.floor(i / 20) % 20]}`;
const KINDS = ['contract', 'statement', 'letter', 'report', 'scan'];

type Org = {
  organisation: {
    entityTypes: { id: string; records: number }[];
    relationships: unknown[];
    documentKinds: { files: number; belongsTo?: { entityTypeId: string; records: number; recordsWithFile: number } }[];
  };
};

test(
  'K17: 100 lists and 50,000 files modelled through the API within ten minutes, then served to a second process',
  { skip: process.env['XO_SCALE_TESTS'] === '1' ? false : 'set XO_SCALE_TESTS=1 to run', timeout: 1_800_000 },
  async () => {
    await withTempDir('xo-org-scale-', async (dir) => {
      const server = await TestServer.start({ workspaceDataDir: dir });
      try {
        const w = (await server.request('POST', '/workspaces', {})).json<WorkspaceRecord>();
        const store = new FsSourceStore(workspaceSourcesStore(w, { dataRootDir: dir }));
        const seeded = Date.now();
        for (let i = 0; i < 100; i++) {
          const n = i < 10 ? 5000 : 400;
          const lines = [
            [
              `${noun(i)} ID`,
              `${noun(i)} Name`,
              'Email',
              `${noun(i)} Status`,
              `Amount ${i}`,
              `Opened ${i}`,
              ...(i > 0 ? [`${noun(i - 1)} Ref`] : []),
            ].join(','),
          ];
          for (let r = 0; r < n; r++)
            lines.push(
              [
                `K${i}-${10000 + r}`,
                `${WORDS[r % 20]} ${WORDS[(r * 7 + i) % 20]} ${r}`,
                `p${r}.${i}@co${i % 5}.example`,
                r % 3 === 0 ? 'Open' : 'Closed',
                String(100 + ((r * 37) % 900)),
                `2026-0${1 + (r % 9)}-1${r % 9}`,
                ...(i > 0 ? [`K${i - 1}-${10000 + (r % 400)}`] : []),
              ].join(','),
            );
          const made = await store.create(w.workspaceId, 'seed', {
            originalFilename: `${noun(i)} register.csv`,
            mediaType: 'text/csv',
            extension: '.csv',
            bytes: Buffer.from(`${lines.join('\n')}\n`),
          });
          assert.ok(made.ok);
        }
        for (let k = 0; k < 10; k++)
          for (let j = 0; j < 5000; j++) {
            const made = await store.create(w.workspaceId, 'seed', {
              originalFilename: `K${k}-${10000 + j} ${KINDS[k % 5]}.pdf`,
              mediaType: 'application/pdf',
              extension: '.pdf',
              bytes: Buffer.from(`%PDF-1.4 ${k}-${j}`),
              origin: { kind: 'upload', folder: `${noun(k)} papers` },
            });
            assert.ok(made.ok);
          }
        console.log(`K17 API scale: seeded 100 lists and 50,000 files in ${((Date.now() - seeded) / 1000).toFixed(0)} s`);

        const started = Date.now();
        const r = await server.request('GET', `/workspaces/${w.workspaceId}/organisation`);
        const ms = Date.now() - started;
        assert.equal(r.status, 200, r.bodyText.slice(0, 500));
        console.log(`K17 API scale: GET /organisation derived the model in ${(ms / 1000).toFixed(1)} s`);
        assert.ok(ms < 600_000, `${ms} ms`);
        const m = r.json<Org>().organisation;
        assert.equal(m.entityTypes.length, 100);
        assert.equal(m.relationships.length, 99);
        assert.equal(m.documentKinds.length, 10);
        for (const k of m.documentKinds) {
          assert.equal(k.files, 5000);
          assert.equal(k.belongsTo?.records, 5000);
          assert.equal(k.belongsTo?.recordsWithFile, 5000);
        }

        // a second process: nothing in memory; the shared model is served
        invalidateOrganisation(w.workspaceId);
        const again = Date.now();
        const r2 = await server.request('GET', `/workspaces/${w.workspaceId}/organisation`);
        const ms2 = Date.now() - again;
        assert.equal(r2.status, 200);
        console.log(`K17 API scale: a second process served the shared model in ${(ms2 / 1000).toFixed(1)} s`);
        assert.equal(r2.json<Org>().organisation.entityTypes.length, 100);
        assert.ok(ms2 < ms, `serving the shared model (${ms2} ms) is quicker than deriving it (${ms} ms)`);
      } finally {
        await server.stop();
      }
    });
  },
);
