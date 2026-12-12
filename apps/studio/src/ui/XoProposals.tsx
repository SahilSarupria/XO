/**
 * ADR 0095 — XOs proposed for judgment no installed XO gives. Each proposal shows the goals it was seen in and where it stands;
 * a person takes each step (ask for it, choose the approved knowledge and worked examples, draft, check, review, approve, install),
 * and the platform refuses any step that is not the next. Nothing here installs anything until a manager does.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { XoProposalView } from '../platform/wire-constructed';
import { Badge, Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const STAGES = ['detected', 'proposed', 'knowledge', 'drafted', 'validated', 'reviewed', 'approved', 'installed'] as const;
const STAGE_WORDS: Readonly<Record<string, string>> = {
  detected: 'Noticed',
  proposed: 'Asked for',
  knowledge: 'Knowledge chosen',
  drafted: 'Drafted',
  validated: 'Checked',
  reviewed: 'Reviewed',
  approved: 'Approved',
  installed: 'Installed',
  rejected: 'Not wanted',
};
const NEXT: Readonly<Record<string, { readonly to: string; readonly label: string; readonly says: string }>> = {
  detected: { to: 'proposed', label: 'Ask for an XO for this', says: 'XO will then ask which approved knowledge it may rest on.' },
  knowledge: { to: 'drafted', label: 'Draft it', says: 'Built from exactly the knowledge and examples chosen; kept here, not installed.' },
  drafted: {
    to: 'validated',
    label: 'Check the draft',
    says: 'Checks it is well formed and runs it on its worked examples when a model is reachable.',
  },
  validated: {
    to: 'reviewed',
    label: 'Review safety and sources',
    says: 'Checks every piece of knowledge is still approved, that it never acts, and that none of your protected values is in it.',
  },
  reviewed: { to: 'approved', label: 'Approve this draft', says: 'Approves this exact draft. A manager does this.' },
  approved: {
    to: 'installed',
    label: 'Install it',
    says: 'Publishes it to this workspace’s Library and installs it. A manager does this.',
  },
};

/**
 * One worked example per line: facts, then "=>", then the answer you expect (yes, no or unsure), then optionally why after "|".
 * For instance: `indemnity_clause=Liability is capped at the fees paid => no | capped`.
 */
export function parseExamples(text: string): { facts: Record<string, string>; expected: string; reasoning?: string }[] | string {
  const out: { facts: Record<string, string>; expected: string; reasoning?: string }[] = [];
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line === '') continue;
    const m = /^(.*?)=>\s*(yes|no|unsure)\s*(?:\|\s*(.*))?$/i.exec(line);
    if (m === null) return `line ${i + 1}: write the facts, then "=>", then yes, no or unsure`;
    const facts: Record<string, string> = {};
    for (const part of m[1]!.split(';')) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const k = part
        .slice(0, eq)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      if (k !== '') facts[k] = part.slice(eq + 1).trim();
    }
    if (Object.keys(facts).length === 0) return `line ${i + 1}: give at least one fact as name=value`;
    out.push({ facts, expected: m[2]!.toLowerCase(), ...(m[3] !== undefined && m[3].trim() !== '' ? { reasoning: m[3].trim() } : {}) });
  }
  return out;
}

export function XoProposals(props: { workspaceId: string }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const list = useLoad(() => client.xoProposals(ws), [client, ws]);
  const proposals = loadedValue(list.state);
  if (proposals === undefined) return list.state.phase === 'error' ? null : <Skeleton label="Reading proposed XOs" />;
  if (proposals.length === 0) return null;
  return (
    <section className="stack" aria-labelledby="xop-h">
      <h3 id="xop-h">XOs proposed for what nothing installed covers</h3>
      <p className="muted small">
        When a goal needs judgment no installed XO gives, XO notes it here. A proposal is only a proposal: each step is yours to take, and
        nothing is installed until a manager approves the exact draft.
      </p>
      <ul className="stack" aria-label="Proposed XOs">
        {proposals.map((p) => (
          <li key={p.proposalId}>
            <Proposal workspaceId={ws} p={p} onChanged={list.reload} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Proposal(props: { workspaceId: string; p: XoProposalView; onChanged: () => void }) {
  const { client } = useSession();
  const p = props.p;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [rejecting, setRejecting] = useState(false);
  const [why, setWhy] = useState('');
  const step = async (body: Readonly<Record<string, unknown>> & { to: string }) => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.advanceXoProposal(props.workspaceId, p.proposalId, body);
    setBusy(false);
    if (!r.ok) setProblem(r.problem);
    else props.onChanged();
  };
  const done = p.stage === 'installed' || p.stage === 'rejected';
  const at = STAGES.indexOf(p.stage as (typeof STAGES)[number]);
  const next = NEXT[p.stage];
  return (
    <article className="cmp-card stack" aria-label={`Proposed XO: ${p.name}`}>
      <p>
        <strong>{p.name}</strong>{' '}
        <Badge tone={p.stage === 'installed' ? 'success' : p.stage === 'rejected' ? 'neutral' : 'warning'}>
          {STAGE_WORDS[p.stage] ?? p.stage}
        </Badge>
      </p>
      <p>Needed for {p.needs}.</p>
      <p className="muted small">
        Seen in {p.seenIn.length === 1 ? 'one goal' : `${p.seenIn.length} goals`}: {p.seenIn.map((s) => `“${s.goal}”`).join('; ')}
      </p>
      {at >= 0 ? (
        <ol className="muted small" aria-label="Where it stands">
          {STAGES.map((s, i) => (
            <li key={s} aria-current={i === at ? 'step' : undefined}>
              {i <= at ? '✓ ' : ''}
              {STAGE_WORDS[s]}
            </li>
          ))}
        </ol>
      ) : null}
      {p.knowledge !== undefined ? (
        <p className="small">
          Rests on {p.knowledge.length} approved piece{p.knowledge.length === 1 ? '' : 's'} of knowledge and {p.examples ?? 0} worked
          example
          {p.examples === 1 ? '' : 's'}.
        </p>
      ) : null}
      {p.validation !== undefined ? (
        <div className="small">
          <p>{p.validation.valid ? 'The draft is well formed.' : 'The draft is not ready yet:'}</p>
          {p.validation.issues.length > 0 ? (
            <ul>
              {p.validation.issues.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          ) : null}
          <p className="muted">Benchmark: {p.validation.benchmark}</p>
        </div>
      ) : null}
      {p.review !== undefined ? (
        <ul className="small" aria-label="Review">
          {[...p.review.provenance, ...p.review.safety].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      {p.draft !== undefined && (p.stage === 'reviewed' || p.stage === 'approved') ? (
        <p className="muted small">
          Draft {p.draft.version}, fingerprint <code>{p.draft.digest.slice(0, 19)}…</code>
        </p>
      ) : null}
      {p.installed !== undefined ? (
        <p className="small">Installed as version {p.installed.version}: it now appears under Expertise installed here.</p>
      ) : null}
      {p.rejected !== undefined ? <p className="muted small">Not wanted: {p.rejected}</p> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {p.stage === 'proposed' ? <CollectKnowledge workspaceId={props.workspaceId} p={p} busy={busy} onStep={(b) => void step(b)} /> : null}
      {!done && next !== undefined ? (
        <div className="stack">
          <p className="muted small">{next.says}</p>
          <div className="cmp-actions">
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void step(next.to === 'approved' ? { to: 'approved', digest: p.draft?.digest } : { to: next.to })}
            >
              {next.label}
            </Button>
          </div>
        </div>
      ) : null}
      {!done ? (
        rejecting ? (
          <div className="cmp-actions">
            <input
              aria-label="Why it is not wanted"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              placeholder="Why not (optional)"
            />
            <Button variant="secondary" disabled={busy} onClick={() => void step({ to: 'rejected', why })}>
              Don’t make it
            </Button>
            <Button variant="quiet" onClick={() => setRejecting(false)}>
              Keep it
            </Button>
          </div>
        ) : (
          <div>
            <Button variant="quiet" onClick={() => setRejecting(true)}>
              Not wanted
            </Button>
          </div>
        )
      ) : null}
    </article>
  );
}

function CollectKnowledge(props: {
  workspaceId: string;
  p: XoProposalView;
  busy: boolean;
  onStep: (b: Readonly<Record<string, unknown>> & { to: string }) => void;
}) {
  const { client } = useSession();
  const detail = useLoad(() => client.xoProposal(props.workspaceId, props.p.proposalId), [client, props.workspaceId, props.p.proposalId]);
  const knowledge = loadedValue(detail.state)?.knowledge;
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [examples, setExamples] = useState('');
  const [error, setError] = useState<string | undefined>();
  if (knowledge === undefined) return <Skeleton label="Reading the approved knowledge" />;
  return (
    <div className="stack" role="group" aria-label="Knowledge and examples">
      <p className="small">
        <strong>Which approved knowledge may it rest on?</strong> Only knowledge approved in this workspace and still in force is offered.
      </p>
      {knowledge.length === 0 ? (
        <p className="muted small">No approved knowledge yet. Add a document under Sources and approve what XO learns from it.</p>
      ) : (
        <ul className="stack" aria-label="Approved knowledge">
          {knowledge.map((k) => (
            <li key={k.claimId}>
              <label>
                <input
                  type="checkbox"
                  checked={chosen.includes(k.claimId)}
                  onChange={(e) => setChosen((c) => (e.target.checked ? [...c, k.claimId] : c.filter((x) => x !== k.claimId)))}
                />{' '}
                {k.text}
              </label>
            </li>
          ))}
        </ul>
      )}
      <label className="small" htmlFor={`ex-${props.p.proposalId}`}>
        <strong>Worked examples</strong>: one per line, the facts, then “=&gt;”, then yes, no or unsure, then why after “|”. At least three,
        with more than one answer.
      </label>
      <textarea
        id={`ex-${props.p.proposalId}`}
        rows={4}
        value={examples}
        onChange={(e) => setExamples(e.target.value)}
        placeholder="clause=Liability is capped at the fees paid => no | capped"
      />
      {error !== undefined ? <p className="error small">{error}</p> : null}
      <div className="cmp-actions">
        <Button
          variant="primary"
          disabled={props.busy || chosen.length === 0}
          onClick={() => {
            const ex = parseExamples(examples);
            if (typeof ex === 'string') return setError(ex);
            setError(undefined);
            props.onStep({ to: 'knowledge', claimIds: chosen, examples: ex });
          }}
        >
          Use this knowledge
        </Button>
      </div>
    </div>
  );
}
