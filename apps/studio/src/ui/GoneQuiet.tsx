import { useState } from 'react';
import { formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { QuietRowView, QuietView, QuietWhy } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, Disclosure, Field, RadioGroup, TextField } from './kit';
import { loadedValue, ProblemNotice, useLoad } from './primitives';
import { useSession } from './session';

const WHYS: readonly { value: QuietWhy; label: string; hint: string }[] = [
  { value: 'left', label: 'They left', hint: 'XO stops asking. New work brings them back by itself.' },
  { value: 'paused', label: 'They paused', hint: 'XO asks again in three months.' },
  { value: 'season', label: 'It is the season', hint: 'XO asks again in six months.' },
  { value: 'other', label: 'Something else', hint: 'XO asks again in three months.' },
];
const SAID: Readonly<Record<QuietWhy, string>> = { left: 'Left', paused: 'A pause', season: 'The season', other: 'Something else' };

/**
 * ADR 0120 — companies whose work usually comes and has stopped. It says what usually came and since when nothing has. A person says why,
 * and the reasons add up to why companies leave.
 */
export function GoneQuiet(props: { workspaceId: string; canSay: boolean; onCompany: (company: string) => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.goneQuiet(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<QuietView | undefined>();
  const v = now ?? loadedValue(got.state);
  // beside the list of companies: when it cannot be read, the page works without it
  if (v === undefined || (v.quiet.length === 0 && v.back.length === 0 && v.why.length === 0)) return null;
  return (
    <section className="goal" aria-label="Gone quiet">
      <h2 className="goal-title follow-name">Gone quiet</h2>
      {v.quiet.length === 0 ? <p className="goal-words">Everybody XO can watch is coming as usual, or you have said why not.</p> : null}
      {v.quiet.length > 0 ? (
        <ul className="goal-holds">
          {v.quiet.map((q) => (
            <One key={`${q.companyId}-${q.ledgerId}`} {...props} of={q} onSaid={setNow} />
          ))}
        </ul>
      ) : null}
      {v.back.map((b) => (
        <p key={`${b.companyId}-${b.ledgerId}`} className="goal-words">
          <strong>{b.company} is back.</strong> Something came on {formatDate(b.last)}. You had written: “{b.said}”
        </p>
      ))}
      {v.why.length > 0 ? (
        <Disclosure summary={v.why.length === 1 ? 'Why one company stopped' : `Why companies stopped, ${formatNumber(v.why.length)} times`}>
          <ul className="goal-holds">
            {v.why.map((w, i) => (
              <li key={`${w.at}-${i}`}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{w.company}</strong>
                    <span className="sides-meta">
                      {SAID[w.why]}, {formatDate(w.at)}
                    </span>
                  </p>
                  <p>{w.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      <p className="sides-meta">
        XO watches {v.watched === 1 ? '1 company' : `${formatNumber(v.watched)} companies`} whose work comes with a rhythm
        {v.irregular + v.tooFew > 0
          ? `. ${v.irregular + v.tooFew === 1 ? '1 other comes' : `${formatNumber(v.irregular + v.tooFew)} others come`} too seldom or too irregularly to say`
          : ''}
        .
      </p>
    </section>
  );
}

function One(props: {
  workspaceId: string;
  canSay: boolean;
  of: QuietRowView;
  onCompany: (c: string) => void;
  onSaid: (v: QuietView) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [saying, setSaying] = useState(false);
  const [why, setWhy] = useState<QuietWhy | undefined>();
  const [text, setText] = useState('');
  const q = props.of;
  const missing = why === undefined ? 'Say what happened.' : text.trim() === '' ? 'Say it in your words.' : undefined;
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{q.company}</strong>
        </p>
        <p className="goal-hold-why">
          {`Something usually comes ${q.every ?? 'often'}, about ${formatMoney(q.each, q.currency)} each time. Nothing has since ${formatDate(q.last)}, when ${q.missed === 1 ? 'one' : formatNumber(q.missed)} would usually have come.`}
          {q.lastYearToo ? ' It was the same at this time last year.' : ''}
        </p>
        {saying ? (
          <form
            className="due-form"
            aria-label={`What happened with ${q.company}?`}
            onSubmit={(e) => {
              e.preventDefault();
              if (missing !== undefined) return;
              void run(async () => {
                setProblem(undefined);
                const r = await client.sayWhyQuiet(props.workspaceId, q.companyId, { ledgerId: q.ledgerId, why: why!, text: text.trim() });
                if (!r.ok) return setProblem(r.problem);
                props.onSaid(r.value);
              });
            }}
          >
            <RadioGroup legend="What happened?" value={why} onChange={setWhy} options={WHYS} />
            <Field label="In your words" hint="Over the years this is why companies leave. Write what they told you.">
              <TextField value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
            </Field>
            {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
            <div className="goal-acts">
              <Button type="submit" variant="primary" loading={busy} disabledReason={missing}>
                Save
              </Button>
              <Button variant="quiet" onClick={() => setSaying(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </div>
      {!saying ? (
        <div className="goal-acts">
          <Button variant="secondary" size="sm" onClick={() => props.onCompany(q.company)}>
            Before you ring them<span className="visually-hidden">: {q.company}</span>
          </Button>
          {props.canSay ? (
            <Button variant="quiet" size="sm" onClick={() => setSaying(true)}>
              I know why<span className="visually-hidden">: {q.company}</span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
