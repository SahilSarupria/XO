/**
 * K3 — the two questions XO asks about lists that could not be answered before: which column tells one row from another (or that
 * no single column does), and whether two lists hold the same things. Each answer is approved knowledge the model reflects: the key
 * it names is used, "none" stops the question, and two lists said to be the same are linked and share their words.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

type Org = {
  organisation: {
    entityTypes: {
      id: string;
      name: string;
      key?: string;
      keyFrom?: string;
      noKey?: boolean;
      sameAs?: string[];
      aliases: { word: string }[];
    }[];
    questions: { kind: string; about: { entityTypeId?: string; otherEntityTypeId?: string }; suggestions: string[] }[];
  };
  statements: { text: string }[];
};

const VISITS = [
  'Visitor,Site,Visited On,Ref',
  'Ana,North,2026-01-02,V-1',
  'Ben,South,2026-01-02,V-2',
  'Ana,North,2026-01-04,V-3',
  'Cal,East,2026-01-04,',
  'Ben,South,2026-01-06,V-5',
  'Dee,West,2026-01-06,V-6',
].join('\n');
const MEMBERS = [
  'Member No,Name,City',
  'M-1,Ana Roy,Pune',
  'M-2,Ben Das,Pune',
  'M-3,Cal Iyer,Delhi',
  'M-4,Dee Shah,Delhi',
  'M-5,Eva Sen,Goa',
].join('\n');
const ROSTER = [
  'Member No,Name,Team',
  'M-1,Ana Roy,Red',
  'M-2,Ben Das,Red',
  'M-3,Cal Iyer,Blue',
  'M-4,Dee Shah,Blue',
  'M-5,Eva Sen,Blue',
].join('\n');

test('K3: “which column tells the rows apart” and “are these the same things” are answered, and the model reflects it', async () => {
  await withTempDir('xo-k3-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      for (const [name, csv] of [
        ['visits.csv', VISITS],
        ['members.csv', MEMBERS],
        ['roster.csv', ROSTER],
      ])
        await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(`${csv}\n`));
      const org = async () => (await server.request('GET', `${base}/organisation`)).json<Org>();
      const answer = (b: Record<string, unknown>) => server.request('POST', `${base}/organisation/answers`, b);

      let o = await org();
      const noKey = o.organisation.questions.find((q) => q.kind === 'no-key');
      assert.ok(noKey !== undefined, JSON.stringify(o.organisation.questions));
      const visits = noKey.about.entityTypeId!;
      assert.ok(noKey.suggestions.includes('Ref'), noKey.suggestions.join(', '));
      // a column that repeats cannot tell rows apart
      const repeats = await answer({ about: 'key', entityTypeId: visits, column: 'Visitor' });
      assert.equal(repeats.status, 400);
      assert.match(repeats.bodyText, /repeats on some rows/);
      assert.equal((await answer({ about: 'key', entityTypeId: visits, column: 'Colour' })).status, 400);
      // the person names the key: it is used, and the question is not asked again
      const named = await answer({ about: 'key', entityTypeId: visits, column: 'ref' });
      assert.equal(named.status, 201, named.bodyText);
      o = await org();
      const v = o.organisation.entityTypes.find((e) => e.id === visits)!;
      assert.deepEqual([v.key, v.keyFrom], ['Ref', 'confirmed']);
      assert.equal(
        o.organisation.questions.some((q) => q.kind === 'no-key' && q.about.entityTypeId === visits),
        false,
      );
      assert.ok(o.statements.some((s) => s.text.includes('told apart by “Ref”')));
      // "no single column does" replaces it: no key, and still not asked
      assert.equal((await answer({ about: 'key', entityTypeId: visits, column: null })).status, 201);
      o = await org();
      const none = o.organisation.entityTypes.find((e) => e.id === visits)!;
      assert.deepEqual([none.key, none.noKey], [undefined, true]);
      assert.equal(
        o.organisation.questions.some((q) => q.kind === 'no-key' && q.about.entityTypeId === visits),
        false,
      );
      assert.equal(o.statements.filter((s) => /told apart|tells the rows/.test(s.text)).length, 1, 'the earlier answer was replaced');

      const same = o.organisation.questions.find((q) => q.kind === 'same-things');
      assert.ok(same !== undefined, JSON.stringify(o.organisation.questions));
      const [a, b] = [same.about.entityTypeId!, same.about.otherEntityTypeId!];
      assert.equal((await answer({ about: 'same-things', entityTypeId: a, otherEntityTypeId: a, same: true })).status, 400);
      assert.equal((await answer({ about: 'same-things', entityTypeId: a, otherEntityTypeId: b, same: 'yes' })).status, 400);
      assert.equal((await answer({ about: 'same-things', entityTypeId: a, otherEntityTypeId: b, same: true })).status, 201);
      o = await org();
      const ea = o.organisation.entityTypes.find((e) => e.id === a)!;
      const eb = o.organisation.entityTypes.find((e) => e.id === b)!;
      assert.deepEqual([ea.sameAs, eb.sameAs], [[b], [a]]);
      assert.ok(
        ea.aliases.some((x) => x.word === eb.name.toLowerCase()),
        'the other list’s name is a word for these things',
      );
      assert.equal(
        o.organisation.questions.some((q) => q.kind === 'same-things'),
        false,
      );
      // said the other way, in the other order: replaced, unlinked, and still not asked
      assert.equal((await answer({ about: 'same-things', entityTypeId: b, otherEntityTypeId: a, same: false })).status, 201);
      o = await org();
      assert.equal(o.organisation.entityTypes.find((e) => e.id === a)!.sameAs, undefined);
      assert.equal(
        o.organisation.questions.some((q) => q.kind === 'same-things'),
        false,
      );
      assert.equal(o.statements.filter((s) => /same things|different things/.test(s.text)).length, 1);
    } finally {
      await server.stop();
    }
  });
});
