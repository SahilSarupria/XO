/**
 * ADR 0091 — the organisation model: what XO understands about a business, in terms every business shares.
 *
 * Every organisation, whatever it does, keeps lists of the things it deals with (entity types), each with columns that play a
 * small set of universal roles (who a row is, how to reach it, money, quantities, dates, states); it relates those things to each
 * other; it keeps documents that belong to them; some of the parties are its own people and some are outside it; things happen in
 * time. This module derives that model from the structure of the workspace's own lists and files, deterministically, and overlays
 * what the organisation has said about it (names, the words its people use, whose documents are whose), which the caller reads
 * from governed knowledge. The domain comes in with the data and the people: no word here names an industry or a business noun.
 *
 * What it never does: decide. Every element carries its basis (counts, columns, how it was told) and where it came from
 * (`derived` from structure, `guessed` by a model from headers, `learned` from an approved workflow, `confirmed` by a person). What
 * the structure cannot settle becomes a question, never a guess presented as fact.
 *
 * Privacy: the model holds structure and counts. The only data values it carries are a category column's state names and up to
 * three example file names per kind of document, for the people of the workspace to recognise them; `organisationBrief` (what a
 * model may see) carries neither.
 */
import { createHash } from 'node:crypto';
import { describesState } from '@xo/document-fields';
import type { Dataset } from './construct.js';
import {
  addressesIn,
  columnFacts,
  labelColumn,
  matchableColumns,
  matchFiles,
  numberIn,
  rankMatchColumns,
  recordsOf,
  singular,
  stripExt,
  tokens,
  wordsOfGoal,
  type ColumnFact,
  type PlanFile,
  type PlanMember,
} from './goal-plan.js';
import { dateOrderOf, dayNumber } from './ledger-construct.js';
import { contentSimilarity, kindsByContent, readContent, type ContentReading } from './content-kinds.js';
import { headerSays, type HeaderReading } from './header-words.js';
import { layoutSimilarity } from './layout.js';
import { keyOf as comparedKey } from './relate.js';

// ---------------------------------------------------------------------------------------------------------------------------
// The model

/** What a column is, in terms every business shares. */
export type AttributeRole =
  | 'identifier'
  | 'name'
  | 'email'
  | 'phone'
  | 'url'
  | 'money'
  | 'quantity'
  | 'percent'
  | 'date'
  | 'status'
  | 'category'
  | 'flag'
  | 'reference'
  | 'text';

export const ATTRIBUTE_ROLES: readonly AttributeRole[] = [
  'identifier',
  'name',
  'email',
  'phone',
  'url',
  'money',
  'quantity',
  'percent',
  'date',
  'status',
  'category',
  'flag',
  'reference',
  'text',
];

/** Where an element of the model, or its name, came from; later in this list is stronger. */
export type Provenance = 'derived' | 'guessed' | 'learned' | 'confirmed';
const STRENGTH: Readonly<Record<Provenance, number>> = { derived: 0, guessed: 1, learned: 2, confirmed: 3 };

export interface DateTiming {
  /** Rows whose date has passed (before the model's day). */
  readonly past: number;
  /** Rows whose date is today or within the next 30 days. */
  readonly next30: number;
  /** Rows whose date is more than 30 days away. */
  readonly later: number;
  /** `history`: dates things happened; `upcoming`: dates things are due; `spans`: both (often a due date some rows have passed). */
  readonly kind: 'history' | 'upcoming' | 'spans';
}

export interface OrgAttribute {
  readonly header: string;
  readonly role: AttributeRole;
  /** Share of rows with a value. */
  readonly filled: number;
  /** Share of filled values that differ. */
  readonly distinct: number;
  readonly timing?: DateTiming;
  /** A status, category or flag column's values and how many rows hold each (at most 12). */
  readonly states?: readonly { readonly value: string; readonly rows: number }[];
  /** A reference column: the thing it points at. */
  readonly refersTo?: { readonly entityTypeId: string; readonly header: string };
  /** Why XO reads the column so, in words. */
  readonly basis: string;
  /** K1: what the header alone says the column is, when it says something every business shares ("ID", "Qty", "Notes"). */
  readonly headerSays?: AttributeRole;
}

export interface OrgEntityType {
  /** `et_` and the layout fingerprint's digest: stable while the list keeps its columns. */
  readonly id: string;
  readonly name: string;
  readonly nameFrom: Provenance;
  /** Whether the name came only from a file or sheet name that says nothing ("Book1", "Sheet1"). */
  readonly nameUninformative: boolean;
  /** Other words the organisation uses for these things, with where each came from. */
  readonly aliases: readonly { readonly word: string; readonly from: Provenance }[];
  readonly datasetId: string;
  /** The list's header keys (its layout), so a confirmation is found again when a column is added or dropped. */
  readonly layout: readonly string[];
  readonly documents: readonly { readonly sourceId: string; readonly filename: string; readonly records: number }[];
  readonly records: number;
  /** The column that tells one record from another, when one does. */
  readonly key?: string;
  /** K3: a person named the key (otherwise it is the column XO found filled and different on every row). */
  readonly keyFrom?: 'confirmed';
  /** K3: a person said no single column tells these rows apart (so XO does not ask again). */
  readonly noKey?: true;
  /** K3: other lists a person said hold the same things. */
  readonly sameAs?: readonly string[];
  /** The column people name a record by. */
  readonly label?: string;
  readonly contact?: { readonly email?: string; readonly phone?: string };
  readonly attributes: readonly OrgAttribute[];
  /** Whether the records are the organisation's own people, parties outside it, or both; told by their email addresses. */
  readonly party: 'internal' | 'external' | 'mixed' | 'unknown';
  readonly partyBasis: string;
  /** How often records are added, from a date column that records when things happened. */
  readonly activity?: { readonly column: string; readonly perMonth: number; readonly months: number };
  /** True when a person confirmed what these records are. */
  readonly confirmed: boolean;
}

export interface OrgRelationship {
  readonly id: string;
  /** The side whose column points (many rows may point at one). */
  readonly from: { readonly entityTypeId: string; readonly header: string };
  readonly to: { readonly entityTypeId: string; readonly header: string };
  readonly cardinality: 'many-to-one' | 'one-to-one' | 'many-to-many';
  /** Distinct values the two columns share. */
  readonly shared: number;
  /** Shared over the smaller side's distinct values. */
  readonly overlap: number;
  readonly status: 'observed' | 'confirmed' | 'rejected';
}

export interface OrgDocumentKind {
  /** `dk_` and the digest of its signature: stable while files keep arriving named and filed the same way. */
  readonly id: string;
  readonly name: string;
  readonly nameFrom: Provenance;
  readonly aliases: readonly { readonly word: string; readonly from: Provenance }[];
  /**
   * How its files are told apart: the folder they are in, words their names share, their types; K1: or the words of the form they
   * share (`content`), for files their names and folders do not tell apart.
   */
  readonly signature: {
    readonly folder?: string;
    readonly words: readonly string[];
    readonly extensions: readonly string[];
    readonly content?: readonly string[];
  };
  /** K1: what tells its files apart from the others: their folder, the words of their names, what they say, or only their type. */
  readonly toldBy: 'folder' | 'file-names' | 'content' | 'file-type';
  readonly files: number;
  readonly sourceIds: readonly string[];
  /** Up to three file names, for people of the workspace to recognise the kind (never shown to a model). */
  readonly examples: readonly string[];
  readonly arrival?: { readonly first: string; readonly last: string; readonly perMonth: number };
  /** Whose documents they are: the records each file names, by which columns, and how many records have one. */
  readonly belongsTo?: {
    readonly entityTypeId: string;
    readonly columns: readonly string[];
    readonly recordsWithFile: number;
    readonly records: number;
    readonly filesPlaced: number;
    readonly perRecord: 'one' | 'several';
    readonly from: Provenance;
  };
  /** A person said these files belong to no one in particular. */
  readonly shared?: boolean;
}

export type QuestionKind = 'name-things' | 'confirm-guess' | 'whose-documents' | 'confirm-owner' | 'no-key' | 'same-things';

export interface OrgQuestion {
  readonly id: string;
  readonly kind: QuestionKind;
  readonly about: { readonly entityTypeId?: string; readonly documentKindId?: string; readonly otherEntityTypeId?: string };
  /** The question, in words a person answers. */
  readonly question: string;
  /** Why it is asked. */
  readonly why: string;
  /** Answers XO can offer (entity type names, a guessed name). */
  readonly suggestions: readonly string[];
  /** Higher first: how much of the organisation the answer would settle. */
  readonly weight: number;
}

export interface VocabularyEntry {
  readonly word: string;
  readonly refersTo: { readonly kind: 'entity-type' | 'document-kind'; readonly id: string };
  readonly from: Provenance;
}

export interface OrganisationModel {
  readonly version: 'xo.organisation.v1';
  readonly asOf: string;
  readonly entityTypes: readonly OrgEntityType[];
  readonly relationships: readonly OrgRelationship[];
  readonly documentKinds: readonly OrgDocumentKind[];
  /** The organisation's own people: how many, and the email domains that are theirs. */
  /** `domainsInferred` (K18): no member has an address, so the domains were read from where the organisation lists its own people. */
  readonly people: { readonly members: number; readonly domains: readonly string[]; readonly domainsInferred?: boolean };
  /** Every word that names something in the model, strongest first. */
  readonly vocabulary: readonly VocabularyEntry[];
  readonly questions: readonly OrgQuestion[];
  /** How much of the workspace the model accounts for. */
  readonly coverage: {
    readonly lists: number;
    readonly listsNamed: number;
    readonly files: number;
    readonly filesInKinds: number;
    readonly filesWithOwner: number;
  };
  /** Over the model's content (not `asOf`): the same workspace and knowledge give the same digest. */
  readonly digest: string;
}

// ---------------------------------------------------------------------------------------------------------------------------
// What the organisation has said (read from governed knowledge by the caller)

export interface EntityTypeKnowledge {
  /** The layout the statement was made about (header keys); matched again by similarity. */
  readonly layout: readonly string[];
  readonly name?: string;
  readonly aliases?: readonly string[];
  readonly from: Exclude<Provenance, 'derived'>;
}

export interface DocumentKindKnowledge {
  readonly documentKindId: string;
  readonly name?: string;
  readonly aliases?: readonly string[];
  /** Whose they are: the layout of the list they belong to and the columns that name a record in a file's name. */
  readonly owner?: { readonly layout: readonly string[]; readonly columns: readonly string[] };
  /** They belong to no one in particular (shared documents). */
  readonly shared?: boolean;
  /** K1: the words of the form, for a kind told by content: found again by them when its documents change the signature a little. */
  readonly content?: readonly string[];
  readonly from: Exclude<Provenance, 'derived'>;
}

export interface RelationshipKnowledge {
  readonly relationshipId: string;
  readonly status: 'confirmed' | 'rejected';
}

/** A word the organisation uses, and what it means; `learned` when an approved workflow read it so. */
export interface TermKnowledge {
  readonly word: string;
  readonly refersTo:
    | { readonly kind: 'entity-type'; readonly layout: readonly string[] }
    | { readonly kind: 'document-kind'; readonly id: string; readonly content?: readonly string[] };
  readonly from: 'learned' | 'confirmed';
}

/** K3: the column that tells one row of a list from another, as a person said (null: no single column does). */
export interface KeyKnowledge {
  readonly layout: readonly string[];
  readonly column: string | null;
}

/** K3: whether two lists hold the same things, as a person said. */
export interface SameThingsKnowledge {
  readonly layouts: readonly [readonly string[], readonly string[]];
  readonly same: boolean;
}

export interface OrganisationKnowledge {
  readonly entityTypes?: readonly EntityTypeKnowledge[];
  readonly documentKinds?: readonly DocumentKindKnowledge[];
  readonly relationships?: readonly RelationshipKnowledge[];
  readonly terms?: readonly TermKnowledge[];
  readonly keys?: readonly KeyKnowledge[];
  readonly sameThings?: readonly SameThingsKnowledge[];
}

export interface OrganisationInput {
  readonly datasets: readonly Dataset[];
  readonly files: readonly PlanFile[];
  readonly members?: readonly PlanMember[];
  /** The day the model is about (ISO date): dates are read as past or upcoming from it. */
  readonly asOf: string;
  readonly knowledge?: OrganisationKnowledge;
  /** Similarity at which a statement about a layout still applies to a list (default 0.8, as for remembered layouts). */
  readonly layoutThreshold?: number;
  /**
   * K1: a file's text where it can be had without recognising an image (a text layer, or a scan already read): kinds of document are
   * told by it when names and folders do not tell them. Without it, kinds come from names and folders only.
   */
  readonly textOf?: (sourceId: string) => Promise<string | undefined>;
  /** K1, for measuring only: read as XO read before K1 (roles from values, kinds from names and folders), to compare against. */
  readonly structureOnly?: true;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Helpers

const LIST_FILE = /\.(?:xlsx|xlsb|xls|csv|json)$/i;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Words that, alone, say nothing about what a list holds. */
const BLAND = new Set(
  'book sheet table data export list file files download downloads untitled copy new final report records record workbook document documents tmp temp test sample output input master main spreadsheet sheets'.split(
    ' ',
  ),
);

/** Whether a name says nothing about what the rows are: "Book1", "Sheet 2", "export (3)", "Table with Name", a date. */
export function isUninformativeName(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (n === '' || /^table with\b/.test(n)) return true;
  const words = tokens(n).filter((w) => !/^\d+$/.test(w));
  if (words.length === 0) return true;
  return words.every((w) => BLAND.has(w.replace(/\d+$/, '')) || /^\d/.test(w) || w.length <= 2);
}

const PHONE = /^\+?[\d\s().-]{7,22}$/;
const URL = /^(?:https?:\/\/|www\.)\S+$/i;
const CURRENCY = /^\s*(?:[$€£¥₹]|rs\.?|inr|usd|eur|gbp|aud|cad|sgd|aed)\s*\d|\d\s*(?:[$€£¥₹]|inr|usd|eur|gbp)\s*$/i;
const FLAG_VALUES = new Set(['yes', 'no', 'y', 'n', 'true', 'false', '1', '0', 'x', 'done', 'pending', 'active', 'inactive', 'on', 'off']);
const PUBLIC_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.co.uk',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'rediffmail.com',
  'gmx.com',
  'zoho.com',
]);

const filledValues = (d: Dataset, f: ColumnFact): string[] =>
  (d.values[f.key] ?? []).map((v) => v.value.trim()).filter((v) => v !== '' && !/^(?:-|—|n\/?a|nil|none)$/i.test(v));

function distinctCounts(vals: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of vals) {
    const k = v.toLowerCase();
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function timingOf(vals: readonly string[], asOf: string): DateTiming | undefined {
  const order = dateOrderOf(vals).order;
  const today = dayNumber(asOf, 'YMD');
  if (today === undefined) return undefined;
  let past = 0;
  let next30 = 0;
  let later = 0;
  for (const v of vals) {
    const d = dayNumber(v, order);
    if (d === undefined) continue;
    if (d < today) past++;
    else if (d - today <= 30) next30++;
    else later++;
  }
  const n = past + next30 + later;
  if (n === 0) return undefined;
  const kind = past / n >= 0.9 ? 'history' : (next30 + later) / n >= 0.9 ? 'upcoming' : 'spans';
  return { past, next30, later, kind };
}

interface Classified {
  readonly attribute: OrgAttribute;
  readonly fact: ColumnFact;
  readonly values: readonly string[];
}

const ROLE_WORDS: Readonly<Record<AttributeRole, string>> = {
  identifier: 'a code',
  name: 'a name',
  email: 'an email address',
  phone: 'a phone number',
  url: 'a web address',
  money: 'an amount of money',
  quantity: 'a quantity',
  percent: 'a percentage',
  date: 'a date',
  status: 'a state',
  category: 'a category',
  flag: 'a yes or no',
  reference: 'a reference',
  text: 'free text',
};
/** Roles a header and the values may name differently and still agree. */
const AGREES: Partial<Record<AttributeRole, readonly AttributeRole[]>> = {
  identifier: ['reference'],
  status: ['category', 'flag'],
  category: ['status', 'name'],
  flag: ['status', 'category'],
  money: ['quantity'],
  quantity: ['money'],
  name: ['text'],
  text: ['name'],
};
const DOMAIN_LIKE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?$/i;

/** What XO read from a header before K1, kept only to measure K1 against: phone numbers, money and states, nothing else. */
function headerBeforeK1(header: string): HeaderReading | undefined {
  if (/\b(?:phone|mobile|cell|tel|telephone|whatsapp|contact\s+(?:no|number))\b/i.test(header)) return { role: 'phone', word: '' };
  if (
    /\b(?:amount|amt|price|cost|costs|total|fee|fees|balance|value|paid|due|revenue|salary|wage|wages|charge|charges|budget|spend|payment|payments|income|expense|expenses|outstanding|owed|net|gross|tax|refund|deposit|rent)\b/i.test(
      header,
    )
  )
    return { role: 'money', word: '' };
  if (/\b(?:status|state|stage|phase|progress|outcome|result)\b/i.test(header)) return { role: 'status', word: '' };
  return undefined;
}

/**
 * K1 — what a column is, from its values and its header together. The values' shapes decide what they can decide (addresses, dates,
 * phone numbers, percentages, a yes or no); the header settles what values alone cannot (whole numbers that are codes or quantities, a
 * few repeating words that are categories or free text, words that name each row). When the two disagree the values win, and the
 * basis says so.
 */
function classify(d: Dataset, f: ColumnFact, records: number, asOf: string, structureOnly = false): Classified {
  const vals = filledValues(d, f);
  const n = Math.max(1, vals.length);
  const share = (p: (v: string) => boolean) => vals.filter(p).length / n;
  const hs: HeaderReading | undefined = structureOnly ? headerBeforeK1(f.header) : headerSays(f.header);
  const said = hs?.role;
  const base = {
    header: f.header,
    filled: r2(f.filled),
    distinct: r2(f.distinct),
    ...(said !== undefined && !structureOnly ? { headerSays: said } : {}),
  };
  const out = (role: AttributeRole, basis: string, extra: Partial<OrgAttribute> = {}): Classified => {
    const disagrees = said !== undefined && said !== role && !(AGREES[said] ?? []).includes(role);
    const why = disagrees ? `${basis}; its header (“${f.header}”) suggests ${ROLE_WORDS[said]}, but its values do not` : basis;
    return { attribute: { ...base, role, basis: why, ...extra }, fact: f, values: vals };
  };
  const byHeader = `its header (“${f.header}”) says`;
  if (vals.length === 0)
    return out(said ?? 'text', said !== undefined ? `no values yet; ${byHeader} it is ${ROLE_WORDS[said]}` : 'no values yet');
  if (f.email >= 0.5) return out('email', `${Math.round(f.email * 100)}% of its values are email addresses`);
  if (said === 'email' && f.email >= 0.3)
    return out('email', `${Math.round(f.email * 100)}% of its values are email addresses and ${byHeader} it is one`);
  if (share((v) => URL.test(v)) >= 0.6) return out('url', 'its values are web addresses');
  if (said === 'url' && share((v) => URL.test(v) || DOMAIN_LIKE.test(v)) >= 0.6)
    return out('url', `its values are site names and ${byHeader} it is a web address`);
  if (f.date >= 0.6 || (said === 'date' && f.date >= 0.3)) {
    const timing = timingOf(vals, asOf);
    return out(
      'date',
      f.date >= 0.6
        ? `${Math.round(f.date * 100)}% of its values are dates`
        : `${Math.round(f.date * 100)}% of its values are dates and ${byHeader} it is one`,
      timing !== undefined ? { timing } : {},
    );
  }
  const phoneShaped = share((v) => PHONE.test(v) && v.replace(/\D/g, '').length >= 7 && /[\s()+.-]/.test(v));
  if (said === 'phone' && share((v) => v.replace(/\D/g, '').length >= 7) >= 0.6)
    return out('phone', 'its header says it is a phone number and its values are long runs of digits');
  if (phoneShaped >= 0.6) return out('phone', 'its values are written like phone numbers');
  if (f.dominant === 'percent') return out('percent', 'its values are percentages');
  const counts = distinctCounts(vals);
  const values = [...counts.keys()];
  const statesOf = () =>
    [...counts]
      .map(([value, rows]) => ({ value: vals.find((v) => v.toLowerCase() === value) ?? value, rows }))
      .sort((a, b) => b.rows - a.rows);
  if (counts.size <= 2 && values.every((v) => FLAG_VALUES.has(v)) && vals.length >= 2) {
    const states = [...counts].map(([value, rows]) => ({ value, rows })).sort((a, b) => b.rows - a.rows);
    return out('flag', 'it holds a yes or no', { states });
  }
  if (said === 'flag' && counts.size <= 3 && vals.length >= 2 && f.number < 0.6)
    return out('flag', `${counts.size} values and ${byHeader} it is a yes or no`, { states: statesOf() });
  if (f.number >= 0.6) {
    const money = share((v) => CURRENCY.test(v)) >= 0.2 || said === 'money';
    const integers = vals.every((v) => Number.isInteger(numberIn(v) ?? 0.5));
    if (said === 'percent' && vals.every((v) => (numberIn(v) ?? -1) >= 0 && (numberIn(v) ?? 101) <= 100))
      return out('percent', `its values are numbers from 0 to 100 and ${byHeader} they are percentages`);
    // a code keeps its leading zeros ("00417", "040"); an amount or a count never has them
    if (!money && !structureOnly && share((v) => /^0\d/.test(v.trim())) >= 0.2)
      return out('identifier', 'its values keep leading zeros, as codes do');
    if (!money && said === 'identifier' && integers)
      return out('identifier', `its values are whole numbers and ${byHeader} they are codes`);
    if (!money && said === 'quantity') return out('quantity', `its values are numbers and ${byHeader} it counts or measures`);
    // a run of unique whole numbers is a numbering, not a quantity
    if (!money && integers && f.distinct >= 0.95 && f.filled >= 0.9 && records >= 5)
      return out('identifier', 'every value is a different whole number');
    return money
      ? out('money', CURRENCY.test(vals[0] ?? '') ? 'its values carry a currency' : `its values are amounts and ${byHeader} it is money`)
      : out('quantity', 'its values are numbers');
  }
  // free text whose few values happen to repeat ("ok", "call back") is still free text when its header says so
  const repeats = counts.size <= 12 && counts.size < vals.length && vals.length >= Math.max(4, counts.size * 2);
  if (repeats && said === 'text') return out('text', `${byHeader} it is free text, though a few of its values repeat`);
  // a column whose few values repeat across many rows sorts the rows: a status or a category
  if (repeats && f.dominant !== 'identifier') {
    const states = statesOf();
    return said === 'status'
      ? out('status', `${counts.size} values repeat across the rows and ${byHeader} it is a state`, { states })
      : said === 'category'
        ? out('category', `${counts.size} values repeat across the rows and ${byHeader} it sorts them`, { states })
        : out('category', `${counts.size} values repeat across the rows`, { states });
  }
  if ((f.dominant === 'identifier' || f.dominant === 'code') && f.distinct >= 0.5) return out('identifier', 'its values are codes');
  if (said === 'identifier' && f.distinct >= 0.9 && vals.every((v) => !/\s/.test(v)))
    return out('identifier', `its values differ on every row and ${byHeader} they are codes`);
  if (said === 'name' && f.distinct >= 0.5) return out('name', `its values are words and ${byHeader} they name each row`);
  return out('text', 'its values are words');
}

/** The column that tells records apart: unique and filled, codes before numbers before words, an address last. */
function keyOf(cs: readonly Classified[], records: number): Classified | undefined {
  if (records < 2) return undefined;
  const rank = (c: Classified) =>
    c.attribute.role === 'identifier'
      ? 3
      : c.attribute.role === 'email'
        ? 1
        : c.attribute.role === 'name' || c.attribute.role === 'text'
          ? 0.5
          : 0;
  return [...cs]
    .filter((c) => c.fact.distinct >= 0.98 && c.fact.filled >= 0.95 && rank(c) > 0)
    .filter((c) => c.attribute.role !== 'text' || /\d/.test(c.values.join('')))
    .sort((a, b) => rank(b) - rank(a) || b.fact.distinct - a.fact.distinct)[0];
}

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1).toLowerCase();
}

/** K18: words that name the organisation's own people, in a list's name or an address column's header. */
const STAFF_WORDS =
  /\b(?:staff|employees?|team(?:\s+members?)?|colleagues?|agents?|owners?|assigned(?:\s+to)?|assignees?|handled\s+by|handlers?|account\s+managers?|relationship\s+managers?|managers?|sales\s*(?:person|people|reps?)|reps?|advisers?|advisors?|executives?|prepared\s+by|approved\s+by|reviewers?|users?|our\s+contact|internal|people|personnel|workforce|hr)\b/i;
/** K18: words that name parties outside the organisation. */
const OUTSIDE_WORDS =
  /\b(?:customers?|clients?|suppliers?|vendors?|leads?|prospects?|contacts?|partners?|buyers?|sellers?|counterpart(?:y|ies)|accounts?|companies|firms?|subscribers?|applicants?|candidates?|visitors?|guests?|enquir(?:y|ies)|inquir(?:y|ies))\b/i;

/**
 * K18: the organisation's own email domains when no member has an address: a domain (not a public mail service) used by the
 * columns or lists that name its own people ("Account manager", "Staff"), or spread across several lists with several different
 * people, and seldom in lists that name parties outside it.
 */
export function inferOwnDomains(
  columns: readonly { readonly list: string; readonly header: string; readonly addresses: readonly string[] }[],
): { domains: Set<string>; basis: string } {
  const score = new Map<string, number>();
  const lists = new Map<string, Set<string>>();
  const people = new Map<string, Set<string>>();
  const outside = new Map<string, number>();
  const total = new Map<string, number>();
  for (const c of columns) {
    const staff = STAFF_WORDS.test(c.header) || (STAFF_WORDS.test(c.list) && !OUTSIDE_WORDS.test(c.header));
    const out = !staff && (OUTSIDE_WORDS.test(c.header) || OUTSIDE_WORDS.test(c.list));
    for (const a of c.addresses) {
      const d = domainOf(a);
      if (d === '' || PUBLIC_MAIL.has(d)) continue;
      total.set(d, (total.get(d) ?? 0) + 1);
      if (staff) score.set(d, (score.get(d) ?? 0) + 2);
      if (out) outside.set(d, (outside.get(d) ?? 0) + 1);
      lists.set(d, (lists.get(d) ?? new Set()).add(c.list));
      people.set(d, (people.get(d) ?? new Set()).add(a.toLowerCase()));
    }
  }
  const domains = new Set<string>();
  for (const [d, n] of total) {
    const s = (score.get(d) ?? 0) + ((lists.get(d)?.size ?? 0) >= 2 && (people.get(d)?.size ?? 0) >= 3 ? 2 : 0);
    // a domain mostly met where outside parties are listed is theirs, however often it appears
    if (s >= 2 && (outside.get(d) ?? 0) / n < 0.5) domains.add(d);
  }
  // one organisation seldom has more than a few domains: keep the three met most
  const kept = new Set([...domains].sort((a, b) => (total.get(b) ?? 0) - (total.get(a) ?? 0)).slice(0, 3));
  return {
    domains: kept,
    basis:
      kept.size === 0
        ? ''
        : `the organisation’s own domain is taken to be ${[...kept].join(', ')}: it is where its own people are listed (no member has an address)`,
  };
}

function partyOf(
  addresses: readonly string[],
  internal: ReadonlySet<string>,
  names: { readonly list: string; readonly header?: string } = { list: '' },
  inferred = '',
): { party: OrgEntityType['party']; basis: string } {
  // K18: with no address to tell by, what the list (or its address column) is called
  const byName = (): { party: OrgEntityType['party']; basis: string } | undefined => {
    const text = `${names.list} ${names.header ?? ''}`;
    const staff = STAFF_WORDS.test(text);
    const out = OUTSIDE_WORDS.test(text);
    if (staff && !out) return { party: 'internal', basis: `the list is named for the organisation’s own people (“${names.list}”)` };
    if (out && !staff) return { party: 'external', basis: `the list is named for parties outside the organisation (“${names.list}”)` };
    return undefined;
  };
  if (addresses.length === 0) return byName() ?? { party: 'unknown', basis: 'no email addresses to tell by' };
  const own = [...addresses].filter((a) => !PUBLIC_MAIL.has(domainOf(a)));
  if (internal.size === 0) {
    // everyone at a public mail service: individuals, not the organisation's staff
    if (own.length === 0 && addresses.length >= 2)
      return { party: 'external', basis: `all ${addresses.length} addresses are at public mail services, as private individuals’ are` };
    return byName() ?? { party: 'unknown', basis: 'the workspace’s own email domain is not known yet (no members with an address)' };
  }
  const ours = addresses.filter((a) => internal.has(domainOf(a))).length;
  const s = ours / addresses.length;
  const why = inferred !== '' ? ` (${inferred})` : '';
  if (s >= 0.8) return { party: 'internal', basis: `${ours} of ${addresses.length} addresses are at the organisation’s own domain${why}` };
  if (s <= 0.2)
    return {
      party: 'external',
      basis: `${addresses.length - ours} of ${addresses.length} addresses are outside the organisation’s domain${why}`,
    };
  return { party: 'mixed', basis: `${ours} of ${addresses.length} addresses are at the organisation’s own domain${why}` };
}

function activityOf(c: Classified | undefined, records: number): OrgEntityType['activity'] {
  if (c?.attribute.timing === undefined || c.attribute.timing.kind !== 'history') return undefined;
  const order = dateOrderOf(c.values).order;
  const days = c.values.map((v) => dayNumber(v, order)).filter((x): x is number => x !== undefined);
  if (days.length < 2) return undefined;
  const span = Math.max(...days) - Math.min(...days);
  const months = Math.max(1, Math.round(span / 30.4));
  return { column: c.attribute.header, perMonth: r2(records / months), months };
}

const wordList = (s: string): string[] => [...new Set(wordsOfGoal(s))];

function mergeAliases(
  base: readonly { word: string; from: Provenance }[],
  more: readonly string[],
  from: Provenance,
): { word: string; from: Provenance }[] {
  const out = new Map(base.map((a) => [a.word, a]));
  for (const m of more) {
    const word = m.trim().toLowerCase();
    if (word === '' || word.length > 60) continue;
    const had = out.get(word);
    if (had === undefined || STRENGTH[from] > STRENGTH[had.from]) out.set(word, { word, from });
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------------------------------------------------------
// Kinds of documents

interface FileWords {
  readonly file: PlanFile;
  readonly top?: string;
  readonly words: readonly string[];
}

const fileWords = (f: PlanFile): FileWords => {
  const top = (f.folder ?? '').split('/').filter((x) => x !== '')[0];
  const words = tokens(stripExt(f.name).replace(/([a-z])([A-Z])/g, '$1 $2'))
    .filter((w) => w.length >= 3 && !/\d/.test(w))
    .map(singular);
  return { file: f, ...(top !== undefined ? { top } : {}), words: [...new Set(words)] };
};

/**
 * Files clustered into kinds by how they are filed and named. A top folder is a kind when it holds several files and there are
 * fewer folders than files a third over (folders named per record are owners, not kinds). Within it (or among unfiled files),
 * the words three or more files share, and that not every file shares, tell kinds apart; what is left is grouped by file type.
 */
interface FileGroup {
  readonly signature: OrgDocumentKind['signature'];
  readonly files: PlanFile[];
  readonly toldBy: OrgDocumentKind['toldBy'];
  /** K1, a kind told by content: the heading or label its documents carry. */
  readonly title?: string;
  /** K1: the id of the kind whose files this took over (so what was said about it still applies). */
  readonly succeeds?: string;
  /** K1: what is left of a kind some of whose files went to kinds told by content. */
  readonly remainder?: true;
}

/**
 * K1: kinds told by content ask about their files no more often than those files were asked about before they were told apart: one
 * question for each kind they came from that held three or more files. The largest kinds are asked first; the next is asked once one
 * is answered.
 */
interface ContentSplit {
  readonly groups: FileGroup[];
  readonly budget: number;
}

/** K1: words in file and folder names that say only how a file was made or kept ("scan", "IMG", "WhatsApp Image", "Documents"). */
const BLAND_FILE = new Set(
  'scan scanned scans img image images photo photos pic pics picture pictures doc docs document documents file files page pages copy screenshot screen shot whatsapp dsc pxl cam camscanner untitled attachment attachments upload uploads uploaded download downloads export exported print printout new misc miscellaneous other others inbox desktop folder general received sent mobile phone camera'.split(
    ' ',
  ),
);
const blandWords = (ws: readonly string[]) => ws.every((w) => BLAND_FILE.has(w) || BLAND.has(w) || w.length <= 2);
/** Whether a group's files are told apart only by their type, or by names and folders that say nothing (K1: what they say may). */
const untold = (g: FileGroup): boolean =>
  g.toldBy === 'file-type' ||
  (g.toldBy === 'folder' && (isUninformativeName(g.signature.folder!) || blandWords(tokens(g.signature.folder!)))) ||
  (g.toldBy === 'file-names' && blandWords(g.signature.words));

function documentKindsOf(files: readonly PlanFile[]): FileGroup[] {
  const views = files.map(fileWords);
  const tops = new Map<string, number>();
  for (const v of views) if (v.top !== undefined) tops.set(v.top, (tops.get(v.top) ?? 0) + 1);
  const topIsKind = (t: string | undefined) => t !== undefined && (tops.get(t) ?? 0) >= 3 && tops.size <= Math.max(1, views.length / 3);
  const groups = new Map<string, { signature: OrgDocumentKind['signature']; files: PlanFile[] }>();
  const byFolder = new Map<string, FileWords[]>();
  for (const v of views) {
    const k = topIsKind(v.top) ? v.top! : '';
    byFolder.set(k, [...(byFolder.get(k) ?? []), v]);
  }
  for (const [folder, vs] of byFolder) {
    const df = new Map<string, number>();
    for (const v of vs) for (const w of v.words) df.set(w, (df.get(w) ?? 0) + 1);
    // words that mark a kind: shared by at least three files (or a third of a small folder), not by every file of a folder (that
    // is the folder's own word), and not a word that names one record
    const min = Math.max(3, Math.ceil(vs.length * 0.1));
    const marking = new Set([...df].filter(([, k]) => k >= min && (folder === '' || k < vs.length)).map(([w]) => w));
    const folderWords = folder !== '' ? new Set(vs.flatMap((v) => v.words).filter((w) => df.get(w) === vs.length)) : new Set<string>();
    for (const v of vs) {
      const own = v.words.filter((w) => marking.has(w)).sort((a, b) => (df.get(b) ?? 0) - (df.get(a) ?? 0) || a.localeCompare(b));
      const words = folder !== '' ? [] : own.slice(0, 2).sort();
      const ext = v.file.extension.toLowerCase();
      const key = JSON.stringify([folder, words, folder !== '' ? '' : ext]);
      const g = groups.get(key) ?? {
        signature: {
          ...(folder !== '' ? { folder } : {}),
          words: folder !== '' ? [...folderWords].slice(0, 3) : words,
          extensions: [],
        },
        files: [],
      };
      g.files.push(v.file);
      groups.set(key, g);
    }
  }
  // a kind of one or two files that only its type tells is folded into the other files of that type
  const out: { signature: OrgDocumentKind['signature']; files: PlanFile[] }[] = [];
  const loose = new Map<string, PlanFile[]>();
  for (const g of groups.values()) {
    if (g.signature.folder === undefined && g.signature.words.length > 0 && g.files.length < 3) {
      for (const f of g.files) loose.set(f.extension.toLowerCase(), [...(loose.get(f.extension.toLowerCase()) ?? []), f]);
      continue;
    }
    out.push(g);
  }
  for (const [ext, fs] of loose) {
    const same = out.find(
      (g) => g.signature.folder === undefined && g.signature.words.length === 0 && g.files[0]?.extension.toLowerCase() === ext,
    );
    if (same !== undefined) same.files.push(...fs);
    else out.push({ signature: { words: [], extensions: [] }, files: fs });
  }
  return out.map((g) => ({
    signature: { ...g.signature, extensions: [...new Set(g.files.map((f) => f.extension.toLowerCase()))].sort() },
    files: g.files,
    toldBy: g.signature.folder !== undefined ? 'folder' : g.signature.words.length > 0 ? 'file-names' : 'file-type',
  }));
}

/**
 * K1 — the files names and folders do not tell apart, told apart by what they say. Their text (where it is had without recognising an
 * image) is read for the form it is written on; documents on one form become a kind of their own, named by the heading they carry.
 * Files that fit no such kind stay where their names put them. A kind whose every file went to kinds told by content is succeeded
 * by the largest of them, so what was said about it still applies.
 */
async function withContentKinds(
  groups: readonly FileGroup[],
  textOf: (sourceId: string) => Promise<string | undefined>,
): Promise<ContentSplit> {
  const pool = groups
    .filter(untold)
    .flatMap((g) => g.files)
    .sort((a, b) => (b.receivedAt ?? '').localeCompare(a.receivedAt ?? '') || a.sourceId.localeCompare(b.sourceId))
    .slice(0, ORGANISATION_LIMITS.filesForContent);
  if (pool.length < 3) return { groups: [...groups], budget: 0 };
  const readings: ContentReading[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < pool.length) {
      const f = pool[next++]!;
      const text = await textOf(f.sourceId).catch(() => undefined);
      const r = text !== undefined ? readContent(f.sourceId, text) : undefined;
      if (r !== undefined) readings.push(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, pool.length) }, worker));
  const found = kindsByContent(readings);
  if (found.length === 0) return { groups: [...groups], budget: 0 };
  const kindOf = new Map<string, number>();
  for (const [i, k] of found.entries()) for (const id of k.sourceIds) kindOf.set(id, i);
  const byId = new Map(pool.map((f) => [f.sourceId, f]));
  const out: FileGroup[] = [];
  const vanished: { id: string; files: readonly PlanFile[] }[] = [];
  let budget = 0;
  for (const g of groups) {
    const left = g.files.filter((f) => !kindOf.has(f.sourceId));
    if (left.length < g.files.length && g.files.length >= 3) budget++;
    if (left.length === g.files.length) out.push(g);
    else if (left.length > 0)
      out.push({
        ...g,
        files: left,
        signature: { ...g.signature, extensions: [...new Set(left.map((f) => f.extension.toLowerCase()))].sort() },
        remainder: true,
      });
    else vanished.push({ id: documentKindId(g.signature), files: g.files });
  }
  const made = found.map((k) => {
    const files = k.sourceIds.map((id) => byId.get(id)!);
    return {
      signature: { words: [], extensions: [...new Set(files.map((f) => f.extension.toLowerCase()))].sort(), content: k.content },
      files,
      toldBy: 'content' as const,
      ...(k.title !== undefined ? { title: k.title } : k.label !== undefined ? { title: `Documents with “${k.label}”` } : {}),
    };
  });
  // the kind a vanished kind's files mostly went to carries on what was said about it
  const successors = new Map<number, string>();
  for (const v of vanished) {
    const n = new Map<number, number>();
    for (const f of v.files) n.set(kindOf.get(f.sourceId)!, (n.get(kindOf.get(f.sourceId)!) ?? 0) + 1);
    const [best, count] = [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;
    if (count * 2 >= v.files.length && !successors.has(best)) successors.set(best, v.id);
  }
  return { groups: [...out, ...made.map((m, i) => (successors.has(i) ? { ...m, succeeds: successors.get(i)! } : m))], budget };
}

const documentKindId = (s: OrgDocumentKind['signature']) =>
  s.content !== undefined
    ? `dk_${sha(JSON.stringify(['content', [...s.content].sort()])).slice(0, 16)}`
    : `dk_${sha(JSON.stringify([s.folder ?? '', [...s.words].sort(), s.folder !== undefined ? [] : [...s.extensions].sort()])).slice(0, 16)}`;

const kindName = (s: OrgDocumentKind['signature']): string => {
  if (s.content !== undefined)
    return `Documents about ${s.content
      .slice(0, 2)
      .map((w) => `“${w}”`)
      .join(' and ')}`;
  if (s.folder !== undefined) return s.folder;
  if (s.words.length > 0) return s.words.join(' ');
  const t = s.extensions.map((e) => e.replace(/^\./, '').toUpperCase()).join(', ');
  return t === '' ? 'Other files' : `Other ${t} files`;
};

function arrivalOf(files: readonly PlanFile[]): OrgDocumentKind['arrival'] {
  const at = files
    .map((f) => f.receivedAt)
    .filter((x): x is string => x !== undefined)
    .sort();
  if (at.length === 0) return undefined;
  const first = at[0]!.slice(0, 10);
  const last = at[at.length - 1]!.slice(0, 10);
  const months = Math.max(1, Math.round((Date.parse(last) - Date.parse(first)) / (86_400_000 * 30.4)));
  return { first, last, perMonth: r2(at.length / months) };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Deriving the model

/**
 * K17: bounds that only keep a pathological workspace from exhausting memory; a real business stays far inside them. Lists, the
 * records owners are measured on and the files of a kind are all read in full up to them. K1: of the files their names and folders do
 * not tell apart, the latest 1,000 are read for what they say.
 */
export const ORGANISATION_LIMITS = { lists: 500, recordsForOwners: 200_000, filesForOwners: 200_000, filesForContent: 1_000 } as const;
const MAX_ENTITY_TYPES = ORGANISATION_LIMITS.lists;
const MAX_FILES_FOR_OWNERS = ORGANISATION_LIMITS.filesForOwners;
const MAX_RECORDS_FOR_OWNERS = ORGANISATION_LIMITS.recordsForOwners;

/** The organisation model of a workspace: derived from its lists and files, with what the organisation has said laid over it. */
export async function deriveOrganisation(input: OrganisationInput): Promise<OrganisationModel> {
  const threshold = input.layoutThreshold ?? 0.8;
  const knowledge = input.knowledge ?? {};
  const memberDomains = new Set((input.members ?? []).map((m) => domainOf(m.email)).filter((d) => d !== '' && !PUBLIC_MAIL.has(d)));
  let internal: ReadonlySet<string> = memberDomains;
  let inferredBasis = '';
  // K18: the parties are told apart after every list is read, so the organisation's own domain can be inferred from them all
  const parties: { index: number; addresses: readonly string[]; list: string; header?: string }[] = [];
  const said = (layout: readonly string[]) =>
    (knowledge.entityTypes ?? [])
      .map((k) => ({ k, s: layoutSimilarity(k.layout, layout) }))
      .filter((x) => x.s >= threshold)
      .sort((a, b) => STRENGTH[b.k.from] - STRENGTH[a.k.from] || b.s - a.s)
      .map((x) => x.k);

  // --- things it keeps
  const classified = new Map<string, Classified[]>();
  const entityTypes: OrgEntityType[] = [];
  for (const d of input.datasets.slice(0, MAX_ENTITY_TYPES)) {
    const facts = columnFacts(d);
    const records = recordsOf(d).length;
    const cs = facts.map((f) => classify(d, f, records, input.asOf, input.structureOnly === true));
    const labelHeader = labelColumn(facts);
    const named = cs.map((c) =>
      c.attribute.header === labelHeader && (c.attribute.role === 'text' || c.attribute.role === 'category') && c.fact.distinct >= 0.3
        ? { ...c, attribute: { ...c.attribute, role: 'name' as const, basis: 'it is the column records are named by' } }
        : c,
    );
    classified.set(d.id, named);
    const found = keyOf(named, records);
    // K3: what a person said tells the rows apart comes before what XO found; "no single column" leaves none
    const keySaid = (knowledge.keys ?? [])
      .map((k) => ({ k, s: layoutSimilarity(k.layout, d.fingerprint.keys) }))
      .filter((x) => x.s >= threshold)
      .sort((a, b) => b.s - a.s)[0]?.k;
    const keyNamed =
      keySaid !== undefined && keySaid.column !== null ? named.find((c) => c.attribute.header === keySaid.column) : undefined;
    const key = keySaid === undefined ? found : keySaid.column === null ? undefined : (keyNamed ?? found);
    // the column records are named by; K1: otherwise the first whose header says it names them
    const label = (
      named.find((c) => c.attribute.role === 'name' && c.attribute.header === labelHeader) ?? named.find((c) => c.attribute.role === 'name')
    )?.attribute.header;
    const email = [...named]
      .filter((c) => c.attribute.role === 'email')
      .sort((a, b) => b.fact.email - a.fact.email || b.fact.filled - a.fact.filled)[0];
    const phone = named.find((c) => c.attribute.role === 'phone');
    const addresses = email !== undefined ? email.values.flatMap(addressesIn) : [];
    const { party, basis: partyBasis } = { party: 'unknown' as OrgEntityType['party'], basis: '' };
    parties.push({
      index: entityTypes.length,
      addresses,
      // what the list is called, with the column its records are named by ("Team member", "Client")
      list: `${d.label}${label !== undefined ? ` (${label})` : ''}`,
      ...(email !== undefined ? { header: email.attribute.header } : {}),
    });
    const history = named.find((c) => c.attribute.timing?.kind === 'history');
    const statements = said(d.fingerprint.keys);
    const strongestName = statements.find((k) => k.name !== undefined && k.name.trim() !== '');
    let aliases: { word: string; from: Provenance }[] = [];
    for (const k of [...statements].reverse()) aliases = mergeAliases(aliases, k.aliases ?? [], k.from);
    for (const t of knowledge.terms ?? [])
      if (t.refersTo.kind === 'entity-type' && layoutSimilarity(t.refersTo.layout, d.fingerprint.keys) >= threshold)
        aliases = mergeAliases(aliases, [t.word], t.from);
    const name = strongestName?.name?.trim() ?? d.label;
    entityTypes.push({
      id: `et_${d.fingerprint.id.replace(/^lay_/, '').slice(0, 16)}`,
      name,
      nameFrom: strongestName?.from ?? 'derived',
      nameUninformative: strongestName === undefined && isUninformativeName(d.label),
      aliases: aliases
        .filter((a) => a.word !== name.toLowerCase())
        .sort((a, b) => STRENGTH[b.from] - STRENGTH[a.from] || a.word.localeCompare(b.word)),
      datasetId: d.id,
      layout: [...d.fingerprint.keys],
      documents: d.documents.map((x) => ({ sourceId: x.sourceId, filename: x.filename, records: x.records })),
      records,
      ...(key !== undefined ? { key: key.attribute.header } : {}),
      ...(keyNamed !== undefined ? { keyFrom: 'confirmed' as const } : {}),
      ...(keySaid !== undefined && keySaid.column === null ? { noKey: true as const } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(email !== undefined || phone !== undefined
        ? {
            contact: {
              ...(email !== undefined ? { email: email.attribute.header } : {}),
              ...(phone !== undefined ? { phone: phone.attribute.header } : {}),
            },
          }
        : {}),
      attributes: named.map((c) => c.attribute),
      party,
      partyBasis,
      ...(activityOf(history, records) !== undefined ? { activity: activityOf(history, records)! } : {}),
      confirmed: statements.some((k) => k.from === 'confirmed'),
    });
  }
  // K18: with no member addresses, the organisation's own domain is inferred from every address column of every list
  if (internal.size === 0) {
    const columns = input.datasets.slice(0, MAX_ENTITY_TYPES).flatMap((d) =>
      (classified.get(d.id) ?? [])
        .filter((c) => c.attribute.role === 'email')
        .map((c) => {
          const label = (classified.get(d.id) ?? []).find((x) => x.attribute.role === 'name')?.attribute.header;
          return {
            list: `${d.label}${label !== undefined ? ` (${label})` : ''}`,
            header: c.attribute.header,
            addresses: c.values.flatMap(addressesIn),
          };
        }),
    );
    const inferred = inferOwnDomains(columns);
    internal = inferred.domains;
    inferredBasis = inferred.basis;
  }
  for (const p of parties) {
    const { party, basis } = partyOf(
      p.addresses,
      internal,
      { list: p.list, ...(p.header !== undefined ? { header: p.header } : {}) },
      inferredBasis,
    );
    entityTypes[p.index] = { ...entityTypes[p.index]!, party, partyBasis: basis };
  }

  // --- how things relate: a column of one list holding the values of another list's key
  const relationships: OrgRelationship[] = [];
  const said3 = new Map((knowledge.relationships ?? []).map((r) => [r.relationshipId, r.status]));
  const byId = new Map(input.datasets.map((d) => [d.id, d]));
  // K17: each column's compared values worked out once, not once per pair of lists (100 lists are 9,900 pairs)
  const keysMemo = new Map<string, ReadonlySet<string>>();
  const keysOfColumn = (d: Dataset, factKey: string): ReadonlySet<string> => {
    const k = `${d.id}\u0000${factKey}`;
    let set = keysMemo.get(k);
    if (set === undefined) {
      set = new Set((d.values[factKey] ?? []).map((v) => comparedKey(v.value)).filter((x) => x.length >= 2));
      keysMemo.set(k, set);
    }
    return set;
  };
  const distinctMemo = new Map<Classified, number>();
  const distinctOf = (c: Classified): number => {
    let n = distinctMemo.get(c);
    if (n === undefined) {
      n = new Set(c.values.map((v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')).filter((v) => v.length >= 2)).size;
      distinctMemo.set(c, n);
    }
    return n;
  };
  const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    let n = 0;
    for (const x of small) if (large.has(x)) n++;
    return n;
  };
  for (const to of entityTypes) {
    if (to.key === undefined) continue;
    const toD = byId.get(to.datasetId)!;
    const toKey = classified.get(to.datasetId)!.find((c) => c.attribute.header === to.key)!;
    const toKeys = keysOfColumn(toD, toKey.fact.key);
    for (const from of entityTypes) {
      if (from.id === to.id) continue;
      const fromD = byId.get(from.datasetId)!;
      let best: { c: Classified; shared: number; overlap: number } | undefined;
      for (const c of classified.get(from.datasetId)!) {
        if (!['identifier', 'name', 'text', 'category', 'email', 'quantity'].includes(c.attribute.role)) continue;
        if (c.attribute.role === 'quantity' && toKey.attribute.role !== 'identifier') continue;
        const matched = shared(toKeys, keysOfColumn(fromD, c.fact.key));
        if (matched < 2) continue;
        // most of the pointing column's values must be keys of the other list
        const fromDistinct = distinctOf(c);
        const pointing = fromDistinct === 0 ? 0 : matched / fromDistinct;
        if (pointing >= 0.6 && (best === undefined || matched > best.shared)) best = { c, shared: matched, overlap: r2(pointing) };
      }
      if (best === undefined) continue;
      // when both columns are the keys of their lists the two lists are one-to-one; keep that pair once
      const fromUnique = best.c.fact.distinct >= 0.98;
      if (fromUnique && from.key === best.c.attribute.header && from.id > to.id) continue;
      const id = `rel_${sha(`${from.id}|${best.c.attribute.header}|${to.id}|${to.key}`).slice(0, 16)}`;
      relationships.push({
        id,
        from: { entityTypeId: from.id, header: best.c.attribute.header },
        to: { entityTypeId: to.id, header: to.key },
        cardinality: fromUnique ? 'one-to-one' : 'many-to-one',
        shared: best.shared,
        overlap: best.overlap,
        status: said3.get(id) ?? 'observed',
      });
    }
  }
  const live = relationships.filter((r) => r.status !== 'rejected');
  // a column that points at another list is a reference
  // K3: two lists a person said hold (or do not hold) the same things
  const bestFor = (layout: readonly string[]) =>
    entityTypes
      .map((e) => ({ e, s: layoutSimilarity(layout, e.layout) }))
      .filter((x) => x.s >= threshold)
      .sort((a, b) => b.s - a.s)[0]?.e;
  const pairsAnswered = new Set<string>();
  const sameAs = new Map<string, Set<string>>();
  for (const k of knowledge.sameThings ?? []) {
    const a = bestFor(k.layouts[0]);
    const b = bestFor(k.layouts[1]);
    if (a === undefined || b === undefined || a.id === b.id) continue;
    pairsAnswered.add([a.id, b.id].sort().join('|'));
    if (!k.same) continue;
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const)
      sameAs.set(x.id, (sameAs.get(x.id) ?? new Set()).add(y.id));
  }
  const withRefs = entityTypes.map((e) => ({
    ...e,
    ...(sameAs.has(e.id) ? { sameAs: [...sameAs.get(e.id)!].sort() } : {}),
    // the other list's name is a word for these things too
    ...(sameAs.has(e.id)
      ? {
          aliases: mergeAliases(
            [...e.aliases],
            [...sameAs.get(e.id)!]
              .map((id) => entityTypes.find((x) => x.id === id)!.name.toLowerCase())
              .filter((w) => w !== e.name.toLowerCase()),
            'confirmed',
          ),
        }
      : {}),
    attributes: e.attributes.map((a) => {
      const r = live.find((x) => x.from.entityTypeId === e.id && x.from.header === a.header && x.cardinality === 'many-to-one');
      if (r === undefined || a.header === e.key) return a;
      const other = entityTypes.find((x) => x.id === r.to.entityTypeId)!;
      return {
        ...a,
        role: 'reference' as const,
        refersTo: { entityTypeId: r.to.entityTypeId, header: r.to.header },
        basis: `${r.shared} of its values are “${other.name}” records’ ${r.to.header}`,
      };
    }),
  }));

  // --- kinds of documents and whose they are
  const listIds = new Set(input.datasets.flatMap((d) => d.documents.filter((x) => LIST_FILE.test(x.filename)).map((x) => x.sourceId)));
  const docFiles = input.files.filter((f) => !listIds.has(f.sourceId) && f.extension.toLowerCase() !== '.eml');
  const kinds: OrgDocumentKind[] = [];
  const rowsOf = new Map(input.datasets.map((d) => [d.id, recordsOf(d).slice(0, MAX_RECORDS_FOR_OWNERS)]));
  const byName = documentKindsOf(docFiles);
  const split: ContentSplit =
    input.textOf !== undefined && input.structureOnly !== true
      ? await withContentKinds(byName, input.textOf)
      : { groups: byName, budget: 0 };
  const groups = split.groups;
  const remainders = new Set(groups.filter((g) => g.remainder === true).map((g) => documentKindId(g.signature)));
  for (const g of groups) {
    const id = documentKindId(g.signature);
    // what was said about this kind: by its id, by the id of the kind it took over (K1), or by the words of its form (K1)
    const sameKind = (kid: string, content: readonly string[] | undefined) =>
      kid === id ||
      (g.succeeds !== undefined && kid === g.succeeds) ||
      (g.signature.content !== undefined && content !== undefined && contentSimilarity(g.signature.content, content) >= 0.6);
    const statements = (knowledge.documentKinds ?? [])
      .filter((k) => sameKind(k.documentKindId, k.content))
      .sort((a, b) => STRENGTH[b.from] - STRENGTH[a.from]);
    const strongestName = statements.find((k) => k.name !== undefined && k.name.trim() !== '');
    let aliases: { word: string; from: Provenance }[] = [];
    for (const k of [...statements].reverse()) aliases = mergeAliases(aliases, k.aliases ?? [], k.from);
    for (const t of knowledge.terms ?? [])
      if (t.refersTo.kind === 'document-kind' && sameKind(t.refersTo.id, t.refersTo.content))
        aliases = mergeAliases(aliases, [t.word], t.from);
    const shared = statements.find((k) => k.shared !== undefined)?.shared === true;
    const ownerSaid = statements.find((k) => k.owner !== undefined);
    let belongsTo: OrgDocumentKind['belongsTo'];
    if (!shared && g.files.length <= MAX_FILES_FOR_OWNERS) {
      const candidates =
        ownerSaid !== undefined ? withRefs.filter((e) => layoutSimilarity(e.layout, ownerSaid.owner!.layout) >= threshold) : withRefs;
      let best: { e: OrgEntityType; columns: string[]; matched: number } | undefined;
      let tie = false;
      for (const e of candidates) {
        const rows = rowsOf.get(e.datasetId) ?? [];
        if (rows.length === 0) continue;
        const facts = columnFacts(byId.get(e.datasetId)!);
        const allowed = ownerSaid !== undefined ? ownerSaid.owner!.columns : matchableColumns(facts);
        const ranked = await rankMatchColumns(rows, allowed, g.files);
        const top = ranked[0];
        if (top === undefined) continue;
        if (best === undefined || top.matched > best.matched) {
          best = { e, columns: ranked.slice(0, 2).map((x) => x.column), matched: top.matched };
          tie = false;
        } else if (top.matched === best.matched) tie = true;
      }
      // enough to say so: at least two records, and a fifth of the smaller side
      const enough = best !== undefined && best.matched >= Math.max(2, Math.ceil(Math.min(best.e.records, g.files.length) * 0.2));
      if (best !== undefined && (enough || ownerSaid !== undefined) && !tie) {
        const rows = rowsOf.get(best.e.datasetId) ?? [];
        const m = await matchFiles(rows, best.columns, g.files);
        const placed = [...m.perRecord.values()].reduce((n, fs) => n + fs.length, 0);
        belongsTo = {
          entityTypeId: best.e.id,
          columns: m.columns,
          recordsWithFile: m.perRecord.size,
          records: rows.length,
          filesPlaced: placed,
          perRecord: [...m.perRecord.values()].some((fs) => fs.length > 1) ? 'several' : 'one',
          from: ownerSaid?.from ?? 'derived',
        };
      }
    }
    const name = strongestName?.name?.trim() ?? g.title ?? kindName(g.signature);
    kinds.push({
      id,
      name,
      nameFrom: strongestName?.from ?? 'derived',
      aliases: aliases.filter((a) => a.word !== name.toLowerCase()),
      signature: g.signature,
      toldBy: g.toldBy,
      files: g.files.length,
      sourceIds: g.files.map((f) => f.sourceId),
      examples: g.files.slice(0, 3).map((f) => f.name),
      ...(arrivalOf(g.files) !== undefined ? { arrival: arrivalOf(g.files)! } : {}),
      ...(belongsTo !== undefined ? { belongsTo } : {}),
      ...(shared ? { shared: true } : {}),
    });
  }
  kinds.sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));

  // --- vocabulary: every word that names something, strongest first
  const vocabulary: VocabularyEntry[] = [];
  const addWords = (text: string, refersTo: VocabularyEntry['refersTo'], from: Provenance) => {
    for (const word of wordList(text)) vocabulary.push({ word, refersTo, from });
  };
  for (const e of withRefs) {
    if (!e.nameUninformative) addWords(e.name, { kind: 'entity-type', id: e.id }, e.nameFrom);
    for (const a of e.aliases) addWords(a.word, { kind: 'entity-type', id: e.id }, a.from);
  }
  for (const k of kinds) {
    addWords(k.name, { kind: 'document-kind', id: k.id }, k.nameFrom);
    for (const a of k.aliases) addWords(a.word, { kind: 'document-kind', id: k.id }, a.from);
  }
  const seen = new Set<string>();
  const vocab = vocabulary
    .sort((a, b) => STRENGTH[b.from] - STRENGTH[a.from] || a.word.localeCompare(b.word))
    .filter((v) => {
      const k = `${v.word}|${v.refersTo.kind}|${v.refersTo.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

  // --- what the structure cannot settle
  const questions: OrgQuestion[] = [];
  const ask = (q: Omit<OrgQuestion, 'id'>) =>
    questions.push({
      ...q,
      id: `q_${sha(`${q.kind}|${q.about.entityTypeId ?? ''}|${q.about.documentKindId ?? ''}|${q.about.otherEntityTypeId ?? ''}`).slice(0, 16)}`,
    });
  for (const e of withRefs) {
    const guessed = e.nameFrom === 'guessed';
    if (e.nameUninformative) {
      ask({
        kind: 'name-things',
        about: { entityTypeId: e.id },
        question: `What is one row of “${e.name}”? (${e.records} rows${e.label !== undefined ? `, named by “${e.label}”` : ''})`,
        why: 'its file and sheet names do not say what it holds, so XO cannot tell which goals are about it',
        suggestions: [],
        weight: e.records * (e.nameUninformative ? 2 : 1),
      });
    } else if (guessed) {
      ask({
        kind: 'confirm-guess',
        about: { entityTypeId: e.id },
        question: `XO took the rows of “${e.documents[0]?.filename ?? e.name}” to be ${e.name}. Is that right?`,
        why: 'the name is the model’s guess from the column headers; confirming it lets XO rely on it',
        suggestions: [e.name, ...e.aliases.map((a) => a.word)].slice(0, 4),
        weight: e.records,
      });
    }
    if (e.key === undefined && e.noKey !== true && e.records >= 5)
      ask({
        kind: 'no-key',
        about: { entityTypeId: e.id },
        question: `Which column of “${e.name}” tells one row from another?`,
        why: 'no column is filled and different on every row, so XO cannot match these rows to files or other lists reliably',
        suggestions: e.attributes
          .filter((a) => a.distinct >= 0.8)
          .map((a) => a.header)
          .slice(0, 4),
        weight: e.records / 2,
      });
  }
  // K1: what is left of a kind split by content asks as before; the kinds told by content share what remains of its question
  const asks = (k: OrgDocumentKind) =>
    k.shared !== true && ((k.belongsTo === undefined && k.files >= 3) || (k.belongsTo !== undefined && k.belongsTo.from === 'derived'));
  let contentQuestions = Math.max(0, split.budget - kinds.filter((k) => remainders.has(k.id) && asks(k)).length);
  for (const k of kinds) {
    if (k.shared === true) continue;
    if (k.toldBy === 'content' && asks(k)) {
      if (contentQuestions === 0) continue;
      contentQuestions--;
    }
    if (k.belongsTo === undefined && k.files >= 3)
      ask({
        kind: 'whose-documents',
        about: { documentKindId: k.id },
        question: `Whose are the ${k.files} files in “${k.name}”?`,
        why: 'no list’s records name them in their file or folder names, so XO cannot hand them to anyone',
        suggestions: withRefs
          .filter((e) => e.records > 0)
          .map((e) => e.name)
          .slice(0, 6),
        weight: k.files,
      });
    else if (k.belongsTo !== undefined && k.belongsTo.from === 'derived') {
      const e = withRefs.find((x) => x.id === k.belongsTo!.entityTypeId)!;
      ask({
        kind: 'confirm-owner',
        about: { documentKindId: k.id, entityTypeId: e.id },
        question: `Are the files in “${k.name}” each “${e.name}” record’s own, found by ${k.belongsTo.columns.map((c) => `“${c}”`).join(' or ')}? (${k.belongsTo.recordsWithFile} of ${k.belongsTo.records} records have one)`,
        why: 'XO matched them by name and folder; confirming it lets XO rely on it',
        suggestions: [e.name],
        weight: k.belongsTo.filesPlaced / 2,
      });
    }
  }
  for (let i = 0; i < withRefs.length; i++)
    for (let j = i + 1; j < withRefs.length; j++) {
      const a = withRefs[i]!;
      const b = withRefs[j]!;
      const r = live.find(
        (x) =>
          x.cardinality === 'one-to-one' &&
          ((x.from.entityTypeId === a.id && x.to.entityTypeId === b.id) || (x.from.entityTypeId === b.id && x.to.entityTypeId === a.id)),
      );
      if (r === undefined || r.overlap < 0.8 || layoutSimilarity(a.layout, b.layout) < 0.3) continue;
      if (pairsAnswered.has([a.id, b.id].sort().join('|'))) continue;
      ask({
        kind: 'same-things',
        about: { entityTypeId: a.id, otherEntityTypeId: b.id },
        question: `Are “${a.name}” and “${b.name}” lists of the same things? (${r.shared} share a “${r.to.header}”)`,
        why: 'they share most of their identifiers and several columns',
        suggestions: [],
        weight: r.shared / 2,
      });
    }
  questions.sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));

  const filesInKinds = kinds.reduce((n, k) => n + k.files, 0);
  const content = {
    version: 'xo.organisation.v1' as const,
    entityTypes: withRefs,
    relationships,
    documentKinds: kinds,
    people: {
      members: (input.members ?? []).length,
      domains: [...internal].sort(),
      ...(inferredBasis !== '' ? { domainsInferred: true } : {}),
    },
    vocabulary: vocab,
    questions,
    coverage: {
      lists: withRefs.length,
      listsNamed: withRefs.filter((e) => !e.nameUninformative).length,
      files: docFiles.length,
      filesInKinds,
      filesWithOwner: kinds.reduce((n, k) => n + (k.belongsTo?.filesPlaced ?? 0), 0),
    },
  };
  return { ...content, asOf: input.asOf, digest: `sha256:${sha(JSON.stringify(content))}` };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Using the model

export interface Resolved<T> {
  readonly element: T;
  /** The word that named it. */
  readonly word: string;
  readonly from: Provenance;
}

/** The entity type the words name: a confirmed or learned word first, then names and aliases; none when two tie. */
export function resolveEntityType(model: OrganisationModel, words: readonly string[]): Resolved<OrgEntityType> | undefined {
  return resolveIn(model, words, 'entity-type', model.entityTypes);
}

/** The kind of document the words name, the same way. */
export function resolveDocumentKind(model: OrganisationModel, words: readonly string[]): Resolved<OrgDocumentKind> | undefined {
  return resolveIn(model, words, 'document-kind', model.documentKinds);
}

function resolveIn<T extends { readonly id: string }>(
  model: OrganisationModel,
  words: readonly string[],
  kind: VocabularyEntry['refersTo']['kind'],
  elements: readonly T[],
): Resolved<T> | undefined {
  const asked = new Set(words.flatMap((w) => wordsOfGoal(w)));
  const hits = model.vocabulary.filter((v) => v.refersTo.kind === kind && asked.has(v.word));
  if (hits.length === 0) return undefined;
  const top = Math.max(...hits.map((h) => STRENGTH[h.from]));
  const best = hits.filter((h) => STRENGTH[h.from] === top);
  // score each element by how many of the asked words name it at the strongest level
  const score = new Map<string, number>();
  for (const h of best) score.set(h.refersTo.id, (score.get(h.refersTo.id) ?? 0) + 1);
  const ranked = [...score].sort((a, b) => b[1] - a[1]);
  if (ranked.length > 1 && ranked[0]![1] === ranked[1]![1]) return undefined;
  const id = ranked[0]![0];
  const element = elements.find((e) => e.id === id);
  if (element === undefined) return undefined;
  return { element, word: best.find((h) => h.refersTo.id === id)!.word, from: best.find((h) => h.refersTo.id === id)!.from };
}

/** The entity type a dataset is. */
export const entityTypeOfDataset = (model: OrganisationModel, datasetId: string): OrgEntityType | undefined =>
  model.entityTypes.find((e) => e.datasetId === datasetId);

/**
 * The model as a model may see it: names, roles, counts and how things relate; never a value, a state name, a file name or an
 * address. Words the organisation uses are included: they are its vocabulary, not its data.
 */
export interface OrganisationBrief {
  readonly things: readonly {
    readonly id: string;
    readonly datasetId: string;
    readonly name: string;
    readonly alsoCalled: readonly string[];
    readonly records: number;
    readonly key?: string;
    readonly namedBy?: string;
    readonly party: string;
    readonly columns: readonly {
      readonly header: string;
      readonly role: AttributeRole;
      readonly timing?: string;
      readonly states?: number;
    }[];
  }[];
  readonly relationships: readonly { readonly from: string; readonly column: string; readonly to: string; readonly cardinality: string }[];
  readonly documentKinds: readonly {
    readonly id: string;
    readonly name: string;
    readonly alsoCalled: readonly string[];
    readonly files: number;
    readonly belongsTo?: { readonly thing: string; readonly by: readonly string[]; readonly recordsWithFile: number };
  }[];
}

export function organisationBrief(model: OrganisationModel): OrganisationBrief {
  const nameOf = (id: string) => model.entityTypes.find((e) => e.id === id)?.name ?? id;
  return {
    things: model.entityTypes.map((e) => ({
      id: e.id,
      datasetId: e.datasetId,
      name: e.nameUninformative ? `unnamed list (${e.name})` : e.name,
      alsoCalled: e.aliases.map((a) => a.word).slice(0, 8),
      records: e.records,
      ...(e.key !== undefined ? { key: e.key } : {}),
      ...(e.label !== undefined ? { namedBy: e.label } : {}),
      party: e.party,
      columns: e.attributes.slice(0, 40).map((a) => ({
        header: a.header,
        role: a.role,
        ...(a.timing !== undefined
          ? { timing: `${a.timing.kind}: ${a.timing.past} passed, ${a.timing.next30} in the next 30 days, ${a.timing.later} later` }
          : {}),
        ...(a.states !== undefined ? { states: a.states.length } : {}),
      })),
    })),
    relationships: model.relationships
      .filter((r) => r.status !== 'rejected')
      .map((r) => ({
        from: nameOf(r.from.entityTypeId),
        column: r.from.header,
        to: nameOf(r.to.entityTypeId),
        cardinality: r.cardinality,
      })),
    documentKinds: model.documentKinds.map((k) => ({
      id: k.id,
      name: k.name,
      alsoCalled: k.aliases.map((a) => a.word).slice(0, 8),
      files: k.files,
      ...(k.belongsTo !== undefined
        ? { belongsTo: { thing: nameOf(k.belongsTo.entityTypeId), by: k.belongsTo.columns, recordsWithFile: k.belongsTo.recordsWithFile } }
        : {}),
    })),
  };
}

/** An element of the organisation model that a text names, with the words that name it and how strongly each is known. */
export interface NamedIn<T> {
  readonly element: T;
  readonly words: readonly string[];
  /** The strongest of those words' provenance. */
  readonly from: Provenance;
}

/**
 * K16 — what a text of the organisation's own (a procedure, a step, a person's goal) names in its model: the lists (things it keeps)
 * and the kinds of documents whose words it uses, strongest first. A word that names two elements equally strongly names neither, so
 * a shared word ("record") links nothing by itself.
 */
export function namedIn(
  model: OrganisationModel,
  text: string,
): { readonly lists: readonly NamedIn<OrgEntityType>[]; readonly documents: readonly NamedIn<OrgDocumentKind>[] } {
  const asked = new Set(wordsOfGoal(text));
  const pick = <T extends { readonly id: string }>(kind: VocabularyEntry['refersTo']['kind'], elements: readonly T[]): NamedIn<T>[] => {
    // for each word, the elements it names at its strongest level; kept only when that is one element
    const byWord = new Map<string, VocabularyEntry[]>();
    for (const v of model.vocabulary)
      if (v.refersTo.kind === kind && asked.has(v.word)) byWord.set(v.word, [...(byWord.get(v.word) ?? []), v]);
    const found = new Map<string, { words: string[]; from: Provenance }>();
    for (const [word, entries] of byWord) {
      const top = Math.max(...entries.map((e) => STRENGTH[e.from]));
      const ids = [...new Set(entries.filter((e) => STRENGTH[e.from] === top).map((e) => e.refersTo.id))];
      if (ids.length !== 1) continue;
      const strongest = entries.find((e) => STRENGTH[e.from] === top)!.from;
      const f = found.get(ids[0]!) ?? { words: [], from: strongest };
      f.words.push(word);
      if (STRENGTH[strongest] > STRENGTH[f.from]) f.from = strongest;
      found.set(ids[0]!, f);
    }
    return [...found]
      .flatMap(([id, f]) => {
        const element = elements.find((e) => e.id === id);
        return element === undefined ? [] : [{ element, words: f.words.sort(), from: f.from }];
      })
      .sort((a, b) => STRENGTH[b.from] - STRENGTH[a.from] || b.words.length - a.words.length || a.element.id.localeCompare(b.element.id));
  };
  return { lists: pick('entity-type', model.entityTypes), documents: pick('document-kind', model.documentKinds) };
}

/** Where a role a document states ("the accounts team") is in the organisation's own lists of its people. */
export interface RoleInOrganisation {
  readonly entityTypeId: string;
  readonly list: string;
  /** The column whose value is the role, and that value, when the role is a value (a team, a job title); absent when it is the list. */
  readonly column?: string;
  readonly value?: string;
  /** How many of the organisation's people hold it. */
  readonly people: number;
}

/**
 * K16 — a role a step names, found among the organisation's own people: a list of its people (told by their email domain) whose
 * category or status column holds a value with the role's words ("Accounts" for "the accounts team"), or a list of its people that
 * the role's words name ("a manager" and a list called Managers). Undefined when none does, or when two do equally: who does a step
 * is never guessed.
 */
export function roleInOrganisation(model: OrganisationModel, role: string): RoleInOrganisation | undefined {
  const want = new Set(wordsOfGoal(role).filter((w) => !ROLE_FILLER.has(w)));
  if (want.size === 0) return undefined;
  const own = model.entityTypes.filter((e) => e.party === 'internal' || e.party === 'mixed');
  const hits: (RoleInOrganisation & { score: number })[] = [];
  for (const e of own)
    for (const a of e.attributes) {
      if ((a.role !== 'category' && a.role !== 'status') || a.states === undefined) continue;
      for (const s of a.states) {
        const got = wordsOfGoal(s.value).filter((w) => !ROLE_FILLER.has(w));
        if (got.length === 0 || !got.every((w) => want.has(w))) continue;
        hits.push({ entityTypeId: e.id, list: e.name, column: a.header, value: s.value, people: s.rows, score: got.length });
      }
    }
  if (hits.length > 0) {
    const best = Math.max(...hits.map((h) => h.score));
    const top = hits.filter((h) => h.score === best);
    if (top.length !== 1) return undefined;
    const { score: _s, ...hit } = top[0]!;
    return hit;
  }
  const lists = namedIn(model, role).lists.filter((l) => own.some((e) => e.id === l.element.id));
  if (lists.length !== 1) return undefined;
  return { entityTypeId: lists[0]!.element.id, list: lists[0]!.element.name, people: lists[0]!.element.records };
}
// words a role is written with that do not say which role ("the accounts team", "a member of staff")
const ROLE_FILLER = new Set(['team', 'department', 'dept', 'staff', 'person', 'member', 'officer', 'desk', 'group', 'unit']);

/** The model in a few sentences a person reads ("XO sees…"), strongest facts first. */
export function describeOrganisation(model: OrganisationModel): string[] {
  const out: string[] = [];
  const nameOf = (id: string) => model.entityTypes.find((e) => e.id === id)?.name ?? id;
  for (const e of model.entityTypes) {
    const parts = [`${e.records} ${e.name}${e.nameUninformative ? ' (not yet named)' : ''}`];
    if (e.key !== undefined) parts.push(`each told apart by “${e.key}”`);
    if (e.contact?.email !== undefined) parts.push(`reachable by “${e.contact.email}”`);
    if (e.party !== 'unknown')
      parts.push(
        e.party === 'internal'
          ? 'your own people'
          : e.party === 'external'
            ? 'outside your organisation'
            : 'inside and outside your organisation',
      );
    const due = e.attributes.filter((a) => a.timing !== undefined && a.timing.next30 > 0);
    for (const a of due.slice(0, 2)) parts.push(`${a.timing!.next30} with “${a.header}” in the next 30 days`);
    if (e.activity !== undefined) parts.push(`about ${e.activity.perMonth} a month by “${e.activity.column}”`);
    out.push(parts.join(', '));
  }
  for (const r of model.relationships.filter((x) => x.status !== 'rejected'))
    out.push(
      r.cardinality === 'many-to-one'
        ? `Each of ${nameOf(r.from.entityTypeId)} points to one of ${nameOf(r.to.entityTypeId)} by “${r.from.header}”`
        : `${nameOf(r.from.entityTypeId)} and ${nameOf(r.to.entityTypeId)} share “${r.from.header}”`,
    );
  for (const k of model.documentKinds) {
    const owner =
      k.belongsTo !== undefined
        ? `, ${k.belongsTo.recordsWithFile} of ${k.belongsTo.records} ${nameOf(k.belongsTo.entityTypeId)} have their own`
        : '';
    out.push(`${k.files} files in “${k.name}”${k.toldBy === 'content' ? ' (told by what they say)' : ''}${owner}`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------
// What a goal's words meant in a plan (what approving the plan teaches)

/** What the goal's own words named in a bound plan: serialisable, kept with the design so approving it can teach the words. */
export interface GoalTerms {
  readonly entity?: {
    readonly entityTypeId: string;
    readonly name: string;
    readonly layout: readonly string[];
    /** The goal's word for the records ("each client"), when it used one. */
    readonly word?: string;
    /** How the model already knew that word for these records, if it did. */
    readonly known?: Provenance;
  };
  readonly documentKind?: {
    readonly documentKindId: string;
    readonly name: string;
    /** K1: the words of the form, for a kind told by content. */
    readonly content?: readonly string[];
    readonly word?: string;
    readonly known?: Provenance;
  };
}

const EACH_WORD = /\b(?:each|every|all(?:\s+the|\s+our|\s+my)?)\s+([\p{L}][\p{L}-]*)(?:\s+([\p{L}][\p{L}-]*))?/iu;
const THEIR_THING =
  /\btheir\s+(?:own\s+)?(?:latest\s+|current\s+|new\s+)?([\p{L}][\p{L}\p{N} -]{1,40}?)(?=\s+(?:by|via|through|as|from|in|with|to|and|then|once|after|before|when|if)\b|[,.;:!?]|$)/iu;
const NOT_A_TERM = new Set([
  'one',
  'row',
  'record',
  'item',
  'file',
  'document',
  'attachment',
  'copy',
  'pdf',
  'scan',
  'paper',
  'thing',
  'person',
  'people',
]);

/**
 * The words a goal used for the records a plan reads and for the files it attaches, and what they turned out to mean: the list
 * the plan reads (by layout) and the kind of document most of its attached files are. A word the model already knew for that
 * element carries how it knew it.
 */
export function goalTerms(
  model: OrganisationModel,
  goal: string,
  plan: { readonly stages: readonly { readonly op: string; readonly layout?: readonly string[] }[] },
  attached: readonly string[] = [],
  threshold = 0.8,
): GoalTerms {
  const knownAs = (word: string, id: string): Provenance | undefined =>
    model.vocabulary.find((v) => v.refersTo.id === id && v.word === word)?.from;
  const records = plan.stages.find((s) => s.op === 'records' && s.layout !== undefined);
  const e =
    records?.layout !== undefined
      ? [...model.entityTypes]
          .map((x) => ({ x, s: layoutSimilarity(x.layout, records.layout!) }))
          .filter((x) => x.s >= threshold)
          .sort((a, b) => b.s - a.s)[0]?.x
      : undefined;
  const eachWord = (() => {
    // "each eligible policy": "eligible" picks rows, "policy" is the word for them (never teach "eligible" as a name)
    const m = EACH_WORD.exec(goal);
    const w = m?.[1] !== undefined && m[2] !== undefined && describesState(m[1]) ? m[2] : m?.[1];
    if (w !== undefined && describesState(w)) return undefined;
    const ws = w !== undefined ? wordsOfGoal(w) : [];
    return ws.length === 1 && !NOT_A_TERM.has(ws[0]!) ? ws[0] : undefined;
  })();
  const ids = new Set(attached);
  const kind =
    ids.size > 0
      ? [...model.documentKinds]
          .map((k) => ({ k, n: k.sourceIds.filter((s) => ids.has(s)).length }))
          .filter((x) => x.n * 2 >= ids.size)
          .sort((a, b) => b.n - a.n)[0]?.k
      : undefined;
  const thingWord = (() => {
    const t = THEIR_THING.exec(goal)?.[1];
    const ws = t !== undefined ? wordsOfGoal(t).filter((w) => !NOT_A_TERM.has(w)) : [];
    return ws.length >= 1 && ws.length <= 3 ? ws.join(' ') : undefined;
  })();
  return {
    ...(e !== undefined
      ? {
          entity: {
            entityTypeId: e.id,
            name: e.name,
            layout: e.layout,
            ...(eachWord !== undefined ? { word: eachWord } : {}),
            ...(eachWord !== undefined && knownAs(eachWord, e.id) !== undefined ? { known: knownAs(eachWord, e.id)! } : {}),
          },
        }
      : {}),
    ...(kind !== undefined
      ? {
          documentKind: {
            documentKindId: kind.id,
            name: kind.name,
            ...(kind.signature.content !== undefined ? { content: kind.signature.content } : {}),
            ...(thingWord !== undefined ? { word: thingWord } : {}),
            ...(thingWord !== undefined && wordsOfGoal(thingWord).every((w) => knownAs(w, kind.id) !== undefined)
              ? { known: knownAs(wordsOfGoal(thingWord)[0]!, kind.id)! }
              : {}),
          },
        }
      : {}),
  };
}

/** Sentences for a design's evidence: how the goal's words were understood, and what approving it would teach. */
export function termsSaid(t: GoalTerms): string[] {
  const out: string[] = [];
  const how = (p: Provenance | undefined) =>
    p === 'confirmed'
      ? 'as a person confirmed'
      : p === 'learned'
        ? 'as an approved workflow taught XO'
        : p === 'guessed'
          ? 'XO’s guess from its columns'
          : undefined;
  if (t.entity?.word !== undefined) {
    const h = how(t.entity.known);
    out.push(
      h !== undefined && t.entity.known !== 'guessed'
        ? `“${t.entity.word}” is what your organisation calls ${t.entity.name}, ${h}`
        : `XO read “${t.entity.word}” as the rows of ${t.entity.name}${h !== undefined ? ` (${h})` : ''}; using this workflow teaches XO the word`,
    );
  }
  if (t.documentKind?.word !== undefined) {
    const h = how(t.documentKind.known);
    out.push(
      h !== undefined && t.documentKind.known !== 'guessed'
        ? `“${t.documentKind.word}” are the files in “${t.documentKind.name}”, ${h}`
        : `XO took “${t.documentKind.word}” to be the files in “${t.documentKind.name}”; using this workflow teaches XO the word`,
    );
  }
  return out;
}
