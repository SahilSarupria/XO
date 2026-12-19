/**
 * G-8 — trying a manual's reviewed rules on real payments, in shadow. A person names two CSVs (what was expected, what was
 * received) and which column holds what, and maps each fact the rules read to what the matcher measures. Each received row is
 * decided by the rules; only an approving rule with exactly one quoted reference settles, and only on paper. With a labels file
 * the run is scored (false matches, missed matches). Every row the rules did not settle goes to a person, who settles it,
 * returns it (with a draft to send themselves) or leaves it open with a note.
 */
import { useEffect, useState } from 'react';
import { csvHeader, guessColumn } from '../domain/csv';
import type { ApiProblem } from '../platform/client';
import type { MatchingDecision, MatchingRunView } from '../platform/wire-business';
import { Banner, CountSummary, DataTable, Disclosure, Field, Select, TextArea, type Column } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { formatNumber } from '../domain/locale';

const FACTS: readonly { value: string; label: string }[] = [
  { value: 'reference_found', label: 'A reference to an expected item was found' },
  { value: 'counterpart_named', label: 'The payer is named' },
  { value: 'repeats_settled', label: 'It repeats a payment already settled' },
  { value: 'days_after_due', label: 'Days after the due date' },
  { value: 'amount_difference_pct', label: 'Difference from the expected amount, in percent' },
];
const EXPECTED_ROLES = [
  { role: 'id', label: 'Its id', hints: ['invoice', 'number', 'no'] },
  { role: 'reference', label: 'The reference a payer quotes', hints: ['ref', 'policy', 'invoice'] },
  { role: 'party', label: 'Who pays', hints: ['payer', 'customer', 'client', 'name'] },
  { role: 'amount', label: 'The amount expected', hints: ['expected', 'amount', 'total'] },
  { role: 'dueDate', label: 'The due date', hints: ['due', 'date'] },
] as const;
const RECEIVED_ROLES = [
  { role: 'id', label: 'Its id', hints: ['transaction', 'number'] },
  { role: 'date', label: 'The date received', hints: ['date', 'value'] },
  { role: 'amount', label: 'The amount received', hints: ['amount', 'credit'] },
  { role: 'text', label: 'The text that came with it', hints: ['narration', 'description', 'details', 'memo'] },
] as const;
const LABEL_ROLES = [
  { role: 'receivedId', label: 'The received row', hints: ['received', 'payment'] },
  { role: 'expectedId', label: 'The expected row it belongs to', hints: ['expected', 'invoice'] },
  { role: 'outcome', label: 'Whether it matches', hints: ['outcome', 'match'] },
] as const;
type RoleSpec = readonly { readonly role: string; readonly label: string; readonly hints: readonly string[] }[];

/** The header row of a CSV source, read from its content. */
function useHeaders(workspaceId: string, sourceId: string): { headers: readonly string[]; problem?: ApiProblem; loading: boolean } {
  const { client } = useSession();
  const [state, setState] = useState<{ headers: readonly string[]; problem?: ApiProblem; loading: boolean }>({
    headers: [],
    loading: false,
  });
  useEffect(() => {
    if (sourceId === '') return setState({ headers: [], loading: false });
    let live = true;
    setState({ headers: [], loading: true });
    void client.downloadSource(workspaceId, sourceId).then(async (r) => {
      if (!live) return;
      if (!r.ok) return setState({ headers: [], problem: r.problem, loading: false });
      const head = r.value.blob.slice(0, 64 * 1024);
      const text = typeof head.text === 'function' ? await head.text() : await new Response(head).text();
      if (live) setState({ headers: csvHeader(text), loading: false });
    });
    return () => {
      live = false;
    };
  }, [client, workspaceId, sourceId]);
  return state;
}

function TablePicker(props: {
  workspaceId: string;
  legend: string;
  csvs: readonly { sourceId: string; originalFilename: string }[];
  roles: RoleSpec;
  optional?: boolean;
  value: { sourceId: string; columns: Record<string, string> };
  onChange: (v: { sourceId: string; columns: Record<string, string> }) => void;
}) {
  const h = useHeaders(props.workspaceId, props.value.sourceId);
  // when a file's headers arrive, each role starts at the column whose header best names it
  useEffect(() => {
    if (h.headers.length === 0) return;
    const columns: Record<string, string> = {};
    for (const r of props.roles) {
      const g = guessColumn(h.headers, r.role, r.hints);
      if (g !== undefined) columns[r.role] = g;
    }
    props.onChange({ sourceId: props.value.sourceId, columns });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per file's headers
  }, [h.headers]);
  return (
    <fieldset className="stack mr-table">
      <legend>{props.legend}</legend>
      <Field label="File" optional={props.optional === true}>
        <Select
          value={props.value.sourceId}
          onChange={(e) => props.onChange({ sourceId: e.target.value, columns: {} })}
          options={[
            { value: '', label: props.optional === true ? 'None' : 'Choose a CSV' },
            ...props.csvs.map((s) => ({ value: s.sourceId, label: s.originalFilename })),
          ]}
        />
      </Field>
      {h.loading ? <Skeleton label="Reading its columns" rows={1} /> : null}
      {h.problem !== undefined ? <ProblemNotice problem={h.problem} /> : null}
      {props.value.sourceId !== '' && !h.loading && h.headers.length > 0
        ? props.roles.map((r) => (
            <Field key={r.role} label={r.label}>
              <Select
                value={props.value.columns[r.role] ?? ''}
                onChange={(e) => props.onChange({ ...props.value, columns: { ...props.value.columns, [r.role]: e.target.value } })}
                options={[{ value: '', label: 'Choose a column' }, ...h.headers.map((x) => ({ value: x, label: x }))]}
              />
            </Field>
          ))
        : null}
    </fieldset>
  );
}

const complete = (t: { sourceId: string; columns: Record<string, string> }, roles: RoleSpec) =>
  t.sourceId !== '' && roles.every((r) => (t.columns[r.role] ?? '') !== '');

/** "Payer: other name, another name" per line. */
function parseAliases(text: string): Record<string, string[]> | undefined {
  const out: Record<string, string[]> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const names = line
      .slice(i + 1)
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x !== '');
    if (names.length > 0) out[line.slice(0, i).trim()] = names.slice(0, 20);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function MatchingRunForm(props: {
  workspaceId: string;
  readingId: string;
  inputs: readonly { name: string }[];
  onRun: (run: MatchingRunView) => void;
}) {
  const { client } = useSession();
  const sources = useLoad(() => client.listSources(props.workspaceId), [props.workspaceId]);
  const csvs = (loadedValue(sources.state) ?? []).filter((s) => /\.csv$/i.test(s.originalFilename));
  const [expected, setExpected] = useState({ sourceId: '', columns: {} as Record<string, string> });
  const [received, setReceived] = useState({ sourceId: '', columns: {} as Record<string, string> });
  const [labels, setLabels] = useState({ sourceId: '', columns: {} as Record<string, string> });
  const [inputs, setInputs] = useState<Record<string, string>>(() =>
    Object.fromEntries(props.inputs.map((i) => [i.name, FACTS.some((f) => f.value === i.name) ? i.name : ''])),
  );
  const [aliases, setAliases] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const ready =
    complete(expected, EXPECTED_ROLES) &&
    complete(received, RECEIVED_ROLES) &&
    (labels.sourceId === '' || complete(labels, LABEL_ROLES)) &&
    props.inputs.every((i) => (inputs[i.name] ?? '') !== '');
  if (sources.state.phase === 'loading') return <Skeleton label="Loading your files" rows={2} />;
  if (sources.state.phase === 'error') return <ProblemNotice problem={sources.state.problem} onRetry={sources.reload} />;
  if (csvs.length < 2)
    return <p className="small muted">Add two CSV files under Documents and rules: what you expected to be paid, and what was received.</p>;
  return (
    <form
      className="stack"
      aria-label="Try these rules on payments"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setBusy(true);
        setProblem(undefined);
        const a = parseAliases(aliases);
        void client
          .startMatchingRun(props.workspaceId, {
            readingId: props.readingId,
            expected: { sourceId: expected.sourceId, columns: expected.columns as Record<(typeof EXPECTED_ROLES)[number]['role'], string> },
            received: { sourceId: received.sourceId, columns: received.columns as Record<(typeof RECEIVED_ROLES)[number]['role'], string> },
            ...(labels.sourceId !== ''
              ? { labels: { sourceId: labels.sourceId, columns: labels.columns as Record<(typeof LABEL_ROLES)[number]['role'], string> } }
              : {}),
            inputs,
            ...(a !== undefined ? { aliases: a } : {}),
          })
          .then((r) => {
            setBusy(false);
            if (!r.ok) return setProblem(r.problem);
            props.onRun(r.value);
          });
      }}
    >
      <p className="small muted">
        Nothing is settled or sent: each payment is decided on paper, and every one the rules do not settle waits for a person.
      </p>
      <TablePicker
        workspaceId={props.workspaceId}
        legend="What you expected to be paid"
        csvs={csvs}
        roles={EXPECTED_ROLES}
        value={expected}
        onChange={setExpected}
      />
      <TablePicker
        workspaceId={props.workspaceId}
        legend="What was received"
        csvs={csvs}
        roles={RECEIVED_ROLES}
        value={received}
        onChange={setReceived}
      />
      <fieldset className="stack">
        <legend>What the rules read</legend>
        {props.inputs.map((i) => (
          <Field key={i.name} label={i.name.replace(/_/g, ' ')}>
            <Select
              value={inputs[i.name] ?? ''}
              onChange={(e) => setInputs((prev) => ({ ...prev, [i.name]: e.target.value }))}
              options={[{ value: '', label: 'Choose what it is' }, ...FACTS]}
            />
          </Field>
        ))}
      </fieldset>
      <Disclosure summary="Score it against known answers, and other names payers go by">
        <div className="stack">
          <TablePicker
            workspaceId={props.workspaceId}
            legend="Known answers"
            csvs={csvs}
            roles={LABEL_ROLES}
            optional
            value={labels}
            onChange={setLabels}
          />
          <Field label="Other names" optional hint="One payer per line: “Acme Ltd: ACME, Acme Limited”.">
            <TextArea value={aliases} rows={3} onChange={(e) => setAliases(e.target.value)} />
          </Field>
        </div>
      </Disclosure>
      <div className="row">
        <Button type="submit" variant="primary" pending={busy} disabled={!ready}>
          Decide each payment, in shadow
        </Button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </form>
  );
}

const money = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ACTION_WORDS = { settle: 'Settled by a person', return: 'Returned to the sender', leave: 'Left open' } as const;

export function MatchingRunPanel(props: { workspaceId: string; run: MatchingRunView; onChanged: () => void }) {
  const r = props.run;
  const exceptions = r.decisions.filter((d) => !d.settled);
  const columns: readonly Column<MatchingDecision>[] = [
    { id: 'id', header: 'Payment', primary: true, cell: (d) => d.receivedId },
    { id: 'date', header: 'Date', cell: (d) => d.date },
    { id: 'amount', header: 'Amount', cell: (d) => money(d.amount), sortValue: (d) => d.amount },
    { id: 'decision', header: 'Decision', cell: (d) => (d.settled ? `Settled against ${d.expectedId ?? '?'}` : d.decision) },
    { id: 'evidence', header: 'Why', cell: (d) => <span className="small muted">{d.evidence}</span> },
  ];
  return (
    <article className="stack" aria-label={`Matching run of ${formatWhen(r.createdAt)}`}>
      <CountSummary
        counts={[
          { n: r.settled, one: 'settled by the rules', many: 'settled by the rules', status: 'done' },
          { n: r.openExceptions, one: 'waits for a person', many: 'wait for a person', status: 'attention' },
          { n: r.exceptions - r.openExceptions, one: 'resolved by a person', many: 'resolved by a person', status: 'done' },
        ]}
      />
      {r.score !== undefined ? (
        <Banner
          tone={r.score.falseMatches === 0 ? 'positive' : 'danger'}
          title={`${r.score.falseMatches === 0 ? 'No false matches' : r.score.falseMatches === 1 ? '1 false match' : `${r.score.falseMatches} false matches`} against the known answers`}
        >
          {r.score.settledRight} settled rightly, {r.score.missedMatches} missed; {r.score.labelled} rows had an answer,{' '}
          {r.score.unlabelled} did not.
        </Banner>
      ) : null}
      <Disclosure summary={`Every payment (${r.rows})`}>
        <DataTable caption="Every payment in this run" columns={columns} rows={r.decisions} rowKey={(d) => d.receivedId} />
      </Disclosure>
      {exceptions.length > 0 ? (
        <section className="stack" aria-label="Payments for a person">
          <h4>For a person</h4>
          <ul className="stack mr-exceptions">
            {exceptions.map((d) => (
              <ExceptionRow
                key={d.receivedId}
                workspaceId={props.workspaceId}
                runId={r.runId}
                d={d}
                expectedIds={r.expectedIds}
                resolution={r.resolutions[d.receivedId]}
                onChanged={props.onChanged}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

function ExceptionRow(props: {
  workspaceId: string;
  runId: string;
  d: MatchingDecision;
  expectedIds: readonly string[];
  resolution: MatchingRunView['resolutions'][string] | undefined;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const d = props.d;
  const [form, setForm] = useState<'settle' | 'return' | 'leave' | undefined>(undefined);
  const [expectedId, setExpectedId] = useState(d.expectedId ?? props.expectedIds[0] ?? '');
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState<{ to: string | null; subject: string; body: string } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const done = props.resolution !== undefined && props.resolution.action !== 'leave';
  const resolve = async () => {
    if (form === undefined) return;
    setBusy(true);
    setProblem(undefined);
    const n = note.trim() !== '' ? { note: note.trim() } : {};
    const r = await client.resolveMatchingException(
      props.workspaceId,
      props.runId,
      d.receivedId,
      form === 'settle' ? { action: 'settle', expectedId, ...n } : { action: form, ...n },
    );
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setForm(undefined);
    props.onChanged();
  };
  return (
    <li className="stack mr-exception" aria-label={`Payment ${d.receivedId}`}>
      <div className="row">
        <strong>{d.receivedId}</strong>
        <span>
          {money(d.amount)} on {d.date}
        </span>
        <Badge tone={d.decision === 'deny' ? 'danger' : 'warning'}>
          {d.decision === 'escalate' ? `To ${d.target ?? 'a person'}` : d.decision}
        </Badge>
        {props.resolution !== undefined ? <Badge tone={done ? 'success' : 'neutral'}>{ACTION_WORDS[props.resolution.action]}</Badge> : null}
      </div>
      <p className="small muted">{d.evidence}</p>
      {d.reason !== null ? <p className="small">Reason: {d.reason}</p> : null}
      {props.resolution?.note !== undefined ? <p className="small">Note: {props.resolution.note}</p> : null}
      {!done ? (
        <div className="row" role="group" aria-label={`Resolve payment ${d.receivedId}`}>
          <Button variant="quiet" aria-expanded={form === 'settle'} onClick={() => setForm(form === 'settle' ? undefined : 'settle')}>
            Settle it
          </Button>
          <Button
            variant="quiet"
            aria-expanded={form === 'return'}
            onClick={async () => {
              setForm(form === 'return' ? undefined : 'return');
              if (draft === undefined) {
                const r = await client.matchingReturnDraft(props.workspaceId, props.runId, d.receivedId);
                if (r.ok) setDraft(r.value);
                else setProblem(r.problem);
              }
            }}
          >
            Return it
          </Button>
          <Button variant="quiet" aria-expanded={form === 'leave'} onClick={() => setForm(form === 'leave' ? undefined : 'leave')}>
            Leave it open
          </Button>
        </div>
      ) : null}
      {form !== undefined ? (
        <form
          className="stack"
          aria-label={form === 'settle' ? 'Settle it' : form === 'return' ? 'Return it' : 'Leave it open'}
          onSubmit={(e) => {
            e.preventDefault();
            void resolve();
          }}
        >
          {form === 'settle' ? (
            <Field label="Against" hint={d.expectedId !== null ? `XO's candidate: ${d.expectedId}.` : 'No single candidate was found.'}>
              <Select
                value={expectedId}
                onChange={(e) => setExpectedId(e.target.value)}
                options={props.expectedIds.map((x) => ({ value: x, label: x }))}
              />
            </Field>
          ) : null}
          {form === 'return' && draft !== undefined ? (
            <div className="stack">
              <p className="small">A draft to send yourself (XO sends nothing){draft.to !== null ? `, to ${draft.to}` : ''}:</p>
              <p className="small">
                <strong>{draft.subject}</strong>
              </p>
              <p className="small mr-draft">{draft.body}</p>
            </div>
          ) : null}
          <Field label="Note" optional={form !== 'leave'} hint={form === 'leave' ? 'What it waits for.' : undefined}>
            <TextArea value={note} rows={2} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="row">
            <Button type="submit" variant="primary" pending={busy} disabled={form === 'settle' && expectedId === ''}>
              {form === 'settle' ? 'Settle it' : form === 'return' ? 'Record it as returned' : 'Leave it open'}
            </Button>
          </div>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </li>
  );
}

/** The workspace's shadow matching runs, newest first; one opens with its payments for a person. */
export function MatchingRunList(props: { workspaceId: string; refresh?: number; openRunId?: string | undefined }) {
  const { client } = useSession();
  const runs = useLoad(() => client.matchingRuns(props.workspaceId), [props.workspaceId, props.refresh]);
  const [open, setOpen] = useState<string | undefined>(props.openRunId);
  // a run just made opens by itself
  useEffect(() => {
    if (props.openRunId !== undefined) setOpen(props.openRunId);
  }, [props.openRunId]);
  const list = loadedValue(runs.state) ?? [];
  if (runs.state.phase === 'error') return <ProblemNotice problem={runs.state.problem} onRetry={runs.reload} />;
  if (list.length === 0) return null;
  return (
    <section className="stack" aria-labelledby="mr-h">
      <h3 id="mr-h">Rules tried on payments</h3>
      <ul className="stack" aria-label="Matching runs">
        {list.map((r) => (
          <li key={r.runId} className="stack">
            <div className="row">
              <span>
                {formatWhen(r.createdAt)}: {r.rows} payments, {r.settled} settled by the rules
              </span>
              {r.openExceptions > 0 ? (
                <Badge tone="warning">{r.openExceptions === 1 ? '1 waits for a person' : `${r.openExceptions} wait for a person`}</Badge>
              ) : (
                <Badge tone="success">Nothing waits</Badge>
              )}
              <Button variant="quiet" aria-expanded={open === r.runId} onClick={() => setOpen(open === r.runId ? undefined : r.runId)}>
                {open === r.runId ? 'Close' : 'Open'}
              </Button>
            </div>
            {open === r.runId ? <OpenRun workspaceId={props.workspaceId} runId={r.runId} onChanged={runs.reload} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function OpenRun(props: { workspaceId: string; runId: string; onChanged: () => void }) {
  const { client } = useSession();
  const run = useLoad(() => client.matchingRun(props.workspaceId, props.runId), [props.workspaceId, props.runId]);
  const r = loadedValue(run.state);
  if (run.state.phase === 'error') return <ProblemNotice problem={run.state.problem} onRetry={run.reload} />;
  if (r === undefined) return <Skeleton label="Loading the run" rows={2} />;
  return (
    <MatchingRunPanel
      workspaceId={props.workspaceId}
      run={r}
      onChanged={() => {
        run.reload();
        props.onChanged();
      }}
    />
  );
}
