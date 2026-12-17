/**
 * X3 — an XO's own test suite (`evaluation/benchmark_suite.json`), read and scored without a model.
 *
 * A suite is the publisher's tasks with the answer each should get. Two shapes are read, the same way:
 *
 *   - `{ "items": [{ "id", "category", "input", "expected" }] }` (a flat list; what XO's own drafted XOs and the reference packages ship)
 *   - `{ "categories": [{ "name", "items": [...] }] }` (what the compiler ships), where a task's fields may sit under `properties`
 *
 * A task's `input` is text, or an object of plain values (read as "name: value" lines). Its `expected` is a plain value, a list, or
 * an object of them. A task without both, with a repeated id, or too long to ask, is not run, and the reason is kept.
 *
 * Scoring is deterministic: text is compared after case, spacing, punctuation at the end and Unicode forms are evened out; numbers
 * by value (written with thousands separators or a currency sign, or not); true/false also as yes/no; a list as the same values in
 * any order; an object field by field (extra fields in the answer do not count against it). An object task is right only when every
 * field is right; how many fields were right is kept too.
 */
import { createHash } from 'node:crypto';
import { canonicalJson } from '@xo/capability-layer';

export type Expected = string | number | boolean | null | readonly Expected[] | { readonly [key: string]: Expected };

export interface SuiteTask {
  readonly id: string;
  readonly category: string;
  readonly input: string;
  readonly expected: Expected;
}

export interface ReadSuite {
  /** The suite's own name, when it gives one. */
  readonly name: string | null;
  readonly methodology: string | null;
  /** What the suite says about itself (the compiler's "honestly empty" note). */
  readonly note: string | null;
  readonly tasks: readonly SuiteTask[];
  readonly unusable: readonly { readonly id: string; readonly why: string }[];
  /** The tasks' digest (ids, categories, inputs, answers): a run is compared only with runs of exactly the same tasks. */
  readonly digest: string;
}

export const SUITE_LIMITS = {
  /** Tasks read from one suite (the rest are counted as not read). */
  maxTasks: 2000,
  /** Characters of one task's input. */
  maxInputChars: 8000,
  /** Fields of an expected object, and depth of nesting. */
  maxFields: 40,
  maxDepth: 4,
} as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

function plainExpected(v: unknown, depth = 0): v is Expected {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (depth >= SUITE_LIMITS.maxDepth) return false;
  if (Array.isArray(v)) return v.length <= SUITE_LIMITS.maxFields && v.every((x) => plainExpected(x, depth + 1));
  if (isObject(v)) {
    const keys = Object.keys(v);
    return keys.length > 0 && keys.length <= SUITE_LIMITS.maxFields && keys.every((k) => plainExpected(v[k], depth + 1));
  }
  return false;
}

/** A task's input as text: text itself, or an object of plain values as "name: value" lines (the order the suite gives). */
function inputText(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim();
  if (!isObject(v)) return null;
  const lines: string[] = [];
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === undefined) continue;
    if (typeof x === 'object') return null;
    lines.push(`${k}: ${String(x)}`);
  }
  return lines.length === 0 ? null : lines.join('\n');
}

/** The suite file read: its runnable tasks, the ones that are not (and why), and its digest. Never throws on a bad file. */
export function readSuite(bytes: Uint8Array | undefined): ReadSuite {
  const empty = (note: string): ReadSuite => ({ name: null, methodology: null, note, tasks: [], unusable: [], digest: digestOf([]) });
  if (bytes === undefined) return empty('this XO has no test suite');
  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return empty('its test suite is not a JSON file');
  }
  if (!isObject(doc)) return empty('its test suite is not a JSON object');
  const raw: { item: unknown; category: string | null }[] = [];
  if (Array.isArray(doc['items'])) for (const item of doc['items']) raw.push({ item, category: null });
  if (Array.isArray(doc['categories']))
    for (const c of doc['categories']) {
      if (!isObject(c) || !Array.isArray(c['items'])) continue;
      for (const item of c['items']) raw.push({ item, category: text(c['name']) });
    }
  const tasks: SuiteTask[] = [];
  const unusable: { id: string; why: string }[] = [];
  const seen = new Set<string>();
  for (const [n, { item, category }] of raw.entries()) {
    const fallbackId = `#${n + 1}`;
    if (tasks.length + unusable.length >= SUITE_LIMITS.maxTasks) {
      unusable.push({ id: fallbackId, why: `past the first ${SUITE_LIMITS.maxTasks} tasks` });
      continue;
    }
    if (!isObject(item)) {
      unusable.push({ id: fallbackId, why: 'not an object' });
      continue;
    }
    const fields = isObject(item['properties']) ? { ...item['properties'], ...item } : item;
    const id = text(fields['id']) ?? fallbackId;
    if (seen.has(id)) {
      unusable.push({ id, why: 'the same id appears earlier in the suite' });
      continue;
    }
    seen.add(id);
    const input = inputText(fields['input']);
    if (input === null) {
      unusable.push({ id, why: 'it has no input (text, or an object of plain values)' });
      continue;
    }
    if (input.length > SUITE_LIMITS.maxInputChars) {
      unusable.push({ id, why: `its input is longer than ${SUITE_LIMITS.maxInputChars} characters` });
      continue;
    }
    if (!('expected' in fields) || !plainExpected(fields['expected'])) {
      unusable.push({ id, why: 'it has no expected answer of plain values' });
      continue;
    }
    tasks.push({
      id,
      category: (text(fields['category']) ?? category ?? 'general').slice(0, 80),
      input,
      expected: fields['expected'],
    });
  }
  const name = text(doc['suite']) ?? text(doc['name']);
  return {
    name: name === null ? null : name.slice(0, 120),
    methodology: text(doc['methodology'])?.slice(0, 600) ?? null,
    note: text(doc['note'])?.slice(0, 600) ?? null,
    tasks,
    unusable,
    digest: digestOf(tasks),
  };
}

function digestOf(tasks: readonly SuiteTask[]): string {
  return createHash('sha256').update(canonicalJson(tasks)).digest('hex');
}

/**
 * The tasks a run asks, at most `max`, chosen the same way every time: one from each category in turn (categories in the order
 * the suite first names them, tasks in suite order), so a short run still covers every kind of task. Returned in suite order.
 */
export function pickTasks(tasks: readonly SuiteTask[], max: number): readonly SuiteTask[] {
  if (tasks.length <= max) return tasks;
  const byCategory = new Map<string, number[]>();
  tasks.forEach((t, i) => {
    const list = byCategory.get(t.category);
    if (list === undefined) byCategory.set(t.category, [i]);
    else list.push(i);
  });
  const queues = [...byCategory.values()];
  const chosen: number[] = [];
  for (let round = 0; chosen.length < max; round++) {
    let any = false;
    for (const q of queues) {
      if (round < q.length && chosen.length < max) {
        chosen.push(q[round]!);
        any = true;
      }
    }
    if (!any) break;
  }
  return chosen.sort((a, b) => a - b).map((i) => tasks[i]!);
}

// ---- what an answer must look like --------------------------------------------------------------------------------------------

const MAX_LISTED = 12;

function describeValues(values: readonly (Expected | undefined)[]): string {
  const present = values.filter((v): v is Expected => v !== null && v !== undefined);
  const nullable = present.length < values.length;
  let kind: string;
  if (present.length === 0) kind = 'null';
  else if (present.every((v) => typeof v === 'number')) kind = 'a number';
  else if (present.every((v) => typeof v === 'boolean')) kind = 'true or false';
  else if (present.every((v) => typeof v === 'string')) {
    const distinct = [...new Set(present as string[])];
    kind =
      distinct.length <= MAX_LISTED && distinct.every((s) => s.length <= 60)
        ? `one of ${distinct.map((s) => JSON.stringify(s)).join(', ')}`
        : 'a short text';
  } else if (present.every((v) => Array.isArray(v))) kind = 'a list of values';
  else if (present.every((v) => isObject(v))) kind = 'an object';
  else kind = 'a value';
  return nullable && kind !== 'null' ? `${kind}, or null when it does not apply` : kind;
}

/**
 * The answer's shape, worked out from every task's expected answer (never one task's own): the same words for every task and both
 * ways of asking, so the only difference between the two is the XO. For object answers, each field with the kind of value it takes
 * (the values themselves only when the suite uses a short list of them, as an answer from a set must name the set).
 */
export function answerShape(tasks: readonly SuiteTask[]): { readonly form: string; readonly fields: string } {
  const all = tasks.map((t) => t.expected);
  if (all.length > 0 && all.every((v) => isObject(v))) {
    const keys: string[] = [];
    for (const v of all)
      for (const k of Object.keys(v as object)) if (!keys.includes(k) && keys.length < SUITE_LIMITS.maxFields) keys.push(k);
    const lines = keys.map((k) => `${JSON.stringify(k)}: ${describeValues(all.map((v) => (v as Record<string, Expected>)[k]))}`);
    return { form: 'one JSON object with exactly the fields listed in "fields"', fields: lines.join('\n').slice(0, 4000) };
  }
  return { form: `one value: ${describeValues(all)}`, fields: '' };
}

// ---- scoring ------------------------------------------------------------------------------------------------------------------

function evenText(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .trim()
    .replace(/[.!?;:,'"`’”]+$/u, '')
    .replace(/^['"`‘“]+/u, '')
    .trim();
}

/** A number written plainly, with thousands separators, a currency sign or a percent sign; undefined for anything else. */
function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const s = v
    .trim()
    .replace(/^[\p{Sc}]\s?|\s?[\p{Sc}]$/u, '')
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
    .replace(/%$/, '');
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function asBoolean(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v !== 'string') return undefined;
  const s = evenText(v);
  if (s === 'true' || s === 'yes') return true;
  if (s === 'false' || s === 'no') return false;
  return undefined;
}

const NONE = new Set(['', 'null', 'none', 'n/a', 'na', 'not applicable']);

/** Whether an answer gives the expected value (see the module comment for what counts as the same). */
export function sameValue(expected: Expected, got: unknown): boolean {
  if (expected === null) return got === null || got === undefined || (typeof got === 'string' && NONE.has(evenText(got)));
  if (typeof expected === 'number') {
    const n = asNumber(got);
    return n !== undefined && Math.abs(n - expected) <= 1e-9 * Math.max(1, Math.abs(expected));
  }
  if (typeof expected === 'boolean') return asBoolean(got) === expected;
  if (typeof expected === 'string') {
    if (got === null || got === undefined || typeof got === 'object') return false;
    const e = asNumber(expected);
    const g = asNumber(got);
    if (e !== undefined && g !== undefined) return Math.abs(g - e) <= 1e-9 * Math.max(1, Math.abs(e));
    return evenText(expected) === evenText(String(got));
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(got) || got.length !== expected.length) return false;
    const left = [...got];
    for (const e of expected) {
      const at = left.findIndex((g) => sameValue(e, g));
      if (at < 0) return false;
      left.splice(at, 1);
    }
    return true;
  }
  const exp = expected as Readonly<Record<string, Expected>>;
  if (!isObject(got)) return false;
  return Object.keys(exp).every((k) => sameValue(exp[k]!, fieldOf(got, k)));
}

/** A field of the answer by its name, or by the same name evened out (a model may write "Payout USD" for "payout_usd"). */
function fieldOf(got: Record<string, unknown>, key: string): unknown {
  if (key in got) return got[key];
  const want = evenText(key).replace(/[^\p{L}\p{N}]+/gu, '');
  const match = Object.keys(got).find((k) => evenText(k).replace(/[^\p{L}\p{N}]+/gu, '') === want);
  return match === undefined ? undefined : got[match];
}

export interface Score {
  readonly correct: boolean;
  /** For an object answer: the fields right and the fields asked. */
  readonly fields?: { readonly right: number; readonly of: number };
}

export function scoreAnswer(expected: Expected, got: unknown): Score {
  if (isObject(expected)) {
    const keys = Object.keys(expected);
    const right = isObject(got) ? keys.filter((k) => sameValue(expected[k]!, fieldOf(got, k))).length : 0;
    return { correct: right === keys.length, fields: { right, of: keys.length } };
  }
  return { correct: sameValue(expected, got) };
}

/**
 * The answer in a model's reply: the `answer` of the first JSON object in it (code fences and words around it allowed). Undefined
 * when there is none, so a reply that is not the agreed shape is never scored as a guess.
 */
export function answerOf(reply: string): { readonly found: true; readonly answer: unknown } | { readonly found: false } {
  const t = reply.replace(/```(?:json)?/gi, '').trim();
  for (let start = t.indexOf('{'); start >= 0; start = t.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < t.length; i++) {
      const c = t[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          const v = JSON.parse(t.slice(start, i + 1)) as unknown;
          if (isObject(v) && 'answer' in v) return { found: true, answer: v['answer'] };
        } catch {
          /* not JSON here; try the next brace */
        }
        break;
      }
    }
  }
  return { found: false };
}

/**
 * Whether the task's own words were in what the XO gave the model for it (its worked examples or knowledge): such a task measures
 * recall, not expertise, so it is left out of both scores and counted. Whole text from 24 characters, or any 12 words in a row.
 */
export function taskSeenIn(input: string, given: string): boolean {
  const even = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const a = even(input);
  const b = even(given);
  if (a.length >= 24 && b.includes(a)) return true;
  const words = a.split(' ');
  for (let i = 0; i + 12 <= words.length; i++) if (b.includes(words.slice(i, i + 12).join(' '))) return true;
  return false;
}
