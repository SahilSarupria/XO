/**
 * P-6 — start from a sample: one of the instance's made-up example businesses opens as a new workspace of the person's
 * organization, its documents stored as ordinary sources ("Sample - …", each saying it is made up), so XO can be tried on
 * something before any real document is added. The sample counts against the organization's plan like any upload.
 */
import { useState } from 'react';
import type { OrganizationSummary } from '../../platform/wire-sources';
import { loadedValue, useLoad } from '../primitives';
import { useSession } from '../session';

/** The organization a sample goes into: the first one the person belongs to that is not their personal one, else the personal one. */
export function sampleHome(orgs: readonly OrganizationSummary[]): OrganizationSummary | undefined {
  return orgs.find((o) => !o.personal) ?? orgs[0];
}

export function SampleStarter(props: { onOpened: (workspaceId: string, name: string) => Promise<void> | void }) {
  const { client } = useSession();
  const samples = useLoad(() => client.samples(), [client]);
  const orgs = useLoad(() => client.organizations(), [client]);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const list = loadedValue(samples.state) ?? [];
  const home = sampleHome(loadedValue(orgs.state) ?? []);
  // nothing to offer (no samples on this instance, or they could not be read): the section is left out, not shown broken
  if (list.length === 0 || home === undefined) return null;
  return (
    <section className="wk-card" aria-label="Try a sample workspace">
      <h2>Or try a sample</h2>
      <p className="wk-di">
        A made-up business with its documents, so you can see what XO does before adding your own. It goes into {home.name}.
      </p>
      <ul className="wk-samples">
        {list.map((s) => (
          <li key={s.id}>
            <b>{s.name}</b>
            <small>
              {s.industry} · {s.files === 1 ? '1 document' : `${s.files} documents`}
            </small>
            <p className="wk-di">{s.summary}</p>
            <button
              type="button"
              className="wk-btn"
              disabled={busy !== undefined}
              aria-label={`Open the sample ${s.name}`}
              onClick={() => {
                setBusy(s.id);
                setFailure(undefined);
                void client.startSampleWorkspace(home.orgId, s.id).then(async (r) => {
                  if (!r.ok) {
                    setBusy(undefined);
                    setFailure(r.problem.message);
                    return;
                  }
                  await props.onOpened(r.value.workspaceId, r.value.name ?? s.name);
                  setBusy(undefined);
                });
              }}
            >
              {busy === s.id ? 'Opening…' : 'Open this sample'}
            </button>
          </li>
        ))}
      </ul>
      {failure !== undefined ? (
        <p className="wk-err" role="alert">
          {failure}
        </p>
      ) : null}
    </section>
  );
}
