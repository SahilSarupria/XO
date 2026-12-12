/**
 * ADR 0092 — what a goal needs done, read from its own words before any means is chosen: each clause's verb, its object, the
 * system it names ("in the CRM", "in Ledgerly"), and the rows it is for ("to those who have paid"). The verbs are the catalogue's;
 * nothing here names a trade. A clause no verb of the catalogue reads is kept as an unread clause, never guessed at.
 */
import { describesState, negatedState } from '@xo/document-fields';
import { CATALOGUE } from './catalogue.js';
import type { CapabilityContract, SystemKind } from './types.js';

export interface NeedCondition {
  /** The words the condition turns on ("paid", "found"). */
  readonly words: string;
  /** Whether the rows wanted are those where it holds (`yes`) or where it does not (`no`). */
  readonly polarity: 'yes' | 'no';
  /**
   * ADR 0093: a flag's own word for it ("paid"), when the goal's words ("those who settled up") are not one: only ever one of the
   * yes/no words a contract's flag output declares, so a condition is still matched against what a read adds, never guessed.
   */
  readonly means?: string;
}

export interface Need {
  readonly id: string;
  /** The goal's words for it. */
  readonly clause: string;
  readonly verb: string;
  /** What is acted on, in the goal's words ("their status", "a receipt"). */
  readonly object: string;
  /** The system the clause names, and what kind of system those words say it is. */
  readonly system?: { readonly words: string; readonly kind?: SystemKind };
  readonly condition?: NeedCondition;
  /** ADR 0093: the contract a model proposed for a clause the rules could not read; checked before it was kept (propose.ts). */
  readonly proposed?: { readonly capability: string; readonly by: 'model' };
}

export interface NeedReading {
  readonly needs: readonly Need[];
  /** Clauses with no verb the catalogue knows. */
  readonly unread: readonly string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every verb the catalogue knows, longest first, so "look up" wins over "look". */
export function verbsOf(catalogue: readonly CapabilityContract[] = CATALOGUE): string[] {
  // when work happens ("every Monday", "whenever") is read by the plan's own schedule reader, not as a need
  return [...new Set(catalogue.filter((c) => c.family !== 'orchestration').flatMap((c) => c.verbs.map(norm)))].sort(
    (a, b) => b.length - a.length || a.localeCompare(b),
  );
}

/** Words that say what kind of system a clause names; generic, never a vendor. */
const SYSTEM_WORDS: readonly [RegExp, SystemKind][] = [
  [/\b(?:crm|customer\s+system|sales\s+system|contacts?\s+system)\b/i, 'crm'],
  [/\b(?:accounting|accounts|books|ledger|finance\s+system|billing\s+system)\b/i, 'accounting'],
  [/\b(?:payment\s+(?:system|gateway|provider|processor)|gateway|bank)\b/i, 'payments'],
  [/\b(?:document\s+(?:system|store|management)|drive|sharepoint|storage)\b/i, 'documents'],
  [/\b(?:sms|text|whatsapp|messaging)\b/i, 'messaging'],
  [/\b(?:e-?sign\w*|signing\s+(?:service|system))\b/i, 'signing'],
  [/\b(?:chat|channel|slack|teams?)\b/i, 'chat'],
];

const NEG =
  /\b(?:not|no|never|haven't|hasn't|have not|has not|didn't|did not|don't|do not|isn't|is not|aren't|are not|un\w+|yet to|without)\b/i;
const CONDITION =
  /\b(?:if|when|where|whose|for\s+(?:those|anyone|everyone|each|every|any|all)(?:\s+\w+)?\s+(?:who|that|which|whose)|to\s+(?:those|anyone|everyone|each|every|any|all)(?:\s+\w+)?\s+(?:who|that|which|whose)|(?:those|anyone|everyone)\s+(?:who|that|which|whose)|who|that\s+(?:have|has|are|is))\b\s*(.+)$/i;
/**
 * A state the rows are in, said as a describing word before what is acted on ("for each eligible policy", "for all unpaid
 * bills", "for overdue accounts"): the same as "for those that are eligible". Only words that describe a state count: a word
 * naming a kind of thing ("for each client order") is part of the thing, not a condition.
 */
const DESCRIBED =
  /\bfor\s+(?:each|every|all|any)?\s*(?:of\s+(?:the|our|my|their)\s+|the\s+|our\s+|my\s+|their\s+)?([\p{L}][\p{L}-]*)\s+[\p{L}][\p{L}-]*\s*$/iu;
function describedCondition(after: string): string | undefined {
  const m = DESCRIBED.exec(after.trim());
  return m !== null && describesState(m[1]!) ? m[1]!.toLowerCase() : undefined;
}

const SYSTEM =
  /\b(?:in|into|on|to|from|through|via|using|with)\s+(?:the\s+|our\s+|their\s+|my\s+)?([\p{L}][\p{L}\p{N} .&-]{1,40}?)(?=\s+(?:if|when|for|to|who|that|and|then|so|where)\b|[,.;:!?]|$)/iu;

const TRIGGER =
  /\b(?:arrives?|arriving|comes?\s+in|is\s+received|are\s+received|lands?|is\s+uploaded|are\s+uploaded|is\s+added|are\s+added)\b/i;
const REST =
  /\s+and\s+(?:a\s+|an\s+|the\s+)?([\p{L}][\p{L} -]{0,40}?)\s+to\s+(?:the\s+rest|everyone\s+else|the\s+others|others|anyone\s+else)\b.*$/iu;

/** The words of what is acted on, without articles, possessives or the rows' pronouns. */
function objectWords(s: string): string {
  return s
    .replace(/'s\b/g, '')
    .replace(/\b(?:each|every|all|the|a|an|their|its|his|her|our|them|it|of|own|to|for)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits a goal into clauses at sentence ends, "then", and "and" before a verb the catalogue knows. */
export function clausesOf(goal: string, verbs: readonly string[] = verbsOf()): string[] {
  const alt = verbs.map(esc).join('|');
  return goal
    .replace(/\s+/g, ' ')
    .split(
      new RegExp(
        `[.;!?]\\s+|\\s*,?\\s*(?:and\\s+)?then\\s+|,\\s*(?:and\\s+)?(?=(?:${alt})\\b)|\\s+and\\s+(?=(?:${alt})\\b)|\\s+(?:otherwise|else)\\s*,?\\s*|,?\\s+(?:after|once|before)\\s+(?:you\\s+|we\\s+|xo\\s+)?(?=(?:${alt})\\b)`,
        'i',
      ),
    )
    .map((s) =>
      s
        .trim()
        .replace(/^(?:and|then|also)\s+/i, '')
        .replace(/[.;!?]+$/, ''),
    )
    .filter((s) => s.length > 0);
}

/** The needs a goal's clauses name. */
export function readNeeds(goal: string, catalogue: readonly CapabilityContract[] = CATALOGUE): NeedReading {
  const verbs = verbsOf(catalogue);
  const needs: Need[] = [];
  const unread: string[] = [];
  // "…, and a reminder to the rest" / "otherwise …" take the opposite of the condition before them
  let lastCondition: NeedCondition | undefined;
  for (const clause of clausesOf(goal, verbs)) {
    const c = norm(clause);
    const hit = verbs
      .map((v) => ({ v, at: new RegExp(`(?:^|\\b)${esc(v)}(?:e?s|e?d|ing)?\\b`, 'i').exec(c)?.index }))
      .filter((x): x is { v: string; at: number } => x.at !== undefined)
      .sort((a, b) => a.at - b.at || b.v.length - a.v.length)[0];
    if (hit === undefined) {
      unread.push(clause);
      continue;
    }
    let after = c.slice(hit.at).replace(new RegExp(`^${esc(hit.v)}\\w*\\s*`, 'i'), '');
    // "a receipt to those who paid and a reminder to the rest": the same verb for the other rows
    const rest = REST.exec(after);
    let restObject: string | undefined;
    if (rest !== null) {
      restObject = rest[1]!.trim();
      after = after.slice(0, rest.index);
    }
    const cond = CONDITION.exec(after);
    const beforeCondition = cond !== null ? after.slice(0, cond.index) : after;
    const sys = SYSTEM.exec(beforeCondition);
    const object = objectWords(sys !== null ? beforeCondition.slice(0, sys.index) : beforeCondition);
    const systemWords = sys?.[1]?.trim();
    const kind = systemWords !== undefined ? SYSTEM_WORDS.find(([re]) => re.test(systemWords))?.[1] : undefined;
    let condition: NeedCondition | undefined;
    // "when the form arrives" says when the work starts, not which rows it is for
    if (cond !== null && !TRIGGER.test(cond[1]!)) {
      const words = cond[1]!
        .replace(/\b(?:they|have|has|already|been|is|are|was|were|it|the|a|an|their|its)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      condition = { words: words.replace(NEG, ' ').replace(/\s+/g, ' ').trim(), polarity: NEG.test(cond[1]!) ? 'no' : 'yes' };
    } else if (cond === null && describedCondition(after) !== undefined) {
      // "for each eligible policy": the rows that are eligible (a word like "unpaid" carries its own "not")
      const w = describedCondition(after)!;
      const negates = negatedState(w);
      condition = negates !== undefined ? { words: negates, polarity: 'no' } : { words: w, polarity: 'yes' };
    } else if (/\b(?:the\s+rest|everyone\s+else|the\s+others|others)\b/i.test(c) && lastCondition !== undefined) {
      condition = { words: lastCondition.words, polarity: lastCondition.polarity === 'yes' ? 'no' : 'yes' };
    }
    if (condition !== undefined) lastCondition = condition;
    needs.push({
      id: `n${needs.length + 1}`,
      clause,
      verb: hit.v,
      object,
      ...(systemWords !== undefined && !/^(?:each|every|them|those|anyone|everyone)\b/i.test(systemWords)
        ? { system: { words: systemWords, ...(kind !== undefined ? { kind } : {}) } }
        : {}),
      ...(condition !== undefined && condition.words !== '' ? { condition } : {}),
    });
    if (restObject !== undefined && condition !== undefined && condition.words !== '') {
      const opposite: NeedCondition = { words: condition.words, polarity: condition.polarity === 'yes' ? 'no' : 'yes' };
      needs.push({
        id: `n${needs.length + 1}`,
        clause: `${hit.v} ${restObject} to the rest`,
        verb: hit.v,
        object: objectWords(restObject),
        ...(systemWords !== undefined ? { system: needs[needs.length - 1]!.system! } : {}),
        condition: opposite,
      });
      lastCondition = opposite;
    }
  }
  return { needs, unread };
}

/** The rows a clause picks ("to those who paid", "if it is overdue"), when it picks some; a trigger ("when the form arrives") is not. */
export function clauseCondition(clause: string): string | undefined {
  const cond = CONDITION.exec(norm(clause));
  if (cond === null) return describedCondition(norm(clause));
  if (TRIGGER.test(cond[1]!)) return undefined;
  return cond[1]!.trim() || undefined;
}
