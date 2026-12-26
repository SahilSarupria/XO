// ADR 0115 to 0117: a person sets a rule aside for one row and says why, and the next one is asked with what was decided before;
// an account that changed holds back what would use it until somebody confirms it; and one page says what was settled with a company.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { companySubject } from '../src/know-how/service.js';
import { exceptionsFor, rowDigest } from '../src/precedents/service.js';
import type { Policy } from '../src/organisation/policies.js';
import type { WorkspaceDataConfig } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { DECISION, GOAL, KEY, policyDesk, renewalDesk, type App, type Run } from './fixtures/renewal-world.js';
import { TestServer, withTempDir } from './test-helpers.js';

type Ok = <T = Record<string, any>>(method: string, path: string, body?: unknown, as?: Record<string, string>) => Promise<T>;
const caller =
  (server: TestServer): Ok =>
  async <T>(method: string, path: string, body?: unknown, as: Record<string, string> = {}): Promise<T> => {
    const r = await server.request(method, path, body as never, as);
    assert.ok(r.status === 200 || r.status === 201, `${method} ${path} → ${r.status}: ${r.bodyText}`);
    return r.json<T>();
  };
const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/** One list, one decision an installed XO gives, and one change in another system: the workflow the rules stand over. */
async function renewals(
  run: (x: {
    server: TestServer;
    dir: string;
    ok: Ok;
    ws: string;
    quotes: () => string[];
    go: () => Promise<any>;
    why: (runId: string) => Promise<string>;
  }) => Promise<void>,
  list: string,
) {
  const desk = policyDesk();
  await new Promise<void>((r) => desk.server.listen(0, '127.0.0.1', () => r()));
  const port = (desk.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-exceptions-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/cb',
        },
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ok = caller(server);
        const ws = (await ok('POST', '/workspaces', { name: 'Northside' }))['workspaceId'] as string;
        const base = `/workspaces/${ws}`;
        await ok('POST', `${base}/sources?filename=policies.csv`, Buffer.from(list));
        const pkg = await ok('POST', `${base}/registry/packages`, await renewalDesk('1.2.0'));
        await ok('POST', `${base}/library/installs`, { packageId: pkg['id'] });
        const { application } = await ok<{ application: App }>('POST', `${base}/applications`, {
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'header', header: 'X-PolicyDesk-Key' },
          key: KEY,
        });
        for (const [id, sample] of [
          ['find_quote', { reference: 'P-0000' }],
          ['create_quote', { reference: 'P-TEST', name: 'Test', email: 'test@mail.example' }],
        ] as const) {
          const at = `${base}/integrations/${application.integrationId}/operations/${application.operations.find((o) => o.id === id)!.operationId}/verify`;
          const first = await ok('POST', at, { sample });
          if (first['verified'] !== true) assert.equal((await ok('POST', at, { sample, confirm: first['digest'] }))['verified'], true);
        }
        desk.state.quotes.clear();
        desk.state.posts.length = 0;
        const design = (await ok('POST', `${base}/workflow-designs`, { goal: GOAL }))['designs'][0];
        const wf = (
          await ok('POST', `${base}/workflow-designs/${design.designId}/approve`, { digest: design.digest, acknowledgeWarnings: true })
        )['workflow'].workflowId;
        const W = `${base}/constructed-workflows/${wf}`;
        const why = async (runId: string) =>
          JSON.stringify((await ok('GET', `${W}/runs/${runId}/explain`))['rows'].flatMap((r: any) => r.leftOut ?? []));
        const go = async (): Promise<Run> => {
          const r = (await ok<{ run: Run }>('POST', `${W}/runs`, {})).run;
          const w = r.waitingFor[0];
          if (w === undefined) return r;
          return (await ok<{ run: Run }>('POST', `${W}/runs/${w.runId}/approvals/${w.approvalId}`, { action: 'approve', digest: w.digest }))
            .run;
        };
        await run({ server, dir, ok, ws, quotes: () => [...desk.state.quotes.keys()].sort(), go, why });
      } finally {
        await server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
}
const LIST =
  'Policy No,Holder,Email,Claims Last Year,Days To Renewal\n' +
  'P-1001,Asha Rao,asha@mail.example,0,12\n' +
  'P-1002,Ben Ortiz,ben@mail.example,4,20\n' +
  'P-1005,Eli Park,eli@mail.example,1,25\n';

test('a rule that asks a person is set aside for one row, with the reason; the reason is there the next time; a no is not asked again', async () => {
  await renewals(async ({ server, dir, ok, ws, quotes, go, why }) => {
    const base = `/workspaces/${ws}`;
    const rule = {
      name: 'Look at claims',
      effect: 'review',
      applies: { kind: 'capability', id: DECISION },
      when: 'claims_last_year >= 1',
      because: 'a claim can mean trouble',
    };
    await ok('POST', `${base}/organisation/policies`, rule);
    // a company XO knows: the row that names it says whom the exception was for
    await ok('POST', `${base}/agreements/terms`, { terms: [{ party: 'Eli Park', rate: 10, from: '2026-01-01', basis: { kind: 'said' } }] });
    await go();
    assert.deepEqual(quotes(), ['P-1001']);
    const seen = await ok('GET', `${base}/precedents`);
    assert.deepEqual(
      seen['waiting'].map((w: any) => [w.label.includes('Eli') || w.label.includes('P-1005'), w.facts, w.company, w.before.length]).sort(),
      [
        [false, { claims_last_year: 4 }, null, 0],
        [true, { claims_last_year: 1 }, 'Eli Park', 0],
      ],
    );
    const [ben, eli] = [4, 1].map((n) => seen['waiting'].find((w: any) => w.facts.claims_last_year === n));
    const say = (w: any, b: object) => server.request('POST', `${base}/precedents`, { rule: w.rule, row: w.row, runId: w.runId, ...b });
    assert.equal((await say(eli, { say: 'go_ahead' })).status, 400, 'an exception has a reason');
    assert.equal((await say(eli, { say: 'go_ahead', why: 'The claim was a windscreen' })).status, 201);
    assert.equal((await say(eli, { say: 'no', why: 'again' })).status, 404, 'decided once');
    assert.equal((await say(ben, { say: 'no', why: 'Four claims in a year is too many' })).status, 201);
    assert.deepEqual((await ok('GET', `${base}/precedents`))['waiting'], []);

    // the next run does what was allowed, under its own approval, and says why the other was not
    const second = await go();
    assert.deepEqual(quotes(), ['P-1001', 'P-1005']);
    assert.deepEqual(
      second.outcome.gaps.map((g: any) => [g.reason, g.count]),
      [
        ['left for a person', 1],
        ['not done, because a person said no', 1],
      ],
    );
    assert.match(await why(second.runId), /said no: Four claims in a year is too many/);
    assert.deepEqual((await ok('GET', `${base}/precedents`))['waiting'], [], 'neither is asked about again');
    // it covered that row with those values: one claim more is another question; another rule, or the same one reworded, asks for itself
    const at = {
      workspace: { workspaceId: ws, identityId: 'test-identity', name: 'Northside' } as WorkspaceRecord,
      dataConfig: { dataRootDir: dir } as WorkspaceDataConfig,
      env: {},
    };
    const row = { 'Policy No': 'P-1005', Holder: 'Eli Park', Email: 'eli@mail.example', 'Claims Last Year': '1', 'Days To Renewal': '25' };
    const p = { ...rule, policyId: 'x', statedAt: '', basis: '' } as Policy;
    const ex = await exceptionsFor(at);
    const facts = { claims_last_year: 1 };
    assert.equal(ex(row).setAside(p, facts), true);
    assert.equal(ex({ ...row, 'Claims Last Year': '2' }).setAside(p, { claims_last_year: 2 }), false);
    assert.equal(ex(row).setAside({ ...p, when: 'claims_last_year > 0' }, facts), false);
    assert.equal(ex(row).setAside({ ...p, effect: 'prohibit' }, facts), false, 'what is forbidden is not set aside for one row');
    assert.equal((await exceptionsFor(at, new Date(Date.now() + 91 * 86_400_000)))(row).setAside(p, facts), false, 'it runs out');

    // taken back: the rule asks again, with what was said before, the same company first
    const all = (await ok('GET', `${base}/precedents`))['decisions'];
    await ok('POST', `${base}/precedents/${all.find((d: any) => d.said === 'go_ahead').decisionId}/undo`);
    await go();
    const again = (await ok('GET', `${base}/precedents`))['waiting'];
    assert.deepEqual(
      again.map((w: any) => [w.company, w.before.map((b: any) => b.why)]),
      [['Eli Park', ['Four claims in a year is too many']]],
    );

    // set aside nearly every time: a better rule is shown, and a manager takes it
    await mkdir(join(dir, ws, 'state', 'precedents', 'decisions'), { recursive: true });
    for (let i = 0; i < 20; i++) {
      const id = `pd_${String(i).padStart(20, '0')}`;
      await writeFile(
        join(dir, ws, 'state', 'precedents', 'decisions', `${id}.json`),
        JSON.stringify({
          schema: 'xo.precedent.v1',
          decisionId: id,
          said: 'go_ahead',
          why: 'small',
          by: 'x',
          at: ago(30 - i),
          facts: { claims_last_year: 1 + (i % 2) },
          policyId: 'x',
          rule: rule.name,
          when: rule.when,
          row: rowDigest({ a: String(i) }),
          label: `r${i}`,
          workflowId: 'w',
          workflow: 'W',
          runId: 'r',
          step: 's',
          until: '2027-06-01',
        }),
      );
    }
    const r = (await ok('GET', `${base}/precedents`))['rules'][0];
    assert.deepEqual([r.record, r.better.when, r.better.stillAsked], [{ times: 21, wentAhead: 20, refused: 1 }, 'claims_last_year > 2', 1]);
    assert.equal((await server.request('POST', `${base}/precedents/rules/${r.policyId}`, { when: 'claims_last_year > 99' })).status, 412);
    const next = await ok('POST', `${base}/precedents/rules/${r.policyId}`, { when: r.better.when });
    assert.deepEqual([next['rules'][0].record.times, next['rules'][0].better], [0, null], 'the new rule starts its own record');
    assert.match(next['rules'][0].inWords, /claims last year is more than 2/);
    assert.ok((await ok('GET', `${base}/takeout`))['tables'].some((t: any) => t.name === 'Exceptions and why' && t.rows >= 22));
  }, LIST);
});

test('an account that changed is said, and nothing goes to it until somebody confirms it by a way that did not come with the paper', async () => {
  const list =
    'Policy No,Holder,Email,Claims Last Year,Days To Renewal,Account No\n' +
    'P-1001,Asha Rao,asha@mail.example,0,12,918273645500\n' +
    'P-1003,Chen Wei,chen@mail.example,4,90,\n' +
    'P-1005,Eli Park,eli@mail.example,1,25,777788889999\n';
  await renewals(async ({ server, ok, ws, quotes, go, why }) => {
    const base = `/workspaces/${ws}`;
    const paper = (name: string, text: string) => ok('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(text));
    const id = companySubject('Asha Rao').id;
    await ok('POST', `${base}/agreements/terms`, {
      terms: ['Asha Rao', 'Eli Park'].map((party) => ({ party, rate: 10, from: '2026-01-01', basis: { kind: 'said' } })),
    });
    // where she has always been paid, said by a person; her own paper says the same
    assert.equal(
      (await server.request('POST', `${base}/companies/${id}/accounts`, { number: '0050100012345678', how: 'rang' })).status,
      400,
    );
    await ok('POST', `${base}/companies/${id}/accounts`, { number: '0050100012345678', how: 'paid_before' });
    await paper('Asha June.txt', 'Asha Rao\nPlease pay to A/C No 5010 0012 3456 78, IFSC HDFC0001234');
    const first = await ok('GET', `${base}/companies/${id}`);
    assert.deepEqual(
      first['accounts'].map((a: any) => [a.shown, a.bank, a.state]),
      [
        ['5678', 'HDFC0001234', 'confirmed'],
        ['5500', null, 'new'],
      ],
      'the list names another one for her',
    );
    assert.equal(JSON.stringify(first).includes('50100012345678'), false, 'the number is not kept');

    // the list names another account for Asha; of Eli nothing is known yet, and he goes on as before
    const run = await go();
    assert.deepEqual(quotes(), ['P-1005']);
    assert.match(await why(run.runId), /an account ending 5500 that nobody has confirmed: Asha Rao is paid at the one ending 5678/);

    await paper('Asha December.txt', 'Asha Rao\nWe have changed banks. Our new account number: 918273645500');
    const attention = await ok('GET', `${base}/companies/attention`);
    // the list itself names an account for Eli: his first
    assert.deepEqual(
      attention['accounts'].map((a: any) => [a.company, a.shown, a.was]),
      [['Asha Rao', '5500', '5678']],
    );
    const page = await ok('GET', `${base}/companies/${id}`);
    assert.deepEqual(page['know'][0], { kind: 'account_changed', shown: '5500', was: '5678' });
    const changed = page['accounts'].find((a: any) => a.state === 'new');
    const settle = (b: object) => server.request('POST', `${base}/companies/${id}/accounts/${changed.accountId}`, b);
    assert.equal((await settle({ say: 'theirs', how: 'email', with: 'x', keepOthers: false })).status, 400, 'an email is not a way');
    assert.equal((await settle({ say: 'theirs', how: 'rang', keepOthers: false })).status, 400, 'who said so');
    const no = (await settle({ say: 'not_theirs', note: 'Asha never sent it' })).json<any>();
    assert.equal(no.accounts.find((a: any) => a.shown === '5500').state, 'refused');
    assert.match(await why((await go()).runId), /a person said the account ending 5500 is not Asha Rao’s/);
    assert.deepEqual(quotes(), ['P-1005']);
    // it comes again on another paper: said again
    await paper('Asha reminder.txt', 'Asha Rao\nReminder: account number 918273645500');
    assert.deepEqual(
      (await ok('GET', `${base}/companies/attention`))['accounts'].map((a: any) => a.what),
      ['again'],
    );
    // and it was hers after all
    const yes = (await settle({ say: 'theirs', how: 'rang', with: 'Asha herself, on her old number', keepOthers: false })).json<any>();
    assert.deepEqual(
      yes.accounts.map((a: any) => [a.shown, a.state]),
      [
        ['5678', 'old'],
        ['5500', 'confirmed'],
      ],
    );
    await go();
    assert.deepEqual(quotes(), ['P-1001', 'P-1005']);
  }, list);
});

test('a company says itself where it is paid, from its own XO, over a connection both sides keep; and its page holds what was settled', async () => {
  await withTempDir('xo-companies-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ok = caller(server);
      const alder = TestServer.authHeader((await server.issueAdditionalIdentity('alder-owner')).apiKey);
      const ws = (await ok('POST', '/workspaces', { name: 'Northside' }))['workspaceId'] as string;
      const wa = (await ok('POST', '/workspaces', { name: 'Alder Traders' }, alder))['workspaceId'] as string;
      const base = `/workspaces/${ws}`;
      const L = (await ok('POST', `${base}/ledgers`, { name: 'Money owed', policy: { currency: 'INR' }, intake: {} }))['ledger']
        .ledgerId as string;
      const put = (...es: unknown[]) =>
        appendFile(join(dir, ws, 'ledgers', L, 'events.jsonl'), es.map((e) => JSON.stringify(e) + '\n').join(''));
      const due = (ref: string, party: string, amount: number, n: number) => ({
        type: 'expected.recorded',
        at: ago(100),
        item: { id: `exp:${ref}`, reference: ref, party, amount, dueDate: ago(n).slice(0, 10), evidence: [{ sourceId: 's' }] },
      });
      await put(due('A1', 'Alder Traders', 5000, 40), due('A2', 'ALDER TRADERS', 2000, 10), due('B1', 'Birch', 900, 5));
      await put({ type: 'expected.promised', at: ago(30), expectedId: 'exp:A1', payBy: ago(20).slice(0, 10), via: 'person', by: 'x' });
      await ok('POST', `${base}/know-how/notes`, { company: 'Alder Traders', text: 'Ask for Priya, before noon.' });

      // both hold the connection, as two answers to a request leave it (ADR 0101)
      const connect = async (of: string, party: string, peer: string, state: string) => {
        await mkdir(join(dir, of, 'state', 'both-sides'), { recursive: true });
        await writeFile(
          join(dir, of, 'state', 'both-sides', 'connections.json'),
          JSON.stringify({
            schema: 'xo.both-sides-connections.v1',
            connections: [{ connectionId: 'bc_1', party, peerWorkspace: peer, peerName: party, state, changedAt: ago(1) }],
          }),
        );
      };
      await connect(ws, 'Alder Traders', wa, 'on');
      await connect(wa, 'Northside', ws, 'on');
      const said = await ok('POST', `/workspaces/${wa}/paid-at`, { number: 'GB82 WEST 1234 5698 7654 32' }, alder);
      assert.deepEqual([said['accounts'][0].shown, said['told']], ['5432', ['Northside']]);
      assert.equal((await server.request('POST', `/workspaces/${wa}/paid-at`, { number: 'our usual one' }, alder)).status, 400);

      await ok('POST', `${base}/sources?filename=a.txt`, Buffer.from('Alder Traders\nA/C No 50100012345678'));
      await ok('POST', `${base}/sources?filename=b.txt`, Buffer.from('Alder Traders\nNew account number 918273645500'));
      // a paper about two companies is nobody's: it is counted, not guessed
      await ok('POST', `${base}/sources?filename=c.txt`, Buffer.from('Alder Traders and Birch\naccount no 445566778899'));
      const list = await ok('GET', `${base}/companies`);
      assert.deepEqual(
        [list['companies'].map((c: any) => [c.company, c.overdue[0]?.amount ?? 0, c.accountChanged]), list['unsure']],
        [
          [
            ['Alder Traders', 7000, true],
            ['Birch', 900, false],
          ],
          1,
        ],
      );
      const page = await ok('GET', `${base}/companies/${list['companies'][0].companyId}`);
      assert.deepEqual(
        page['know'].map((k: any) => k.kind),
        ['account_against_their_word', 'promise_broken', 'overdue'],
      );
      assert.deepEqual(
        [page['know'][0].shown, page['know'][0].theirs, page['know'][1].amount, page['know'][2].longest],
        ['5500', '5432', 5000, 40],
      );
      assert.deepEqual(
        [page['note'].text, page['theirWord'][0].shown, page['owes'][0].open],
        ['Ask for Priya, before noon.', '5432', 7000],
      );
      assert.ok(page['happened'].some((h: any) => h.kind === 'account') && page['happened'].some((h: any) => h.kind === 'promised'));
      // one that ends like theirs is still not theirs, and their own on a paper needs nobody to confirm it
      await ok('POST', `${base}/sources?filename=d.txt`, Buffer.from('Alder Traders\nAccount number 777000005432'));
      await ok('POST', `${base}/sources?filename=e.txt`, Buffer.from('Alder Traders\nPlease pay IBAN GB82 WEST 1234 5698 7654 32'));
      const at = `${base}/companies/${list['companies'][0].companyId}`;
      const later = await ok('GET', at);
      assert.deepEqual(
        later['know'].filter((k: any) => k.kind.startsWith('account')).map((k: any) => [k.kind, k.shown]),
        [
          ['account_against_their_word', '5500'],
          ['account_against_their_word', '5432'],
        ],
      );
      const theirs = later['accounts'].filter((a: any) => a.state === 'confirmed');
      assert.deepEqual(
        theirs.map((a: any) => [a.shown, a.settled.how, a.papers[0].name]),
        [['5432', 'their_xo', 'e.txt']],
      );
      // what they say is theirs to take away, and nobody else's to read
      await ok('POST', `/workspaces/${wa}/paid-at/${said['accounts'][0].digest}/drop`, {}, alder);
      const after = await ok('GET', at);
      assert.equal(after['know'][0].kind, 'account_changed');
      assert.equal(after['accounts'].find((a: any) => a.accountId === theirs[0].accountId).state, 'old');
      assert.equal((await server.request('GET', `${base}/companies`, undefined, alder)).status, 404);
      assert.equal((await server.request('GET', `${base}/companies/co_${'0'.repeat(20)}`)).status, 404);
    } finally {
      await server.stop();
    }
  });
});
