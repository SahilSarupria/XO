/**
 * X6 — independent verification between three XO instances (SPECIFICATION §3.4; XO_PROTOCOL §12.6, §13).
 *
 * Instance A hosts Acme's catalogue. On instance B the publishers publish Returns desk there, run its suite on their model
 * (100% with it, 50% alone) and publish that score: self-reported, signed by B. Instance C is an independent runner: Acme's owner
 * registers C's signing key with a runner token, and C connects with it.
 *
 * A first challenger disputes the score with in-domain cases. C re-runs the claim's own tasks and the challenger's set on the same
 * model: both reproduce the claim, so the challenge is rejected and the score is marked as reproduced by C. A second challenger
 * brings cases the XO does not cover (gift cards go to store credit): the XO scores 60% on them, more than 3 points below its claim,
 * so the challenge is upheld, the claim is overturned and a certified revision of 60% stands. Every report is kept, each signed and
 * checkable; the challengers' records are public. The publisher's own server cannot re-run a score it signed, a self-reported claim
 * cannot replace the revision, forged or mismatched reports are refused, and the owners can end a challenge whose set is invalid.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { signScoreReport, verifyScoreReport, type ScoreStatement } from '../src/library/score-reports.js';
import { TestServer, withTempDir } from './test-helpers.js';
import { join } from 'node:path';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

async function returnsDesk(): Promise<Buffer> {
  const knowledge = {
    nodes: [
      { id: 'K-window', label: 'Return window', text: 'A return within 30 days of delivery is refunded in full.' },
      { id: 'K-late', label: 'Late returns', text: 'A return more than 30 days after delivery is refused unless the item is faulty.' },
      {
        id: 'K-damage',
        label: 'Damaged on arrival',
        text: 'An item that arrived damaged is replaced, or refunded when the buyer asks for money back.',
      },
    ],
    edges: [],
  };
  const suite = {
    suite: 'returns-desk-v1',
    methodology: 'Cases the desk lead wrote with the answer the desk gives.',
    items: [
      {
        id: 'R1',
        category: 'window',
        input: 'Order 1001: unopened headphones returned 5 days after delivery, paid 80.',
        expected: { decision: 'refund', amount: 80 },
      },
      {
        id: 'R2',
        category: 'window',
        input: 'Order 1002: a jacket returned 12 days after delivery, paid 120.',
        expected: { decision: 'refund', amount: 120 },
      },
      {
        id: 'L1',
        category: 'late',
        input: 'Order 2001: a lamp returned 45 days after delivery, works fine, paid 60.',
        expected: { decision: 'refuse', amount: null },
      },
      {
        id: 'L2',
        category: 'late',
        input: 'Order 2002: a chair returned 50 days after delivery, unused, paid 150.',
        expected: { decision: 'refuse', amount: null },
      },
      {
        id: 'D1',
        category: 'damage',
        input: 'Order 3001: a vase arrived damaged; the buyer wants a new one, paid 30.',
        expected: { decision: 'replace', amount: null },
      },
      {
        id: 'D2',
        category: 'damage',
        input: 'Order 3002: a kettle arrived damaged and the buyer wants their money back, paid 40.',
        expected: { decision: 'refund', amount: 40 },
      },
    ],
  };
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'returns_desk', version: '1.0.0', creatorDid: 'did:xo:desk-lead' })
    .setCompatibility({
      modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['knowledge_graph', 'prompt_strategies', 'safety_rules'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'returns', description: 'Returns desk', scope: ['returns'], limitations: ['a test package'] })
    .addComponent({ kind: 'knowledge_graph', path: 'knowledge/graph.json', data: enc(knowledge), required: true })
    .addComponent({
      kind: 'prompt_strategies',
      path: 'prompts/strategies.json',
      data: enc({ persona: 'You are the careful returns desk.', fragments: [{ text: 'Name the rule you applied.' }] }),
      required: false,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc(suite), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

function recordsOf(r: ProviderRequest): Record<string, Record<string, string>> {
  const user = r.messages.find((m) => m.role === 'user')?.content ?? '';
  const out: Record<string, Record<string, string>> = {};
  for (const m of String(user).matchAll(/Record "([a-z_]+)":\n(\{.*\})/g)) out[m[1]!] = JSON.parse(m[2]!) as Record<string, string>;
  return out;
}

/** Alone it refunds everything; with the desk's knowledge it follows the desk's rules (and knows nothing of gift cards). */
class DeskModel implements ModelProvider {
  readonly id = 'ollama' as const;
  describeCapabilities() {
    return {
      providerId: 'ollama',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 100_000,
    };
  }
  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const reply = (text: string) =>
      ({ text, usage: { inputTokens: 3, outputTokens: 2 }, modelUsed: 'm', finishReason: 'stop' }) as ProviderResponse;
    const system = String(request.messages.find((m) => m.role === 'system')?.content ?? '');
    if (!system.includes('You answer one task from a test suite')) return reply('{}');
    const rec = recordsOf(request);
    const task = rec['task']?.['text'] ?? '';
    const paid = Number(/paid (\d+)/.exec(task)?.[1] ?? NaN);
    const amount = Number.isNaN(paid) ? null : paid;
    if (rec['expertise'] === undefined) return reply(JSON.stringify({ answer: { decision: 'refund', amount } }));
    const days = Number(/(\d+) days after delivery/.exec(task)?.[1] ?? 0);
    const answer =
      /damaged/.test(task) && /money back/.test(task)
        ? { decision: 'refund', amount }
        : /damaged/.test(task)
          ? { decision: 'replace', amount: null }
          : days > 30
            ? { decision: 'refuse', amount: null }
            : { decision: 'refund', amount };
    return reply(JSON.stringify({ answer }));
  }
}

const credentials = () => ({
  masterKey: randomBytes(32),
  clients: { google: undefined, microsoft: undefined },
  redirectUri: 'https://xo.example/cb',
});
const MODEL = { model: { primary: { provider: 'ollama', model: 'm' }, fallback: null } };

const inDomain = {
  suite: 'acme-held-out-returns',
  items: [
    {
      id: 'H1',
      category: 'window',
      input: 'Order 7001: a scarf returned 3 days after delivery, paid 25.',
      expected: { decision: 'refund', amount: 25 },
    },
    {
      id: 'H2',
      category: 'window',
      input: 'Order 7002: boots returned 20 days after delivery, paid 90.',
      expected: { decision: 'refund', amount: 90 },
    },
    {
      id: 'H3',
      category: 'late',
      input: 'Order 7003: a desk returned 40 days after delivery, paid 210.',
      expected: { decision: 'refuse', amount: null },
    },
    {
      id: 'H4',
      category: 'late',
      input: 'Order 7004: a rug returned 61 days after delivery, paid 75.',
      expected: { decision: 'refuse', amount: null },
    },
    {
      id: 'H5',
      category: 'damage',
      input: 'Order 7005: a mirror arrived damaged; the buyer wants a new one, paid 55.',
      expected: { decision: 'replace', amount: null },
    },
  ],
};
const giftCards = {
  suite: 'gift-card-returns',
  items: [
    {
      id: 'G1',
      category: 'gift',
      input: 'Order 8001: a gift card returned 2 days after delivery, paid 50.',
      expected: { decision: 'store_credit', amount: 50 },
    },
    {
      id: 'G2',
      category: 'gift',
      input: 'Order 8002: a gift card returned 9 days after delivery, paid 100.',
      expected: { decision: 'store_credit', amount: 100 },
    },
    {
      id: 'G3',
      category: 'window',
      input: 'Order 8003: a blender returned 6 days after delivery, paid 70.',
      expected: { decision: 'refund', amount: 70 },
    },
    {
      id: 'G4',
      category: 'late',
      input: 'Order 8004: a tent returned 35 days after delivery, paid 130.',
      expected: { decision: 'refuse', amount: null },
    },
    {
      id: 'G5',
      category: 'damage',
      input: 'Order 8005: a lamp arrived damaged; the buyer wants a new one, paid 45.',
      expected: { decision: 'replace', amount: null },
    },
  ],
};

type Entry = {
  entryId: string;
  kind: string;
  status: string;
  withXo: number;
  alone: number | null;
  certified: boolean;
  signedBy: string | null;
  reproduced: number;
  report?: { envelope: unknown; publicKeyPem: string };
  revises?: string;
  evidence?: string[];
  history: { status: string; why: string }[];
};
type Scores = { tolerancePoints: number; current: Entry[]; history: Entry[]; challenges: { challengeId: string; state: string }[] };

test('X6: an independent runner re-runs a challenger’s set, a score beyond tolerance is revised, and both results are kept', async () => {
  await withTempDir('xo-x6-', async (dir) => {
    const a = await TestServer.start({ workspaceDataDir: join(dir, 'a'), env: { XO_REGISTRY_HOSTING: 'on' } });
    const b = await TestServer.start({
      workspaceDataDir: join(dir, 'b'),
      credentials: credentials(),
      env: { XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
      chatProviderFactory: (id) => (id === 'ollama' ? new DeskModel() : undefined),
    });
    const c = await TestServer.start({
      workspaceDataDir: join(dir, 'c'),
      credentials: credentials(),
      env: { XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
      chatProviderFactory: (id) => (id === 'ollama' ? new DeskModel() : undefined),
    });
    try {
      // ---- A: Acme's catalogue and its tokens
      const org = (await a.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const token = async (scope: string, label: string, publicKeyPem?: string) => {
        const r = await a.request('POST', `/organizations/${org}/registry/tokens`, {
          scope,
          label,
          ...(publicKeyPem !== undefined ? { publicKeyPem } : {}),
        });
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ secret: string }>().secret;
      };
      const catalogue = `${a.baseUrl}/registry/v1/catalogues/${org}`;
      const connect = async (server: TestServer, ws: string, secret: string) => {
        const r = await server.request('POST', `/workspaces/${ws}/hosted-registries`, { url: catalogue, token: secret });
        assert.equal(r.status, 201, r.bodyText);
        return `/workspaces/${ws}/hosted-registries/${r.json<{ registry: { registryId: string } }>().registry.registryId}`;
      };

      // ---- B: the publishers publish Returns desk, measure it on their model, and publish that score
      const pub = (await b.request('POST', '/workspaces', { name: 'Desk publishers' })).json<{ workspaceId: string }>().workspaceId;
      await b.request('PUT', `/workspaces/${pub}/settings`, MODEL);
      const pubBase = await connect(b, pub, await token('publish', 'B publishers'));
      const local = await b.request('POST', `/workspaces/${pub}/registry/packages`, await returnsDesk());
      assert.equal(local.status, 201, local.bodyText);
      const packageId = local.json<{ id: string }>().id;
      assert.equal((await b.request('POST', `${pubBase}/publish`, { packageId })).status, 201);
      const noRun = await b.request('POST', `${pubBase}/scores`, { packageId });
      assert.equal(noRun.status, 412, 'there is no score before the suite has run');
      const runs = `/workspaces/${pub}/library/packages/${encodeURIComponent(packageId)}/suite-runs`;
      const started = await b.request('POST', runs, {});
      assert.equal(started.status, 202, started.bodyText);
      const runId = started.json<{ run: { runId: string } }>().run.runId;
      for (let i = 0; i < 500; i++) {
        const r = (await b.request('GET', `${runs}/${runId}`)).json<{ run: { status: string } }>().run;
        if (r.status !== 'running') break;
        await new Promise((res) => setTimeout(res, 20));
      }
      const published = await b.request('POST', `${pubBase}/scores`, { packageId });
      assert.equal(published.status, 201, published.bodyText);
      const claim = published.json<{ score: Entry }>().score;
      assert.equal(claim.kind, 'claim');
      assert.equal(claim.withXo, 100);
      assert.equal(claim.alone, 50);
      assert.equal(claim.certified, false, 'B is not a verified runner: its score is self-reported');
      assert.ok(verifyScoreReport(claim.report).ok, 'anyone can check the report it was published with');

      // the catalogue lists the standing score beside the XO
      const read = await token('read', 'Challengers');
      const listed = await fetch(`${catalogue}/packages`, { headers: { authorization: `Bearer ${read}` } }).then(
        (r) => r.json() as Promise<{ packages: { id: string; scores: { withXo: number; certified: boolean; status: string }[] }[] }>,
      );
      assert.deepEqual(
        listed.packages.find((p) => p.id === packageId)!.scores.map((s) => [s.withXo, s.certified, s.status]),
        [[100, false, 'standing']],
      );

      // ---- C: an independent runner, registered with its own signing key
      const runnerWs = (await c.request('POST', '/workspaces', { name: 'Verifier' })).json<{ workspaceId: string }>().workspaceId;
      await c.request('PUT', `/workspaces/${runnerWs}/settings`, MODEL);
      const cKey = (await c.request('GET', `/workspaces/${runnerWs}/hosted-registries/signing-key`)).json<{
        keyId: string;
        publicKeyPem: string;
      }>();
      assert.equal(
        (await a.request('POST', `/organizations/${org}/registry/tokens`, { scope: 'runner', label: 'Verifier C' })).status,
        400,
        'a runner token needs its key',
      );
      const runnerBase = await connect(c, runnerWs, await token('runner', 'Verifier C', cKey.publicKeyPem));
      // B's own server, registered as a runner too, may not re-run the score it signed
      const bKey = (await b.request('GET', `/workspaces/${pub}/hosted-registries/signing-key`)).json<{ publicKeyPem: string }>();
      const bRunnerWs = (await b.request('POST', '/workspaces', { name: 'B as runner' })).json<{ workspaceId: string }>().workspaceId;
      await b.request('PUT', `/workspaces/${bRunnerWs}/settings`, MODEL);
      const bRunnerBase = await connect(b, bRunnerWs, await token('runner', 'Publisher server', bKey.publicKeyPem));

      // ---- a first challenge, with cases in the XO's domain
      const chal = (await b.request('POST', '/workspaces', { name: 'Consumer watchdog' })).json<{ workspaceId: string }>().workspaceId;
      const chalBase = await connect(b, chal, read);
      const tooFew = await b.request('POST', `${chalBase}/challenges`, {
        packageId,
        entryId: claim.entryId,
        taskSet: { items: inDomain.items.slice(0, 3) },
        methodology: 'Three cases from our own desk.',
      });
      assert.equal(tooFew.status, 400);
      assert.match(tooFew.json<{ error: { message: string } }>().error.message, /at least 5 tasks/);
      const first = await b.request('POST', `${chalBase}/challenges`, {
        packageId,
        entryId: claim.entryId,
        taskSet: inDomain,
        methodology: 'Held-out cases from our own returns desk, answers checked by two leads.',
      });
      assert.equal(first.status, 201, first.bodyText);
      const firstId = first.json<{ challenge: { challengeId: string; state: string; challenger: { name: string } } }>().challenge;
      assert.equal(firstId.state, 'open');
      assert.equal(firstId.challenger.name, 'Consumer watchdog');
      // the set is shown only to runners
      assert.equal(
        (await fetch(`${catalogue}/challenges/${firstId.challengeId}/task-set`, { headers: { authorization: `Bearer ${read}` } })).status,
        401,
      );
      // while challenged, the publisher cannot slip a new score in on that model
      assert.equal((await b.request('POST', `${pubBase}/scores`, { packageId })).status, 412);

      const open = (await c.request('GET', `${runnerBase}/challenges?state=open`)).json<{ challenges: { challengeId: string }[] }>()
        .challenges;
      assert.deepEqual(
        open.map((x) => x.challengeId),
        [firstId.challengeId],
      );
      const own = await b.request('POST', `${bRunnerBase}/challenges/${firstId.challengeId}/verify`, {});
      assert.equal(own.status, 412);
      assert.match(own.json<{ error: { message: string } }>().error.message, /you signed the score being challenged/);
      const notRunner = await b.request('POST', `${chalBase}/challenges/${firstId.challengeId}/verify`, {});
      assert.equal(notRunner.status, 412);
      assert.match(notRunner.json<{ error: { message: string } }>().error.message, /connect it with a runner token/);

      const verified = async (challengeId: string) => {
        const go = await c.request('POST', `${runnerBase}/challenges/${challengeId}/verify`, {});
        assert.equal(go.status, 202, go.bodyText);
        for (let i = 0; i < 1000; i++) {
          const jobs = (await c.request('GET', `/workspaces/${runnerWs}/hosted-registries/verifications`)).json<{
            verifications: {
              challengeId: string;
              state: string;
              error?: string;
              outcome?: { state: string; original: number; challenger: number; revised: number | null; why: string };
            }[];
          }>().verifications;
          const job = jobs.find((j) => j.challengeId === challengeId)!;
          if (job.state === 'decided' || job.state === 'failed') return job;
          await new Promise((res) => setTimeout(res, 25));
        }
        throw new Error('the re-run did not end');
      };
      const job1 = await verified(firstId.challengeId);
      assert.equal(job1.state, 'decided', job1.error);
      assert.deepEqual(
        [job1.outcome!.state, job1.outcome!.original, job1.outcome!.challenger, job1.outcome!.revised],
        ['rejected', 100, 100, null],
      );
      const scores = async () => (await b.request('GET', `${pubBase}/packages/${encodeURIComponent(packageId)}/scores`)).json<Scores>();
      let s = await scores();
      assert.equal(s.tolerancePoints, 3);
      assert.deepEqual(
        s.current.map((e) => [e.entryId, e.status, e.reproduced]),
        [[claim.entryId, 'standing', 1]],
        'reproduced by C, it stands',
      );

      // ---- a second challenge, with cases the XO does not cover
      const second = await b.request('POST', `${chalBase}/challenges`, {
        packageId,
        entryId: claim.entryId,
        taskSet: giftCards,
        methodology: 'Gift-card returns, which the published policy treats as store credit.',
      });
      assert.equal(second.status, 201, second.bodyText);
      const secondId = second.json<{ challenge: { challengeId: string } }>().challenge.challengeId;
      const job2 = await verified(secondId);
      assert.equal(job2.state, 'decided', job2.error);
      assert.deepEqual(
        [job2.outcome!.state, job2.outcome!.original, job2.outcome!.challenger, job2.outcome!.revised],
        ['upheld', 100, 60, 60],
      );
      assert.match(job2.outcome!.why, /scored 60% on the challenger’s set, 40 points below its claim of 100% \(more than 3\)/);

      s = await scores();
      const byId = new Map(s.history.map((e) => [e.entryId, e]));
      assert.equal(byId.get(claim.entryId)!.status, 'overturned');
      assert.deepEqual(
        byId.get(claim.entryId)!.history.map((h) => h.status),
        ['standing', 'challenged', 'standing', 'challenged', 'overturned'],
        'the claim’s whole story is kept',
      );
      const revision = byId.get(s.current[0]!.entryId)!;
      assert.deepEqual(
        [revision.kind, revision.status, revision.withXo, revision.certified, revision.signedBy],
        ['revision', 'standing', 60, true, 'Verifier C'],
      );
      assert.equal(revision.revises, claim.entryId);
      // both re-runs of both challenges are kept, each signed by C and checkable
      const reruns = s.history.filter((e) => e.kind === 'rerun');
      assert.equal(reruns.length, 4);
      for (const r of reruns) {
        const v = verifyScoreReport(r.report);
        assert.ok(v.ok);
        if (v.ok) assert.equal(v.keyId, cKey.keyId);
        assert.equal(r.certified, true);
        assert.equal(r.status, 'evidence');
      }
      assert.deepEqual(
        new Set(revision.evidence),
        new Set(reruns.filter((r) => (r as Entry & { challengeId?: string }).challengeId === secondId).map((r) => r.entryId)),
        'the revision rests on the second challenge’s two re-runs',
      );
      assert.deepEqual(
        s.challenges.map((x) => x.state),
        ['upheld', 'rejected'],
      );

      // a self-reported claim cannot replace the certified revision
      const replace = await b.request('POST', `${pubBase}/scores`, { packageId });
      assert.equal(replace.status, 412, replace.bodyText);
      assert.match(replace.json<{ error: { message: string } }>().error.message, /an independent re-run revised this score/);

      // the challengers' public record
      const record = await fetch(`${catalogue}/challengers`, { headers: { authorization: `Bearer ${read}` } }).then(
        (r) => r.json() as Promise<{ challengers: unknown[] }>,
      );
      assert.deepEqual(record.challengers, [
        { challenger: 'Consumer watchdog', challenges: 2, upheld: 1, rejected: 1, invalid: 0, open: 0 },
      ]);

      // ---- forged and mismatched results are refused
      const third = await b.request('POST', `${chalBase}/challenges`, {
        packageId,
        entryId: revision.entryId,
        taskSet: inDomain,
        methodology: 'Checking the revision again.',
      });
      assert.equal(third.status, 201, third.bodyText);
      const thirdId = third.json<{ challenge: { challengeId: string } }>().challenge.challengeId;
      const runnerToken = await token(
        'runner',
        'Forger',
        generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      );
      const forger = (path: string, body?: unknown) =>
        fetch(`${catalogue}${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { authorization: `Bearer ${runnerToken}`, 'content-type': 'application/json' },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      assert.equal((await forger(`/challenges/${thirdId}/claim`, {})).status, 200);
      // reports signed with a key other than the one the runner was registered with
      const other = generateKeyPairSync('ed25519');
      const otherKey = {
        keyId: 'x',
        privateKeyPem: other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        publicKeyPem: other.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        source: 'generated' as const,
      };
      const real = verifyScoreReport(reruns[0]!.report);
      assert.ok(real.ok);
      const statement = { ...(real.ok ? real.statement : ({} as ScoreStatement)), reportId: `scr_${randomBytes(8).toString('hex')}` };
      const { keyIdOfPem } = await import('../src/library/score-reports.js');
      const forgedReport = signScoreReport(
        { ...statement, runner: { keyId: keyIdOfPem(otherKey.publicKeyPem)!, instance: null } },
        { ...otherKey, keyId: keyIdOfPem(otherKey.publicKeyPem)! },
      );
      const refusedForged = await forger(`/challenges/${thirdId}/results`, { original: forgedReport, challenger: forgedReport });
      assert.equal(refusedForged.status, 422);
      assert.match(
        ((await refusedForged.json()) as { error: { message: string } }).error.message,
        /signed with the key this runner was registered with/,
      );
      // an edited report does not check out at all
      const tampered = {
        ...forgedReport,
        envelope: {
          ...forgedReport.envelope,
          payload: Buffer.from(JSON.stringify({ ...statement, results: { ...statement.results, withXo: 99 } })).toString('base64'),
        },
      };
      assert.equal(verifyScoreReport(tampered).ok, false);

      // ---- the owners end a challenge whose set is invalid; the score stands as it was
      const ended = await a.request('POST', `/organizations/${org}/registry/challenges/${thirdId}/invalid`, {
        reason: 'Its expected answers contradict the published policy.',
      });
      assert.equal(ended.status, 200, ended.bodyText);
      s = await scores();
      assert.deepEqual(
        s.current.map((e) => [e.entryId, e.status]),
        [[revision.entryId, 'standing']],
      );
      const overview = (await a.request('GET', `/organizations/${org}/registry/verification`)).json<{
        tolerancePoints: number;
        runners: { label: string }[];
        challenges: { state: string }[];
      }>();
      assert.deepEqual(overview.runners.map((r) => r.label).sort(), ['Forger', 'Publisher server', 'Verifier C']);
      assert.deepEqual(
        overview.challenges.map((x) => x.state),
        ['invalid', 'upheld', 'rejected'],
      );
      assert.equal((await a.request('PUT', `/organizations/${org}/registry/verification`, { tolerancePoints: 2.5 })).status, 200);
      assert.equal((await a.request('PUT', `/organizations/${org}/registry/verification`, { tolerancePoints: 50 })).status, 400);

      // the audit logs
      const events = (await a.request('GET', `/organizations/${org}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      for (const e of [
        'registry.score_published',
        'registry.challenge_opened',
        'registry.challenge_claimed',
        'registry.challenge_decided',
        'registry.challenge_invalidated',
        'registry.verification_set',
      ])
        assert.ok(events.includes(e), e);
      assert.match((await c.request('GET', `/workspaces/${runnerWs}/audit/events?limit=100`)).bodyText, /xo\.challenge_rerun_finished/);
      // the re-runs stay out of the runner's own Library scores
      const lib = (await c.request('GET', `/workspaces/${runnerWs}/library/packages/${encodeURIComponent(packageId)}`)).json<{
        onYourModel: unknown;
      }>();
      assert.equal(lib.onYourModel, null);
    } finally {
      await a.stop();
      await b.stop();
      await c.stop();
    }
  });
});
