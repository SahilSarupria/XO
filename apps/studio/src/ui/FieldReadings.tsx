/**
 * What XO read out of one document (Phase 1.2, ADR 0069): each value with the words in the document that say it and how it was
 * read (a table, a label, the model), what was not read and why, the rows held for a person, and any check that failed. An author
 * can read the document against one of the workspace's schemas.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { FieldReadingView, ReadValueView } from '../platform/wire-business';
import { DataTable, DescriptionList, Field, Select, type Column } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const NOT_READ: Readonly<Record<string, string>> = {
  not_in_document: 'the document does not state it',
  quote_not_found: 'the words the model gave are not in the document',
  quote_does_not_say: 'the words are there but do not say it',
  unreadable_cell: 'the cell holds no value of that kind, or more than one',
  model_unavailable: 'it needed a model and none could be used',
  model_answer_invalid: "the model's answer could not be used",
};
const VIA: Readonly<Record<string, string>> = {
  table: 'from a table',
  label: 'from a label',
  model: 'by the model, checked',
  document: 'from the file',
};
const SHOWN_ROWS = 20;
const words = (name: string) => name.replace(/_/g, ' ');

export function FieldReadings(props: {
  workspaceId: string;
  sourceId: string;
  canAuthor: boolean;
  /** The document's latest finished analysis, whose findings can be proposed as knowledge. */
  compilationId?: string | undefined;
}) {
  const { client } = useSession();
  const readings = useLoad(() => client.fieldReadings(props.workspaceId, props.sourceId), [props.workspaceId, props.sourceId]);
  const schemas = useLoad(() => client.documentSchemas(props.workspaceId), [props.workspaceId]);
  const list = loadedValue(readings.state) ?? [];
  const all = loadedValue(schemas.state) ?? [];
  const [schemaId, setSchemaId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const label = (id: string) => all.find((s) => s.id === id)?.label ?? words(id);
  const chosen = schemaId !== '' ? schemaId : (all[0]?.id ?? '');
  if (readings.state.phase === 'loading') return <Skeleton label="Loading what XO read" rows={2} />;
  if (readings.state.phase === 'error') return <ProblemNotice problem={readings.state.problem} onRetry={readings.reload} />;
  return (
    <div className="stack fr">
      {list.length === 0 ? <p className="small muted">XO has not read fields out of this document yet.</p> : null}
      {list.map((r) => (
        <Reading key={`${r.schemaId}@${r.schemaVersion}`} r={r} label={label(r.schemaId)} />
      ))}
      {props.canAuthor && all.length > 0 ? (
        <form
          className="row"
          aria-label="Read it as"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setProblem(undefined);
            void client.readFields(props.workspaceId, props.sourceId, chosen).then((r) => {
              setBusy(false);
              if (!r.ok) return setProblem(r.problem);
              readings.reload();
            });
          }}
        >
          <Field label="Kind of document">
            <Select
              value={chosen}
              onChange={(e) => setSchemaId(e.target.value)}
              options={all.map((s) => ({ value: s.id, label: s.label }))}
            />
          </Field>
          <Button type="submit" pending={busy} disabled={chosen === ''}>
            {list.some((r) => r.schemaId === chosen) ? 'Read it again' : 'Read it'}
          </Button>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {props.canAuthor ? (
        <AddToKnowledge workspaceId={props.workspaceId} sourceId={props.sourceId} compilationId={props.compilationId} />
      ) : null}
    </div>
  );
}

/**
 * Turning a document into knowledge proposals: what its analysis found (no model), or facts the workspace's model reads from its
 * text, each quoting its page. Either way they are proposals: a person reviews them under What XO knows before XO relies on them.
 */
function AddToKnowledge(props: { workspaceId: string; sourceId: string; compilationId?: string | undefined }) {
  const { client } = useSession();
  const [busy, setBusy] = useState<'found' | 'model' | undefined>(undefined);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const facts = (n: number) => (n === 1 ? '1 fact' : `${n} facts`);
  return (
    <div className="stack">
      <p className="small">Add to what XO knows (each is reviewed by a person first):</p>
      <div className="row">
        {props.compilationId !== undefined ? (
          <Button
            variant="quiet"
            pending={busy === 'found'}
            onClick={async () => {
              setBusy('found');
              setProblem(undefined);
              setSaid(undefined);
              const r = await client.proposeKnowledgeFromCompilation(props.workspaceId, props.compilationId!);
              setBusy(undefined);
              if (!r.ok) return setProblem(r.problem);
              setSaid(
                r.value.changeSetId === null
                  ? 'Nothing new: XO already knows what it found here.'
                  : `${facts(r.value.operations)} proposed for review under What XO knows.`,
              );
            }}
          >
            Propose what XO found
          </Button>
        ) : null}
        <Button
          variant="quiet"
          pending={busy === 'model'}
          onClick={async () => {
            setBusy('model');
            setProblem(undefined);
            setSaid(undefined);
            const r = await client.deriveKnowledge(props.workspaceId, props.sourceId);
            setBusy(undefined);
            if (!r.ok) return setProblem(r.problem);
            setSaid(
              `${r.value.changeSetId === null ? 'Nothing new was proposed' : `${facts(r.value.proposed)} proposed for review under What XO knows`}${
                r.value.refused > 0
                  ? `; ${facts(r.value.refused)} the model gave did not quote the document and ${r.value.refused === 1 ? 'was' : 'were'} not kept`
                  : ''
              }.`,
            );
          }}
        >
          Have the model read it for facts
        </Button>
      </div>
      {said !== undefined ? (
        <p role="status" className="small">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function Reading(props: { r: FieldReadingView; label: string }) {
  const r = props.r;
  const heldRows = r.tables.reduce((n, t) => n + t.held, 0);
  return (
    <article className="stack" aria-label={`Read as ${props.label}`}>
      <div className="row">
        <strong>{props.label}</strong>
        {r.status === 'read' ? (
          <Badge tone="success">Read</Badge>
        ) : r.rowsUsable ? (
          <Badge tone="warning">{heldRows === 1 ? '1 row held for a person' : `${heldRows} rows held for a person`}</Badge>
        ) : (
          <Badge tone="warning">Needs a look</Badge>
        )}
        {r.readAt !== '' ? <span className="small muted">{formatWhen(r.readAt)}</span> : null}
      </div>
      {r.fields.length > 0 ? (
        <DescriptionList
          items={r.fields.map((f) => ({
            term: words(f.name),
            value: (
              <span>
                {f.value}{' '}
                <span className="small muted">
                  — “{f.quote}”, {VIA[f.via] ?? f.via}
                </span>
              </span>
            ),
          }))}
        />
      ) : null}
      {r.tables.map((t) => (
        <RowsTable key={t.name} name={t.name} rows={t.rows} />
      ))}
      {r.notRead.length > 0 ? (
        <div className="stack">
          <p className="small">Not read:</p>
          <ul className="small">
            {r.notRead.map((n, i) => (
              <li key={`${n.field}-${n.table ?? ''}-${n.row ?? ''}-${i}`}>
                {words(n.field)}
                {n.table !== undefined ? ` in ${words(n.table)}${n.row !== undefined ? `, row ${n.row}` : ''}` : ''}:{' '}
                {NOT_READ[n.reason] ?? words(n.reason)}
                {n.detail !== undefined ? ` (${n.detail})` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {r.failedChecks.length > 0 ? (
        <div className="stack">
          <p className="small">Checks that did not pass:</p>
          <ul className="small">
            {r.failedChecks.map((c) => (
              <li key={c.id}>{c.detail ?? words(c.id)}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

function RowsTable(props: { name: string; rows: readonly Readonly<Record<string, ReadValueView>>[] }) {
  const keys = [...new Set(props.rows.flatMap((r) => Object.keys(r)))];
  const columns: readonly Column<{ i: number; row: Readonly<Record<string, ReadValueView>> }>[] = keys.map((k, n) => ({
    id: k,
    header: words(k),
    ...(n === 0 ? { primary: true } : {}),
    cell: (x) => x.row[k]?.value ?? '—',
  }));
  const shown = props.rows.slice(0, SHOWN_ROWS).map((row, i) => ({ i, row }));
  return (
    <div className="stack">
      <DataTable
        caption={`${words(props.name)}: ${props.rows.length === 1 ? '1 row' : `${props.rows.length} rows`}${props.rows.length > SHOWN_ROWS ? `, the first ${SHOWN_ROWS} shown` : ''}`}
        columns={columns}
        rows={shown}
        rowKey={(x) => String(x.i)}
      />
    </div>
  );
}
