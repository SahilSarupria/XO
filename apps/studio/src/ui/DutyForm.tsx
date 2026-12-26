import { useState } from 'react';
import type { ApiProblem, Result } from '../platform/client';
import { yearlyMonth } from '../domain/duty-words';
import type { DutyTermsView, EveryView, NewDuty } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, Checkbox, Field, Select, TextArea, TextField } from './kit';
import { ProblemNotice } from './primitives';

const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: new Date(Date.UTC(2026, i, 1)).toLocaleDateString('en', { month: 'long', timeZone: 'UTC' }),
}));
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The terms of a due date: a business's own, or one a firm offers every client. The person gives the days; XO fills in none. */
export function DutyForm(props: {
  label: string;
  /** The words on the button. */
  save: string;
  was?: DutyTermsView;
  onSave: (d: NewDuty) => Promise<Result<unknown>>;
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, busy } = useGuardedAction();
  const w = props.was;
  const [title, setTitle] = useState(w?.title ?? '');
  const [every, setEvery] = useState<EveryView>(w?.every ?? 'month');
  const [day, setDay] = useState(w?.due != null ? String(w.due.day) : '');
  const [after, setAfter] = useState(String(w?.due?.monthsAfter ?? 1));
  const [on, setOn] = useState(w?.on ?? '');
  const [starts, setStarts] = useState(String(w?.yearStarts ?? 4));
  // something yearly is given by its month; the year it is about is asked only when there is one (a renewal is about none)
  const [month, setMonth] = useState(
    w?.every === 'year' && w.due !== null ? String(yearlyMonth(w.yearStarts ?? 1, w.due.monthsAfter)) : '3',
  );
  const [about, setAbout] = useState(w?.every === 'year' && w.due !== null && w.due.monthsAfter > 0 ? String(w.yearStarts ?? 1) : '');
  const [from, setFrom] = useState(w?.from ?? `${today().slice(0, 8)}01`);
  const [document, setDocument] = useState(w?.document != null);
  const [words, setWords] = useState((w?.document ?? []).join(', '));
  const [note, setNote] = useState(w?.note ?? '');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const once = every === 'once';
  const n = Number(day);
  const yearStarts = every !== 'year' ? Number(starts) : about === '' ? (Number(month) % 12) + 1 : Number(about);
  // from the last month of the year it is about to the month it is due in
  const monthsAfter = every === 'year' ? (Number(month) - yearStarts + 13) % 12 : Number(after);
  const missing =
    title.trim() === ''
      ? 'Say what is due.'
      : once
        ? on === ''
          ? 'Say on which day.'
          : undefined
        : !Number.isInteger(n) || n < 1 || n > 31
          ? 'Say by which day of the month, 1 to 31.'
          : undefined;
  return (
    <form
      className="goal goal-set"
      aria-label={props.label}
      onSubmit={(e) => {
        e.preventDefault();
        if (missing !== undefined) return;
        void run(async () => {
          setProblem(undefined);
          const r = await props.onSave({
            title: title.trim(),
            every,
            ...(once ? { on } : { due: { day: n, monthsAfter }, from }),
            ...(!once && every !== 'month' ? { yearStarts } : {}),
            ...(document
              ? {
                  document: true,
                  words: words
                    .split(',')
                    .map((x) => x.trim())
                    .filter((x) => x !== ''),
                }
              : {}),
            ...(note.trim() !== '' ? { note: note.trim() } : {}),
          });
          if (!r.ok) return setProblem(r.problem);
          props.onDone();
        });
      }}
    >
      <Field label="What is due?" hint="For example: file the monthly return, renew the shop licence, send the stock report.">
        <TextField value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <div className="goal-set-row">
        <Field label="How often?">
          <Select
            value={every}
            onChange={(e) => setEvery(e.target.value as EveryView)}
            options={[
              { value: 'month', label: 'Every month' },
              { value: 'quarter', label: 'Every quarter' },
              { value: 'half_year', label: 'Every half year' },
              { value: 'year', label: 'Every year' },
              { value: 'once', label: 'Once' },
            ]}
          />
        </Field>
        {once ? (
          <Field label="On which day?">
            <TextField type="date" value={on} onChange={(e) => setOn(e.target.value)} />
          </Field>
        ) : (
          <>
            <Field label="By which day of the month?" hint="31 is always the last day.">
              <TextField inputMode="numeric" value={day} maxLength={2} onChange={(e) => setDay(e.target.value)} />
            </Field>
            {every === 'year' ? (
              <Field label="In which month?">
                <Select value={month} onChange={(e) => setMonth(e.target.value)} options={MONTHS} />
              </Field>
            ) : (
              <Field label="In which month?">
                <Select
                  value={after}
                  onChange={(e) => setAfter(e.target.value)}
                  options={Array.from({ length: 13 }, (_, i) => ({
                    value: String(i),
                    label:
                      i === 0
                        ? every === 'month'
                          ? 'The same month'
                          : 'Its last month'
                        : i === 1
                          ? 'The month after'
                          : `${i} months after`,
                  }))}
                />
              </Field>
            )}
          </>
        )}
      </div>
      {!once ? (
        <div className="goal-set-row">
          {every === 'year' ? (
            <Field label="The year it is about">
              <Select
                value={about}
                onChange={(e) => setAbout(e.target.value)}
                options={[
                  { value: '', label: 'None: a renewal, for example' },
                  ...MONTHS.map((m) => ({ value: m.value, label: `Starts in ${m.label}` })),
                ]}
              />
            </Field>
          ) : every !== 'month' ? (
            <Field label="Your year starts in">
              <Select value={starts} onChange={(e) => setStarts(e.target.value)} options={MONTHS} />
            </Field>
          ) : null}
          <Field label="Starting from" hint="An earlier day also lists the ones already past.">
            <TextField type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
        </div>
      ) : null}
      <Checkbox
        label="Only a document shows it was done"
        hint="Without this, your word is enough."
        checked={document}
        onChange={setDocument}
      />
      {document ? (
        <Field label="Words the document must say" optional hint="Separated by commas. For example: acknowledgement number.">
          <TextField value={words} maxLength={400} onChange={(e) => setWords(e.target.value)} />
        </Field>
      ) : null}
      <Field label="What to know about doing it" optional>
        <TextArea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={missing}>
          {props.save}
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
