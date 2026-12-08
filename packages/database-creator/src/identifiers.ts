/**
 * SQL identifiers XO creates. Every name is lower-case ASCII letters, digits and underscores, so it can be quoted safely and never needs
 * escaping. A raw header or sheet name is turned into one of these, and the mapping is kept so every column still says where it came from.
 */

/** Words that cannot be used as bare or quoted identifiers in SQLite without trouble; a column with one of them gets a suffix. */
const RESERVED = new Set(
  (
    'abort action add after all alter and as asc attach autoincrement before begin between by cascade case cast check collate column commit ' +
    'conflict constraint create cross current default deferrable delete desc distinct drop each else end escape except exclusive exists explain ' +
    'false fail for foreign from full glob group having if ignore immediate in index indexed initially inner insert instead intersect into is ' +
    'isnull join key left like limit match natural no not notnull null of offset on or order outer plan pragma primary query raise references ' +
    'regexp reindex release rename replace restrict right rollback row savepoint select set table temp temporary then to transaction trigger ' +
    'true union unique update using vacuum values view virtual when where with without rowid'
  ).split(' '),
);

const MAX_LENGTH = 60;

/** A safe identifier for `raw`, not already in `taken` (which is updated). `fallback` names an empty or unusable header. */
export function sqlIdentifier(raw: string, taken: Set<string>, fallback: string): string {
  let base = raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_LENGTH)
    .replace(/_+$/g, '');
  if (base === '') base = fallback;
  if (/^[0-9]/.test(base)) base = `c_${base}`;
  if (RESERVED.has(base)) base = `${base}_col`;
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base}_${n}`;
  taken.add(name);
  return name;
}

/** The identifier quoted for SQL. Safe only for names from `sqlIdentifier`. */
export function quoted(name: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`not a planned identifier: ${name}`);
  return `"${name}"`;
}
