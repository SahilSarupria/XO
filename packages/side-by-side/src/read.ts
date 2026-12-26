/**
 * ADR 0124 — a result as somebody has it: a table an assistant wrote, cells copied out of a sheet, a CSV, or a list with a dash. Read by
 * shape into rows and columns; nothing in it is guessed at, and a text with no rows in it is not one.
 */
export interface Grid {
  /** Where it was, if it had a name ("Sheet 2"). */
  readonly name?: string;
  /** One for each column; empty where the result gives none. */
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}
export const GRID_LIMITS = { rows: 5000, columns: 60, cell: 2000 } as const;

/** What a writer puts around words to make them bold, a link or code. */
export const bare = (s: string): string =>
  s
    .replace(/\*\*|__|`|~~/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, '; ')
    .replace(/\s+/g, ' ')
    .trim();
const cut = (rows: readonly (readonly string[])[], headers: readonly string[], name?: string): Grid | undefined => {
  const full = rows.map((r) => r.map((c) => bare(c).slice(0, GRID_LIMITS.cell))).filter((r) => r.some((c) => c !== ''));
  const width = Math.min(GRID_LIMITS.columns, Math.max(headers.length, ...full.map((r) => r.length), 0));
  if (full.length === 0 || width === 0) return undefined;
  return {
    ...(name !== undefined ? { name } : {}),
    headers: Array.from({ length: width }, (_, i) => bare(headers[i] ?? '')),
    rows: full.slice(0, GRID_LIMITS.rows).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')),
  };
};
/** Digits, or nothing: what a heading is not. */
const isFigure = (c: string) => /\d/.test(c) && !/[\p{L}]{3,}/u.test(c.replace(/\b(?:rs|inr|usd|eur|gbp|aed)\b/gi, ''));

/** Rows as they stand in a sheet: titles above the table are passed over, and its first full line of words is its headings. */
export function gridOf(rows: readonly (readonly string[])[], name?: string): Grid | undefined {
  const live = rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
  if (live.length === 0) return undefined;
  const filled = (r: readonly string[]) => r.filter((c) => c !== '').length;
  const usual = [...live.slice(0, 200).map(filled)].sort((a, b) => a - b)[Math.floor(Math.min(live.length, 200) / 2)]!;
  const at = live.slice(0, 20).findIndex((r) => filled(r) >= Math.max(1, usual - 1) && filled(r) >= Math.min(2, usual));
  const first = live[Math.max(0, at)]!;
  const heads = !first.some((c) => c !== '' && isFigure(c)) && live.length > Math.max(0, at) + 1 && usual > 1;
  // one column has headings only where the first line is not like the rest: a list of names has none
  return heads ? cut(live.slice(Math.max(0, at) + 1), first, name) : cut(live.slice(Math.max(0, at)), [], name);
}

/** Cells of one line of a file with separators, quotes kept whole. Lines inside quotes are joined before this is called. */
function cellsOf(text: string, sep: string): string[][] {
  const out: string[][] = [];
  let [row, cell, quoted]: [string[], string, boolean] = [[], '', false];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') [cell, i] = [`${cell}"`, i + 1];
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') [quoted, cell] = [true, ''];
    else if (c === sep) [row, cell] = [[...row, cell], ''];
    else if (c === '\n') {
      out.push([...row, cell]);
      [row, cell] = [[], ''];
    } else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length > 0) out.push([...row, cell]);
  return out;
}

const PIPED = /^\s*\|.*\|\s*$|^[^|\n]+(?:\|[^|\n]*)+$/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const piped = (l: string): string[] =>
  l
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, '|').trim());

const ITEM = /^(\s*)(?:[-*•–]|\d{1,4}[.)])\s+(?:\[[ xX]\]\s+)?(\S.*)$/;
/** "Asha Caterers — 45,000 — due 3 Jan", "Asha Caterers: 45,000, due 3 Jan": what a line of a list holds, a piece at a time. */
function pieces(line: string): string[] {
  const l = bare(line);
  const strong = l.split(/\s+[–—|-]{1,2}\s+|:\s+|\s*;\s+|\t+|\s*→\s*/).filter((x) => x.trim() !== '');
  // "January 5, 2026" is one thing said
  const comma = /,\s+(?!\d{4}\b)/;
  const parts = strong.length > 1 ? [strong[0]!, ...strong.slice(1).flatMap((x) => x.split(comma))] : l.split(comma);
  return parts.flatMap((p, i) => {
    // what is said last in brackets is one more thing said; in the middle it belongs to the name before it
    const m = i === parts.length - 1 ? /^(.*\S)\s+\(([^()]+)\)$/.exec(p.trim()) : null;
    return m !== null ? [m[1]!, ...m[2]!.split(comma)] : [p.trim()];
  });
}
const NAMED = /^(\p{L}[^:\n]{0,40}?):\s+(\S.*)$/u;
function listsIn(lines: readonly string[]): Grid[] {
  const out: Grid[] = [];
  let run: { head: string; named: Map<string, string>; indent: number }[] = [];
  const flush = () => {
    if (run.length >= 2) {
      const names = [...new Set(run.flatMap((r) => [...r.named.keys()]))];
      const heads = run.map((r) => (names.length > 0 ? [bare(r.head).replace(/:$/, '')] : pieces(r.head)));
      const width = Math.max(...heads.map((h) => h.length));
      const g = cut(
        run.map((r, i) => [
          ...heads[i]!,
          ...Array.from({ length: width - heads[i]!.length }, () => ''),
          ...names.map((n) => r.named.get(n) ?? ''),
        ]),
        [...Array.from({ length: width }, () => ''), ...names],
      );
      if (g !== undefined) out.push(g);
    }
    run = [];
  };
  for (const l of lines) {
    const m = ITEM.exec(l);
    if (m === null) {
      if (l.trim() !== '') {
        // the rest of the item before it, not the end of the list
        const n = NAMED.exec(l.trim());
        if (run.length > 0 && /^\s{2,}/.test(l)) {
          if (n !== null) run.at(-1)!.named.set(bare(n[1]!), n[2]!);
        } else flush();
      }
      continue;
    }
    const [indent, text] = [m[1]!.replace(/\t/g, '    ').length, m[2]!];
    const last = run.at(-1);
    if (last !== undefined && indent > last.indent) {
      const n = NAMED.exec(bare(text));
      if (n !== null) last.named.set(n[1]!, n[2]!);
      continue;
    }
    run.push({ head: text, named: new Map(), indent });
  }
  flush();
  return out;
}

/** Every table and list in a text. What is written around them is passed over. */
export function gridsIn(text: string): Grid[] {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const out: Grid[] = [];
  const lines = t.split('\n').filter((l) => !/^\s*```/.test(l));
  const rest: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.includes('|') && RULE.test(lines[i + 1] ?? '')) {
      const head = piped(lines[i]!);
      const rows: string[][] = [];
      let j = i + 2;
      for (; j < lines.length && lines[j]!.trim() !== '' && PIPED.test(lines[j]!); j++) rows.push(piped(lines[j]!));
      const g = cut(rows, head);
      if (g !== undefined) out.push(g);
      rest.push('');
      i = j - 1;
    } else rest.push(lines[i]!);
  }
  if (out.length > 0) return [...out, ...listsIn(rest)];
  const lists = listsIn(rest);
  const said = rest.filter((l) => l.trim() !== '');
  for (const sep of ['\t', ',', ';']) {
    // most lines hold the same number of cells, and more than one
    const cells = cellsOf(rest.join('\n').trim(), sep).filter((r) => r.some((c) => c.trim() !== ''));
    const by = new Map<number, number>();
    for (const r of cells) by.set(r.length, (by.get(r.length) ?? 0) + 1);
    const [width = 1, n = 0] = [...by].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [];
    if (width < 2 || cells.length < 2 || n / cells.length < (sep === '\t' ? 0.5 : 0.8) || (lists.length > 0 && sep !== '\t')) continue;
    const g = gridOf(sep === '\t' ? cells : cells.filter((r) => r.length === width));
    if (g !== undefined) return [g];
  }
  if (lists.length > 0) return lists;
  // one thing on each line, and nothing that reads as a sentence
  if (said.length >= 2 && said.every((l) => l.trim().length <= 120 && !/[.!?]$/.test(l.trim()))) {
    const named = said.filter((l) => NAMED.test(bare(l))).length;
    const g = cut(
      said.map((l) => (named * 2 > said.length ? pieces(l) : [l])),
      [],
    );
    if (g !== undefined) return [g];
  }
  return [];
}
