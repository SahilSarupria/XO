/**
 * How a desk is going, from what it recorded (the pilot scorecard, ADR 0074 measures): each success criterion with its target,
 * what was measured and on what basis; what the desk handled and how much of it by itself; and the ledger's own log in order.
 * A criterion not measured in the period says so: nothing is shown as met that was not measured.
 */
import { useState } from 'react';
import type { CriterionView, LedgerLogEntry } from '../platform/wire-desk';
import { CountSummary, DataTable, DescriptionList, Disclosure, Field, StatusPill, TextField, type Column } from './kit';
import { Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const day = (d: Date) => d.toISOString().slice(0, 10);
/** The periods people ask about most, one click each; any other period is typed below them. */
const PRESETS: readonly { label: string; range: (now: Date) => { from: string; asOf: string } }[] = [
  { label: 'Last 7 days', range: (n) => ({ from: day(new Date(n.getTime() - 7 * 86_400_000)), asOf: day(n) }) },
  { label: 'Last 28 days', range: (n) => ({ from: day(new Date(n.getTime() - 28 * 86_400_000)), asOf: day(n) }) },
  { label: 'This month', range: (n) => ({ from: day(new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1))), asOf: day(n) }) },
  {
    label: 'Last month',
    range: (n) => ({
      from: day(new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 1, 1))),
      asOf: day(new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 0))),
    }),
  },
];
const pct = (n: number | null) => (n === null ? 'not measured' : `${Math.round(n * 100)}%`);
const minutes = (n: number) => (n < 90 ? `${Math.round(n)} min` : `${(n / 60).toFixed(1)} h`);
const CHANNEL_WORDS: Readonly<Record<string, string>> = {
  mailbox: 'from a mailbox',
  computer_folder: 'from a computer folder',
  server_folder: 'from a server folder',
  cloud_drive: 'from a cloud drive',
  upload: 'uploaded',
  web: 'from the web',
  sample: 'from a sample',
  unknown: 'from elsewhere',
};

export function DeskProgress(props: { workspaceId: string; ledgerId: string }) {
  const { client } = useSession();
  const today = day(new Date());
  const [asOf, setAsOf] = useState(today);
  const [from, setFrom] = useState(day(new Date(Date.now() - 28 * 86_400_000)));
  const [period, setPeriod] = useState({ from, asOf });
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(asOf) && from <= asOf && asOf <= today;
  const ws = props.workspaceId;
  const lid = props.ledgerId;
  const score = useLoad(() => client.ledgerScorecard(ws, lid, period.from, period.asOf), [ws, lid, period.from, period.asOf]);
  const measures = useLoad(() => client.ledgerMeasures(ws, lid, period.from, period.asOf), [ws, lid, period.from, period.asOf]);
  const s = loadedValue(score.state);
  const m = loadedValue(measures.state);
  const columns: readonly Column<CriterionView>[] = [
    { id: 'measure', header: 'Criterion', primary: true, cell: (c) => c.measure },
    { id: 'gate', header: 'Kind', cell: (c) => (c.gate === 'must' ? 'Must' : 'Should'), sortValue: (c) => c.gate },
    { id: 'target', header: 'Target', cell: (c) => c.target },
    { id: 'value', header: 'Measured', cell: (c) => (c.value === undefined ? '—' : String(Math.round(c.value * 100) / 100)) },
    {
      id: 'met',
      header: 'Result',
      cell: (c) => (
        <StatusPill
          status={c.met === null ? 'unknown' : c.met ? 'done' : 'failed'}
          label={c.met === null ? 'Not measured' : c.met ? 'Met' : 'Not met'}
        />
      ),
      sortValue: (c) => (c.met === null ? 1 : c.met ? 2 : 0),
    },
    { id: 'basis', header: 'From', cell: (c) => <span className="small muted">{c.basis}</span> },
  ];
  return (
    <section className="desk-panel stack" aria-labelledby="progress-h">
      <div className="desk-head">
        <div>
          <h3 id="progress-h">How it is going</h3>
          <p className="desk-lede">Worked out from what this workflow recorded in the period, never from estimates alone.</p>
        </div>
      </div>
      <div className="dp-presets" role="group" aria-label="Quick periods">
        {PRESETS.map((p) => {
          const r = p.range(new Date());
          const on = period.from === r.from && period.asOf === r.asOf;
          return (
            <button
              key={p.label}
              type="button"
              className="dp-preset"
              aria-pressed={on}
              onClick={() => {
                setFrom(r.from);
                setAsOf(r.asOf);
                setPeriod(r);
              }}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      <form
        className="row dp-range"
        aria-label="Period"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) setPeriod({ from, asOf });
        }}
      >
        <Field label="From">
          <TextField type="date" value={from} max={asOf} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" error={valid ? undefined : 'The period starts before it ends, and ends today at the latest.'}>
          <TextField type="date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
        <Button type="submit" disabled={!valid || (from === period.from && asOf === period.asOf)}>
          Show this period
        </Button>
      </form>
      {score.state.phase === 'loading' ? <Skeleton label="Working out the scorecard" rows={3} /> : null}
      {score.state.phase === 'error' ? <ProblemNotice problem={score.state.problem} onRetry={score.reload} /> : null}
      {s !== undefined ? (
        <section className="stack" aria-label="Scorecard">
          <h4>Success criteria</h4>
          <CountSummary
            counts={[
              { n: s.mustMet, one: 'must-have met', many: 'must-haves met', status: 'done' },
              { n: s.mustFailed, one: 'must-have not met', many: 'must-haves not met', status: 'failed' },
              { n: s.mustNotMeasured, one: 'must-have not measured yet', many: 'must-haves not measured yet', status: 'unknown' },
            ]}
            keepZero
          />
          <DataTable caption={`Success criteria, ${s.from} to ${s.to}`} columns={columns} rows={s.criteria} rowKey={(c) => String(c.n)} />
        </section>
      ) : null}
      {measures.state.phase === 'error' ? <ProblemNotice problem={measures.state.problem} onRetry={measures.reload} /> : null}
      {m !== undefined ? (
        <section className="stack" aria-label="What it handled">
          <h4>What it handled</h4>
          <DescriptionList
            columns={2}
            items={[
              {
                term: 'Documents',
                value: `${m.documents}${
                  Object.keys(m.byChannel).length > 0
                    ? ` (${Object.entries(m.byChannel)
                        .map(([k, n]) => `${n} ${CHANNEL_WORDS[k] ?? k}`)
                        .join(', ')})`
                    : ''
                }`,
              },
              { term: 'Items recorded', value: `${m.expected} expected, ${m.received} received` },
              { term: 'Matched by a rule', value: String(m.matchedByRule) },
              { term: 'Matched by a person', value: String(m.matchedByPerson) },
              { term: 'Matches undone', value: String(m.undone) },
              { term: 'Matched by itself', value: pct(m.automaticShare) },
              { term: 'Chasers sent', value: String(m.chasersSent) },
              { term: 'Replies linked', value: String(m.repliesLinked) },
              { term: 'Decisions people made', value: String(m.personDecisions) },
              { term: 'Model calls', value: String(m.modelCalls) },
              {
                term: 'From arrival to the ledger',
                value:
                  m.arrivalToLedger === null
                    ? 'not measured'
                    : `${minutes(m.arrivalToLedger.median)} typically, ${minutes(m.arrivalToLedger.p95)} at most for 95 in 100 (${m.arrivalToLedger.count} documents)`,
              },
              {
                term: 'Time',
                value: `${minutes(m.manualMinutes)} by hand, ${minutes(m.personMinutes)} people spent deciding`,
              },
            ]}
          />
          <p className="desk-note">
            The time by hand rests on the workflow’s stated assumptions per item; the time people spent is per decision.
          </p>
        </section>
      ) : null}
      <Disclosure summary="Everything it recorded, in order">
        <LedgerLog workspaceId={ws} ledgerId={lid} />
      </Disclosure>
    </section>
  );
}

const PAGE = 50;

/** The ledger's log, newest first, in words: what came in, what matched and by which rule or person, what a person marked. */
function LedgerLog(props: { workspaceId: string; ledgerId: string }) {
  const { client } = useSession();
  const log = useLoad(() => client.ledgerLog(props.workspaceId, props.ledgerId), [props.workspaceId, props.ledgerId]);
  const [shown, setShown] = useState(PAGE);
  const entries = [...(loadedValue(log.state) ?? [])].reverse();
  if (log.state.phase === 'loading') return <Skeleton label="Loading the log" rows={3} />;
  if (log.state.phase === 'error') return <ProblemNotice problem={log.state.problem} onRetry={log.reload} />;
  if (entries.length === 0) return <p className="desk-note">Nothing recorded yet.</p>;
  return (
    <div className="stack">
      <ol className="ledger-log" aria-label="Ledger log">
        {entries.slice(0, shown).map((e: LedgerLogEntry, i) => (
          <li key={`${e.at}-${i}`}>
            <span className="small muted">{formatWhen(e.at)}</span> {e.words}
          </li>
        ))}
      </ol>
      {entries.length > shown ? (
        <div className="row">
          <Button variant="quiet" onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, entries.length - shown)} more of {entries.length - shown}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
