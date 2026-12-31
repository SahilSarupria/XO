import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { toJson } from '@xo/xoir';
import { compileSources, type CompileSourcesResult } from '../../src/pipeline/compile-sources.js';
import { UnitMemo, canonicalText, type UnitExtractionCache } from '../../src/pipeline/incremental.js';
import { NodePdfLoader } from '../../src/pdf/pdf-loader.js';
import { recoverUnreadPages, InMemoryRecoveryCache } from '../../src/extraction/router.js';
import type { PageRecovery, PageTier } from '../../src/extraction/types.js';
import type { ExperienceUnit } from '../../src/semantic/types.js';
import { buildTestPdf } from '../pdf/fixtures/build-test-pdf.js';

function memoryCache(): UnitExtractionCache & { readonly entries: Map<string, Uint8Array>; reads: number } {
  const entries = new Map<string, Uint8Array>();
  const c = {
    entries,
    reads: 0,
    get: async (k: string) => {
      c.reads++;
      return entries.get(k);
    },
    set: async (k: string, v: Uint8Array) => void entries.set(k, v),
  };
  return c;
}

const policy = (exceptions: string, extra = '') => `# Refund policy

## Eligibility
A customer must request a refund within 30 days of purchase. If the order total exceeds 500 USD, a manager must approve the refund.

## Process
1. Verify the order number in the billing system.
2. Check the payment method.
3. Issue the refund to the original payment method.

## Exceptions
${exceptions}

## Notifications
Send the customer a confirmation email after the refund is issued.
${extra}`;

const now = () => '2026-01-01T00:00:00.000Z';
async function compile(text: string, cache?: UnitExtractionCache): Promise<CompileSourcesResult> {
  const r = await compileSources([{ kind: 'document', text, sourcePath: 'refunds.md' }], {
    now,
    ...(cache !== undefined ? { incremental: { cache } } : {}),
  });
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  return r.value;
}
const stage = (r: CompileSourcesResult, s: string) => r.incremental!.stages.find((x) => x.stage === s)!;
/** Everything a compilation produced that a person or a later stage reads (timings aside). */
const outcome = (r: CompileSourcesResult) =>
  canonicalText({
    graph: toJson(r.graph),
    policy: r.policy,
    unclassified: r.unclassified,
    notRead: r.notRead,
    readiness: r.executionReadiness,
    review: r.reviewQueue,
    diagnostics: r.diagnostics.map((d) => ({ ...d, durationMs: undefined })),
  });

test('X21: changing one section reads again only its units, and the result is exactly what a fresh compilation makes', async () => {
  const cache = memoryCache();
  const first = await compile(policy('Digital goods are never refunded.'), cache);
  assert.equal(first.incremental?.kept, true);
  for (const s of ['knowledge', 'capability', 'reasoning']) {
    assert.equal(stage(first, s).reused, 0);
    assert.equal(stage(first, s).extracted, stage(first, s).units);
  }
  const changed = policy('Digital goods are refunded only when the download failed.');
  const second = await compile(changed, cache);
  const units = stage(second, 'knowledge').units;
  assert.ok(units >= 5);
  for (const s of ['knowledge', 'capability', 'reasoning']) {
    assert.equal(stage(second, s).extracted, 1, `${s}: only the changed section's unit is read again`);
    assert.equal(stage(second, s).reused, units - 1);
  }
  const fresh = await compile(changed);
  assert.equal(fresh.incremental, undefined);
  assert.equal(second.graph.contentHash(), fresh.graph.contentHash());
  assert.equal(outcome(second), outcome(fresh), 'graph, policy, review and every report match a compilation from scratch');
});

test('X21: an unchanged document is taken whole from earlier readings; a new section is the only one read', async () => {
  const cache = memoryCache();
  const text = policy('Digital goods are never refunded.');
  const first = await compile(text, cache);
  const again = await compile(text, cache);
  for (const s of ['knowledge', 'capability', 'reasoning']) assert.equal(stage(again, s).reused, stage(again, s).units);
  assert.equal(outcome(again), outcome(first));
  const longer = `${text}\n## Records\nThe agent must log every refund in the refunds register.\n`;
  const grown = await compile(longer, cache);
  assert.equal(stage(grown, 'knowledge').extracted, 1);
  assert.equal(outcome(grown), outcome(await compile(longer)));
});

test('X21: a reading is kept relative to its unit, so it is reused when the same section appears in another document', async () => {
  const cache = memoryCache();
  await compileSources([{ kind: 'document', text: policy('A.'), sourcePath: 'one.md' }], { now, incremental: { cache } });
  const other = await compileSources([{ kind: 'document', text: policy('B.'), sourcePath: 'two.md' }], {
    now,
    incremental: { cache },
  });
  assert.ok(other.ok);
  const fresh = await compileSources([{ kind: 'document', text: policy('B.'), sourcePath: 'two.md' }], { now });
  assert.ok(fresh.ok);
  assert.ok(stage(other.value, 'knowledge').reused > 0);
  // every node's provenance names the new document and its own units, never the earlier ones
  assert.equal(outcome(other.value), outcome(fresh.value));
});

test('X21: readings are never crossed between compiler builds, and a model with no identity keeps nothing', async () => {
  const cache = memoryCache();
  const unit = {
    id: 'eu_0123456789abcdef0123456789abcdef',
    title: 'T',
    headingTitle: undefined,
    semanticType: 'paragraph',
    content: 'Send the notice.',
    provenance: {
      documentPath: 'src_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      pages: [1],
      sectionPath: ['T'],
      blockProvenance: [],
      blockIndexRange: [0, 0],
    },
    hierarchy: { depth: 1, parentUnitId: undefined, siblingUnitIds: [] },
    confidence: 1,
    relationships: [],
    documentReferences: [],
    metadata: {},
  } as unknown as ExperienceUnit;
  let reads = 0;
  const read = async () => {
    reads++;
    return { ok: true as const, value: { unitId: unit.id, doc: unit.provenance.documentPath } };
  };
  await new UnitMemo(cache, 'build-a').run('knowledge', unit, {}, undefined, read);
  await new UnitMemo(cache, 'build-a').run('knowledge', unit, {}, undefined, read);
  assert.equal(reads, 1, 'the same build reuses');
  await new UnitMemo(cache, 'build-b').run('knowledge', unit, {}, undefined, read);
  assert.equal(reads, 2, 'another build reads again');
  // the same unit in another document: the reading comes back with that document's ids
  const moved = {
    ...unit,
    id: 'eu_fedcba9876543210fedcba9876543210',
    provenance: { ...unit.provenance, documentPath: 'src_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
  } as ExperienceUnit;
  const rebased = await new UnitMemo(cache, 'build-a').run('knowledge', moved, {}, undefined, read);
  assert.equal(reads, 2);
  assert.deepEqual(rebased.ok && rebased.value, { unitId: moved.id, doc: moved.provenance.documentPath });
  // a reading that is not plain data is used and not kept; a corrupt entry is read again
  const before = cache.entries.size;
  const odd = await new UnitMemo(cache, 'build-c').run('knowledge', unit, {}, undefined, async () => ({
    ok: true as const,
    value: { f: () => 1 },
  }));
  assert.ok(odd.ok);
  assert.equal(cache.entries.size, before);
  for (const k of cache.entries.keys()) cache.entries.set(k, new Uint8Array([1, 2, 3]));
  await new UnitMemo(cache, 'build-a').run('knowledge', unit, {}, undefined, read);
  assert.equal(reads, 3);

  const fake = {
    inferenceBounded: () => true,
    extractKnowledge: async () => ({ ok: false, error: new Error('x') }),
    extractCapabilities: async () => ({ ok: false, error: new Error('x') }),
    extractReasoning: async () => ({ ok: false, error: new Error('x') }),
    extractDecisionGraph: async () => ({ ok: false, error: new Error('x') }),
    extractConstraints: async () => ({ ok: false, error: new Error('x') }),
  } as never;
  const withModel = await compileSources([{ kind: 'document', text: policy('A.'), sourcePath: 'm.md' }], {
    now,
    aiCore: fake,
    allowUnboundedInference: true,
    incremental: { cache: memoryCache() },
  });
  assert.ok(withModel.ok);
  assert.equal(withModel.value.incremental?.kept, false);
  assert.match(withModel.value.incremental?.why ?? '', /model/);
});

test("X21: no per-unit extractor, nor any code it calls, reads a unit's place among other units or where its blocks sit", async () => {
  // both are left out of a reading's key; merging and the relationship builders read them, and run over the whole document each time
  const root = fileURLToPath(new URL('../../src/', import.meta.url));
  // (and the memo itself, which is what leaves them out)
  const wholeDocument = /(?:merge|relationship-builder|edge-builder|pipeline\/incremental)\.ts$/;
  const pending: string[] = [];
  for (const dir of ['knowledge', 'capabilities', 'reasoning'])
    for (const name of await readdir(join(root, dir)))
      if (name.endsWith('.ts') && !wholeDocument.test(name)) pending.push(join(root, dir, name));
  const seen = new Set<string>();
  const offenders: string[] = [];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = await readFile(file, 'utf8');
    // declarations name the fields without reading them
    if (
      !file.endsWith('/types.ts') &&
      /\b(?:unit|u)\.(?:relationships|hierarchy)\b|parentUnitId|siblingUnitIds|blockProvenance|blockIndexRange/.test(text)
    )
      offenders.push(file.slice(root.length));
    for (const m of text.matchAll(/^import (?!type )[^;]*?from '(\.{1,2}\/[^']+)\.js'/gms)) {
      const target = join(file, '..', `${m[1]}.ts`);
      if (!wholeDocument.test(target)) pending.push(target);
    }
  }
  assert.ok(seen.size > 30, `the walk follows the extractors' imports (${seen.size} files)`);
  assert.deepEqual(offenders, []);
});

test('X21: a scanned page is kept by what it draws, so another version of the file re-reads only its changed page', async () => {
  const scan = (marker: string) => ({ contentOps: '', image: true, rawContent: `q 612 0 0 792 0 0 cm /Im1 Do Q\n% ${marker}` });
  const v1 = buildTestPdf({ title: 'Claims v1', pages: [scan('a'), scan('b'), scan('c')] });
  const v2 = buildTestPdf({ title: 'Claims v2', pages: [scan('a'), scan('b changed'), scan('c')] });
  const load = (bytes: Uint8Array) => {
    const r = new NodePdfLoader().load(bytes, 'claims.pdf');
    assert.ok(r.ok);
    return r.value;
  };
  const d1 = load(v1);
  const d2 = load(v2);
  assert.ok(d1.pages.every((p) => p.requiresOcr && p.contentDigest !== undefined));
  assert.equal(d1.pages[0]!.contentDigest, d2.pages[0]!.contentDigest);
  assert.notEqual(d1.pages[1]!.contentDigest, d2.pages[1]!.contentDigest);
  assert.equal(d1.pages[2]!.contentDigest, d2.pages[2]!.contentDigest);

  const calls: number[] = [];
  const tier: PageTier = {
    name: 'ocr',
    version: '1',
    costClass: 'local',
    handles: (p) => p.requiresOcr,
    async recover({ page }): Promise<PageRecovery | undefined> {
      calls.push(page.pageNumber);
      return { lines: [{ text: `Page ${page.pageNumber} text`, x: 72, y: 700, fontSizePt: 11 }], confidence: 0.9 };
    },
  };
  const cache = new InMemoryRecoveryCache();
  await recoverUnreadPages(d1, v1, [tier], {}, cache);
  assert.deepEqual(calls, [1, 2, 3]);
  calls.length = 0;
  const { ledger } = await recoverUnreadPages(d2, v2, [tier], {}, cache);
  assert.deepEqual(calls, [2], 'only the changed page is read again');
  assert.deepEqual(ledger.entries.map((e) => [e.page, e.outcome]).sort(), [
    [1, 'cache_hit'],
    [2, 'recovered'],
    [3, 'cache_hit'],
  ]);
});
