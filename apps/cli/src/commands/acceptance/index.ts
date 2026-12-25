import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AnthropicProvider, GeminiProvider, OllamaProvider, OpenAiProvider, type ModelProvider } from '@xo/ai-core';
import { loadWorkflowComponent, type WorkflowComponent } from '@xo/workflow-ir';
import type { CommandRegistry } from '../../command-registry.js';
import { measureAcceptance, renderMarkdown, type ModelUnderTest } from './measure.js';

const SUBSYSTEM = 'acceptance';
const out = (s: string): void => void process.stdout.write(`${s}\n`);
const fail = (s: string): number => (process.stderr.write(`error: ${s}\n`), 1);
const flag = (f: Record<string, string | boolean>, k: string): string | undefined =>
  typeof f[k] === 'string' ? (f[k] as string) : undefined;

/** A model provider from --provider and the provider's own environment variable (never a flag: keys stay out of shell history). */
export function providerFor(id: string, env: Readonly<Record<string, string | undefined>> = process.env): ModelProvider | string {
  switch (id) {
    case 'anthropic':
      return env['ANTHROPIC_API_KEY'] ? new AnthropicProvider({ apiKey: env['ANTHROPIC_API_KEY'] }) : 'set ANTHROPIC_API_KEY';
    case 'openai':
      return env['OPENAI_API_KEY'] ? new OpenAiProvider({ apiKey: env['OPENAI_API_KEY'] }) : 'set OPENAI_API_KEY';
    case 'gemini':
      return env['GEMINI_API_KEY'] ? new GeminiProvider({ apiKey: env['GEMINI_API_KEY'] }) : 'set GEMINI_API_KEY';
    case 'ollama':
      return new OllamaProvider(env['OLLAMA_BASE_URL'] ? { baseUrl: env['OLLAMA_BASE_URL'] } : {});
    default:
      return `--provider is anthropic, openai, gemini or ollama (got "${id}")`;
  }
}

export function registerCommands(registry: CommandRegistry): void {
  registry.declareSubsystem(SUBSYSTEM, 'Measure the acceptance criteria on this host (docs/ACCEPTANCE_CRITERIA.md rows 4 to 9 and 15)');
  registry.register({
    name: 'acceptance',
    subsystem: SUBSYSTEM,
    usage:
      'xo acceptance measure [--runs 1000] [--seconds 30] [--rate 50] [--provider anthropic|openai|gemini|ollama --model <id> [--model-cases 20]]\n' +
      '                      [--ab-report <ab-eval report.json>] [--workflows a.json,b.json] [--out <file.md>] [--json <file.json>]\n' +
      '                                         Latency, model calls, memoization, CPU and memory, cost and determinism, measured here and stamped with this host',
    run: async (args) => {
      if (args.positionals[0] !== 'measure') return fail('usage: xo acceptance measure [...] (see xo help acceptance)');
      const n = (k: string, d: number, min: number) => {
        const v = flag(args.flags, k);
        if (v === undefined) return d;
        const x = Number(v);
        if (!Number.isInteger(x) || x < min) throw new Error(`--${k} is a whole number of at least ${min}`);
        return x;
      };
      let runs: number, seconds: number, rate: number, modelCases: number;
      try {
        runs = n('runs', 1000, 10);
        seconds = n('seconds', 30, 1);
        rate = n('rate', 50, 1);
        modelCases = n('model-cases', 20, 1);
      } catch (e) {
        return fail((e as Error).message);
      }
      let model: ModelUnderTest | undefined;
      const providerId = flag(args.flags, 'provider');
      if (providerId !== undefined) {
        const m = flag(args.flags, 'model');
        if (m === undefined) return fail('--provider needs --model');
        const p = providerFor(providerId);
        if (typeof p === 'string') return fail(p);
        model = { provider: p, model: m, local: providerId === 'ollama' };
      }
      let abReport: unknown;
      const ab = flag(args.flags, 'ab-report');
      if (ab !== undefined) {
        try {
          abReport = JSON.parse(readFileSync(resolve(ab), 'utf8'));
        } catch (e) {
          return fail(`--ab-report: ${(e as Error).message}`);
        }
      }
      const workflows: WorkflowComponent[] = [];
      for (const f of (flag(args.flags, 'workflows') ?? '').split(',').filter((x) => x !== '')) {
        try {
          workflows.push(loadWorkflowComponent(readFileSync(resolve(f))).component);
        } catch (e) {
          return fail(`${f}: ${(e as Error).message}`);
        }
      }
      const report = await measureAcceptance({
        runs,
        sustainSeconds: seconds,
        rate,
        modelCases,
        ...(model !== undefined ? { model } : {}),
        ...(abReport !== undefined ? { abReport } : {}),
        workflows,
        onProgress: (l) => process.stderr.write(`${l}\n`),
      });
      const md = renderMarkdown(report);
      const outFile = flag(args.flags, 'out');
      const jsonFile = flag(args.flags, 'json');
      if (outFile !== undefined) writeFileSync(resolve(outFile), md);
      if (jsonFile !== undefined) writeFileSync(resolve(jsonFile), `${JSON.stringify(report, null, 2)}\n`);
      out(md);
      // exit 1 when a measured row misses its target, so a release pipeline can gate on it
      return report.rows.some((r) => r.met === false) ? 1 : 0;
    },
  });
}
