/**
 * Every way to set up a workflow, in one place: say what should be reconciled and followed up (XO designs and tests it on your
 * documents), describe an approval or a procedure (XO designs its steps), start from a template, or let XO find the steps in a
 * document you already have. Whichever way, nothing runs until a person approves it.
 */
import { useState } from 'react';
import { Compose } from './ComposeDesigns';
import { Templates } from './ExtensionsPanel';
import { Icon } from './icons';
import { Sheet } from './kit';
import { StepsAndApprovals } from './StepsAndApprovals';

type Way = 'reconcile' | 'procedure' | 'template';

const WAYS: readonly { id: Way | 'document'; title: string; example: string; icon: 'split' | 'user' | 'library' | 'file' }[] = [
  {
    id: 'reconcile',
    title: 'Reconcile and follow up',
    example: 'Match what came in against what you expect, hold what differs, chase what is missing.',
    icon: 'split',
  },
  {
    id: 'procedure',
    title: 'An approval or a procedure',
    example: 'Steps people take, who approves what, and the messages sent between them.',
    icon: 'user',
  },
  { id: 'template', title: 'From a template', example: 'A design that already works, here or elsewhere.', icon: 'library' },
  { id: 'document', title: 'From a document you have', example: 'XO reads a procedure or checklist and finds its steps.', icon: 'file' },
];

export function NewWorkflowSheet(props: {
  open: boolean;
  workspaceId: string;
  canManage: boolean;
  onClose: () => void;
  /** A workflow was set up: its id when it has a page of its own. */
  onMade: (extensionId?: string) => void;
  goToDocuments: () => void;
  /** ADR 0122: said already, on another page. The person goes on writing it here. */
  goal?: string;
}) {
  const [way, setWay] = useState<Way | undefined>(props.goal !== undefined ? 'reconcile' : undefined);
  const close = () => {
    setWay(undefined);
    props.onClose();
  };
  return (
    <Sheet
      open={props.open}
      title="New workflow"
      description="Say what you want done. XO designs it and tries it on your documents; nothing runs until it is approved."
      onClose={close}
    >
      {props.goal === undefined ? (
        <div className="nw-ways" role="group" aria-label="How to set it up">
          {WAYS.map((w) => (
            <button
              key={w.id}
              type="button"
              className="nw-way"
              aria-pressed={way === w.id}
              onClick={() => {
                if (w.id === 'document') {
                  close();
                  props.goToDocuments();
                } else setWay(w.id);
              }}
            >
              <span className="nw-way-icon" aria-hidden="true">
                <Icon name={w.icon} size={20} />
              </span>
              <span className="nw-way-text">
                <strong>{w.title}</strong>
                <span>{w.example}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {way === 'reconcile' ? (
        <div className="nw-form">
          <Compose
            workspaceId={props.workspaceId}
            canManage={props.canManage}
            {...(props.goal !== undefined ? { initialGoal: props.goal } : {})}
            onInstalled={(id) => {
              close();
              props.onMade(id);
            }}
          />
        </div>
      ) : null}
      {way === 'procedure' ? (
        <div className="nw-form">
          <StepsAndApprovals
            workspaceId={props.workspaceId}
            canManage={props.canManage}
            list={false}
            onInstalled={() => {
              close();
              props.onMade();
            }}
          />
        </div>
      ) : null}
      {way === 'template' ? (
        <div className="nw-form">
          <Templates
            expanded
            workspaceId={props.workspaceId}
            onMade={(id) => {
              close();
              props.onMade(id);
            }}
          />
        </div>
      ) : null}
    </Sheet>
  );
}
