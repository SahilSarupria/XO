import { useState } from 'react';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { PastAnswerView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, Checkbox } from './kit';
import { loadedValue, ProblemNotice, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0107 — the past, held against what was settled since: answers of earlier runs that were wrong in the way a person has put
 * right, to correct in one step or to leave. Shows nothing until there is something to hold them against.
 */
const FIRST = 8;
export function LookBack(props: {
  workspaceId: string;
  canDecide: boolean;
  /** Changes when something was settled: read it again. */ asOf: string;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const look = useLoad(() => client.lookBack(props.workspaceId), [client, props.workspaceId, props.asOf]);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const [note, setNote] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const v = loadedValue(look.state);
  if (look.state.phase === 'error') return <ProblemNotice problem={look.state.problem} onRetry={look.reload} />;
  if (v === undefined || (v.total === 0 && note === undefined && v.answers === 0)) return null;
  const chosen = v.found.filter((f) => !left.has(f.caseId));
  const act = (what: 'right' | 'leave', ids: readonly string[], said: string) =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.settlePast(props.workspaceId, { [what]: ids });
      if (!r.ok) return setProblem(r.problem);
      setNote(said);
      setLeft(new Set());
      look.reload();
    });
  const rows = all ? v.found : v.found.slice(0, FIRST);
  return (
    <section aria-labelledby="back-h">
      <h2 id="back-h" className="goal-title">
        Looking back
      </h2>
      <p className="goals-lede">
        {v.total === 0
          ? `XO held ${formatNumber(v.answers)} past answers against what people have settled${v.since !== null ? `, back to ${formatDate(v.since)}` : ''}. None of them disagrees.`
          : `${v.total === 1 ? '1 past answer disagrees' : `${formatNumber(v.total)} past answers disagree`} with what people settled later, out of ${formatNumber(v.answers)}${v.since !== null ? ` back to ${formatDate(v.since)}` : ''}.`}
      </p>
      {note !== undefined ? <p role="status">{note}</p> : null}
      {v.total > 0 ? (
        <>
          <ul className="goal-holds" aria-label="Past answers that disagree">
            {rows.map((f) => (
              <Past
                key={f.caseId}
                past={f}
                canDecide={props.canDecide}
                on={!left.has(f.caseId)}
                onChange={(on) =>
                  setLeft((x) => {
                    const next = new Set(x);
                    if (on) next.delete(f.caseId);
                    else next.add(f.caseId);
                    return next;
                  })
                }
              />
            ))}
          </ul>
          {!all && v.found.length > FIRST ? (
            <Button variant="quiet" onClick={() => setAll(true)}>
              Show {formatNumber(v.found.length)}
            </Button>
          ) : null}
          {props.canDecide ? (
            <>
              <div className="goal-acts">
                <Button
                  variant="primary"
                  loading={busy}
                  disabledReason={chosen.length === 0 ? 'Choose at least one.' : undefined}
                  onClick={() =>
                    act(
                      'right',
                      chosen.map((f) => f.caseId),
                      `${chosen.length === 1 ? '1 past answer is' : `${formatNumber(chosen.length)} past answers are`} put right in XO’s records.`,
                    )
                  }
                >
                  Put {formatNumber(chosen.length)} right
                </Button>
                {left.size > 0 ? (
                  <Button variant="quiet" onClick={() => act('leave', [...left], 'Left as they are. They will not be shown again.')}>
                    Leave the other {formatNumber(left.size)} as they are
                  </Button>
                ) : null}
              </div>
              <p className="sides-meta">
                This corrects XO’s records. What those runs already sent or changed stays as it is, so follow up the ones that matter.
              </p>
            </>
          ) : null}
        </>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function Past(props: { past: PastAnswerView; canDecide: boolean; on: boolean; onChange: (on: boolean) => void }) {
  const f = props.past;
  const row = f.fields
    .filter(([, x]) => x !== '')
    .slice(0, 4)
    .map(([k, x]) => `${k}: ${x}`)
    .join(' · ');
  const said = (
    <span>
      Was <s>{f.then}</s>, now <strong>{f.now}</strong>
    </span>
  );
  return (
    <li>
      <div className="goal-hold-text">
        {props.canDecide ? (
          <Checkbox label={said} checked={props.on} onChange={props.onChange} />
        ) : (
          <p className="goal-hold-what">{said}</p>
        )}
        <p className="goal-hold-why">{row}</p>
        <p className="sides-meta">
          {f.workflow}, {formatDate(f.at)}
          {f.approvedWithRun ? ', approved with its run' : ''}: {f.why}
        </p>
      </div>
    </li>
  );
}
