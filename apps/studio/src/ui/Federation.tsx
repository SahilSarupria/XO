/**
 * X20 — the protocol beyond one registry, in Studio. For an organisation's catalogue: the catalogues it mirrors (each synced on
 * demand, with what came in, what was already here and what was refused and why) and the catalogues it names as federation peers.
 * For a workspace's connection to another registry: a check that it is a conformant registry, check by check.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { CatalogueMirror, ConformanceReport, HostedRegistry, MirrorSync } from '../platform/wire-registries';
import { Field, TextArea, TextField } from './kit';
import { Badge, Button, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/** One sync, in a sentence. */
export function syncWords(r: MirrorSync): string {
  const parts = [
    r.fetched.length === 0 ? 'nothing new' : `brought in ${r.fetched.map((f) => `${f.name} ${f.version}`).join(', ')}`,
    `${r.already} already here`,
    ...(r.refused.length > 0 ? [`${r.refused.length} refused`] : []),
    ...(r.remaining > 0 ? [`${r.remaining} left for the next sync`] : []),
  ];
  return `${parts.join(', ')} (of ${r.listed} listed)`;
}

export function CatalogueFederation(props: { orgId: string }) {
  const { client } = useSession();
  const state = useLoad(() => client.catalogueMirrors(props.orgId), [client, props.orgId]);
  const s = loadedValue(state.state);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [peers, setPeers] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [synced, setSynced] = useState<Record<string, MirrorSync>>({});
  if (state.state.phase === 'loading' && s === undefined) return <Skeleton label="Loading the mirrors" rows={2} />;
  if (state.state.phase === 'error') return <ProblemNotice problem={state.state.problem} onRetry={state.reload} />;
  if (s === undefined) return null;
  const act = async <T,>(
    key: string,
    fn: () => Promise<{ ok: true; value: T } | { ok: false; problem: ApiProblem }>,
  ): Promise<T | undefined> => {
    setBusy(key);
    setProblem(undefined);
    const r = await fn();
    setBusy(undefined);
    if (!r.ok) {
      setProblem(r.problem);
      state.reload();
      return undefined;
    }
    state.reload();
    return r.value;
  };
  const peerText = peers ?? s.peers.join('\n');
  return (
    <div className="stack" aria-label="Mirrors and peers">
      <p className="small muted">
        This catalogue can mirror others: it brings in what they hold and it does not, checks every package as it would one published here,
        and keeps each byte for byte, so its signatures stay its publisher’s. A version this catalogue already holds with other content is
        never replaced.
      </p>
      {s.mirrors.length === 0 ? <p className="small muted">It mirrors no catalogue.</p> : null}
      {s.mirrors.length > 0 ? (
        <ul className="bare-list stack" aria-label="Mirrored catalogues">
          {s.mirrors.map((m: CatalogueMirror) => {
            const last = synced[m.mirrorId] ?? m.lastSync;
            return (
              <li key={m.mirrorId} className="stack">
                <div className="row between">
                  <span>
                    <strong>{m.name}</strong> <span className="small mono muted">{m.url}</span>
                  </span>
                  <span className="row">
                    <Button
                      aria-label={`Sync ${m.name} now`}
                      pending={busy === `sync:${m.mirrorId}`}
                      onClick={() =>
                        void act(`sync:${m.mirrorId}`, () => client.syncCatalogueMirror(props.orgId, m.mirrorId)).then((r) => {
                          if (r !== undefined) setSynced({ ...synced, [m.mirrorId]: r });
                        })
                      }
                    >
                      Sync now
                    </Button>
                    <Button
                      variant="quiet"
                      aria-label={`Stop mirroring ${m.name}`}
                      pending={busy === `rm:${m.mirrorId}`}
                      onClick={() => void act(`rm:${m.mirrorId}`, () => client.removeCatalogueMirror(props.orgId, m.mirrorId))}
                    >
                      Stop mirroring
                    </Button>
                  </span>
                </div>
                {last !== undefined ? (
                  <p className="small" role="status">
                    Last synced {formatWhen(last.at)}: {syncWords(last)}.
                  </p>
                ) : (
                  <p className="small muted">Not synced yet.</p>
                )}
                {last !== undefined && last.refused.length > 0 ? (
                  <ul className="bare-list small" aria-label={`Refused from ${m.name}`}>
                    {last.refused.map((r) => (
                      <li key={`${r.name}@${r.version}`}>
                        {r.name} {r.version}: {r.why}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {m.lastError !== undefined ? (
                  <p className="small k-error">
                    The last sync failed {formatWhen(m.lastError.at)}: {m.lastError.message}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void act('add', () => client.addCatalogueMirror(props.orgId, url.trim(), token.trim())).then((r) => {
            if (r !== undefined) {
              setUrl('');
              setToken('');
            }
          });
        }}
      >
        <Field label="Mirror the catalogue at">
          <TextField
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://xo.partner.example/registry/v1/catalogues/…"
          />
        </Field>
        <Field label="Its read token" optional>
          <TextField type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <Button type="submit" disabled={url.trim() === ''} pending={busy === 'add'}>
          Mirror it
        </Button>
      </form>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const list = peerText
            .split(/\s+/)
            .map((p) => p.trim())
            .filter((p) => p !== '');
          void act('peers', () => client.setCataloguePeers(props.orgId, list)).then((r) => {
            if (r !== undefined) setPeers(undefined);
          });
        }}
      >
        <Field
          label="Catalogues it federates with"
          hint="One address a line. Other servers find them through this one (discovery only: federating copies nothing)."
          optional
        >
          <TextArea value={peerText} rows={3} onChange={(e) => setPeers(e.target.value)} />
        </Field>
        <div className="row">
          <Button type="submit" variant="quiet" disabled={peers === undefined} pending={busy === 'peers'}>
            Save the peers
          </Button>
        </div>
      </form>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

/** Whether a connected registry is a conformant XO registry, check by check. */
export function ConformanceCheck(props: { workspaceId: string; registry: HostedRegistry }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ConformanceReport | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const run = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.checkRegistryConformance(props.workspaceId, props.registry.registryId);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setReport(r.value);
  };
  return (
    <div className="stack">
      <div className="row">
        <Button variant="quiet" pending={busy} onClick={() => void run()}>
          Check it follows the XO protocol
        </Button>
      </div>
      {report !== undefined ? (
        <div className="stack" aria-label={`Conformance of ${props.registry.name}`}>
          <p className="small" role="status">
            {report.passed
              ? `${props.registry.name} is a conformant XO registry: every check held.`
              : `${props.registry.name} is not a conformant XO registry: ${report.checks.filter((c) => !c.ok).length} check(s) failed.`}
          </p>
          <ul className="bare-list stack small">
            {report.checks.map((c) => (
              <li key={c.id}>
                <Badge tone={c.skipped !== undefined ? 'neutral' : c.ok ? 'success' : 'warning'}>
                  {c.skipped !== undefined ? 'Not run' : c.ok ? 'Holds' : 'Fails'}
                </Badge>{' '}
                {c.requirement}
                <span className="muted"> — {c.skipped ?? c.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
