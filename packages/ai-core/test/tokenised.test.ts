// ADR 0055 — tokenised records: real values cross to a contracted hosted model only as the vault's placeholders, and come back only
// where a step declared they may.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEgressRequest,
  defineTemplate,
  getInferenceDenial,
  guardProvider,
  isTypedEgressRequest,
  KnownValueDictionary,
  ProtectionScanner,
  resolveResidency,
  runWithProtection,
  tokeniseRecord,
  TokenVault,
  TokenVaultError,
  type ModelProvider,
  type ProviderRequest,
} from '../src/index.js';

const SYSTEM = defineTemplate('test/tokenised-system', 'Draft a reply to the record. Keep placeholders exactly as written.');
const masked = resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'anthropic' });

const scanner = (): ProtectionScanner => {
  const d = new KnownValueDictionary();
  d.add({ value: 'Ravi Kumar', kind: 'name' });
  d.add({ value: 'ravi.kumar@acme.in', kind: 'email' });
  return new ProtectionScanner({ dictionary: d });
};

function recorder(): ModelProvider & { seen: ProviderRequest[] } {
  const seen: ProviderRequest[] = [];
  return {
    id: 'anthropic',
    seen,
    describeCapabilities: () => ({
      providerId: 'anthropic',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 1,
    }),
    async complete(request) {
      seen.push(request);
      return { text: 'ok', usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' };
    },
  };
}

test('a tokenised record masks every known and pattern-matched value, and a hosted guard lets it through as typed', async () => {
  const vault = TokenVault.create('wf_t', new Date(), 7);
  const s = scanner();
  const rec = tokeniseRecord(
    'case',
    { note: 'Ravi Kumar (ravi.kumar@acme.in) asked about PAN ABCDE1234F', count: 2, open: true },
    s,
    vault,
  );
  assert.equal(rec.kind, 'tokenised');
  assert.ok(rec.placeholders >= 2);
  const note = String(rec.fields['note']);
  assert.equal(note.includes('Ravi'), false);
  assert.equal(note.includes('acme.in'), false);
  assert.equal(rec.fields['count'], 2);

  await runWithProtection({ scope: 'ws_t', scanner: async () => s }, async () => {
    const provider = recorder();
    const guarded = guardProvider(provider, masked);
    const request = buildEgressRequest({
      model: 'm',
      maxOutputTokens: 50,
      messages: [
        { role: 'system', parts: [SYSTEM] },
        { role: 'user', parts: [rec] },
      ],
    });
    assert.equal(isTypedEgressRequest(request), true);
    await guarded.complete(request);
    const sent = JSON.stringify(provider.seen[0]);
    assert.equal(sent.includes('Ravi'), false, 'a real name reached the provider');
    assert.match(sent, /_000\d/);
  });
});

test('tokeniseRecord refuses look-alike scanners and vaults, nested values and odd field names', () => {
  const vault = TokenVault.create('wf_t2', new Date(), 7);
  const s = scanner();
  assert.throws(() => tokeniseRecord('case', { a: 'x' }, { mask: (t: string) => ({ text: t, hits: [] }) } as never, vault), /scanner/);
  assert.throws(() => tokeniseRecord('case', { a: 'x' }, s, { tokenize: () => 'X_0001' } as never), /vault/);
  assert.throws(() => tokeniseRecord('case', { a: { b: 'Ravi Kumar' } }, s, vault), /plain value/);
  assert.throws(() => tokeniseRecord('case', { 'a b': 'x' }, s, vault), /plain name/);
  assert.throws(() => tokeniseRecord('case', { a: 'x'.repeat(20_001) }, s, vault), /limit/);
});

test('a forged tokenised part is not typed: the guard refuses it as raw text', async () => {
  const provider = recorder();
  const guarded = guardProvider(provider, masked);
  const forged = { kind: 'tokenised', name: 'case', fields: { note: 'Ravi Kumar' }, placeholders: 0 };
  assert.throws(() => buildEgressRequest({ model: 'm', maxOutputTokens: 5, messages: [{ role: 'user', parts: [forged as never] }] }));
  const raw: ProviderRequest = { model: 'm', maxOutputTokens: 5, messages: [{ role: 'user', content: JSON.stringify(forged) }] };
  await runWithProtection({ scope: 'ws_t', scanner: async () => scanner() }, async () => {
    assert.equal(getInferenceDenial(await guarded.complete(raw).catch((e: unknown) => e))?.reason, 'residency_untyped_egress');
  });
  assert.equal(provider.seen.length, 0);
});

test('restoreText puts real values back for issued placeholders only, and hasPlaceholder finds them', () => {
  const vault = TokenVault.create('wf_t3', new Date(), 7);
  const rec = tokeniseRecord('case', { who: 'Ravi Kumar' }, scanner(), vault);
  const ph = String(rec.fields['who']);
  assert.equal(vault.hasPlaceholder(`Dear ${ph},`), true);
  assert.equal(vault.hasPlaceholder('ISO_9001 is a standard'), false);
  assert.deepEqual(vault.restoreText(`Dear ${ph}, thanks.`, 'body'), { text: 'Dear Ravi Kumar, thanks.', restored: 1 });
  assert.throws(
    () => vault.restoreText(`Dear ${ph.replace(/\d+$/, '0099')}`, 'body'),
    (e: unknown) => e instanceof TokenVaultError && e.code === 'unknown_placeholder',
  );
});
