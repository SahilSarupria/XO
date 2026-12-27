/**
 * G7 — message templates: a subject and a body that vary per item, with fields, formats, fallbacks and conditions. No code
 * runs: a template is text with a few marked places, read the same way every time.
 *
 *   {Column}                 the row's value
 *   {Column|text}            the value, or `text` when the row leaves it empty
 *   {Column:format}          upper, lower, title, money (1,234.50), number (1,234), date (3 May 2026), date_short (3 Aug 2026),
 *                            date_us (May 3, 2026), date_iso (2026-05-03)
 *   {#if Column} … {else} … {/if}            when the column has a value
 *   {#if Column = value} … {/if}             also !=, >, <, >=, <=, contains ("value" may be quoted)
 *   {#unless Column} … {/unless}
 *   {#each} … {/each}        G2b: once per row of the message's group (one email per client listing each of their rows)
 *   {count}                  how many rows the message covers
 *
 * A field the template needs where it is used (not inside a branch that is not taken, and without a fallback) that the row leaves
 * empty is reported as missing: the item is held with that reason, never sent with a hole in it. Names are matched as the list
 * writes them, ignoring case and spacing.
 */

export type TemplateNode =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'field'; readonly name: string; readonly format?: Format; readonly fallback?: string }
  | {
      readonly kind: 'if';
      readonly negate: boolean;
      readonly cond: Condition;
      readonly then: TemplateNode[];
      readonly else: TemplateNode[];
    }
  | { readonly kind: 'each'; readonly body: TemplateNode[] };

export type Format = 'upper' | 'lower' | 'title' | 'money' | 'number' | 'date' | 'date_short' | 'date_us' | 'date_iso';
const FORMATS: ReadonlySet<string> = new Set(['upper', 'lower', 'title', 'money', 'number', 'date', 'date_short', 'date_us', 'date_iso']);

export interface Condition {
  readonly name: string;
  readonly op?: '=' | '!=' | '>' | '<' | '>=' | '<=' | 'contains';
  readonly value?: string;
}

export type ParsedTemplate =
  { readonly ok: true; readonly nodes: TemplateNode[]; readonly fields: string[] } | { readonly ok: false; readonly problem: string };

const TOKEN = /\{([^{}]{1,120})\}/g;
const COND = /^\s*(.+?)\s*(?:(!=|>=|<=|=|>|<|\bcontains\b)\s*(?:"([^"]*)"|'([^']*)'|(.+?)))?\s*$/i;

function condition(src: string): Condition | undefined {
  const m = COND.exec(src);
  if (m === null) return undefined;
  const name = m[1]!.trim();
  if (name === '') return undefined;
  if (m[2] === undefined) return { name };
  return { name, op: m[2].toLowerCase() as NonNullable<Condition['op']>, value: (m[3] ?? m[4] ?? m[5] ?? '').trim() };
}

/** Reads a template, or says what is wrong with it (an unclosed condition, an unknown format). */
export function parseTemplate(t: string): ParsedTemplate {
  const root: TemplateNode[] = [];
  const stack: {
    then: TemplateNode[];
    else?: TemplateNode[];
    inElse: boolean;
    closer: string;
  }[] = [];
  const fields = new Set<string>();
  const out = (): TemplateNode[] => {
    const top = stack[stack.length - 1];
    return top === undefined ? root : top.inElse ? top.else! : top.then;
  };
  let at = 0;
  for (const m of t.matchAll(TOKEN)) {
    if (m.index! > at) out().push({ kind: 'text', text: t.slice(at, m.index) });
    at = m.index! + m[0].length;
    const inner = m[1]!.trim();
    const open = /^#(if|unless)\s+(.+)$/i.exec(inner);
    if (open !== null) {
      const cond = condition(open[2]!);
      if (cond === undefined) return { ok: false, problem: `“${m[0]}” names no column to test` };
      fields.add(cond.name);
      const node = { kind: 'if' as const, negate: open[1]!.toLowerCase() === 'unless', cond, then: [], else: [] };
      out().push(node);
      stack.push({ then: node.then, else: node.else, inElse: false, closer: `/${open[1]!.toLowerCase()}` });
      continue;
    }
    if (/^#each$/i.test(inner)) {
      if (stack.some((x) => x.closer === '/each')) return { ok: false, problem: '“{#each}” inside another “{#each}”' };
      const node = { kind: 'each' as const, body: [] as TemplateNode[] };
      out().push(node);
      stack.push({ then: node.body, inElse: false, closer: '/each' });
      continue;
    }
    if (/^else$/i.test(inner)) {
      const top = stack[stack.length - 1];
      if (top === undefined || top.inElse || top.else === undefined) return { ok: false, problem: '“{else}” with no “{#if …}” before it' };
      top.inElse = true;
      continue;
    }
    if (/^\/(if|unless|each)$/i.test(inner)) {
      const top = stack.pop();
      if (top === undefined || top.closer !== inner.toLowerCase()) return { ok: false, problem: `“${m[0]}” closes nothing that is open` };
      continue;
    }
    if (inner.startsWith('#') || inner.startsWith('/')) return { ok: false, problem: `“${m[0]}” is not something a template understands` };
    const bar = inner.indexOf('|');
    const head = bar >= 0 ? inner.slice(0, bar) : inner;
    const fallback = bar >= 0 ? inner.slice(bar + 1) : undefined;
    const colon = head.lastIndexOf(':');
    const fmt =
      colon > 0
        ? head
            .slice(colon + 1)
            .trim()
            .toLowerCase()
        : undefined;
    const name = (fmt !== undefined && FORMATS.has(fmt) ? head.slice(0, colon) : head).trim();
    if (fmt !== undefined && FORMATS.has(fmt) === false && colon > 0 && /^[a-z_]+$/.test(fmt))
      return { ok: false, problem: `“${m[0]}”: “${fmt}” is not a format (use ${[...FORMATS].join(', ')})` };
    if (name === '') return { ok: false, problem: `“${m[0]}” names no column` };
    fields.add(name);
    out().push({
      kind: 'field',
      name,
      ...(fmt !== undefined && FORMATS.has(fmt) ? { format: fmt as Format } : {}),
      ...(fallback !== undefined ? { fallback } : {}),
    });
  }
  if (at < t.length) out().push({ kind: 'text', text: t.slice(at) });
  if (stack.length > 0) return { ok: false, problem: `“{#${stack[stack.length - 1]!.closer.slice(1)} …}” is never closed` };
  return { ok: true, nodes: root, fields: [...fields] };
}

const num = (s: string): number | undefined => {
  const c = s.replace(/[,\s₹$€£]|rs\.?|inr/gi, '');
  return /^-?\d+(\.\d+)?$/.test(c) ? Number(c) : undefined;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function formatted(v: string, f: Format | undefined): string {
  switch (f) {
    case undefined:
      return v;
    case 'upper':
      return v.toUpperCase();
    case 'lower':
      return v.toLowerCase();
    case 'title':
      return v.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_a, p: string, c: string) => p + c.toUpperCase());
    case 'money': {
      const n = num(v);
      return n === undefined ? v : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    case 'number': {
      const n = num(v);
      return n === undefined ? v : n.toLocaleString('en-IN');
    }
    case 'date':
    case 'date_short':
    case 'date_us':
    case 'date_iso': {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
      if (m === null) return v;
      const month = MONTHS[Number(m[2]) - 1] ?? m[2]!;
      const day = Number(m[3]);
      if (f === 'date_iso') return m[0];
      if (f === 'date_us') return `${month} ${day}, ${m[1]}`;
      return `${day} ${f === 'date_short' ? month.slice(0, 3) : month} ${m[1]}`;
    }
  }
}

function holds(c: Condition, value: string): boolean {
  const v = value.trim();
  if (c.op === undefined) return v !== '' && !/^(no|false|0|n)$/i.test(v);
  const want = c.value ?? '';
  const a = num(v);
  const b = num(want);
  switch (c.op) {
    case '=':
      return a !== undefined && b !== undefined ? a === b : v.toLowerCase() === want.toLowerCase();
    case '!=':
      return a !== undefined && b !== undefined ? a !== b : v.toLowerCase() !== want.toLowerCase();
    case 'contains':
      return v.toLowerCase().includes(want.toLowerCase());
    default:
      if (a === undefined || b === undefined) return false;
      return c.op === '>' ? a > b : c.op === '<' ? a < b : c.op === '>=' ? a >= b : a <= b;
  }
}

/**
 * The text for one row, and the fields it needed that the row leaves empty (then the item is held, not sent). `rows` are the
 * rows a grouped message covers, each as a lookup: `{#each}` repeats its body once per row, reading that row; outside it the
 * template reads `value` (the first row). Without `rows`, `{#each}` reads `value` once.
 */
export function renderTemplate(
  nodes: readonly TemplateNode[],
  value: (name: string) => string | undefined,
  rows?: readonly ((name: string) => string | undefined)[],
): { readonly text: string; readonly missing: readonly string[] } {
  const missing = new Set<string>();
  const walk = (ns: readonly TemplateNode[], value: (name: string) => string | undefined): string =>
    ns
      .map((n) => {
        if (n.kind === 'text') return n.text;
        if (n.kind === 'each') return (rows ?? [value]).map((row) => walk(n.body, (k) => row(k) ?? value(k))).join('');
        if (n.kind === 'field') {
          const v = (value(n.name) ?? '').trim();
          if (v === '') {
            if (n.fallback !== undefined) return n.fallback;
            missing.add(n.name);
            return '';
          }
          return formatted(v, n.format);
        }
        const yes = holds(n.cond, value(n.cond.name) ?? '') !== n.negate;
        return walk(yes ? n.then : n.else, value);
      })
      .join('');
  const text = walk(nodes, value);
  return { text, missing: [...missing] };
}
