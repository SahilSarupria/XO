import { useState } from 'react';
import { dutyInWords } from '../domain/duty-words';
import type { ApiProblem } from '../platform/client';
import type { AdvisersView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, StatusPill } from './kit';
import { ProblemNotice } from './primitives';
import { useSession } from './session';

const TRIAL = {
  holds: { status: 'done', label: 'Holds here' },
  does_not_hold: { status: 'failed', label: 'Wrong here' },
  not_tried: { status: 'draft', label: 'Not tried yet' },
} as const;

/** ADR 0113, 0114 — what a firm suggests to this business. Nothing changes here until somebody takes it. */
export function Offers(props: { workspaceId: string; canAnswer: boolean; book: AdvisersView; onChanged: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  if (props.book.offers.length === 0) return null;
  const answer = (linkId: string, itemId: string, act: 'take' | 'leave') =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.answerOffer(props.workspaceId, linkId, itemId, act);
      if (!r.ok) return setProblem(r.problem);
      props.onChanged();
    });
  const firms = [...new Set(props.book.offers.map((o) => o.firm))];
  return (
    <>
      {firms.map((firm) => (
        <section key={firm} className="goal" aria-label={`Suggested by ${firm}`}>
          <h2 className="goal-title follow-name">{firm} suggests</h2>
          <ul className="goal-holds">
            {props.book.offers
              .filter((o) => o.firm === firm)
              .map((o) => (
                <li key={o.itemId}>
                  <div className="goal-hold-text">
                    <p className="goal-hold-what">
                      <strong>{o.kind === 'duty' ? o.duty.title : o.inWords}</strong>
                      {o.changed ? <StatusPill status="attention" label="Changed" /> : null}
                      {o.trial !== null ? <StatusPill {...TRIAL[o.trial.verdict]} /> : null}
                    </p>
                    <p className="goal-hold-why">
                      {o.kind === 'duty'
                        ? `A due date. ${dutyInWords(o.duty)}.`
                        : `A rule for “${o.question}”. Tried on your own answers: ${o.trial?.inWords ?? 'not yet'}.`}
                    </p>
                  </div>
                  {props.canAnswer ? (
                    <div className="goal-acts">
                      {o.trial?.verdict !== 'does_not_hold' ? (
                        <Button variant="secondary" size="sm" loading={busy} onClick={() => answer(o.linkId, o.itemId, 'take')}>
                          {o.kind === 'lesson' ? 'Use it' : o.changed ? 'Take the change' : 'Take it'}
                        </Button>
                      ) : null}
                      <Button variant="quiet" size="sm" onClick={() => answer(o.linkId, o.itemId, 'leave')}>
                        {o.changed ? 'Keep mine' : 'Leave it'}
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
          </ul>
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        </section>
      ))}
    </>
  );
}
