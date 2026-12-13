/**
 * What a generated run can prove (ADR 0048): why each step did what it did, what the run was bound to when XO admitted it, a check
 * that its journal still replays to the same outcome under the same definition, and — for someone with the audit role — the run's
 * signed audit bundle, which anyone holding the instance's public key can verify offline. Each part loads only when opened.
 */
import { useState } from 'react';
import { can } from '../domain/access';
import { downloadText } from '../domain/download';
import type { WorkspaceRole } from '../platform/wire';
import { Banner, DescriptionList, Disclosure } from './kit';
import { Badge, Button, formatWhen, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const short = (d: string) => (d.length > 16 ? `${d.slice(0, 12)}…` : d);

export function RunEvidence(props: { workspaceId: string; definitionId: string; runId: string; role: WorkspaceRole | undefined }) {
  return (
    <section className="stack" aria-label="What XO can prove about this run">
      <h3>What XO can prove about this run</h3>
      <Disclosure summary="Why each step did what it did">
        <Explain {...props} />
      </Disclosure>
      <Disclosure summary="What it was bound to">
        <Manifest {...props} />
      </Disclosure>
      <Disclosure summary="Check that it still adds up">
        <Replay {...props} />
      </Disclosure>
      {can(props.role, 'audit') ? <Bundle {...props} /> : null}
    </section>
  );
}

type P = { workspaceId: string; definitionId: string; runId: string };

function Explain(props: P) {
  const { client } = useSession();
  const x = useLoad(() => client.explainRun(props.workspaceId, props.definitionId, props.runId), [client, props.definitionId, props.runId]);
  if (x.state.phase === 'loading') return <Skeleton label="Explaining the run" rows={3} />;
  if (x.state.phase === 'error') return <ProblemNotice problem={x.state.problem} onRetry={x.reload} />;
  return <pre className="run-explain">{x.state.value.text}</pre>;
}

function Manifest(props: P) {
  const { client } = useSession();
  const m = useLoad(
    () => client.runManifest(props.workspaceId, props.definitionId, props.runId),
    [client, props.definitionId, props.runId],
  );
  if (m.state.phase === 'loading') return <Skeleton label="Loading what the run was bound to" rows={3} />;
  if (m.state.phase === 'error')
    return m.state.problem.status === 404 ? (
      <p className="small muted">This run was started before XO recorded what each run is bound to.</p>
    ) : (
      <ProblemNotice problem={m.state.problem} onRetry={m.reload} />
    );
  const v = m.state.value;
  return (
    <div className="stack">
      {!v.digestOk ? (
        <Banner tone="danger" title="This record was changed after the run started.">
          <p className="small">Its digest no longer matches. Do not rely on it; ask your administrator to look at the audit log.</p>
        </Banner>
      ) : null}
      <DescriptionList
        items={[
          { term: 'Admitted', value: formatWhen(v.admittedAt) },
          { term: 'Started by', value: <code>{v.initiator}</code> },
          { term: 'Readiness certificate', value: <code>{v.certificateId}</code> },
          { term: 'Exact workflow (digest)', value: <code title={v.componentSha256}>{short(v.componentSha256)}</code> },
          { term: 'Its inputs (digest)', value: <code title={v.inputDigest}>{short(v.inputDigest)}</code> },
          ...(v.knowledgeStateId !== undefined ? [{ term: 'What XO knew', value: <code>{v.knowledgeStateId}</code> }] : []),
          ...(v.packs.length > 0 ? [{ term: 'Knowledge packs', value: v.packs.map((p) => `${p.namespace} ${p.version}`).join(', ') }] : []),
        ]}
      />
    </div>
  );
}

function Replay(props: P) {
  const { client } = useSession();
  const r = useLoad(
    () => client.replayRunCheck(props.workspaceId, props.definitionId, props.runId),
    [client, props.definitionId, props.runId],
  );
  if (r.state.phase === 'loading') return <Skeleton label="Replaying the run's record" rows={3} />;
  if (r.state.phase === 'error') return <ProblemNotice problem={r.state.problem} onRetry={r.reload} />;
  const v = r.state.value;
  return (
    <div className="stack">
      <p>
        <Badge tone={v.reproducible ? 'success' : 'warning'}>{v.reproducible ? 'It adds up' : 'It cannot be fully checked'}</Badge>{' '}
        <span className="small">
          XO read the run’s {v.journalEntries} recorded events again under the definition it started with: it ends{' '}
          {v.state.replace(/_/g, ' ')}.
        </span>
      </p>
      {v.reasons.length > 0 ? (
        <ul className="small">
          {v.reasons.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Bundle(props: P) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Parameters<typeof ProblemNotice>[0]['problem'] | undefined>(undefined);
  const [done, setDone] = useState(false);
  return (
    <div className="stack">
      <p className="small">
        The audit bundle is the run’s full record, signed by this instance: an auditor can check it without access to XO.
      </p>
      <div className="row">
        <Button
          variant="secondary"
          pending={busy}
          onClick={() => {
            setBusy(true);
            setProblem(undefined);
            void client.runAuditBundle(props.workspaceId, props.definitionId, props.runId).then((r) => {
              setBusy(false);
              if (!r.ok) return setProblem(r.problem);
              downloadText(`${props.runId}-audit-bundle.json`, r.value, 'application/json');
              setDone(true);
            });
          }}
        >
          Download the audit bundle
        </Button>
        {done ? (
          <span role="status" className="small">
            Downloaded.
          </span>
        ) : null}
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
