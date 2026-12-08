/**
 * ADR 0084 — what XO learned doing a workflow's work, and what that saved. Each document is decided once: a rule, knowledge a
 * person confirmed before, a model's proposal that rules checked, or a person. A person's answer becomes knowledge, and the next
 * document like it is decided with no question and no model. The comparison with a model reading every document is an estimate,
 * and says so. Nothing here names an industry.
 */
import type { ReplayView, Tier, TierCounts, ValueView } from '../platform/wire-learning';
import { Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { Figure, State, plural } from './desk';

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
  refresh: number;
}) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const value = useLoad(() => client.workflowValue(ws, props.extensionId), [ws, props.extensionId, props.refresh]);
  const layouts = useLoad(() => client.rememberedLayouts(ws), [ws, props.refresh]);
  const v = loadedValue(value.state);
  if (value.state.phase === 'error') return <ProblemNotice problem={value.state.problem} />;
  if (v === undefined) return <Skeleton label="Loading what XO learned" rows={6} />;
  const named = new Map<string, string>();
  for (const l of loadedValue(layouts.state) ?? []) named.set(l.claimId, l.sourceName !== undefined ? `Layout of ${l.sourceName}` : l.text);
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
