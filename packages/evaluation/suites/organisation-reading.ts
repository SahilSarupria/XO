import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import { NodePdfLoader, readCsv, readXlsxWorkbook, type SheetGrid } from '@xo/compiler';
import {
  ATTRIBUTE_ROLES,
  deriveOrganisation,
  groupDatasets,
  type AttributeRole,
  type ConstructionDoc,
  type OrganisationModel,
  type PlanFile,
} from '@xo/understanding';
import type { Measure, Suite, SuiteResult } from '../src/index.js';

/**
 * K1 — how well XO reads what a business's lists and documents mean, on a labelled set: the right role for each column (read from
 * its values and header together), the kinds of document told apart where names and folders say nothing (read from what they say),
 * and how many more questions XO asks than it did before K1. Every measure is also taken "as before K1" (`structureOnly`), so the
 * set shows what K1 changed.
 *
 * A set is a folder: `labels.json` (format `xo-organisation-reading-set/1`), its lists (.csv, .xlsx) and a folder of documents (.txt,
 * .md, .pdf with a text layer; anything else counts as a document with no text, as a photo nobody has read). The labels say what each
 * column and document IS. The in-repo set is synthetic and was written with K1; the acceptance (register K1) is a blind set of 30
 * real workbooks, passed with `--set organisation-reading=<folder>`: read where it lies, never copied, kept outside the repository,
 * reported by hash and sizes only.
 */

interface ReadingSetLabels {
  readonly format: 'xo-organisation-reading-set/1';
  readonly id: string;
  readonly version: string;
  readonly provenance: 'synthetic' | 'real';
  readonly labelledBy: string;
  readonly labelledWith: 'blind' | 'construction';
  readonly asOf: string;
  readonly description: string;
  /** Each list, and for each column the role it is (a list of roles when more than one is right). */
  readonly workbooks: readonly {
    readonly path: string;
    readonly sheet?: string;
    readonly columns: Readonly<Record<string, AttributeRole | readonly AttributeRole[]>>;
  }[];
  /** The documents' folder, and the kind each document is (any words; documents of one kind share them). */
  readonly documents?: { readonly folder: string; readonly kinds: Readonly<Record<string, string>> };
}

export interface ReadingScore {
  readonly columns: number;
  readonly rightRoles: number;
  readonly kinds: number;
  readonly kindsTold: number;
  readonly questions: number;
  readonly misses: readonly string[];
}

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const IN_REPO = fileURLToPath(new URL('../sets/organisation-reading/', import.meta.url));
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

export function rowsOf(grid: SheetGrid): string[][] {
  const width = Math.max(0, ...grid.rows.flatMap((r) => r.cells.map((c) => c.column)));
  return grid.rows.map((r) => {
    const row = Array.from({ length: width }, () => '');
    for (const c of r.cells) row[c.column - 1] = c.date !== undefined ? c.date.iso.slice(0, 10) : c.raw;
    return row;
  });
}

function textOfDocument(name: string, bytes: Uint8Array): string | undefined {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (ext === '.txt' || ext === '.md') return Buffer.from(bytes).toString('utf8');
  if (ext === '.pdf') {
    const loaded = new NodePdfLoader().load(bytes, name);
    return loaded.ok ? loaded.value.pages.map((p) => p.plainText).join('\n\n') : undefined;
  }
  return undefined;
}

interface LoadedReadingSet {
  readonly labels: ReadingSetLabels;
  readonly docs: ConstructionDoc[];
  readonly files: PlanFile[];
  readonly texts: ReadonlyMap<string, string>;
  /** Over every file of the set, by relative path and content. */
  readonly hash: string;
  readonly workbooks: number;
  readonly documents: number;
}

export function loadReadingSet(dir: string): LoadedReadingSet {
  const root = realpathSync(dir);
  const labelsBytes = readFileSync(join(root, 'labels.json'));
  const labels = JSON.parse(labelsBytes.toString('utf8')) as ReadingSetLabels;
  if (labels.format !== 'xo-organisation-reading-set/1') throw new Error('the labels file is not format "xo-organisation-reading-set/1"');
  if (labels.provenance === 'real' && inside(root, realpathSync(ROOT)))
    throw new Error('a real labelled set must be kept outside the repository');
  const lines = [`labels.json\0${sha(labelsBytes)}`];
  const safe = (rel: string) => {
    if (rel.includes('..') || rel.startsWith('/')) throw new Error('paths in the labels file stay inside the set');
    const full = join(root, rel);
    if (lstatSync(full).isSymbolicLink()) throw new Error('a symbolic link in a labelled set is refused');
    return full;
  };
  const docs: ConstructionDoc[] = [];
  for (const [i, w] of labels.workbooks.entries()) {
    for (const [h, r] of Object.entries(w.columns))
      for (const role of typeof r === 'string' ? [r] : r)
        if (!ATTRIBUTE_ROLES.includes(role)) throw new Error(`${w.path}: “${h}” is labelled with an unknown role "${role}"`);
    const bytes = readFileSync(safe(w.path));
    lines.push(`${w.path}\0${sha(bytes)}`);
    const filename = w.path.split('/').pop()!;
    if (/\.csv$/i.test(w.path)) {
      const g = readCsv(bytes.toString('utf8'));
      if (!g.ok) throw new Error(`${w.path}: ${g.error.message}`);
      docs.push({ sourceId: `list_${i}`, filename, rows: rowsOf(g.value.grid) });
    } else {
      const book = readXlsxWorkbook(new Uint8Array(bytes));
      if (!book.ok) throw new Error(`${w.path}: ${book.error.message}`);
      const sheet = book.value.sheets.find((s) => w.sheet === undefined || s.name === w.sheet);
      if (sheet === undefined) throw new Error(`${w.path}: no sheet "${w.sheet}"`);
      docs.push({ sourceId: `list_${i}`, filename, ...(sheet.name !== undefined ? { sheet: sheet.name } : {}), rows: rowsOf(sheet) });
    }
  }
  const files: PlanFile[] = [];
  const texts = new Map<string, string>();
  if (labels.documents !== undefined) {
    const folder = safe(labels.documents.folder);
    for (const name of readdirSync(folder).sort()) {
      const full = join(folder, name);
      if (lstatSync(full).isSymbolicLink()) throw new Error('a symbolic link in a labelled set is refused');
      if (!lstatSync(full).isFile()) continue;
      const bytes = readFileSync(full);
      lines.push(`${relative(root, full).split(sep).join('/')}\0${sha(bytes)}`);
      const id = `doc_${files.length}`;
      files.push({
        sourceId: id,
        name,
        extension: name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '',
        sha256: sha(bytes),
        size: bytes.length,
        mediaType: 'application/octet-stream',
      });
      const text = textOfDocument(name, new Uint8Array(bytes));
      if (text !== undefined) texts.set(id, text);
    }
  }
  return { labels, docs, files, texts, hash: sha(lines.sort().join('\n')), workbooks: labels.workbooks.length, documents: files.length };
}

/** The roles XO gave, the kinds it told and the questions it asked, scored against the labels. */
export function scoreReading(set: LoadedReadingSet, model: OrganisationModel): ReadingScore {
  const misses: string[] = [];
  let columns = 0;
  let rightRoles = 0;
  for (const [i, w] of set.labels.workbooks.entries()) {
    const e = model.entityTypes.find((x) => x.documents.some((d) => d.sourceId === `list_${i}`));
    for (const [header, truth] of Object.entries(w.columns)) {
      columns++;
      const want = typeof truth === 'string' ? [truth] : truth;
      const got = e?.attributes.find((a) => a.header === header)?.role;
      if (got !== undefined && want.includes(got)) rightRoles++;
      else misses.push(`${w.path} “${header}”: read as ${got ?? 'nothing'}, is ${want.join(' or ')}`);
    }
  }
  // a labelled kind (of three or more documents) is told when one kind XO found holds at least 80% of its documents and is at
  // least 80% made of them
  const kindOf = new Map(set.files.map((f) => [f.sourceId, set.labels.documents?.kinds[f.name]]));
  const labelled = new Map<string, string[]>();
  for (const [id, k] of kindOf) if (k !== undefined) labelled.set(k, [...(labelled.get(k) ?? []), id]);
  let kinds = 0;
  let kindsTold = 0;
  for (const [k, ids] of labelled) {
    if (ids.length < 3) continue;
    kinds++;
    const told = model.documentKinds.some((d) => {
      const mine = d.sourceIds.filter((s) => kindOf.get(s) === k).length;
      return mine >= ids.length * 0.8 && mine >= d.sourceIds.length * 0.8;
    });
    if (told) kindsTold++;
    else misses.push(`documents “${k}” (${ids.length}) not told apart`);
  }
  return { columns, rightRoles, kinds, kindsTold, questions: model.questions.length, misses };
}

/** The set read now and as before K1. */
export async function measureReadingSet(set: LoadedReadingSet): Promise<{ now: ReadingScore; before: ReadingScore }> {
  const datasets = groupDatasets(set.docs);
  const base = { datasets, files: set.files, asOf: set.labels.asOf, textOf: async (id: string) => set.texts.get(id) };
  const now = scoreReading(set, await deriveOrganisation(base));
  const before = scoreReading(set, await deriveOrganisation({ ...base, structureOnly: true }));
  return { now, before };
}

function result(set: LoadedReadingSet, m: { now: ReadingScore; before: ReadingScore }, external: boolean): SuiteResult {
  const r = (n: number, d: number) => (d === 0 ? null : n / d);
  const prefix = 'organisation-reading';
  const measure = (
    id: string,
    title: string,
    value: number | null,
    numerator?: number,
    denominator?: number,
    better: 'higher' | 'lower' = 'higher',
  ): Measure => ({
    id: `${prefix}/${id}`,
    title,
    unit: id === 'questions-added' ? 'count' : 'ratio',
    better,
    value,
    ...(numerator !== undefined ? { numerator } : {}),
    ...(denominator !== undefined ? { denominator } : {}),
  });
  return {
    suite: external ? `${prefix}-external` : prefix,
    title: external ? 'Reading what lists and documents mean (external labelled set)' : 'Reading what lists and documents mean',
    uac: ['K1'],
    mode: 'deterministic',
    sets: [
      {
        id: set.labels.id,
        version: set.labels.version,
        provenance: set.labels.provenance,
        cases: m.now.columns + set.documents,
        contentHash: set.hash,
        description: `${set.labels.description} (${set.workbooks} lists, ${m.now.columns} columns, ${set.documents} documents; labelled ${set.labels.labelledWith} by ${set.labels.labelledBy})`,
      },
    ],
    measures: [
      measure('column-roles', 'Columns given the right role', r(m.now.rightRoles, m.now.columns), m.now.rightRoles, m.now.columns),
      measure(
        'column-roles-before-k1',
        'Columns given the right role, as before K1',
        r(m.before.rightRoles, m.before.columns),
        m.before.rightRoles,
        m.before.columns,
      ),
      measure('kinds-told', 'Kinds of document told apart', r(m.now.kindsTold, m.now.kinds), m.now.kindsTold, m.now.kinds),
      measure(
        'kinds-told-before-k1',
        'Kinds of document told apart, as before K1',
        r(m.before.kindsTold, m.before.kinds),
        m.before.kindsTold,
        m.before.kinds,
      ),
      measure(
        'questions-added',
        'Questions asked beyond those asked before K1',
        m.now.questions - m.before.questions,
        undefined,
        undefined,
        'lower',
      ),
    ],
    notes: [
      `Questions: ${m.now.questions} now, ${m.before.questions} before K1.`,
      ...(external ? [] : m.now.misses.slice(0, 20).map((x) => `Miss: ${x}`)),
      ...(external && m.now.misses.length > 0 ? [`${m.now.misses.length} misses (not listed: the set stays where it lies).`] : []),
    ],
    limits: external
      ? ['One labeller’s truth; a column with two right roles is labelled with both.']
      : [
          'The in-repo set is synthetic and was written by the author of K1 alongside it: it measures the method, not the acceptance.',
          'The acceptance (register K1) is a blind set of 30 real workbooks, at least 90% of columns and 80% of kinds of document right, with no more questions than before K1.',
          'Documents are read from text (.txt, .md, PDFs with a text layer); a photo or scan nobody has read counts as a document with no text.',
        ],
  };
}

export const organisationReadingSuite: Suite = {
  id: 'organisation-reading',
  title: 'Reading what lists and documents mean',
  async run(): Promise<SuiteResult> {
    const set = loadReadingSet(IN_REPO);
    return result(set, await measureReadingSet(set), false);
  },
  async runExternal({ externalSets }) {
    const dir = externalSets['organisation-reading'];
    if (dir === undefined) return undefined;
    const set = loadReadingSet(dir);
    if (set.labels.provenance !== 'real') throw new Error('an external organisation-reading set is a real one (provenance "real")');
    return result(set, await measureReadingSet(set), true);
  },
};
