/**
 * X19 (SPECIFICATION §9) — searching a workspace's XOs by what they can do: "an expert in acquisitions" finds the XOs whose
 * structure (capabilities, domain and scope, decisions, knowledge, tests, workflows) is about acquisitions, ranked by
 * relevance × trust × fit with this workspace's model (`@xo/registry`'s `rankByCapability`).
 *
 * - Relevance: from the XO's package as published (its kept archive; a package without one is found by its manifest only).
 * - Trust, from 0.4 (nothing known) to 1, only from what this workspace can check: its author's and a different reviewer's
 *   signatures under keys this workspace holds (X12) +0.3; its own tests run on this workspace's model with it scoring better than
 *   the model alone (X3) +0.2 (measured, not better: +0.05); benchmark runs recorded by its publisher +0.1; signature entries
 *   present but not checked +0.05.
 * - Fit: what of the XO's model-facing expertise (knowledge, worked examples, cases, guidance) the workspace's primary model is
 *   given (L7: `fitOf`), from 0.6 (none) to 1 (all); an XO it cannot be used with at all 0.2; an XO with nothing for a model (its
 *   decisions XO runs itself) 1. With no model selected, fit is not measured and counts as 1.
 *
 * What each package is found by is worked out once per package and process (packages never change once published).
 */
import { profileOf, rankByCapability, type RankedXo, type SearchCandidate, type SearchProfile } from '@xo/registry';
import type { FsPackageRepository } from '@xo/registry';
import type { PackageRecord } from '@xo/registry-core';
import type { PackageBundle } from '@xo/package-sdk';
import type { BlobStore } from '@xo/storage';
import type { ComponentKind, XoMetadata } from '@xo/types';
import { authorAndReviewer, type SigningKey } from '../capabilities/signing-keys.js';
import { fitOf, kindWords } from '../capabilities/portability.js';
import { loadArchive, retainedBundle, type BenchmarkSummary } from './package-meta.js';
import type { SuiteRunSummary } from './suite-runs.js';

const MODEL_FACING: readonly ComponentKind[] = [
  'knowledge_graph',
  'long_term_memory_graph',
  'reasoning_traces',
  'case_library',
  'prompt_strategies',
];
const PROFILE_CACHE_LIMIT = 1_000;
const profiles = new Map<string, { readonly profile: SearchProfile; readonly bundle?: PackageBundle }>();

async function profileOfRecord(archives: BlobStore, record: PackageRecord): Promise<{ profile: SearchProfile; bundle?: PackageBundle }> {
  const key = `${record.id}:${record.manifest.merkleRoot ?? ''}`;
  const known = profiles.get(key);
  if (known !== undefined) return known;
  let entry: { profile: SearchProfile; bundle?: PackageBundle };
  if ((await loadArchive(archives, record.id)) === undefined) entry = { profile: profileOf(record.manifest) };
  else {
    try {
      const bundle = await retainedBundle(archives, record.id);
      let metadata: XoMetadata | undefined;
      try {
        metadata = JSON.parse(new TextDecoder().decode(bundle.ancillary.metadataJson)) as XoMetadata;
        if (typeof metadata?.domain !== 'string' || !Array.isArray(metadata.scope)) metadata = undefined;
      } catch {
        metadata = undefined;
      }
      entry = {
        profile: profileOf(
          bundle.manifest,
          metadata,
          bundle.components.map((c) => ({ kind: c.kind, data: c.data })),
        ),
        bundle,
      };
    } catch {
      entry = { profile: profileOf(record.manifest) };
    }
  }
  if (profiles.size >= PROFILE_CACHE_LIMIT) profiles.delete(profiles.keys().next().value!);
  profiles.set(key, entry);
  return entry;
}

function trustOf(record: PackageRecord, keys: readonly SigningKey[], bench: BenchmarkSummary, onYourModel: SuiteRunSummary | null) {
  let score = 0.4;
  const because: string[] = [];
  const m = record.manifest;
  if (keys.length > 0 && authorAndReviewer(m, keys).acceptable) {
    score += 0.3;
    because.push('signed by its author and a different reviewer, with keys this workspace holds');
  } else if ((m.signatures ?? []).length > 0) {
    score += 0.05;
    because.push('signature entries present, not checked here');
  } else because.push('not signed');
  if (onYourModel !== null && onYourModel.withXo !== null && onYourModel.alone !== null) {
    if (onYourModel.withXo > onYourModel.alone) {
      score += 0.2;
      because.push(`its own tests on your model: ${onYourModel.withXo}% with it, ${onYourModel.alone}% alone`);
    } else {
      score += 0.05;
      because.push(`its own tests on your model: ${onYourModel.withXo}% with it, ${onYourModel.alone}% alone (no better)`);
    }
  } else because.push('not yet tested on your model');
  if (bench.runs > 0) {
    score += 0.1;
    because.push(`${bench.runs} benchmark ${bench.runs === 1 ? 'run' : 'runs'} recorded by its publisher, not independently checked`);
  }
  return { score: Math.min(1, Number(score.toFixed(3))), because };
}

function fitOfHost(bundle: PackageBundle | undefined, host: { provider: string; model: string } | null) {
  if (host === null) return { score: 1, because: ['no model is selected for this workspace, so fit is not measured'] };
  if (bundle === undefined) return { score: 0.7, because: ['its package file was not kept here, so fit is not measured'] };
  const held = MODEL_FACING.filter((k) => bundle.manifest.components[k] !== undefined);
  if (held.length === 0) return { score: 1, because: ['nothing in it is for a model: XO runs its decisions itself'] };
  const { fit } = fitOf(bundle, host);
  if (fit.refused !== undefined) return { score: 0.2, because: [fit.refused] };
  const given = held.filter((k) => fit.given.includes(k));
  const missing = held.filter((k) => !fit.given.includes(k));
  return {
    score: Number((0.6 + (0.4 * given.length) / held.length).toFixed(3)),
    because: [
      given.length === 0
        ? `${host.provider}/${host.model} is given none of its ${held.map(kindWords).join(', ')}`
        : `${host.provider}/${host.model} is given its ${given.map(kindWords).join(', ')}${missing.length > 0 ? `, not its ${missing.map(kindWords).join(', ')}` : ''}`,
    ],
  };
}

export interface LibrarySearch {
  readonly ranked: readonly RankedXo[];
  readonly host: { readonly provider: string; readonly model: string } | null;
}

/** The workspace's XOs ranked for `query`. */
export async function searchLibrary(input: {
  readonly query: string;
  readonly packages: FsPackageRepository;
  readonly archives: BlobStore;
  readonly keys: readonly SigningKey[];
  readonly host: { readonly provider: string; readonly model: string } | null;
  readonly benchOf: (packageId: string) => Promise<BenchmarkSummary>;
  readonly onYourModelOf: (packageId: string) => Promise<SuiteRunSummary | null>;
}): Promise<LibrarySearch> {
  const candidates: SearchCandidate[] = [];
  for (const record of await input.packages.listAll()) {
    const { profile, bundle } = await profileOfRecord(input.archives, record);
    candidates.push({
      id: record.id,
      profile,
      trust: trustOf(record, input.keys, await input.benchOf(record.id), await input.onYourModelOf(record.id)),
      fit: fitOfHost(bundle, input.host),
    });
  }
  return { ranked: rankByCapability(input.query, candidates), host: input.host };
}
