/**
 * XO_PROTOCOL §8 — the Registry role, checked from outside over HTTP, as any client or another registry sees it: discovery (§8.2),
 * a content-addressed index a mirror can diff against (§8.3), archives that verify against the ids they are listed under (§9.2),
 * signatures as published (§8.3), private catalogues refusing anonymous readers, and — given a publish token — that a version, once
 * published, never changes (§5.4).
 */
import { PackageValidator, unpackArchive } from '@xo/package-sdk';
import { fixtureArchive } from './fixture.js';
import { Checks, must, type RoleReport } from './report.js';

export interface RegistryTarget {
  /** The catalogue's address: `https://<host>/registry/v1/catalogues/<organisation>`. */
  readonly catalogueUrl: string;
  /** A read token, for a private catalogue. */
  readonly token?: string;
  /** A publish token: checks immutability by publishing a probe package (it stays in the catalogue). */
  readonly publishToken?: string;
  /** Archives to download and verify (default 20). */
  readonly maxArchives?: number;
  readonly fetch?: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: Uint8Array }) => Promise<Response>;
}

const ID = /^sha256:[0-9a-f]{64}$/;

export async function checkRegistry(t: RegistryTarget): Promise<RoleReport> {
  const checks = new Checks();
  const doFetch = t.fetch ?? ((url, init) => fetch(url, init as RequestInit));
  const base = t.catalogueUrl.replace(/\/+$/, '');
  const m = /^(https?:\/\/[^/]+.*)\/registry\/v1\/catalogues\/([^/]+)$/.exec(base);
  const auth = (tok?: string): Record<string, string> => (tok !== undefined ? { authorization: `Bearer ${tok}` } : {});
  const getJson = async (url: string, tok?: string): Promise<Record<string, unknown>> => {
    const r = await doFetch(url, { headers: { accept: 'application/json', ...auth(tok) } });
    must(r.status === 200, `GET ${url.replace(base, '…')} answered ${r.status}`);
    const v = (await r.json()) as unknown;
    must(typeof v === 'object' && v !== null && !Array.isArray(v), 'the answer is not a JSON object');
    return v as Record<string, unknown>;
  };
  if (m === null) {
    await checks.run('registry.address', '§8.2 a catalogue is addressed as …/registry/v1/catalogues/<namespace>', () => {
      throw new Error(`${t.catalogueUrl} is not a catalogue address`);
    });
    return checks.report('registry', t.catalogueUrl);
  }
  const origin = m[1]!;

  await checks.run(
    'registry.discovery',
    '§8.2 a discovery endpoint names the protocol, its versions, namespaces and federation peers',
    async () => {
      const info = await getJson(`${origin}/registry/v1/info`);
      must(info['protocol'] === 'xo-registry/1', `protocol is ${String(info['protocol'])}`);
      must(Array.isArray(info['specVersions']) && (info['specVersions'] as unknown[]).includes('1.0'), 'specVersions does not include 1.0');
      must(Array.isArray(info['catalogues']), 'no list of public namespaces (catalogues)');
      must(Array.isArray(info['peers']), 'no list of federation peers');
      return `protocol ${String(info['protocol'])}, ${(info['catalogues'] as unknown[]).length} public catalogue(s), ${(info['peers'] as unknown[]).length} peer(s)`;
    },
  );

  let visibility: unknown;
  await checks.run('registry.catalogue', '§8.2 the catalogue describes itself', async () => {
    const c = await getJson(base, t.token);
    must(c['protocol'] === 'xo-registry/1', 'the catalogue does not name its protocol');
    must(typeof c['name'] === 'string', 'the catalogue has no name');
    visibility = c['visibility'];
    must(visibility === 'public' || visibility === 'private', 'the catalogue does not say who may read it');
    return `${String(c['name'])}, ${String(visibility)}`;
  });

  if (visibility === 'private')
    await checks.run('registry.private', '§8.5 a private catalogue is not read without a token', async () => {
      const r = await doFetch(`${base}/packages`, { headers: { accept: 'application/json' } });
      must(r.status === 401 || r.status === 403, `an anonymous read answered ${r.status}`);
      return `an anonymous read answered ${r.status}`;
    });
  else checks.skip('registry.private', '§8.5 a private catalogue is not read without a token', 'the catalogue is public');

  let roots: { id: string; name: string; version: string; signed: boolean }[] = [];
  await checks.run('registry.index', '§8.3 a content-addressed index a mirror can diff against, matching the listing', async () => {
    const idx = await getJson(`${base}/index`, t.token);
    must(Array.isArray(idx['roots']), 'the index has no roots');
    roots = (idx['roots'] as Record<string, unknown>[]).map((r) => ({
      id: String(r['id']),
      name: String(r['name']),
      version: String(r['version']),
      signed: r['signed'] === true,
    }));
    must(
      roots.every((r) => ID.test(r.id)),
      'an index entry is not a sha256 Merkle root',
    );
    must(new Set(roots.map((r) => r.id)).size === roots.length, 'the index lists a root twice');
    const listed = await getJson(`${base}/packages`, t.token);
    const ids = new Set(((listed['packages'] ?? []) as Record<string, unknown>[]).map((p) => String(p['id'])));
    must(ids.size === roots.length && roots.every((r) => ids.has(r.id)), 'the index and the listing disagree');
    return `${roots.length} root(s)`;
  });

  const sample = roots.slice(0, t.maxArchives ?? 20);
  if (sample.length === 0)
    checks.skip('registry.integrity', '§9.2 every archive verifies against the id it is listed under', 'the catalogue holds no package');
  else
    await checks.run('registry.integrity', '§9.2 every archive verifies against the id it is listed under', async () => {
      const v = new PackageValidator();
      for (const r of sample) {
        const res = await doFetch(`${base}/archives/${encodeURIComponent(r.id)}`, { headers: auth(t.token) });
        if (res.status === 402) continue; // a commercial XO: its license gates it, not its integrity
        must(res.status === 200, `${r.name} ${r.version}: the archive answered ${res.status}`);
        const unpacked = await unpackArchive(new Uint8Array(await res.arrayBuffer()));
        must(unpacked.ok, `${r.name} ${r.version}: not a valid archive (${unpacked.ok ? '' : unpacked.error.message})`);
        const bad = [...v.validateHashes(unpacked.value), ...v.validateMerkleRoot(unpacked.value)].filter((i) => i.severity === 'error');
        must(bad.length === 0, `${r.name} ${r.version}: ${bad.map((i) => i.message).join('; ')}`);
        const mf = unpacked.value.manifest;
        must(mf.merkleRoot === r.id, `${r.name} ${r.version} is listed as ${r.id} but its root is ${String(mf.merkleRoot)}`);
        must(mf.name === r.name && mf.version === r.version, `${r.id} is listed as ${r.name} ${r.version} but is ${mf.name} ${mf.version}`);
        must(
          (mf.signatures ?? []).length > 0 === r.signed,
          `${r.name} ${r.version}: the index says signed=${r.signed}, the archive disagrees`,
        );
      }
      return `${sample.length} archive(s) verified, signatures as listed`;
    });

  await checks.run('registry.unknown', '§8.4 an id the registry does not hold is not served', async () => {
    const r = await doFetch(`${base}/archives/${encodeURIComponent(`sha256:${'0'.repeat(64)}`)}`, { headers: auth(t.token) });
    must(r.status === 404, `an unknown id answered ${r.status}`);
    return 'answered 404';
  });

  if (t.publishToken === undefined)
    checks.skip('registry.immutable', '§5.4 a published version never changes', 'no publish token given (it publishes a probe package)');
  else
    await checks.run('registry.immutable', '§5.4 a published version never changes', async () => {
      const version = `0.0.${Date.now()}`;
      const post = (bytes: Uint8Array) =>
        doFetch(`${base}/packages`, {
          method: 'POST',
          headers: { ...auth(t.publishToken), 'content-type': 'application/vnd.xo.package' },
          body: bytes,
        });
      const first = await post(await fixtureArchive({ version }));
      must(first.status === 201, `publishing the probe answered ${first.status}`);
      const again = await post(await fixtureArchive({ version }));
      must(again.status === 200, `publishing the same bytes again answered ${again.status}`);
      const other = await post(await fixtureArchive({ version, variant: 'changed' }));
      must(other.status === 409, `publishing other content as the same version answered ${other.status}`);
      return `xo-conformance-probe ${version}: published, the same again accepted as already there, other content refused`;
    });

  return checks.report('registry', base);
}
