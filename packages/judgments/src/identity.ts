import { createHash } from 'node:crypto';
import type { JudgmentQuestion, JudgmentStep } from './types.js';

const tidy = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim();
const digest = (prefix: string, v: unknown): string =>
  `${prefix}_${createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 24)}`;

/** The same step: the same task, instruction, columns and labels, whatever the spacing. */
export function stepId(s: JudgmentStep): string {
  return digest('js', [s.task, tidy(s.instruction), s.into.map(tidy), (s.labels ?? []).map(tidy)]);
}

/** The same question: the same step about the same values and the same document text. Case matters; spacing does not. */
export function questionId(step: string, q: JudgmentQuestion): string {
  const fields = Object.entries(q.fields)
    .map(([k, v]) => [tidy(k), tidy(v)] as const)
    .filter(([, v]) => v !== '')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return digest('jq', [step, fields, q.text === undefined || q.text.trim() === '' ? null : tidy(q.text)]);
}

export function caseId(runId: string, step: string, row: number): string {
  return digest('jc', [runId, step, row]);
}
