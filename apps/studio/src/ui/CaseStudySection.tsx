/**
 * M8 — the case study of a pilot and the return on what XO costs, built from the pilot's measured numbers for the report's period.
 * Each input says whether it was measured in the pilot, came from the team's baseline or was given here (assumed); a return missing
 * a measured input says what is missing rather than guessing. The case study can be published once the customer's consent is
 * recorded, named or described; a manager records and withdraws it.
 */
import { useState } from 'react';
import { downloadBlob, downloadText } from '../domain/download';
import type { ApiProblem } from '../platform/client';
import type {
  CaseStudyView,
  ComparisonView,
  ConsentView,
  InputSourceView,
  ReturnAssumptionsInput,
  ReturnInputView,
} from '../platform/wire-pilot';
import { Banner, DataTable, DescriptionList, Disclosure, Field, RadioGroup, StatusPill, TextArea, TextField, type Column } from './kit';
import { Button, ProblemNotice, Skeleton } from './primitives';
import { useSession } from './session';

type Period = { from: string; asOf: string; dsoLedgerId?: string; heldLedgerId?: string };

const SOURCE_WORDS: Readonly<Record<InputSourceView, { label: string; status: 'done' | 'ready' | 'draft' }>> = {
  measured: { label: 'Measured', status: 'done' },
  baseline: { label: 'Baseline', status: 'ready' },
  assumed: { label: 'Assumed', status: 'draft' },
};

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const signed = (n: number) => `${n > 0 ? '+' : ''}${fmt(n)}`;
const amountOk = (v: string) => v.trim() === '' || (Number.isFinite(Number(v)) && Number(v) >= 0);
const fileSafe = (s: string) => s.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'desk';

export function CaseStudySection(props: {
  workspaceId: string;
  ledgerId: string;
  ledgerName: string;
  period: Period;
  baselineHourlyCost?: number | undefined;
  consent: ConsentView | null;
  canManage: boolean;
  manageHint: string | undefined;
  onConsentChanged: (words: string) => void;
}) {
  const { client } = useSession();
  const [price, setPrice] = useState('');
  const [hourly, setHourly] = useState('');
  const [perError, setPerError] = useState('');
  const [setup, setSetup] = useState('');
  const [state, setState] = useState<
    | { phase: 'idle' }
    | { phase: 'loading' }
    | { phase: 'error'; problem: ApiProblem }
    | { phase: 'done'; study: CaseStudyView; asked: ReturnAssumptionsInput }
  >({ phase: 'idle' });
  const [downloadProblem, setDownloadProblem] = useState<ApiProblem | undefined>();

  const valid = price.trim() !== '' && [price, hourly, perError, setup].every(amountOk);
  const assumptions = (): ReturnAssumptionsInput => ({
    priceMonthly: Number(price),
    ...(hourly.trim() !== '' ? { hourlyCost: Number(hourly) } : {}),
    ...(perError.trim() !== '' ? { costPerError: Number(perError) } : {}),
    ...(setup.trim() !== '' ? { setupCost: Number(setup) } : {}),
  });

  async function workOut() {
    const asked = assumptions();
    setState({ phase: 'loading' });
    const res = await client.pilotCaseStudy(props.workspaceId, props.ledgerId, props.period, asked);
    setState(res.ok ? { phase: 'done', study: res.value, asked } : { phase: 'error', problem: res.problem });
  }

  async function markdown(asked: ReturnAssumptionsInput, study: CaseStudyView) {
    setDownloadProblem(undefined);
    const res = await client.pilotCaseStudyMarkdown(props.workspaceId, props.ledgerId, props.period, asked);
    if (!res.ok) return setDownloadProblem(res.problem);
    downloadBlob(res.value.filename ?? `case-study-${fileSafe(props.ledgerName)}-${study.to}.md`, res.value.blob);
  }

  const resultColumns: readonly Column<ComparisonView>[] = [
    { id: 'measure', header: 'Measure', primary: true, cell: (c) => `${c.measure} (${c.unit})` },
    { id: 'baseline', header: 'Before XO', cell: (c) => (c.baseline === undefined ? '—' : fmt(c.baseline)) },
    { id: 'measured', header: 'With XO', cell: (c) => (c.measured === undefined ? '—' : fmt(c.measured)) },
    { id: 'change', header: 'Change', cell: (c) => (c.change === undefined ? '—' : `${signed(c.change)}%`) },
  ];
  const inputColumns: readonly Column<ReturnInputView>[] = [
    { id: 'label', header: 'Input', primary: true, cell: (x) => x.label },
    { id: 'value', header: 'Value', cell: (x) => `${fmt(x.value)} ${x.unit}` },
    {
      id: 'source',
      header: 'Source',
      cell: (x) => <StatusPill status={SOURCE_WORDS[x.source].status} label={SOURCE_WORDS[x.source].label} />,
    },
    { id: 'basis', header: 'From', cell: (x) => <span className="small muted">{x.basis}</span> },
  ];

  return (
    <Disclosure summary="Case study and return">
      <div className="stack">
        <p className="desk-note">
          Built from this pilot’s measured numbers for the period above ({props.period.from} to {props.period.asOf}). What you enter here is
          shown as assumed; nothing is estimated in place of a measure.
        </p>
        <form
          className="stack"
          aria-label="Assumptions for the return"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) void workOut();
          }}
        >
          <div className="row">
            <Field
              label="XO’s price a month"
              hint="What XO costs the customer a month; 0 is allowed."
              error={amountOk(price) ? undefined : 'An amount, 0 or more.'}
            >
              <TextField inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </Field>
            <Field
              label="Cost of an hour of the team’s time"
              optional
              hint={
                props.baselineHourlyCost !== undefined
                  ? `Leave empty to use the baseline’s ${fmt(props.baselineHourlyCost)}.`
                  : 'The baseline has none: enter one to work out the return.'
              }
              error={amountOk(hourly) ? undefined : 'An amount, 0 or more.'}
            >
              <TextField inputMode="decimal" value={hourly} onChange={(e) => setHourly(e.target.value)} />
            </Field>
          </div>
          <div className="row">
            <Field
              label="What one mistake cost"
              optional
              hint="Time to put it right, a write-off, a penalty. Left empty, fewer mistakes are shown but not counted as money."
              error={amountOk(perError) ? undefined : 'An amount, 0 or more.'}
            >
              <TextField inputMode="decimal" value={perError} onChange={(e) => setPerError(e.target.value)} />
            </Field>
            <Field
              label="One-off cost of starting"
              optional
              hint="Set-up and training, for the payback."
              error={amountOk(setup) ? undefined : 'An amount, 0 or more.'}
            >
              <TextField inputMode="decimal" value={setup} onChange={(e) => setSetup(e.target.value)} />
            </Field>
          </div>
          <div className="row">
            <Button type="submit" variant="primary" disabled={!valid || state.phase === 'loading'}>
              {state.phase === 'loading' ? 'Working it out…' : 'Work out the return'}
            </Button>
          </div>
        </form>

        {state.phase === 'loading' ? <Skeleton label="Working out the case study" rows={3} /> : null}
        {state.phase === 'error' ? <ProblemNotice problem={state.problem} onRetry={() => void workOut()} /> : null}
        {state.phase === 'done' ? (
          <StudyView
            study={state.study}
            resultColumns={resultColumns}
            inputColumns={inputColumns}
            onMarkdown={() => void markdown(state.asked, state.study)}
            onJson={() =>
              downloadText(
                `case-study-${fileSafe(props.ledgerName)}-${state.study.to}.json`,
                `${JSON.stringify(state.study, null, 2)}\n`,
                'application/json',
              )
            }
            downloadProblem={downloadProblem}
          />
        ) : null}

        <ConsentPart
          consent={props.consent}
          canManage={props.canManage}
          manageHint={props.manageHint}
          onRecord={async (body) => {
            const res = await client.recordCaseStudyConsent(props.workspaceId, props.ledgerId, body);
            if (!res.ok) return res.problem;
            props.onConsentChanged('The customer’s consent is recorded.');
            if (state.phase === 'done') void workOut();
            return undefined;
          }}
          onWithdraw={async () => {
            const res = await client.withdrawCaseStudyConsent(props.workspaceId, props.ledgerId);
            if (!res.ok) return res.problem;
            props.onConsentChanged('The consent is withdrawn: the case study can no longer be published.');
            if (state.phase === 'done') void workOut();
            return undefined;
          }}
        />
      </div>
    </Disclosure>
  );
}

function StudyView(props: {
  study: CaseStudyView;
  resultColumns: readonly Column<ComparisonView>[];
  inputColumns: readonly Column<ReturnInputView>[];
  onMarkdown: () => void;
  onJson: () => void;
  downloadProblem: ApiProblem | undefined;
}) {
  const s = props.study;
  const r = s.return;
  const m = r.monthly;
  const cur = r.currency;
  return (
    <section className="stack" aria-label="Case study">
      {s.publishable ? (
        <Banner tone="positive" title="Ready to publish">
          <p>
            {s.customer === null
              ? ''
              : s.customer.named
                ? `Named as ${s.customer.displayName}. `
                : `Described as ${s.customer.description}. `}
            Every number below comes from the pilot or is marked as assumed.
          </p>
        </Banner>
      ) : (
        <Banner tone="info" title="Not ready to publish yet">
          <ul aria-label="What stops publishing">
            {s.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Banner>
      )}
      <h4>Results</h4>
      {s.results.length === 0 ? (
        <p className="desk-note">No measure has both a baseline and a measured number yet.</p>
      ) : (
        <DataTable caption={`Results, ${s.from} to ${s.to}`} columns={props.resultColumns} rows={s.results} rowKey={(c) => c.measure} />
      )}
      {s.notMeasured.length > 0 ? (
        <p className="small muted">Not measured in this pilot: {s.notMeasured.map((x) => x.toLowerCase()).join(', ')}.</p>
      ) : null}
      <h4>Return</h4>
      <DataTable caption="What the return is worked out from" columns={props.inputColumns} rows={r.inputs} rowKey={(x) => x.key} />
      {m === null ? (
        <div>
          <p className="desk-note">The return is not worked out yet. It needs:</p>
          <ul className="small" aria-label="What the return needs">
            {r.missing.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ) : (
        <DescriptionList
          columns={2}
          items={[
            { term: 'Hours saved a month', value: fmt(m.hoursSaved) },
            { term: 'Worth', value: `${fmt(m.timeValue)} ${cur}` },
            {
              term: 'Fewer mistakes a month',
              value:
                m.errorValue === null
                  ? `${fmt(m.errorsAvoided)} (not counted as money)`
                  : `${fmt(m.errorsAvoided)}, worth ${fmt(m.errorValue)} ${cur}`,
            },
            { term: 'Running cost and price', value: `${fmt(m.runningCost + m.price)} ${cur} a month` },
            { term: 'Net a month', value: `${signed(m.net)} ${cur}` },
            {
              term: 'Payback',
              value:
                r.paybackMonths === null
                  ? 'Does not pay back: XO costs more than it saves'
                  : r.paybackMonths === 0
                    ? 'From the first month'
                    : `${fmt(r.paybackMonths)} months`,
            },
            {
              term: 'Return over a year',
              value: r.annualReturnPercent === null ? '—' : `${signed(r.annualReturnPercent)}% of what XO costs`,
            },
          ]}
        />
      )}
      <div className="row">
        <Button variant="secondary" onClick={props.onMarkdown}>
          Download the case study
        </Button>
        <Button variant="quiet" onClick={props.onJson}>
          Download as data
        </Button>
      </div>
      {props.downloadProblem !== undefined ? <ProblemNotice problem={props.downloadProblem} /> : null}
      <p className="small muted">
        Built from the pilot report <code>{s.reportDigest.slice(0, 19)}…</code>: anyone who can see this pilot can check the numbers.
      </p>
    </section>
  );
}

function ConsentPart(props: {
  consent: ConsentView | null;
  canManage: boolean;
  manageHint: string | undefined;
  onRecord: (body: Record<string, unknown>) => Promise<ApiProblem | undefined>;
  onWithdraw: () => Promise<ApiProblem | undefined>;
}) {
  const [named, setNamed] = useState<'named' | 'described' | undefined>();
  const [name, setName] = useState('');
  const [givenBy, setGivenBy] = useState('');
  const [givenOn, setGivenOn] = useState('');
  const [quote, setQuote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const today = new Date().toISOString().slice(0, 10);
  const c = props.consent;
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(givenOn) && givenOn <= today;
  const ok = named !== undefined && name.trim() !== '' && givenBy.trim() !== '' && dateOk;

  if (c !== null)
    return (
      <section className="stack" aria-label="Consent to publish">
        <h4>Consent to publish</h4>
        <p>
          {c.givenBy} agreed on {c.givenOn} to {c.named ? `be named as ${c.displayName ?? ''}` : `be described as “${c.description ?? ''}”`}
          .{c.quote !== undefined ? ` Quote: “${c.quote}”` : ''}
        </p>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        <div className="row">
          <Button
            variant="danger"
            disabled={!props.canManage || busy}
            title={props.canManage ? undefined : props.manageHint}
            onClick={async () => {
              setBusy(true);
              setProblem(await props.onWithdraw());
              setBusy(false);
            }}
          >
            Withdraw consent
          </Button>
        </div>
      </section>
    );

  return (
    <section className="stack" aria-label="Consent to publish">
      <h4>Consent to publish</h4>
      <p className="desk-note">
        A case study is published only with the customer’s agreement, to be named or described. Record it here once they have agreed in
        writing.
      </p>
      {!props.canManage ? (
        <p className="small muted">{props.manageHint}</p>
      ) : (
        <form
          className="stack"
          aria-label="The customer’s consent"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ok) return;
            setBusy(true);
            const body: Record<string, unknown> = {
              named: named === 'named',
              [named === 'named' ? 'displayName' : 'description']: name.trim(),
              givenBy: givenBy.trim(),
              givenOn,
              ...(quote.trim() !== '' ? { quote: quote.trim() } : {}),
            };
            setProblem(await props.onRecord(body));
            setBusy(false);
          }}
        >
          <RadioGroup
            legend="How the case study refers to them"
            value={named}
            onChange={setNamed}
            options={[
              { value: 'named', label: 'By name' },
              { value: 'described', label: 'By a description they agreed to', hint: 'For example: a twelve-person finance team.' },
            ]}
          />
          {named !== undefined ? (
            <Field label={named === 'named' ? 'Name to use' : 'Description to use'}>
              <TextField value={name} maxLength={named === 'named' ? 120 : 500} onChange={(e) => setName(e.target.value)} />
            </Field>
          ) : null}
          <div className="row">
            <Field label="Who agreed" hint="Their name and role at the customer.">
              <TextField value={givenBy} maxLength={500} onChange={(e) => setGivenBy(e.target.value)} />
            </Field>
            <Field label="Agreed on" error={givenOn === '' || dateOk ? undefined : 'Today or earlier.'}>
              <TextField type="date" value={givenOn} max={today} onChange={(e) => setGivenOn(e.target.value)} />
            </Field>
          </div>
          <Field label="A sentence they agreed to be quoted saying" optional>
            <TextArea value={quote} maxLength={500} rows={2} onChange={(e) => setQuote(e.target.value)} />
          </Field>
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
          <div className="row">
            <Button type="submit" variant="primary" disabled={!ok || busy}>
              {busy ? 'Recording…' : 'Record consent'}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
