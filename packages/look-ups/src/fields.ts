/**
 * ADR 0130 — what a look-up asks for, read from the description the app gives of it (JSON Schema), as fields a person can fill in; and
 * what they filled in, as the app takes it. A part XO does not understand is asked for as JSON, never guessed at. The app checks what it
 * is sent as well: this is so that a person hears of a mistake before the app does.
 */
type Rec = Readonly<Record<string, unknown>>;
export type Json = string | number | boolean | null | readonly Json[] | { readonly [k: string]: Json };
const rec = (v: unknown): Rec => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

export interface Field {
  readonly name: string;
  readonly title: string;
  readonly about?: string;
  readonly kind: 'words' | 'number' | 'yes_no' | 'choice' | 'day' | 'time' | 'words_list' | 'json';
  readonly needed: boolean;
  readonly choices?: readonly string[];
  /** What the app uses when it is left out. */
  readonly usual?: string;
  readonly whole?: true;
}
/** One schema, with what it points to put in and "or nothing" taken off. */
function plain(root: Rec, s: unknown, depth = 0): Rec {
  let v = rec(s);
  if (depth > 8) return {};
  const ref = str(v['$ref']);
  if (ref !== undefined) {
    let at: unknown = root;
    for (const part of ref
      .replace(/^#\/?/, '')
      .split('/')
      .filter((x) => x !== ''))
      at = rec(at)[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    const { $ref: _r, ...rest } = v;
    v = { ...plain(root, at, depth + 1), ...rest };
  }
  const either = [v['anyOf'], v['oneOf']].find((x): x is unknown[] => Array.isArray(x));
  if (either !== undefined) {
    const some = either.map((x) => plain(root, x, depth + 1)).filter((x) => x['type'] !== 'null');
    if (some.length === 1)
      return {
        ...some[0],
        ...(v['description'] !== undefined ? { description: v['description'] } : {}),
        ...(v['title'] !== undefined ? { title: v['title'] } : {}),
        ...(v['default'] !== undefined ? { default: v['default'] } : {}),
      };
    // a list of single values is a choice
    if (some.length > 1 && some.every((x) => x['const'] !== undefined)) return { ...v, type: 'string', enum: some.map((x) => x['const']) };
    return { ...v, type: 'mixed' };
  }
  if (Array.isArray(v['type'])) {
    const types = v['type'].filter((t) => t !== 'null');
    return { ...v, type: types.length === 1 ? types[0] : 'mixed' };
  }
  return v;
}
const DAY = /(?:^|[_\s-])(?:date|day|since|until|from|to|before|after|start|end)(?:$|[_\s-])/i;
const spaced = (n: string) =>
  n
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
export function fieldsOf(schema: Rec): Field[] {
  const top = plain(schema, schema);
  const needed = new Set(Array.isArray(top['required']) ? top['required'] : []);
  return Object.entries(rec(top['properties']))
    .slice(0, 60)
    .map(([name, raw]): Field => {
      const s = plain(schema, raw);
      const items = plain(schema, s['items']);
      const all = Array.isArray(s['enum']) ? s['enum'].filter((x) => typeof x === 'string' || typeof x === 'number') : undefined;
      const [type, format] = [s['type'], str(s['format'])];
      const words = spaced(name);
      const kind: Field['kind'] =
        all !== undefined && all.length > 0 && (type === 'string' || type === undefined)
          ? 'choice'
          : type === 'boolean'
            ? 'yes_no'
            : type === 'number' || type === 'integer'
              ? 'number'
              : type === 'array' && (items['type'] === 'string' || items['type'] === undefined)
                ? 'words_list'
                : type === 'string' || (type === undefined && Object.keys(rec(s['properties'])).length === 0)
                  ? format === 'date' ||
                    (format === undefined && DAY.test(` ${words} `) && /YYYY-MM-DD|ISO ?8601 date/i.test(str(s['description']) ?? ''))
                    ? 'day'
                    : format === 'date-time'
                      ? 'time'
                      : 'words'
                  : 'json';
      const title = str(s['title']) ?? words;
      const about = str(s['description']);
      const usual = s['default'];
      return {
        name,
        title: `${title.charAt(0).toUpperCase()}${title.slice(1)}`.slice(0, 80),
        ...(about !== undefined ? { about: about.replace(/\s+/g, ' ').slice(0, 300) } : {}),
        kind,
        needed: needed.has(name),
        ...(kind === 'choice' ? { choices: all!.map(String).slice(0, 100) } : {}),
        ...(usual !== undefined && usual !== null && usual !== ''
          ? { usual: (typeof usual === 'object' ? JSON.stringify(usual) : String(usual)).slice(0, 80) }
          : {}),
        ...(type === 'integer' ? { whole: true as const } : {}),
      };
    })
    .sort((a, b) => Number(b.needed) - Number(a.needed));
}

/** What a person filled in, by field; a day may be said from today on: `{today}`, `{today-7}`, `{month}`. */
export type Filled = Readonly<Record<string, string>>;
export const FILLED_LIMITS = { fields: 60, value: 4000 } as const;
const FROM_TODAY = /\{(today|month|year)(?:\s*([+-])\s*(\d{1,4}))?\}/g;
export const movesWithTime = (v: string): boolean => new RegExp(FROM_TODAY.source).test(v);
/** The day a value that moves with time says today, as `2026-12-26`. */
export function daysIn(v: string, today: string): string {
  return v.replace(FROM_TODAY, (_m, what: string, sign: string | undefined, n: string | undefined) => {
    const [y, m, d] = today.split('-').map(Number) as [number, number, number];
    const by = (sign === '-' ? -1 : 1) * Number(n ?? 0);
    const at = what === 'today' ? Date.UTC(y, m - 1, d + by) : what === 'month' ? Date.UTC(y, m - 1 + by, 1) : Date.UTC(y + by, 0, 1);
    return new Date(at).toISOString().slice(0, 10);
  });
}
export type Args =
  | { readonly ok: true; readonly args: Readonly<Record<string, Json>> }
  | { readonly ok: false; readonly field: string; readonly problem: string };
/** The same as the app takes it, for one day. What was left empty is left out. */
export function argsOf(fields: readonly Field[], filled: Filled, today: string): Args {
  const args: Record<string, Json> = {};
  const wrong = (f: Field, problem: string): Args => ({ ok: false, field: f.name, problem });
  for (const f of fields) {
    const raw = (filled[f.name] ?? '').trim();
    if (raw === '') {
      if (f.needed && f.usual === undefined) return wrong(f, 'is needed');
      continue;
    }
    const v = daysIn(raw, today);
    switch (f.kind) {
      case 'number': {
        const n = Number(v.replace(/,/g, ''));
        if (!Number.isFinite(n)) return wrong(f, 'is a number');
        if (f.whole === true && !Number.isInteger(n)) return wrong(f, 'is a whole number');
        args[f.name] = n;
        break;
      }
      case 'yes_no':
        if (!/^(?:yes|no|true|false)$/i.test(v)) return wrong(f, 'is yes or no');
        args[f.name] = /^(?:yes|true)$/i.test(v);
        break;
      case 'choice':
        if (!f.choices!.includes(v)) return wrong(f, 'is one of its choices');
        args[f.name] = v;
        break;
      case 'day':
        if (!/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v))) return wrong(f, 'is a day');
        args[f.name] = v;
        break;
      case 'time': {
        const t = Date.parse(v);
        if (Number.isNaN(t)) return wrong(f, 'is a day or a time');
        args[f.name] = new Date(t).toISOString();
        break;
      }
      case 'words_list':
        args[f.name] = v
          .split(/\n|,/)
          .map((x) => x.trim())
          .filter((x) => x !== '');
        break;
      case 'json':
        try {
          args[f.name] = JSON.parse(v) as Json;
        } catch {
          return wrong(f, 'is written as JSON');
        }
        break;
      default:
        args[f.name] = v;
    }
  }
  return { ok: true, args };
}
