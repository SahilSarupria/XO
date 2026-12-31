/**
 * E4 — a desk's pilot, measured against how the team worked before XO. The team's baseline (hours a month-end takes, days to close,
 * errors caught and made), what only people can record during the pilot (hours spent, the day a month closed, the running cost, a
 * labelled month's result, the release check), the team's survey, and the report: each measure next to its baseline, every success
 * criterion, and the exit the pilot's rules point to. A measure without its baseline is shown as not compared, never guessed.
 * M8: the case study of the pilot and the return on what XO costs, for the same period.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { CriterionView } from '../platform/wire-desk';
import type { ComparisonView, ExitDecision, PilotBaselineView, PilotReportView, PilotView } from '../platform/wire-pilot';
import {
  Banner,
  DataTable,
  DescriptionList,
  Disclosure,
  Field,
  RadioGroup,
  Select,
  StatusPill,
  TextArea,
  TextField,
  type Column,
} from './kit';
import { Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { CaseStudySection } from './CaseStudySection';

const day = (d: Date) => d.toISOString().slice(0, 10);
const month = (d: Date) => d.toISOString().slice(0, 7);
const shown = (v: number | undefined) => (v === undefined ? '—' : String(Math.round(v * 10) / 10));

const EXIT_WORDS: Readonly<Record<ExitDecision, { title: string; tone: 'positive' | 'attention' | 'danger' | 'info' }>> = {
  convert: { title: 'The pilot’s rules point to converting to paid', tone: 'positive' },
  extend: { title: 'The pilot’s rules point to extending it four weeks', tone: 'attention' },
  stop: { title: 'The pilot’s rules point to stopping it', tone: 'danger' },
  not_decided: { title: 'The pilot’s rules do not decide yet', tone: 'info' },
};

function csvOf(r: PilotReportView): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [
    ['Measure', 'Unit', 'Before XO', 'With XO', 'Change %', 'Better', 'From'].map(q).join(','),
    ...r.comparison.map((c) =>
      [
        c.measure,
        c.unit,
        shown(c.baseline),
        shown(c.measured),
        shown(c.change),
        c.better === null ? 'not compared' : c.better ? 'yes' : 'no',
        c.basis,
      ]
        .map(q)
        .join(','),
    ),
    '',
    ['#', 'Criterion', 'Kind', 'Target', 'Measured', 'Result', 'From'].map(q).join(','),
    ...r.criteria.map((c) =>
      [String(c.n), c.measure, c.gate, c.target, shown(c.value), c.met === null ? 'not measured' : c.met ? 'met' : 'not met', c.basis]
        .map(q)
        .join(','),
    ),
    '',
    [q('Exit'), q(r.exit.decision), q(r.exit.why)].join(','),
  ];
  return `${lines.join('\n')}\n`;
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function PilotPanel(props: { workspaceId: string; ledgerId: string; ledgerName: string; role?: WorkspaceRole | undefined }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const lid = props.ledgerId;
  const today = day(new Date());
  const [from, setFrom] = useState(day(new Date(Date.now() - 28 * 86_400_000)));
  const [asOf, setAsOf] = useState(today);
  const [dso, setDso] = useState('');
  const [held, setHeld] = useState('');
  const [q, setQ] = useState({ from, asOf, dso: '', held: '' });
  const [tick, setTick] = useState(0);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const pilot = useLoad(() => client.pilot(ws, lid), [ws, lid, tick]);
  const desks = useLoad(() => client.extensions(ws), [ws]);
  const report = useLoad(
    () =>
      client.pilotReport(ws, lid, {
        from: q.from,
        asOf: q.asOf,
        ...(q.dso !== '' ? { dsoLedgerId: q.dso } : {}),
        ...(q.held !== '' ? { heldLedgerId: q.held } : {}),
      }),
    [ws, lid, q.from, q.asOf, q.dso, q.held, tick],
  );
  const p = loadedValue(pilot.state);
  const r = loadedValue(report.state);
  const canManage = can(props.role, 'manage');
  const canAuthor = can(props.role, 'author');
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(asOf) && from <= asOf && asOf <= today;
  const others = (loadedValue(desks.state) ?? []).filter((d) => d.ledgerId !== lid);
  const options = [{ value: '', label: 'None' }, ...others.map((d) => ({ value: d.ledgerId, label: d.name }))];
  const done = (words: string) => {
    setProblem(undefined);
    setNote(words);
    setTick((t) => t + 1);
  };

  async function record() {
    const res = await client.pilotReport(
      ws,
      lid,
      { from: q.from, asOf: q.asOf, ...(q.dso !== '' ? { dsoLedgerId: q.dso } : {}), ...(q.held !== '' ? { heldLedgerId: q.held } : {}) },
      true,
    );
    if (!res.ok) return setProblem(res.problem);
    done(`The report for ${res.value.from} to ${res.value.to} is recorded.`);
  }

  const comparisonColumns: readonly Column<ComparisonView>[] = [
    { id: 'measure', header: 'Measure', primary: true, cell: (c) => `${c.measure} (${c.unit})` },
    { id: 'baseline', header: 'Before XO', cell: (c) => shown(c.baseline) },
    { id: 'measured', header: 'With XO', cell: (c) => shown(c.measured) },
    { id: 'change', header: 'Change', cell: (c) => (c.change === undefined ? '—' : `${c.change > 0 ? '+' : ''}${shown(c.change)}%`) },
    {
      id: 'better',
      header: 'Result',
      cell: (c) => (
        <StatusPill
          status={c.better === null ? 'unknown' : c.better ? 'done' : 'failed'}
          label={c.better === null ? 'Not compared' : c.better ? 'Better' : 'Not better'}
        />
      ),
    },
    { id: 'basis', header: 'From', cell: (c) => <span className="small muted">{c.basis}</span> },
  ];
  const criteriaColumns: readonly Column<CriterionView>[] = [
    { id: 'measure', header: 'Criterion', primary: true, cell: (c) => `${c.n}. ${c.measure}` },
    { id: 'gate', header: 'Kind', cell: (c) => (c.gate === 'must' ? 'Must' : 'Should') },
    { id: 'target', header: 'Target', cell: (c) => c.target },
    { id: 'value', header: 'Measured', cell: (c) => shown(c.value) },
    {
      id: 'met',
      header: 'Result',
      cell: (c) => (
        <StatusPill
          status={c.met === null ? 'unknown' : c.met ? 'done' : 'failed'}
          label={c.met === null ? 'Not measured' : c.met ? 'Met' : 'Not met'}
        />
      ),
    },
    { id: 'basis', header: 'From', cell: (c) => <span className="small muted">{c.basis}</span> },
  ];

  return (
    <section className="desk-panel stack" aria-labelledby="pilot-h">
      <div className="desk-head">
        <div>
          <h3 id="pilot-h">Pilot</h3>
          <p className="desk-lede">How this workflow is doing against the way the team worked before XO.</p>
        </div>
      </div>
      {note !== undefined ? (
        <p className="small" role="status">
          {note}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}

      {pilot.state.phase === 'loading' ? <Skeleton label="Loading the pilot" rows={2} /> : null}
      {pilot.state.phase === 'error' ? <ProblemNotice problem={pilot.state.problem} onRetry={pilot.reload} /> : null}
      {p !== undefined ? (
        <BaselineSection
          pilot={p}
          canManage={canManage}
          manageHint={canManage ? undefined : whyNot(props.role, 'manage', 'setting the pilot’s baseline')}
          onSave={async (b) => {
            const res = await client.setPilotBaseline(ws, lid, b);
            if (!res.ok) return res.problem;
            done('The baseline is saved.');
            return undefined;
          }}
        />
      ) : null}

      <form
        className="row dp-range"
        aria-label="Report period"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) setQ({ from, asOf, dso, held });
        }}
      >
        <Field label="From">
          <TextField type="date" value={from} max={asOf} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" error={valid ? undefined : 'The period starts before it ends, and ends today at the latest.'}>
          <TextField type="date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
        <Field label="What customers owe" optional hint="The workflow whose days sales outstanding the pilot measures.">
          <Select value={dso} onChange={(e) => setDso(e.target.value)} options={options} />
        </Field>
        <Field label="Money held for others" optional hint="The workflow of money the team must pay on in time.">
          <Select value={held} onChange={(e) => setHeld(e.target.value)} options={options} />
        </Field>
        <Button type="submit" disabled={!valid}>
          Show the report
        </Button>
      </form>

      {report.state.phase === 'loading' ? <Skeleton label="Working out the pilot report" rows={3} /> : null}
      {report.state.phase === 'error' ? <ProblemNotice problem={report.state.problem} onRetry={report.reload} /> : null}
      {r !== undefined ? (
        <section className="stack" aria-label="Pilot report">
          <Banner tone={EXIT_WORDS[r.exit.decision].tone} title={EXIT_WORDS[r.exit.decision].title}>
            <p>{r.exit.why}</p>
            <p className="small muted">{r.exit.rule}</p>
          </Banner>
          <h4>Against the baseline</h4>
          {!r.hasBaseline ? <p className="desk-note">No baseline yet: the measures below are not compared with anything.</p> : null}
          <DataTable
            caption={`Against the baseline, ${r.from} to ${r.to}`}
            columns={comparisonColumns}
            rows={r.comparison}
            rowKey={(c) => c.measure}
          />
          <h4>Success criteria</h4>
          <p className="small muted">
            {r.mustMet} must-haves met, {r.mustFailed} not met, {r.mustNotMeasured} not measured yet; {r.shouldMissed} should-haves missed
            or not measured.
          </p>
          <DataTable
            caption={`Success criteria, ${r.from} to ${r.to}`}
            columns={criteriaColumns}
            rows={r.criteria}
            rowKey={(c) => String(c.n)}
          />
          {r.toRecord.length > 0 ? (
            <div>
              <h4>Still to record</h4>
              <ul className="small" aria-label="Still to record">
                {r.toRecord.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="row">
            <Button
              variant="secondary"
              onClick={() =>
                download(`pilot-report-${props.ledgerName.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'desk'}-${r.to}.csv`, csvOf(r))
              }
            >
              Download the report
            </Button>
            <Button
              variant="primary"
              disabled={!canAuthor}
              title={canAuthor ? undefined : whyNot(props.role, 'author', 'recording a pilot report')}
              onClick={() => void record()}
            >
              Record this report
            </Button>
          </div>
          <p className="desk-note">
            Recording keeps which gates were met, so a must-pass gate that fails in two reports for different periods stops the pilot.
            {p !== undefined && p.reports > 0 ? ` ${p.reports} ${p.reports === 1 ? 'report is' : 'reports are'} recorded.` : ''}
          </p>
        </section>
      ) : null}

      {p !== undefined && r !== undefined ? (
        <CaseStudySection
          workspaceId={ws}
          ledgerId={lid}
          ledgerName={props.ledgerName}
          period={{
            from: q.from,
            asOf: q.asOf,
            ...(q.dso !== '' ? { dsoLedgerId: q.dso } : {}),
            ...(q.held !== '' ? { heldLedgerId: q.held } : {}),
          }}
          baselineHourlyCost={p.baseline?.hourlyCost}
          consent={p.consent}
          canManage={canManage}
          manageHint={canManage ? undefined : whyNot(props.role, 'manage', 'recording the customer’s consent to publish')}
          onConsentChanged={done}
        />
      ) : null}

      {p !== undefined ? (
        <>
          <RecordSection
            canAuthor={canAuthor}
            hint={canAuthor ? undefined : whyNot(props.role, 'author', 'recording pilot measures')}
            entries={p.entries}
            onRecord={async (entry) => {
              const res = await client.recordPilotEntry(ws, lid, entry);
              if (!res.ok) return res.problem;
              done('Recorded.');
              return undefined;
            }}
          />
          <SurveySection
            pilot={p}
            onAnswer={async (score, comment) => {
              const res = await client.answerPilotSurvey(ws, lid, score, comment);
              if (!res.ok) return res.problem;
              done('Thank you: your answer is saved.');
              return undefined;
            }}
          />
        </>
      ) : null}
    </section>
  );
}

type Save<T> = (value: T) => Promise<ApiProblem | undefined>;

const BASELINE_FIELDS: readonly { key: keyof PilotBaselineView; label: string; hint: string; optional?: boolean }[] = [
  { key: 'monthEndHours', label: 'Hours a month-end took', hint: 'All the team’s hours on one month’s reconciliation.' },
  { key: 'daysToClose', label: 'Days to close a month', hint: 'Calendar days from a month’s last day to the day it was closed.' },
  {
    key: 'errorsCaught',
    label: 'Errors caught in a month',
    hint: 'Short or over payments, rate differences, receipts nobody could place.',
  },
  { key: 'errorsMade', label: 'Errors made in a month', hint: 'Mistakes found later: a wrong email, a receipt against the wrong item.' },
  { key: 'unexplainedBalance', label: 'Unexplained balance at month-end', hint: 'Money received and not explained.', optional: true },
  { key: 'dsoDays', label: 'Days sales outstanding', hint: 'Of what customers owe.', optional: true },
  {
    key: 'hourlyCost',
    label: 'Cost of an hour of the team’s time',
    hint: 'For comparing XO’s running cost with the hours saved.',
    optional: true,
  },
];

function BaselineSection(props: {
  pilot: PilotView;
  canManage: boolean;
  manageHint: string | undefined;
  onSave: Save<Record<string, unknown>>;
}) {
  const b = props.pilot.baseline;
  const [open, setOpen] = useState(false);
  return (
    <section className="stack" aria-label="Baseline">
      <h4>Before XO</h4>
      {b === null ? (
        <p className="desk-note">
          No baseline yet. Record how the team worked before XO (from timesheets or the first weeks in shadow) so the pilot can be measured
          against it.
        </p>
      ) : (
        <>
          <DescriptionList
            columns={2}
            items={[
              { term: 'Measured', value: `${b.from} to ${b.to}: ${b.source}` },
              ...BASELINE_FIELDS.flatMap((f) => (b[f.key] === undefined ? [] : [{ term: f.label, value: String(b[f.key]) }])),
            ]}
          />
          <p className="small muted">
            Version {props.pilot.versions}, saved {formatWhen(b.at)}.
          </p>
        </>
      )}
      {open ? (
        <BaselineForm
          initial={b}
          onCancel={() => setOpen(false)}
          onSave={async (v) => {
            const problem = await props.onSave(v);
            if (problem === undefined) setOpen(false);
            return problem;
          }}
        />
      ) : (
        <div className="row">
          <Button
            variant={b === null ? 'primary' : 'secondary'}
            disabled={!props.canManage}
            title={props.manageHint}
            onClick={() => setOpen(true)}
          >
            {b === null ? 'Record the baseline' : 'Change the baseline'}
          </Button>
        </div>
      )}
    </section>
  );
}

function BaselineForm(props: { initial: PilotBaselineView | null; onCancel: () => void; onSave: Save<Record<string, unknown>> }) {
  const i = props.initial;
  const [from, setFrom] = useState(i?.from ?? '');
  const [to, setTo] = useState(i?.to ?? '');
  const [source, setSource] = useState(i?.source ?? '');
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(BASELINE_FIELDS.map((f) => [f.key, i?.[f.key] === undefined ? '' : String(i[f.key])])),
  );
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [busy, setBusy] = useState(false);
  const bad = (k: string, optional?: boolean) => {
    const v = values[k] ?? '';
    if (v.trim() === '') return optional === true ? undefined : 'Required.';
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? undefined : 'A number, 0 or more.';
  };
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const ok = dateOk && source.trim() !== '' && BASELINE_FIELDS.every((f) => bad(f.key, f.optional) === undefined);
  return (
    <form
      className="stack"
      aria-label="The team’s baseline"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ok) return;
        setBusy(true);
        const body: Record<string, unknown> = { from, to, source: source.trim() };
        for (const f of BASELINE_FIELDS) if ((values[f.key] ?? '').trim() !== '') body[f.key] = Number(values[f.key]);
        const res = await props.onSave(body);
        setBusy(false);
        setProblem(res);
      }}
    >
      <div className="row">
        <Field label="Measured from" error={from === '' || dateOk ? undefined : 'Starts on or before it ends.'}>
          <TextField type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Measured to">
          <TextField type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <Field label="How it was measured" hint="For example: timesheets for September and October.">
        <TextField value={source} maxLength={500} onChange={(e) => setSource(e.target.value)} />
      </Field>
      {BASELINE_FIELDS.map((f) => (
        <Field
          key={f.key}
          label={f.label}
          hint={f.hint}
          optional={f.optional === true}
          error={(values[f.key] ?? '') === '' ? undefined : bad(f.key, f.optional)}
        >
          <TextField
            inputMode="decimal"
            value={values[f.key] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
          />
        </Field>
      ))}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="row">
        <Button type="submit" variant="primary" disabled={!ok || busy}>
          {busy ? 'Saving…' : 'Save the baseline'}
        </Button>
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

type Kind = 'time' | 'month_closed' | 'running_cost' | 'field_accuracy' | 'false_matches' | 'core_check';
const KINDS: readonly { value: Kind; label: string }[] = [
  { value: 'time', label: 'Hours the team spent on a month' },
  { value: 'month_closed', label: 'A month closed' },
  { value: 'running_cost', label: 'What running XO cost for a month' },
  { value: 'field_accuracy', label: 'A labelled month: fields read right' },
  { value: 'false_matches', label: 'A labelled month: false matches' },
  { value: 'core_check', label: 'The release check of the core' },
];

function RecordSection(props: {
  canAuthor: boolean;
  hint: string | undefined;
  entries: PilotView['entries'];
  onRecord: Save<Record<string, unknown>>;
}) {
  const [kind, setKind] = useState<Kind>('time');
  const [period, setPeriod] = useState(month(new Date()));
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [c, setC] = useState('');
  const [closedOn, setClosedOn] = useState(day(new Date()));
  const [commit, setCommit] = useState('');
  const [passed, setPassed] = useState<'yes' | 'no'>('yes');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [busy, setBusy] = useState(false);
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
  const entry = (): Record<string, unknown> | undefined => {
    switch (kind) {
      case 'time':
        return Number.isFinite(num(a)) ? { kind, period, hours: num(a) } : undefined;
      case 'running_cost':
        return Number.isFinite(num(a)) ? { kind, period, amount: num(a) } : undefined;
      case 'month_closed':
        return { kind, period, closedOn };
      case 'field_accuracy':
        return [a, b, c].every((x) => Number.isInteger(num(x)))
          ? { kind: 'evaluation', measure: 'field_accuracy', period, checked: num(a), right: num(b), missesReported: num(c) }
          : undefined;
      case 'false_matches':
        return [a, b].every((x) => Number.isInteger(num(x)))
          ? { kind: 'evaluation', measure: 'false_matches', period, matches: num(a), falseMatches: num(b) }
          : undefined;
      case 'core_check':
        return commit.trim() !== '' ? { kind, commit: commit.trim(), passed: passed === 'yes' } : undefined;
    }
  };
  const e = entry();
  return (
    <Disclosure summary="Record a measure only people can give">
      <form
        className="stack"
        aria-label="Record a pilot measure"
        onSubmit={async (ev) => {
          ev.preventDefault();
          if (e === undefined) return;
          setBusy(true);
          const res = await props.onRecord(e);
          setBusy(false);
          setProblem(res);
          if (res === undefined) [setA, setB, setC].forEach((f) => f(''));
        }}
      >
        <Field label="What to record">
          <Select value={kind} onChange={(x) => setKind(x.target.value as Kind)} options={KINDS} />
        </Field>
        {kind !== 'core_check' ? (
          <Field label="Month">
            <TextField type="month" value={period} onChange={(x) => setPeriod(x.target.value)} />
          </Field>
        ) : null}
        {kind === 'time' ? (
          <Field label="Hours" hint="Your own hours, or the team’s; several entries for a month add up.">
            <TextField inputMode="decimal" value={a} onChange={(x) => setA(x.target.value)} />
          </Field>
        ) : null}
        {kind === 'running_cost' ? (
          <Field label="Amount" hint="Hosting, model use and support for the month.">
            <TextField inputMode="decimal" value={a} onChange={(x) => setA(x.target.value)} />
          </Field>
        ) : null}
        {kind === 'month_closed' ? (
          <Field label="Closed on">
            <TextField type="date" value={closedOn} max={day(new Date())} onChange={(x) => setClosedOn(x.target.value)} />
          </Field>
        ) : null}
        {kind === 'field_accuracy' ? (
          <>
            <Field label="Fields checked">
              <TextField inputMode="numeric" value={a} onChange={(x) => setA(x.target.value)} />
            </Field>
            <Field label="Read right">
              <TextField inputMode="numeric" value={b} onChange={(x) => setB(x.target.value)} />
            </Field>
            <Field label="Misses XO reported">
              <TextField inputMode="numeric" value={c} onChange={(x) => setC(x.target.value)} />
            </Field>
          </>
        ) : null}
        {kind === 'false_matches' ? (
          <>
            <Field label="Matches made">
              <TextField inputMode="numeric" value={a} onChange={(x) => setA(x.target.value)} />
            </Field>
            <Field label="False matches">
              <TextField inputMode="numeric" value={b} onChange={(x) => setB(x.target.value)} />
            </Field>
          </>
        ) : null}
        {kind === 'core_check' ? (
          <>
            <Field label="Commit" hint="The release the check ran on.">
              <TextField value={commit} onChange={(x) => setCommit(x.target.value)} />
            </Field>
            <RadioGroup
              legend="Did the engine stay free of anything made for this customer?"
              value={passed}
              onChange={setPassed}
              options={[
                { value: 'yes', label: 'Yes' },
                { value: 'no', label: 'No' },
              ]}
            />
          </>
        ) : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        <div className="row">
          <Button type="submit" variant="primary" disabled={!props.canAuthor || e === undefined || busy} title={props.hint}>
            {busy ? 'Recording…' : 'Record'}
          </Button>
        </div>
      </form>
      {props.entries.length > 0 ? (
        <ol className="ledger-log" aria-label="Recorded for the pilot">
          {[...props.entries].reverse().map((x, i) => (
            <li key={`${x.at}-${i}`}>
              <span className="small muted">{formatWhen(x.at)}</span> {x.words}
            </li>
          ))}
        </ol>
      ) : null}
    </Disclosure>
  );
}

function SurveySection(props: { pilot: PilotView; onAnswer: (score: number, comment: string) => Promise<ApiProblem | undefined> }) {
  const s = props.pilot.satisfaction;
  const [score, setScore] = useState<string | undefined>(s.mine === null ? undefined : String(s.mine.score));
  const [comment, setComment] = useState(s.mine?.comment ?? '');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [busy, setBusy] = useState(false);
  return (
    <Disclosure summary="How is XO working for you?">
      <form
        className="stack"
        aria-label="Pilot survey"
        onSubmit={async (e) => {
          e.preventDefault();
          if (score === undefined) return;
          setBusy(true);
          setProblem(await props.onAnswer(Number(score), comment));
          setBusy(false);
        }}
      >
        <RadioGroup
          legend="Your answer, from 1 (much worse than before) to 5 (much better)"
          value={score}
          onChange={setScore}
          options={['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: v }))}
        />
        <Field label="Anything to add" optional>
          <TextArea value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        <div className="row">
          <Button type="submit" variant="primary" disabled={score === undefined || busy}>
            {busy ? 'Saving…' : s.mine === null ? 'Answer' : 'Change my answer'}
          </Button>
        </div>
        <p className="small muted">
          {s.answers === 0
            ? 'Nobody has answered yet. Only managers see each answer; everyone sees the count and the average.'
            : `${s.answers} ${s.answers === 1 ? 'person has' : 'people have'} answered; the average is ${s.mean ?? '—'}. Only managers see each answer.`}
        </p>
      </form>
    </Disclosure>
  );
}
