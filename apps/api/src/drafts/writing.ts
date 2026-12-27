/**
 * ADR 0136 — how this business writes: what the team's memory says about it, and what people change in their drafts.
 *
 *   drafts/writing.json    changes seen more than once and what was answered; the rules themselves are lines of the team's memory
 *
 * A rule is asked about once, and only a person makes it one. Which rules hold is read afresh from the memory each time, so taking the line
 * out there takes the rule out here.
 */
import { check, keyOf, learn, putRight, remember, rulesIn, tell, toAsk, type Rule, type Seen } from '@xo/house-writing';
import { addFacts, listFacts } from '../team-memory/service.js';
import { readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
const KEY = 'drafts/writing.json';
interface WritingDoc {
  readonly schema: 'xo.writing.v1';
  readonly seen: readonly Seen[];
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const DAY_FORMAT: Readonly<Record<string, string>> = {
  '3 January 2026': 'date',
  'January 3, 2026': 'date_us',
  '3 Jan 2026': 'date_short',
  '2026-01-03': 'date_iso',
};
/** The days a letter to many people brings in from their rows, written as this business writes them. */
export async function daysOurWay<T extends { readonly subject: string; readonly body: string }>(c: Where, m: T): Promise<T> {
  const rule = (await houseRules(c)).map((r) => r.rule).find((r) => r.kind === 'date');
  const format = rule === undefined ? undefined : DAY_FORMAT[rule.like];
  if (format === undefined || format === 'date') return m;
  const say = (t: string) => t.replace(/(\{[^{}|]{1,80}):date(?=[}|])/g, `$1:${format}`);
  return { ...m, subject: say(m.subject), body: say(m.body) };
}

export interface HouseRule {
  readonly key: string;
  readonly say: string;
  readonly rule: Rule;
  readonly factId: string;
}
/** The rules that hold: what the team's memory says about writing. Where two say opposite things, the newer one. */
export async function houseRules(c: Where): Promise<HouseRule[]> {
  const out = new Map<string, HouseRule>();
  for (const f of [...(await listFacts(c))].sort((a, b) => a.at.localeCompare(b.at)))
    for (const rule of rulesIn(f.text)) out.set(keyOf(rule), { key: keyOf(rule), say: tell([rule]), rule, factId: f.factId });
  return [...out.values()];
}
export interface Kept {
  readonly text: string;
  /** What was put right, each rule once, in words. */
  readonly put: readonly string[];
  /** What only a person can put right. */
  readonly open: readonly { readonly from: number; readonly to: number; readonly say: string }[];
}
/** A text with the business's own rules kept, and which of them it took. */
export function keepRules(text: string, rules: readonly Rule[], message: boolean): Kept {
  const found = check(text, rules, { message });
  const right = putRight(text, found);
  return {
    text: right,
    put: [...new Set(found.filter((f) => f.say !== undefined).map((f) => tell([f.rule])))],
    open: check(right, rules, { message })
      .filter((f) => f.say === undefined)
      .map((f) => ({ from: f.from, to: f.to, say: tell([f.rule]) })),
  };
}

export interface AskAbout {
  readonly key: string;
  readonly say: string;
  readonly times: number;
}
const asks = (seen: readonly Seen[], rules: readonly Rule[]): AskAbout[] =>
  toAsk(seen, rules).map((s) => ({ key: JSON.stringify(s.rule), say: tell([s.rule]), times: s.times }));
/** What one more finished draft says about how people here write. Returns what is worth asking now. */
export async function learnFrom(c: Where, was: string, now: string, values: readonly string[], at = new Date()): Promise<AskAbout[]> {
  const rules = (await houseRules(c)).map((r) => r.rule);
  const found = was === now ? [] : learn(was, now, { values });
  const doc =
    found.length === 0
      ? await readDoc<WritingDoc>(store(c), KEY)
      : await updateDoc<WritingDoc>(store(c), c.workspace.workspaceId, KEY, (cur) => ({
          schema: 'xo.writing.v1',
          seen: remember(cur?.seen ?? [], found, at.toISOString()).slice(-300),
        }));
  return asks(doc?.seen ?? [], rules);
}
export async function toAskNow(c: Where): Promise<AskAbout[]> {
  const doc = await readDoc<WritingDoc>(store(c), KEY);
  return doc === undefined
    ? []
    : asks(
        doc.seen,
        (await houseRules(c)).map((r) => r.rule),
      );
}
/** A person's answer: with a yes it is a line of the team's memory, with a no it is not asked again. */
export async function answerRule(c: Where, key: string, yes: boolean, by: string, now = new Date()): Promise<string | undefined> {
  let rule: Rule | undefined;
  await updateDoc<WritingDoc>(store(c), c.workspace.workspaceId, KEY, (cur) => ({
    schema: 'xo.writing.v1',
    seen: (cur?.seen ?? []).map((s) => {
      if (JSON.stringify(s.rule) !== key) return s;
      rule = s.rule;
      return { ...s, answered: yes ? ('yes' as const) : ('no' as const) };
    }),
  }));
  if (rule === undefined) return undefined;
  const say = tell([rule]);
  if (yes) await addFacts(c, [{ text: say, topic: 'How we write', from: { kind: 'person' } }], by, true, now);
  return say;
}
