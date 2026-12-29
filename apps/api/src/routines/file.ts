/** ADR 0170 — everything that was gone through, as an Excel file: a row for each time, a column for each step. */
import { excel, type SheetOut } from '@xo/list-work';
import { answerWords, asksWords, limitWords, type Step } from '@xo/routines';
import type { Done, KeptRoutine } from './store.js';
import { clockAt, handsOf } from './view.js';

export function routineFile(r: KeptRoutine, d: Done): { readonly name: string; readonly bytes: Buffer } {
  const runs = [...d.runs].sort((a, b) => b.day.localeCompare(a.day) || b.at.localeCompare(a.at));
  // steps that are on the list no more stand behind those that are
  const steps = new Map<string, Step>(r.steps.map((s) => [s.id, s]));
  for (const x of runs) for (const s of d.stepsOf(x)) if (!steps.has(s.id) && x.answers[s.id] !== undefined) steps.set(s.id, s);
  const cols = [...steps.values()];
  const each = runs.some((x) => x.for !== undefined);
  const days: SheetOut = {
    name: 'Days',
    head: [
      'Day',
      ...(each ? ['For'] : []),
      'Done by',
      'Finished',
      ...cols.map((s) => `${s.text}${s.kind === 'number' && s.unit !== undefined ? ` (${s.unit})` : ''}`),
      'Noticed',
    ],
    rows: runs.map((x) => {
      const end = x.done === undefined ? undefined : clockAt(r.timezone, new Date(x.done));
      return [
        x.day,
        ...(each ? [x.for ?? ''] : []),
        handsOf(x).join(', '),
        end === undefined ? 'not finished' : `${end.day} ${end.time}`,
        ...cols.map((s) => {
          const a = x.answers[s.id];
          return a === undefined
            ? ''
            : a.skipped === undefined && s.kind === 'number' && a.value !== undefined
              ? a.value
              : answerWords(s, a);
        }),
        cols
          .flatMap((s) => {
            const a = x.answers[s.id];
            return a?.odd === true || a?.note !== undefined ? [`${s.text}${a.note !== undefined ? `: ${a.note}` : ''}`] : [];
          })
          .join('; '),
      ];
    }),
  };
  const list: SheetOut = {
    name: 'Steps',
    head: ['No', 'Part', 'Step', 'Answered with', 'Should be', 'How', 'If not'],
    rows: r.steps.map((s, i) => [String(i + 1), s.part ?? '', s.text, asksWords(s), limitWords(s), s.note ?? '', s.otherwise ?? '']),
  };
  const raised: SheetOut = {
    name: 'Raised',
    head: ['Day', 'By', 'At', 'What', 'Answer'],
    rows: [...r.matters]
      .reverse()
      .map((m) => [
        m.day,
        m.who ?? '',
        m.about ?? '',
        [m.shown, m.text].filter((x) => x !== undefined && x !== '').join('. '),
        m.answer?.text ?? '',
      ]),
  };
  const called =
    r.name
      .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Routine';
  return { name: `${called}.xlsx`, bytes: excel([days, list, ...(r.matters.length > 0 ? [raised] : [])]) };
}
