/**
 * K5 — how the Ask box's word rules route a labelled set of chat requests (Hinglish, Hindi or English), without a model.
 *
 *   npm run chat-routing -w apps/api -- --set <file.json>
 *
 * The file is `{ "items": [ { "text": "…", "route": "navigate:<place>" | "run:latest" | "run:failed" | "compose" | "attention" |
 * "model" } ] }`; "model" means the request is for the model to read (a question, starting a workflow). Prints counts and
 * ratios only, never the requests, so a real chat log can be measured where it lies.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { routeByWords, routeLabel } from '../src/ask/interpret.js';

export interface ChatRoutingMeasure {
  readonly items: number;
  readonly right: number;
  readonly accuracy: number;
  /** Requests labelled for the model that the words took as an instruction (open, run, set up): the costly mistake. */
  readonly actedOnQuestions: number;
  /** Requests the words could have routed that went to the model instead (the model may still route them right). */
  readonly leftToModel: number;
  readonly byRoute: Readonly<Record<string, { readonly items: number; readonly right: number }>>;
}

export function measureChatRouting(items: readonly { readonly text: string; readonly route: string }[]): ChatRoutingMeasure {
  const byRoute: Record<string, { items: number; right: number }> = {};
  let right = 0;
  let actedOnQuestions = 0;
  let leftToModel = 0;
  for (const it of items) {
    const got = routeLabel(routeByWords(it.text));
    const r = (byRoute[it.route.startsWith('navigate:') ? 'navigate' : it.route] ??= { items: 0, right: 0 });
    r.items++;
    if (got === it.route) {
      right++;
      r.right++;
    } else if (it.route === 'model') actedOnQuestions++;
    else if (got === 'model') leftToModel++;
  }
  return { items: items.length, right, accuracy: items.length === 0 ? 0 : right / items.length, actedOnQuestions, leftToModel, byRoute };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--set');
  const file = at > 0 ? process.argv[at + 1] : undefined;
  if (file === undefined) {
    process.stderr.write('usage: chat-routing --set <file.json>\n');
    process.exit(2);
  }
  const set = JSON.parse(readFileSync(resolve(file), 'utf8')) as { items?: unknown };
  if (!Array.isArray(set.items) || !set.items.every((x) => typeof x?.text === 'string' && typeof x?.route === 'string')) {
    process.stderr.write('the set is { "items": [ { "text": "…", "route": "…" } ] }\n');
    process.exit(2);
  }
  const m = measureChatRouting(set.items as { text: string; route: string }[]);
  process.stdout.write(
    [
      `routed as labelled: ${m.right} of ${m.items} (${(m.accuracy * 100).toFixed(1)}%)`,
      `questions taken as instructions: ${m.actedOnQuestions}`,
      `left to the model: ${m.leftToModel}`,
      ...Object.entries(m.byRoute).map(([k, v]) => `  ${k}: ${v.right} of ${v.items}`),
    ].join('\n') + '\n',
  );
}
