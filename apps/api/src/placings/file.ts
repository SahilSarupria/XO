/** ADR 0148 — the plan as an Excel file: as it hangs on a wall, each one with theirs, and one row for each, to go on with. */
import { excel, type SheetOut } from '@xo/list-work';
import { timeWords } from '@xo/placing';
import type { PlacingNow } from './view.js';

export function planFile(p: PlacingNow): { readonly name: string; readonly bytes: Buffer } {
  const label = new Map(p.folk.map((f) => [f.id, f.label]));
  const names = (ids: readonly string[]) => ids.map((i) => label.get(i) ?? 'Somebody');
  const spec = p.spec;
  const cell = (x: PlacingNow['places'][number]) => [...names(x.here), ...(x.missing > 0 ? [`${x.missing} still open`] : [])].join(', ');
  const wall: SheetOut =
    spec.kind === 'shifts'
      ? {
          name: 'Plan',
          head: ['', ...p.cols.map((c) => `${c.label} ${c.sub ?? ''}`.trim())],
          rows: (p.rows.length > 0 ? p.rows : [{ name: '' }]).map((r) => [
            `${r.name}${'sub' in r && r.sub !== undefined ? ` ${r.sub}` : ''}`.trim() || 'Who',
            ...p.cols.map((c) => {
              const x = p.places.find((y) => y.col === c.id && (y.row ?? '') === r.name);
              return x === undefined ? '' : cell(x);
            }),
          ]),
        }
      : {
          name: 'Plan',
          head: [spec.kind === 'groups' ? (spec.word ?? 'Group') : spec.kind === 'share' ? 'Who' : 'When', 'Who is there'].map((h, i) =>
            spec.kind === 'share' && i === 1 ? 'What is theirs' : h,
          ),
          rows: p.places.map((x) => [x.words, cell(x)]),
        };
  const theirs: SheetOut = {
    name: 'Each one',
    head: ['Name', 'How many', 'Where'],
    rows: p.folk.map((f) => {
      const mine = p.places.filter((x) => x.here.includes(f.id));
      return [f.label, String(mine.length), mine.map((x) => x.words).join('; ')];
    }),
  };
  const part = (name: string | undefined) => (spec.parts ?? []).find((x) => (x.name ?? '') === (name ?? ''));
  const rows: SheetOut = {
    name: 'Rows',
    head: [
      'Name',
      ...(p.places.some((x) => x.day !== undefined) ? ['Day', 'From', 'To'] : []),
      spec.kind === 'groups' ? (spec.word ?? 'Group') : 'Place',
    ],
    rows: p.places.flatMap((x) =>
      names(x.here).map((n) => {
        const q = part(x.row);
        const at =
          spec.kind === 'slots'
            ? [x.row ?? '', '']
            : [q?.from !== undefined ? timeWords(q.from) : '', q?.to !== undefined ? timeWords(q.to) : ''];
        return [n, ...(p.places.some((y) => y.day !== undefined) ? [x.day ?? '', ...at] : []), x.day !== undefined ? (x.row ?? '') : x.col];
      }),
    ),
  };
  const called =
    p.name
      .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Plan';
  return { name: `${called}.xlsx`, bytes: excel([wall, theirs, rows]) };
}
