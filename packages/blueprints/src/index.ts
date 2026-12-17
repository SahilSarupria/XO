/**
 * Phase 2.1 (ADR 0075) — composing a workflow extension from a goal, with a model's help, and pinning the best composition as the
 * deterministic truth.
 *
 * A **blueprint** is data: the document schemas a kind of work reads, how to tell each kind of document apart, and the ledger's
 * policy, intake rules, follow-up and effort assumptions. A pack holds proven blueprints as **patterns**.
 *
 * Composition runs in five steps:
 * 1. **Propose.** Candidates come from the pack's patterns that fit the goal, from variants of them, and, when the workspace allows
 *    a model, from a model given the patterns and the shapes of the workspace's documents (names and headers, never values).
 * 2. **Check.** Fixed rules every candidate must pass.
 * 3. **Score in shadow.** Each candidate runs on a labelled month of the customer's own documents and is scored against the labels.
 *    A candidate that makes even one false match is out.
 * 4. **Approve.** A person approves one. It is pinned by the digest of its content and installed as the deterministic extension.
 * 5. **Learn.** The approved design, with its score, is saved back as a proven pattern.
 */
import { createHash } from 'node:crypto';
import { readDocumentFields, validateSchema, type DocumentInput, type DocumentSchema, type FieldModel } from '@xo/document-fields';
import {
  intake,
  ledgerState,
  matchEvents,
  proposeMatches,
  validIntakeRule,
  type FollowUpPolicy,
  type IntakeRule,
  type LedgerEvent,
  type LedgerPolicy,
} from '@xo/ledger';

/** How to tell a document of one kind: words in its name, its subject, its sender's domain, or its text and headers. */
export interface Routing {
  readonly filename?: readonly string[];
  readonly subject?: readonly string[];
  readonly from?: readonly string[];
  /** Words that must all appear in the document's text or a table header (case-insensitive). */
  readonly words?: readonly string[];
  /**
   * Kinds of document the compiler's kind proposals may name for this schema (`statement`, `register`). Not used by
   * `routeDocument`: a weak hint for the structural role proposals (ADR 0079), never enough to place a document by itself.
   */
  readonly kinds?: readonly string[];
  /**
   * Layouts (tolerant header fingerprints, ADR 0080) whose documents are this schema: how a design XO constructed from the
   * workspace's own documents tells them apart. A document whose header is at least 80% like one is placed by it.
   */
  readonly layouts?: readonly { readonly id: string; readonly keys: readonly string[] }[];
}

export interface Blueprint {
  readonly id: string;
  readonly name: string;
  /** The goal in a person's words, and the words a goal must contain for this blueprint to fit. */
  readonly goal: string;
  readonly goalWords: readonly string[];
  readonly schemas: readonly DocumentSchema[];
  readonly routing: Readonly<Record<string, Routing>>;
  readonly ledger: {
    readonly name: string;
    readonly policy: LedgerPolicy;
    readonly intake: Readonly<Record<string, IntakeRule>>;
    readonly followUp?: FollowUpPolicy;
  };
  /** Proven: how it scored when a person approved it. */
  readonly proven?: { readonly at: string; readonly documents: number; readonly correct: number; readonly missed: number };
  /**
   * Understanding workstream (ADR 0079): the domain's synonyms, so a header that says the same thing in other words is
   * proposed for a column ("commission" for "commission"). Data: the engine has no domain words.
   */
  readonly vocabulary?: Readonly<Record<string, readonly string[]>>;
  /**
   * A record-by-record reconciliation of a reported dataset against a reference one (an entitlement reconciliation, beside the
   * ledger's payment matching). Each side names a schema, its table, and the columns that carry the key and the amount; the
   * reference may name a party column, so a reference for one party never makes another's records "missing".
   */
  readonly reconcile?: ReconcileSpec;
  /**
   * G16: further relationships the same workflow reconciles, beside `reconcile` (the statement against the register, and the
   * bank's credits against the same register, say). Each is confirmed by a person on its own, has its own tolerance and results,
   * and never changes another's. At most four, each with its own id.
   */
  readonly alsoReconcile?: readonly AlsoReconcile[];
}

/** One further relationship: a reconciliation with an id (lower case) and a name a person reads ("Bank credits against the register"). */
export interface AlsoReconcile extends ReconcileSpec {
  readonly id: string;
  readonly name: string;
}

/** The id of the first relationship, `reconcile`, wherever one id names any relationship of a workflow. */
export const MAIN_RELATIONSHIP = 'main';

/** Every relationship a blueprint reconciles, the first (`reconcile`) first. Empty when it reconciles nothing. */
export function relationshipsOf(b: Blueprint): { readonly id: string; readonly name?: string; readonly spec: ReconcileSpec }[] {
  if (b.reconcile === undefined) return [];
  return [{ id: MAIN_RELATIONSHIP, spec: b.reconcile }, ...(b.alsoReconcile ?? []).map(({ id, name, ...spec }) => ({ id, name, spec }))];
}

export interface ReconcileSide {
  readonly schema: string;
  readonly table: string;
  readonly key: string;
  readonly amount: string;
  readonly party?: string;
  /** A column that tells apart records sharing a key (an amendment of a policy): used only where a key repeats. */
  readonly detail?: string;
}
export interface ReconcileSpec {
  readonly reference: ReconcileSide;
  readonly reported: ReconcileSide;
  /** What the reference is called when XO asks for it ("the reference register"). Defaults to the reference schema's label. */
  readonly referenceName?: string;
  /** What the reported data is called in a letter or an explanation ("your commission statement"). */
  readonly reportedName?: string;
  /**
   * Known factors that turn one side's amount into the other's (a tax added or deducted): a difference that is exactly one of
   * them, or two together, is explained by name. Simple shares (half, three quarters, double) are always tried.
   */
  readonly factors?: readonly { readonly name: string; readonly factor: number }[];
  /** Other amounts both sides carry (the fee): a difference that follows one of them is explained by it. */
  readonly compare?: readonly { readonly label: string; readonly reference: string; readonly reported: string }[];
}

export const digestOf = (b: Blueprint): string => {
  const { proven: _p, ...content } = b;
  return `sha256:${createHash('sha256').update(stable(content)).digest('hex')}`;
};
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : typeof v === 'object' && v !== null
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
      : JSON.stringify(v);

// ---------------------------------------------------------------------------------------------------------------------- check

/** Every problem with a blueprint. Empty when it may be scored. */
export function checkBlueprint(b: unknown): string[] {
  const out: string[] = [];
  if (typeof b !== 'object' || b === null) return ['a blueprint is an object'];
  const x = b as Record<string, unknown>;
  if (typeof x['id'] !== 'string' || !/^[a-z][a-z0-9_.-]{0,99}$/.test(x['id'])) out.push('id is lower case');
  if (typeof x['name'] !== 'string' || x['name'].trim() === '') out.push('name is required');
  if (!Array.isArray(x['goalWords']) || x['goalWords'].length === 0) out.push('goalWords lists the words a goal must contain');
  const schemas: DocumentSchema[] = [];
  if (!Array.isArray(x['schemas']) || x['schemas'].length === 0) out.push('schemas lists the documents it reads');
  else
    for (const [i, s] of (x['schemas'] as unknown[]).entries())
      try {
        schemas.push(validateSchema(s));
      } catch (e) {
        out.push(`schemas[${i}]: ${(e as Error).message}`);
      }
  const routing = (x['routing'] ?? {}) as Record<string, Routing>;
  const ledger = (x['ledger'] ?? {}) as Record<string, unknown>;
  const intakeRules = (ledger['intake'] ?? {}) as Record<string, unknown>;
  const rec = x['reconcile'] as Record<string, unknown> | undefined;
  const reconciled = new Set<string>();
  if (rec !== undefined) out.push(...reconcileProblems(rec, schemas, reconciled));
  const also = x['alsoReconcile'];
  if (also !== undefined) {
    if (rec === undefined) out.push('alsoReconcile adds to reconcile, which is missing');
    if (!Array.isArray(also) || also.length === 0 || also.length > 4) out.push('alsoReconcile is a list of one to four relationships');
    else {
      const ids = new Set<string>();
      for (const [i, a] of (also as unknown[]).entries()) {
        const r = (typeof a === 'object' && a !== null ? a : {}) as Record<string, unknown>;
        const id = r['id'];
        if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(id) || id === MAIN_RELATIONSHIP)
          out.push(`alsoReconcile[${i}].id is a lower-case identifier other than "${MAIN_RELATIONSHIP}"`);
        else if (ids.has(id)) out.push(`alsoReconcile[${i}].id repeats ${id}`);
        else ids.add(id);
        if (typeof r['name'] !== 'string' || r['name'].trim() === '' || r['name'].length > 120)
          out.push(`alsoReconcile[${i}].name says what it reconciles, in words`);
        out.push(...reconcileProblems(r, schemas, reconciled).map((p) => p.replace(/^reconcile\./, `alsoReconcile[${i}].`)));
        // the same two kinds of document may be reconciled twice on other amounts (a fee and a tax), never on the same ones
        const same = (o: Record<string, unknown> | undefined, side: string) => {
          const a = o?.[side] as Record<string, unknown> | undefined;
          const b = r[side] as Record<string, unknown> | undefined;
          return a !== undefined && b !== undefined && ['schema', 'table', 'key', 'amount'].every((k) => a[k] === b[k]);
        };
        for (const o of [rec, ...(also as unknown[]).slice(0, i)] as (Record<string, unknown> | undefined)[])
          if (o !== undefined && same(o, 'reference') && same(o, 'reported'))
            out.push(`alsoReconcile[${i}] repeats a relationship: the same columns of the same two kinds of document`);
      }
    }
  }
  for (const s of schemas) {
    const r = routing[s.id];
    if (r === undefined || ![r.filename, r.subject, r.from, r.words, r.layouts].some((l) => Array.isArray(l) && l.length > 0))
      out.push(`routing for ${s.id} says how to tell its documents`);
    // a schema the reconciliation reads needs no ledger rule: its records are compared, not booked
    if (intakeRules[s.id] === undefined && !reconciled.has(s.id)) out.push(`ledger.intake has no rule for ${s.id}`);
  }
  const vocab = x['vocabulary'];
  if (
    vocab !== undefined &&
    (typeof vocab !== 'object' ||
      vocab === null ||
      Object.values(vocab).some((v) => !Array.isArray(v) || v.some((w) => typeof w !== 'string')))
  )
    out.push('vocabulary maps a word to the words that mean it');
  for (const [schemaId, rule] of Object.entries(intakeRules)) {
    const s = schemas.find((y) => y.id === schemaId);
    if (s === undefined) {
      out.push(`ledger.intake names ${schemaId}, which is not one of its schemas`);
      continue;
    }
    if (!validIntakeRule(rule)) {
      out.push(`ledger.intake.${schemaId} is not an intake rule`);
      continue;
    }
    out.push(...intakeProblems(rule, s).map((p) => `ledger.intake.${schemaId}: ${p}`));
  }
  const policy = ledger['policy'] as Record<string, unknown> | undefined;
  if (typeof policy?.['currency'] !== 'string' || !/^[A-Z]{3}$/.test(policy['currency'])) out.push('ledger.policy.currency is an ISO code');
  const fu = ledger['followUp'] as Record<string, unknown> | undefined;
  if (fu !== undefined) {
    for (const k of ['subject', 'body'])
      if (typeof fu[k] !== 'string') out.push(`ledger.followUp.${k} is a template`);
      else {
        const unknown = ((fu[k] as string).match(/\{[a-z]+\}/g) ?? []).filter(
          (t) => !['{party}', '{count}', '{total}', '{currency}', '{items}', '{case}'].includes(t),
        );
        if (unknown.length > 0) out.push(`ledger.followUp.${k} uses ${unknown.join(', ')}, which XO cannot fill`);
      }
  }
  return out;
}

function reconcileProblems(rec: Record<string, unknown>, schemas: readonly DocumentSchema[], reconciled: Set<string>): string[] {
  const out: string[] = [];
  for (const side of ['reference', 'reported'] as const) {
    const r = rec[side] as Record<string, unknown> | undefined;
    if (typeof r !== 'object' || r === null) {
      out.push(`reconcile.${side} names a schema, a table, a key and an amount`);
      continue;
    }
    const s = schemas.find((y) => y.id === r['schema']);
    const t = s?.tables.find((y) => y.name === r['table']);
    if (s === undefined || t === undefined) {
      out.push(`reconcile.${side} names a schema and table the blueprint does not have`);
      continue;
    }
    reconciled.add(s.id);
    const type = (c: unknown) => t.columns.find((y) => y.name === c)?.type;
    if (!['identifier', 'text'].includes(type(r['key']) ?? '')) out.push(`reconcile.${side}.key is not an identifier column`);
    if (!['money', 'number'].includes(type(r['amount']) ?? '')) out.push(`reconcile.${side}.amount is not an amount column`);
    if (r['party'] !== undefined && type(r['party']) === undefined) out.push(`reconcile.${side}.party is not a column`);
    if (r['detail'] !== undefined && !['identifier', 'text'].includes(type(r['detail']) ?? ''))
      out.push(`reconcile.${side}.detail is not an identifier column`);
  }
  const factors = rec['factors'];
  if (
    factors !== undefined &&
    (!Array.isArray(factors) ||
      factors.length > 10 ||
      !factors.every(
        (f) =>
          typeof f === 'object' &&
          f !== null &&
          typeof (f as Record<string, unknown>)['name'] === 'string' &&
          typeof (f as Record<string, unknown>)['factor'] === 'number' &&
          ((f as Record<string, unknown>)['factor'] as number) > 0,
      ))
  )
    out.push('reconcile.factors is a list of at most ten { name, factor } with a positive factor');
  const compare = rec['compare'];
  const ref = schemas.find((y) => y.id === (rec['reference'] as Record<string, unknown> | undefined)?.['schema']);
  const rep = schemas.find((y) => y.id === (rec['reported'] as Record<string, unknown> | undefined)?.['schema']);
  const col = (s: DocumentSchema | undefined, side: 'reference' | 'reported', c: unknown) =>
    s?.tables.find((t) => t.name === (rec[side] as Record<string, unknown>)['table'])?.columns.find((y) => y.name === c);
  if (compare !== undefined)
    if (!Array.isArray(compare) || compare.length > 5)
      out.push('reconcile.compare is a list of at most five { label, reference, reported }');
    else
      for (const c of compare as Record<string, unknown>[])
        if (
          typeof c?.['label'] !== 'string' ||
          col(ref, 'reference', c['reference']) === undefined ||
          col(rep, 'reported', c['reported']) === undefined
        )
          out.push('reconcile.compare names a label and a column of each side');
  return out;
}

/** An intake rule names only fields and columns its schema has, of the types the ledger needs. */
function intakeProblems(rule: IntakeRule, s: DocumentSchema): string[] {
  const out: string[] = [];
  const fieldType = (name: string) => s.fields.find((f) => f.name === name)?.type;
  const colType = (table: string | undefined, name: string) =>
    s.tables.find((t) => t.name === table)?.columns.find((c) => c.name === name)?.type;
  const pickType = (p: { column: string } | { field: string } | { value: unknown } | undefined, table: string | undefined) =>
    p === undefined ? undefined : 'value' in p ? 'constant' : 'field' in p ? fieldType(p.field) : colType(table, p.column);
  const need = (what: string, p: Parameters<typeof pickType>[0], table: string | undefined, types: readonly string[]) => {
    if (p === undefined) return;
    const t = pickType(p, table);
    if (t === undefined) out.push(`${what} names something the schema does not have`);
    else if (t !== 'constant' && !types.includes(t)) out.push(`${what} is a ${t}, not ${types.join(' or ')}`);
  };
  const MONEY = ['money', 'number'];
  const REF = ['identifier', 'text'];
  if (rule.as === 'expected') {
    if (!s.tables.some((t) => t.name === rule.table)) out.push(`table ${rule.table} is not in the schema`);
    need('reference', rule.reference, rule.table, REF);
    need('amount', rule.amount, rule.table, MONEY);
    need('party', rule.party, rule.table, ['text', 'identifier', 'enum']);
    need('dueDate', rule.dueDate, rule.table, ['date']);
    need('dueFrom', rule.dueFrom, rule.table, ['date']);
    need('base', rule.base, rule.table, MONEY);
    need('rate', rule.rate, rule.table, ['percent', 'number']);
  } else {
    if (rule.table !== undefined && !s.tables.some((t) => t.name === rule.table)) out.push(`table ${rule.table} is not in the schema`);
    need('amount', rule.amount, rule.table, MONEY);
    need('date', rule.date, rule.table, ['date']);
    need('party', rule.party, rule.table, ['text', 'identifier', 'enum']);
    need('paymentReference', rule.paymentReference, rule.table, REF);
    if (rule.lines !== undefined) {
      const t = s.tables.find((y) => y.name === rule.lines!.table);
      if (t === undefined) out.push(`lines table ${rule.lines.table} is not in the schema`);
      else {
        if (!REF.includes(t.columns.find((c) => c.name === rule.lines!.reference)?.type ?? ''))
          out.push('lines.reference is not a reference column');
        if (!MONEY.includes(t.columns.find((c) => c.name === rule.lines!.amount)?.type ?? ''))
          out.push('lines.amount is not an amount column');
      }
    }
  }
  return out;
}

// -------------------------------------------------------------------------------------------------------------------- routing

export interface DocumentShape {
  readonly filename: string;
  readonly text: string;
  readonly headers: readonly string[];
  readonly email?: { readonly from?: string; readonly subject?: string };
}

/** Which schema a document is, by the blueprint's routing; undefined when none fits or several do equally. */
export function routeDocument(doc: DocumentShape, routing: Readonly<Record<string, Routing>>): string | undefined {
  const low = (s: string) => s.toLowerCase();
  const scores = Object.entries(routing).map(([schemaId, r]) => {
    let score = 0;
    if (r.filename?.some((w) => low(doc.filename).includes(low(w)))) score += 2;
    if (doc.email?.subject !== undefined && r.subject?.some((w) => low(doc.email!.subject!).includes(low(w)))) score += 2;
    if (doc.email?.from !== undefined && r.from?.some((d) => low(doc.email!.from!).includes(low(d)))) score += 1;
    if (r.words !== undefined && r.words.length > 0) {
      const hay = low(`${doc.text}\n${doc.headers.join(' ')}`);
      if (r.words.every((w) => hay.includes(low(w)))) score += 3;
    }
    return { schemaId, score };
  });
  const best = Math.max(0, ...scores.map((s) => s.score));
  const top = scores.filter((s) => s.score === best && best > 0);
  return top.length === 1 ? top[0]!.schemaId : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------- score

/** One document of the labelled month. */
export interface LabelledDocument {
  readonly sourceId: string;
  readonly digestSha256: string;
  readonly shape: DocumentShape;
  readonly input: DocumentInput;
}

/** What a person says the month should come to: which receipt (by its source) pays which references. */
export interface Labels {
  readonly matches: readonly { readonly sourceId: string; readonly references: readonly string[] }[];
}

export interface ShadowScore {
  readonly documents: number;
  readonly routed: number;
  readonly unrouted: readonly string[];
  readonly correct: number;
  readonly falseMatches: number;
  readonly missed: number;
  readonly exceptions: number;
  /** Higher is better; a candidate with a false match is not eligible whatever its score. */
  readonly score: number;
  readonly eligible: boolean;
  readonly modelCalls: number;
}

export async function shadowScore(
  b: Blueprint,
  docs: readonly LabelledDocument[],
  labels: Labels,
  asOf: string,
  model?: FieldModel,
): Promise<ShadowScore> {
  const events: LedgerEvent[] = [];
  const unrouted: string[] = [];
  let modelCalls = 0;
  const at = `${asOf}T00:00:00.000Z`;
  for (const d of docs) {
    const schemaId = routeDocument(d.shape, b.routing);
    const schema = b.schemas.find((s) => s.id === schemaId);
    const rule = schemaId === undefined ? undefined : b.ledger.intake[schemaId];
    if (schema === undefined || rule === undefined) {
      unrouted.push(d.sourceId);
      continue;
    }
    const reading = await readDocumentFields(d.input, schema, model !== undefined ? { model } : {});
    modelCalls += reading.modelCalls;
    const items = intake(rule, { ...reading, sourceId: d.sourceId, sourceDigestSha256: d.digestSha256 }, d.input.text);
    for (const item of items.expected) events.push({ type: 'expected.recorded', at, item });
    for (const item of items.received) events.push({ type: 'received.recorded', at, item });
  }
  // a receipt's identity is not its source: find each labelled source's receipt by its evidence
  const { matches, exceptions } = proposeMatches(events, b.ledger.policy, asOf);
  const all = [...events, ...matchEvents(matches, at)];
  const st = ledgerState(all, b.ledger.policy, asOf);
  const refOf = new Map(st.expected.map((x) => [x.id, x.reference.toUpperCase().replace(/[^A-Z0-9]/g, '')]));
  const key = (r: string) => r.toUpperCase().replace(/[^A-Z0-9]/g, '');
  let correct = 0;
  let falseMatches = 0;
  let missed = 0;
  for (const label of labels.matches) {
    const receipt = st.received.find((r) => r.evidence.some((e) => e.sourceId === label.sourceId));
    const got = new Set(
      all
        .filter((e): e is Extract<LedgerEvent, { type: 'match.made' }> => e.type === 'match.made' && e.receivedId === receipt?.id)
        .flatMap((e) => e.allocations.map((a) => refOf.get(a.expectedId) ?? '')),
    );
    const want = new Set(label.references.map(key));
    for (const g of got)
      if (want.has(g)) correct++;
      else falseMatches++;
    for (const w of want) if (!got.has(w)) missed++;
  }
  // a match the labels do not mention at all is a false match too
  const labelled = new Set(labels.matches.map((l) => l.sourceId));
  for (const m of matches) {
    const receipt = st.received.find((r) => r.id === m.receivedId);
    if (receipt !== undefined && !receipt.evidence.some((e) => labelled.has(e.sourceId))) falseMatches += m.allocations.length;
  }
  return {
    documents: docs.length,
    routed: docs.length - unrouted.length,
    unrouted,
    correct,
    falseMatches,
    missed,
    exceptions: exceptions.length,
    score: correct - missed - unrouted.length,
    eligible: falseMatches === 0,
    modelCalls,
  };
}

// -------------------------------------------------------------------------------------------------------------------- propose

/** How well a goal fits a pattern: the share of its goal words the goal contains. */
export function goalFit(goal: string, b: Pick<Blueprint, 'goalWords'>): number {
  const g = goal.toLowerCase();
  return b.goalWords.filter((w) => g.includes(w.toLowerCase())).length / Math.max(1, b.goalWords.length);
}

/**
 * Candidates from the pack's patterns: each fitting pattern as it is, and variants that change one judgement a person might make
 * differently (the tolerance, how long before an item is due). Deterministic: the same goal and patterns give the same candidates.
 */
export function patternCandidates(goal: string, patterns: readonly Blueprint[], max = 4): Blueprint[] {
  const fitting = patterns
    .map((p) => ({ p, fit: goalFit(goal, p) }))
    .filter((x) => x.fit >= 0.5)
    .sort((a, b) => b.fit - a.fit || a.p.id.localeCompare(b.p.id))
    .map((x) => x.p);
  const out: Blueprint[] = [];
  for (const p of fitting) {
    out.push(p);
    const tol = p.ledger.policy.tolerance ?? 1;
    out.push({ ...p, id: `${p.id}.tolerance-${tol * 10}`, ledger: { ...p.ledger, policy: { ...p.ledger.policy, tolerance: tol * 10 } } });
  }
  return out.slice(0, max);
}

/** What a model is asked for a candidate: the goal, the patterns, and the shapes of the documents (never their values). */
export interface BlueprintModel {
  propose(req: {
    readonly system: string;
    readonly brief: string;
    readonly goal: string;
  }): Promise<{ readonly answer: string; readonly truncated: boolean; readonly usage?: ModelCallUsage }>;
}

/** What one governed model call cost and carried, as the host measured it: for the decision ledger (ADR 0084). */
export interface ModelCallUsage {
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** False when the provider did not report tokens: the counts are then 0 and mean unknown. */
  readonly known: boolean;
  readonly latencyMs: number;
  /** Bytes of the request that left this instance. */
  readonly bytesSent: number;
}

export const PROPOSE_SYSTEM =
  'You compose a document workflow from a goal. Answer with one JSON object: a blueprint of the same shape as the patterns in the brief, adapted to the documents described there (their names and headers). Use only field types, intake rules and routing the patterns use. Do not invent values. Reply with JSON only.';

export function proposeBrief(patterns: readonly Blueprint[], shapes: readonly Pick<DocumentShape, 'filename' | 'headers'>[]): string {
  const ps = patterns.map((p) => JSON.stringify({ ...p, proven: undefined })).join('\n');
  const ds = shapes
    .slice(0, 40)
    .map((s) => `- ${s.filename}: ${s.headers.slice(0, 15).join(' | ')}`)
    .join('\n');
  return `Patterns:\n${ps}\n\nThe workspace's documents (name: headers):\n${ds}`;
}

/** A model's candidate, checked; undefined when it is not a blueprint that passes the checks. */
export async function modelCandidate(
  goal: string,
  patterns: readonly Blueprint[],
  shapes: readonly Pick<DocumentShape, 'filename' | 'headers'>[],
  model: BlueprintModel,
): Promise<{ readonly blueprint?: Blueprint; readonly problems: readonly string[] }> {
  let answer;
  try {
    answer = await model.propose({ system: PROPOSE_SYSTEM, brief: proposeBrief(patterns, shapes), goal });
  } catch (e) {
    return { problems: [e instanceof Error ? e.message : 'the model could not be used'] };
  }
  if (answer.truncated) return { problems: ['the model’s answer was cut off'] };
  let b: unknown;
  try {
    b = JSON.parse(
      answer.answer
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
  } catch {
    return { problems: ['the model did not answer with a blueprint'] };
  }
  const problems = checkBlueprint(b);
  if (problems.length > 0) return { problems };
  const { proven: _p, ...rest } = b as Blueprint;
  return { blueprint: { ...rest, id: `${rest.id}.model` }, problems: [] };
}
