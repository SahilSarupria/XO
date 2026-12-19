import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem, Result } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type {
  OrganisationAnswer,
  OrganisationView,
  OrgDocumentKindView,
  OrgQuestionView,
  OrgThingView,
  Provenance,
} from '../platform/wire-organisation';
import { useGuardedAction } from './actions';
import { Badge, Button, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0091 — how XO sees the business: the things it keeps, its kinds of documents and whose they are, the words its people use,
 * and what XO could not tell from the documents, asked as questions. An answer becomes approved knowledge in the same act (the
 * person answering is the review), and anything said can be forgotten. Nothing here is a workflow: it is what goals are read
 * through.
 */
export function HowXoSeesYourBusiness(props: { workspaceId: string; role?: WorkspaceRole }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const load = useLoad(() => client.organisation(ws), [client, ws]);
  const [view, setView] = useState<OrganisationView | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const { run, busy } = useGuardedAction();
  const o = view ?? loadedValue(load.state);
  const author = can(props.role, 'author');
  const denied = author ? undefined : whyNot(props.role, 'author', 'telling XO about your organisation');

  const apply = (call: () => Promise<Result<OrganisationView>>, done: string) =>
    void run(async () => {
      setProblem(undefined);
      setNote(undefined);
      const r = await call();
      if (!r.ok) {
        setProblem(r.problem);
        return;
      }
      setView(r.value);
      setNote(done);
    });
  const answer = (a: OrganisationAnswer, done: string) => apply(() => client.answerOrganisation(ws, a), done);

  if (o === undefined)
    return (
      <section className="section" aria-labelledby="org-h">
        <h3 id="org-h">How XO sees your business</h3>
        {load.state.phase === 'error' ? (
          <ProblemNotice problem={load.state.problem} onRetry={load.reload} />
        ) : (
          <Skeleton label="Reading your business" />
        )}
      </section>
    );
  const thingName = (id: string) => o.things.find((t) => t.id === id)?.name ?? 'a list';
  const names = new Map(o.things.map((t) => [t.id, t.name]));
  const unnamed = o.things.filter((t) => t.nameUninformative).length;
  return (
    <section className="section" aria-labelledby="org-h">
      <h3 id="org-h">How XO sees your business</h3>
      <p className="cc-lead" aria-label="What XO sees">
        {o.things.length === 0
          ? 'No lists yet. Add the spreadsheets your business keeps and XO will work out what they hold.'
          : `${o.things.length} ${o.things.length === 1 ? 'list' : 'lists'} of things your business keeps${
              unnamed > 0 ? ` (${unnamed} not yet named)` : ''
            }, and ${o.documentKinds.length} ${o.documentKinds.length === 1 ? 'kind' : 'kinds'} of document; ${o.coverage.filesWithOwner} of ${
              o.coverage.files
            } files are matched to whoever they belong to.`}
      </p>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {note !== undefined ? (
        <p className="notice notice-success" role="status">
          {note}
        </p>
      ) : null}

      {o.questions.length > 0 ? (
        <>
          <h4>What XO could not tell</h4>
          <ul className="ib-rows" aria-label="Questions about your business">
            {o.questions.slice(0, 6).map((q) => (
              <li key={q.id}>
                <Question q={q} view={o} disabled={!author || busy} title={denied} onAnswer={answer} />
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h4>Things your business keeps</h4>
      {o.things.length === 0 ? (
        <p className="muted small">None yet.</p>
      ) : (
        <ul className="cc-items" aria-label="Things your business keeps">
          {o.things.map((t) => (
            <li key={t.id} className="cc-item">
              <Thing t={t} names={names} disabled={!author || busy} title={denied} onAnswer={answer} />
            </li>
          ))}
        </ul>
      )}
      {unnamed > 0 ? (
        <Button
          variant="quiet"
          disabled={!author || busy}
          title={denied}
          onClick={() =>
            void run(async () => {
              setProblem(undefined);
              const r = await client.guessOrganisationNames(ws);
              if (!r.ok) {
                setProblem(r.problem);
                return;
              }
              setView(r.value);
              setNote(
                r.value.named > 0
                  ? `The model suggested names for ${r.value.named} ${r.value.named === 1 ? 'list' : 'lists'} from their column headings. Confirm them below.`
                  : 'The model could not tell what the unnamed lists hold. Name them yourself.',
              );
            })
          }
        >
          Ask the model to suggest names
        </Button>
      ) : null}

      <h4>Kinds of documents</h4>
      {o.documentKinds.length === 0 ? (
        <p className="muted small">None yet.</p>
      ) : (
        <ul className="cc-items" aria-label="Kinds of documents">
          {o.documentKinds.map((k) => (
            <li key={k.id} className="cc-item">
              <Kind k={k} owner={k.belongsTo !== undefined ? thingName(k.belongsTo.thingId) : undefined} />
            </li>
          ))}
        </ul>
      )}

      <h4>What you told XO</h4>
      {o.statements.length === 0 ? (
        <p className="muted small">Nothing yet. Answers and the words of workflows you approve are kept here.</p>
      ) : (
        <ul className="cc-items" aria-label="What you told XO">
          {o.statements.map((s) => (
            <li key={s.claimId} className="cc-item">
              <span className="small">
                {s.text} {s.learned ? <Badge tone="neutral">From an approved workflow</Badge> : null}
              </span>{' '}
              <Button
                variant="quiet"
                disabled={!author || busy}
                title={denied}
                onClick={() =>
                  apply(() => client.forgetOrganisationStatement(ws, s.claimId), 'Forgotten. XO will ask again if it needs to.')
                }
              >
                Forget
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const FROM: Record<Provenance, string> = {
  derived: 'from the documents',
  guessed: 'the model’s guess',
  learned: 'from an approved workflow',
  confirmed: 'confirmed',
};
const words = (s: string) =>
  s
    .split(',')
    .map((w) => w.trim())
    .filter((w) => w !== '');

function Thing(props: {
  t: OrgThingView;
  /** List names by id, for "the same things as …". */
  names: ReadonlyMap<string, string>;
  disabled: boolean;
  title: string | undefined;
  onAnswer: (a: OrganisationAnswer, done: string) => void;
}) {
  const t = props.t;
  const [editing, setEditing] = useState(false);
  const party =
    t.party === 'internal'
      ? 'your own people'
      : t.party === 'external'
        ? 'outside your organisation'
        : t.party === 'mixed'
          ? 'inside and outside'
          : undefined;
  return (
    <div aria-label={`List: ${t.name}`}>
      <strong>{t.nameUninformative ? `${t.name} (not named yet)` : t.name}</strong>{' '}
      <Badge tone={t.nameFrom === 'confirmed' ? 'success' : t.nameFrom === 'guessed' ? 'warning' : 'neutral'}>{FROM[t.nameFrom]}</Badge>
      <p className="muted small">
        {t.records} {t.records === 1 ? 'row' : 'rows'} in {t.files.join(', ')}
        {t.key !== undefined ? `; each told apart by “${t.key}”${t.keyConfirmed === true ? ' (you said)' : ''}` : ''}
        {t.noKey === true ? '; no single column tells them apart (you said)' : ''}
        {t.email !== undefined ? `; reached by “${t.email}”` : ''}
        {party !== undefined ? `; ${party}` : ''}
      </p>
      {t.aliases.length > 0 ? <p className="small">Also called: {t.aliases.map((a) => a.word).join(', ')}</p> : null}
      {(t.sameAs ?? []).length > 0 ? (
        <p className="small">
          The same things as {t.sameAs!.map((id) => `“${props.names.get(id) ?? 'another list'}”`).join(' and ')} (you said).
        </p>
      ) : null}
      {editing ? (
        <NameForm
          label={`What one row of ${t.files[0] ?? t.name} is`}
          initialName={t.nameUninformative ? '' : t.name}
          initialAliases={t.aliases.filter((a) => a.from === 'confirmed').map((a) => a.word)}
          disabled={props.disabled}
          onSave={(name, aliases) => {
            props.onAnswer(
              { about: 'entity-type', entityTypeId: t.id, ...(name !== '' ? { name } : {}), aliases },
              'Saved. XO will read goals with these words.',
            );
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <Button variant="quiet" disabled={props.disabled} title={props.title} onClick={() => setEditing(true)}>
          Name it
        </Button>
      )}
    </div>
  );
}

function Kind(props: { k: OrgDocumentKindView; owner: string | undefined }) {
  const k = props.k;
  return (
    <div aria-label={`Documents: ${k.name}`}>
      <strong>{k.name}</strong>{' '}
      <span className="muted small">
        ({k.files} {k.files === 1 ? 'file' : 'files'})
      </span>
      <p className="muted small">
        {k.toldBy === 'content' ? 'Told apart by what they say, not by their names. ' : ''}
        {k.shared
          ? 'Shared, not anyone’s own.'
          : k.belongsTo !== undefined && props.owner !== undefined
            ? `Each belongs to one of ${props.owner}, found by ${k.belongsTo.columns.map((c) => `“${c}”`).join(' or ')}: ${k.belongsTo.recordsWithFile} of ${k.belongsTo.records} have one (${FROM[k.belongsTo.from]}).`
            : 'Not matched to anyone yet.'}
        {k.examples.length > 0 ? ` For example ${k.examples.join(', ')}.` : ''}
      </p>
      {k.aliases.length > 0 ? <p className="small">Also called: {k.aliases.map((a) => a.word).join(', ')}</p> : null}
    </div>
  );
}

export function Question(props: {
  q: OrgQuestionView;
  view: OrganisationView;
  disabled: boolean;
  title: string | undefined;
  onAnswer: (a: OrganisationAnswer, done: string) => void;
}) {
  const q = props.q;
  const [owner, setOwner] = useState('');
  return (
    <div className="ib-card" aria-label="A question about your business">
      <p className="cc-lead">{q.question}</p>
      <p className="muted small">{q.why}</p>
      {(q.kind === 'name-things' || q.kind === 'confirm-guess') && q.thingId !== undefined ? (
        <NameForm
          label="What one row is"
          initialName={q.kind === 'confirm-guess' ? (q.suggestions[0] ?? '') : ''}
          initialAliases={q.kind === 'confirm-guess' ? q.suggestions.slice(1) : []}
          disabled={props.disabled}
          onSave={(name, aliases) =>
            props.onAnswer(
              { about: 'entity-type', entityTypeId: q.thingId!, ...(name !== '' ? { name } : {}), aliases },
              'Saved. XO will read goals with these words.',
            )
          }
        />
      ) : null}
      {q.kind === 'confirm-owner' && q.documentKindId !== undefined && q.thingId !== undefined ? (
        <div className="cc-actions">
          <Button
            variant="primary"
            disabled={props.disabled}
            title={props.title}
            onClick={() =>
              props.onAnswer({ about: 'document-kind', documentKindId: q.documentKindId!, owner: { entityTypeId: q.thingId! } }, 'Saved.')
            }
          >
            Yes, each one’s own
          </Button>
          <Button
            disabled={props.disabled}
            title={props.title}
            onClick={() => props.onAnswer({ about: 'document-kind', documentKindId: q.documentKindId!, shared: true }, 'Saved.')}
          >
            No, they are shared
          </Button>
        </div>
      ) : null}
      {q.kind === 'no-key' && q.thingId !== undefined ? (
        <div className="cc-actions" role="group" aria-label="The column that tells one row from another">
          {q.suggestions.map((c) => (
            <Button
              key={c}
              variant="primary"
              disabled={props.disabled}
              title={props.title}
              onClick={() =>
                props.onAnswer({ about: 'key', entityTypeId: q.thingId!, column: c }, `Saved. XO tells the rows apart by “${c}”.`)
              }
            >
              “{c}”
            </Button>
          ))}
          <Button
            disabled={props.disabled}
            title={props.title}
            onClick={() =>
              props.onAnswer({ about: 'key', entityTypeId: q.thingId!, column: null }, 'Saved. XO will not ask about this list again.')
            }
          >
            No single column does
          </Button>
        </div>
      ) : null}
      {q.kind === 'same-things' && q.thingId !== undefined && q.otherThingId !== undefined ? (
        <div className="cc-actions">
          <Button
            variant="primary"
            disabled={props.disabled}
            title={props.title}
            onClick={() =>
              props.onAnswer(
                { about: 'same-things', entityTypeId: q.thingId!, otherEntityTypeId: q.otherThingId!, same: true },
                'Saved. XO treats them as the same things.',
              )
            }
          >
            Yes, the same things
          </Button>
          <Button
            disabled={props.disabled}
            title={props.title}
            onClick={() =>
              props.onAnswer(
                { about: 'same-things', entityTypeId: q.thingId!, otherEntityTypeId: q.otherThingId!, same: false },
                'Saved. XO keeps them apart.',
              )
            }
          >
            No, different things
          </Button>
        </div>
      ) : null}
      {q.kind === 'whose-documents' && q.documentKindId !== undefined ? (
        <div className="cc-actions">
          <label className="small">
            They belong to
            <select value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">Choose a list</option>
              {props.view.things.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="primary"
            disabled={props.disabled || owner === ''}
            title={props.title}
            onClick={() =>
              props.onAnswer({ about: 'document-kind', documentKindId: q.documentKindId!, owner: { entityTypeId: owner } }, 'Saved.')
            }
          >
            Save
          </Button>
          <Button
            disabled={props.disabled}
            title={props.title}
            onClick={() => props.onAnswer({ about: 'document-kind', documentKindId: q.documentKindId!, shared: true }, 'Saved.')}
          >
            No one’s, they are shared
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function NameForm(props: {
  label: string;
  initialName: string;
  initialAliases: readonly string[];
  disabled: boolean;
  onSave: (name: string, aliases: string[]) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(props.initialName);
  const [aliases, setAliases] = useState(props.initialAliases.join(', '));
  const ready = name.trim() !== '' || words(aliases).length > 0;
  return (
    <form
      className="cc-actions"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) props.onSave(name.trim(), words(aliases));
      }}
    >
      <label className="small">
        {props.label}
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="small">
        Other words your people use (commas between)
        <input value={aliases} onChange={(e) => setAliases(e.target.value)} />
      </label>
      <Button type="submit" variant="primary" disabled={props.disabled || !ready}>
        Save
      </Button>
      {props.onCancel !== undefined ? (
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      ) : null}
    </form>
  );
}
