// UW-14a/b — the instance's residency mode is enforced at the one provider boundary: chat, intelligence, runtime inference, vision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScriptableTestProvider, resolveResidency, type ModelProvider, type ProviderRequest, type ResidencyPolicy } from '@xo/ai-core';
import { SettingsInvalidError } from '@xo/instance';
import { PackageTrustPolicy } from '@xo/package-sdk';
import { TestServer, withTempDir } from './test-helpers.js';
import { extractionFromEnv } from '../src/compilations/extraction-tiers.js';
import { startInstance } from '../src/instance/start.js';
import { createHttpServer } from '../src/server.js';

const reply = (text: string) => ({
  kind: 'success' as const,
  response: { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' as const },
});

async function withChat<T>(
  residency: ResidencyPolicy,
  providers: Record<string, ModelProvider>,
  fn: (c: { server: TestServer; base: string }) => Promise<T>,
): Promise<T> {
  return withTempDir('xo-api-data-', async (dataDir) =>
    withTempDir('xo-api-workspaces-', async (workspacesDir) => {
      const server = await TestServer.start({
        workspaceDataDir: dataDir,
        workspacesDir,
        residency,
        chatProviderFactory: (id) => providers[id],
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        return await fn({ server, base: `/workspaces/${ws}` });
      } finally {
        await server.stop();
      }
    }),
  );
}

test('UAC-25 strict_local: chat with a hosted model is refused before anything is sent; a model on this server answers', async () => {
  const hosted = new ScriptableTestProvider('anthropic', [reply('should never run')]);
  const local = new ScriptableTestProvider('ollama', [reply('local answer')]);
  await withChat(resolveResidency({}), { anthropic: hosted, ollama: local }, async ({ server, base }) => {
    await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'anthropic', model: 'claude' } } });
    const thread = (await server.request('POST', `${base}/chats`, {})).json<{ threadId: string }>().threadId;
    const refused = await server.request('POST', `${base}/chats/${thread}/messages`, {
      content: 'Asha Rao, PAN ABCDE1234F, renews in March',
    });
    assert.equal(refused.status, 412, refused.bodyText);
    assert.match(refused.bodyText, /strict_local residency: nothing is sent to hosted models \(\\"anthropic\\"\).*Choose a local model/);
    assert.equal(hosted.callLog.length, 0, 'the hosted provider never saw the request');

    const settings = (await server.request('GET', `${base}/settings`)).json<{
      effect: { model: { providers: { id: string; allowedByResidency?: boolean }[] } };
    }>();
    const allowed = Object.fromEntries(settings.effect.model.providers.map((p) => [p.id, p.allowedByResidency]));
    assert.deepEqual(
      [allowed['anthropic'], allowed['openai'], allowed['ollama']],
      [false, false, true],
      'Studio can show which providers the instance allows',
    );

    await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'llama3' } } });
    const ok = await server.request('POST', `${base}/chats/${thread}/messages`, { content: 'hello' });
    assert.equal(ok.status, 201, ok.bodyText);
    assert.equal(local.callLog.length, 1);

    const ready = (await server.request('GET', '/ready')).json<{ residency?: { mode: string } }>();
    assert.equal(ready.residency?.mode, 'strict_local');
  });
});

test('masked_hosted (ADR 0087): chat reaches a contracted hosted model only as a typed request, protected values as placeholders', async () => {
  const hosted = new ScriptableTestProvider('anthropic', [reply('Noted.')]);
  await withChat(
    resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'anthropic' }),
    { anthropic: hosted },
    async ({ server, base }) => {
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'anthropic', model: 'claude' } } });
      const thread = (await server.request('POST', `${base}/chats`, {})).json<{ threadId: string }>().threadId;
      const sent = await server.request('POST', `${base}/chats/${thread}/messages`, {
        content: 'what does the policy say about a customer with email asha.rao@harbourline-brokers.in?',
      });
      assert.equal(sent.status, 201, sent.bodyText);
      assert.equal(hosted.callLog.length, 1);
      const request = JSON.stringify(hosted.callLog[0]!.messages);
      assert.equal(request.includes('asha.rao@harbourline-brokers.in'), false, 'the email address never left');
      assert.match(request, /You are XO, the assistant inside XO Studio/);
      assert.match(request, /each protected value is a placeholder/);
      const stored = sent.json<{ assistantMessage: { protected?: { placeholders: number } } }>();
      assert.ok((stored.assistantMessage.protected?.placeholders ?? 0) >= 1);
    },
  );
});

test('masked_hosted (ADR 0087): a Studio conversation reaches gemini typed, reads an attached document, and restores placeholders', async () => {
  // the model echoes a placeholder it was given: the person reads the real value, the provider never saw it
  class Echo extends ScriptableTestProvider {
    override async complete(request: ProviderRequest) {
      this.callLog.push(request);
      const ph =
        /(?<![A-Z])[A-Z]+_\d{4,6}(?!\d)/.exec(
          request.messages
            .filter((m) => m.role === 'user')
            .map((m) => m.content)
            .join('\n'),
        )?.[0] ?? 'none';
      return reply(`The file lists ${ph}.`).response;
    }
  }
  const hosted = new Echo('gemini', []);
  await withChat(
    resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'gemini' }),
    { gemini: hosted },
    async ({ server, base }) => {
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'gemini', model: 'gemini-3.5-flash-lite' } } });
      const up = await server.request(
        'POST',
        `${base}/sources?filename=contacts.csv`,
        Buffer.from('Name,Email\nAsha Rao,asha.rao@harbourline-brokers.in\n'),
      );
      assert.equal(up.status, 201, up.bodyText);
      const sourceId = up.json<{ sourceId: string }>().sourceId;
      const cnv = (await server.request('POST', `${base}/intelligence/conversations`, {})).json<{ conversationId: string }>()
        .conversationId;
      const sent = await server.request('POST', `${base}/intelligence/conversations/${cnv}/turns`, {
        message: 'Who is in this file?',
        documents: [sourceId],
      });
      assert.equal(sent.status, 201, sent.bodyText);
      const request = JSON.stringify(hosted.callLog[0]!.messages);
      assert.equal(request.includes('harbourline-brokers.in'), false, 'the address never left');
      assert.match(request, /contacts\.csv/);
      const turn = sent.json<{
        userMessage: { documents?: { name: string }[] };
        assistantMessage: { content: string; protected?: { placeholders: number }; result: { notices: { code: string }[] } };
      }>();
      assert.deepEqual(
        turn.userMessage.documents?.map((d) => d.name),
        ['contacts.csv'],
      );
      assert.ok((turn.assistantMessage.protected?.placeholders ?? 0) >= 1);
      assert.equal(/\b[A-Z]+_\d{4,6}\b/.test(turn.assistantMessage.content), false, 'the reply shows real values, not placeholders');
      assert.equal(turn.assistantMessage.result.notices[0]?.code, 'ungrounded_answer');

      // without a document, the only (hosted) model still answers: the whole loop typed (A13), and when this model cannot
      // follow its structured steps, the governed grounded answer; every call typed
      const plain = await server.request('POST', `${base}/intelligence/conversations/${cnv}/turns`, { message: 'Thanks. Anything else?' });
      assert.equal(plain.status, 201, plain.bodyText);
      assert.ok(hosted.callLog.length >= 2);
      const { isTypedEgressRequest } = await import('@xo/ai-core');
      for (const c of hosted.callLog) assert.ok(isTypedEgressRequest(c));
    },
  );
});

test('masked_hosted (ADR 0087): Ask reaches a contracted hosted model as a typed request and can ask back', async () => {
  const pick = {
    kind: 'clarify',
    workflowId: '',
    place: '',
    goal: '',
    reason: 'Which report?',
    choices: ['Open Activity', 'Set up a monthly report workflow'],
  };
  const hosted = new ScriptableTestProvider('gemini', [
    {
      kind: 'success',
      response: {
        text: JSON.stringify(pick),
        usage: { inputTokens: 1, outputTokens: 1 },
        modelUsed: 'gemini-3.5-flash-lite',
        finishReason: 'stop',
      },
    },
  ]);
  await withChat(
    resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'gemini' }),
    { gemini: hosted },
    async ({ server, base }) => {
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'gemini', model: 'gemini-3.5-flash-lite' } } });
      const r = await server.request('POST', `${base}/ask`, {
        text: 'send the report to ravi@harbourline-brokers.in',
        context: { place: 'home' },
      });
      assert.equal(r.status, 200, r.bodyText);
      const answer = r.json<{ answer: { kind: string; choices?: string[] } }>().answer;
      assert.equal(answer.kind, 'clarify');
      assert.equal(answer.choices?.length, 2);
      const sent = JSON.stringify(hosted.callLog[0]!.messages);
      assert.match(sent, /You are the Ask box of XO Studio/);
      assert.equal(sent.includes('ravi@harbourline-brokers.in'), false, 'the address never left');
    },
  );
});

test('hosted vision is refused unless residency is open; a vision model on this server is allowed', () => {
  const provider = { id: 'anthropic', describeCapabilities: () => ({ supportsVision: true }) } as unknown as ModelProvider;
  const vision = { XO_OCR_VISION_PROVIDER: 'anthropic', XO_OCR_VISION_MODEL: 'claude', XO_OCR_VISION_SENDS_IMAGES: 'yes' };
  assert.throws(
    () => extractionFromEnv(vision, () => provider, resolveResidency({})),
    /page images are real customer data: XO_RESIDENCY=strict_local never sends them/,
  );
  assert.throws(
    () =>
      extractionFromEnv(
        vision,
        () => provider,
        resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'anthropic' }),
      ),
    /XO_RESIDENCY=masked_hosted never sends them/,
  );
  assert.equal(extractionFromEnv(vision, () => provider, resolveResidency({ XO_RESIDENCY: 'open' })).pageTiers.length, 3);
  const ollama = { id: 'ollama', describeCapabilities: () => ({ supportsVision: true }) } as unknown as ModelProvider;
  assert.equal(
    extractionFromEnv({ ...vision, XO_OCR_VISION_PROVIDER: 'ollama', XO_OCR_VISION_MODEL: 'llava' }, () => ollama, resolveResidency({}))
      .pageTiers.length,
    3,
  );
});

test('open residency is refused in production by the server and by start-up settings, before anything is written', async () => {
  assert.throws(
    () => createHttpServer({ env: { XO_RESIDENCY: 'open', XO_ENV: 'production' }, packageTrustPolicy: PackageTrustPolicy.development() }),
    /refused in production/,
  );
  await withTempDir('xo-residency-', async (root) => {
    await assert.rejects(
      startInstance({ env: { XO_DATA_DIR: join(root, 'data'), XO_RESIDENCY: 'open', XO_ENV: 'production', XO_TRUST_MODE: 'enforce' } }),
      (e: unknown) => e instanceof SettingsInvalidError && e.problems.some((p) => p.name === 'XO_RESIDENCY'),
    );
  });
});

test('every model provider the API builds comes from the one guarded factory (no provider class is constructed anywhere else)', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts'))
        readFileSync(p, 'utf8')
          .split('\n')
          .forEach((line, i) => {
            if (/new (Anthropic|OpenAi|AzureOpenAi|Gemini|Ollama)Provider\(/.test(line)) found.push(`${p.slice(src.length)}:${i + 1}`);
          });
    }
  };
  walk(src);
  assert.ok(
    found.length > 0 && found.every((f) => f.startsWith('chat/model-provider.ts:')),
    `providers constructed outside the guarded factory: ${found.join(', ')}`,
  );
  assert.match(readFileSync(join(src, 'chat/model-provider.ts'), 'utf8'), /return guardProvider\(provider, residency/);
});
