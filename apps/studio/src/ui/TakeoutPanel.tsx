import { useState } from 'react';
import { downloadText } from '../domain/download';
import { formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import { useGuardedAction } from './actions';
import { Button } from './kit';
import { loadedValue, ProblemNotice, useLoad } from './primitives';
import { useSession } from './session';

/** ADR 0108 — everything the workspace settled, as one file that opens and still decides without XO. */
export function TakeoutPanel(props: { workspaceId: string }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const inside = useLoad(() => client.takeoutInside(props.workspaceId), [client, props.workspaceId]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [saved, setSaved] = useState(false);
  const v = loadedValue(inside.state);
  const empty = v !== undefined && v.answers === 0 && v.rules === 0 && v.tables.length === 0;
  const many = (n: number, one: string, more: string) => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${formatNumber(n)} ${more}`]);
  const parts =
    v === undefined
      ? []
      : [
          ...many(v.answers, 'settled answer', 'settled answers'),
          ...many(v.rules, 'rule', 'rules'),
          ...many(v.tables.length, 'list you can save as a spreadsheet', 'lists you can save as spreadsheets'),
        ];
  const contents = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.join('');
  return (
    <section className="goals" aria-labelledby="takeout-h">
      <div>
        <h2 id="takeout-h" className="goal-title">
          Leave with everything
        </h2>
        <p className="goals-lede">
          One file with what your business has settled here. It opens in any browser and still answers those questions, with no XO, no AI
          and no internet.
        </p>
      </div>
      {inside.state.phase === 'error' ? <ProblemNotice problem={inside.state.problem} onRetry={inside.reload} /> : null}
      {v !== undefined ? (
        empty ? (
          <p className="goal-words">Nothing has been settled here yet, so there is nothing to take.</p>
        ) : (
          <>
            <p className="goal-words">It holds {contents}. No password, connection or document is in it.</p>
            {v.tables.length > 0 ? (
              <details>
                <summary>What the lists are</summary>
                <ul>
                  {v.tables.map((t) => (
                    <li key={t.name}>
                      {t.name}, {t.rows === 1 ? '1 row' : `${formatNumber(t.rows)} rows`}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <div className="goal-acts">
              <Button
                variant="secondary"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    setProblem(undefined);
                    const r = await client.takeout(props.workspaceId);
                    if (!r.ok) return setProblem(r.problem);
                    downloadText(r.value.name, r.value.html, 'text/html');
                    setSaved(true);
                  })
                }
              >
                Save the file
              </Button>
            </div>
            {saved ? (
              <p role="status">Saved. It has your business’s records in it, so keep it where only the right people can open it.</p>
            ) : null}
          </>
        )
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
