/**
 * ADR 0085 — a skill package: the portable part of what XO learned doing one kind of work for one organisation.
 *
 * It carries the workflow's design (a blueprint: schemas, routing, vocabulary, rules) and the knowledge people compiled while the
 * work ran: document layouts (which header holds which column), the relationship between the datasets, the accepted tolerance, and
 * how each layout held up (decisions it made, how many a person confirmed or corrected). It never carries a value from a document,
 * a file name, a person, or anything the organisation's records hold: `checkStructureOnly` refuses a package with any string that
 * is not an id, a header, a label or a rule word from the design, and `discloses` lists every header word it contains, so the
 * person exporting it sees exactly what leaves.
 *
 * The content is hashed (canonical JSON) and signed with Ed25519 by the publishing instance. Installing it is a separate, approved
 * act in the receiving workspace; a package never grants anything by being present.
 */
import { createHash, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';

export const SKILL_FORMAT = 'xo-skill/1';

export interface SkillLayout {
  /** Stable within the package: `lay_` and a digest of the header keys. */
  readonly id: string;
  readonly schemaId: string;
  readonly schemaVersion: number;
  /** The header keys (normalised header words) of the layout. */
  readonly keys: readonly string[];
  /** Per table: which header holds each column. */
  readonly columnMaps: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly fieldLabels?: Readonly<Record<string, string>>;
  /** How it held up where it was learned: counts only. */
  readonly record: { readonly decisions: number; readonly confirmed: number; readonly corrected: number };
}

export interface SkillContent {
  readonly format: typeof SKILL_FORMAT;
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly createdAt: string;
  readonly workflow: {
    readonly blueprintId: string;
    readonly goal: string;
    /** The design itself, so a workspace without it can set the workflow up (the `proven` record is left out). */
    readonly blueprint: unknown;
  };
  readonly knowledge: {
    readonly layouts: readonly SkillLayout[];
    readonly relationship?: { readonly referenceColumn: string; readonly reportedColumn: string };
    readonly tolerance?: { readonly minor: number };
  };
  /** Every header word the package contains, sorted: what leaves the organisation, for the person exporting it to read. */
  readonly discloses: { readonly headers: readonly string[] };
}

export interface SkillPackage {
  readonly content: SkillContent;
  /** `sha256:` and the hex digest of the content's canonical JSON. */
  readonly digest: string;
  readonly publisher: { readonly keyId: string; readonly publicKeyPem: string };
  /** Ed25519 over the digest string, base64. */
  readonly signature: string;
}

export class SkillPackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillPackageError';
  }
}

/** Canonical JSON: keys sorted at every level, no spaces. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`;
}

export const digestOf = (content: SkillContent): string => `sha256:${createHash('sha256').update(canonical(content)).digest('hex')}`;

const keyIdOf = (publicKeyPem: string): string =>
  createHash('sha256')
    .update(createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' }))
    .digest('hex')
    .slice(0, 32);

export function signSkill(content: SkillContent, key: { readonly privateKeyPem: string; readonly publicKeyPem: string }): SkillPackage {
  checkStructureOnly(content);
  const digest = digestOf(content);
  return {
    content,
    digest,
    publisher: { keyId: keyIdOf(key.publicKeyPem), publicKeyPem: key.publicKeyPem },
    signature: edSign(null, Buffer.from(digest, 'utf8'), key.privateKeyPem).toString('base64'),
  };
}

/** Verify a received package: well formed, its digest is its content's, the signature is the publisher's, structure only. */
export function verifySkill(raw: unknown): SkillPackage {
  if (typeof raw !== 'object' || raw === null) throw new SkillPackageError('a skill package is a JSON object');
  const p = raw as Partial<SkillPackage>;
  if (
    typeof p.digest !== 'string' ||
    typeof p.signature !== 'string' ||
    typeof p.publisher?.publicKeyPem !== 'string' ||
    p.content === undefined
  )
    throw new SkillPackageError('a skill package has content, a digest, a publisher and a signature');
  if (p.content.format !== SKILL_FORMAT) throw new SkillPackageError(`this XO reads ${SKILL_FORMAT} packages`);
  checkStructureOnly(p.content);
  if (digestOf(p.content) !== p.digest)
    throw new SkillPackageError('the content does not match its digest: it was changed after it was signed');
  let ok = false;
  let keyId: string;
  try {
    keyId = keyIdOf(p.publisher.publicKeyPem);
    ok = edVerify(null, Buffer.from(p.digest, 'utf8'), p.publisher.publicKeyPem, Buffer.from(p.signature, 'base64'));
  } catch {
    throw new SkillPackageError('the publisher key is not an Ed25519 public key');
  }
  if (!ok) throw new SkillPackageError('the signature does not verify with the publisher key');
  if (p.publisher.keyId !== keyId) throw new SkillPackageError('the publisher key id does not match its key');
  return p as SkillPackage;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** A header or label: short, one line. Headers are structure, but they are listed in `discloses` so a person sees each one. */
const HEADER = /^[^\n\r\t]{1,120}$/;

/**
 * Throws unless the content is structure only. The layouts' headers must all be listed in `discloses.headers` (so nothing leaves
 * unseen), counts must be counts, and nothing in the knowledge may be free text: a header is a header, an id is an id.
 */
export function checkStructureOnly(c: SkillContent): void {
  const fail = (m: string): never => {
    throw new SkillPackageError(m);
  };
  if (c.format !== SKILL_FORMAT) fail('unknown format');
  if (!ID.test(c.id)) fail('id must be an id');
  if (!HEADER.test(c.name)) fail('name must be one short line');
  if (!Number.isInteger(c.version) || c.version < 1) fail('version must be a positive whole number');
  if (!ISO.test(c.createdAt)) fail('createdAt must be an ISO time');
  if (!ID.test(c.workflow.blueprintId)) fail('blueprintId must be an id');
  const blueprint = c.workflow.blueprint as { proven?: unknown } | null;
  if (typeof blueprint !== 'object' || blueprint === null) fail('the workflow carries its blueprint');
  if (blueprint!.proven !== undefined) fail('the blueprint carries a record of its own runs; leave it out');
  const disclosed = new Set(c.discloses.headers);
  const seen = new Set<string>();
  for (const l of c.knowledge.layouts) {
    if (!ID.test(l.id) || !ID.test(l.schemaId)) fail('a layout and its schema have ids');
    if (!Number.isInteger(l.schemaVersion)) fail('a layout names its schema version');
    for (const k of l.keys) {
      if (!HEADER.test(k)) fail('a header key is one short line');
      seen.add(k);
    }
    for (const [t, m] of Object.entries(l.columnMaps)) {
      if (!ID.test(t)) fail('a table is named by its id');
      for (const [col, h] of Object.entries(m)) {
        if (!ID.test(col)) fail('a column is named by its id');
        if (typeof h !== 'string' || !HEADER.test(h)) fail('a mapped header is one short line');
        seen.add(h);
      }
    }
    for (const [f, h] of Object.entries(l.fieldLabels ?? {})) {
      if (!ID.test(f) || typeof h !== 'string' || !HEADER.test(h)) fail('a field label is an id and one short line');
      seen.add(h);
    }
    for (const n of [l.record.decisions, l.record.confirmed, l.record.corrected])
      if (!Number.isInteger(n) || n < 0) fail('a layout record is counts');
  }
  for (const h of seen) if (!disclosed.has(h)) fail('every header the package carries is listed in discloses.headers');
  const r = c.knowledge.relationship;
  if (r !== undefined && (!ID.test(r.referenceColumn) || !ID.test(r.reportedColumn))) fail('the relationship names columns by id');
  const t = c.knowledge.tolerance;
  if (t !== undefined && (!Number.isInteger(t.minor) || t.minor < 0 || t.minor > 100_000))
    fail('the tolerance is a small whole number of minor units');
}

/** The headers a set of layouts carries, sorted: what `discloses.headers` must say. */
export function headersOf(layouts: readonly SkillLayout[]): string[] {
  const out = new Set<string>();
  for (const l of layouts) {
    for (const k of l.keys) out.add(k);
    for (const m of Object.values(l.columnMaps)) for (const h of Object.values(m)) out.add(h);
    for (const h of Object.values(l.fieldLabels ?? {})) out.add(h);
  }
  return [...out].sort();
}
