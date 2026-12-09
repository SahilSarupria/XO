/**
 * ADR 0090: places outside XO a workflow may send its rows to — a webhook that feeds another system or an automation service, or a
 * chat channel's incoming webhook. A manager adds them; their addresses are kept sealed and never shown again.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import { Button, ProblemNotice, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

export function Destinations(props: { workspaceId: string; canManage: boolean }) {
  const { client } = useSession();
  const list = useLoad(() => client.destinations(props.workspaceId), [props.workspaceId]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'webhook' | 'chat'>('webhook');
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const items = loadedValue(list.state) ?? [];
  const add = async () => {
    setProblem(undefined);
    const r = await client.addDestination(props.workspaceId, name.trim(), kind, url.trim());
    if (!r.ok) return setProblem(r.problem);
    setName('');
    setUrl('');
    list.reload();
  };
  const remove = async (id: string) => {
    setProblem(undefined);
    const r = await client.removeDestination(props.workspaceId, id);
    if (!r.ok) return setProblem(r.problem);
    list.reload();
  };
  return (
    <section className="stack" aria-labelledby="dest-h">
      <h3 id="dest-h">Destinations</h3>
      <p className="muted small">
        Places outside XO a workflow can send its rows to, after a person approves each run: a webhook that feeds another system or an
        automation service, or a chat channel. Workflows name a destination; they never choose an address.
      </p>
      {items.length === 0 ? (
        <p className="muted small">No destination yet.</p>
      ) : (
        <ul className="stack" aria-label="Destinations">
          {items.map((d) => (
            <li key={d.destinationId} className="row">
              <strong>{d.name}</strong>
              <span className="muted small">
                {d.kind === 'chat' ? 'chat channel' : 'webhook'} · {d.host}
              </span>
              {props.canManage ? (
                <Button variant="quiet" onClick={() => remove(d.destinationId)}>
                  Remove {d.name}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {props.canManage ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="stack">
            <span>Name people will use</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Order desk" />
          </label>
          <label className="stack">
            <span>What it is</span>
            <select value={kind} onChange={(e) => setKind(e.target.value === 'chat' ? 'chat' : 'webhook')}>
              <option value="webhook">A webhook (each row sent as data)</option>
              <option value="chat">A chat channel (each row as a message)</option>
            </select>
          </label>
          <label className="stack">
            <span>Its https address</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" placeholder="https://" />
          </label>
          <div className="row">
            <Button type="submit" variant="secondary" disabled={name.trim().length < 2 || !url.trim().startsWith('http')}>
              Add destination
            </Button>
          </div>
        </form>
      ) : (
        <p className="muted small">Someone who manages this workspace adds destinations.</p>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
