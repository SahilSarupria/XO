/**
 * X1 — XOs being written in this workspace, in the Library: what each still needs, whether its examples pass, who has signed, and
 * whether it is published. "Write an XO" starts one; opening one opens the editor. Hidden on a server that does not offer it.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import { Field, TextField } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, formatWhen, useLoad } from './primitives';
import { useSession } from './session';

export function XoDrafts(props: { readonly workspace: Workspace; readonly onOpen: (draftId: string) => void }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const drafts = useLoad(() => client.listXoDrafts(ws), [client, ws]);
  const [title, setTitle] = useState('');
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const canWrite = can(props.workspace.role, 'author');
  if (drafts.state.phase === 'error' && drafts.state.problem.kind === 'not_found') return null;
  const start = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.createXoDraft(ws, { title: title.trim() });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    props.onOpen(r.value.draft.draftId);
  };
  return (
    <section className="lib-drafts" aria-labelledby="lib-drafts-h">
      <div className="section-head">
        <h3 id="lib-drafts-h">Written here</h3>
        {canWrite && !writing ? <Button onClick={() => setWriting(true)}>Write an XO</Button> : null}
      </div>
      <p className="muted small">
        An XO you write yourself: what it decides, its checks and outcomes, its safety rules and worked examples. No code. It is signed by
        you and a reviewer before it is published.
      </p>
      {!canWrite ? <p className="muted small">{whyNot(props.workspace.role, 'author', 'writing XOs')}</p> : null}
      {writing ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim() !== '') void start();
          }}
        >
          <Field label="What it is called" hint="For example: Refund desk.">
            <TextField value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} autoFocus />
          </Field>
          <Button variant="primary" type="submit" pending={busy} disabled={title.trim() === ''}>
            Start writing
          </Button>
          <Button variant="quiet" onClick={() => setWriting(false)}>
            Cancel
          </Button>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {drafts.state.phase === 'loading' ? <Skeleton label="Loading the XOs written here" rows={1} /> : null}
      {drafts.state.phase === 'error' ? <ProblemNotice problem={drafts.state.problem} onRetry={drafts.reload} /> : null}
      {drafts.state.phase === 'ready' && drafts.state.value.length > 0 ? (
        <ul className="bare-list lib-draft-list" aria-label="XOs written here">
          {drafts.state.value.map((d) => (
            <li key={d.draftId} className="card lib-draft">
              <div>
                <strong>{d.title || d.name}</strong>
                <p className="muted small">
                  {d.name} {d.version} · changed {formatWhen(d.updatedAt)}
                </p>
                <p className="row">
                  {d.ready ? (
                    <Badge tone="success">Ready</Badge>
                  ) : (
                    <Badge tone="warning">{`${d.problems === 1 ? '1 thing' : `${d.problems} things`} to do`}</Badge>
                  )}
                  <Badge tone={d.examples.total > 0 && d.examples.passing === d.examples.total ? 'success' : 'neutral'}>
                    {`${d.examples.passing} of ${d.examples.total} examples pass`}
                  </Badge>
                  {d.signed.author ? <Badge tone="success">Signed by its author</Badge> : null}
                  {d.signed.reviewer ? <Badge tone="success">Reviewed</Badge> : null}
                  {d.published !== undefined ? <Badge tone="accent">{`Version ${d.published.version} published`}</Badge> : null}
                </p>
              </div>
              <Button onClick={() => props.onOpen(d.draftId)}>Open {d.title || d.name}</Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
