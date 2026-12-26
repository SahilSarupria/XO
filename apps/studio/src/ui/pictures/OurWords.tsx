import { useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQuery, wsKey } from '../../platform/query';
import { Icon } from '../icons';
import { loadedValue, ProblemNotice } from '../primitives';
import { useSession } from '../session';
import '../../styles/pictures.css';

/** ADR 0131 — what people here call things, and which column or rows that is. Learned in the chat, one tap at a time. */
export function OurWords(props: { workspaceId: string; canWrite: boolean }) {
  const { client } = useSession();
  const q = useQuery(wsKey(props.workspaceId, 'our-words'), () => client.ourWords(props.workspaceId));
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const words = loadedValue(q.state) ?? [];
  if (words.length === 0) return null;
  return (
    <section className="goal" aria-label="What our words mean">
      <h2 className="goal-title follow-name">What our words mean</h2>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <ul className="our-words">
        {words.map((w) => (
          <li key={w.wordId}>
            <b>{w.word === '' ? 'how much' : w.word}</b>
            <Icon name="back" size={14} />
            <span>{w.as}</span>
            <small>{w.source}</small>
            {props.canWrite ? (
              <button
                type="button"
                aria-label={`Take back what “${w.word === '' ? 'how much' : w.word}” means`}
                onClick={() =>
                  void client.endOurWord(props.workspaceId, w.wordId).then((r) => {
                    if (r.ok) q.reload();
                    else setProblem(r.problem);
                  })
                }
              >
                <Icon name="x" size={14} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
