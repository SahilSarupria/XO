/**
 * X21 (EXPERIENCE_COMPILER §8.2) — incremental compilation: what one unit of a document yields is kept by what it is, so changing
 * one page re-extracts only the units that page changed.
 *
 * A unit's id is a hash of its document, its section's heading path, its place within that section and its content
 * (`semantic/unit-id.ts`), so a change on one page leaves every other section's units exactly as they were. Each per-unit extraction
 * (knowledge, capabilities, reasoning) is kept under a key that covers everything it reads: the whole unit, the options that change
 * its result, the compiler's own code (a fingerprint of this package's files, so a new compiler build never reuses an older build's
 * readings), and for capabilities the knowledge nodes it may cite (every node whose label could appear in the unit, and the unit's
 * own action and process nodes; with a model, every node). Everything after extraction — merging, edges, the graph, every pass,
 * validation — runs again over the whole document, as the specification asks, since new evidence can change what is already there.
 *
 * Values are kept with `node:v8` serialization (an exact copy of plain data, `undefined` included), so a reused reading is the very
 * value a fresh one would be: the compiled graph's content hash is the same either way (the tests compare them).
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deserialize, serialize } from 'node:v8';
import type { Result } from '@xo/types';
import type { ExperienceUnit } from '../semantic/types.js';
import type { KnowledgeGraph } from '../knowledge/types.js';

/** Where per-unit readings are kept between compilations (a workspace's own store; any key-value store will do). */
export interface UnitExtractionCache {
  get(key: string): Promise<Uint8Array | undefined>;
  set(key: string, value: Uint8Array): Promise<void>;
}

export type ExtractionStage = 'knowledge' | 'capability' | 'reasoning';

/** For each extraction stage: how many units it read, how many it took from earlier compilations, how many it read anew. */
export interface IncrementalStageReport {
  readonly stage: ExtractionStage;
  readonly units: number;
  readonly reused: number;
  readonly extracted: number;
}

/** Plain JSON with every object's keys sorted, `undefined` left out (as JSON does), so equal values give equal text. */
export function canonicalText(v: unknown): string {
  if (v === undefined) return 'null';
  if (typeof v === 'function' || typeof v === 'symbol') throw new TypeError('a reading key holds only plain data');
  if (typeof v === 'bigint') return `"${v}n"`;
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => canonicalText(x)).join(',')}]`;
  if (v instanceof Uint8Array) return `{"$bytes":"${Buffer.from(v).toString('base64')}"}`;
  if (v instanceof Map) return `{"$map":${canonicalText([...v.entries()])}}`;
  if (v instanceof Set) return `{"$set":${canonicalText([...v])}}`;
  const proto = Object.getPrototypeOf(v) as unknown;
  if (proto !== Object.prototype && proto !== null) throw new TypeError('a reading key holds only plain data');
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalText(o[k])}`)
    .join(',')}}`;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

let fingerprint: Promise<string> | undefined;
/**
 * A fingerprint of this compiler's own code: the hash of every file of the package as it runs (its `dist`, or its `src` under a
 * TypeScript loader). A reading kept by one build is never used by another.
 */
export function compilerFingerprint(): Promise<string> {
  fingerprint ??= (async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const files: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const e of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (/\.(?:js|ts|mjs|json)$/.test(e.name) && !e.name.endsWith('.map')) files.push(p);
      }
    };
    await walk(root);
    const h = createHash('sha256');
    for (const f of files)
      h.update(f.slice(root.length))
        .update('\u0000')
        .update(await readFile(f))
        .update('\u0000');
    return h.digest('hex');
  })();
  return fingerprint;
}

/**
 * Letters, marks and digits only, case kept: a label the extractor finds in any sentence of a unit (`text.includes(label)`) is
 * found here in the unit's text however the sentence was split or spaced, so the context below never misses a node it cites.
 */
const bare = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

/**
 * The knowledge nodes a capability reading of `unit` may cite: every node whose label could appear in it, and its own action and
 * process nodes; with a model, every node (a model's words are not the unit's). In graph order, with what the reading looks at.
 */
export function knowledgeContext(unit: ExperienceUnit, graph: KnowledgeGraph, withModel: boolean): unknown {
  const text = bare(`${unit.title}\n${unit.headingTitle ?? ''}\n${unit.content}`);
  return graph.nodes
    .filter((n) => {
      if (withModel) return true;
      const own = (n.semanticType === 'action' || n.semanticType === 'process') && n.provenance.some((p) => p.experienceUnitId === unit.id);
      const label = bare(n.canonicalLabel);
      return own || (n.canonicalLabel.length >= 3 && text.includes(label));
    })
    .map((n) => ({
      id: n.id,
      label: n.canonicalLabel,
      type: n.semanticType,
      own: n.provenance.some((p) => p.experienceUnitId === unit.id),
    }));
}

const SELF = '\u{F8FF}xo:unit\u{F8FF}';
const DOC = '\u{F8FF}xo:document\u{F8FF}';
/** A content-addressed id (`src_<hex>`, `eu_<hex>`): changes whenever its content changes, and never occurs in prose by chance. */
const ADDRESSED = /^[a-z]+_[0-9a-f]{16,64}$/;

/** A copy of `v` with `f` applied to every string in it (keys of plain objects included); throws on anything but plain data. */
function mapStrings(v: unknown, f: (s: string) => string): unknown {
  if (typeof v === 'string') return f(v);
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'function' || typeof v === 'symbol') throw new TypeError('not plain data');
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, f));
  if (v instanceof Uint8Array) return v;
  if (v instanceof Map) return new Map([...v.entries()].map(([k, x]) => [mapStrings(k, f), mapStrings(x, f)]));
  if (v instanceof Set) return new Set([...v].map((x) => mapStrings(x, f)));
  const proto = Object.getPrototypeOf(v) as unknown;
  if (proto !== Object.prototype && proto !== null) throw new TypeError('not plain data');
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[f(k)] = mapStrings(x, f);
  return out;
}

/**
 * A unit's own id, and its document's id when that is content-addressed, change whenever anything in the document changes. A
 * reading is therefore kept relative to them: the key names the unit with both replaced by markers (and its links to other units —
 * which no per-unit extractor reads — left out), and the kept reading holds the markers in their place, put back as the current
 * unit's own on reuse. A document whose path is a name (not content-addressed) keeps it in the key as it is.
 */
class UnitIdentity {
  readonly id: string;
  readonly doc: string | undefined;

  constructor(unit: ExperienceUnit) {
    this.id = unit.id;
    this.doc = ADDRESSED.test(unit.provenance.documentPath) ? unit.provenance.documentPath : undefined;
  }

  /**
   * The unit as a key sees it: everything a per-unit extractor reads. Left out are its place among other units (`hierarchy`,
   * `relationships`) and where its blocks sit in the document (`blockProvenance`, `blockIndexRange`): no per-unit extractor reads them
   * (a test holds this), and they move whenever text is added next to or above the unit. Its pages and section path stay: readings
   * carry them.
   */
  keyed(unit: ExperienceUnit): unknown {
    const { relationships: _links, hierarchy: _place, provenance, ...rest } = unit;
    const { blockProvenance: _blocks, blockIndexRange: _range, ...where } = provenance;
    return this.tokenize({ ...rest, provenance: where });
  }

  /** `v` with this unit's identity replaced by markers; undefined when it could not be (or when any of it is left behind). */
  tokenize(v: unknown): unknown {
    const doc = this.doc;
    const out = mapStrings(v, (s) => {
      let t = s.includes(this.id) ? s.split(this.id).join(SELF) : s;
      if (doc !== undefined && t.includes(doc)) t = t.split(doc).join(DOC);
      return t;
    });
    return out;
  }

  /** A kept reading with this unit's identity put back in place of the markers. */
  rebase(v: unknown): unknown {
    const doc = this.doc;
    return mapStrings(v, (s) => {
      let t = s.includes(SELF) ? s.split(SELF).join(this.id) : s;
      if (t.includes(DOC)) {
        if (doc === undefined) throw new TypeError('a reading kept for a content-addressed document');
        t = t.split(DOC).join(doc);
      }
      return t;
    });
  }
}

/** Keeps per-unit readings by what they are, and counts what was reused. */
export class UnitMemo {
  private readonly counts = new Map<ExtractionStage, { units: number; reused: number; extracted: number }>();

  constructor(
    private readonly cache: UnitExtractionCache,
    /** The compiler build's fingerprint (`compilerFingerprint()`) and the model's identity: readings are never crossed between them. */
    private readonly build: string,
  ) {}

  /**
   * One unit's reading at one stage: kept from an earlier compilation of the same unit (wherever it now sits in the document), or
   * read now and kept when it succeeded. `salt` is what else changes the result; `context` is what else of the compilation it reads.
   * Anything that is not plain data is read and not kept.
   */
  async run<T, E>(
    stage: ExtractionStage,
    unit: ExperienceUnit,
    salt: unknown,
    context: unknown,
    read: () => Promise<Result<T, E>>,
  ): Promise<Result<T, E>> {
    const c = this.counts.get(stage) ?? { units: 0, reused: 0, extracted: 0 };
    this.counts.set(stage, c);
    c.units++;
    const identity = new UnitIdentity(unit);
    let key: string | undefined;
    try {
      key = sha256(
        canonicalText({
          v: 'xo.unit-reading/2',
          build: this.build,
          stage,
          salt,
          unit: identity.keyed(unit),
          context: identity.tokenize(context),
        }),
      );
    } catch {
      key = undefined;
    }
    if (key !== undefined) {
      let kept: Uint8Array | undefined;
      try {
        kept = await this.cache.get(key);
      } catch {
        kept = undefined;
      }
      if (kept !== undefined) {
        try {
          const value = identity.rebase(deserialize(Buffer.from(kept))) as T;
          c.reused++;
          return { ok: true, value };
        } catch {
          // an unreadable entry is read again, and replaced
        }
      }
    }
    c.extracted++;
    const fresh = await read();
    if (fresh.ok && key !== undefined) {
      let bytes: Uint8Array | undefined;
      try {
        const relative = identity.tokenize(fresh.value);
        bytes = new Uint8Array(serialize(relative));
      } catch {
        bytes = undefined; // a reading that is not plain data is used, not kept
      }
      if (bytes !== undefined) await this.cache.set(key, bytes).catch(() => undefined);
    }
    return fresh;
  }

  report(): IncrementalStageReport[] {
    return (['knowledge', 'capability', 'reasoning'] as const)
      .filter((s) => this.counts.has(s))
      .map((stage) => ({ stage, ...this.counts.get(stage)! }));
  }
}
