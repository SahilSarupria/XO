/**
 * L7 — the same expertise on every model, over every XO that ships with XO (the starters): each is opened as a Claude, a GPT, a
 * Gemini and another (local or open) model would get it, and for each of its own test cases the expertise XO picks for the case is
 * compared across the four. Its decisions are checked on its own cases by XO, with no model.
 *
 * The same code the API runs (apps/api/src/capabilities/portability.ts, model-portability.ts). It measures what XO gives each model,
 * not what each model does with it: that is the L7 run on real providers (an XO's tests on each of a workspace's models).
 */
import { assembleContext } from '@xo/capability-layer';
import { fitOf } from '../../../apps/api/src/capabilities/portability.js';
import { portabilityReport } from '../../../apps/api/src/library/model-portability.js';
import { starterBundle, starterCatalogue } from '../../../apps/api/src/library/starters.js';
import { contentHash, type Measure, type Suite, type SuiteResult } from '../src/index.js';

/** A model of each family XO knows, by the provider whose models are of it. */
const HOSTS = [
  { provider: 'anthropic', model: 'a-claude-model' },
  { provider: 'openai', model: 'a-gpt-model' },
  { provider: 'gemini', model: 'a-gemini-model' },
  { provider: 'ollama', model: 'a-local-model' },
] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const modelPortabilitySuite: Suite = {
  id: 'model-portability',
  title: 'The same expertise on every model: every shipped XO, as each model family gets it',
  async run(): Promise<SuiteResult> {
    const starters = starterCatalogue().collections.flatMap((c) => c.starters);
    const notes: string[] = [];
    let pairs = 0;
    let served = 0;
    let tasks = 0;
    let same = 0;
    let cases = 0;
    let agreed = 0;
    for (const s of starters) {
      const bundle = starterBundle(s);
      const opened = HOSTS.map((h) => fitOf(bundle, h));
      pairs += opened.length;
      served += opened.filter((o) => o.layer !== undefined).length;
      for (const o of opened) if (o.fit.refused !== undefined) notes.push(`${s.id} on ${o.fit.family}: ${o.fit.refused}`);
      // each of its own cases, as a model of each family would be given it
      const benchmark = JSON.parse(new TextDecoder().decode(s.files.benchmark)) as unknown;
      const items = isObject(benchmark) && Array.isArray(benchmark['items']) ? benchmark['items'].filter(isObject) : [];
      for (const item of items) {
        const query = typeof item['input'] === 'string' ? item['input'] : JSON.stringify(item['input'] ?? '');
        const texts = opened.map((o) =>
          o.layer === undefined
            ? undefined
            : assembleContext(o.layer, {
                query,
                taskType: String(item['category'] ?? 'unspecified'),
                knowledgeK: 6,
                exemplarK: 2,
                maxPromptTokens: 6000,
              }).systemPrompt,
        );
        tasks++;
        if (texts.every((t) => t !== undefined && t === texts[0])) same++;
        else notes.push(`${s.id}: case ${String(item['id'] ?? '?')} is given differently to different model families`);
      }
      const report = portabilityReport(bundle, [], []);
      cases += report.decisions.cases;
      agreed += report.decisions.agreed;
    }
    const ratio = (n: number, of: number) => (of === 0 ? null : n / of);
    const measures: Measure[] = [
      {
        id: 'model-portability/served',
        title: 'Shipped XOs × model families an XO can be used with (none refused)',
        unit: 'ratio',
        better: 'higher',
        value: ratio(served, pairs),
        numerator: served,
        denominator: pairs,
      },
      {
        id: 'model-portability/same-expertise',
        title: 'Cases where every model family is given word for word the same expertise',
        unit: 'ratio',
        better: 'higher',
        value: ratio(same, tasks),
        numerator: same,
        denominator: tasks,
      },
      {
        id: 'model-portability/decisions-agree',
        title: 'Their decisions on their own cases, by XO with no model (the same on every model)',
        unit: 'ratio',
        better: 'higher',
        value: ratio(agreed, cases),
        numerator: agreed,
        denominator: cases,
      },
    ];
    notes.unshift(
      `${starters.length} shipped XOs, each opened for ${HOSTS.length} model families: ${served} of ${pairs} usable; ${same} of ${tasks} cases given the same expertise on all; ${agreed} of ${cases} decision cases agree.`,
    );
    return {
      suite: 'model-portability',
      title: 'The same expertise on every model: every shipped XO, as each model family gets it',
      uac: ['UAC-19'],
      mode: 'deterministic',
      sets: [
        {
          id: 'shipped-xos',
          version: '1',
          provenance: 'synthetic',
          cases: tasks,
          contentHash: contentHash(starters.map((s) => [s.id, s.version])),
          description: `The XOs that ship with XO (${starters.length}), with their own test cases, opened for Claude, GPT, Gemini and a local model.`,
        },
      ],
      measures,
      notes: notes.slice(0, 40),
      limits: [
        'It measures what XO gives each model family, not what each model does with it: that is an XO’s tests run on real providers (the Library’s “On each of your models”), held to 3 points between any two.',
        'The shipped XOs declare every family alike; an XO that declares families differently is given different parts on each, and is compared on what each model does with them.',
        'Thresholds are proposals until the owner ratifies them (UAC-19).',
      ],
    };
  },
};
