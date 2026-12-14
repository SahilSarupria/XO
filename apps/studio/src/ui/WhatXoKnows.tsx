import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { ChangeSetView, KnowledgeRecordRow } from '../platform/wire-xo-knowledge';
import { useGuardedAction } from './actions';
import { HowXoSeesYourBusiness } from './HowXoSeesYourBusiness';
import { OrganisationRules } from './OrganisationRules';
import { Badge, Button, EmptyState, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad, When } from './primitives';
import { Banner, Disclosure, Field, TextField } from './kit';
import { useSession } from './session';

/**
 * UW-12b (ADR 0052) — what XO knows about this workspace. Approved knowledge only changes through a change set that a reviewer
 * approves; this screen shows what is known, what disagrees, which packs give it meaning, what is waiting for review (with what it
 * would change and which workflows it touches) and the history, from which a person can propose going back. Nothing here changes
 * what XO knows by itself: approving, rejecting and rolling back are the platform's own checked decisions.
 */
export function WhatXoKnows(props: { workspaceId: string; role?: WorkspaceRole }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const head = useLoad(() => client.xoKnowledgeState(ws), [client, ws]);
  const records = useLoad(() => client.xoKnowledgeRecords(ws), [client, ws]);
  const conflicts = useLoad(() => client.xoKnowledgeConflicts(ws), [client, ws]);
  const packs = useLoad(() => client.xoKnowledgePacks(ws), [client, ws]);
  const proposed = useLoad(() => client.xoKnowledgeChangeSets(ws, 'proposed'), [client, ws]);
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState<string | undefined>();
  const h = loadedValue(head.state);
  const recordRows = loadedValue(records.state) ?? [];
  const conflictRows = loadedValue(conflicts.state) ?? [];
  const packRows = loadedValue(packs.state) ?? [];
  const [outcome, setOutcome] = useState<string | undefined>();
  const reloadAll = (message?: string) => {
    if (message !== undefined) setOutcome(message);
    head.reload();
    records.reload();
    conflicts.reload();
    proposed.reload();
  };
  return (
    <section className="section wxk" aria-labelledby="wk-h">
      <h2 id="wk-h">What XO knows</h2>
      {head.state.phase === 'error' && h === undefined ? <ProblemNotice problem={head.state.problem} onRetry={head.reload} /> : null}
      {h === undefined && head.state.phase !== 'error' ? <Skeleton label="Loading what XO knows" /> : null}
      {h !== undefined ? (
        <p className="wxk-summary" aria-label="Summary">
          {h.records.entity} {h.records.entity === 1 ? 'thing' : 'things'}, {h.records.claim} {h.records.claim === 1 ? 'fact' : 'facts'} and{' '}
          {h.records.relationship} {h.records.relationship === 1 ? 'link' : 'links'} are known.{' '}
          {h.conflicts.open === 0
            ? 'Nothing disagrees.'
            : `${h.conflicts.open} ${h.conflicts.open === 1 ? 'disagreement needs' : 'disagreements need'} a decision.`}
        </p>
      ) : null}

      <form
        className="inline-add wxk-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim() !== '') setSearched(query.trim());
        }}
      >
        <Field label="Search what XO knows">
          <TextField value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A name, a word, a rule…" autoComplete="off" />
        </Field>
        <Button type="submit" disabled={query.trim() === ''}>
          Search
        </Button>
      </form>
      {searched !== undefined ? <SearchResults key={searched} workspaceId={ws} q={searched} /> : null}

      {outcome !== undefined ? <Banner tone="positive" title={outcome} /> : null}

      <HowXoSeesYourBusiness workspaceId={ws} {...(props.role !== undefined ? { role: props.role } : {})} />
      <OrganisationRules workspaceId={ws} canManage={can(props.role, 'manage')} />

      <section className="wxk-part" aria-labelledby="wxk-known-h">
        <h3 id="wxk-known-h">Known</h3>
        {recordRows.length === 0 ? (
          records.state.phase === 'error' ? (
            <ProblemNotice problem={records.state.problem} onRetry={records.reload} />
          ) : records.state.phase === 'loading' ? (
            <Skeleton label="Loading what is known" rows={3} />
          ) : (
            <p className="muted small">Nothing has been approved yet.</p>
          )
        ) : (
          <Known rows={recordRows} />
        )}
      </section>

      <section className="wxk-part" aria-labelledby="wxk-dis-h">
        <h3 id="wxk-dis-h">Disagreements</h3>
        {conflictRows.length === 0 ? (
          <p className="muted small">Nothing XO knows disagrees with anything else.</p>
        ) : (
          <ul className="wxk-rows" aria-label="Disagreements">
            {conflictRows.map((c) => (
              <li key={c.id} className="wxk-row">
                <span className="wxk-row-text">{c.reason}</span>
                <Badge tone={c.status === 'unresolved' ? 'warning' : 'neutral'}>{c.status === 'unresolved' ? 'Open' : 'Settled'}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="wxk-part" aria-labelledby="wxk-rev-h">
        <h3 id="wxk-rev-h">Waiting for review</h3>
        {(loadedValue(proposed.state) ?? []).length === 0 ? (
          <p className="muted small">No change is waiting.</p>
        ) : (
          <ul className="wxk-cards" aria-label="Changes waiting for review">
            {(loadedValue(proposed.state) ?? []).map((c) => (
              <li key={c.changeSetId}>
                <ChangeSetCard workspaceId={ws} role={props.role} changeSet={c} onChanged={reloadAll} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <History workspaceId={ws} role={props.role} onChanged={() => reloadAll()} />

      <section className="wxk-part" aria-labelledby="wxk-packs-h">
        <h3 id="wxk-packs-h">Knowledge packs</h3>
        <p className="muted small">A pack gives what XO knows its meaning: the kinds of things, facts and links it can hold.</p>
        {packRows.length === 0 ? (
          <p className="muted small">No pack is installed. XO keeps what it knows but does not interpret it.</p>
        ) : (
          <ul className="wxk-rows" aria-label="Installed packs">
            {packRows.map((p) => (
              <li key={p.namespace} className="wxk-row">
                <span className="wxk-row-text">
                  {p.packId} {p.version}
                </span>
                <span className="muted small">{p.namespace}</span>
              </li>
            ))}
          </ul>
        )}
        {can(props.role, 'manage') ? (
          <Disclosure summary="Add a knowledge pack">
            <AddPack workspaceId={ws} onAdded={() => packs.reload()} />
          </Disclosure>
        ) : null}
      </section>
    </section>
  );
}

const SHOWN = 8;
const LINK_WORDS: Readonly<Record<string, string>> = { REQUIRES: 'Needs', REFERENCES: 'Mentions', PART_OF: 'Part of', OWNS: 'Owns' };
/** What a group of records is, in words, by the kind of record and the pack term it uses. */
function groupOf(r: KnowledgeRecordRow): string | undefined {
  if (r.kind === 'relationship') return undefined;
  if (r.kind === 'entity') return 'Things XO knows about';
  // rules of the organisation and words it uses are shown above, where they are set
  if (r.type.startsWith('xo-policy:') || r.type.startsWith('xo-org:')) return undefined;
  if (r.type === 'xo:constraint') return 'Rules from your documents';
  if (r.type === 'xo:capability') return 'What the business does';
  return 'Other facts';
}
const GROUP_ORDER = ['Rules from your documents', 'What the business does', 'Things XO knows about', 'Other facts'];

/** What is known, grouped and in the words it was read from; each record's links are read as sentences under it. */
function Known(props: { rows: readonly KnowledgeRecordRow[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const byId = new Map(props.rows.map((r) => [r.recordId, r]));
  const links = new Map<string, { word: string; to: string }[]>();
  for (const r of props.rows) {
    if (r.kind !== 'relationship' || r.from === undefined || r.to === undefined) continue;
    const target = byId.get(r.to);
    if (target === undefined) continue;
    const suffix = r.type.split('.').pop() ?? r.type;
    const word = LINK_WORDS[suffix] ?? suffix.charAt(0) + suffix.slice(1).toLowerCase().replace(/_/g, ' ');
    links.set(r.from, [...(links.get(r.from) ?? []), { word, to: target.text ?? target.label }]);
  }
  const groups = new Map<string, KnowledgeRecordRow[]>();
  for (const r of props.rows) {
    const g = groupOf(r);
    if (g !== undefined) groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  const ordered = GROUP_ORDER.filter((g) => groups.has(g));
  if (ordered.length === 0) return <p className="muted small">What is known is shown above, where it is set.</p>;
  return (
    <ul className="wxk-groups" aria-label="Known records">
      {ordered.map((g) => {
        const rows = groups.get(g)!;
        const all = open.has(g);
        return (
          <li key={g}>
            <h4 className="wxk-group">
              {g} <span className="muted">{rows.length}</span>
            </h4>
            <ul className="wxk-rows">
              {(all ? rows : rows.slice(0, SHOWN)).map((r) => {
                const own = new Map<string, string[]>();
                for (const l of links.get(r.recordId) ?? []) own.set(l.word, [...(own.get(l.word) ?? []), l.to]);
                return (
                  <li key={r.recordId} className="wxk-row wxk-record">
                    <span className="wxk-row-text">{r.text ?? r.label}</span>
                    <span className="muted small">
                      {r.text !== undefined && r.text !== r.label && !r.label.includes(':') ? `${r.label} · ` : ''}
                      {r.evidence === 0 ? 'Told by a person' : `From ${r.evidence} ${r.evidence === 1 ? 'source' : 'sources'}`}
                    </span>
                    {[...own].map(([word, tos]) => (
                      <span key={word} className="small wxk-links">
                        {word}: {[...new Set(tos)].map((t) => `“${t}”`).join(', ')}
                      </span>
                    ))}
                  </li>
                );
              })}
            </ul>
            {rows.length > SHOWN ? (
              <button
                type="button"
                className="k-link small"
                onClick={() => setOpen((s) => (all ? new Set([...s].filter((x) => x !== g)) : new Set([...s, g])))}
              >
                {all ? 'Show fewer' : `Show all ${rows.length}`}
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const originWords = (origin: string): string => {
  switch (origin) {
    case 'run-outcome':
      return 'Proposed from what happened in a run';
    case 'rollback':
      return 'Proposed to go back to an earlier state';
    case 'xoir-reconciliation':
      return 'Proposed from a compiled workflow';
    case 'model-derivation':
      return 'Read from a source by a model, checked against it';
    case 'import':
      return 'Imported';
    default:
      return 'Proposed by a person';
  }
};

function ChangeSetCard(props: {
  workspaceId: string;
  role?: WorkspaceRole;
  changeSet: ChangeSetView;
  onChanged: (message?: string) => void;
}) {
  const { client } = useSession();
  const c = props.changeSet;
  const preview = useLoad(
    () => client.xoKnowledgeChangeSetPreview(props.workspaceId, c.changeSetId),
    [client, props.workspaceId, c.changeSetId],
  );
  const p = loadedValue(preview.state);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [done, setDone] = useState<string | undefined>();
  const { run, busy } = useGuardedAction();
  const reviewer = can(props.role, 'review');
  const decide = (action: 'approve' | 'reject') =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.decideKnowledgeChangeSet(props.workspaceId, c.changeSetId, action, reason.trim());
      if (!r.ok) {
        setProblem(r.problem);
        return;
      }
      const message = action === 'approve' ? 'Approved. XO now knows this.' : 'Rejected. XO knowledge is unchanged.';
      setDone(message);
      props.onChanged(message);
    });
  return (
    <div className="wxk-card" aria-label="A change waiting for review">
      <p className="wxk-card-title">{originWords(c.origin)}</p>
      <p className="muted small">
        By {c.proposedBy} <When iso={c.proposedAt} />; {c.operations} {c.operations === 1 ? 'change' : 'changes'}.
      </p>
      {preview.state.phase === 'error' && p === undefined ? (
        <ProblemNotice problem={preview.state.problem} onRetry={preview.reload} />
      ) : null}
      {p !== undefined ? (
        <>
          <ul className="wxk-diff" aria-label="What it would change">
            {p.diff.added > 0 ? <li>{p.diff.added} added</li> : null}
            {p.diff.superseded > 0 ? <li>{p.diff.superseded} replaced by newer facts</li> : null}
            {p.diff.retired > 0 ? <li>{p.diff.retired} retired</li> : null}
            {p.diff.restored > 0 ? <li>{p.diff.restored} restored</li> : null}
            {p.diff.conflictsOpened > 0 ? <li>{p.diff.conflictsOpened} new disagreements</li> : null}
          </ul>
          <p className="small" aria-label="Workflows it touches">
            {p.affected.count === 0
              ? 'No certified workflow uses this knowledge.'
              : `It touches ${p.affected.count} certified ${p.affected.count === 1 ? 'workflow' : 'workflows'}, which will need certifying again if their knowledge changes.`}
          </p>
          {p.stale ? (
            <p className="notice notice-warning small">
              What XO knows has changed since this was proposed. It cannot be approved as it is.
            </p>
          ) : null}
          {p.findings.map((f) => (
            <p key={f.message} className="small muted">
              {f.message}
            </p>
          ))}
        </>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {done !== undefined ? (
        <Banner tone="positive" title={done} />
      ) : (
        <div className="wxk-decide">
          <Field label="Reason">
            <TextField value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What you checked" autoComplete="off" />
          </Field>
          <Button
            variant="primary"
            onClick={() => decide('approve')}
            disabled={!reviewer || reason.trim() === '' || p?.stale === true}
            pending={busy}
            title={reviewer ? undefined : whyNot(props.role, 'review', 'approving knowledge')}
          >
            Approve
          </Button>
          <Button onClick={() => decide('reject')} disabled={!reviewer || reason.trim() === ''} pending={busy}>
            Reject
          </Button>
        </div>
      )}
    </div>
  );
}

function History(props: { workspaceId: string; role?: WorkspaceRole; onChanged: () => void }) {
  const { client, mode } = useSession();
  const states = useLoad(() => client.xoKnowledgeStates(props.workspaceId), [client, props.workspaceId]);
  const list = loadedValue(states.state);
  const [target, setTarget] = useState<string | undefined>();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const { run, busy } = useGuardedAction();
  const reviewer = can(props.role, 'review');
  const rollback = () =>
    void run(async () => {
      if (target === undefined) return;
      setProblem(undefined);
      const r = await client.proposeKnowledgeRollback(props.workspaceId, target, reason.trim());
      if (!r.ok) {
        setProblem(r.problem);
        return;
      }
      setNote('Proposed. Someone else has to approve it before XO goes back.');
      setTarget(undefined);
      setReason('');
      props.onChanged();
    });
  const verify = (stateId: string) =>
    void run(async () => {
      const r = await client.verifyKnowledgeState(props.workspaceId, stateId);
      setNote(r.ok ? (r.value.verified ? 'Checked: nothing was altered.' : `Checked: ${r.value.findings} problems found.`) : undefined);
      if (!r.ok) setProblem(r.problem);
    });
  if (list === undefined)
    return states.state.phase === 'error' ? <ProblemNotice problem={states.state.problem} onRetry={states.reload} /> : null;
  return (
    <section className="wxk-part" aria-label="History">
      <h3>History</h3>
      {list.states.length === 0 ? <EmptyState title="No history yet">Each approved change appears here.</EmptyState> : null}
      <ol className="wxk-rows" aria-label="Earlier states of what XO knows">
        {list.states.map((s, i) => (
          <li key={s.stateId} className="wxk-row wxk-state">
            <span className="wxk-row-text">
              {i === 0 ? 'Now' : new Date(s.createdAt).getTime() < 86_400_000 ? 'When XO started' : <When iso={s.createdAt} />}
              {mode === 'builder' ? <span className="muted small"> · {s.stateId.slice(0, 12)}</span> : null}
            </span>
            <Button variant="quiet" onClick={() => verify(s.stateId)} disabled={busy}>
              Check it
            </Button>
            {i > 0 ? (
              <Button
                variant="quiet"
                onClick={() => setTarget(s.stateId)}
                disabled={!reviewer}
                title={reviewer ? undefined : whyNot(props.role, 'review', 'going back')}
              >
                Go back to this
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      {target !== undefined ? (
        <div className="wxk-card" role="group" aria-label="Go back">
          <p className="small">
            This proposes going back to state {target.slice(0, 12)}. Everything approved since is set aside, not deleted, and someone else
            has to approve the change.
          </p>
          <div className="wxk-decide">
            <Field label="Why?">
              <TextField value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" />
            </Field>
            <Button variant="primary" onClick={rollback} disabled={reason.trim() === ''} pending={busy}>
              Propose going back
            </Button>
            <Button variant="quiet" onClick={() => setTarget(undefined)}>
              Not now
            </Button>
          </div>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {note !== undefined ? <Banner tone="positive" title={note} /> : null}
    </section>
  );
}

function SearchResults(props: { workspaceId: string; q: string }) {
  const { client } = useSession();
  const hits = useLoad(() => client.xoKnowledgeSearch(props.workspaceId, props.q), [client, props.workspaceId, props.q]);
  const list = loadedValue(hits.state);
  if (hits.state.phase === 'error' && list === undefined) return <ProblemNotice problem={hits.state.problem} onRetry={hits.reload} />;
  if (list === undefined) return <Skeleton label="Searching" />;
  if (list.length === 0)
    return (
      <p className="muted small" role="status">
        Nothing matches &ldquo;{props.q}&rdquo;.
      </p>
    );
  return (
    <ul className="wxk-rows" aria-label="Search results">
      {list.map((x) => (
        <li key={x.recordId} className="wxk-row wxk-record">
          <span className="wxk-row-text">{x.text}</span>
          <span className="muted small">
            {x.evidence === 0 ? 'Told by a person' : `From ${x.evidence} ${x.evidence === 1 ? 'source' : 'sources'}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Adds a knowledge pack from its file (a pack artifact: manifest and digest), which the platform checks before installing. */
function AddPack(props: { workspaceId: string; onAdded: () => void }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [notJson, setNotJson] = useState(false);
  const [added, setAdded] = useState<string | undefined>();
  return (
    <div className="stack">
      <Field label="Add a knowledge pack from its file" hint="A pack’s file is checked by XO before it is installed.">
        <TextField
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file === undefined) return;
            setProblem(undefined);
            setNotJson(false);
            setAdded(undefined);
            let artifact: unknown;
            try {
              artifact = JSON.parse(await textOf(file));
            } catch {
              return setNotJson(true);
            }
            setBusy(true);
            const r = await client.installKnowledgePack(props.workspaceId, artifact);
            setBusy(false);
            if (!r.ok) return setProblem(r.problem);
            setAdded(file.name);
            props.onAdded();
          }}
        />
      </Field>
      {notJson ? (
        <p className="k-error" role="alert">
          That file is not a knowledge pack: it is not JSON.
        </p>
      ) : null}
      {added !== undefined ? <Banner tone="positive" title={`Added the pack in ${added}.`} /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

/** A file's text: `File.text()` where the browser has it, a FileReader otherwise. */
function textOf(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}
