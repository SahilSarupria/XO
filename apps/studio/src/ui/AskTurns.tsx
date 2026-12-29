import { useState } from 'react';
import type { AskAnswer } from '../platform/wire-ask';
import { Banner, Button, Card, EvidenceQuote } from './kit';
import type { AskedTurn } from './useChat';
import { Compose } from './ExtensionsPanel';
import '../styles/attachments.css';
import { Everything, MeanCard, PlugCard, WaitingCards, type SeeActions } from './pictures/AskCards';
import { FirstLook } from './pictures/Board';
import { ShowCard } from './pictures/ShowCard';
import { PageById, PageCard } from './drafts/PageCard';
import { LineById, LineCard } from './whole/LineCard';
import { GatherCard } from './gather/GatherCard';
import { PeopleById, PeopleCard } from './gather/PeopleCard';
import { Typed } from './Typed';
import { PlacingById, PlacingCard } from './placing/PlacingCard';
import { RoadById, RoadCard } from './roads/RoadCard';
import { ChoiceById, ChoiceCard } from './choices/ChoiceCard';
import { MeetingById, MeetingCard } from './meetings/MeetingCard';
import { RoutineById, RoutineCard } from './routines/RoutineCard';
import { PrintById, PrintCard, PrintsCard } from './prints/PrintCard';
import { PileById, PileCard, PilesCard } from './voices/PileCard';
import { TrackById, TrackCard } from './tracks/TrackCard';
import { SumById, SumCard } from './sums/SumCard';
import { PlanCard } from './whole/PlanCard';
import { JobById, JobCard } from './lists/JobCard';
import { PaperCard, PapersById } from './papers/PaperCard';
import { DidCard, GoingCard } from './ways/Going';
import { WaysCard } from './ways/WaysCard';

/** What the person can do from an answer card. The Ask route starts nothing: every action here opens a normal screen. */
export interface AskActions {
  /** Go to a place, a workflow or a run (a "navigate" answer, or the workflow of a prepared start). */
  readonly onGo: (target: { place: string; workflowId?: string; runId?: string }) => void;
  /** Create the proposed workflow from a goal and a read source. Creating is not starting. */
  readonly onCreateWorkflow: (goal: string, compilationId: string) => Promise<boolean>;
  /** Set up new ongoing work from a goal, right in the card: the workspace, and whether this person may approve a design. */
  /** ADR 0131, 0132: pictures, what waits and what XO can do, right in the conversation. */
  readonly see?: SeeActions;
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
            <Typed text={t.question} />
          </div>
          <div className="chat-msg chat-xo ask-xo">
            <span className="chat-avatar" aria-hidden="true">
              XO
            </span>
            <div className="chat-body ask-body">
              <AnswerCard
                asked={t.question}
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

export function AnswerCard(props: {
  answer: Exclude<AskAnswer, { kind: 'answer' }>;
  actions: AskActions;
  /** The words it answers, where they are at hand. */
  asked?: string | undefined;
  onChoose?: (text: string) => void;
}) {
  const a = props.answer;
  const [refused, setRefused] = useState(false);
  const see = props.actions.see;
  switch (a.kind) {
    case 'show':
      return see === undefined ? (
        <p>{a.picture.says ?? a.picture.title}</p>
      ) : (
        <ShowCard
          workspaceId={see.workspaceId}
          drawn={a}
          ours={a.ours}
          byModel={a.byModel}
          onLook={see.look}
          tell={a.tell}
          see={see}
          asked={props.asked}
        />
      );
    case 'ways':
      return see === undefined ? <p>{a.asked}</p> : <WaysCard ways={a} see={see} />;
    case 'draft':
      return see === undefined ? (
        <p>{a.title}</p>
      ) : a.draft !== undefined ? (
        <PageCard draft={a.draft} see={see} {...(a.tell !== undefined ? { tell: a.tell } : {})} />
      ) : (
        <PageById draftId={a.draftId} title={a.title} see={see} tell={a.tell} />
      );
    case 'job':
      return see === undefined ? (
        <p>{a.title}</p>
      ) : a.job !== undefined ? (
        <JobCard job={a.job} see={see} />
      ) : (
        <JobById jobId={a.jobId} title={a.title} see={see} />
      );
    case 'papers':
      return see === undefined ? (
        <p>{a.name}</p>
      ) : a.table !== undefined ? (
        <PaperCard table={a.table} see={see} />
      ) : (
        <PapersById tableId={a.tableId} name={a.name} see={see} />
      );
    case 'road': {
      const { kind: _k, roadId, name, road, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : road !== undefined ? (
        <RoadCard road={road} see={see} {...said} />
      ) : (
        <RoadById roadId={roadId} name={name} see={see} {...said} />
      );
    }
    case 'meeting': {
      const { kind: _k, meetingId, name, meeting, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : meeting !== undefined ? (
        <MeetingCard meeting={meeting} see={see} {...said} />
      ) : (
        <MeetingById meetingId={meetingId} name={name} see={see} {...said} />
      );
    }
    case 'print': {
      const { kind: _k, printId, name, print, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : print !== undefined ? (
        <PrintCard print={print} see={see} {...said} />
      ) : (
        <PrintById printId={printId} name={name} see={see} {...said} />
      );
    }
    case 'voices': {
      const { kind: _k, pileId, name, pile, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : pile !== undefined ? (
        <PileCard pile={pile} see={see} {...said} />
      ) : (
        <PileById pileId={pileId} name={name} see={see} {...said} />
      );
    }
    case 'piles':
      return see === undefined ? <p>{a.lines.map((x) => x.name).join(', ')}</p> : <PilesCard lines={a.lines} see={see} />;
    case 'prints':
      return see === undefined ? <p>{a.lines.map((x) => x.name).join(', ')}</p> : <PrintsCard lines={a.lines} see={see} />;
    case 'track': {
      const { kind: _k, trackId, name, track, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : track !== undefined ? (
        <TrackCard track={track} see={see} {...said} />
      ) : (
        <TrackById trackId={trackId} name={name} see={see} {...said} />
      );
    }
    case 'routine': {
      const { kind: _k, routineId, name, routine, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : routine !== undefined ? (
        <RoutineCard routine={routine} see={see} {...said} />
      ) : (
        <RoutineById routineId={routineId} name={name} see={see} {...said} />
      );
    }
    case 'sum': {
      const { kind: _k, sumId, name, sum, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : sum !== undefined ? (
        <SumCard sum={sum} see={see} {...said} />
      ) : (
        <SumById sumId={sumId} name={name} see={see} {...said} />
      );
    }
    case 'choice': {
      const { kind: _k, choiceId, name, choice, ...said } = a;
      return see === undefined ? (
        <p>{name}</p>
      ) : choice !== undefined ? (
        <ChoiceCard choice={choice} see={see} {...said} />
      ) : (
        <ChoiceById choiceId={choiceId} name={name} see={see} {...said} />
      );
    }
    case 'placing':
      return see === undefined ? (
        <p>{a.name}</p>
      ) : a.placing !== undefined ? (
        <PlacingCard
          placing={a.placing}
          see={see}
          {...(a.said !== undefined ? { said: a.said } : {})}
          {...(a.quiet === true ? { quiet: true as const } : {})}
          {...(a.place !== undefined ? { place: a.place } : {})}
          {...(a.who !== undefined ? { who: a.who } : {})}
          {...(a.open !== undefined ? { open: a.open } : {})}
        />
      ) : (
        <PlacingById
          placingId={a.placingId}
          name={a.name}
          see={see}
          {...(a.said !== undefined ? { said: a.said } : {})}
          {...(a.quiet === true ? { quiet: true as const } : {})}
          {...(a.place !== undefined ? { place: a.place } : {})}
          {...(a.who !== undefined ? { who: a.who } : {})}
          {...(a.open !== undefined ? { open: a.open } : {})}
        />
      );
    case 'gather':
      return see === undefined ? <p>{a.plan.name}</p> : <GatherCard gather={a} see={see} />;
    case 'gathering':
      return see === undefined ? (
        <p>{a.name}</p>
      ) : a.gathering !== undefined ? (
        <PeopleCard gathering={a.gathering} see={see} />
      ) : (
        <PeopleById gatherId={a.gatherId} name={a.name} see={see} />
      );
    case 'whole':
      return see === undefined ? <p>{a.name}</p> : <PlanCard whole={a} see={see} />;
    case 'whole_job':
      return see === undefined ? (
        <p>{a.name}</p>
      ) : a.job !== undefined ? (
        <LineCard job={a.job} see={see} again={a.again} />
      ) : (
        <LineById jobId={a.jobId} name={a.name} again={a.again} see={see} />
      );
    case 'going':
      return see === undefined ? <p>Open Workflows to see what is going on.</p> : <GoingCard see={see} />;
    case 'did':
      return see === undefined ? <p>XO finished {a.done.total} pieces of work.</p> : <DidCard done={a.done} see={see} />;
    case 'mean':
      return see === undefined ? <p>{a.question}</p> : <MeanCard answer={a} see={see} />;
    case 'waiting':
      return see === undefined ? <p>Open Approvals to see what needs you.</p> : <WaitingCards answer={a} see={see} />;
    case 'menu':
      return see === undefined ? null : <Everything onOpen={see.open} onAsk={(t) => see.ask(t)} onFill={see.fill} />;
    case 'plug':
      return see === undefined ? <p>Open Sources, Apps to plug in {a.host}.</p> : <PlugCard host={a.host} see={see} />;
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
          {see !== undefined && /still draws your numbers/.test(a.whatWouldHelp) ? (
            <FirstLook workspaceId={see.workspaceId} most={3} onPick={(title, view) => see.ask(title, { view })} />
          ) : null}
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
