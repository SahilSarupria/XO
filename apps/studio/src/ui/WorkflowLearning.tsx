/**
 * A workflow's Learning tab: what its runs teach. How often it needed a person over the last weeks, and what still waits (UW-15,
 * ADR 0044); and the corrections people keep making to what it read (G-7, ADR 0058), each with its evidence. One seen often enough,
 * by enough people and never contradicted can be proposed as a change to what XO knows; a person reviews it like any other.
 */
import { useState } from 'react';
import { can } from '../domain/access';
import type { WorkspaceRole } from '../platform/wire';
import { Banner, CountSummary, DataTable } from './kit';
import { Badge, Button, EmptyState, formatWhen, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const pct = (r: number | null) => (r === null ? '—' : `${Math.round(r * 100)}%`);
const shown = (v: string | number | boolean | null) => (v === null ? 'empty' : typeof v === 'string' ? `“${v}”` : String(v));

export function WorkflowLearning(props: {
  workspaceId: string;
  definitionId: string;
  role: WorkspaceRole | undefined;
  onOpenInbox?: () => void;
}) {
  return (
    <div className="stack">
      <Exceptions {...props} />
      <Insights {...props} />
    </div>
  );
}

function Exceptions(props: { workspaceId: string; definitionId: string; onOpenInbox?: () => void }) {
  const { client } = useSession();
  const x = useLoad(() => client.workflowExceptions(props.workspaceId, props.definitionId), [client, props.definitionId]);
  if (x.state.phase === 'loading') return <Skeleton label="Loading how often it needs a person" rows={2} />;
  if (x.state.phase === 'error') return <ProblemNotice problem={x.state.problem} onRetry={x.reload} />;
  const v = x.state.value;
  return (
    <section className="stack" aria-label="How often it needs a person">
      <h3>How often it needs a person</h3>
      {v.runs === 0 ? (
        <p className="small muted">It has not run in the last {v.windowDays} days.</p>
      ) : (
        <>
          <p className="small">
            In the last {v.windowDays} days, {v.runsNeedingPerson} of {v.runs} run{v.runs === 1 ? '' : 's'} ({pct(v.runRate)}) needed a
            person
            {v.items > 0 ? `, and ${v.itemsNeedingPerson} of ${v.items} items (${pct(v.itemRate)})` : ''}.
          </p>
          {v.queue.length > 0 ? (
            <>
              <DataTable
                caption="Still waiting"
                rowKey={(q) => `${q.runId}:${q.step}`}
                rows={v.queue}
                columns={[
                  {
                    id: 'what',
                    header: 'What',
                    primary: true,
                    cell: (q) => (q.kind === 'approval' ? 'An approval' : 'Handed to a person'),
                  },
                  { id: 'step', header: 'Step', cell: (q) => q.step },
                  { id: 'since', header: 'Since', cell: (q) => formatWhen(q.at), sortValue: (q) => q.at },
                ]}
              />
              {props.onOpenInbox !== undefined ? (
                <div className="row">
                  <Button variant="secondary" onClick={props.onOpenInbox}>
                    Open Approvals
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <p className="small muted">Nothing is waiting for a person now.</p>
          )}
        </>
      )}
    </section>
  );
}

function Insights(props: { workspaceId: string; definitionId: string; role: WorkspaceRole | undefined }) {
  const { client } = useSession();
  const x = useLoad(() => client.workflowInsights(props.workspaceId, props.definitionId), [client, props.definitionId]);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<Parameters<typeof ProblemNotice>[0]['problem'] | undefined>(undefined);
  const [proposed, setProposed] = useState<Record<string, string>>({});
  if (x.state.phase === 'loading') return <Skeleton label="Loading what people keep correcting" rows={3} />;
  if (x.state.phase === 'error') return <ProblemNotice problem={x.state.problem} onRetry={x.reload} />;
  const v = x.state.value;
  const author = can(props.role, 'author');
  return (
    <section className="stack" aria-label="What people keep correcting">
      <h3>What people keep correcting</h3>
      <p className="small">
        When people correct the same reading the same way across runs, XO lists it here. It can be proposed as a change to what XO knows
        once it was seen in at least {v.minimum.runs} runs and {v.minimum.records} records, by more than one person, and never contradicted.
      </p>
      {v.insights.length === 0 ? (
        <EmptyState title="Nothing yet">No correction has been made often enough to learn from.</EmptyState>
      ) : (
        <ul className="stack">
          {v.insights.map((i) => (
            <li key={i.insightId} className="xoi-card stack">
              <p>
                <strong>{i.field}</strong>: people change {shown(i.from)} to {shown(i.to)}.
              </p>
              <CountSummary
                counts={[
                  { n: i.corrections, one: 'correction', many: 'corrections' },
                  { n: i.runs, one: 'run', many: 'runs' },
                  { n: i.records, one: 'record', many: 'records' },
                  { n: i.people, one: 'person', many: 'people' },
                ]}
              />
              {i.contradicted > 0 ? (
                <Banner tone="attention" title="Corrected back at least once.">
                  <p className="small">
                    Someone undid this change {i.contradicted === 1 ? 'once' : `${i.contradicted} times`}: it is not proposed.
                  </p>
                </Banner>
              ) : null}
              {i.conflicting > 0 ? (
                <p className="small muted">
                  {i.conflicting} correction{i.conflicting === 1 ? '' : 's'} of the same reading went to another value.
                </p>
              ) : null}
              {proposed[i.insightId] !== undefined ? (
                <p role="status" className="small">
                  Proposed for review as change set <code>{proposed[i.insightId]}</code>. It changes nothing until a reviewer approves it in
                  Knowledge.
                </p>
              ) : i.independent ? (
                <div className="row">
                  <Badge tone="success">Seen often enough</Badge>
                  {author ? (
                    <Button
                      variant="secondary"
                      pending={busy === i.insightId}
                      onClick={() => {
                        setBusy(i.insightId);
                        setProblem(undefined);
                        void client.proposeInsight(props.workspaceId, props.definitionId, i.insightId).then((r) => {
                          setBusy(undefined);
                          if (!r.ok) return setProblem(r.problem);
                          setProposed((p) => ({ ...p, [i.insightId]: r.value.changeSetId }));
                        });
                      }}
                    >
                      Propose this change
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p className="small muted">Not yet: {i.reasons.join('; ')}.</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
