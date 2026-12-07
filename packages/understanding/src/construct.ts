/**
 * Workflow construction (ADR 0080) — building a record comparison from what a workspace actually holds, with no pack that
 * describes it. From the documents themselves:
 *
 *   1. **datasets**: documents with the same layout (a tolerant header fingerprint) are one dataset, named from what their file
 *      names share;
 *   2. **schemas**: each dataset's columns become a schema, typed by the shape of their values, named by their own headers;
 *   3. **relationship**: the pair of identifier columns two datasets share most, with counts;
 *   4. **direction**: the reference is the dataset that covers more of the other's identifiers, unless the goal, approved
 *      knowledge or a model says otherwise, and the evidence agrees;
 *   5. **amounts**: the pair of amount columns that agree most often on the shared identifiers;
 *   6. **party**: a reference column that splits its rows the way the reported documents split (so one party's reference never
 *      makes another's records "missing").
 *
 * Every step records its evidence. The result is a plan, not a workflow: the host turns it into a design a person approves.
 * Hints (goal, knowledge, model) only choose between readings the evidence supports; a hint the data contradicts is dropped and
 * said to be dropped. No domain words: names come from the documents.
 */
import { createHash } from 'node:crypto';
import type { DocumentSchema, FieldType } from '@xo/document-fields';
import { fingerprintOf, layoutSimilarity } from './layout.js';
import { keyOf, overlapOf } from './relate.js';
import { toMinor } from './reconcile.js';
import { profileRows, type ColumnProfile, type TableProfile } from './profile.js';
import { headerKey, wordSimilarity, wordsOf } from './text.js';

export interface ConstructionDoc {
  readonly sourceId: string;
  readonly filename: string;
  /** The document's main table, as rows of cells. */
  readonly rows: readonly (readonly string[])[];
  readonly sheet?: string;
}

export interface Dataset {
  readonly id: string;
  readonly label: string;
  readonly fingerprint: { readonly id: string; readonly keys: readonly string[] };
  readonly profile: TableProfile;
  readonly documents: readonly { readonly sourceId: string; readonly filename: string; readonly records: number }[];
  /** Header key to its values, one per record, across every document (with the document each came from). */
  readonly values: Readonly<Record<string, readonly { readonly value: string; readonly sourceId: string }[]>>;
}

export interface ConstructionHint {
  readonly origin: 'goal' | 'knowledge' | 'model';
  readonly reference?: string;
  readonly reported?: string;
  readonly keys?: { readonly reference: string; readonly reported: string };
  readonly amounts?: { readonly reference: string; readonly reported: string };
  /** What it rests on, in words (the sentence, the claim). */
  readonly evidence: string;
}

export interface ComparisonPlan {
  readonly reference: Dataset;
  readonly reported: Dataset;
  /** Header keys. */
  readonly key: { readonly reference: string; readonly reported: string };
  readonly amount?: {
    readonly reference: string;
    readonly reported: string;
    /**
     * True only when the two columns agree on at least half of the shared identifiers that have both amounts. A pair chosen by
     * header words alone is never verified, and a design built on it must say so.
     */
    readonly verified: boolean;
  };
  readonly party?: string;
  readonly counts: {
    readonly matched: number;
    readonly onlyInReference: number;
    readonly onlyInReported: number;
    readonly ambiguous: number;
    readonly amountsAgree: number;
  };
  /** 0..1: how well the data supports this reading. */
  readonly score: number;
  readonly origins: readonly ('structure' | 'goal' | 'knowledge' | 'model')[];
  readonly evidence: readonly string[];
  /** Hints this plan disagrees with, and why they were not followed. */
  readonly overruled: readonly string[];
  /**
   * What a person must check before using this plan, because the data could not settle it: amounts chosen by name only, a
   * direction the data does not decide, no column that says whose each reference row is.
   */
  readonly warnings: readonly string[];
}

export type ConstructionOutcome =
  | {
      readonly outcome: 'composed';
      readonly datasets: readonly Dataset[];
      readonly plans: readonly ComparisonPlan[];
      readonly unused: readonly Dataset[];
    }
  | { readonly outcome: 'gap' | 'needs_clarification'; readonly datasets: readonly Dataset[]; readonly why: string; readonly next: string };

const NOISE = new Set([
  'xlsx',
  'xlsb',
  'csv',
  'pdf',
  'final',
  'copy',
  'new',
  'report',
  'data',
  'sheet',
  'export',
  'file',
  'the',
  'and',
  'for',
]);
const MONTH = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*$/;
const nameWords = (f: string): string[] =>
  f
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !/\d/.test(w) && !NOISE.has(w) && !MONTH.test(w));

/** Documents of the same layout as datasets, each named from the words its documents' names share. */
export function groupDatasets(docs: readonly ConstructionDoc[], threshold = 0.8): Dataset[] {
  const groups: { profile: TableProfile; fp: ReturnType<typeof fingerprintOf>; docs: { d: ConstructionDoc; p: TableProfile }[] }[] = [];
  for (const d of docs) {
    const p = profileRows(d.rows, 0, d.sheet);
    if (p === undefined || p.records === 0 || p.columns.length < 2) continue;
    const fp = fingerprintOf(p);
    const g = groups.find((x) => layoutSimilarity(x.fp.keys, fp.keys) >= threshold);
    if (g !== undefined) g.docs.push({ d, p });
    else groups.push({ profile: p, fp, docs: [{ d, p }] });
  }
  const used = new Set<string>();
  // a file that holds more than one dataset (sheets of a workbook) names each by its sheet, not by the file
  const groupsPerSource = new Map<string, number>();
  for (const g of groups)
    for (const id of new Set(g.docs.map((x) => x.d.sourceId))) groupsPerSource.set(id, (groupsPerSource.get(id) ?? 0) + 1);
  return groups.map((g, i) => {
    const sheets = new Set(g.docs.map((x) => x.d.sheet));
    const bySheet =
      g.docs.every((x) => (groupsPerSource.get(x.d.sourceId) ?? 0) > 1) && sheets.size === 1 && typeof [...sheets][0] === 'string'
        ? ([...sheets][0] as string)
        : undefined;
    const counts = new Map<string, number>();
    for (const { d } of g.docs) for (const w of new Set(nameWords(d.filename))) counts.set(w, (counts.get(w) ?? 0) + 1);
    // a name says what the documents have in common: every one of up to three, most of more
    const need = g.docs.length <= 3 ? g.docs.length : Math.ceil(g.docs.length * 0.6);
    const shared = [...counts.entries()].filter(([, n]) => n >= need).map(([w]) => w);
    let label =
      bySheet ?? (shared.length > 0 ? shared.slice(0, 4).join(' ') : (g.profile.name ?? `table with ${g.profile.columns[0]!.header}`));
    label = label.charAt(0).toUpperCase() + label.slice(1);
    if (used.has(label)) label = `${label} (${i + 1})`;
    used.add(label);
    const values: Record<string, { value: string; sourceId: string }[]> = {};
    for (const { d, p } of g.docs) {
      const data = d.rows.slice(p.headerRow + 1).filter((r) => r.filter((c) => c.trim() !== '').length >= 2);
      for (const c of p.columns) {
        const list = (values[c.key] ??= []);
        for (const r of data) list.push({ value: (r[c.index] ?? '').trim(), sourceId: d.sourceId });
      }
    }
    return {
      id: `ds_${g.fp.id.slice(4, 16)}`,
      label,
      fingerprint: g.fp,
      profile: g.profile,
      documents: g.docs.map(({ d, p }) => ({ sourceId: d.sourceId, filename: d.filename, records: p.records })),
      values,
    };
  });
}

const keyLike = (c: ColumnProfile): boolean =>
  c.dominant === 'identifier' || ((c.dominant === 'integer' || c.dominant === 'code') && c.distinct >= 0.9);
const amountLike = (c: ColumnProfile): boolean => c.dominant === 'decimal' || c.dominant === 'integer';
const vals = (d: Dataset, key: string): string[] => (d.values[key] ?? []).map((v) => v.value);

/** The value at each unique key, for amount agreement (keys that repeat are left out). */
function byUniqueKey(d: Dataset, key: string, amount: string): Map<string, string> {
  const keys = d.values[key] ?? [];
  const amounts = d.values[amount] ?? [];
  const seen = new Map<string, number>();
  for (const k of keys) seen.set(keyOf(k.value), (seen.get(keyOf(k.value)) ?? 0) + 1);
  const out = new Map<string, string>();
  keys.forEach((k, i) => {
    const kk = keyOf(k.value);
    if (kk.length >= 2 && seen.get(kk) === 1 && amounts[i] !== undefined && amounts[i]!.value !== '') out.set(kk, amounts[i]!.value);
  });
  return out;
}

const minor = (v: string): number | undefined => {
  const n = v.replace(/[^0-9.\-]/g, '');
  return n === '' || n === '-' || n === '.' ? undefined : toMinor(n);
};

type RawPlan = Omit<ComparisonPlan, 'origins' | 'overruled' | 'warnings'>;

/** How much of the other side's identifiers a plan's reference holds: the evidence for which one is the reference. */
const holds = (p: RawPlan): number => p.counts.matched / Math.max(1, p.counts.matched + p.counts.onlyInReported);

/** Reads a plan from two datasets and a direction; undefined when they share no identifiers. */
function planFor(
  reference: Dataset,
  reported: Dataset,
  keys?: { reference: string; reported: string },
  amounts?: { reference: string; reported: string },
): RawPlan | undefined {
  const evidence: string[] = [];
  const refKeys = reference.profile.columns.filter(keyLike);
  const repKeys = reported.profile.columns.filter(keyLike);
  let best: { r: ColumnProfile; p: ColumnProfile; o: ReturnType<typeof overlapOf> } | undefined;
  for (const r of refKeys)
    for (const p of repKeys) {
      if (keys !== undefined && (r.key !== headerKey(keys.reference) || p.key !== headerKey(keys.reported))) continue;
      const o = overlapOf(vals(reference, r.key), vals(reported, p.key));
      if (o.matched > 0 && (best === undefined || o.matched > best.o.matched)) best = { r, p, o };
    }
  if (best === undefined) return undefined;
  evidence.push(
    `“${best.r.header}” in ${reference.label} and “${best.p.header}” in ${reported.label} share ${best.o.matched} identifiers (${best.o.onlyInReference} only in ${reference.label}, ${best.o.onlyInReported} only in ${reported.label}${best.o.ambiguous > 0 ? `, ${best.o.ambiguous} repeated` : ''})`,
  );
  // amounts: the pair that agrees most often on the shared identifiers
  let amount: { r: ColumnProfile; p: ColumnProfile; agree: number; of: number } | undefined;
  for (const r of reference.profile.columns.filter(amountLike))
    for (const p of reported.profile.columns.filter(amountLike)) {
      if (amounts !== undefined && (r.key !== headerKey(amounts.reference) || p.key !== headerKey(amounts.reported))) continue;
      const a = byUniqueKey(reference, best.r.key, r.key);
      const b = byUniqueKey(reported, best.p.key, p.key);
      let agree = 0;
      let of = 0;
      for (const [k, v] of b) {
        const e = a.get(k);
        if (e === undefined) continue;
        of++;
        if (minor(e) !== undefined && minor(e) === minor(v)) agree++;
      }
      const words = wordSimilarity(wordsOf(r.header), wordsOf(p.header));
      const better =
        amount === undefined ||
        agree > amount.agree ||
        (agree === amount.agree && words > wordSimilarity(wordsOf(amount.r.header), wordsOf(amount.p.header)));
      if (of > 0 && better) amount = { r, p, agree, of };
    }
  if (amount !== undefined)
    evidence.push(
      amount.agree > 0
        ? `amounts “${amount.r.header}” and “${amount.p.header}” agree on ${amount.agree} of ${amount.of} shared identifiers`
        : `no amount columns agree on any shared identifier; “${amount.r.header}” and “${amount.p.header}” are the closest by name`,
    );
  // party: a reference column whose value is the same for all the reference rows each reported document matches
  let party: string | undefined;
  const repDocs = reported.documents.map((d) => d.sourceId);
  for (const c of reference.profile.columns) {
    if (!(c.dominant === 'text' || c.dominant === 'code') || c.distinct > 0.5 || c.key === best.r.key) continue;
    const refK = reference.values[best.r.key] ?? [];
    const refP = reference.values[c.key] ?? [];
    const partyOf = new Map<string, string>();
    refK.forEach((k, i) => partyOf.set(keyOf(k.value), refP[i]?.value ?? ''));
    if (new Set(refP.map((x) => x.value)).size < 2) continue;
    let pure = 0;
    let measured = 0;
    for (const id of repDocs) {
      const hits = (reported.values[best.p.key] ?? [])
        .filter((x) => x.sourceId === id)
        .map((x) => partyOf.get(keyOf(x.value)))
        .filter((x): x is string => x !== undefined);
      if (hits.length === 0) continue;
      measured++;
      const top = Math.max(...[...new Set(hits)].map((h) => hits.filter((x) => x === h).length));
      if (top / hits.length >= 0.9) pure++;
    }
    if (measured > 0 && pure === measured) {
      party = c.key;
      evidence.push(
        `“${c.header}” in ${reference.label} has one value for all the rows each ${reported.label} document matches, so it says whose they are`,
      );
      break;
    }
  }
  const coverage = best.o.matched / Math.max(1, best.o.matched + best.o.onlyInReported);
  const agreeShare = amount === undefined ? 0 : amount.agree / Math.max(1, amount.of);
  return {
    reference,
    reported,
    key: { reference: best.r.key, reported: best.p.key },
    ...(amount !== undefined
      ? { amount: { reference: amount.r.key, reported: amount.p.key, verified: amount.agree > 0 && amount.agree * 2 >= amount.of } }
      : {}),
    ...(party !== undefined ? { party } : {}),
    counts: {
      matched: best.o.matched,
      onlyInReference: best.o.onlyInReference,
      onlyInReported: best.o.onlyInReported,
      ambiguous: best.o.ambiguous,
      amountsAgree: amount?.agree ?? 0,
    },
    score: Math.round((0.6 * coverage + 0.4 * agreeShare) * 1000) / 1000,
    evidence,
  };
}

/** Which of the goal's (or a sentence's) phrases names which dataset: "check A against B" makes B the reference. */
export function readFrame(
  text: string,
  datasets: readonly Dataset[],
  origin: 'goal' | 'knowledge',
  evidence?: string,
): ConstructionHint | undefined {
  const m =
    /\b(?:reconcil\w*|match\w*|compar\w*|check\w*|verif\w*|cross[- ]?check\w*|tie\s+out)\b(.*?)\b(?:against|with|versus|vs\.?|to)\b(.*)$/i.exec(
      text,
    );
  if (m === null) return undefined;
  const pick = (phrase: string): string | undefined => {
    const w = wordsOf(phrase);
    let best: { id: string; s: number } | undefined;
    for (const d of datasets) {
      const names = [d.label, ...d.documents.map((x) => x.filename.replace(/\.[a-z0-9]+$/i, ''))];
      const s = Math.max(...names.map((n) => wordSimilarity(w, wordsOf(n))));
      if (s > 0 && (best === undefined || s > best.s)) best = { id: d.id, s };
    }
    return best?.id;
  };
  const reported = pick(m[1] ?? '');
  const reference = pick(m[2] ?? '');
  if (reported === undefined && reference === undefined) return undefined;
  if (reported !== undefined && reported === reference) return undefined;
  return {
    origin,
    ...(reference !== undefined ? { reference } : {}),
    ...(reported !== undefined ? { reported } : {}),
    evidence: evidence ?? `the ${origin} says “${text.trim().slice(0, 160)}”`,
  };
}

/** Whether a goal asks to compare records at all (the only kind of work this constructor builds). */
export const asksToCompare = (goal: string): boolean =>
  /\b(?:reconcil\w*|match\w*|compar\w*|verif\w*|cross[- ]?check\w*|tie\s+out)\b/i.test(goal) ||
  /\bcheck\w*\b.{0,120}\bagainst\b/i.test(goal);

/**
 * Plans for comparing the workspace's datasets, best first, with the hints that chose between them. `composed` when at least one
 * pair of datasets shares identifiers; otherwise a gap or a question, with why and what would help.
 */
export function constructComparison(docs: readonly ConstructionDoc[], hints: readonly ConstructionHint[] = []): ConstructionOutcome {
  const datasets = groupDatasets(docs);
  if (datasets.length < 2)
    return {
      outcome: 'gap',
      datasets,
      why:
        datasets.length === 0
          ? 'XO found no table it could read among the documents'
          : `XO found only one kind of table (${datasets[0]!.label}), and a comparison needs two`,
      next: 'Supply both sides of the comparison: the documents to check, and the reference to check them against.',
    };
  const plans = new Map<string, ComparisonPlan>();
  const ambiguous = new Set<string>();
  const add = (p: RawPlan | undefined, origin: ComparisonPlan['origins'][number], why?: string) => {
    if (p === undefined) return;
    const id = `${p.reference.id}>${p.reported.id}:${p.key.reference}=${p.key.reported}:${p.amount?.reference ?? ''}=${p.amount?.reported ?? ''}`;
    const had = plans.get(id);
    plans.set(
      id,
      had === undefined
        ? { ...p, origins: [origin], overruled: [], warnings: [], evidence: why !== undefined ? [...p.evidence, why] : p.evidence }
        : {
            ...had,
            origins: [...new Set([...had.origins, origin])],
            evidence: why !== undefined && !had.evidence.includes(why) ? [...had.evidence, why] : had.evidence,
          },
    );
  };
  // structure: every pair, the direction that covers more of the other's identifiers
  for (const [i, a] of datasets.entries())
    for (const b of datasets.slice(i + 1)) {
      const ab = planFor(a, b);
      const ba = planFor(b, a);
      if (ab === undefined && ba === undefined) continue;
      // when each side holds about as much of the other as the other holds of it, the data does not say which is the reference:
      // both readings are offered, and neither is taken without a person (or a hint the data supports) deciding
      if (ab !== undefined && ba !== undefined && Math.abs(holds(ab) - holds(ba)) < 0.15) {
        for (const p of [ab, ba]) {
          add(
            p,
            'structure',
            `${p.reference.label} holds ${p.counts.matched} of the ${p.counts.matched + p.counts.onlyInReported} identifiers ${p.reported.label} reports, about as many as the other way round`,
          );
          ambiguous.add(`${p.reference.id}>${p.reported.id}`);
        }
        continue;
      }
      const pick = ab === undefined ? ba! : ba === undefined ? ab : holds(ab) >= holds(ba) ? ab : ba;
      add(
        pick,
        'structure',
        `${pick.reference.label} is the reference: it holds ${pick.counts.matched} of the ${pick.counts.matched + pick.counts.onlyInReported} identifiers ${pick.reported.label} reports`,
      );
    }
  // hints: followed only where the data supports them
  const overruled: string[] = [];
  for (const h of hints) {
    const ref = datasets.find((d) => d.id === h.reference);
    const rep = datasets.find((d) => d.id === h.reported);
    const pairs: [Dataset, Dataset][] =
      ref !== undefined && rep !== undefined
        ? [[ref, rep]]
        : ref !== undefined
          ? datasets.filter((d) => d !== ref).map((d) => [ref, d])
          : rep !== undefined
            ? datasets.filter((d) => d !== rep).map((d) => [d, rep])
            : [];
    let followed = false;
    for (const [r, p] of pairs) {
      const plan = planFor(r, p, h.keys, h.amounts);
      if (plan !== undefined) {
        add(plan, h.origin, h.evidence);
        followed = true;
      }
    }
    if (!followed)
      overruled.push(
        `${h.evidence}: not followed, because the datasets it names share no identifiers${h.keys !== undefined ? ' in the columns it names' : ''}`,
      );
  }
  if (plans.size === 0)
    return {
      outcome: 'needs_clarification',
      datasets,
      why: `XO found ${datasets.length} kinds of table (${datasets.map((d) => d.label).join(', ')}) but no two of them share identifiers`,
      next: 'Say which column identifies a record in each, or supply documents that refer to the same records.',
    };
  // a hint that agrees with the evidence lifts its plan a little; the data still decides
  const ranked = [...plans.values()]
    .map((p) => ({
      ...p,
      overruled,
      warnings: warningsOf(p, ambiguous.has(`${p.reference.id}>${p.reported.id}`)),
      score: Math.min(1, Math.round((p.score + 0.05 * (p.origins.length - 1)) * 1000) / 1000),
    }))
    .sort((a, b) => b.score - a.score || b.counts.matched - a.counts.matched || a.reference.label.localeCompare(b.reference.label));
  const usedIds = new Set(ranked.slice(0, 1).flatMap((p) => [p.reference.id, p.reported.id]));
  return { outcome: 'composed', datasets, plans: ranked, unused: datasets.filter((d) => !usedIds.has(d.id)) };
}

/** What the data could not settle for a plan, in words a person can check. */
function warningsOf(p: Omit<ComparisonPlan, 'warnings'>, ambiguousDirection: boolean): string[] {
  const out: string[] = [];
  if (p.amount !== undefined && !p.amount.verified)
    out.push(
      p.counts.amountsAgree === 0
        ? 'the amount columns were chosen by their names only: they agree on none of the shared records, so check that they hold the same amount before using this'
        : `the amount columns agree on only ${p.counts.amountsAgree} of the shared records: check that they hold the same amount before using this`,
    );
  // a direction a hint chose is a decision with evidence; one the data alone could not make is a question
  if (ambiguousDirection && p.origins.every((o) => o === 'structure'))
    out.push(
      `the data does not say which is the reference: ${p.reference.label} and ${p.reported.label} hold about the same share of each other's records; confirm that ${p.reference.label} is the one to check against`,
    );
  if (p.party === undefined && p.counts.onlyInReference > 0)
    out.push(
      `no column in ${p.reference.label} says whose each record is, so its ${p.counts.onlyInReference} records with no match may belong to parties that sent nothing; they are reported as "only in the reference", not as owed`,
    );
  return out;
}

/** A column name a schema accepts, from a header. */
const slug = (h: string, taken: Set<string>): string => {
  let s = headerKey(h)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
  if (!/^[a-z]/.test(s)) s = `c_${s}`;
  if (s === 'c_') s = 'column';
  let out = s;
  for (let i = 2; taken.has(out); i++) out = `${s}_${i}`;
  taken.add(out);
  return out;
};

const TYPE: Readonly<Record<string, FieldType>> = {
  identifier: 'identifier',
  date: 'date',
  decimal: 'money',
  integer: 'number',
  percent: 'percent',
  code: 'text',
  text: 'text',
  mixed: 'text',
  empty: 'text',
};

/** A dataset's schema: one table, a column per header (named by it, typed by its values); the key and amount required. */
export function schemaOf(
  d: Dataset,
  idPrefix: string,
  roles: { readonly key?: string; readonly amount?: string; readonly party?: string } = {},
): { schema: DocumentSchema; columnOf: Readonly<Record<string, string>> } {
  const taken = new Set<string>();
  const columnOf: Record<string, string> = {};
  const columns = d.profile.columns.map((c) => {
    const name = slug(c.header, taken);
    columnOf[c.key] = name;
    const isAmount = c.key === roles.amount;
    const type: FieldType = isAmount ? 'money' : c.key === roles.key ? 'identifier' : (TYPE[c.dominant] ?? 'text');
    return { name, type, label: c.header, aliases: [c.header], ...(c.key === roles.key || isAmount ? { required: true } : {}) };
  });
  const idTail = slug(d.label, new Set()).slice(0, 40);
  return {
    schema: {
      id: `${idPrefix}.${idTail}`,
      version: 1,
      label: d.label,
      description: `Built by XO from ${d.documents.length} document${d.documents.length === 1 ? '' : 's'} with the same layout (${d.profile.columns.length} columns). Each column is named by its own header and typed by its values.`,
      fields: [],
      tables: [{ name: 'rows', label: 'Rows', minRows: 1, columns }],
      checks: [],
    },
    columnOf,
  };
}

/** A stable id for a constructed design: the same datasets and plan give the same id. */
export function constructionId(plan: ComparisonPlan): string {
  return createHash('sha256')
    .update(
      JSON.stringify([plan.reference.fingerprint.id, plan.reported.fingerprint.id, plan.key, plan.amount ?? null, plan.party ?? null]),
    )
    .digest('hex')
    .slice(0, 12);
}
