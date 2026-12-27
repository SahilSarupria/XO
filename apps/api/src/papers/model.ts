/**
 * ADR 0144 — what the words beside a value do not settle, asked of the workspace's model where one may read documents. It is asked only for
 * what is missing or a guess; each answer comes with the words it rests on, and counts only when those words stand on the paper and say it.
 * It is then shown there, and a person says whether it is what the column asks for.
 */
import { readDocumentFields, type DocumentSchema, type FieldType } from '@xo/document-fields';
import { know, placeOf, spotOf, type Want } from '@xo/papers';
import { governedFieldModel } from '../document-fields/model.js';
import type { Where } from '../ways/service.js';
import { cellKey, type Helper } from './service.js';
import { wordsOf, type CellKept, type PaperTable } from './store.js';

const TYPE: Readonly<Record<string, FieldType>> = {
  date: 'date',
  money: 'money',
  number: 'number',
  percent: 'percent',
  code: 'identifier',
};
const MOST = 12;
export const papersHelper =
  (env: Readonly<Record<string, string | undefined>>): Helper =>
  async (c: Where, t: PaperTable): Promise<PaperTable> => {
    if (t.lines) return t;
    let rows = t.rows;
    let asked = 0;
    const tried = new Set(t.tried ?? []);
    for (const row of t.rows) {
      const open = row.cells.flatMap((x, i) =>
        (x === null || x.doubt === 'guess') &&
        t.columns[i]?.want !== undefined &&
        !(cellKey(row.paper, t.columns[i]!) in t.settled) &&
        !tried.has(cellKey(row.paper, t.columns[i]!))
          ? [i]
          : [],
      );
      const paper = t.papers.find((p) => p.sourceId === row.paper);
      if (open.length === 0 || paper === undefined || asked >= MOST) continue;
      const governed = await governedFieldModel({
        workspace: c.workspace,
        dataConfig: c.dataConfig,
        env,
        sourceId: paper.sourceId,
        schemaId: 'papers.columns',
      });
      if ('unavailable' in governed) return t;
      const w = await wordsOf(c, paper);
      if (w === undefined) continue;
      asked++;
      for (const i of open) tried.add(cellKey(row.paper, t.columns[i]!));
      const k = know(paper.sourceId, w);
      const text = k.laid.lines.map((l) => l.text).join('\n');
      const reading = await readDocumentFields({ text }, schemaFor(open.map((i) => t.columns[i]!.want!)), {
        model: governed.model,
        maxModelChars: governed.maxChars,
      });
      const cells = [...row.cells];
      open.forEach((i, n) => {
        const r = reading.fields[`c${n}`];
        if (r === undefined || r.via !== 'model') return;
        const at = placeOf(k, r.quote) ?? placeOf(k, r.value);
        if (at === undefined) return;
        const kind = t.columns[i]!.kind;
        const next: CellKept = {
          value: r.value,
          text: r.quote.slice(0, 200),
          kind: kind === 'any' ? (typeof r.value === 'number' ? 'number' : 'text') : kind,
          spot: spotOf(at.words, at.page),
          doubt: 'guess',
          by: 'model',
        };
        cells[i] = next;
      });
      rows = rows.map((x) => (x === row ? { ...x, cells } : x));
    }
    return asked === 0 ? t : { ...t, rows, tried: [...tried].slice(-5000) };
  };
const schemaFor = (wants: readonly Want[]): DocumentSchema => ({
  id: 'papers.columns',
  version: 1,
  label: 'A paper',
  description: 'A paper of any kind, of which only some values are wanted.',
  fields: wants.map((w, n) => ({ name: `c${n}`, type: TYPE[w.kind] ?? 'text', label: w.title })),
  tables: [],
  checks: [],
});
