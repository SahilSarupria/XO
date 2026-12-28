/** ADR 0152 — the plan as an Excel file: a row for each step, with its days as they stand now. */
import { excel, type SheetOut } from '@xo/list-work';
import { standsWords } from '@xo/roads';
import type { RoadShown, StepShown } from './view.js';

const STATE: Readonly<Record<StepShown['state'], string>> = {
  done: 'Done',
  going: 'Under way',
  next: 'Can begin',
  later: 'Waits',
  due: 'Not heard of since',
  late: 'Too late for the day',
  stuck: 'Stuck',
};
export function roadFile(r: RoadShown): { readonly name: string; readonly bytes: Buffer } {
  const title = new Map(r.steps.map((s) => [s.id, s.title]));
  const steps = r.steps.filter((s) => s.off !== true);
  const plan: SheetOut = {
    name: 'Plan',
    head: [
      ...(r.parts.length > 0 ? ['Part'] : []),
      'Step',
      'Who',
      'Begins',
      'Done by',
      'Working days',
      'Waits for',
      'At the latest',
      'How it stands',
    ],
    rows: steps.map((s) => [
      ...(r.parts.length > 0 ? [s.part ?? ''] : []),
      s.title,
      s.who.join(', '),
      s.from,
      s.to,
      String(s.days),
      s.after
        .map((l) => title.get(l.on) ?? '')
        .filter((x) => x !== '')
        .join('; '),
      s.latest,
      s.state === 'stuck' ? `Stuck: ${s.stuck ?? ''}` : STATE[s.state],
    ]),
  };
  const about: SheetOut = {
    name: 'The day',
    head: ['What', 'How it is'],
    rows: [
      ['Plan', r.name],
      ['The day', r.day ?? 'not set'],
      ['All done, as it stands', r.finish],
      ['Time', r.day === undefined ? '' : standsWords(r)],
      ['Steps done', `${r.count.done} of ${r.count.of}`],
      ['As of', r.today],
    ],
  };
  const called =
    r.name
      .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Plan';
  return { name: `${called}.xlsx`, bytes: excel([plan, about]) };
}
