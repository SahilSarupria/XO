/**
 * XO_PROTOCOL §9.2 — the Distribution client role: every fetched archive is checked (each component's hash, the Merkle root) before
 * any of it is trusted, and a partial, corrupted or tampered archive fails rather than loads in part. Runs offline.
 */
import { PackageValidator, packBundle, unpackArchive } from '@xo/package-sdk';
import { fixtureBundle } from './fixture.js';
import { Checks, must, type RoleReport } from './report.js';

export interface DistributionClient {
  readonly name: string;
  /** Unpacks and checks an archive: its manifest, every component's hash and its Merkle root. */
  verify(bytes: Uint8Array): Promise<{ readonly ok: true; readonly merkleRoot: string } | { readonly ok: false; readonly why: string }>;
}

/** XO's own client: `@xo/package-sdk`'s reader and validator. */
export const xoDistributionClient: DistributionClient = {
  name: '@xo/package-sdk',
  async verify(bytes) {
    const unpacked = await unpackArchive(bytes);
    if (!unpacked.ok) return { ok: false, why: unpacked.error.message };
    const v = new PackageValidator();
    const issues = [
      ...v.validateSchema(unpacked.value.manifest),
      ...v.validateHashes(unpacked.value),
      ...v.validateMerkleRoot(unpacked.value),
    ].filter((i) => i.severity === 'error');
    if (issues.length > 0) return { ok: false, why: issues.map((i) => i.message).join('; ') };
    return { ok: true, merkleRoot: String(unpacked.value.manifest.merkleRoot ?? '') };
  },
};

export async function checkDistribution(client: DistributionClient = xoDistributionClient): Promise<RoleReport> {
  const checks = new Checks();
  const bundle = fixtureBundle();
  const bytes = await packBundle(bundle);
  await checks.run('distribution.verify-valid', '§9.2 a valid archive verifies, and its Merkle root is the declared one', async () => {
    const r = await client.verify(bytes);
    must(r.ok, `a valid archive was refused: ${r.ok ? '' : r.why}`);
    must(r.merkleRoot === bundle.manifest.merkleRoot, `recomputed ${r.merkleRoot}, declared ${bundle.manifest.merkleRoot}`);
    return `verified ${r.merkleRoot}`;
  });
  await checks.run('distribution.reject-corrupted', '§9.2 a corrupted fetch fails integrity verification', async () => {
    const bad = new Uint8Array(bytes);
    bad[Math.floor(bad.length / 2)] = bad[Math.floor(bad.length / 2)]! ^ 0xff;
    const r = await client.verify(bad);
    must(!r.ok, 'an archive with one byte changed was accepted');
    return `refused: ${r.why.slice(0, 160)}`;
  });
  await checks.run('distribution.reject-partial', '§9.2 a partial fetch fails rather than loads partially', async () => {
    const r = await client.verify(bytes.slice(0, Math.floor(bytes.length * 0.6)));
    must(!r.ok, 'a truncated archive was accepted');
    return `refused: ${r.why.slice(0, 160)}`;
  });
  await checks.run('distribution.reject-tampered-component', '§9.2 each component is checked against its declared hash', async () => {
    const tampered = {
      ...bundle,
      components: bundle.components.map((c) =>
        c.kind === 'safety_rules' ? { ...c, data: new TextEncoder().encode(JSON.stringify({ rules: [] })) } : c,
      ),
    };
    const r = await client.verify(await packBundle(tampered));
    must(!r.ok, 'an archive whose safety rules were emptied (manifest unchanged) was accepted');
    must(/safety_rules|hash/i.test(r.why), `refused, but without naming the component: ${r.why}`);
    return `refused: ${r.why.slice(0, 160)}`;
  });
  await checks.run('distribution.reject-forged-root', '§9.2 the Merkle root is recomputed, not trusted', async () => {
    const forged = {
      ...bundle,
      manifest: { ...bundle.manifest, merkleRoot: `sha256:${'0'.repeat(64)}` as NonNullable<typeof bundle.manifest.merkleRoot> },
    };
    const r = await client.verify(await packBundle(forged));
    must(!r.ok, 'an archive declaring a Merkle root its components do not have was accepted');
    return `refused: ${r.why.slice(0, 160)}`;
  });
  await checks.run('distribution.offline', '§9.5 verification needs no network', async () => {
    const real = globalThis.fetch;
    let called = false;
    globalThis.fetch = (() => {
      called = true;
      throw new Error('offline');
    }) as typeof fetch;
    try {
      const r = await client.verify(bytes);
      must(r.ok, 'verification failed with no network');
    } finally {
      globalThis.fetch = real;
    }
    must(!called, 'verification reached for the network');
    return 'verified with the network unavailable';
  });
  return checks.report('distribution', client.name);
}
