/**
 * ADR 0090: places outside XO a workflow may send its rows to — a webhook that feeds another system or an automation service, or a
 * chat channel's incoming webhook. A manager adds them; their addresses are kept sealed and never shown again.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import { Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { ActionMenu, Disclosure, Field, Select, TextField } from './kit';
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
    <section className="stack ys" aria-labelledby="dest-h">
      <h3 id="dest-h" className="visually-hidden">
        Destinations
      </h3>
      <p className="muted small">
        Places outside XO a workflow can send its rows to, after a person approves each run: a webhook that feeds another system or an
        automation service, or a chat channel. Workflows name a destination; they never choose an address.
      </p>
      {list.state.phase === 'loading' ? <Skeleton label="Loading destinations" rows={2} /> : null}
      {list.state.phase === 'error' ? <ProblemNotice problem={list.state.problem} onRetry={list.reload} /> : null}
      {list.state.phase === 'ready' && items.length === 0 ? <p className="muted small">No destination yet.</p> : null}
      {items.length > 0 ? (
        <ul className="kv-list" aria-label="Destinations">
          {items.map((d) => (
            <li key={d.destinationId} className="kv-row">
              <div className="kv-main">
                <strong>{d.name}</strong>
                <span className="muted small">
                  {d.kind === 'chat' ? 'Chat channel' : 'Webhook'} · {d.host}
                </span>
              </div>
              {props.canManage ? (
                <ActionMenu
                  label={`More for ${d.name}`}
                  items={[
                    {
                      id: 'remove',
                      label: 'Remove…',
                      tone: 'danger',
                      confirm: {
                        title: `Remove ${d.name}?`,
                        consequence: 'Workflows that send here stop before that step until it is added again.',
                        confirmLabel: `Remove ${d.name}`,
                      },
                      onSelect: () => void remove(d.destinationId),
                    },
                  ]}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {props.canManage ? (
        list.state.phase === 'ready' ? (
          <Disclosure summary="Add a destination" defaultOpen={items.length === 0}>
            <form
              className="stack"
              aria-label="Add a destination"
              onSubmit={(e) => {
                e.preventDefault();
                void add();
              }}
            >
              <div className="ys-grid">
                <Field label="Name people will use">
                  <TextField
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={60}
                    placeholder="Order desk"
                    autoComplete="off"
                  />
                </Field>
                <Field label="What it is">
                  <Select
                    value={kind}
                    onChange={(e) => setKind(e.target.value === 'chat' ? 'chat' : 'webhook')}
                    options={[
                      { value: 'webhook', label: 'A webhook (each row sent as data)' },
                      { value: 'chat', label: 'A chat channel (each row as a message)' },
                    ]}
                  />
                </Field>
                <div className="ys-wide">
                  <Field label="Its https address" hint="Kept sealed: it is not shown again after it is added.">
                    <TextField
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      type="url"
                      placeholder="https://"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </Field>
                </div>
              </div>
              <div className="row">
                <Button type="submit" variant="primary" disabled={name.trim().length < 2 || !url.trim().startsWith('http')}>
                  Add destination
                </Button>
              </div>
            </form>
          </Disclosure>
        ) : null
      ) : (
        <p className="muted small">Someone who manages this workspace adds destinations.</p>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
