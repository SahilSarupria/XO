/**
 * K16 — the business map and the organisation model are one picture. A procedure in the organisation's own words ("occupant",
 * "survey", "the lettings team") is linked to the list those words name, the reports it attaches and the people who do it, in a
 * firm no pack describes, with a workbook nobody renamed. Before a person says what the list is, nothing in the files says
 * "occupant", so the process names no list; after, it names the right one, and the organisation's read shows the process too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';
import type { BusinessMap } from '../src/business-map/business-map.js';

const FLATS = xlsx('Sheet1', [
  ['Unit Code', 'Occupier Name', 'Contact', 'Lease Ends', 'Monthly Amount'],
  ['U-101', 'Rhea Kapoor', 'rhea@home.example', '2026-09-30', 1800],
  ['U-102', 'Sam Okafor', 'sam@home.example', '2027-01-31', 2100],
  ['U-103', 'Tara Singh', 'tara@home.example', '2026-12-31', 1650],
  ['U-104', 'Uma Bose', 'uma@home.example', '2027-03-31', 1950],
]);
// the firm's own people: their work addresses share one domain
const STAFF = xlsx('Staff', [
  ['Name', 'Work Email', 'Team'],
  ['Asha', 'asha@flatcare.example', 'Lettings'],
  ['Bilal', 'bilal@flatcare.example', 'Maintenance'],
  ['Chloe', 'chloe@flatcare.example', 'Lettings'],
  ['Dev', 'dev@flatcare.example', 'Accounts'],
  ['Esme', 'esme@flatcare.example', 'Maintenance'],
  ['Farid', 'farid@flatcare.example', 'Accounts'],
]);
const PDF = (s: string) => Buffer.from(`%PDF-1.4 ${s}`);
const PROCEDURE = [
  '# Lease renewals',
  '',
  '| Step | What to do | Done when | Owner |',
  '|---|---|---|---|',
  '| 1 | Write to each occupant whose lease ends within 60 days. | The occupant has the letter. | Lettings team |',
  '| 2 | Attach the occupant’s latest survey. | The survey is attached. | Lettings team |',
  '',
].join('\n');

type Org = {
  organisation: {
    entityTypes: { id: string; name: string; party: string; documents: { filename: string }[] }[];
    documentKinds: { id: string; files: number }[];
  };
  said: string[];
  processes: {
    title: string;
    lists: { name: string; words: string[]; from: string }[];
    people: { role: string; in?: { entityTypeId: string; list: string; column?: string; value?: string; people: number } }[];
  }[];
};

test('K16: the business map names the lists, documents and people a process’s words name, from the organisation model', async () => {
  await withTempDir('xo-k16-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const up = async (name: string, bytes: Uint8Array, folder?: string) => {
        const r = await server.request(
          'POST',
          `${base}/sources?filename=${encodeURIComponent(name)}${folder !== undefined ? `&folder=${encodeURIComponent(folder)}` : ''}`,
          Buffer.from(bytes),
        );
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ sourceId: string }>().sourceId;
      };
      await up('Book1.xlsx', FLATS);
      await up('staff.xlsx', STAFF);
      await up('U-101.pdf', PDF('report one'), 'Inspections');
      await up('U-102.pdf', PDF('report two'), 'Inspections');
      await up('U-104.pdf', PDF('report four'), 'Inspections');
      const proc = await up('lease renewals.md', Buffer.from(PROCEDURE));
      const compiled = await server.request('POST', `${base}/sources/${proc}/compile`);
      assert.equal(compiled.json<{ status: string }>().status, 'succeeded', compiled.bodyText);

      const getMap = async () => {
        const r = await server.request('GET', `${base}/business-map`);
        assert.equal(r.status, 200, r.bodyText);
        return r.json<BusinessMap>();
      };
      // nothing in the files says "occupant": the process names no list yet, and its people are found among the firm's own
      const before = (await getMap()).processes.find((p) => p.sourceId === proc)!;
      assert.equal(before.title, 'Lease renewals');
      assert.deepEqual(before.lists, []);
      const lettings = before.steps.find((s) => s.who !== null)!.who!;
      assert.equal(lettings.role, 'Lettings team');
      assert.deepEqual(
        [lettings.inOrganisation?.list, lettings.inOrganisation?.column, lettings.inOrganisation?.value, lettings.inOrganisation?.people],
        ['Staff', 'Team', 'Lettings', 2],
      );

      // a person says what the list's rows are and what the reports are called
      const o = (await server.request('GET', `${base}/organisation`)).json<Org>();
      const flats = o.organisation.entityTypes.find((e) => e.documents.some((d) => d.filename === 'Book1.xlsx'))!;
      assert.equal(o.organisation.entityTypes.find((e) => e.name === 'Staff')?.party, 'internal');
      const reports = o.organisation.documentKinds.find((k) => k.files === 3)!;
      const named = await server.request('POST', `${base}/organisation/answers`, {
        about: 'entity-type',
        entityTypeId: flats.id,
        name: 'Flats',
        aliases: ['occupant'],
      });
      assert.equal(named.status, 201, named.bodyText);
      const kind = await server.request('POST', `${base}/organisation/answers`, {
        about: 'document-kind',
        documentKindId: reports.id,
        aliases: ['survey'],
        owner: { entityTypeId: flats.id },
      });
      assert.equal(kind.status, 201, kind.bodyText);

      // the same process now links to the list its words name, as the person said, with what XO reads in it
      const m = await getMap();
      const p = m.processes.find((x) => x.sourceId === proc)!;
      assert.deepEqual(
        p.lists.map((l) => [l.name, l.words, l.from, l.records]),
        [['Flats', ['occupant'], 'confirmed', 4]],
      );
      assert.ok(
        p.lists[0]!.roles.some((r) => r.header === 'Contact' && r.role === 'email'),
        JSON.stringify(p.lists[0]!.roles),
      );
      assert.deepEqual(
        p.documentKinds.map((d) => [d.words, d.from, d.files, d.belongTo]),
        [[['survey'], 'confirmed', 3, 'Flats']],
      );
      // composing works on each occupant: the organisation's own word for the list
      assert.equal(m.candidates.find((c) => c.processId === p.processId)?.goal.forEach, 'occupant');

      // and the organisation's read shows the process: one picture
      const after = (await server.request('GET', `${base}/organisation`)).json<Org>();
      const shown = after.processes.find((x) => x.title === 'Lease renewals')!;
      assert.deepEqual(
        shown.lists.map((l) => l.name),
        ['Flats'],
      );
      assert.deepEqual(
        shown.people.map((x) => [x.role, x.in?.list, x.in?.column, x.in?.value, x.in?.people]),
        [['Lettings team', 'Staff', 'Team', 'Lettings', 2]],
      );
      assert.ok(
        after.said.some((s) => /“Lease renewals” works on Flats and .+; done by Lettings team \(2 of Staff by “Team”\)/.test(s)),
        after.said.join(' | '),
      );
    } finally {
      await server.stop();
    }
  });
});
