/**
 * ADR 0091 — what Studio reads about XO's model of the organisation: the things it keeps, its kinds of documents and whose they
 * are, the words its people use, what XO could not tell, and what the organisation said. Only what the screen shows is read.
 */
import { arr, num, obj, optStr, str, strArr } from './wire';

export type Provenance = 'derived' | 'guessed' | 'learned' | 'confirmed';

export interface OrgThingView {
  readonly id: string;
  readonly name: string;
  readonly nameFrom: Provenance;
  readonly nameUninformative: boolean;
  readonly aliases: readonly { readonly word: string; readonly from: Provenance }[];
  readonly files: readonly string[];
  readonly records: number;
  readonly key?: string;
  /** K3: a person named the key. */
  readonly keyConfirmed?: boolean;
  /** K3: a person said no single column tells these rows apart. */
  readonly noKey?: boolean;
  /** K3: other lists a person said hold the same things. */
  readonly sameAs?: readonly string[];
  readonly label?: string;
  readonly email?: string;
  readonly party: 'internal' | 'external' | 'mixed' | 'unknown';
  readonly confirmed: boolean;
  /** Its columns, with the values a column takes when it has a few that repeat (a category). */
  readonly columns: readonly { readonly header: string; readonly role?: string; readonly values?: readonly string[] }[];
}
const TOLD_BY = ['folder', 'file-names', 'content', 'file-type'] as const;
export interface OrgDocumentKindView {
  readonly id: string;
  readonly name: string;
  readonly nameFrom: Provenance;
  readonly aliases: readonly { readonly word: string; readonly from: Provenance }[];
  readonly files: number;
  readonly examples: readonly string[];
  /** K1: what tells these files apart: their folder, their names, what they say, or only their type. */
  readonly toldBy?: 'folder' | 'file-names' | 'content' | 'file-type';
  readonly belongsTo?: {
    readonly thingId: string;
    readonly columns: readonly string[];
    readonly recordsWithFile: number;
    readonly records: number;
    readonly from: Provenance;
  };
  readonly shared: boolean;
}
export interface OrgQuestionView {
  readonly id: string;
  readonly kind: string;
  readonly thingId?: string;
  /** K3: the other list, for "are these the same things". */
  readonly otherThingId?: string;
  readonly documentKindId?: string;
  readonly question: string;
  readonly why: string;
  readonly suggestions: readonly string[];
}
export interface OrgStatementView {
  readonly claimId: string;
  readonly text: string;
  readonly recordedAt: string;
  readonly learned: boolean;
}
export interface OrganisationView {
  readonly things: readonly OrgThingView[];
  readonly documentKinds: readonly OrgDocumentKindView[];
  readonly questions: readonly OrgQuestionView[];
  readonly said: readonly string[];
  readonly statements: readonly OrgStatementView[];
  readonly coverage: { readonly lists: number; readonly listsNamed: number; readonly files: number; readonly filesWithOwner: number };
}

const PROVENANCE: readonly Provenance[] = ['derived', 'guessed', 'learned', 'confirmed'];
const provenance = (v: unknown): Provenance => (PROVENANCE.includes(v as Provenance) ? (v as Provenance) : 'derived');
const aliasesOf = (v: unknown, at: string) =>
  arr(v ?? [], at).map((x, i) => {
    const a = obj(x, `${at}[${i}]`);
    return { word: str(a['word'], `${at}[${i}].word`), from: provenance(a['from']) };
  });
const PARTIES = ['internal', 'external', 'mixed', 'unknown'] as const;

export function parseOrganisation(v: unknown): OrganisationView {
  const b = obj(v, 'body');
  const o = obj(b['organisation'], 'organisation');
  const things = arr(o['entityTypes'] ?? [], 'entityTypes').map((x, i): OrgThingView => {
    const e = obj(x, `entityTypes[${i}]`);
    const contact = e['contact'] !== undefined ? obj(e['contact'], `entityTypes[${i}].contact`) : {};
    const key = optStr(e['key'], 'key');
    const label = optStr(e['label'], 'label');
    const email = optStr(contact['email'], 'contact.email');
    const party = PARTIES.find((p) => p === e['party']) ?? 'unknown';
    return {
      id: str(e['id'], `entityTypes[${i}].id`),
      name: str(e['name'], `entityTypes[${i}].name`),
      nameFrom: provenance(e['nameFrom']),
      nameUninformative: e['nameUninformative'] === true,
      aliases: aliasesOf(e['aliases'], `entityTypes[${i}].aliases`),
      files: arr(e['documents'] ?? [], 'documents').map((d, j) => str(obj(d, `documents[${j}]`)['filename'], 'filename')),
      records: num(e['records'], `entityTypes[${i}].records`),
      ...(key !== undefined ? { key } : {}),
      ...(e['keyFrom'] === 'confirmed' ? { keyConfirmed: true } : {}),
      ...(e['noKey'] === true ? { noKey: true } : {}),
      ...(e['sameAs'] !== undefined ? { sameAs: strArr(e['sameAs'], `entityTypes[${i}].sameAs`) } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(email !== undefined ? { email } : {}),
      party,
      confirmed: e['confirmed'] === true,
      columns: arr(e['attributes'] ?? [], `entityTypes[${i}].attributes`).map((x, j) => {
        const a = obj(x, `entityTypes[${i}].attributes[${j}]`);
        const role = optStr(a['role'], 'role');
        const states =
          a['states'] === undefined
            ? undefined
            : arr(a['states'], 'states').map((st, k) => str(obj(st, `states[${k}]`)['value'], 'states.value'));
        return {
          header: str(a['header'], `entityTypes[${i}].attributes[${j}].header`),
          ...(role !== undefined ? { role } : {}),
          ...(states !== undefined ? { values: states } : {}),
        };
      }),
    };
  });
  const documentKinds = arr(o['documentKinds'] ?? [], 'documentKinds').map((x, i): OrgDocumentKindView => {
    const k = obj(x, `documentKinds[${i}]`);
    const bt = k['belongsTo'] !== undefined ? obj(k['belongsTo'], `documentKinds[${i}].belongsTo`) : undefined;
    return {
      id: str(k['id'], `documentKinds[${i}].id`),
      name: str(k['name'], `documentKinds[${i}].name`),
      nameFrom: provenance(k['nameFrom']),
      aliases: aliasesOf(k['aliases'], `documentKinds[${i}].aliases`),
      files: num(k['files'], `documentKinds[${i}].files`),
      examples: strArr(k['examples'] ?? [], `documentKinds[${i}].examples`),
      ...(TOLD_BY.includes(k['toldBy'] as never) ? { toldBy: k['toldBy'] as NonNullable<OrgDocumentKindView['toldBy']> } : {}),
      ...(bt !== undefined
        ? {
            belongsTo: {
              thingId: str(bt['entityTypeId'], 'belongsTo.entityTypeId'),
              columns: strArr(bt['columns'] ?? [], 'belongsTo.columns'),
              recordsWithFile: num(bt['recordsWithFile'], 'belongsTo.recordsWithFile'),
              records: num(bt['records'], 'belongsTo.records'),
              from: provenance(bt['from']),
            },
          }
        : {}),
      shared: k['shared'] === true,
    };
  });
  const questions = arr(o['questions'] ?? [], 'questions').map((x, i): OrgQuestionView => {
    const q = obj(x, `questions[${i}]`);
    const about = obj(q['about'] ?? {}, `questions[${i}].about`);
    const thingId = optStr(about['entityTypeId'], 'about.entityTypeId');
    const documentKindId = optStr(about['documentKindId'], 'about.documentKindId');
    const otherThingId = optStr(about['otherEntityTypeId'], 'about.otherEntityTypeId');
    return {
      id: str(q['id'], `questions[${i}].id`),
      kind: str(q['kind'], `questions[${i}].kind`),
      ...(thingId !== undefined ? { thingId } : {}),
      ...(otherThingId !== undefined ? { otherThingId } : {}),
      ...(documentKindId !== undefined ? { documentKindId } : {}),
      question: str(q['question'], `questions[${i}].question`),
      why: str(q['why'] ?? '', `questions[${i}].why`),
      suggestions: strArr(q['suggestions'] ?? [], `questions[${i}].suggestions`),
    };
  });
  const statements = arr(b['statements'] ?? [], 'statements').map((x, i): OrgStatementView => {
    const s = obj(x, `statements[${i}]`);
    const value = s['value'] !== undefined ? obj(s['value'], `statements[${i}].value`) : {};
    return {
      claimId: str(s['claimId'], `statements[${i}].claimId`),
      text: str(s['text'], `statements[${i}].text`),
      recordedAt: str(s['recordedAt'] ?? '', `statements[${i}].recordedAt`),
      learned: value['how'] === 'learned',
    };
  });
  const c = obj(o['coverage'] ?? {}, 'coverage');
  const n = (v: unknown) => (typeof v === 'number' ? v : 0);
  return {
    things,
    documentKinds,
    questions,
    said: strArr(b['said'] ?? [], 'said'),
    statements,
    coverage: { lists: n(c['lists']), listsNamed: n(c['listsNamed']), files: n(c['files']), filesWithOwner: n(c['filesWithOwner']) },
  };
}

/** An answer, as the API takes it. */
export type OrganisationAnswer =
  | { readonly about: 'entity-type'; readonly entityTypeId: string; readonly name?: string; readonly aliases?: readonly string[] }
  | {
      readonly about: 'document-kind';
      readonly documentKindId: string;
      readonly name?: string;
      readonly aliases?: readonly string[];
      readonly owner?: { readonly entityTypeId: string };
      readonly shared?: boolean;
    }
  /** K3: the column that tells the rows apart, or null when no single column does. */
  | { readonly about: 'key'; readonly entityTypeId: string; readonly column: string | null }
  /** K3: whether two lists hold the same things. */
  | { readonly about: 'same-things'; readonly entityTypeId: string; readonly otherEntityTypeId: string; readonly same: boolean };
