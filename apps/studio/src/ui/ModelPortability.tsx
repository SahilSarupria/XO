/**
 * L7 — whether an XO works the same on each of the workspace's models, shown before anyone installs it.
 *
 * For each model: what the XO gives it (its knowledge, guidance, worked examples), or why it cannot be used with that model at all
 * (then XO never asks that model for the XO's answers). Its own tests, run on each model with the XO, are compared pair by pair
 * against the 3-point limit, with the tasks two models disagree on. Its decisions are made by XO itself: the same on every model.
 */
import { useEffect, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { ModelPortabilityView, PortabilityView } from '../platform/wire-portability';
import type { SuiteRunSummary } from '../platform/wire-suite';
import { Button, Progress } from './kit';
import { ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const POLL_MS = 1500;

const PART_WORDS: Readonly<Record<string, string>> = {
  knowledge_graph: 'knowledge',
  long_term_memory_graph: 'memory',
  reasoning_traces: 'worked examples',
  case_library: 'cases',
  prompt_strategies: 'guidance',
  safety_rules: 'safety rules',
  decision_trees: 'decisions',
  workflows: 'workflows',
  lora: 'weight adapter',
  finetune: 'fine-tuned weights',
};
const part = (k: string) => PART_WORDS[k] ?? k.replace(/_/g, ' ');
const FAMILY_WORDS: Readonly<Record<string, string>> = { claude: 'a Claude model', gpt: 'a GPT model', gemini: 'a Gemini model' };
const familyWords = (f: string) => FAMILY_WORDS[f] ?? 'another model (a local or open model)';
const list = (xs: readonly string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const pct = (v: number | null) => (v === null ? '—' : `${Number.isInteger(v) ? v : v.toFixed(1)}%`);
const name = (m: Pick<ModelPortabilityView, 'provider' | 'model'>) => `${m.provider}/${m.model}`;

export function ModelPortability(props: {
  workspaceId: string;
  packageId: string;
  packageName: string;
  canRun: boolean;
  cannotRunWhy: string | undefined;
  /** A run of its tests finished: the rest of the page reads its scores again. */
  onTested: () => void;
}) {
  const { client } = useSession();
  const load = useLoad(() => client.packagePortability(props.workspaceId, props.packageId), [client, props.workspaceId, props.packageId]);
  const v = loadedValue(load.state);
  const [going, setGoing] = useState<{ model: string; run: SuiteRunSummary } | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();

  useEffect(() => {
    if (going === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const r = await client.getSuiteRun(props.workspaceId, props.packageId, going.run.runId);
      if (cancelled) return;
      if (!r.ok) {
        setProblem(r.problem);
        setGoing(undefined);
        return;
      }
      if (r.value.summary.status === 'running') {
        setGoing({ model: going.model, run: r.value.summary });
        timer = setTimeout(() => void look(), POLL_MS);
        return;
      }
      setGoing(undefined);
      load.reload();
      props.onTested();
    };
    timer = setTimeout(() => void look(), POLL_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
    // the run being followed decides what is polled; reload and onTested are the caller's
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, props.workspaceId, props.packageId, going?.run.runId]);

  if (load.state.phase === 'error' && v === undefined) return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  if (v === undefined) return <Skeleton label="Reading how it does on each model" rows={2} />;

  const run = async (m: ModelPortabilityView) => {
    setProblem(undefined);
    const r = await client.startSuiteRun(props.workspaceId, props.packageId, { provider: m.provider, model: m.model });
    if (!r.ok) return setProblem(r.problem);
    setGoing({ model: name(m), run: r.value.run });
  };

  return (
    <section className="mp" aria-label={`${props.packageName} on each model`}>
      <h4 className="suite-title">On each of your models</h4>
      {v.models.length === 0 ? (
        <p className="muted small">No model is selected for this workspace. Choose one in Settings, under Models and runtime.</p>
      ) : (
        <ul className="mp-models" aria-label="Models">
          {v.models.map((m) => (
            <li key={name(m)} aria-label={name(m)} className={m.refused !== undefined ? 'mp-model mp-refused' : 'mp-model'}>
              <ModelRow
                m={m}
                canRun={props.canRun && going === undefined}
                {...(props.cannotRunWhy !== undefined ? { cannotRunWhy: props.cannotRunWhy } : {})}
                running={going?.model === name(m) ? going.run : undefined}
                onRun={() => void run(m)}
              />
            </li>
          ))}
        </ul>
      )}
      <Comparison v={v} />
      {v.decisions.count > 0 ? (
        <p className="small">
          {v.decisions.count === 1 ? 'Its decision is' : `Its ${v.decisions.count} decisions are`} made by XO itself, so{' '}
          {v.decisions.count === 1 ? 'it is' : 'they are'} the same on every model: {v.decisions.agreed} of {v.decisions.cases} of its own
          cases agree, and no model is asked.
          {v.decisions.differing.length > 0
            ? ` Not agreeing: ${v.decisions.differing
                .slice(0, 3)
                .map((x) => `“${x.got}” where its case says “${x.expected}”`)
                .join('; ')}.`
            : ''}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function ModelRow(props: {
  m: ModelPortabilityView;
  canRun: boolean;
  cannotRunWhy?: string;
  running: SuiteRunSummary | undefined;
  onRun: () => void;
}) {
  const m = props.m;
  const given = m.given.filter((k) => k !== 'safety_rules').map(part);
  const where = m.selected === 'primary' ? 'your main model' : m.selected === 'fallback' ? 'your fallback model' : 'tested here before';
  const offer = m.selected !== undefined && m.reachable && m.refused === undefined;
  return (
    <>
      <p>
        <strong>{name(m)}</strong>{' '}
        <span className="muted small">
          ({where}; {familyWords(m.family)})
        </span>
      </p>
      {m.refused !== undefined ? (
        <p className="notice notice-warning small" role="note">
          It cannot be used with this model: {m.refused.replace(/^.*? cannot be used with [^:]+: /, '')}. XO never asks this model for its
          answers.
        </p>
      ) : (
        <p className="small">
          Given {given.length > 0 ? `its ${list(given)}` : 'none of its knowledge'}
          {m.servedAs !== null && m.servedAs !== m.family ? `, as it gives any model it was not written for` : ''}.{' '}
          <span className="muted">Level {m.level}.</span>
        </p>
      )}
      {m.skipped.length > 0 && m.refused === undefined ? (
        <p className="muted small">Not given: {m.skipped.map((s) => `${part(s.kind)} (${s.reason})`).join('; ')}.</p>
      ) : null}
      {m.tests !== undefined ? (
        <p className="small">
          Its tests with the XO: <strong>{pct(m.tests.withXo)}</strong> of {m.tests.scored} (the model alone: {pct(m.tests.alone)}).
        </p>
      ) : null}
      {props.running !== undefined ? (
        <Progress label={`Asking ${name(m)}`} done={props.running.progress.done} total={props.running.progress.of} />
      ) : offer ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={props.onRun}
          disabledReason={props.canRun ? undefined : (props.cannotRunWhy ?? 'A run of its tests is going')}
        >
          {m.tests === undefined ? `Run its tests on ${name(m)}` : `Run its tests on ${name(m)} again`}
        </Button>
      ) : null}
    </>
  );
}

function Comparison(props: { v: PortabilityView }) {
  const t = props.v.tests;
  if (t.within === null) return <p className="muted small">To compare models, {t.note ?? 'run its tests on two of them'}.</p>;
  const past = t.pairs.filter((p) => p.within === false);
  if (past.length === 0)
    return (
      <p className="small" role="status">
        Its answers are within {t.limit} points on every pair of models (the largest gap is {t.largestGap ?? 0}{' '}
        {t.largestGap === 1 ? 'point' : 'points'}).
      </p>
    );
  return (
    <div className="notice notice-warning small" role="status">
      <p>Its answers differ by more than the {t.limit} points allowed between models, so it does not yet work the same everywhere:</p>
      <ul>
        {past.map((p) => (
          <li key={`${p.a}|${p.b}`}>
            {p.a} and {p.b}: {p.gap} points apart over {p.common} tasks; they disagree on {list(p.differing.slice(0, 8))}
            {p.differing.length > 8 ? ` and ${p.differing.length - 8} more` : ''}.
          </li>
        ))}
      </ul>
    </div>
  );
}
