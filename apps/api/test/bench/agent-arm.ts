/**
 * E5 — the general-agent arm of the reconciliation benchmark: the same goal given to a general chat assistant with tools, the way an
 * agent framework (or a chat assistant with file access and a calculator) is used. It gets the same instructions as the model arm
 * and general tools, none of them XO's: list the files, read a file's rows a page at a time, and do arithmetic. It decides what to
 * read and when it is done, then answers in the shape the scorer reads. Each month starts afresh: nothing it worked out last month
 * is kept, as a chat assistant keeps nothing between conversations unless someone pastes it back.
 *
 * What it costs is measured as for the model arm: calls, tokens, latency, bytes sent, and its tool calls.
 */
import type { ModelProvider, ProviderToolDefinition } from '@xo/ai-core';
import { runAgent } from '@xo/capability-layer';
import type { BenchMonth, PartyAnswer } from '../../../../packages/evaluation/sets/reconcile-bench/bench.js';
import { MODEL_ARM_SYSTEM } from './model-arm.js';

export const AGENT_ARM_SYSTEM = [
  MODEL_ARM_SYSTEM,
  '',
  'You have tools: list_files shows the files with their columns and row counts; read_rows reads a file’s rows (at most 200 at a time); calculate evaluates arithmetic. Read every file you need before you answer; do not answer from memory.',
  'When you are done, answer with the JSON only.',
].join('\n');

export const AGENT_TOOLS: readonly ProviderToolDefinition[] = [
  {
    name: 'list_files',
    description: 'The files of this month: name, columns (first row) and number of rows.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'read_rows',
    description: 'Rows of one file as CSV, header first, from row `start` (1 = the first row after the header), at most 200.',
    inputSchema: {
      type: 'object',
      properties: { file: { type: 'string' }, start: { type: 'number' }, count: { type: 'number' } },
      required: ['file'],
    },
  },
  {
    name: 'calculate',
    description: 'Evaluates an arithmetic expression of numbers, + - * / and parentheses; returns the number.',
    inputSchema: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] },
  },
];

const cell = (v: string | number): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Arithmetic only: a small recursive-descent evaluator (no `eval`). */
export function calculate(expression: string): number {
  const src = expression.replace(/\s+/g, '');
  if (!/^[0-9+\-*/().]+$/.test(src) || src.length > 2000) throw new Error('only numbers, + - * / and parentheses');
  let i = 0;
  const peek = () => src[i];
  const num = (): number => {
    if (peek() === '(') {
      i++;
      const v = sum();
      if (src[i++] !== ')') throw new Error('a parenthesis is not closed');
      return v;
    }
    if (peek() === '-') {
      i++;
      return -num();
    }
    const m = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (m === null) throw new Error('a number is expected');
    i += m[0].length;
    return Number(m[0]);
  };
  const product = (): number => {
    let v = num();
    while (peek() === '*' || peek() === '/') {
      const op = src[i++];
      const r = num();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (peek() === '+' || peek() === '-') {
      const op = src[i++];
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = sum();
  if (i !== src.length) throw new Error('the expression does not end where it should');
  return v;
}

/** The tools, over one month's files. */
export function agentTools(month: BenchMonth) {
  return (name: string, input: Readonly<Record<string, unknown>>): { isError: boolean; content: string } => {
    if (name === 'list_files')
      return {
        isError: false,
        content: JSON.stringify(
          month.files.map((f) => ({ file: f.filename, columns: f.rows[0]?.map(String) ?? [], rows: Math.max(0, f.rows.length - 1) })),
        ),
      };
    if (name === 'read_rows') {
      const f = month.files.find((x) => x.filename === input['file']);
      if (f === undefined) return { isError: true, content: `no file "${String(input['file'])}"; list_files names them` };
      const start = Math.max(1, Math.floor(Number(input['start'] ?? 1)) || 1);
      const count = Math.min(200, Math.max(1, Math.floor(Number(input['count'] ?? 200)) || 200));
      const rows = [f.rows[0] ?? [], ...f.rows.slice(start, start + count)];
      return { isError: false, content: rows.map((r) => r.map(cell).join(',')).join('\n') };
    }
    if (name === 'calculate') {
      try {
        return { isError: false, content: String(calculate(String(input['expression'] ?? ''))) };
      } catch (e) {
        return { isError: true, content: (e as Error).message };
      }
    }
    return { isError: true, content: `no tool "${name}"` };
  };
}

export interface AgentArmResult {
  readonly label: string;
  readonly answer: PartyAnswer[];
  readonly parsed: boolean;
  readonly calls: number;
  readonly toolCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
  readonly bytesSent: number;
  readonly stoppedBy?: string;
}

export async function runAgentArm(
  provider: ModelProvider,
  model: string,
  month: BenchMonth,
  limits: { readonly maxTurns?: number; readonly maxTotalTokens?: number } = {},
): Promise<AgentArmResult> {
  const started = Date.now();
  const tools = agentTools(month);
  let bytesSent = 0;
  // count what is sent: every call carries the conversation so far
  const counting: ModelProvider = {
    ...provider,
    id: provider.id,
    describeCapabilities: () => provider.describeCapabilities(),
    complete: (r) => {
      bytesSent += Buffer.byteLength(JSON.stringify(r.messages), 'utf8');
      return provider.complete(r);
    },
  };
  const run = await runAgent(counting, `Reconcile this month (${month.label}). The files are available through your tools.`, {
    model,
    systemPrompt: AGENT_ARM_SYSTEM,
    tools: AGENT_TOOLS,
    executeTool: (name, input) => tools(name, input),
    maxTurns: limits.maxTurns ?? 40,
    maxTotalTokens: limits.maxTotalTokens ?? 400_000,
    maxOutputTokens: 16_000,
    temperature: 0,
  });
  let answer: PartyAnswer[] = [];
  let parsed = false;
  try {
    const text = run.text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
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
    calls: run.turns,
    toolCalls: run.toolCalls.length,
    inputTokens: run.usage.inputTokens,
    outputTokens: run.usage.outputTokens,
    latencyMs: Date.now() - started,
    bytesSent,
    ...(run.stoppedBy !== undefined ? { stoppedBy: run.stoppedBy } : {}),
  };
}
