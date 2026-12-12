/**
 * ADR 0093 — goals worded far from XO's own words. The rules in needs.ts read a clause only through the catalogue's verbs and
 * nouns; "make sure Ledgerly knows who settled up" names no verb XO has. For the clauses the rules leave unread, or read to
 * nothing, a model may PROPOSE which contract each one means. The model proposes; this file decides:
 *
 * - it sees only the clauses, the contracts (ids, titles, what they take), the rows' column names and roles, and the names a
 *   business gave its own operations; never a value;
 * - a proposal must name a clause it was given and a contract that exists (never an orchestration contract);
 * - every word it says for the object, the system and the rows' condition must be words of that clause;
 * - a clause that picks some rows ("those who…", "if…") is refused unless the proposal says which rows, in the clause's words;
 * - what is accepted is a need like any other: discovery still checks the rows can fill the contract's inputs and that a means is
 *   authorized, and every change still waits for a person's approval each run.
 */
import { CATALOGUE } from './catalogue.js';
import type { Discovery, RowShape } from './discover.js';
import { clauseCondition, type Need, type NeedCondition, type NeedReading } from './needs.js';
import type { CapabilityContract, WorkspaceMeans } from './types.js';

/** What the model is shown, as data. */
export interface ProposalBrief {
  readonly clauses: readonly { readonly id: string; readonly text: string }[];
  readonly capabilities: readonly {
    readonly id: string;
    readonly title: string;
    readonly changes: 'nothing' | 'something' | 'something that cannot be undone';
    readonly takes: readonly string[];
  }[];
  readonly columns: readonly { readonly header: string; readonly role: string }[];
  readonly operations: readonly { readonly name: string; readonly label: string; readonly capability: string }[];
  /** The yes/no words of what reads add ("paid", "found"): a condition may name one of these when the goal's words are not one. */
  readonly flags: readonly { readonly capability: string; readonly yes: readonly string[]; readonly no: readonly string[] }[];
}

/** The model's answer, before anything in it is believed. */
export interface ProposalAnswer {
  readonly needs?: readonly {
    readonly clause?: unknown;
    readonly capability?: unknown;
    readonly object?: unknown;
    readonly system?: unknown;
    readonly condition?: unknown;
  }[];
}

export interface Refusal {
  readonly clause: string;
  readonly why: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const wordsIn = (s: string) => norm(s).split(' ').filter(Boolean);
const MAX_CLAUSES = 12;
/** One clause may ask for more than one thing ("make sure Ledgerly knows who settled up and thank them"). */
const MAX_PER_CLAUSE = 3;

/**
 * The clauses no rule read, the ones read to a need no contract meets, and the ones whose rows ("the ones who did") no read's
 * flag could ever answer.
 */
export function openClauses(
  reading: NeedReading,
  discoveries: readonly Discovery[],
  catalogue: readonly CapabilityContract[] = CATALOGUE,
): string[] {
  const flagWords = catalogue.flatMap((c) =>
    c.outputs.flatMap((o) => (o.role === 'flag' && o.says !== undefined ? [...o.says.yes, ...o.says.no] : [])),
  );
  const unmet = discoveries
    .filter(
      (d) =>
        d.candidates.length === 0 ||
        (d.need.condition !== undefined && !flagWords.some((w) => d.need.condition!.words.toLowerCase().includes(w.toLowerCase()))),
    )
    .map((d) => d.need.clause);
  return [...new Set([...reading.unread, ...unmet])].filter((c) => wordsIn(c).length >= 2).slice(0, MAX_CLAUSES);
}

/** What the model is shown: no row, no value, no address, no key. */
export function proposalBrief(
  clauses: readonly string[],
  rows: RowShape,
  means?: WorkspaceMeans,
  catalogue: readonly CapabilityContract[] = CATALOGUE,
): ProposalBrief {
  return {
    clauses: clauses.map((text, i) => ({ id: `c${i + 1}`, text })),
    capabilities: catalogue
      .filter((c) => c.family !== 'orchestration')
      .map((c) => ({
        id: c.id,
        title: c.title,
        changes: c.sideEffect === 'none' ? 'nothing' : c.sideEffect === 'write' ? 'something' : 'something that cannot be undone',
        takes: c.inputs.filter((x) => x.required).map((x) => (x.role !== undefined ? `${x.name} (${x.role})` : x.name)),
      })),
    columns: rows.columns.map((c) => ({ header: c.header, role: c.role })),
    operations: (means?.integrations ?? []).flatMap((i) =>
      i.operations.map((o) => ({ name: i.name, label: o.label ?? o.operationId, capability: o.capability })),
    ),
    flags: catalogue.flatMap((c) =>
      c.outputs
        .filter((o) => o.role === 'flag' && o.says !== undefined)
        .map((o) => ({ capability: c.id, yes: o.says!.yes, no: o.says!.no })),
    ),
  };
}

/** Words that must all be the clause's own, or nothing. */
function grounded(value: unknown, clauseWords: ReadonlySet<string>): string | undefined | false {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 120) return false;
  const words = wordsIn(value);
  if (words.length === 0) return undefined;
  return words.every((w) => clauseWords.has(w)) ? words.join(' ') : false;
}

/**
 * The needs a model's answer may add, each checked against the goal's own clauses and the catalogue; and what was refused, with
 * why. Nothing here trusts the answer's shape.
 */
export function acceptProposals(
  brief: ProposalBrief,
  answer: unknown,
  catalogue: readonly CapabilityContract[] = CATALOGUE,
): { readonly needs: readonly Need[]; readonly refused: readonly Refusal[] } {
  const needs: Need[] = [];
  const refused: Refusal[] = [];
  const list =
    typeof answer === 'object' && answer !== null && Array.isArray((answer as ProposalAnswer).needs)
      ? (answer as ProposalAnswer).needs!
      : [];
  const per = new Map<string, number>();
  const nothing = new Set<string>();
  for (const p of list.slice(0, MAX_CLAUSES * MAX_PER_CLAUSE)) {
    if (typeof p !== 'object' || p === null) continue;
    const clause = brief.clauses.find((c) => c.id === p.clause);
    if (clause === undefined) continue; // not a clause it was given: nothing to refuse, nothing to keep
    const refuse = (why: string) => refused.push({ clause: clause.text, why });
    if ((per.get(clause.id) ?? 0) >= MAX_PER_CLAUSE) {
      refuse(`the model proposed more than ${MAX_PER_CLAUSE} things for one clause; XO keeps the first ${MAX_PER_CLAUSE}`);
      continue;
    }
    if (p.capability === undefined || p.capability === null || p.capability === '') {
      if (!nothing.has(clause.id)) refuse('the model found nothing in XO’s capabilities that does this');
      nothing.add(clause.id);
      continue;
    }
    const contract = typeof p.capability === 'string' ? catalogue.find((c) => c.id === p.capability) : undefined;
    if (contract === undefined || contract.family === 'orchestration') {
      refuse('the model named a capability XO does not have');
      continue;
    }
    const clauseWords = new Set(wordsIn(clause.text));
    const object = grounded(p.object, clauseWords);
    const system = grounded(p.system, clauseWords);
    if (object === false || system === false) {
      refuse('the model used words the goal does not say');
      continue;
    }
    // the rows it is for: in the clause's words, or none at all when the clause picks no rows
    let condition: NeedCondition | undefined;
    const c = p.condition as { words?: unknown; polarity?: unknown; means?: unknown } | undefined | null;
    if (c !== undefined && c !== null) {
      const words = grounded(c.words, clauseWords);
      if (words === false || words === undefined || (c.polarity !== 'yes' && c.polarity !== 'no')) {
        refuse('the model said which rows in words the goal does not say');
        continue;
      }
      // a flag's own word, only ever one a read declares
      const flagWords = new Set(brief.flags.flatMap((f) => [...f.yes, ...f.no]));
      const means = c.means === undefined || c.means === null || c.means === '' ? undefined : c.means;
      if (means !== undefined && (typeof means !== 'string' || !flagWords.has(means))) {
        refuse('the model tied the rows to something no read tells XO');
        continue;
      }
      condition = { words, polarity: c.polarity, ...(means !== undefined ? { means } : {}) };
    }
    // reading every row changes nothing; a change for every row, when the goal picked some, is never done on a guess
    if (condition === undefined && contract.sideEffect !== 'none' && clauseCondition(clause.text) !== undefined) {
      refuse('the goal says which rows this is for, and the model did not; XO will not do it for every row');
      continue;
    }
    per.set(clause.id, (per.get(clause.id) ?? 0) + 1);
    needs.push({
      id: `m${needs.length + 1}`,
      clause: clause.text,
      verb: contract.verbs[0]!,
      object: object ?? '',
      ...(system !== undefined ? { system: { words: system } } : {}),
      ...(condition !== undefined ? { condition } : {}),
      proposed: { capability: contract.id, by: 'model' },
    });
  }
  return { needs, refused };
}

/**
 * The goal's needs with the accepted proposals in place of the clauses they read, in the goal's own order.
 */
export function withProposals(goal: string, reading: NeedReading, proposals: readonly Need[]): Need[] {
  const replaced = new Set(proposals.map((p) => p.clause));
  const all = [...reading.needs.filter((n) => !replaced.has(n.clause)), ...proposals];
  const at = (n: Need) => {
    const i = goal.toLowerCase().indexOf(n.clause.toLowerCase());
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  // a stable sort: the parts of one clause keep the order the model said them in
  return all.sort((a, b) => at(a) - at(b)).map((n, i) => ({ ...n, id: `n${i + 1}` }));
}
