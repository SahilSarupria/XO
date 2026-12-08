/**
 * ADR 0086 — the model arm of the reconciliation benchmark: the model is given every file of the month as text and asked for the
 * same answer the scorer reads. One call per month, temperature 0, no tools. What it costs, takes and sends is measured. An answer
 * that is not the JSON asked for scores as no answer (every record unanswered), and is reported as such.
 */
import type { ModelProvider } from '@xo/ai-core';
import { asText, type BenchMonth, type PartyAnswer } from '../../../../packages/evaluation/sets/reconcile-bench/bench.js';

export const MODEL_ARM_SYSTEM = [
  'You reconcile an insurance broker’s brokerage. The broker’s premium register is the reference: it lists each policy, its insurer and the brokerage due (the "Brokerage Amt" column).',
  'Each insurer sends a statement in its own layout. In each statement, find the column with the brokerage it pays for each policy (not premium, not tax, not sum insured). A row whose first cell is "Total" is a totals row, not a policy.',
  'For each insurer, compare its statement with the register rows of that insurer, policy by policy:',
  '- matched: the same amount on both;',
  '- lower: the statement pays less than the register says (give ours = register amount, theirs = statement amount);',
  '- higher: the statement pays more (give ours and theirs);',
  '- missing: in the register for that insurer but not on its statement;',
  '- unexpected: on the statement but not in the register.',
  'An insurer that has no rows in the register cannot be checked: say checked false and list no records for it. Do not guess.',
  'Amounts in your answer are whole paise (rupees × 100). reportedTotal is the sum of the statement’s policy rows in paise.',
  'Answer with JSON only: {"parties":[{"party":"<insurer name>","checked":true|false,"reportedTotal":<paise>,"records":[{"key":"<policy number as written>","category":"matched|lower|higher|missing|unexpected","ours":<paise>,"theirs":<paise>}]}]}',
].join('\n');

export interface ModelArmResult {
  readonly label: string;
  readonly answer: PartyAnswer[];
  readonly parsed: boolean;
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly usageKnown: boolean;
  readonly latencyMs: number;
  readonly bytesSent: number;
  readonly finishReason: string;
}

export async function runModelArm(provider: ModelProvider, model: string, month: BenchMonth): Promise<ModelArmResult> {
  const request = {
    model,
    temperature: 0,
    maxOutputTokens: 16_000,
    messages: [
      { role: 'system' as const, content: MODEL_ARM_SYSTEM },
      { role: 'user' as const, content: asText(month.files) },
    ],
  };
  const started = Date.now();
  const res = await provider.complete(request);
  const latencyMs = Date.now() - started;
  let answer: PartyAnswer[] = [];
  let parsed = false;
  try {
    const text = res.text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    const j = JSON.parse(text) as { parties?: unknown };
    if (Array.isArray(j.parties)) {
      answer = (j.parties as PartyAnswer[]).filter((p) => typeof p?.party === 'string' && Array.isArray(p.records));
      parsed = true;
    }
  } catch {
    parsed = false;
  }
  return {
    label: month.label,
    answer,
    parsed,
    calls: 1,
    inputTokens: res.usage.inputTokens,
    outputTokens: res.usage.outputTokens,
    usageKnown: res.usageKnown !== false,
    latencyMs,
    bytesSent: Buffer.byteLength(JSON.stringify(request.messages), 'utf8'),
    finishReason: res.finishReason,
  };
}
