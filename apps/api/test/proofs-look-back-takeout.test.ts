// ADR 0106 to 0108: a proof somebody outside can check, the past held against what was settled since, and a file that decides without XO.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { caseId, questionId, stepId, type JudgmentStep } from '@xo/judgments';
import { BROWSER_DECIDE, BROWSER_SEAL, checkSeal, sealedIn, type Proof, type Sealed, type Takeout } from '@xo/sealed-files';
import { TestServer, withTempDir } from './test-helpers.js';

const DAY = 86_400_000;
const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString();
const day = (offset: number) => iso(offset).slice(0, 10);
const PAPER = 'Delivery note K-1: two doors, 1000';
const digest = createHash('sha256').update(PAPER).digest('hex');

async function withWorkspace(
  run: (x: {
    server: TestServer;
    dir: string;
    ws: string;
    base: string;
    ok: <T = Record<string, any>>(method: string, path: string, body?: unknown, status?: number[]) => Promise<T>;
  }) => Promise<void>,
  env: Record<string, string> = {},
) {
  await withTempDir('xo-proofs-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, env: { ...process.env, ...env } } as never);
    try {
      const ok = async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
        const r = await server.request(method as 'GET', path, body as never);
        assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
        return r.json<T>();
      };
      const ws = (await ok<{ workspaceId: string }>('POST', '/workspaces', { name: 'Northside' })).workspaceId;
      await run({ server, dir, ws, base: `/workspaces/${ws}`, ok });
    } finally {
      await server.stop();
    }
  });
}
const pageOf = async (server: TestServer, path: string, init?: RequestInit) => {
  const r = await fetch(`${server.baseUrl}${path}`, init);
  return { status: r.status, text: await r.text(), headers: r.headers };
};
const checkFile = (server: TestServer, text: string) => {
  const f = new FormData();
  f.append('file', new Blob([text], { type: 'text/html' }), 'x.html');
  return pageOf(server, '/proofs/check', { method: 'POST', body: f });
};

test('a proof holds what speaks for and against each line, is checked without an account, and its link says what is true today', async () => {
  await withWorkspace(
    async ({ server, dir, ws, base, ok }) => {
      const { ledger } = await ok<{ ledger: { ledgerId: string } }>('POST', `${base}/ledgers`, {
        name: 'Sales',
        policy: { currency: 'INR' },
        intake: {},
      });
      const L = `${base}/ledgers/${ledger.ledgerId}`;
      const event = (e: unknown) => appendFile(join(dir, ws, 'ledgers', ledger.ledgerId, 'events.jsonl'), `${JSON.stringify(e)}\n`);
      const owed = (reference: string, party: string, amount: number, paper?: string) =>
        event({
          type: 'expected.recorded',
          at: iso(-70),
          item: {
            id: `exp:${reference}`,
            reference,
            party,
            amount,
            dueDate: day(-40),
            evidence: [{ sourceId: 's', ...(paper !== undefined ? { digestSha256: paper, quote: 'two doors, 1000' } : {}) }],
          },
        });
      await owed('K-1', 'Kettle', 1000, digest);
      await owed('K-2', 'Kettle', 500);
      await owed('K-3', 'Kettle', 300);
      await owed('B-1', 'Birch', 50);
      await ok('POST', `${L}/promises`, { party: 'Birch', payBy: day(3), who: 'Ravi' });

      // the other company says what it thinks of each line
      const asked = await ok('POST', `${base}/both-sides`, { ledgerId: ledger.ledgerId, party: 'Kettle' });
      const answers = await fetch(`${server.baseUrl}${asked['link'].path}`, {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({
          name: 'Asha <b>Rao</b>',
          role: 'Accounts',
          send: 'answers',
          says_l1: 'agree',
          says_l2: 'dispute',
          note_l2: 'One was broken',
        }),
      });
      assert.ok(answers.status < 400);

      const options = await ok('GET', `${base}/proofs/choices?ledgerId=${ledger.ledgerId}`);
      assert.deepEqual(
        options['lines'].map((l: any) => [l.reference, l.standing]),
        [
          ['B-1', 'our_word'],
          ['K-1', 'they_agree'],
          ['K-2', 'in_dispute'],
          ['K-3', 'our_word'],
        ],
        'what a person here was told is our word for it',
      );

      await ok('POST', `${base}/proofs`, { ledgerId: ledger.ledgerId, madeFor: 'Canal Bank', parties: ['Cedar'] }, [412]);
      await ok('POST', `${base}/proofs`, { ledgerId: ledger.ledgerId, madeFor: '' }, [400]);
      const made = await ok('POST', `${base}/proofs`, {
        ledgerId: ledger.ledgerId,
        madeFor: 'Canal Bank',
        parties: ['Kettle'],
        references: ['K-1', 'K-2'],
      });
      const p = made['proof'];
      assert.deepEqual(
        [p.heading, p.total, p.inTheirWords, p.leftOut, p.state],
        ['What Kettle owes Northside', 1500, 1000, 1, 'open'],
        'the line left out is counted',
      );
      assert.match(made['link'].url, /^https:\/\/xo\.example\/api\/proofs\/ws_/);

      // the file: whole, everything about each line in it, and nothing that runs
      const file = made['file'].html as string;
      const sealed = sealedIn(file) as Sealed<Proof>;
      assert.equal(checkSeal(sealed).ok, true);
      const [k1, k2] = sealed.body.lines;
      assert.deepEqual([k1!.entries[0]!.document, k1!.entries[0]!.voice], [digest, 'document']);
      assert.match(
        k1!.entries.map((e) => e.words).join(' '),
        /Asha <b>Rao<\/b>, Accounts, of Kettle agreed this line at ₹1,000, through a private link/,
      );
      assert.match(k2!.entries.map((e) => e.words).join(' '), /did not accept it, through a private link sent to them: “One was broken”/);
      assert.ok(!file.includes('<b>Rao'));

      // no account: the page, then the same page after things have changed
      const open = await pageOf(server, made['link'].path);
      assert.equal(open.status, 200);
      assert.match(open.text, /Everything in the file still stands today/);
      assert.ok(!open.text.includes('<b>Rao') && !open.text.includes('<script'));
      assert.match(open.headers.get('content-security-policy')!, /default-src 'none'/);
      await event({
        type: 'received.recorded',
        at: iso(0),
        item: { id: 'rcv:1', date: day(0), amount: 400, references: ['K-1'], evidence: [{ sourceId: 'b' }] },
      });
      await event({
        type: 'match.made',
        at: iso(0),
        matchId: 'm_1',
        receivedId: 'rcv:1',
        allocations: [{ expectedId: 'exp:K-1', amount: 400 }],
        by: { kind: 'person', id: 'x' },
        explanation: '',
      });
      const second = await ok('POST', `${base}/proofs`, {
        ledgerId: ledger.ledgerId,
        madeFor: 'Another Bank',
        parties: ['Kettle'],
        references: ['K-2'],
      });
      const later = await pageOf(server, made['link'].path);
      assert.match(later.text, /Something has changed since the file was made\.<\/strong> ₹1,100 of ₹1,500 is still open/);
      assert.match(later.text, /Partly paid since<\/strong>, ₹600 open/);
      assert.match(later.text, /One line is also in a file made for someone else/, 'the same line offered twice is said, not who to');
      assert.ok(!later.text.includes('Another Bank'));
      assert.equal(sealed.body.lines[0]!.outstanding, 1000, 'the file itself never changes');
      const again = (await ok('GET', `${base}/proofs`))['proofs'].find((x: any) => x.proofId === p.proofId);
      assert.deepEqual([again.opened, again.since.stillOpen], [1, 1100], 'two looks in one minute are one');

      // a file on its own: ours, changed, or somebody else's
      assert.match(
        (await checkFile(server, file)).text,
        /made here and has not been changed.*what Kettle owes Northside: ₹1,500, made for Canal Bank/s,
      );
      const changed = await checkFile(server, file.replace('"outstanding":1000', '"outstanding":9000'));
      assert.deepEqual([changed.status, /has been changed since it was made/.test(changed.text)], [422, true]);
      assert.match((await checkFile(server, 'hello')).text, /not a file XO sealed/);
      assert.equal((await pageOf(server, '/proofs/check')).status, 200);

      // a new link ends the old one; ending it ends both
      const fresh = await ok('POST', `${base}/proofs/${p.proofId}/link`, {});
      assert.equal((await pageOf(server, made['link'].path)).status, 404);
      assert.equal(
        (await pageOf(server, `${fresh['link'].path}?file=1`)).headers.get('content-disposition')!.startsWith('attachment'),
        true,
      );
      await ok('POST', `${base}/proofs/${p.proofId}/end`, {});
      assert.equal((await pageOf(server, fresh['link'].path)).status, 404);
      await ok('GET', `${base}/proofs/${p.proofId}/file`, undefined, [412]);
      void second;

      // the goal points at it once they have agreed and still not paid
      await ok('POST', `${base}/both-sides/${asked['request'].requestId}/take`, {});
      for (const ref of ['K-2', 'K-3'])
        await event({ type: 'expected.marked', at: iso(0), expectedId: `exp:${ref}`, mark: 'written_off', by: 'x' });
      const goal = await ok('POST', `${base}/kept-goals`, {
        title: 'Overdue under 100',
        measure: { kind: 'ledger', ledgerId: ledger.ledgerId, what: 'overdue' },
        direction: 'down_to',
        target: 100,
      });
      const k = goal['holdingBack'].find((h: any) => h.what === 'Kettle');
      assert.deepEqual([k.why, k.next.action], ['1 line, the oldest 40 days late; they agree it is owed', 'prove']);
      const log = await ok('GET', `${base}/audit/events?limit=200`);
      assert.ok(!JSON.stringify(log).includes('Canal Bank'), 'who it was made for is not in the audit log');
    },
    { XO_PUBLIC_API_URL: 'https://xo.example/api/' },
  );
});

const shape: JudgmentStep = { task: 'classify', instruction: 'Which team?', into: ['Team'], labels: ['billing', 'repairs', 'other'] };
const step = stepId(shape);
async function keepRun(dir: string, ws: string, runId: string, at: string, rows: readonly (readonly [string, string])[]) {
  const at0 = join(dir, ws, 'state', 'judgments', 'runs');
  await mkdir(at0, { recursive: true });
  await writeFile(
    join(at0, `${runId}.json`),
    JSON.stringify({
      schema: 'xo.judged-run.v1',
      runId,
      workflowId: 'cwf_1',
      at,
      steps: { [step]: shape },
      cases: rows.map(([type, team], row) => ({
        id: caseId(runId, step, row),
        step,
        question: questionId(step, { fields: { Type: type } }),
        row,
        fields: { Type: type },
        answer: { Team: team },
        by: { tier: 'model', model: 'm' },
        state: 'open',
      })),
    }),
  );
}

test('one correction shows every past row that was wrong the same way; they are put right in one step, or left', async () => {
  await withWorkspace(async ({ dir, ws, base, ok }) => {
    await keepRun(dir, ws, 'run_aaaaaaaa', iso(-60), [
      ['Key', 'repairs'],
      ['Leak', 'repairs'],
      ['Key', 'other'],
    ]);
    await keepRun(dir, ws, 'run_bbbbbbbb', iso(-30), [
      ['Key', 'repairs'],
      ['Rent', 'billing'],
    ]);
    await keepRun(dir, ws, 'run_cccccccc', iso(-1), [['Key', 'repairs']]);
    const J = `${base}/judgments`;
    assert.deepEqual((await ok('GET', `${J}/look-back`))['total'], 0, 'nothing is settled, so nothing is wrong');
    const settled = await ok('POST', `${J}/runs/run_cccccccc/cases/${caseId('run_cccccccc', step, 0)}`, { answers: { Team: 'other' } });
    assert.equal(settled['before'], 2);
    const look = await ok('GET', `${J}/look-back`);
    assert.deepEqual([look['looked'].runs, look['looked'].answers, look['total']], [3, 6, 2]);
    assert.deepEqual(
      look['found'].map((f: any) => [f.runId, f.fields.Type, f.then.Team, f.now.Team, f.why]),
      [
        ['run_bbbbbbbb', 'Key', 'repairs', 'other', 'you settled the same question since'],
        ['run_aaaaaaaa', 'Key', 'repairs', 'other', 'you settled the same question since'],
      ],
    );
    const [b, a] = look['found'].map((f: any) => f.caseId);
    await ok('POST', `${J}/look-back`, {}, [400]);
    await ok('POST', `${J}/look-back`, { right: [b], leave: [b] }, [400]);
    const done = await ok('POST', `${J}/look-back`, { right: [b, 'jc_unknown'], leave: [a] });
    assert.deepEqual([done['putRight'], done['left'], done['total']], [1, 1, 0]);
    const run = await ok('GET', `${J}/runs/run_bbbbbbbb`);
    assert.deepEqual([run['cases'][0].state, run['cases'][0].standing], ['corrected', { Team: 'other' }]);
    assert.equal((await ok('GET', `${J}/runs/run_aaaaaaaa`))['cases'][0].state, 'open', 'left as it was');
  });
});

test('the takeout answers what was settled exactly as XO does, says what is in it, and carries no secret', async () => {
  await withWorkspace(async ({ server, dir, ws, base, ok }) => {
    await keepRun(dir, ws, 'run_aaaaaaaa', iso(-60), [
      ['Key', 'repairs'],
      ['Rent', 'billing'],
    ]);
    await ok('POST', `${base}/judgments/runs/run_aaaaaaaa/cases/${caseId('run_aaaaaaaa', step, 0)}`, { answers: { Team: 'other' } });
    const { ledger } = await ok<{ ledger: { ledgerId: string } }>('POST', `${base}/ledgers`, {
      name: 'Sales',
      policy: { currency: 'INR' },
      intake: {},
    });
    await appendFile(
      join(dir, ws, 'ledgers', ledger.ledgerId, 'events.jsonl'),
      `${JSON.stringify({ type: 'expected.recorded', at: iso(-9), item: { id: 'exp:1', reference: 'K-1', party: '=Kettle', amount: 10, evidence: [{ sourceId: 's' }] } })}\n`,
    );
    await ok('POST', `${base}/both-sides`, { ledgerId: ledger.ledgerId, party: '=Kettle' });
    await ok('POST', `${base}/kept-goals`, {
      title: 'Open under 5',
      measure: { kind: 'ledger', ledgerId: ledger.ledgerId, what: 'open' },
      direction: 'down_to',
      target: 5,
    });
    const inside = await ok('GET', `${base}/takeout`);
    assert.deepEqual(
      [inside['answers'], inside['rules'], inside['tables'].map((t: any) => [t.name, t.rows])],
      [
        1,
        0,
        [
          ['Sales, what is owed', 1],
          ['What other companies confirmed', 1],
          ['Goals', 1],
          ['Goal readings', 1],
        ],
      ],
    );
    const r = await server.request('POST', `${base}/takeout`, {} as never);
    assert.equal(r.status, 200, r.bodyText);
    const page = r.json<{ file: { html: string } }>().file.html;
    const sealed = sealedIn(page) as Sealed<Takeout>;
    assert.equal(checkSeal(sealed).ok, true);
    const decide = (type: string) =>
      new Function('document', `${BROWSER_SEAL}${BROWSER_DECIDE}return decide(file.body.steps[0],{Type:${JSON.stringify(type)}})`)({
        getElementById: () => ({ textContent: JSON.stringify(sealed) }),
      }) as Promise<{ answer: unknown } | null>;
    assert.deepEqual((await decide(' Key '))!.answer, { Team: 'other' });
    assert.equal(await decide('Rent'), null, 'nobody stood behind that one');
    // no link secret, key or credential of the workspace is in the file
    const secrets = await Promise.all(
      (await readdir(join(dir, ws, 'state', 'both-sides', 'asked'))).map((f) =>
        readFile(join(dir, ws, 'state', 'both-sides', 'asked', f), 'utf8'),
      ),
    );
    assert.ok(!page.includes(JSON.parse(secrets[0]!).secretSha256));
    assert.ok(!/PRIVATE KEY/.test(page));
  });
});
