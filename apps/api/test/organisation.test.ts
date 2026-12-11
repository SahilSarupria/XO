/**
 * ADR 0091 end to end, in a domain no pack or other test describes (a firm that maintains rented flats), with a workbook nobody
 * renamed: XO's model of the organisation, what it asks, what a person tells it, and what approving a workflow teaches it.
 *
 *   - Structure alone: the flats list (its key, who it reaches), the inspection reports and whose they are, what XO cannot tell.
 *   - A goal in the organisation's own words ("occupant", "survey") that no file or header holds reads the wrong list; after a
 *     person says what the list's rows are and what the reports are called, the same goal reads the right list and attaches each
 *     flat's own report.
 *   - Approving a workflow teaches the goal's words; forgetting a statement retires it with history.
 *   - The workspace's model names an unnamed list from its headers only, once per layout, as a guess to confirm.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScriptableTestProvider } from '@xo/ai-core';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const FLATS = xlsx('Sheet1', [
  ['Unit Code', 'Occupier Name', 'Contact', 'Lease Ends', 'Monthly Amount'],
  ['U-101', 'Rhea Kapoor', 'rhea@home.example', '2026-09-30', 1800],
  ['U-102', 'Sam Okafor', 'sam@home.example', '2027-01-31', 2100],
  ['U-103', 'Tara Singh', 'tara@home.example', '2026-12-31', 1650],
  ['U-104', 'Uma Bose', 'uma@home.example', '2027-03-31', 1950],
]);
// more rows than the flats, so a reader going by size alone takes this list
const CONTRACTORS = xlsx('Contractors', [
  ['Firm', 'Trade Email', 'Rate'],
  ['Brightwire', 'jobs@brightwire.example', 40],
  ['Pipeworks', 'desk@pipeworks.example', 45],
  ['Roofline', 'hello@roofline.example', 50],
  ['Glazeright', 'team@glazeright.example', 38],
  ['Paintpro', 'ops@paintpro.example', 30],
  ['Lockfast', 'call@lockfast.example', 35],
]);
const PDF = (s: string) => Buffer.from(`%PDF-1.4 ${s}`);

type Org = {
  organisation: {
    entityTypes: {
      id: string;
      name: string;
      nameFrom: string;
      nameUninformative: boolean;
      key?: string;
      layout: string[];
      documents: { filename: string }[];
      aliases: { word: string; from: string }[];
      confirmed: boolean;
    }[];
    documentKinds: {
      id: string;
      name: string;
      files: number;
      belongsTo?: { entityTypeId: string; columns: string[]; recordsWithFile: number };
    }[];
    vocabulary: { word: string; refersTo: { kind: string; id: string }; from: string }[];
    questions: { kind: string; about: { entityTypeId?: string; documentKindId?: string }; question: string }[];
  };
  said: string[];
  statements: { claimId: string; predicate: string; text: string }[];
};
type Design = {
  designId: string;
  digest: string;
  trace: {
    evidence: string[];
    warnings: string[];
    plan?: { stages?: { op: string; layout?: string[]; columns?: string[] }[] };
    preview?: { to: string[]; attachments: { name: string }[] }[];
    understood?: { entity?: { word?: string }; documentKind?: { word?: string } };
  };
};

async function firm(server: TestServer) {
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const up = async (name: string, bytes: Uint8Array, folder?: string) => {
    const r = await server.request(
      'POST',
      `${base}/sources?filename=${encodeURIComponent(name)}${folder !== undefined ? `&folder=${encodeURIComponent(folder)}` : ''}`,
      Buffer.from(bytes),
    );
    assert.equal(r.status, 201, r.bodyText);
  };
  await up('Book1.xlsx', FLATS);
  await up('contractors.xlsx', CONTRACTORS);
  await up('U-101.pdf', PDF('report one'), 'Inspections');
  await up('U-102.pdf', PDF('report two'), 'Inspections');
  await up('U-104.pdf', PDF('report four'), 'Inspections');
  await up('fire safety notice.pdf', PDF('notice'));
  return base;
}

const org = async (server: TestServer, base: string) => {
  const r = await server.request('GET', `${base}/organisation`);
  assert.equal(r.status, 200, r.bodyText);
  return r.json<Org>();
};
const flatsOf = (o: Org) => o.organisation.entityTypes.find((e) => e.documents.some((d) => d.filename === 'Book1.xlsx'))!;
const reportsOf = (o: Org) => o.organisation.documentKinds.find((k) => k.name === 'Inspections' || k.files === 3)!;

test('organisation: understood from structure, corrected by a person, then goals in its own words read the right things', async () => {
  await withTempDir('xo-organisation-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const base = await firm(server);
      const before = await org(server, base);
      const flats = flatsOf(before);
      assert.equal(flats.nameUninformative, true);
      assert.equal(flats.key, 'Unit Code');
      const reports = reportsOf(before);
      assert.equal(reports.files, 3);
      assert.equal(reports.belongsTo?.entityTypeId, flats.id);
      assert.deepEqual(reports.belongsTo?.columns, ['Unit Code']);
      assert.ok(
        before.organisation.questions.some((q) => q.kind === 'name-things' && q.about.entityTypeId === flats.id),
        JSON.stringify(before.organisation.questions),
      );
      assert.ok(
        before.said.some((s) => s.includes('each told apart by “Unit Code”')),
        before.said.join(' | '),
      );

      // the organisation's own words are nowhere in its files: the plan reads the wrong list
      const goal = 'Email each occupant their survey';
      const blind = await server.request('POST', `${base}/workflow-designs`, { goal });
      assert.equal(blind.status, 201, blind.bodyText);
      const read = blind.json<{ designs: Design[] }>().designs[0]!.trace.plan?.stages?.find((s) => s.op === 'records')?.layout;
      assert.notDeepEqual(read, flats.layout, 'without the organisation’s words XO cannot know which list is meant');

      // a person says what the rows are and what the reports are called
      const named = await server.request('POST', `${base}/organisation/answers`, {
        about: 'entity-type',
        entityTypeId: flats.id,
        name: 'Flats',
        aliases: ['occupant', 'tenancy'],
      });
      assert.equal(named.status, 201, named.bodyText);
      const kind = await server.request('POST', `${base}/organisation/answers`, {
        about: 'document-kind',
        documentKindId: reports.id,
        aliases: ['survey'],
        owner: { entityTypeId: flats.id },
      });
      assert.equal(kind.status, 201, kind.bodyText);
      const after = kind.json<Org>();
      const nowFlats = flatsOf(after);
      assert.equal(nowFlats.name, 'Flats');
      assert.equal(nowFlats.confirmed, true);
      assert.ok(!after.organisation.questions.some((q) => q.kind === 'name-things' && q.about.entityTypeId === flats.id));
      assert.equal(after.statements.length, 2);
      assert.ok(after.statements.every((s) => s.predicate.startsWith('xo-org:')));

      const made = await server.request('POST', `${base}/workflow-designs`, { goal });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: Design[] }>().designs[0]!;
      assert.deepEqual(d.trace.plan?.stages?.find((s) => s.op === 'records')?.layout, flats.layout);
      assert.deepEqual(d.trace.plan?.stages?.find((s) => s.op === 'match_files')?.columns, ['Unit Code']);
      assert.deepEqual(
        d.trace.preview?.map((m) => [m.to[0], m.attachments.map((a) => a.name)]),
        [
          ['rhea@home.example', ['U-101.pdf']],
          ['sam@home.example', ['U-102.pdf']],
          ['uma@home.example', ['U-104.pdf']],
        ],
      );
      assert.ok(
        d.trace.evidence.some((e) => e.includes('“occupant” is what your organisation calls Flats, as a person confirmed')),
        d.trace.evidence.join(' | '),
      );

      // forgetting the name brings the question back, with history kept in the knowledge base
      const claim = after.statements.find((s) => s.predicate === 'xo-org:entity-type')!;
      const gone = await server.request('DELETE', `${base}/organisation/statements/${claim.claimId}`);
      assert.equal(gone.status, 200, gone.bodyText);
      const forgot = gone.json<Org>();
      assert.equal(flatsOf(forgot).nameUninformative, true);
      assert.equal(forgot.statements.length, 1);
      assert.equal((await server.request('DELETE', `${base}/organisation/statements/${claim.claimId}`)).status, 404);
      const audit = await server.request('GET', `${base}/audit/events`);
      for (const e of ['organisation.answered', 'organisation.forgotten']) assert.ok(audit.bodyText.includes(e), e);
    } finally {
      await server.stop();
    }
  });
});

test('organisation: approving a workflow teaches the goal’s words, used next time without being asked', async () => {
  await withTempDir('xo-organisation-learn-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const base = await firm(server);
      const flats = flatsOf(await org(server, base));
      // "unit" is in a header and "inspection" is the reports' folder, so the goal's own words find them; neither is known yet
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Send each unit their inspection' });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: Design[] }>().designs[0]!;
      assert.deepEqual(d.trace.plan?.stages?.find((s) => s.op === 'records')?.layout, flats.layout);
      assert.equal(d.trace.understood?.entity?.word, 'unit');
      assert.equal(d.trace.understood?.documentKind?.word, 'inspection');
      assert.ok(
        d.trace.evidence.some((e) => e.includes('using this workflow teaches XO the word')),
        d.trace.evidence.join(' | '),
      );
      const ok = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ok.status, 201, ok.bodyText);
      const o = await org(server, base);
      assert.ok(
        o.organisation.vocabulary.some((v) => v.word === 'unit' && v.refersTo.id === flats.id && v.from === 'learned'),
        JSON.stringify(o.organisation.vocabulary),
      );
      assert.ok(o.organisation.vocabulary.some((v) => v.word === 'inspection' && v.from === 'learned'));
      assert.equal(o.statements.filter((s) => s.predicate === 'xo-org:term').length, 2);
      // the next goal with the same words says how it knew them
      const again = await server.request('POST', `${base}/workflow-designs`, { goal: 'Email each unit their inspection' });
      const d2 = again.json<{ designs: Design[] }>().designs[0]!;
      assert.ok(
        d2.trace.evidence.some((e) => e.includes('“unit” is what your organisation calls') && e.includes('an approved workflow taught XO')),
        d2.trace.evidence.join(' | '),
      );
      const audit = await server.request('GET', `${base}/audit/events`);
      assert.ok(audit.bodyText.includes('organisation.learned'));
    } finally {
      await server.stop();
    }
  });
});

test('organisation: the model names an unnamed list from its headers only, once, as a guess a person confirms', async () => {
  const answer = (id: string) => JSON.stringify({ lists: [{ id, name: 'rental units', alsoCalled: ['flat', 'occupant'] }] });
  await withTempDir('xo-organisation-guess-', async (dir) => {
    let script: ScriptableTestProvider | undefined;
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? script : undefined) });
    try {
      const base = await firm(server);
      const flats = flatsOf(await org(server, base));
      script = new ScriptableTestProvider('ollama', [
        {
          kind: 'success',
          response: { text: answer(flats.id), usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'l', finishReason: 'stop' },
        },
      ]);
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });
      const g = await server.request('POST', `${base}/organisation/guesses`, {});
      assert.equal(g.status, 200, g.bodyText);
      const o = g.json<Org & { named: number }>();
      assert.equal(o.named, 1);
      const guessed = flatsOf(o);
      assert.equal(guessed.name, 'rental units');
      assert.equal(guessed.nameFrom, 'guessed');
      assert.ok(o.organisation.questions.some((q) => q.kind === 'confirm-guess' && q.about.entityTypeId === flats.id));
      // it saw the headers and their roles, never a value
      const sent = JSON.stringify(script.callLog[0]);
      assert.ok(sent.includes('Unit Code'));
      for (const v of ['U-101', 'Rhea', 'rhea@home.example', '1800', 'Book1']) assert.ok(!sent.includes(v), `the model saw “${v}”`);
      // asked once per layout
      const again = await server.request('POST', `${base}/organisation/guesses`, {});
      assert.equal(again.json<{ named: number }>().named, 0);
      assert.equal(script.callLog.length, 1);
    } finally {
      await server.stop();
    }
  });
});

test('organisation: answers are checked before anything is written', async () => {
  await withTempDir('xo-organisation-checks-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const base = await firm(server);
      const bad = async (body: unknown, why: RegExp) => {
        const r = await server.request('POST', `${base}/organisation/answers`, body);
        assert.equal(r.status, 400, r.bodyText);
        assert.match(r.json<{ error: { message: string } }>().error.message, why);
      };
      await bad({ about: 'nothing' }, /"about"/);
      await bad({ about: 'entity-type', entityTypeId: 'et_nope' }, /entityTypeId/);
      await bad({ about: 'entity-type', entityTypeId: 'et_0123456789abcdef', name: 'X' }, /no list/);
      const flats = flatsOf(await org(server, base));
      await bad({ about: 'entity-type', entityTypeId: flats.id }, /say what the rows are/);
      await bad({ about: 'entity-type', entityTypeId: flats.id, aliases: 'x' }, /list of up to 20 words/);
      const reports = reportsOf(await org(server, base));
      await bad({ about: 'document-kind', documentKindId: reports.id, shared: true, owner: { entityTypeId: flats.id } }, /either shared/);
      await bad({ about: 'relationship', relationshipId: 'rel_0123456789abcdef', status: 'maybe' }, /"status"/);
      const shared = await server.request('POST', `${base}/organisation/answers`, {
        about: 'document-kind',
        documentKindId: reports.id,
        shared: true,
      });
      assert.equal(shared.status, 201, shared.bodyText);
      const k = reportsOf(shared.json<Org>());
      assert.equal(k.belongsTo, undefined);
    } finally {
      await server.stop();
    }
  });
});
