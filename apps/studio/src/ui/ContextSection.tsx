import { useMemo, useState } from 'react';
import { SUPPORTED_UPLOAD_EXTENSIONS } from '../platform/client';
import type { Compilation, Source } from '../platform/wire';
import { Badge, Button, formatBytes, formatWhen, ProblemNotice, Section, Skeleton, Spinner, When, type LoadState } from './primitives';
import { useSession } from './session';
import { useDocuments } from './useDocuments';
import { AddByLinkOrText } from './AddByLinkOrText';
import { Icon, type IconName } from './icons';
import { FieldReadings } from './FieldReadings';
import { ActionMenu, Banner, EmptyState, FileDrop } from './kit';
import { can } from '../domain/access';
import { downloadBlob } from '../domain/download';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import '../styles/sources.css';
import { howXoReads } from '../domain/sourceReading';

type Stage = 'new' | 'running' | 'done' | 'failed';
const FILTERS: readonly { id: 'all' | Stage; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'Read when needed' },
  { id: 'done', label: 'Read as procedures' },
  { id: 'failed', label: 'Did not finish' },
];

/** A file-type tile from the extension alone. Decoration only: it says nothing about the file's content. */
export function iconFor(filename: string): { icon: IconName; label: string } {
  const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'tif', 'tiff', 'bmp'].includes(ext)) return { icon: 'image', label: ext.toUpperCase() };
  if (['csv', 'xlsx', 'xls', 'tsv'].includes(ext)) return { icon: 'table', label: ext.toUpperCase() };
  if (['json', 'html', 'htm', 'xml', 'yaml', 'yml'].includes(ext)) return { icon: 'code', label: ext.toUpperCase() };
  if (['txt', 'md', 'markdown'].includes(ext)) return { icon: 'text', label: ext.toUpperCase() };
  return { icon: 'file', label: ext === '' ? 'FILE' : ext.toUpperCase() };
}

/** The latest analysis for each document: the platform's records, newest wins. */
export function latestBySource(compilations: readonly Compilation[]): Map<string, Compilation> {
  const m = new Map<string, Compilation>();
  for (const c of compilations) {
    const prev = m.get(c.sourceId);
    if (prev === undefined || c.createdAt > prev.createdAt) m.set(c.sourceId, c);
  }
  return m;
}
export const stageOf = (c: Compilation | undefined): Stage =>
  c === undefined ? 'new' : c.status === 'succeeded' ? 'done' : c.status === 'failed' ? 'failed' : 'running';

export function ContextSection(props: {
  workspaceId: string;
  role?: WorkspaceRole | undefined;
  sources: LoadState<Source[]>;
  compilations: Compilation[];
  onChanged: () => void;
  onAnalysed: (c: Compilation) => void;
}) {
  const { mode, client } = useSession();
  const [fileProblem, setFileProblem] = useState<ApiProblem | undefined>(undefined);
  const [busyFile, setBusyFile] = useState<string | undefined>(undefined);
  const canRemove = can(props.role, 'author');
  // whose fields are shown: one document at a time, under its own line
  const [fieldsOf, setFieldsOf] = useState<string | undefined>(undefined);
  const download = async (s: Source) => {
    setBusyFile(`d:${s.sourceId}`);
    setFileProblem(undefined);
    const r = await client.downloadSource(props.workspaceId, s.sourceId);
    setBusyFile(undefined);
    if (!r.ok) return setFileProblem(r.problem);
    downloadBlob(r.value.filename ?? s.originalFilename, r.value.blob);
  };
  const remove = async (s: Source) => {
    setBusyFile(`r:${s.sourceId}`);
    setFileProblem(undefined);
    const r = await client.removeSource(props.workspaceId, s.sourceId);
    setBusyFile(undefined);
    if (!r.ok) return setFileProblem(r.problem);
    props.onChanged();
  };
  const { uploading, uploadProblem, analysing, analysisFailure, onFiles, analyse, importLink, addText } = useDocuments(props);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | Stage>('all');

  const sources = useMemo(
    () => (props.sources.phase === 'ready' ? [...props.sources.value].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : []),
    [props.sources],
  );
  const latest = useMemo(() => latestBySource(props.compilations), [props.compilations]);
  // the same bytes added more than once: each copy says which one came first
  const firstOfDigest = useMemo(() => {
    const m = new Map<string, Source>();
    for (const s of [...sources].sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
      if (!m.has(s.digestSha256)) m.set(s.digestSha256, s);
    return m;
  }, [sources]);
  const count = (s: Stage) => sources.filter((x) => stageOf(latest.get(x.sourceId)) === s).length;
  const shown = sources.filter(
    (s) =>
      (filter === 'all' || stageOf(latest.get(s.sourceId)) === filter) && s.originalFilename.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const toolbar = sources.length >= 4;

  return (
    <Section
      id="context-h"
      title="Documents"
      lede="Give XO the documents your team already works from. XO reads each one, lists the rules it finds, and keeps the sentence each rule came from."
    >
      <div className="src-add">
        <FileDrop
          label="Drop documents here"
          hint={`Or choose them from your computer. You can add several at once. Types XO reads: ${SUPPORTED_UPLOAD_EXTENSIONS.map((x) => x.replace('.', '')).join(', ')}.`}
          accept={SUPPORTED_UPLOAD_EXTENSIONS.join(',')}
          multiple
          inputId="file-upload"
          disabled={uploading}
          onFiles={(files) => void onFiles(files)}
        />
        <AddByLinkOrText role={props.role} importLink={importLink} addText={addText} />
      </div>
      <p className="muted small src-trust">Uploaded files are treated as untrusted data: they are stored, hashed and read — never run.</p>

      {typeof uploadProblem === 'string' ? (
        <Banner tone="attention" title={uploadProblem} />
      ) : uploadProblem !== undefined ? (
        <ProblemNotice problem={uploadProblem} />
      ) : null}
      {props.sources.phase === 'loading' ? <Skeleton label="Loading documents" rows={2} /> : null}
      {props.sources.phase === 'ready' && sources.length === 0 ? (
        <EmptyState title="No documents yet">
          Add a procedure, checklist, policy or rulebook, and XO will list the steps and rules it finds in it.
        </EmptyState>
      ) : null}

      {sources.length > 0 ? (
        <div className="src-bar">
          <p className="src-summary" role="status">
            {sources.length} {sources.length === 1 ? 'document' : 'documents'}, {count('done')} analysed
            {count('new') > 0 ? `, ${count('new')} waiting` : ''}
            {count('failed') > 0 ? `, ${count('failed')} did not finish` : ''}
          </p>
          {toolbar ? (
            <>
              <div className="src-search">
                <Icon name="search" size={16} />
                <label className="visually-hidden" htmlFor="src-q">
                  Search documents
                </label>
                <input id="src-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search documents…" />
              </div>
              <div className="src-filters" role="group" aria-label="Filter documents">
                {FILTERS.map((f) => (
                  <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                    {f.label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {toolbar && shown.length === 0 ? <p className="muted">No document matches. Clear the search or the filter to see them all.</p> : null}

      {fileProblem !== undefined ? <ProblemNotice problem={fileProblem} /> : null}
      <ul className="src-list">
        {shown.map((s) => {
          const c = latest.get(s.sourceId);
          const stage = stageOf(c);
          const failure = analysisFailure?.sourceId === s.sourceId ? analysisFailure : undefined;
          const kind = iconFor(s.originalFilename);
          return (
            <li key={s.sourceId} className="src-row" data-stage={stage}>
              <span className="src-file" aria-hidden="true">
                <Icon name={kind.icon} size={20} />
                <span>{kind.label}</span>
              </span>
              <div className="src-main">
                <h3 title={s.originalFilename}>{s.originalFilename}</h3>
                <p className="muted small">
                  {formatBytes(s.byteSize)} · added <When iso={s.createdAt} />
                  {s.fromEmail !== undefined ? <> · attached to {s.fromEmail.emailFilename}</> : null}
                  {firstOfDigest.get(s.digestSha256) !== undefined && firstOfDigest.get(s.digestSha256)!.sourceId !== s.sourceId ? (
                    <>
                      {' '}
                      · the same file as “{firstOfDigest.get(s.digestSha256)!.originalFilename}”, added{' '}
                      {formatWhen(firstOfDigest.get(s.digestSha256)!.createdAt)}
                    </>
                  ) : null}
                  {mode === 'builder' ? (
                    <span className="mono">
                      {' '}
                      · {s.sourceId} · sha256 {s.digestSha256.slice(0, 12)}…
                    </span>
                  ) : null}
                </p>
                {failure !== undefined ? (
                  <Banner tone="danger" title={failure.view.title}>
                    <p>{failure.view.body}</p>
                    <p>{failure.view.next}</p>
                    {mode === 'builder' && failure.code !== undefined ? <p className="mono small">{failure.code}</p> : null}
                  </Banner>
                ) : null}
              </div>
              <div className="src-status">
                {(() => {
                  const r = howXoReads(s.originalFilename, c);
                  return (
                    <span title={r.detail}>
                      <Badge tone={r.tone}>
                        {r.label}
                        {c?.status === 'succeeded' ? (
                          <>
                            {' '}
                            <When iso={c.completedAt ?? c.createdAt} />
                          </>
                        ) : null}
                      </Badge>
                      <span className="visually-hidden"> {r.detail}</span>
                    </span>
                  );
                })()}
              </div>
              <div className="src-actions">
                {analysing === s.sourceId ? (
                  <Spinner label="Analysing" />
                ) : c?.status === 'succeeded' ? (
                  <Button variant="secondary" onClick={() => props.onAnalysed(c)}>
                    See what XO found
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => analyse(s)} disabled={analysing !== undefined}>
                    {c === undefined ? 'Analyse' : 'Analyse again'}
                  </Button>
                )}
                <ActionMenu
                  label={`More for ${s.originalFilename}`}
                  items={[
                    {
                      id: 'read',
                      label: fieldsOf === s.sourceId ? 'Hide what XO read' : 'What XO read',
                      onSelect: () => setFieldsOf(fieldsOf === s.sourceId ? undefined : s.sourceId),
                    },
                    ...(c?.status === 'succeeded'
                      ? [
                          {
                            id: 'again',
                            label: 'Analyse again',
                            onSelect: () => analyse(s),
                            ...(analysing !== undefined ? { disabledReason: 'Another document is being analysed.' } : {}),
                          },
                        ]
                      : []),
                    {
                      id: 'download',
                      label: busyFile === `d:${s.sourceId}` ? 'Downloading…' : 'Download',
                      onSelect: () => void download(s),
                    },
                    ...(canRemove
                      ? [
                          {
                            id: 'remove',
                            label: 'Remove…',
                            tone: 'danger' as const,
                            onSelect: () => void remove(s),
                            confirm: {
                              title: `Remove ${s.originalFilename}?`,
                              consequence:
                                'The document and its file leave this workspace. What XO already found in it stays; nothing will find the document itself any more.',
                              confirmLabel: `Remove ${s.originalFilename}`,
                            },
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
              {fieldsOf === s.sourceId ? (
                <div className="src-detail">
                  <FieldReadings
                    workspaceId={props.workspaceId}
                    sourceId={s.sourceId}
                    canAuthor={canRemove}
                    compilationId={c?.status === 'succeeded' ? c.compilationId : undefined}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
