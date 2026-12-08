/**
 * ADR 0084–0085 — what XO learned doing a workflow's work, and what that saved. Each document is decided once: a rule, knowledge a
 * person confirmed before, a model's proposal that rules checked, or a person. A person's answer becomes knowledge, and the next
 * document like it is decided with no question and no model. The comparison with a model reading every document is an estimate,
 * and says so. Nothing here names an industry.
 */
import { useRef, useState } from 'react';
import type { parseExportedSkill, ReplayView, SkillView, Tier, TierCounts, ValueView } from '../platform/wire-learning';

type ExportedSkill = ReturnType<typeof parseExportedSkill>;
import { Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { Figure, State, plural } from './desk';
import type { ApiProblem } from '../platform/client';

const TIER_WORDS: Record<Tier, string> = {
  rule: 'a rule',
  knowledge: 'what XO learned',
  model: 'a model, checked',
  person: 'a person',
};
const TIER_ORDER: readonly Tier[] = ['knowledge', 'rule', 'model', 'person'];

/** Bytes in the unit a person reads. */
export function bytesInWords(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Millionths of a currency as money. */
function micros(n: number, currency = 'USD'): string {
  const v = n / 1_000_000;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: v < 1 ? 4 : 2 }).format(v);
  } catch {
    return `${currency} ${v.toFixed(4)}`;
  }
}

/** One bar split by how decisions were made; its label says it in words. */
export function TierBar(props: { counts: TierCounts; label: string; size?: 'thin' }) {
  const total = TIER_ORDER.reduce((n, t) => n + props.counts[t], 0);
  const words = TIER_ORDER.filter((t) => props.counts[t] > 0)
    .map((t) => `${props.counts[t]} by ${TIER_WORDS[t]}`)
    .join(', ');
  return (
    <div className="desk-bar" data-size={props.size} role="img" aria-label={`${props.label}: ${total === 0 ? 'nothing yet' : words}`}>
      {total === 0 ? <span className="desk-bar-seg" data-tone="open" style={{ flexGrow: 1 }} /> : null}
      {TIER_ORDER.filter((t) => props.counts[t] > 0).map((t) => (
        <span key={t} className="desk-bar-seg" data-tone={`tier-${t}`} style={{ flexGrow: props.counts[t] }} />
      ))}
    </div>
  );
}

function TierLegend() {
  return (
    <ul className="desk-legend" aria-hidden="true">
      {TIER_ORDER.map((t) => (
        <li key={t}>
          <span className="desk-key" data-tone={`tier-${t}`} />
          {TIER_WORDS[t]}
        </li>
      ))}
    </ul>
  );
}

const monthName = (period: string): string => {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (m === null) return period;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

export function LearningPanel(props: {
  workspaceId: string;
  extensionId: string;
  /** The schemas this workflow reads: its kept layouts are those of these schemas. */
  schemaIds: readonly string[];
  canManage: boolean;
  refresh: number;
}) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const value = useLoad(() => client.workflowValue(ws, props.extensionId), [ws, props.extensionId, props.refresh]);
  const layouts = useLoad(() => client.rememberedLayouts(ws), [ws, props.refresh]);
  const skills = useLoad(() => client.skills(ws), [ws, props.refresh]);
  const v = loadedValue(value.state);
  if (value.state.phase === 'error') return <ProblemNotice problem={value.state.problem} />;
  if (v === undefined) return <Skeleton label="Loading what XO learned" rows={6} />;
  const named = new Map<string, string>();
  for (const l of loadedValue(layouts.state) ?? []) named.set(l.claimId, l.sourceName !== undefined ? `Layout of ${l.sourceName}` : l.text);
  for (const s of loadedValue(skills.state) ?? [])
    for (const l of s.layouts) named.set(`skill:${s.id}:${l.id}`, `From the skill package “${s.name}”`);
  // every answer kept for this workflow's documents, used or not yet
  const used = new Map(v.knowledge.map((k) => [k.knowledge, k]));
  const kept = [
    ...v.knowledge,
    ...(loadedValue(layouts.state) ?? [])
      .filter((l) => props.schemaIds.includes(l.schemaId) && !used.has(l.claimId))
      .map((l) => ({ knowledge: l.claimId, uses: 0, confirmed: 0, corrected: 0, lastUsed: '' })),
  ];
  return (
    <div className="desk-learning">
      <section className="desk-panel" aria-labelledby="learned-h">
        <h3 id="learned-h">How each document was decided</h3>
        <p className="desk-note">
          XO decides each document once. When a person answers, the answer is kept, and the next document like it is decided with no
          question and no model.
        </p>
        {v.decisions === 0 ? (
          <p className="desk-note">Nothing decided yet. Run the workflow on its documents.</p>
        ) : (
          <>
            <TierBar counts={v.byTier} label="How the documents were decided" />
            <TierLegend />
            <div className="desk-figures" role="group" aria-label="What it took">
              <Figure
                label="decided by rules and what XO learned"
                value={`${v.withoutModelOrPerson} of ${v.decisions}`}
                sub="no question, no model"
                tone="agree"
              />
              <Figure
                label="asked of a person"
                value={v.byTier.person}
                sub={v.waiting > 0 ? `${v.waiting} waiting now` : 'none waiting'}
                tone={v.waiting > 0 ? 'person' : undefined}
              />
              <Figure
                label="model calls"
                value={v.model.calls}
                sub={
                  v.model.calls === 0
                    ? 'nothing sent to a model'
                    : `${bytesInWords(v.model.bytesSent)} sent${v.model.unpricedCalls > 0 ? `; ${plural(v.model.unpricedCalls, 'call', 'calls')} without a price` : ''}`
                }
              />
              <Figure label="answers kept" value={v.compiled} sub="never asked again" tone="xo" />
            </div>
          </>
        )}
      </section>

      {v.trend.length > 1 ? (
        <section className="desk-panel" aria-labelledby="trend-h">
          <h3 id="trend-h">Month by month</h3>
          <ol className="desk-trend">
            {v.trend.map((t) => (
              <li key={t.period}>
                <span className="desk-trend-when">{monthName(t.period)}</span>
                <TierBar counts={t.byTier} label={monthName(t.period)} size="thin" />
                <span className="desk-trend-n">
                  {t.byTier.person + t.byTier.model === 0
                    ? `${plural(t.decisions, 'document', 'documents')}, none asked`
                    : `${plural(t.decisions, 'document', 'documents')}, ${t.byTier.person} asked`}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {v.comparison !== undefined ? <Comparison v={v} /> : null}

      <section className="desk-panel" aria-labelledby="knowledge-h">
        <h3 id="knowledge-h">Answers XO keeps</h3>
        {kept.length === 0 ? (
          <p className="desk-note">Nothing yet. Each answer a person gives about a document is kept here, with how it holds up.</p>
        ) : (
          <div className="desk-table-wrap">
            <table className="desk-table" aria-label="Answers XO keeps">
              <thead>
                <tr>
                  <th scope="col">Knowledge</th>
                  <th scope="col" className="num">
                    Decided
                  </th>
                  <th scope="col" className="num">
                    Confirmed
                  </th>
                  <th scope="col" className="num">
                    Corrected
                  </th>
                  <th scope="col">State</th>
                  <th scope="col">Last used</th>
                </tr>
              </thead>
              <tbody>
                {kept.map((k) => (
                  <tr key={k.knowledge}>
                    <td>{named.get(k.knowledge) ?? 'A remembered layout'}</td>
                    <td className="num">{k.uses}</td>
                    <td className="num">{k.confirmed}</td>
                    <td className="num">{k.corrected}</td>
                    <td>
                      {k.corrected > 0 ? (
                        <State tone="person">Needs review</State>
                      ) : k.uses === 0 ? (
                        <State tone="neutral">Not used yet</State>
                      ) : (
                        <State tone="agree">Holding</State>
                      )}
                    </td>
                    <td className="quiet">{k.lastUsed === '' ? '—' : formatWhen(k.lastUsed)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {v.toReview.length > 0 ? (
          <p className="desk-note">
            A person corrected a decision made by {v.toReview.length === 1 ? 'one piece' : `${v.toReview.length} pieces`} of knowledge. XO
            keeps using it until someone forgets it under Setup; nothing is retired without a person.
          </p>
        ) : null}
      </section>

      {props.canManage ? <ExportSkill workspaceId={ws} extensionId={props.extensionId} /> : null}
    </div>
  );
}

function Comparison(props: { v: ValueView }) {
  const c = props.v.comparison!;
  return (
    <section className="desk-panel desk-compare" aria-labelledby="compare-h">
      <h3 id="compare-h">Beside a model reading every document</h3>
      <dl className="desk-compare-grid">
        <div>
          <dt>Sent to a model</dt>
          <dd>
            <strong>{bytesInWords(props.v.model.bytesSent)}</strong> by XO
          </dd>
          <dd className="quiet">about {bytesInWords(c.bytesSent)} if every document were read whole</dd>
        </div>
        <div>
          <dt>Model calls</dt>
          <dd>
            <strong>{props.v.model.calls}</strong> by XO
          </dd>
          <dd className="quiet">{c.calls} if every document were read whole</dd>
        </div>
        <div>
          <dt>Model cost</dt>
          {c.costMicros !== undefined ? (
            <>
              <dd>
                <strong>{micros(props.v.model.costMicros, c.currency)}</strong> by XO
              </dd>
              <dd className="quiet">about {micros(c.costMicros, c.currency)} if every document were read whole</dd>
            </>
          ) : (
            <dd className="quiet">No model prices are set for this XO, so no money is shown.</dd>
          )}
        </div>
      </dl>
      <details className="desk-disclosure">
        <summary>How this is estimated</summary>
        <ul>
          {c.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}

/** A file's text, through FileReader so every browser (and test DOM) reads it the same way. */
function readText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('the file could not be read'));
    r.readAsText(file);
  });
}

function download(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ExportSkill(props: { workspaceId: string; extensionId: string }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [made, setMade] = useState<ExportedSkill>();
  const prepare = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.exportSkill(props.workspaceId, props.extensionId);
    setBusy(false);
    if (r.ok) setMade(r.value);
    else setProblem(r.problem);
  };
  return (
    <section className="desk-panel" aria-labelledby="share-h">
      <h3 id="share-h">Share what this workflow learned</h3>
      <p className="desk-note">
        A skill package holds this workflow’s design and the layouts people confirmed, signed by this XO. It holds no value from any
        document, no file name and no person. Another organisation installs it and starts where you are now.
      </p>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {made === undefined ? (
        <div className="desk-actions">
          <Button variant="secondary" onClick={() => void prepare()} pending={busy}>
            {busy ? 'Preparing the package' : 'Prepare a skill package'}
          </Button>
        </div>
      ) : (
        <div className="desk-flow">
          <p>
            <strong>{plural(made.layouts, 'layout', 'layouts')}</strong> ready
            {made.leftOut > 0
              ? `; ${plural(made.leftOut, 'layout', 'layouts')} left out because a person corrected a decision it made`
              : ''}
            .
          </p>
          <p className="desk-note">These column names leave with it. Nothing else from your documents does.</p>
          <ul className="desk-chips" aria-label="Column names in the package">
            {made.headers.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
          <div className="desk-actions">
            <Button
              onClick={() => download(`${made.name.replace(/[^A-Za-z0-9 _.-]+/g, '').trim() || 'skill'}.xo-skill.json`, made.package)}
            >
              Download the package
            </Button>
            <Button variant="quiet" onClick={() => setMade(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Install a package another XO made: read the file, see what it would do here, then install it. */
export function InstallSkill(props: { workspaceId: string; onInstalled: () => void }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const [tick, setTick] = useState(0);
  const list = useLoad(() => client.skills(ws), [ws, tick]);
  const [problem, setProblem] = useState<ApiProblem | string | undefined>();
  const [busy, setBusy] = useState(false);
  const [proposed, setProposed] = useState<{ skill: SkillView; replay: { documents: number; recognised: number; safe: boolean } }>();
  const [ack, setAck] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const read = async (file: File) => {
    setProblem(undefined);
    let pkg: unknown;
    try {
      pkg = JSON.parse(await readText(file));
    } catch {
      setProblem('That file is not a skill package (it is not JSON).');
      return;
    }
    setBusy(true);
    const r = await client.proposeSkill(ws, pkg);
    setBusy(false);
    if (r.ok) {
      setProposed(r.value);
      setTick((t) => t + 1);
    } else setProblem(r.problem);
  };
  const approve = async (id: string, acknowledge: boolean) => {
    setBusy(true);
    const r = await client.approveSkill(ws, id, acknowledge);
    setBusy(false);
    if (r.ok) {
      setProposed(undefined);
      setTick((t) => t + 1);
      props.onInstalled();
    } else setProblem(r.problem);
  };
  const retire = async (id: string) => {
    setBusy(true);
    const r = await client.retireSkill(ws, id);
    setBusy(false);
    if (r.ok) setTick((t) => t + 1);
    else setProblem(r.problem);
  };
  const skills = (loadedValue(list.state) ?? []).filter((s) => s.status !== 'retired');
  const pending = proposed?.skill ?? skills.find((s) => s.status === 'proposed');
  return (
    <section className="desk-panel" aria-labelledby="install-h">
      <h3 id="install-h">Skill packages</h3>
      <p className="desk-note">
        Start from what another organisation’s XO learned: its design and the document layouts its people confirmed.
      </p>
      {typeof problem === 'string' ? (
        <p className="desk-unavailable">{problem}</p>
      ) : problem !== undefined ? (
        <ProblemNotice problem={problem} />
      ) : null}
      {skills.filter((s) => s.status === 'installed').length > 0 ? (
        <ul className="desk-needs" aria-label="Installed skill packages">
          {skills
            .filter((s) => s.status === 'installed')
            .map((s) => (
              <li key={s.id} className="desk-need">
                <div>
                  <strong>{s.name}</strong>
                  <p className="desk-need-why">
                    {plural(s.layouts.length, 'layout', 'layouts')} · installed {s.approvedAt !== undefined ? formatWhen(s.approvedAt) : ''}
                  </p>
                </div>
                <Button variant="quiet" disabled={busy} onClick={() => void retire(s.id)}>
                  Stop using it
                </Button>
              </li>
            ))}
        </ul>
      ) : null}
      {pending !== undefined ? (
        <SkillProposal
          skill={pending}
          replay={proposed?.replay}
          busy={busy}
          ack={ack}
          onAck={setAck}
          onApprove={(acknowledge) => void approve(pending.id, acknowledge)}
          onCancel={() => void retire(pending.id).then(() => setProposed(undefined))}
        />
      ) : (
        <div>
          <input
            ref={input}
            type="file"
            accept="application/json,.json"
            className="visually-hidden"
            aria-label="Skill package file"
            tabIndex={-1}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f !== undefined) void read(f);
              e.target.value = '';
            }}
          />
          <Button variant="secondary" pending={busy} onClick={() => input.current?.click()}>
            {busy ? 'Checking the package' : 'Install a skill package'}
          </Button>
        </div>
      )}
    </section>
  );
}

function SkillProposal(props: {
  skill: SkillView;
  replay?: { documents: number; recognised: number; safe: boolean } | undefined;
  busy: boolean;
  ack: boolean;
  onAck: (v: boolean) => void;
  onApprove: (acknowledge: boolean) => void;
  onCancel: () => void;
}) {
  const s = props.skill;
  const r = props.replay;
  const unsafe = r !== undefined && !r.safe;
  return (
    <article className="desk-flow" aria-label={`The skill package “${s.name}”`}>
      <div className="desk-flow-top">
        <div>
          <h4>{s.name}</h4>
          <p className="desk-need-why">{s.goal}</p>
        </div>
        <State tone="person">Not installed yet</State>
      </div>
      <dl className="desk-compare-grid">
        <div>
          <dt>Layouts</dt>
          <dd>
            <strong>{s.layouts.length}</strong>, confirmed by people {s.layouts.reduce((n, l) => n + l.confirmed, 0)} times and used{' '}
            {s.layouts.reduce((n, l) => n + l.decisions, 0)} times where they were learned
          </dd>
        </div>
        {r !== undefined ? (
          <div>
            <dt>Here</dt>
            <dd>
              It recognises <strong>{r.recognised}</strong> of your {plural(r.documents, 'document', 'documents')}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Signed by</dt>
          <dd className="quiet">key {s.publisherKeyId.slice(0, 12)}</dd>
        </div>
      </dl>
      {unsafe ? (
        <label className="desk-ack">
          <input type="checkbox" checked={props.ack} onChange={(e) => props.onAck(e.target.checked)} /> It would place some documents
          differently from how a person here did. I have checked, and want it anyway.
        </label>
      ) : null}
      <div className="desk-actions">
        <Button disabled={props.busy || (unsafe && !props.ack)} onClick={() => props.onApprove(unsafe)}>
          Install it
        </Button>
        <Button variant="quiet" disabled={props.busy} onClick={props.onCancel}>
          Don’t install
        </Button>
      </div>
    </article>
  );
}

/** One line under a question: what confirming XO's first proposal would do, measured on this workflow's own documents. */
export function ReplayLine(props: { workspaceId: string; extensionId: string; sourceId: string; schemaId: string }) {
  const { client } = useSession();
  const r = useLoad(
    () => client.questionReplay(props.workspaceId, props.extensionId, props.sourceId, props.schemaId),
    [props.workspaceId, props.extensionId, props.sourceId, props.schemaId],
  );
  const v: ReplayView | undefined = loadedValue(r.state);
  if (v === undefined) return null;
  const parts: string[] = [];
  if (v.alsoPlaces.length > 0) parts.push(`also places ${plural(v.alsoPlaces.length, 'waiting document', 'waiting documents')}`);
  if (v.applies > 0 && v.safe)
    parts.push(`agrees with ${v.agrees === 1 ? 'the document' : `all ${v.agrees} documents`} of this layout placed before`);
  if (parts.length === 0 && v.safe) return null;
  return (
    <p className="desk-replay" data-safe={v.safe}>
      {v.safe
        ? `Confirming XO’s first choice ${parts.join(', and ')}.`
        : `Careful: confirming XO’s first choice would place ${plural(v.conflicts, 'document', 'documents')} differently from how a person did before.`}
    </p>
  );
}
