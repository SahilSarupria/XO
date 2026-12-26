import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { StarterView } from '../platform/wire-starters';
import { Badge, Button, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';
import { Disclosure } from './kit';

/**
 * X14 — ready-made XOs a workspace can add from the Library. Each is drafted by XO from public rules and says so: until a
 * practising professional signs it, it is labelled "Awaiting sign-off", and the checklist that professional works through is one
 * click away. Adding one puts it in this workspace's registry and installs it, through the same checks as any package; a workspace
 * that takes only signed XOs is told why it cannot add an unsigned one.
 */
export function StarterXos(props: { workspace: Workspace; query: string; onAdded: () => void; onCustomise?: (starterId: string) => void }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const starters = useLoad(() => client.listStarters(ws), [client, ws]);
  const [busy, setBusy] = useState<string | undefined>();
  const [problems, setProblems] = useState<Readonly<Record<string, ApiProblem>>>({});
  const [done, setDone] = useState<Readonly<Record<string, string>>>({});
  const canAdd = can(props.workspace.role, 'publish') && can(props.workspace.role, 'author');
  const addHint = canAdd ? undefined : whyNot(props.workspace.role, 'publish', 'adding XOs to this workspace');

  async function add(s: StarterView) {
    setBusy(s.id);
    setProblems(({ [s.id]: _gone, ...rest }) => rest);
    const fail = (problem: ApiProblem) => {
      setBusy(undefined);
      setProblems((p) => ({ ...p, [s.id]: problem }));
      starters.reload();
    };
    let packageId = s.packageId;
    if (!s.inRegistry) {
      const added = await client.addStarter(ws, s.id);
      if (!added.ok) return fail(added.problem);
      packageId = added.value.packageId;
    }
    const installed = await client.installPackage(ws, packageId);
    if (!installed.ok) return fail(installed.problem);
    setBusy(undefined);
    setDone((d) => ({ ...d, [s.id]: `${s.title} is installed. Its decision is ready to use in a workflow.` }));
    starters.reload();
    props.onAdded();
  }

  const loaded = loadedValue(starters.state);
  const needle = props.query.toLowerCase();
  const matches = (s: StarterView) =>
    needle === '' || [s.title, s.description, s.domain, ...s.scope].some((t) => t.toLowerCase().includes(needle));
  const collections = (loaded?.collections ?? [])
    .map((c) => ({ ...c, starters: c.starters.filter(matches) }))
    .filter((c) => c.starters.length > 0);

  if (starters.state.phase === 'loading') return <Skeleton label="Loading the ready-made XOs" rows={2} />;
  if (starters.state.phase === 'error') return <ProblemNotice problem={starters.state.problem} onRetry={starters.reload} />;
  if (collections.length === 0) return null;

  return (
    <section className="starters" aria-labelledby="starters-h">
      <h3 id="starters-h" className="starters-h">
        Ready-made XOs
      </h3>
      <p className="muted small">
        Drafted by XO from public rules, each with its sources and the cases it is tested on. None replaces a professional’s judgment: a
        starter marked “Awaiting sign-off” has not yet been checked and signed by a practising professional.
      </p>
      {collections.map((c) => (
        <div key={c.id} className="starters-collection">
          <h4 className="starters-collection-h">{c.title}</h4>
          {c.description !== '' ? <p className="muted small">{c.description}</p> : null}
          <ul className="xo-grid bare-list" aria-label={`Ready-made XOs: ${c.title}`}>
            {c.starters.map((s) => (
              <li key={s.id} className="xo-card starter-card">
                <div className="row between">
                  <h3>{s.title}</h3>
                  {s.review.signedOff ? <Badge tone="success">Signed off</Badge> : <Badge tone="warning">Awaiting sign-off</Badge>}
                </div>
                <p className="xo-card-meta">
                  v{s.version} · {s.knowledge} pieces of knowledge · tested on {s.benchmark.cases} cases
                </p>
                <p className="xo-card-text">{s.description}</p>
                <Disclosure summary="What it decides">
                  <p className="small">{s.decision.description}</p>
                  <ul className="small starter-list" aria-label={`What ${s.title} needs to know`}>
                    {s.decision.inputs.map((i) => (
                      <li key={i.name}>
                        {i.description}
                        {i.enum !== undefined ? <span className="muted"> ({i.enum.join(', ').replace(/_/g, ' ')})</span> : null}
                      </li>
                    ))}
                  </ul>
                  <p className="small muted">Its outcomes include “needs a person”: XO hands those cases to someone on your team.</p>
                </Disclosure>
                <Disclosure summary="Limits and sources">
                  <ul className="small starter-list" aria-label={`Limits of ${s.title}`}>
                    {s.limitations.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                  <ul className="small starter-list" aria-label={`Sources for ${s.title}`}>
                    {s.sources.map((src) => (
                      <li key={src.title}>
                        {src.url !== undefined ? (
                          <a href={src.url} target="_blank" rel="noreferrer noopener">
                            {src.title}
                          </a>
                        ) : (
                          src.title
                        )}
                      </li>
                    ))}
                  </ul>
                </Disclosure>
                <Disclosure summary="What a reviewer checks">
                  <p className="small muted">To be checked by {s.review.by}.</p>
                  <ol className="small starter-list" aria-label={`Review checklist for ${s.title}`}>
                    {s.checklist.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ol>
                </Disclosure>
                {problems[s.id] !== undefined ? <ProblemNotice problem={problems[s.id]!} /> : null}
                {done[s.id] !== undefined ? (
                  <p className="small" role="status">
                    {done[s.id]}
                  </p>
                ) : null}
                <div className="xo-card-foot">
                  {s.installed ? (
                    <Badge tone="success">Installed</Badge>
                  ) : (
                    <span className="muted small">{s.inRegistry ? 'In your registry' : 'Not in this workspace'}</span>
                  )}
                  <span className="xo-card-buttons">
                    {s.installed ? null : (
                      <Button
                        variant="primary"
                        disabled={!canAdd || busy === s.id}
                        title={addHint}
                        aria-label={`Add ${s.title} to this workspace`}
                        onClick={() => void add(s)}
                      >
                        {busy === s.id ? 'Adding…' : s.inRegistry ? 'Install' : 'Add to workspace'}
                      </Button>
                    )}
                    {props.onCustomise !== undefined && can(props.workspace.role, 'author') ? (
                      <Button variant="quiet" aria-label={`Make your own version of ${s.title}`} onClick={() => props.onCustomise!(s.id)}>
                        Make your own version
                      </Button>
                    ) : null}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {loaded !== undefined && loaded.unavailable.length > 0 ? (
        <p className="muted small">
          {loaded.unavailable.length === 1
            ? 'One ready-made XO could not be read and is not offered'
            : `${loaded.unavailable.length} ready-made XOs could not be read and are not offered`}
          : {loaded.unavailable.map((u) => `${u.id} (${u.why})`).join('; ')}.
        </p>
      ) : null}
    </section>
  );
}
