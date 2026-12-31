import type { Progress, ReviewSummary } from '../domain/review';
import type { StartTarget } from '../domain/start';
import type { Compilation } from '../platform/wire';
import { Badge, EmptyState, formatWhen, Section } from './primitives';

type StepState = 'done' | 'current' | 'todo' | 'unavailable';

/**
 * Builder Mode: creating an XO from your own documents. Each step is the real Studio flow and its state is derived from workspace
 * facts: documents added, analysed, rules reviewed, then an XO made from them, tested and published to the library.
 */
export function XosSection(props: {
  analyses: readonly Compilation[];
  sourceCount: number;
  summary: ReviewSummary | undefined;
  next: Progress;
  goTo: (target: StartTarget) => void;
}) {
  const hasDocs = props.sourceCount > 0;
  const analysed = props.analyses.length > 0;
  const reviewed = (props.summary?.approved ?? 0) > 0;
  const steps: { key: string; title: string; detail: string; state: StepState; target?: StartTarget; action?: string }[] = [
    {
      key: 'docs',
      title: 'Add documents',
      detail: 'Policies, procedures and rulebooks your XO is built from.',
      state: hasDocs ? 'done' : 'current',
      target: 'documents',
      action: 'Open Sources',
    },
    {
      key: 'analyse',
      title: 'Analyse',
      detail: 'XO reads them and finds the rules inside.',
      state: analysed ? 'done' : hasDocs ? 'current' : 'todo',
      target: 'documents',
      action: 'Open Sources',
    },
    {
      key: 'review',
      title: 'Review rules',
      detail: 'You approve every rule before a process may use it.',
      state: reviewed ? 'done' : analysed ? 'current' : 'todo',
      target: 'rules',
      action: 'Review rules',
    },
    {
      key: 'publish',
      title: 'Make, test and publish the XO',
      detail: 'Turn the approved rules into an XO, test it on examples, then sign it and publish it to your library.',
      state: reviewed ? 'current' : 'todo',
      target: 'create',
      action: 'Create an XO',
    },
  ];
  return (
    <Section id="xos-h" title="XOs" lede="Build an XO from your own documents, test it, and publish it to your library.">
      <ol className="plain xo-steps" aria-label="Create an XO">
        {steps.map((s, i) => (
          <li key={s.key} className="xo-step" data-state={s.state}>
            <span className="gs-dot" aria-hidden="true">
              {s.state === 'done' ? '✓' : i + 1}
            </span>
            <div className="xo-step-main">
              <p className="gs-title">
                {s.title}
                {s.state === 'unavailable' ? <Badge tone="neutral">Not available yet</Badge> : null}
              </p>
              <p className="muted small">{s.detail}</p>
              {s.target !== undefined && s.state === 'current' ? (
                <button type="button" className="crumb-link" onClick={() => props.goTo(s.target!)}>
                  {s.action}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <h3 className="subhead">Your analyses</h3>
      {props.analyses.length === 0 ? (
        <EmptyState title="No analyses yet">{props.next.hint}</EmptyState>
      ) : (
        <ul className="list">
          {[...props.analyses]
            .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt))
            .map((c) => (
              <li key={c.compilationId} className="card">
                <div className="card-main">
                  <h3>Analysis of your documents</h3>
                  <p className="muted small">Finished {formatWhen(c.completedAt ?? c.createdAt)}</p>
                </div>
                <Badge tone="success">Succeeded</Badge>
              </li>
            ))}
        </ul>
      )}
      <h3 className="subhead">Library</h3>
      <p className="muted small">
        The Library (under XOs) lists the XOs you can install, those your organisation published, and those from registries you trust.
      </p>
    </Section>
  );
}
