/**
 * G6 in Studio: changing a workflow XO built, without building it again. Say the change in your own words ("skip the Pune branch,
 * and send on Mondays at 9"), or change it field by field; either way XO makes a new version beside the old one, says exactly
 * what changed (each step, the email, when it runs, and today's rows), and the new version is used only once someone approves it.
 */
import { useId, useRef, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { DesignChange, DesignEditView, DesignEditorView, WorkflowDesignView } from '../platform/wire-constructed';
import { Button, ProblemNotice, Spinner, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { useAutoGrow } from './autogrow';

const sentence = (t: string) => {
  const s = t.trim();
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
};
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** What a change changed, shown on the new version before anyone approves it. */
export function ChangeSummary(props: { edit: DesignEditView; onBack?: () => void }) {
  const e = props.edit;
  const r = e.rows;
  const reader =
    e.read === 'words'
      ? 'XO read your words'
      : e.read === 'model'
        ? 'Your model read the request; XO checked each change against your documents'
        : 'Changed field by field';
  return (
    <section className="plan-change-summary" aria-label="What this change does">
      <p className="plan-found-head">Changed from the earlier version{e.instruction !== undefined ? <>: “{e.instruction}”</> : null}</p>
      <p className="cmp-hint">{reader}.</p>
      {e.changes.length > 0 ? (
        <ul className="plan-diff" aria-label="What changed">
          {e.changes.map((c, i) => (
            <li key={`${c.what}-${i}`} data-kind={c.kind}>
              <span className="plan-diff-kind">{c.kind === 'added' ? 'Added' : c.kind === 'removed' ? 'Removed' : 'Changed'}</span>
              {c.before !== undefined && c.after !== undefined ? (
                <span>
                  {c.what === 'A step changed' ? null : <strong>{c.what}: </strong>}
                  <del>{c.before}</del> <span aria-hidden="true">→</span>
                  <span className="visually-hidden"> becomes </span> <ins>{c.after}</ins>
                </span>
              ) : (
                <span>{c.what}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="plan-diff-rows">
        Today it would work on <strong>{plural(r.after, 'row')}</strong> instead of {r.before}
        {r.left > 0
          ? `; ${plural(r.left, 'row')} no longer (${r.leftExamples.join(', ')}${r.left > r.leftExamples.length ? ', …' : ''})`
          : ''}
        {r.added > 0
          ? `; ${plural(r.added, 'row')} now as well (${r.addedExamples.join(', ')}${r.added > r.addedExamples.length ? ', …' : ''})`
          : ''}
        .
        {r.emails !== undefined && r.emails.before !== r.emails.after
          ? ` ${plural(r.emails.after, 'email')} instead of ${r.emails.before}.`
          : ''}
      </p>
      {e.replaces !== undefined ? (
        <p className="cmp-hint">
          Using this version replaces the workflow in use: its runs already started finish as they were, and its settings (paused or not,
          the account it sends from) carry over.
        </p>
      ) : null}
      {props.onBack !== undefined ? (
        <button type="button" className="cmp-link" onClick={props.onBack}>
          Back to the earlier version
        </button>
      ) : null}
    </section>
  );
}

/** Change a design in words or field by field; a new version comes back to review. */
export function DesignChanger(props: {
  workspaceId: string;
  designId: string;
  onChanged: (d: WorkflowDesignView) => void;
  onClose?: () => void;
}) {
  const { client } = useSession();
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, words, 160);
  const id = useId();

  const change = async (c: { instruction: string } | { changes: readonly DesignChange[] }) => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.editDesign(props.workspaceId, props.designId, c);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setWords('');
    props.onChanged(r.value);
  };

  return (
    <section className="plan-change" aria-labelledby={`${id}-h`}>
      <div className="plan-examples-head">
        <p id={`${id}-h`}>Change this workflow</p>
        {props.onClose !== undefined ? (
          <Button variant="quiet" onClick={props.onClose}>
            Close
          </Button>
        ) : null}
      </div>
      <form
        className="plan-wording"
        onSubmit={(e) => {
          e.preventDefault();
          if (words.trim() !== '') void change({ instruction: words.trim() });
        }}
      >
        <label>
          Say what to change
          <textarea
            ref={box}
            className="autogrow"
            rows={2}
            maxLength={1000}
            value={words}
            onChange={(e) => setWords(e.target.value)}
            placeholder="Skip the Pune branch, and send on Mondays at 9"
          />
        </label>
        <p className="cmp-hint">
          For example: only those over 50,000 · keep them as drafts · wait 2 working days before sending · remind them after 3 days · change
          the subject to … · the top 10 by Amount.
        </p>
        <div className="cmp-actions">
          <Button type="submit" variant="primary" pending={busy && !fields} disabled={words.trim() === '' || busy}>
            Make the change
          </Button>
          <Button variant="quiet" onClick={() => setFields(!fields)} aria-expanded={fields}>
            {fields ? 'Hide the fields' : 'Change it field by field'}
          </Button>
        </div>
      </form>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {fields ? (
        <FieldEditor workspaceId={props.workspaceId} designId={props.designId} busy={busy} onChange={(c) => change({ changes: c })} />
      ) : null}
    </section>
  );
}

type Test = { value: string; label: string; needs: 'value' | 'number' | 'days' | 'none' };
const TESTS: Record<'text' | 'amount' | 'date', readonly Test[]> = {
  text: [
    { value: 'equals', label: 'is', needs: 'value' },
    { value: 'not_equals', label: 'is not', needs: 'value' },
    { value: 'contains', label: 'contains', needs: 'value' },
    { value: 'not_empty', label: 'is filled in', needs: 'none' },
    { value: 'empty', label: 'is empty', needs: 'none' },
  ],
  amount: [
    { value: 'above', label: 'is over', needs: 'number' },
    { value: 'below', label: 'is under', needs: 'number' },
    { value: 'at_least', label: 'is at least', needs: 'number' },
    { value: 'at_most', label: 'is at most', needs: 'number' },
  ],
  date: [
    { value: 'date_within', label: 'is within the last … days', needs: 'days' },
    { value: 'date_older_than', label: 'is more than … days ago', needs: 'days' },
    { value: 'date_past', label: 'has passed', needs: 'none' },
  ],
};
const testOf = (t: string): Test | undefined => [...TESTS.text, ...TESTS.amount, ...TESTS.date].find((x) => x.value === t);

interface Condition {
  column: string;
  test: string;
  value: string;
}
const filterOf = (c: Condition) => {
  const t = testOf(c.test);
  return {
    column: c.column,
    test: c.test,
    ...(t?.needs === 'value' ? { value: c.value.trim() } : {}),
    ...(t?.needs === 'number' ? { value: Number(c.value) } : {}),
    ...(t?.needs === 'days' ? { days: Number(c.value) } : {}),
  };
};
const conditionReady = (c: Condition) => {
  const t = testOf(c.test);
  if (c.column === '' || t === undefined) return false;
  if (t.needs === 'value') return c.value.trim() !== '';
  if (t.needs === 'number') return c.value.trim() !== '' && Number.isFinite(Number(c.value));
  if (t.needs === 'days') return /^\d{1,4}$/.test(c.value) && Number(c.value) >= 1;
  return true;
};

type Period = { kind: 'none' | 'days' | 'working'; n: string };
const periodOf = (p: { days?: number; workingDays?: number } | null): Period =>
  p === null
    ? { kind: 'none', n: '2' }
    : p.workingDays !== undefined
      ? { kind: 'working', n: String(p.workingDays) }
      : { kind: 'days', n: String(p.days ?? 2) };
const periodWire = (p: Period) => (p.kind === 'none' ? null : p.kind === 'working' ? { workingDays: Number(p.n) } : { days: Number(p.n) });

function FieldEditor(props: { workspaceId: string; designId: string; busy: boolean; onChange: (c: readonly DesignChange[]) => void }) {
  const { client } = useSession();
  const editor = useLoad(() => client.designEditor(props.workspaceId, props.designId), [props.workspaceId, props.designId]);
  const e = loadedValue(editor.state);
  if (editor.state.phase === 'error' && e === undefined) return <ProblemNotice problem={editor.state.problem} onRetry={editor.reload} />;
  if (e === undefined) return <Spinner label="Reading what can change" />;
  return <Fields key={props.designId} editor={e} busy={props.busy} onChange={props.onChange} />;
}

function Fields(props: { editor: DesignEditorView; busy: boolean; onChange: (c: readonly DesignChange[]) => void }) {
  const e = props.editor;
  const id = useId();
  const conditions = e.steps.filter((s) => s.filter !== undefined);
  const sortStep = e.steps.find((s) => s.sort !== undefined);
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set());
  const [edited, setEdited] = useState<Readonly<Record<number, string>>>({});
  const [added, setAdded] = useState<readonly Condition[]>([]);
  const [draft, setDraft] = useState<Condition>({ column: '', test: '', value: '' });
  const [sort, setSort] = useState({
    column: sortStep?.sort?.column ?? '',
    descending: sortStep?.sort?.descending ?? true,
    limit: sortStep?.sort?.limit !== undefined ? String(sortStep.sort.limit) : '',
  });
  const s0 = e.schedule;
  const [every, setEvery] = useState(s0?.working === true ? 'weekday' : (s0?.every ?? 'none'));
  const [at, setAt] = useState(s0?.at ?? '09:00');
  const [weekday, setWeekday] = useState(String(s0?.weekday ?? 1));
  const [day, setDay] = useState(String(s0?.day ?? 1));
  const [send, setSend] = useState(e.email?.send ?? false);
  const [attach, setAttach] = useState(e.email?.attach ?? false);
  const [wait, setWait] = useState<Period>(periodOf(e.wait));
  const [reminder, setReminder] = useState<Period>(periodOf(e.followUp));
  const [nothing, setNothing] = useState(false);
  const draftColumn = e.columns.find((c) => c.column === draft.column);

  const changes = (): DesignChange[] => {
    const out: DesignChange[] = [];
    for (const s of conditions) {
      if (removed.has(s.at)) out.push({ op: 'remove_step', at: s.at });
      else if (edited[s.at] !== undefined && edited[s.at] !== String(s.filter!.value ?? s.filter!.days ?? '')) {
        const f = s.filter!;
        const t = testOf(f.test);
        const v = edited[s.at]!;
        out.push({
          op: 'change_filter',
          at: s.at,
          filter: {
            column: f.column,
            test: f.test,
            ...(t?.needs === 'days' ? { days: Number(v) } : t?.needs === 'number' ? { value: Number(v) } : { value: v }),
          },
        });
      }
    }
    for (const c of added) out.push({ op: 'add_filter', filter: filterOf(c) });
    const limit = sort.limit.trim() === '' ? undefined : Number(sort.limit);
    if (
      sort.column !== '' &&
      (sort.column !== sortStep?.sort?.column || sort.descending !== sortStep?.sort?.descending || limit !== sortStep?.sort?.limit)
    )
      out.push({ op: 'sort', column: sort.column, descending: sort.descending, ...(limit !== undefined ? { limit } : {}) });
    const schedule =
      every === 'none'
        ? null
        : {
            every: every === 'weekday' ? 'day' : every,
            ...(every === 'weekday' ? { working: true as const } : {}),
            ...(every !== 'hour' ? { at } : {}),
            ...(every === 'week' ? { weekday: Number(weekday) } : {}),
            ...(every === 'month' ? { day: Number(day) } : {}),
            timezone: s0?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          };
    const same =
      (schedule === null && s0 === null) ||
      (schedule !== null &&
        s0 !== null &&
        schedule.every === s0.every &&
        (every === 'weekday') === (s0.working === true) &&
        (schedule.every === 'hour' || (schedule.at ?? '09:00') === (s0.at ?? '09:00')) &&
        (schedule.every !== 'week' || schedule.weekday === s0.weekday) &&
        (schedule.every !== 'month' || schedule.day === s0.day));
    if (!same) out.push({ op: 'schedule', schedule });
    if (e.email !== undefined && send !== e.email.send) out.push({ op: 'sending', send });
    if (e.email !== undefined && attach !== e.email.attach) out.push({ op: 'attach', attach });
    if (JSON.stringify(periodWire(wait)) !== JSON.stringify(e.wait === null ? null : periodWire(periodOf(e.wait))))
      out.push({ op: 'wait', wait: periodWire(wait) });
    if (JSON.stringify(periodWire(reminder)) !== JSON.stringify(e.followUp === null ? null : periodWire(periodOf(e.followUp))))
      out.push({ op: 'follow_up', followUp: periodWire(reminder) });
    return out;
  };

  return (
    <form
      className="plan-wording plan-fields"
      aria-label="Change it field by field"
      onSubmit={(ev) => {
        ev.preventDefault();
        const c = changes();
        setNothing(c.length === 0);
        if (c.length > 0) props.onChange(c);
      }}
    >
      <fieldset>
        <legend>Which rows</legend>
        {conditions.length === 0 ? <p className="cmp-hint">It works on every row today.</p> : null}
        <ul className="plan-field-list">
          {conditions.map((s) => {
            const f = s.filter!;
            const t = testOf(f.test);
            const col = e.columns.find((c) => c.column === f.column);
            const value = edited[s.at] ?? String(f.value ?? f.days ?? '');
            const off = removed.has(s.at);
            return (
              <li key={s.at} data-removed={off}>
                <span className="plan-field-words">{sentence(s.words)}</span>
                {!off && t !== undefined && t.needs !== 'none' ? (
                  t.needs === 'value' && col?.values !== undefined ? (
                    <select
                      aria-label={`${f.column} value`}
                      value={value}
                      onChange={(x) => setEdited({ ...edited, [s.at]: x.target.value })}
                    >
                      {col.values.includes(value) ? null : <option value={value}>{value}</option>}
                      {col.values.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      aria-label={`${f.column} ${t.needs === 'days' ? 'days' : 'value'}`}
                      inputMode={t.needs === 'value' ? 'text' : 'numeric'}
                      value={value}
                      onChange={(x) => setEdited({ ...edited, [s.at]: x.target.value })}
                    />
                  )
                ) : null}
                <Button
                  variant="quiet"
                  onClick={() => {
                    const n = new Set(removed);
                    if (off) n.delete(s.at);
                    else n.add(s.at);
                    setRemoved(n);
                  }}
                >
                  {off ? 'Keep it' : 'Remove'}
                </Button>
              </li>
            );
          })}
          {added.map((c, i) => (
            <li key={`added-${i}`} data-added>
              <span className="plan-field-words">
                New: only rows whose “{c.column}” {testOf(c.test)?.label.replace(' … ', ` ${c.value} `) ?? c.test}
                {testOf(c.test)?.needs === 'value' || testOf(c.test)?.needs === 'number' ? ` “${c.value}”` : ''}
              </span>
              <Button variant="quiet" onClick={() => setAdded(added.filter((_x, k) => k !== i))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <div className="plan-field-add" role="group" aria-label="Add a condition">
          <select
            aria-label="Column"
            value={draft.column}
            onChange={(x) => {
              const c = e.columns.find((k) => k.column === x.target.value);
              setDraft({ column: x.target.value, test: c !== undefined ? TESTS[c.holds][0]!.value : '', value: '' });
            }}
          >
            <option value="">Add a condition on…</option>
            {e.columns.map((c) => (
              <option key={c.column} value={c.column}>
                {c.column}
              </option>
            ))}
          </select>
          {draftColumn !== undefined ? (
            <>
              <select aria-label="Condition" value={draft.test} onChange={(x) => setDraft({ ...draft, test: x.target.value })}>
                {TESTS[draftColumn.holds].map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              {testOf(draft.test)?.needs === 'value' && draftColumn.values !== undefined ? (
                <select aria-label="Value" value={draft.value} onChange={(x) => setDraft({ ...draft, value: x.target.value })}>
                  <option value="">Choose…</option>
                  {draftColumn.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : testOf(draft.test)?.needs !== 'none' ? (
                <input
                  aria-label={testOf(draft.test)?.needs === 'days' ? 'Days' : 'Value'}
                  inputMode={testOf(draft.test)?.needs === 'value' ? 'text' : 'numeric'}
                  value={draft.value}
                  onChange={(x) => setDraft({ ...draft, value: x.target.value })}
                />
              ) : null}
              <Button
                variant="secondary"
                disabled={!conditionReady(draft)}
                onClick={() => {
                  setAdded([...added, draft]);
                  setDraft({ column: '', test: '', value: '' });
                }}
              >
                Add
              </Button>
            </>
          ) : null}
        </div>
      </fieldset>

      <fieldset>
        <legend>Order</legend>
        <div className="plan-field-add">
          <select aria-label="Order by" value={sort.column} onChange={(x) => setSort({ ...sort, column: x.target.value })}>
            <option value="">As the list has them</option>
            {e.columns.map((c) => (
              <option key={c.column} value={c.column}>
                By {c.column}
              </option>
            ))}
          </select>
          {sort.column !== '' ? (
            <>
              <select
                aria-label="Direction"
                value={sort.descending ? 'desc' : 'asc'}
                onChange={(x) => setSort({ ...sort, descending: x.target.value === 'desc' })}
              >
                <option value="desc">largest or latest first</option>
                <option value="asc">smallest or earliest first</option>
              </select>
              <label className="plan-field-inline">
                keep the first
                <input
                  inputMode="numeric"
                  aria-label="Keep the first"
                  placeholder="all"
                  value={sort.limit}
                  onChange={(x) => setSort({ ...sort, limit: x.target.value.replace(/\D/g, '') })}
                />
              </label>
            </>
          ) : null}
          {sortStep !== undefined && sort.column === '' ? <span className="cmp-hint">The order step is removed.</span> : null}
        </div>
      </fieldset>

      <fieldset>
        <legend>When it runs on its own</legend>
        <div className="plan-field-add">
          <select aria-label="Runs" value={every} onChange={(x) => setEvery(x.target.value)}>
            <option value="none">Only when someone runs it</option>
            <option value="hour">Every hour</option>
            <option value="day">Every day</option>
            <option value="weekday">Monday to Friday</option>
            <option value="week">Every week</option>
            <option value="month">Every month</option>
          </select>
          {every === 'week' ? (
            <select aria-label="Weekday" value={weekday} onChange={(x) => setWeekday(x.target.value)}>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={String(i)}>
                  on {d}
                </option>
              ))}
            </select>
          ) : null}
          {every === 'month' ? (
            <select aria-label="Day of the month" value={day} onChange={(x) => setDay(x.target.value)}>
              {Array.from({ length: 28 }, (_v, i) => (
                <option key={i} value={String(i + 1)}>
                  on day {i + 1}
                </option>
              ))}
            </select>
          ) : null}
          {every !== 'none' && every !== 'hour' ? (
            <label className="plan-field-inline">
              at
              <input type="time" aria-label="Time" value={at} onChange={(x) => setAt(x.target.value)} />
            </label>
          ) : null}
        </div>
      </fieldset>

      {e.email !== undefined ? (
        <fieldset>
          <legend>The emails</legend>
          <label className="plan-field-check">
            <input type="radio" name={`${id}-send`} checked={send} onChange={() => setSend(true)} /> Send them once someone approves
          </label>
          <label className="plan-field-check">
            <input type="radio" name={`${id}-send`} checked={!send} onChange={() => setSend(false)} /> Keep them as drafts; send nothing
          </label>
          {e.email.canAttach || e.email.attach ? (
            <label className="plan-field-check">
              <input type="checkbox" checked={attach} onChange={(x) => setAttach(x.target.checked)} /> Attach each row’s files
            </label>
          ) : null}
          {e.canWait || e.wait !== null ? (
            <PeriodField
              label="Wait after approval before sending"
              none="Send as soon as it is approved"
              value={wait}
              max={wait.kind === 'working' ? 5 : 7}
              onChange={setWait}
            />
          ) : null}
          {(e.canFollowUp && send) || e.followUp !== null ? (
            <PeriodField
              label="Remind those who have not replied"
              none="No reminder"
              value={reminder}
              max={reminder.kind === 'working' ? 10 : 14}
              onChange={setReminder}
            />
          ) : null}
        </fieldset>
      ) : null}

      {nothing ? (
        <p className="cmp-hint" role="status">
          Nothing is changed yet.
        </p>
      ) : null}
      <div className="cmp-actions">
        <Button type="submit" variant="primary" pending={props.busy} disabled={props.busy}>
          Preview the change
        </Button>
        <span className="cmp-hint">You see exactly what changes, and approve it, before it is used.</span>
      </div>
    </form>
  );
}

function PeriodField(props: { label: string; none: string; value: Period; max: number; onChange: (p: Period) => void }) {
  const p = props.value;
  return (
    <div className="plan-field-add" role="group" aria-label={props.label}>
      <span className="plan-field-words">{props.label}</span>
      <select
        aria-label={`${props.label}: how`}
        value={p.kind}
        onChange={(x) => props.onChange({ ...p, kind: x.target.value as Period['kind'] })}
      >
        <option value="none">{props.none}</option>
        <option value="days">after days</option>
        <option value="working">after working days</option>
      </select>
      {p.kind !== 'none' ? (
        <select aria-label={`${props.label}: how many`} value={p.n} onChange={(x) => props.onChange({ ...p, n: x.target.value })}>
          {Array.from({ length: props.max }, (_v, i) => (
            <option key={i} value={String(i + 1)}>
              {i + 1}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}
