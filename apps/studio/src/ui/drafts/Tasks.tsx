/** ADR 0138 — scheduled tasks of another assistant, tried on what is here. One tap turns one on; nothing runs before that. */
import { useState } from 'react';
import type { TaskFound } from '../../arrivals/tasks';
import type { ApiProblem } from '../../platform/client';
import type { TaskWire } from '../../platform/wire-pages';
import { useQueryCache, wsKey } from '../../platform/query';
import { Icon, type IconName } from '../icons';
import { ProblemNotice } from '../primitives';
import { useSession } from '../session';
import '../../styles/ways.css';
import '../../styles/drafts.css';

const OF: Readonly<Record<TaskWire['is'], IconName>> = { page: 'pen', figure: 'chart', work: 'work', nothing: 'minus' };
const BECOMES: Readonly<Record<TaskWire['is'], string>> = {
  page: 'A page, written for you',
  figure: 'A picture of your numbers',
  work: 'Work on a list, with your approval',
  nothing: 'Stays there',
};

export function Tasks(props: { workspaceId: string; tasks: readonly TaskFound[]; from: string; onGoal: (words: string) => void }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const [got, setGot] = useState<readonly TaskWire[] | undefined>();
  const [on, setOn] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const look = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.tasksHere(
      props.workspaceId,
      props.tasks.slice(0, 40).map(({ id: _id, ...t }) => t),
    );
    setBusy(false);
    if (r.ok) setGot(r.value);
    else setProblem(r.problem);
  };
  const turn = async (which: readonly number[]) => {
    setBusy(true);
    setProblem(undefined);
    for (const i of which) {
      const t = got![i]!;
      if (t.on === undefined || on.has(i)) continue;
      const r = await client.keepWatch(props.workspaceId, t.on, { name: t.name });
      if (!r.ok) {
        setProblem(r.problem);
        break;
      }
      setOn((s) => new Set([...s, i]));
    }
    cache?.invalidate(wsKey(props.workspaceId, 'watches'));
    setBusy(false);
  };
  const can = (got ?? []).flatMap((t, i) => (t.on !== undefined && !on.has(i) ? [i] : []));
  return (
    <section className="dr-tasks" aria-label="Scheduled tasks">
      <header>
        <h2>{props.tasks.length === 1 ? 'One scheduled task' : `${props.tasks.length} scheduled tasks`}</h2>
        {got === undefined ? (
          <button type="button" data-main="true" disabled={busy} onClick={() => void look()}>
            {busy ? 'Trying them' : 'Try them here'}
          </button>
        ) : can.length > 1 ? (
          <button type="button" data-main="true" disabled={busy} onClick={() => void turn(can)}>
            Turn on all {can.length}
          </button>
        ) : null}
      </header>
      {got === undefined ? (
        <p className="wy-soft">Their words are sent to your XO, to see what each becomes. Nothing is switched on.</p>
      ) : null}
      <ul>
        {props.tasks.slice(0, 40).map((t, i) => {
          const b = got?.[i];
          return (
            <li key={t.id} data-is={b?.is ?? 'asked'} data-on={on.has(i)}>
              <span className="dr-task-icon">
                <Icon name={on.has(i) ? 'check' : b === undefined ? 'clock' : OF[b.is]} size={18} />
              </span>
              <div>
                <b>{t.name}</b>
                {b === undefined ? (
                  <small>{t.when ?? t.cron}</small>
                ) : (
                  <>
                    <small>
                      {b.when !== undefined && b.is !== 'nothing'
                        ? `${b.when.replace(/\s*\([^)]*\)$/, '').replace(/^./, (c) => c.toUpperCase())} · `
                        : ''}
                      {BECOMES[b.is]}
                    </small>
                    {b.line !== undefined ? <p>{b.line}</p> : null}
                    {b.whenWhy !== undefined && b.is !== 'nothing' ? (
                      <p data-soft="true">{b.whenWhy.replace(/^./, (c) => c.toUpperCase())}.</p>
                    ) : null}
                    {b.without !== undefined ? (
                      <p data-soft="true">
                        {b.is === 'nothing' ? '' : 'Left out: '}
                        {b.is === 'nothing' ? b.without.replace(/^./, (c) => c.toUpperCase()) : b.without}.
                      </p>
                    ) : null}
                  </>
                )}
              </div>
              {b === undefined || b.is === 'nothing' ? null : on.has(i) ? (
                <em>On</em>
              ) : b.on !== undefined ? (
                <button type="button" disabled={busy} aria-label={`Turn on ${t.name}`} onClick={() => void turn([i])}>
                  Turn on
                </button>
              ) : b.ask !== undefined ? (
                <button type="button" aria-label={`Set up ${t.name}`} onClick={() => props.onGoal(b.ask!)}>
                  Set up
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {on.size > 0 ? (
        <p className="wy-soft">You see each one on Home when it is due. Switch it off in {props.from} so that it is not done twice.</p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
