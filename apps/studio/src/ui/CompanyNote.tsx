import { useContext, useState } from 'react';
import { formatDate } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { CalledView, NoteView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { CompanyLink, OpenCompany } from './open-company';
import { Button, Field, TextArea } from './kit';
import { loadedValue, ProblemNotice, useLoad } from './primitives';
import { useSession } from './session';

/** ADR 0110 — a person as the reader may see them: a colleague's name is shown only to who manages the workspace. */
export const calledInWords = (p: CalledView | null): string =>
  p === null ? 'XO' : p.me ? 'you' : (p.name ?? (p.here ? 'a colleague' : 'somebody who has left'));

export function NoteText(props: { note: NoteView }) {
  const n = props.note;
  return (
    <div className="know-note">
      <p>{n.text}</p>
      <p className="sides-meta">
        Written by {calledInWords(n.by)} on {formatDate(n.at)}
      </p>
    </div>
  );
}

/** Writing the note for whoever comes next. The old one is where it starts, and is kept. */
export function NoteForm(props: {
  workspaceId: string;
  about: { readonly subjectId: string } | { readonly company: string };
  label: string;
  was?: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [text, setText] = useState(props.was ?? '');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  return (
    <form
      className="know-form"
      aria-label={`A note about ${props.label}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() === '') return;
        void run(async () => {
          setProblem(undefined);
          const r = await client.leaveNote(props.workspaceId, props.about, text.trim());
          if (!r.ok) return setProblem(r.problem);
          props.onDone();
        });
      }}
    >
      <Field
        label="What should the next person know?"
        hint="Whom to ring, what they always ask for, what went wrong before. Leave out anything about a person that the work does not need."
      >
        <TextArea rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={text.trim() === '' ? 'Write something first.' : undefined}>
          Keep the note
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** What people here know about one company, where somebody is dealing with it. Nothing shows when there is nothing to say. */
export function CompanyNote(props: { workspaceId: string; company: string; canWrite: boolean }) {
  const { client } = useSession();
  const got = useLoad(() => client.companyNote(props.workspaceId, props.company), [client, props.workspaceId, props.company]);
  const [writing, setWriting] = useState(false);
  const canOpen = useContext(OpenCompany) !== undefined;
  const v = loadedValue(got.state);
  // a note is a help here, never a reason to stop: when it cannot be read the page works without it
  if (v === undefined) return null;
  if (writing)
    return (
      <NoteForm
        workspaceId={props.workspaceId}
        about={{ company: props.company }}
        label={props.company}
        {...(v.note !== null ? { was: v.note.text } : {})}
        onClose={() => setWriting(false)}
        onDone={() => {
          setWriting(false);
          got.reload();
        }}
      />
    );
  if (v.note === null && !(v.onMe && props.canWrite))
    return canOpen ? (
      <div className="know-aside">
        <CompanyLink company={props.company} />
      </div>
    ) : null;
  return (
    <div className="know-aside">
      {v.note !== null ? (
        <NoteText note={v.note} />
      ) : (
        <p className="goal-from">Only you have dealt with {props.company} in the last year, and nothing is written down.</p>
      )}
      {props.canWrite ? (
        <Button variant="quiet" size="sm" onClick={() => setWriting(true)}>
          {v.note !== null ? 'Change the note' : 'Leave a note'}
        </Button>
      ) : null}
      <CompanyLink company={props.company} />
    </div>
  );
}
