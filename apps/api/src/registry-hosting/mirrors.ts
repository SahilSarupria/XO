/**
 * X20 (XO_PROTOCOL §8.3, §8.5) — a catalogue that mirrors others, and the federation peers it names.
 *
 * - **Mirroring is pull, content-addressed.** The catalogue reads a source catalogue's index (its packages' Merkle roots) and works out
 *   what it is missing purely from the roots it already holds; no other sync protocol. Each missing archive is fetched, checked as
 *   any publish is (schema, every component's hash, the Merkle root, which must be the id the source listed, the instance trust
 *   policy) and kept byte for byte, so its signatures and canonical reference are the original's. A name and version this catalogue
 *   already holds with other content is never overwritten: it is reported as refused.
 * - **Provenance.** Each mirrored package records where it came from and when; readers see it.
 * - **Peers.** A catalogue names the catalogues it federates with; discovery lists them (metadata only: federating does not copy
 *   content, mirroring does).
 * - A source token, when the source is private, is kept sealed with the organisation's key (`XO_CREDENTIALS_KEY`).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tenantKey } from '@xo/connectors';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { unpackArchive } from '@xo/package-sdk';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { catalogueUrl, registryFetch } from '../library/hosted-registries.js';
import { orgDir } from '../organizations/organization.js';
import type { Catalogue } from './catalogue.js';

export const MAX_MIRRORS = 10;
export const MAX_PEERS = 50;
/** Archives brought in by one sync; the rest come with the next. */
export const MAX_PER_SYNC = 200;
const JSON_CAP = 8 * 1024 * 1024;
const ARCHIVE_CAP = 32 * 1024 * 1024;

export interface SyncReport {
  readonly at: string;
  /** Roots the source lists. */
  readonly listed: number;
  readonly fetched: readonly { readonly id: string; readonly name: string; readonly version: string }[];
  /** Already here (by root), so nothing was fetched. */
  readonly already: number;
  readonly refused: readonly { readonly id: string; readonly name: string; readonly version: string; readonly why: string }[];
  /** Left for the next sync (more than one sync brings in). */
  readonly remaining: number;
}

export interface Mirror {
  readonly mirrorId: string;
  readonly url: string;
  readonly name: string;
  readonly withToken: boolean;
  readonly addedBy: string;
  readonly addedAt: string;
  readonly lastSync?: SyncReport;
  readonly lastError?: { readonly at: string; readonly message: string };
}
interface StoredMirror extends Mirror {
  readonly sealed?: { readonly iv: string; readonly tag: string; readonly data: string };
}
interface MirrorState {
  readonly mirrors: readonly StoredMirror[];
  readonly peers: readonly string[];
  /** Mirrored packages: where each came from. */
  readonly provenance: Readonly<Record<string, { readonly from: string; readonly mirrorId: string; readonly at: string }>>;
}

const chains = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(key, run);
  const forget = () => {
    if (chains.get(key) === run) chains.delete(key);
  };
  run.then(forget, forget);
  return run;
}
const view = ({ sealed: _s, ...m }: StoredMirror): Mirror => m;

export class CatalogueMirrors {
  private readonly file: string;

  constructor(
    private readonly dataRootDir: string,
    private readonly orgId: string,
    private readonly env: Readonly<Record<string, string | undefined>>,
  ) {
    this.file = join(orgDir(dataRootDir, orgId), 'registry-hosting', 'mirrors.json');
  }

  async state(): Promise<MirrorState> {
    try {
      const s = JSON.parse(await readFile(this.file, 'utf8')) as Partial<MirrorState>;
      return {
        mirrors: Array.isArray(s.mirrors) ? s.mirrors : [],
        peers: Array.isArray(s.peers) ? s.peers : [],
        provenance: typeof s.provenance === 'object' && s.provenance !== null ? s.provenance : {},
      };
    } catch {
      return { mirrors: [], peers: [], provenance: {} };
    }
  }
  private change<T>(f: (s: MirrorState) => { state: MirrorState; result: T }): Promise<T> {
    return serial(this.file, async () => {
      const { state, result } = f(await this.state());
      await mkdir(join(this.file, '..'), { recursive: true });
      const tmp = `${this.file}.${randomBytes(4).toString('hex')}`;
      await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
      await rename(tmp, this.file);
      return result;
    });
  }

  private async key(): Promise<Buffer> {
    const config = await loadCredentialsConfig(this.dataRootDir, this.env);
    if (config === undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a source token needs XO_CREDENTIALS_KEY on this instance (it is kept sealed)');
    return tenantKey(config.masterKey, `\u0000registry-mirrors:${this.orgId}`);
  }
  private async seal(id: string, token: string): Promise<NonNullable<StoredMirror['sealed']>> {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', await this.key(), iv);
    c.setAAD(Buffer.from(id));
    const data = Buffer.concat([c.update(token, 'utf8'), c.final()]);
    return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
  }
  private async open(m: StoredMirror): Promise<string | undefined> {
    if (m.sealed === undefined) return undefined;
    const d = createDecipheriv('aes-256-gcm', await this.key(), Buffer.from(m.sealed.iv, 'base64'));
    d.setAAD(Buffer.from(m.mirrorId));
    d.setAuthTag(Buffer.from(m.sealed.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(m.sealed.data, 'base64')), d.final()]).toString('utf8');
  }

  private async json(url: string, token: string | undefined): Promise<Record<string, unknown>> {
    const r = await registryFetch(this.env, url, { ...(token !== undefined ? { token } : {}), cap: JSON_CAP });
    if (r.status === 401 || r.status === 403)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the source catalogue refused this mirror’s token');
    if (r.status !== 200) throw new XoError(ErrorCode.IO_ERROR, `the source catalogue answered ${r.status}`);
    try {
      const v = JSON.parse(new TextDecoder().decode(r.bytes)) as unknown;
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      // fall through
    }
    throw new XoError(ErrorCode.IO_ERROR, 'the source catalogue did not answer with JSON');
  }

  async list(): Promise<{ readonly mirrors: readonly Mirror[]; readonly peers: readonly string[] }> {
    const s = await this.state();
    return { mirrors: s.mirrors.map(view), peers: s.peers };
  }

  /** Where a mirrored package came from (undefined for one published here). */
  async provenance(): Promise<MirrorState['provenance']> {
    return (await this.state()).provenance;
  }

  /** Adds a source, after reading it once (so a wrong address or token is said now). Never this catalogue itself. */
  async add(input: { readonly url: unknown; readonly token?: unknown }, self: string | null, by: string): Promise<Mirror> {
    const url = catalogueUrl(input.url, this.env);
    if (self !== null && url === self) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a catalogue does not mirror itself');
    const token = input.token === undefined || input.token === null || input.token === '' ? undefined : input.token;
    if (token !== undefined && (typeof token !== 'string' || !/^xoreg_[A-Za-z0-9_-]{20,100}$/.test(token)))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"token" is a registry token (xoreg_…) the source catalogue’s organisation made');
    const info = await this.json(url, token as string | undefined);
    if (info['protocol'] !== 'xo-registry/1') throw new XoError(ErrorCode.IO_ERROR, 'that address is not an XO registry catalogue');
    // the same catalogue under another address (organisation ids are random: another instance's never matches)
    if (info['catalogue'] === this.orgId) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a catalogue does not mirror itself');
    const mirrorId = `mir_${randomBytes(8).toString('hex')}`;
    const made: StoredMirror = {
      mirrorId,
      url,
      name: typeof info['name'] === 'string' && info['name'].trim() !== '' ? info['name'].slice(0, 120) : url,
      withToken: token !== undefined,
      addedBy: by,
      addedAt: new Date().toISOString(),
      ...(token !== undefined ? { sealed: await this.seal(mirrorId, token as string) } : {}),
    };
    return this.change((s) => {
      if (s.mirrors.length >= MAX_MIRRORS)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `a catalogue mirrors at most ${MAX_MIRRORS} sources`);
      if (s.mirrors.some((m) => m.url === url)) throw new XoError(ErrorCode.ALREADY_EXISTS, 'this catalogue is already a source');
      return { state: { ...s, mirrors: [...s.mirrors, made] }, result: view(made) };
    });
  }

  async remove(mirrorId: string): Promise<Mirror> {
    return this.change((s) => {
      const m = s.mirrors.find((x) => x.mirrorId === mirrorId);
      if (m === undefined) throw new NotFoundError(`mirror "${mirrorId}"`);
      return { state: { ...s, mirrors: s.mirrors.filter((x) => x.mirrorId !== mirrorId) }, result: view(m) };
    });
  }

  async setPeers(raw: unknown): Promise<readonly string[]> {
    if (!Array.isArray(raw) || raw.length > MAX_PEERS)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `"peers" lists at most ${MAX_PEERS} catalogue addresses`);
    const peers = [...new Set(raw.map((p) => catalogueUrl(p, this.env)))].sort();
    return this.change((s) => ({ state: { ...s, peers }, result: peers }));
  }

  /**
   * Brings in what the source holds and this catalogue does not, by Merkle root, each archive checked before it is kept. One sync of a
   * source at a time.
   */
  sync(mirrorId: string, catalogue: Catalogue): Promise<SyncReport> {
    return serial(`${this.file}:sync:${mirrorId}`, async () => {
      const m = (await this.state()).mirrors.find((x) => x.mirrorId === mirrorId);
      if (m === undefined) throw new NotFoundError(`mirror "${mirrorId}"`);
      try {
        const report = await this.pull(m, catalogue);
        await this.change((s) => ({
          state: {
            ...s,
            mirrors: s.mirrors.map((x) => {
              if (x.mirrorId !== mirrorId) return x;
              const { lastError: _e, ...rest } = x;
              return { ...rest, lastSync: report };
            }),
            provenance: {
              ...s.provenance,
              ...Object.fromEntries(report.fetched.map((f) => [f.id, { from: m.url, mirrorId, at: report.at }])),
            },
          },
          result: undefined,
        }));
        return report;
      } catch (cause) {
        const message = (cause instanceof Error ? cause.message : String(cause)).slice(0, 300);
        await this.change((s) => ({
          state: {
            ...s,
            mirrors: s.mirrors.map((x) => (x.mirrorId === mirrorId ? { ...x, lastError: { at: new Date().toISOString(), message } } : x)),
          },
          result: undefined,
        }));
        throw cause;
      }
    });
  }

  private async pull(m: StoredMirror, catalogue: Catalogue): Promise<SyncReport> {
    const token = await this.open(m);
    const index = await this.json(`${m.url}/index`, token);
    const roots = (Array.isArray(index['roots']) ? (index['roots'] as Record<string, unknown>[]) : []).flatMap((r) =>
      typeof r['id'] === 'string' &&
      /^sha256:[0-9a-f]{64}$/.test(r['id']) &&
      typeof r['name'] === 'string' &&
      typeof r['version'] === 'string'
        ? [{ id: r['id'], name: r['name'], version: r['version'] }]
        : [],
    );
    const held = new Set((await catalogue.packages.listAll()).map((r) => r.id));
    const missing = roots.filter((r) => !held.has(r.id));
    const fetched: { id: string; name: string; version: string }[] = [];
    const refused: { id: string; name: string; version: string; why: string }[] = [];
    for (const r of missing.slice(0, MAX_PER_SYNC)) {
      const res = await registryFetch(this.env, `${m.url}/archives/${encodeURIComponent(r.id)}`, {
        ...(token !== undefined ? { token } : {}),
        cap: ARCHIVE_CAP,
      });
      if (res.status === 402) {
        refused.push({ ...r, why: 'it is a commercial XO: its license is bought from the source, and mirroring does not copy it' });
        continue;
      }
      if (res.status !== 200) {
        refused.push({ ...r, why: `the source did not give its archive (${res.status})` });
        continue;
      }
      const unpacked = await unpackArchive(res.bytes);
      if (!unpacked.ok) {
        refused.push({ ...r, why: `not a valid package: ${unpacked.error.message.slice(0, 200)}` });
        continue;
      }
      const mf = unpacked.value.manifest;
      if (mf.merkleRoot !== r.id || mf.name !== r.name || mf.version !== r.version) {
        refused.push({ ...r, why: 'the archive is not the package the source listed (its Merkle root, name or version differ)' });
        continue;
      }
      try {
        // checked in full (schema, each component's hash, the Merkle root, this instance's trust policy) and kept byte for byte
        const p = await catalogue.publish(res.bytes);
        if (p.record.id !== r.id) throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, 'kept under another id');
        fetched.push(r);
      } catch (cause) {
        refused.push({ ...r, why: (cause instanceof Error ? cause.message : String(cause)).slice(0, 300) });
      }
    }
    return {
      at: new Date().toISOString(),
      listed: roots.length,
      fetched,
      already: roots.length - missing.length,
      refused,
      remaining: Math.max(0, missing.length - MAX_PER_SYNC),
    };
  }
}
