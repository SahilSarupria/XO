/**
 * G-5 — "Understand my business": a process map built only from what the workspace holds, and automation candidates ranked from it.
 *
 * Generic by construction: nothing here names an industry, a document type or a business noun. The words a process and a data source
 * share are read from the customer's own documents and files; the only vocabulary here is English function words (dropped) and
 * the shape of an ISO date. Every statement carries its basis, and what cannot be told from the evidence is said, not guessed:
 * - **What the work is**: the steps XO read from a compiled procedure or manual, with whether each is understood (it has a resolved
 *   binding or a human task) and its effect class.
 * - **Who does it**: the role the document states for a step, or nobody when it states none.
 * - **What it touches**: the confirmed or proposed data sources that share words with the process, with the shared words.
 * - **How often**: rows per day when a touched table has an ISO-dated column; otherwise the size of one batch; otherwise unknown.
 *
 * A candidate is a question, never a workflow: composing it goes through the one compose path, then readiness, then a preview a
 * person approves, as for any goal.
 */
import { createHash } from 'node:crypto';
import { namedIn, roleInOrganisation, type OrganisationModel, type Provenance, type RoleInOrganisation } from '@xo/understanding';

export interface MapCapability {
  readonly capabilityId: string;
  readonly name: string;
  readonly description?: string;
  readonly binding: { readonly status: string };
  readonly humanTask?: { readonly actorRole?: { readonly value: string; readonly derivation: string } };
  readonly effect: { readonly class: string; readonly reason?: string };
  readonly evidence?: readonly { readonly sectionPath?: readonly string[]; readonly pages?: readonly number[] }[];
}

export interface ProcessInput {
  readonly sourceId: string;
  readonly sourceName: string;
  /** The document's own text, when it is plain text (the customer's words; more of them than its extracted steps). */
  readonly text?: string;
  /** G-5b: the rules a person finished reviewing for this document (a rule reading with no open sentence), and the facts they read. */
  readonly rules?: { readonly readingId: string; readonly inputs: readonly { readonly name: string; readonly type: string }[] };
  readonly compilationId: string;
  readonly capabilities: readonly MapCapability[];
}

export interface DataColumn {
  readonly header: string;
  readonly values: readonly string[];
}
export interface DataTable {
  readonly recordSetId: string;
  readonly rows: number;
  readonly columns: readonly DataColumn[];
}
export interface DataItem {
  readonly key: string;
  readonly name: string;
  /** The workspace source the item was stored as: how a table is found again in the organisation model (K16). */
  readonly sourceId?: string;
  readonly tables?: readonly DataTable[];
}
export interface DataProposal {
  readonly proposalId: string;
  readonly role: string;
  readonly label: string;
  readonly status: string;
  readonly basis: readonly string[];
  readonly counts?: Readonly<Record<string, number>>;
  readonly target: {
    readonly kind: string;
    readonly itemKey?: string;
    readonly recordSetId?: string;
    readonly prefix?: string;
    readonly table?: { readonly itemKey: string; readonly recordSetId: string };
    readonly folder?: { readonly prefix: string };
  };
}
export interface DataInput {
  readonly connectionId: string;
  readonly connectionName: string;
  readonly items: readonly DataItem[];
  readonly proposals: readonly DataProposal[];
}

export interface ProcessStep {
  readonly capabilityId: string;
  readonly name: string;
  readonly understood: boolean;
  readonly who: {
    readonly role: string;
    readonly derivation: string;
    /** K16: where the stated role is among the organisation's own people, when its lists say (never guessed). */
    readonly inOrganisation?: RoleInOrganisation;
  } | null;
  readonly effect: string;
  readonly evidence: { readonly sourceId: string; readonly section: readonly string[]; readonly pages: readonly number[] };
}

export interface Touch {
  readonly connectionId: string;
  readonly proposalId: string;
  readonly label: string;
  readonly role: string;
  readonly status: string;
  readonly sharedWords: readonly string[];
  readonly items: number | null;
  readonly itemNoun: string | null;
  readonly cadence: { readonly perDay: number; readonly basis: string } | null;
  /** The table's column headers, when the source is a table. */
  readonly columns?: readonly string[];
  readonly rows?: number;
  /** K16: what the organisation calls the table's records, from its organisation model. */
  readonly thing?: { readonly entityTypeId: string; readonly name: string; readonly from: Provenance };
}

/** K16: a list of the organisation (a thing it keeps) a process's own words name, from its organisation model. */
export interface ProcessList {
  readonly entityTypeId: string;
  readonly name: string;
  /** The process's words that name it, and how strongly each is known (a person's word over a file's name). */
  readonly words: readonly string[];
  readonly from: Provenance;
  readonly records: number;
  readonly party: OrganisationModel['entityTypes'][number]['party'];
  /** The columns XO reads in it, by role ("email", "date"), so a person sees what the process could use. */
  readonly roles: readonly { readonly header: string; readonly role: string }[];
}

/** K16: a kind of document a process's own words name. */
export interface ProcessDocuments {
  readonly documentKindId: string;
  readonly name: string;
  readonly words: readonly string[];
  readonly from: Provenance;
  readonly files: number;
  /** Whose they are, when the model knows: a list's name. */
  readonly belongTo?: string;
}

export interface MappedProcess {
  readonly rules?: ProcessInput['rules'];
  readonly processId: string;
  readonly title: string;
  readonly sourceId: string;
  readonly compilationId: string;
  readonly steps: readonly ProcessStep[];
  readonly people: readonly string[];
  readonly touches: readonly Touch[];
  /** K16: the organisation's lists and kinds of documents its words name (empty when there is no organisation model). */
  readonly lists: readonly ProcessList[];
  readonly documentKinds: readonly ProcessDocuments[];
  readonly howOften: { readonly statement: string; readonly perDay: number | null; readonly itemsPerBatch: number | null };
}

export type RiskLevel = 'low' | 'medium' | 'high';

export interface Candidate {
  readonly candidateId: string;
  readonly processId: string;
  /**
   * `workflow`: compose the understood steps into a workflow (the compose path). `decisions` (G-5b): decide each record of a table by
   * the reviewed rules, in shadow (a decision run: no effect, every decision with its path).
   */
  readonly kind: 'workflow' | 'decisions';
  readonly rank: number;
  readonly title: string;
  readonly composable: boolean;
  readonly blockers: readonly string[];
  /** Person actions the understood steps take, per day when the cadence is known, else per batch. A relative measure, with its basis. */
  readonly actions: { readonly perDay: number | null; readonly perBatch: number; readonly basis: string };
  readonly risk: { readonly level: RiskLevel; readonly reasons: readonly string[] };
  readonly goal: { readonly text: string; readonly forEach?: string };
  readonly decisions?: {
    readonly readingId: string;
    readonly table: { readonly connectionId: string; readonly proposalId: string; readonly label: string } | null;
    /** Each fact the rules read, and the column suggested for it (its words are all in the fact's name), or null. */
    readonly columns: readonly { readonly input: string; readonly column: string | null }[];
  };
}

export interface BusinessMap {
  readonly schema: 'xo.business-map.v1';
  readonly processes: readonly MappedProcess[];
  readonly candidates: readonly Candidate[];
  /** Data sources no process shares words with: listed, so nothing is silently ignored. */
  readonly unplaced: readonly { readonly connectionId: string; readonly proposalId: string; readonly label: string }[];
  /** What was not looked at, and why. */
  readonly notScanned: readonly string[];
}

// English function words and generic instruction verbs; they say nothing about which data a process uses.
const STOP = new Set(
  (
    'a an and are as at be been by can do does each either for from has have if in into is it its may must no not of on or ' +
    'our over per should so such than that the their them then there these they this those to under up was we were what when ' +
    'where which who whom will with within without you your all any every one two three more most less same other only also ' +
    'step steps rule rules order review decide handle check done when after before first next last new old'
  ).split(' '),
);

/** Lower-case words of a text, camelCase and snake_case split, with a light plural strip. */
export function wordsOf(text: string): string[] {
  const spaced = text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const out: string[] = [];
  for (const raw of spaced.split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || /^\d+$/.test(raw) || STOP.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/** Rows per day from the widest ISO-dated column of a table, or null when no column is mostly ISO dates. */
export function cadenceOf(t: DataTable): { perDay: number; basis: string } | null {
  let best: { span: number; header: string } | undefined;
  for (const c of t.columns) {
    const filled = c.values.filter((v) => v.trim() !== '');
    if (filled.length < 2) continue;
    const days = filled.map((v) => ISO_DATE.exec(v.trim())).filter((m) => m !== null && !Number.isNaN(Date.parse(m[0])));
    if (days.length < 0.9 * filled.length) continue;
    const ts = days.map((m) => Date.parse(m![0]));
    const span = Math.round((Math.max(...ts) - Math.min(...ts)) / 86_400_000) + 1;
    if (best === undefined || span > best.span) best = { span, header: c.header };
  }
  if (best === undefined) return null;
  const perDay = Math.round((t.rows / best.span) * 10) / 10;
  return { perDay, basis: `${t.rows} rows over ${best.span} days (column "${best.header}")` };
}

/** The item noun a proposal names ("each X's …" or "a X list"), from its own label; null when it names none. */
export function itemNounOf(p: DataProposal): string | null {
  const each = /^each (.+?)['’]s\b/.exec(p.label);
  if (each !== null) return each[1]!;
  const list = /^an? (.+?) list$/.exec(p.label);
  if (list !== null) return list[1]!;
  return null;
}

function tableOf(d: DataInput, itemKey: string | undefined, recordSetId: string | undefined): DataTable | undefined {
  if (itemKey === undefined) return undefined;
  const item = d.items.find((i) => i.key === itemKey);
  return item?.tables?.find((t) => recordSetId === undefined || t.recordSetId === recordSetId) ?? item?.tables?.[0];
}

// The words of XO's own proposal labels ("a table of 12 records", "a folder of …"): they are not the customer's.
const LABEL_TEMPLATE = new Set(['table', 'record', 'folder', 'list', 'document', 'file', 'contact']);

/** The words a proposal's data offers: its label (less XO's template words), its table headers, its folder and file names. */
function proposalWords(d: DataInput, p: DataProposal): { words: Set<string>; table: DataTable | undefined } {
  const parts: string[] = [];
  const labelWords = wordsOf(p.label).filter((w) => !LABEL_TEMPLATE.has(w));
  const table = tableOf(d, p.target.itemKey ?? p.target.table?.itemKey, p.target.recordSetId ?? p.target.table?.recordSetId);
  if (table !== undefined) parts.push(...table.columns.map((c) => c.header));
  const prefix = p.target.prefix ?? p.target.folder?.prefix;
  if (prefix !== undefined) {
    parts.push(prefix);
    parts.push(...d.items.filter((i) => i.key.startsWith(`${prefix}/`)).map((i) => i.name));
  }
  if (p.target.itemKey !== undefined) parts.push(p.target.itemKey);
  return { words: new Set([...labelWords, ...parts.flatMap(wordsOf)]), table };
}

function itemsOf(p: DataProposal): number | null {
  const c = p.counts ?? {};
  return c['matched'] ?? c['rows'] ?? c['documents'] ?? null;
}

const idFor = (prefix: string, v: unknown): string =>
  `${prefix}_${createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 24)}`;

const EFFECT_RISK: Readonly<Record<string, number>> = { none: 0, read: 0, human: 0, write: 1, irreversible: 2, unknown: 2 };
const LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high'];

function titleOf(p: ProcessInput): string {
  const heads = p.capabilities.map((c) => c.evidence?.[0]?.sectionPath?.[0]).filter((s): s is string => s !== undefined && s !== '');
  if (heads.length > 0) {
    const count = new Map<string, number>();
    for (const h of heads) count.set(h, (count.get(h) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
  }
  return p.sourceName.replace(/\.[a-z0-9]+$/i, '');
}

export function buildBusinessMap(input: {
  readonly processes: readonly ProcessInput[];
  readonly data: readonly DataInput[];
  readonly notScanned: readonly string[];
  /** K16: the workspace's organisation model; processes are linked to its lists, documents and people through it. */
  readonly organisation?: OrganisationModel;
}): BusinessMap {
  const org = input.organisation;
  const thingOfSource = new Map<string, { entityTypeId: string; name: string; from: Provenance }>();
  for (const e of org?.entityTypes ?? [])
    for (const d of e.documents) thingOfSource.set(d.sourceId, { entityTypeId: e.id, name: e.name, from: e.nameFrom });
  // 1. Each proposal's words, and each process's words; a proposal goes to the processes sharing the most words with it.
  const proposals = input.data.flatMap((d) =>
    d.proposals.filter((p) => p.status !== 'rejected').map((p) => ({ d, p, ...proposalWords(d, p) })),
  );
  const processWords = input.processes.map(
    (p) =>
      new Set(
        [
          p.sourceName,
          p.text ?? '',
          ...p.capabilities.flatMap((c) => [c.name, c.description ?? '', ...(c.evidence?.[0]?.sectionPath ?? [])]),
        ].flatMap(wordsOf),
      ),
  );
  const thingOf = (d: DataInput, p: DataProposal) => {
    const key = p.target.itemKey ?? p.target.table?.itemKey;
    const sourceId = key === undefined ? undefined : d.items.find((i) => i.key === key)?.sourceId;
    return sourceId === undefined ? undefined : thingOfSource.get(sourceId);
  };
  const touchesOf = new Map<number, Touch[]>();
  const unplaced: { connectionId: string; proposalId: string; label: string }[] = [];
  for (const x of proposals) {
    const shared = processWords.map((w) => [...x.words].filter((v) => w.has(v)).sort());
    const noun = itemNounOf(x.p);
    const nounWord = noun === null ? undefined : stem(noun.split(' ').pop()!.toLowerCase());
    const score = shared.map((s) => (s.length >= 2 || (s.length === 1 && s[0] === nounWord) ? s.length : 0));
    const top = Math.max(0, ...score);
    if (top === 0) {
      unplaced.push({ connectionId: x.d.connectionId, proposalId: x.p.proposalId, label: x.p.label });
      continue;
    }
    score.forEach((s, i) => {
      if (s !== top) return;
      const list = touchesOf.get(i) ?? [];
      list.push({
        connectionId: x.d.connectionId,
        proposalId: x.p.proposalId,
        label: x.p.label,
        role: x.p.role,
        status: x.p.status,
        sharedWords: shared[i]!,
        items: itemsOf(x.p),
        itemNoun: noun,
        cadence: x.table !== undefined ? cadenceOf(x.table) : null,
        ...(x.table !== undefined ? { columns: x.table.columns.map((c) => c.header), rows: x.table.rows } : {}),
        ...(thingOf(x.d, x.p) !== undefined ? { thing: thingOf(x.d, x.p)! } : {}),
      });
      touchesOf.set(i, list);
    });
  }

  // 2. The processes.
  const processes: MappedProcess[] = input.processes.map((p, i) => {
    const steps: ProcessStep[] = p.capabilities.map((c) => ({
      capabilityId: c.capabilityId,
      name: c.name,
      understood: c.binding.status === 'resolved',
      who:
        c.humanTask?.actorRole !== undefined && c.humanTask.actorRole.derivation !== 'unassigned'
          ? (() => {
              const inOrg = org === undefined ? undefined : roleInOrganisation(org, c.humanTask!.actorRole!.value);
              return {
                role: c.humanTask!.actorRole!.value,
                derivation: c.humanTask!.actorRole!.derivation,
                ...(inOrg !== undefined ? { inOrganisation: inOrg } : {}),
              };
            })()
          : null,
      effect: c.effect.class,
      evidence: { sourceId: p.sourceId, section: c.evidence?.[0]?.sectionPath ?? [], pages: c.evidence?.[0]?.pages ?? [] },
    }));
    const touches = (touchesOf.get(i) ?? []).sort(
      (a, b) => b.sharedWords.length - a.sharedWords.length || a.proposalId.localeCompare(b.proposalId),
    );
    const dated = touches.find((t) => t.cadence !== null);
    // one batch: a confirmed source first (a person said that is what the work is over), then the largest
    const sized = touches
      .filter((t) => t.items !== null)
      .sort((a, b) => Number(b.status === 'confirmed') - Number(a.status === 'confirmed') || (b.items ?? 0) - (a.items ?? 0))[0];
    const howOften =
      dated !== undefined
        ? {
            statement: `about ${dated.cadence!.perDay} a day: ${dated.cadence!.basis}, in ${dated.label}`,
            perDay: dated.cadence!.perDay,
            itemsPerBatch: sized?.items ?? null,
          }
        : sized !== undefined
          ? { statement: `not stated; one batch is ${sized.items} (${sized.label})`, perDay: null, itemsPerBatch: sized.items }
          : { statement: 'not stated, and no connected data shares its words', perDay: null, itemsPerBatch: null };
    // K16: the organisation's lists and kinds of documents the process's own words name
    const named =
      org === undefined
        ? { lists: [], documents: [] }
        : namedIn(
            org,
            [p.sourceName.replace(/\.[a-z0-9]+$/i, ''), p.text ?? '', ...p.capabilities.flatMap((c) => [c.name, c.description ?? ''])].join(
              '\n',
            ),
          );
    // a table in the procedure itself is its own content, not a list it works on
    const own = {
      lists: named.lists.filter((l) => !l.element.documents.some((d) => d.sourceId === p.sourceId)),
      documents: named.documents.filter((d) => !d.element.sourceIds.includes(p.sourceId)),
    };
    const nameOfList = (id: string) => org?.entityTypes.find((e) => e.id === id)?.name;
    return {
      ...(p.rules !== undefined ? { rules: p.rules } : {}),
      processId: idFor('prc', [p.sourceId, p.compilationId]),
      title: titleOf(p),
      sourceId: p.sourceId,
      compilationId: p.compilationId,
      steps,
      people: [...new Set(steps.flatMap((s) => (s.who === null ? [] : [s.who.role])))].sort(),
      touches,
      lists: own.lists.map((l) => ({
        entityTypeId: l.element.id,
        name: l.element.name,
        words: l.words,
        from: l.from,
        records: l.element.records,
        party: l.element.party,
        roles: l.element.attributes.filter((a) => a.role !== 'text').map((a) => ({ header: a.header, role: a.role })),
      })),
      documentKinds: own.documents.map((d) => ({
        documentKindId: d.element.id,
        name: d.element.name,
        words: d.words,
        from: d.from,
        files: d.element.files,
        ...(d.element.belongsTo !== undefined && nameOfList(d.element.belongsTo.entityTypeId) !== undefined
          ? { belongTo: nameOfList(d.element.belongsTo.entityTypeId)! }
          : {}),
      })),
      howOften,
    };
  });

  // 3. Candidates: composable first, then the most person actions, then the lowest risk.
  const unranked = processes.map((p) => {
    const understood = p.steps.filter((s) => s.understood);
    const blockers: string[] = [];
    if (understood.length === 0)
      blockers.push(`none of its ${p.steps.length} steps is understood yet; confirm or bind them in the capability inventory`);
    const perBatch = understood.length * (p.howOften.itemsPerBatch ?? 1);
    const perDay = p.howOften.perDay === null ? null : Math.round(understood.length * p.howOften.perDay * 10) / 10;
    const basis =
      `${understood.length} understood step${understood.length === 1 ? '' : 's'}` +
      (p.howOften.perDay !== null
        ? ` × about ${p.howOften.perDay} items a day`
        : p.howOften.itemsPerBatch !== null
          ? ` × ${p.howOften.itemsPerBatch} items in a batch`
          : ', once per run') +
      '; each step counted as one person action per item';
    const reasons: string[] = [];
    let r = 0;
    for (const s of understood) {
      const v = EFFECT_RISK[s.effect] ?? 2;
      if (v > 0) reasons.push(`"${s.name}" has effect ${s.effect}`);
      r = Math.max(r, v);
    }
    const unknown = p.steps.length - understood.length;
    if (unknown > 0) {
      reasons.push(`${unknown} step${unknown === 1 ? ' is' : 's are'} not understood yet`);
      r = Math.max(r, 1);
    }
    if (p.touches.some((t) => t.status !== 'confirmed')) reasons.push('a data source it uses is not confirmed yet');
    // the records it works on: a confirmed source's noun, then the organisation's own word for a list it names (K16), then any noun
    const noun =
      p.touches.find((t) => t.itemNoun !== null && t.status === 'confirmed')?.itemNoun ??
      (p.lists[0] !== undefined && p.lists[0].from !== 'derived' ? p.lists[0].words[0] : undefined) ??
      p.touches.find((t) => t.itemNoun !== null)?.itemNoun ??
      p.lists[0]?.words[0];
    const goalText = understood.length > 0 ? understood.map((s) => s.name).join('; ') : p.title;
    return {
      candidateId: idFor('cnd', p.processId),
      processId: p.processId,
      kind: 'workflow' as const,
      title: p.title,
      composable: blockers.length === 0,
      blockers,
      actions: { perDay, perBatch, basis },
      risk: { level: LEVELS[r]!, reasons },
      goal: { text: goalText.slice(0, 500), ...(noun !== undefined && noun !== null ? { forEach: noun } : {}) },
    };
  });
  const candidates: Candidate[] = [...unranked, ...processes.flatMap(decisionCandidate)]
    .sort(
      (a, b) =>
        Number(b.composable) - Number(a.composable) ||
        (b.actions.perDay ?? b.actions.perBatch) - (a.actions.perDay ?? a.actions.perBatch) ||
        LEVELS.indexOf(a.risk.level) - LEVELS.indexOf(b.risk.level) ||
        a.candidateId.localeCompare(b.candidateId),
    )
    .map((c, i) => ({ ...c, rank: i + 1 }));

  return { schema: 'xo.business-map.v1', processes, candidates, unplaced, notScanned: input.notScanned };
}

/**
 * G-5b: the column whose words are all in a fact's name (at least two of them, or all of the fact's), the most of them, when exactly
 * one such column is best; else null. A suggestion only: the person composing can name any column instead.
 */
export function suggestColumn(input: string, headers: readonly string[]): string | null {
  const want = new Set(wordsOf(input));
  let best: { header: string; n: number } | undefined;
  let tie = false;
  for (const h of headers) {
    const w = wordsOf(h);
    // all its words in the fact's name, and either two words or more, or exactly the fact's words: one shared word ("amount" in
    // "amount difference pct") names a different fact, not this one
    if (w.length === 0 || !w.every((x) => want.has(x)) || (w.length < 2 && w.length !== want.size)) continue;
    if (best === undefined || w.length > best.n) {
      best = { header: h, n: w.length };
      tie = false;
    } else if (w.length === best.n) tie = true;
  }
  return best === undefined || tie ? null : best.header;
}

/** G-5b: a process with reviewed rules is also a candidate to decide each record of a table it touches, in shadow. */
function decisionCandidate(p: MappedProcess): Candidate[] {
  if (p.rules === undefined) return [];
  const tables = p.touches.filter((t) => t.columns !== undefined);
  const scored = tables
    .map((t) => ({ t, columns: p.rules!.inputs.map((i) => ({ input: i.name, column: suggestColumn(i.name, t.columns!) })) }))
    .map((x) => ({ ...x, mapped: x.columns.filter((c) => c.column !== null).length }))
    .sort((a, b) => b.mapped - a.mapped || (b.t.rows ?? 0) - (a.t.rows ?? 0) || a.t.proposalId.localeCompare(b.t.proposalId));
  const top = scored[0];
  const blockers: string[] = [];
  if (top === undefined) blockers.push('it touches no table whose records the rules could decide');
  else if (top.mapped === 0)
    blockers.push(
      `none of the ${p.rules.inputs.length} facts its rules read is a column of the tables it touches; they may come from comparing two tables (a matching run with reading ${p.rules.readingId})`,
    );
  const unmapped = top?.columns.filter((c) => c.column === null).map((c) => c.input) ?? [];
  const rows = top?.t.rows ?? 0;
  return [
    {
      candidateId: idFor('cnd', [p.processId, 'decisions', p.rules.readingId]),
      processId: p.processId,
      kind: 'decisions',
      rank: 0,
      title: p.title,
      composable: blockers.length === 0,
      blockers,
      actions: {
        perDay: p.howOften.perDay,
        perBatch: rows,
        basis: `one decision per record of ${top?.t.label ?? 'no table'} (${rows} records), by the reviewed rules`,
      },
      risk: {
        level: 'low',
        reasons: [
          'a decision run has no effect: it decides on paper, each decision with its rule path',
          ...(unmapped.length > 0 ? [`records that need ${unmapped.length} fact(s) no column gives are escalated, not decided`] : []),
        ],
      },
      goal: { text: `decide each record by the reviewed rules of ${p.title}`.slice(0, 500) },
      decisions: {
        readingId: p.rules.readingId,
        table: top === undefined ? null : { connectionId: top.t.connectionId, proposalId: top.t.proposalId, label: top.t.label },
        columns: top?.columns ?? p.rules.inputs.map((i) => ({ input: i.name, column: null })),
      },
    },
  ];
}
