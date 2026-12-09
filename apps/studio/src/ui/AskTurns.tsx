import { useState } from 'react';
import type { AskAnswer } from '../platform/wire-ask';
import { Banner, Button, Card, EvidenceQuote } from './kit';
import type { AskedTurn } from './useChat';
import { Compose } from './ExtensionsPanel';
import '../styles/attachments.css';

/** What the person can do from an answer card. The Ask route starts nothing: every action here opens a normal screen. */
export interface AskActions {
  /** Go to a place, a workflow or a run (a "navigate" answer, or the workflow of a prepared start). */
  readonly onGo: (target: { place: string; workflowId?: string; runId?: string }) => void;
  /** Create the proposed workflow from a goal and a read source. Creating is not starting. */
  readonly onCreateWorkflow: (goal: string, compilationId: string) => Promise<boolean>;
  /** Set up new ongoing work from a goal, right in the card: the workspace, and whether this person may approve a design. */
  readonly compose?: { readonly workspaceId: string; readonly canManage: boolean; readonly onInstalled: (extensionId: string) => void };
}

/**
 * S1-3b — the answers of the Ask box that are not a chat reply, as cards under the conversation. Each says what happened, then
 * what to do; none claims more than the platform returned.
 */
export function AskTurns(props: {
  turns: readonly AskedTurn[];
  actions: AskActions;
  onDismiss: (id: string) => void;
  /** ADR 0087: send one of the choices a clarify answer offered, as if the person had typed it. */
  onChoose?: (text: string) => void;
}) {
  if (props.turns.length === 0) return null;
  return (
    <ol className="ask-turns" aria-label="Answers from the Ask box">
      {props.turns.map((t) => (
        <li key={t.id} className="ask-turn">
          <div className="chat-msg chat-you ask-you">
            <span className="visually-hidden">You asked: </span>
            <p>{t.question}</p>
          </div>
          <div className="chat-msg chat-xo ask-xo">
            <span className="chat-avatar" aria-hidden="true">
              XO
            </span>
            <div className="chat-body ask-body">
              <AnswerCard
                answer={t.answer}
                actions={props.actions}
                {...(props.onChoose !== undefined
                  ? {
                      onChoose: (text: string) => {
                        props.onDismiss(t.id);
                        props.onChoose?.(text);
                      },
                    }
                  : {})}
              />
              <button type="button" className="ask-dismiss" onClick={() => props.onDismiss(t.id)}>
                Dismiss
              </button>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function AnswerCard(props: { answer: Exclude<AskAnswer, { kind: 'answer' }>; actions: AskActions; onChoose?: (text: string) => void }) {
  const a = props.answer;
  const [refused, setRefused] = useState(false);
  switch (a.kind) {
    case 'clarify':
      return (
        <div className="ask-clarify">
          <p>{a.question}</p>
          <ul className="ask-choices" aria-label="Choose one, or type your own answer">
            {a.choices.map((c) => (
              <li key={c}>
                <button type="button" disabled={props.onChoose === undefined} onClick={() => props.onChoose?.(c)}>
                  {c}
                </button>
              </li>
            ))}
          </ul>
        </div>
      );
    case 'compose':
      return (
        <div className="ask-compose">
          <p className="ask-say">
            Here is how XO could set that up. Pick a design and it starts on your documents; nothing is sent without your approval.
          </p>
          {props.actions.compose !== undefined ? (
            <Compose
              workspaceId={props.actions.compose.workspaceId}
              canManage={props.actions.compose.canManage}
              initialGoal={a.goal}
              autoFind
              onInstalled={props.actions.compose.onInstalled}
            />
          ) : (
            <p>Open Workflows to set this up.</p>
          )}
        </div>
      );
    case 'cannot':
      return (
        <div className="ask-cannot">
          <p className="ask-say">{a.reason}</p>
          {a.whatWouldHelp !== '' ? <p className="ask-help">{a.whatWouldHelp}</p> : null}
        </div>
      );
    case 'navigate':
      return (
        <Card
          title={a.label}
          actions={
            <Button
              variant="primary"
              onClick={() =>
                props.actions.onGo({
                  place: a.place,
                  ...(a.workflowId ? { workflowId: a.workflowId } : {}),
                  ...(a.runId ? { runId: a.runId } : {}),
                })
              }
            >
              Open {a.label}
            </Button>
          }
        >
          <p>This opens a screen. Nothing changes.</p>
        </Card>
      );
    case 'analyse':
      return (
        <Card
          title={a.fileName}
          actions={
            a.canUseAsSource ? (
              <Button variant="primary" onClick={() => props.actions.onGo({ place: 'sources' })}>
                Use it as a source
              </Button>
            ) : undefined
          }
        >
          <p>{a.summary}</p>
          {a.found.documentKinds
            .slice(0, 1)
            .flatMap((k) =>
              k.evidence.slice(0, 2).map((e, i) => <EvidenceQuote key={`${k.kind}-${i}`} quote={e.matched} source={a.fileName} />),
            )}
        </Card>
      );
    case 'start': {
      const w = a.workflow;
      const p = a.proposal;
      return (
        <Card
          title={w !== undefined ? w.name : 'A new workflow'}
          actions={
            w !== undefined ? (
              <Button
                variant={a.ready ? 'primary' : 'secondary'}
                onClick={() => props.actions.onGo({ place: 'work', workflowId: w.workflowId })}
              >
                {a.ready ? 'Open to start' : 'Open the workflow'}
              </Button>
            ) : p !== undefined ? (
              <Button
                variant="primary"
                onClick={() => props.actions.onCreateWorkflow(p.goal, p.compilationId).then((ok) => setRefused(!ok))}
              >
                Create this workflow
              </Button>
            ) : undefined
          }
        >
          <p>{a.summary}</p>
          {a.why !== undefined ? (
            <Banner tone="attention" title="Not ready to start">
              {a.why}
            </Banner>
          ) : null}
          {refused ? (
            <Banner tone="attention" title="XO could not create it from that">
              Nothing was created. Open Work to create it yourself.
            </Banner>
          ) : null}
          {a.ready ? <p>You will see what it will do and approve it before anything is sent.</p> : null}
        </Card>
      );
    }
  }
}
