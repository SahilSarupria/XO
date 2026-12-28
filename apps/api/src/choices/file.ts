/** ADR 0156 — the choice as an Excel file: the options side by side, how each price came about, and what was decided and why. */
import { excel, type SheetOut } from '@xo/list-work';
import type { ChoiceShown } from './view.js';

const COUNTS = ['no', 'a little', 'yes', 'a lot'] as const;
export function choiceFile(r: ChoiceShown): { readonly name: string; readonly bytes: Buffer } {
  const side: SheetOut = {
    name: 'Side by side',
    head: ['What', 'Counts', ...r.options.map((o) => o.name)],
    rows: r.aspects.map((a) => [
      `${a.name}${a.unit !== undefined ? ` (${a.unit})` : ''}`,
      a.must !== undefined ? `${COUNTS[a.counts]}; ${a.must.words}` : COUNTS[a.counts],
      ...r.options.map((o) => (a.id === 'cost' ? (o.cost?.words ?? '') : (o.cells[a.id]?.words ?? 'not said'))),
    ]),
  };
  const price: SheetOut = {
    name: 'What it costs',
    head: ['Option', 'For', 'Amount', 'Paid', 'Tax', 'Comes to', 'As it was said'],
    rows: r.options.flatMap((o) =>
      o.parts.map((p) => [
        o.name,
        p.label,
        p.words,
        p.per,
        p.off === true ? 'not counted' : p.tax === 'in' ? 'in it' : p.tax === 'out' ? 'on top' : 'not said',
        p.sum ?? '',
        p.said ?? '',
      ]),
    ),
  };
  const about: SheetOut = {
    name: 'The decision',
    head: ['What', 'How it is'],
    rows: [
      ['Choice', r.name],
      ['Worked out', r.for],
      ['As it stands', r.says],
      ['Decided', r.decided === undefined ? 'not yet' : `${r.decided.name}, ${r.decided.at.slice(0, 10)}`],
      ['Because', r.decided?.why ?? ''],
      ...r.views.map((v) => [
        `${v.who} would take`,
        `${r.options.find((o) => o.id === v.pick)?.name ?? 'no word'}${v.why !== undefined ? `: ${v.why}` : ''}`,
      ]),
      ['As of', r.today],
    ],
  };
  const called =
    r.name
      .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Choice';
  return { name: `${called}.xlsx`, bytes: excel(price.rows.length > 0 ? [side, price, about] : [side, about]) };
}
