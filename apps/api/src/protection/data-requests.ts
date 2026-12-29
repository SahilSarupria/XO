/**
 * S3 — requests from data principals (the people a customer holds data about): access, correction and erasure, under India's Digital
 * Personal Data Protection Act and the GDPR. The map of duties to features is `docs/security/DPDP_GDPR_MAP.md`.
 *
 * A request names the person by what identifies them (names, email addresses, phone numbers, ids). XO then:
 *   1. SEARCHES everything the workspace holds for those values (documents, approved knowledge, chats and Ask conversations, run
 *      journals, previews, standing ledgers), with the same matcher that protects them from hosted models (misspellings, initials,
 *      separators); the request keeps where they were found and how often, never the content;
 *   2. for ACCESS, assembles a copy of what was found (the matching lines and records) for the person;
 *   3. for CORRECTION, replaces the old value with the new one where XO holds a copy it may change (chats, conversations), proposes
 *      superseding knowledge for a reviewer, and lists what must be corrected in the system it came from;
 *   4. for ERASURE, removes the person from chats and conversations, proposes retiring every knowledge record that names them,
 *      deletes the documents the operator chooses, adds them to the workspace's do-not-contact list (sends to them are refused),
 *      and records what is kept on purpose (records of what XO did, kept as evidence) and why.
 * Every step is in the workspace audit log with ids and counts only. The request has a due date (30 days by default).
 */
import { createHash, randomBytes } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { KnownValueDictionary, ProtectionScanner, type KnownValueKind } from '@xo/ai-core';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { BlobStore } from '@xo/storage';
import { documentInputOf } from '../document-fields/input.js';
import { workspaceKnowledgeBase, workspaceKnowledgeStore } from '../routes/knowledge-routes.js';
import { fileOf, listFinished, piecesOf } from '../finished/service.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { workspaceSourcesStore, workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const REQUEST_KINDS = ['access', 'correction', 'erasure'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export type RequestStatus = 'received' | 'searched' | 'responded' | 'awaiting_review' | 'closed' | 'refused';

export interface Subject {
  readonly names: readonly string[];
  readonly emails: readonly string[];
  readonly phones: readonly string[];
  readonly identifiers: readonly string[];
}

export type FindingArea =
  | 'document'
  | 'knowledge'
  | 'chat'
  | 'conversation'
  | 'run'
  | 'preview'
  | 'ledger'
  | 'judgment'
  | 'confirmation'
  | 'goal'
  | 'test'
  | 'permission'
  | 'proof'
  | 'agreement'
  | 'note'
  | 'result'
  | 'duty'
  | 'practice'
  | 'decision'
  | 'account'
  | 'question'
  | 'own_word'
  | 'quiet'
  | 'team_memory'
  | 'side_by_side'
  | 'finished_document'
  | 'moving'
  | 'our_word'
  | 'picture'
  | 'app'
  | 'watch'
  | 'draft'
  | 'list_job'
  | 'whole_job'
  | 'paper_table'
  | 'gathering'
  | 'plan'
  | 'choice'
  | 'sum'
  | 'meeting'
  | 'routine'
  | 'track'
  | 'print'
  | 'voices';

export interface Finding {
  readonly area: FindingArea;
  /** An id or a path relative to the workspace: never content. */
  readonly ref: string;
  readonly label?: string;
  readonly matches: number;
}

export interface RequestAction {
  readonly at: string;
  readonly by: string;
  readonly action: 'received' | 'searched' | 'exported' | 'corrected' | 'erased' | 'closed' | 'refused';
  readonly counts?: Readonly<Record<string, number>>;
  readonly note?: string;
}

export interface DataRequest {
  readonly requestId: string;
  readonly kind: RequestKind;
  readonly status: RequestStatus;
  readonly subject: Subject;
  readonly reference?: string;
  /** How the person's identity was checked (who checked it and how), in the operator's words. */
  readonly verification: string;
  readonly receivedAt: string;
  readonly dueBy: string;
  readonly createdBy: string;
  readonly findings?: readonly Finding[];
  /** What is kept on purpose, and why (erasure). */
  readonly retained?: readonly { readonly area: FindingArea; readonly ref: string; readonly why: string }[];
  /** Knowledge change set proposed for a reviewer (correction or erasure). */
  readonly knowledgeChangeSetId?: string;
  readonly actions: readonly RequestAction[];
  readonly outcome?: string;
}

const ID = /^dpr_[0-9a-f]{20}$/;
const key = (id: string) => `data-requests/${id}.json`;
const store = (w: WorkspaceRecord, c: WorkspaceDataConfig): BlobStore => workspaceStateStore(w, c);

function list(v: unknown, field: string, max = 20): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && x.trim().length >= 2 && x.length <= 200))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `"subject.${field}" must be up to ${max} values of 2 to 200 characters`);
  return [...new Set(v.map((x: string) => x.trim()))];
}

export function parseSubject(v: unknown): Subject {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"subject" must name the person: { names, emails, phones, identifiers }');
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o))
    if (!['names', 'emails', 'phones', 'identifiers'].includes(k))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `unknown field "subject.${k}"`);
  const s = {
    names: list(o['names'], 'names'),
    emails: list(o['emails'], 'emails'),
    phones: list(o['phones'], 'phones'),
    identifiers: list(o['identifiers'], 'identifiers'),
  };
  if (s.names.length + s.emails.length + s.phones.length + s.identifiers.length === 0)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"subject" must give at least one name, email, phone or identifier');
  return s;
}

function scannerFor(s: Subject): ProtectionScanner {
  const d = new KnownValueDictionary();
  const add = (values: readonly string[], kind: KnownValueKind) => values.forEach((value) => d.add({ value, kind }));
  add(s.names, 'name');
  add(s.emails, 'email');
  add(s.phones, 'phone');
  add(s.identifiers, 'identifier');
  return new ProtectionScanner({ dictionary: d, packs: [] });
}

async function read(w: WorkspaceRecord, c: WorkspaceDataConfig, id: string): Promise<DataRequest> {
  if (!ID.test(id)) throw new NotFoundError(`data request "${id}"`);
  const r = await store(w, c).get(key(id));
  if (!r.ok) throw new NotFoundError(`data request "${id}"`);
  return JSON.parse(new TextDecoder().decode(r.value)) as DataRequest;
}

async function write(w: WorkspaceRecord, c: WorkspaceDataConfig, r: DataRequest): Promise<DataRequest> {
  const p = await store(w, c).put(key(r.requestId), JSON.stringify(r));
  if (!p.ok) throw p.error;
  return r;
}

export async function createRequest(
  w: WorkspaceRecord,
  c: WorkspaceDataConfig,
  input: { kind: RequestKind; subject: Subject; verification: string; reference?: string; dueDays: number; by: string },
  now = new Date(),
): Promise<DataRequest> {
  const r: DataRequest = {
    requestId: `dpr_${randomBytes(10).toString('hex')}`,
    kind: input.kind,
    status: 'received',
    subject: input.subject,
    ...(input.reference !== undefined ? { reference: input.reference } : {}),
    verification: input.verification,
    receivedAt: now.toISOString(),
    dueBy: new Date(now.getTime() + input.dueDays * 86_400_000).toISOString(),
    createdBy: input.by,
    actions: [{ at: now.toISOString(), by: input.by, action: 'received' }],
  };
  return write(w, c, r);
}

export async function getRequest(w: WorkspaceRecord, c: WorkspaceDataConfig, id: string): Promise<DataRequest> {
  return read(w, c, id);
}

export async function listRequests(w: WorkspaceRecord, c: WorkspaceDataConfig): Promise<DataRequest[]> {
  const keys = await store(w, c).list('data-requests/');
  if (!keys.ok) return [];
  const out: DataRequest[] = [];
  for (const k of keys.value) {
    const id = k.slice('data-requests/'.length, -'.json'.length);
    if (ID.test(id)) out.push(await read(w, c, id));
  }
  return out.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
}

// ---- searching ------------------------------------------------------------------------------------------------------------------

interface Hit extends Finding {
  /** The matching lines (for an access copy and for corrections); never stored on the request. */
  readonly lines: readonly string[];
}

const MAX_FILE = 64 * 1024 * 1024;

async function filesUnder(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) out.push(p);
    }
  }
  await walk(root);
  return out;
}

function linesWith(text: string, scanner: ProtectionScanner): { matches: number; lines: string[] } {
  const hits = scanner.scan(text);
  if (hits.length === 0) return { matches: 0, lines: [] };
  const lines: string[] = [];
  for (const line of text.split(/\r?\n/)) if (scanner.scan(line).length > 0 && lines.length < 50) lines.push(line.slice(0, 2000));
  return { matches: hits.length, lines };
}

async function searchAll(w: WorkspaceRecord, c: WorkspaceDataConfig, subject: Subject): Promise<Hit[]> {
  const scanner = scannerFor(subject);
  const hits: Hit[] = [];
  // documents
  const sources = new FsSourceStore(workspaceSourcesStore(w, c));
  const all = await sources.list();
  if (all.ok)
    for (const s of all.value) {
      const bytes = await sources.getContent(s.sourceId);
      if (!bytes.ok) continue;
      const input = documentInputOf(s.extension, bytes.value, s.originalFilename);
      const text =
        'problem' in input
          ? s.originalFilename
          : [s.originalFilename, input.text, ...(input.tables ?? []).flatMap((t) => t.rows.map((r) => r.join(' | ')))].join('\n');
      const m = linesWith(text, scanner);
      if (m.matches > 0) hits.push({ area: 'document', ref: s.sourceId, label: s.originalFilename, ...m });
    }
  // approved knowledge (every record, live or not: the person asked about what XO holds)
  const ks = await workspaceKnowledgeStore(w, c);
  for (const rec of await ks.listRecords()) {
    const m = linesWith(JSON.stringify(rec, null, 1), scanner);
    if (m.matches > 0) hits.push({ area: 'knowledge', ref: rec.id, ...m });
  }
  // chats and Ask conversations
  const st = store(w, c);
  for (const [prefix, area] of [
    ['chats/', 'chat'],
    ['conversations/', 'conversation'],
    // ADR 0100 to 0102: judgments kept with their rows, what other companies were asked and answered, and goals
    ['judgments/', 'judgment'],
    ['both-sides/', 'confirmation'],
    ['kept-goals/', 'goal'],
    // ADR 0104, 0105: fair tests (their wording) and permissions (the companies they name)
    ['fair-tests/', 'test'],
    ['earned-trust/', 'permission'],
    // ADR 0106: proofs made for people outside (what is owed, and who said what)
    ['proofs/', 'proof'],
    // ADR 0109 to 0111: rates agreed (with their quotes), notes people left, and statements of results
    ['agreements/', 'agreement'],
    ['know-how/', 'note'],
    ['results/', 'result'],
    // ADR 0112 to 0114: due dates (their words and notes), and a firm's clients and method
    ['duties/', 'duty'],
    ['practice/', 'practice'],
    // ADR 0115, 0116: exceptions with their reasons, and where companies are paid (their names; no number is kept)
    ['precedents/', 'decision'],
    ['paid-at/', 'account'],
    // ADR 0118 to 0120: what other companies asked and were told, what we said we would do, and why companies went quiet
    ['desk/', 'question'],
    ['own-word/', 'own_word'],
    ['quiet/', 'quiet'],
    // ADR 0121: what the team wrote down about how it works, and with whom
    ['team-memory/', 'team_memory'],
    // ADR 0124: the rows in which two results of the same work differed
    ['side-by-side/', 'side_by_side'],
    // ADR 0127: finished documents (their names and the sentences their figures came from; the documents themselves are read below)
    ['finished/', 'finished_document'],
    // ADR 0128: work people put on the moving list, in their own words
    ['moving/', 'moving'],
    // ADR 0131: the business's own words, and which rows a kept picture is of (never a figure)
    ['our-words/', 'our_word'],
    ['board/', 'picture'],
    // ADR 0130: what is looked up in an app, and with which words (its address and keys are sealed)
    ['plugs/', 'app'],
    // ADR 0134: what somebody asked to be told about, and the rows that were news
    ['watches/', 'watch'],
    // ADR 0137: pages people had written and did not throw away, and what they changed in them
    ['drafts/', 'draft'],
    // ADR 0139, 0140: what was asked of a file and answered about it, and what is done to every file of a shape
    ['list-jobs/', 'list_job'],
    ['list-recipes/', 'list_job'],
    // ADR 0143: what whole jobs say, and the figures and lines they told; who is on one is kept as fingerprints
    ['whole-jobs/', 'whole_job'],
    // ADR 0144: values taken off papers, each with the words they stand in (the papers themselves are read as documents)
    ['papers/', 'paper_table'],
    // ADR 0147: who was asked for what, and what they gave (files they sent are read as documents)
    ['gatherings/', 'gathering'],
    // ADR 0148: who is where in a plan, by name, and what each was told
    ['placings/', 'plan'],
    // ADR 0152: who does which step of a plan, and what they said about it
    ['roads/', 'plan'],
    // ADR 0156, 0159: options that may be people, and what colleagues said counts for them
    ['choices/', 'choice'],
    // ADR 0163: who asked for a price on a page, and how to reach them
    ['sums/', 'sum'],
    // ADR 0164: who was in a meeting, what each said they would do, and the lines of the notes it stands in
    ['meetings/', 'meeting'],
    // ADR 0168: who went through a list, for whom, and what they wrote
    ['routines/', 'routine'],
    ['routine-runs/', 'routine'],
    // ADR 0172, 0175: whoever a line is about, how to reach them, and what they wrote on their page
    ['tracks/', 'track'],
    // ADR 0176: who wrote a letter or signed a contract, how to reach them, and all that stands in it
    ['prints/', 'print'],
    // ADR 0180: whoever told the business something, how to reach them, and all they wrote
    ['voices/', 'voices'],
  ] as const) {
    const keys = await st.list(prefix);
    if (!keys.ok) continue;
    for (const k of keys.value) {
      const b = await st.get(k);
      if (!b.ok) continue;
      const m = linesWith(new TextDecoder().decode(b.value), scanner);
      if (m.matches > 0) hits.push({ area, ref: k.replace(/\.json$/, ''), ...m });
    }
  }
  // finished documents, as they stand and as they stood
  for (const d of await listFinished({ workspace: w, dataConfig: c }))
    for (const v of d.versions) {
      const text = await fileOf({ workspace: w, dataConfig: c }, d, v.n)
        .then((b) => piecesOf(d.extension, b, d.title))
        .then((x) => x.pieces.map((p) => p.text).join('\n'))
        .catch(() => '');
      const m = linesWith(text, scanner);
      if (m.matches > 0) hits.push({ area: 'finished_document', ref: `${d.docId}/${v.n}`, label: d.title, ...m });
    }
  // runs, previews and ledgers (run journals and engine records are files of the workspace)
  const root = join(c.dataRootDir, w.workspaceId);
  for (const [dir, area] of [
    ['generated-runs', 'run'],
    [join('engine', 'constructed'), 'run'],
    ['ledgers', 'ledger'],
    ['matching-runs', 'run'],
    ['decision-runs', 'run'],
  ] as const) {
    for (const f of await filesUnder(join(root, dir))) {
      const s = await stat(f).catch(() => undefined);
      if (s === undefined || s.size > MAX_FILE) continue;
      const rel = relative(root, f).split(sep).join('/');
      const m = linesWith(await readFile(f, 'utf8').catch(() => ''), scanner);
      if (m.matches > 0) hits.push({ area: rel.includes('/batch/previews/') ? 'preview' : area, ref: rel, ...m });
    }
  }
  return hits;
}

const strip = (h: Hit): Finding => ({ area: h.area, ref: h.ref, ...(h.label !== undefined ? { label: h.label } : {}), matches: h.matches });

export async function searchRequest(w: WorkspaceRecord, c: WorkspaceDataConfig, id: string, by: string): Promise<DataRequest> {
  const r = await read(w, c, id);
  if (r.status === 'closed' || r.status === 'refused') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request is closed');
  const hits = await searchAll(w, c, r.subject);
  const counts = Object.fromEntries(hits.reduce((m, h) => m.set(h.area, (m.get(h.area) ?? 0) + 1), new Map<string, number>()));
  return write(w, c, {
    ...r,
    status: r.status === 'received' ? 'searched' : r.status,
    findings: hits.map(strip),
    actions: [...r.actions, { at: new Date().toISOString(), by, action: 'searched', counts }],
  });
}

/** The person's copy (access): every place found, with the matching lines and records. Built on request, never stored. */
export async function exportRequest(
  w: WorkspaceRecord,
  c: WorkspaceDataConfig,
  id: string,
  by: string,
): Promise<{ readonly request: DataRequest; readonly copy: unknown }> {
  const r = await read(w, c, id);
  if (r.kind !== 'access') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a copy is made for an access request');
  const hits = await searchAll(w, c, r.subject);
  const copy = {
    schema: 'xo.data-principal-copy.v1',
    requestId: r.requestId,
    reference: r.reference ?? null,
    generatedAt: new Date().toISOString(),
    holder: { workspaceId: w.workspaceId, ...(w.name !== undefined ? { name: w.name } : {}) },
    purposes: 'as recorded by the data fiduciary for this workspace',
    items: hits.map((h) => ({
      area: h.area,
      ref: h.ref,
      ...(h.label !== undefined ? { label: h.label } : {}),
      matches: h.matches,
      lines: h.lines,
    })),
  };
  const next = await write(w, c, {
    ...r,
    status: 'responded',
    findings: hits.map(strip),
    actions: [...r.actions, { at: new Date().toISOString(), by, action: 'exported', counts: { items: hits.length } }],
  });
  return { request: next, copy };
}

// ---- correction and erasure --------------------------------------------------------------------------------------------------

/** Replaces every match of the subject in a text with `to(original)`. */
function rewrite(text: string, scanner: ProtectionScanner, to: (original: string) => string): { text: string; changed: number } {
  const m = scanner.mask(text, (_h, original) => to(original));
  return { text: m.text, changed: m.hits.length };
}

async function rewriteState(
  w: WorkspaceRecord,
  c: WorkspaceDataConfig,
  scanner: ProtectionScanner,
  to: (original: string) => string,
): Promise<number> {
  const st = store(w, c);
  let changed = 0;
  // a permission or a proof whose names are rewritten is no longer as it was signed, and so ends: that is meant
  for (const prefix of [
    'chats/',
    'conversations/',
    'judgments/',
    'kept-goals/',
    'fair-tests/',
    'earned-trust/',
    'proofs/',
    'agreements/',
    'know-how/',
    'results/',
    'duties/',
    'practice/',
    'precedents/',
    'paid-at/',
    // ADR 0118 to 0127
    'desk/',
    'own-word/',
    'quiet/',
    'team-memory/',
    'side-by-side/',
    'finished/',
    'moving/',
    // ADR 0131 to 0144 (an app's record is sealed, and its answers are documents)
    'our-words/',
    'board/',
    'watches/',
    'drafts/',
    'list-jobs/',
    'list-recipes/',
    'whole-jobs/',
    'papers/',
    'gatherings/',
    'placings/',
    'roads/',
    'choices/',
    'sums/',
    'meetings/',
    'routines/',
    'routine-runs/',
    'tracks/',
    'prints/',
    'voices/',
  ]) {
    const keys = await st.list(prefix);
    if (!keys.ok) continue;
    for (const k of keys.value) {
      const b = await st.get(k);
      if (!b.ok) continue;
      // rewrite string values only, so the document stays valid JSON
      const doc = JSON.parse(new TextDecoder().decode(b.value)) as unknown;
      let n = 0;
      const walk = (v: unknown): unknown => {
        if (typeof v === 'string') {
          const r = rewrite(v, scanner, to);
          n += r.changed;
          return r.text;
        }
        if (Array.isArray(v)) return v.map(walk);
        if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, walk(vv)]));
        return v;
      };
      const next = walk(doc);
      if (n === 0) continue;
      const p = await st.put(k, JSON.stringify(next));
      if (!p.ok) throw p.error;
      changed += n;
    }
  }
  return changed;
}

export interface Correction {
  readonly from: string;
  readonly to: string;
}

export async function correctRequest(
  w: WorkspaceRecord,
  c: WorkspaceDataConfig,
  id: string,
  corrections: readonly Correction[],
  by: { id: string; kind: string },
): Promise<DataRequest> {
  const r = await read(w, c, id);
  if (r.kind !== 'correction') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this is not a correction request');
  if (corrections.length === 0) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"corrections" must list at least one { from, to }');
  let changed = 0;
  for (const x of corrections) {
    const d = new KnownValueDictionary();
    d.add({ value: x.from, kind: /@/.test(x.from) ? 'email' : /^[+\d\s().-]{7,}$/.test(x.from) ? 'phone' : 'name' });
    changed += await rewriteState(w, c, new ProtectionScanner({ dictionary: d, packs: [] }), () => x.to);
  }
  // knowledge: a superseding record for every record that names the old value, for a reviewer to approve
  const ks = await workspaceKnowledgeStore(w, c);
  const kb = await workspaceKnowledgeBase(w, c);
  const head = await kb.head();
  const live = new Set(head.entries.filter((e) => e.lifecycle === 'active' || e.lifecycle === 'needs_review').map((e) => e.id));
  const ops = [];
  for (const rec of await ks.listRecords()) {
    if (!live.has(rec.id)) continue;
    let text = JSON.stringify(rec);
    let n = 0;
    for (const x of corrections) {
      const next = text.split(x.from).join(x.to);
      if (next !== text) n++;
      text = next;
    }
    if (n === 0) continue;
    const by2 = JSON.parse(text) as typeof rec;
    ops.push({
      op: 'supersede' as const,
      recordId: rec.id,
      by: { ...by2, id: `${rec.id.split('_')[0]}_${randomBytes(12).toString('hex')}` },
    });
  }
  let changeSetId: string | undefined;
  if (ops.length > 0) {
    const cs = await kb.propose({ operations: ops, origin: { kind: 'manual', ref: r.requestId }, proposedBy: by });
    changeSetId = cs?.changeSetId;
  }
  const after = await searchAll(w, c, r.subject);
  return write(w, c, {
    ...r,
    status: changeSetId !== undefined ? 'awaiting_review' : 'responded',
    findings: after.map(strip),
    ...(changeSetId !== undefined ? { knowledgeChangeSetId: changeSetId } : {}),
    retained: after
      .filter((h) => h.area === 'document' || h.area === 'run' || h.area === 'preview' || h.area === 'ledger')
      .map((h) => ({
        area: h.area,
        ref: h.ref,
        why:
          h.area === 'document'
            ? 'a document from your own systems: correct it there, then connect or upload it again'
            : 'a record of what XO did, kept as evidence; it is not used to decide anything new',
      })),
    actions: [
      ...r.actions,
      { at: new Date().toISOString(), by: by.id, action: 'corrected', counts: { replaced: changed, knowledge: ops.length } },
    ],
  });
}

// ---- the do-not-contact list ----------------------------------------------------------------------------------------------------

const SUPPRESSED = 'suppressed-contacts.json';
const norm = (s: string) => s.trim().toLowerCase();
const hashOf = (s: string) => createHash('sha256').update(norm(s)).digest('hex');

/** Hashes of the email addresses this workspace must never send to (people who asked to be erased). */
export async function suppressedContacts(w: WorkspaceRecord, c: WorkspaceDataConfig): Promise<ReadonlySet<string>> {
  const r = await store(w, c).get(SUPPRESSED);
  if (!r.ok) return new Set();
  return new Set((JSON.parse(new TextDecoder().decode(r.value)) as { hashes: string[] }).hashes);
}

export const isSuppressed = (set: ReadonlySet<string>, address: string): boolean => set.has(hashOf(address));

async function suppress(w: WorkspaceRecord, c: WorkspaceDataConfig, addresses: readonly string[]): Promise<number> {
  const now = await suppressedContacts(w, c);
  const next = new Set(now);
  for (const a of addresses) next.add(hashOf(a));
  const p = await store(w, c).put(SUPPRESSED, JSON.stringify({ hashes: [...next].sort() }));
  if (!p.ok) throw p.error;
  return next.size - now.size;
}

export async function eraseRequest(
  w: WorkspaceRecord,
  c: WorkspaceDataConfig,
  id: string,
  opts: { readonly deleteSources: readonly string[] },
  by: { id: string; kind: string },
): Promise<DataRequest> {
  const r = await read(w, c, id);
  if (r.kind !== 'erasure') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this is not an erasure request');
  const before = await searchAll(w, c, r.subject);
  const docs = new Set(before.filter((h) => h.area === 'document').map((h) => h.ref));
  for (const s of opts.deleteSources)
    if (!docs.has(s))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `"deleteSources": ${s.slice(0, 40)} is not a document this person was found in`);
  const scanner = scannerFor(r.subject);
  const redacted = await rewriteState(w, c, scanner, () => '[erased]');
  const sources = new FsSourceStore(workspaceSourcesStore(w, c));
  let deleted = 0;
  for (const s of opts.deleteSources) {
    const d = await sources.delete(s);
    if (d.ok) deleted++;
  }
  // knowledge: retire every live record that names the person, for a reviewer to approve
  const kb = await workspaceKnowledgeBase(w, c);
  const head = await kb.head();
  const live = new Set(head.entries.filter((e) => e.lifecycle === 'active' || e.lifecycle === 'needs_review').map((e) => e.id));
  const ops = before
    .filter((h) => h.area === 'knowledge' && live.has(h.ref))
    .map((h) => ({ op: 'retire' as const, recordId: h.ref, lifecycle: 'expired' as const, reason: `erasure request ${r.requestId}` }));
  let changeSetId: string | undefined;
  if (ops.length > 0)
    changeSetId = (await kb.propose({ operations: ops, origin: { kind: 'manual', ref: r.requestId }, proposedBy: by }))?.changeSetId;
  const added = await suppress(w, c, r.subject.emails);
  const after = await searchAll(w, c, r.subject);
  return write(w, c, {
    ...r,
    status: changeSetId !== undefined ? 'awaiting_review' : 'responded',
    findings: after.map(strip),
    ...(changeSetId !== undefined ? { knowledgeChangeSetId: changeSetId } : {}),
    retained: after.map((h) => ({
      area: h.area,
      ref: h.ref,
      why:
        h.area === 'document'
          ? 'a document the operator chose to keep (for example a register of many people): remove the person in the system it came from'
          : h.area === 'knowledge'
            ? 'knowledge history: retired once the change set is approved, so it is never used again; removed physically only with the workspace'
            : h.area === 'finished_document'
              ? 'a document somebody here finished: take the person out of it, or take it out, under Finished documents'
              : 'a record of what XO did or of what was agreed with another company (a run, a preview, a ledger, a confirmation), kept as evidence of a lawful action; it is never used to decide anything new',
    })),
    actions: [
      ...r.actions,
      {
        at: new Date().toISOString(),
        by: by.id,
        action: 'erased',
        counts: { redacted, documentsDeleted: deleted, knowledgeRetirements: ops.length, doNotContact: added },
      },
    ],
  });
}

export async function closeRequest(
  w: WorkspaceRecord,
  c: WorkspaceDataConfig,
  id: string,
  outcome: { readonly refused: boolean; readonly note: string },
  by: string,
): Promise<DataRequest> {
  const r = await read(w, c, id);
  if (r.status === 'closed' || r.status === 'refused') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request is closed already');
  return write(w, c, {
    ...r,
    status: outcome.refused ? 'refused' : 'closed',
    outcome: outcome.note,
    actions: [...r.actions, { at: new Date().toISOString(), by, action: outcome.refused ? 'refused' : 'closed', note: outcome.note }],
  });
}
