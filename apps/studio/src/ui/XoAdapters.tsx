/**
 * X13 — the weight adapters an XO carries for local models, in the XO editor.
 *
 * An expert who has trained a LoRA adapter on a local base model (one their Ollama server runs, such as llama3.2:3b) adds it here:
 * the file, the base model it was trained on, that model's architecture, and (for safetensors) its rank and alpha. The server checks
 * the file before keeping it — only safetensors and GGUF, a LoRA adapter, sound — and says why when it refuses one. When the XO is
 * used with that exact model on a local server, the adapter is applied; every other model is told it is skipped, and why.
 */
import { useState } from 'react';
import { bytesOf } from '../domain/fileText';
import type { ApiProblem } from '../platform/client';
import type { DraftDetail } from '../platform/wire-drafts';
import { ConfirmButton, DataTable, Field, Select, TextField } from './kit';
import { Badge, Button, ProblemNotice, formatBytes, formatWhen } from './primitives';
import { useSession } from './session';

const ARCHITECTURES = ['llama', 'mistral', 'qwen2', 'qwen3', 'gemma2', 'gemma3', 'phi3', 'deepseek2'] as const;
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const BASE = /^[a-z0-9][a-z0-9._/-]{0,127}(:[a-z0-9][a-z0-9._-]{0,63})?$/;
const MAX_FILE = 64 * 1024 * 1024;

const suggestId = (base: string) =>
  base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

type Adapter = DraftDetail['draft']['adapters'][number];

export function XoAdapters(props: {
  readonly ws: string;
  readonly draftId: string;
  readonly detail: DraftDetail;
  readonly editable: boolean;
  readonly onChanged: (next: DraftDetail) => void;
}) {
  const { client } = useSession();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [baseModel, setBaseModel] = useState('');
  const [architecture, setArchitecture] = useState<string>('llama');
  const [rank, setRank] = useState('');
  const [alpha, setAlpha] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const adapters = props.detail.draft.adapters;
  const base = baseModel.trim().toLowerCase();
  const id = suggestId(base);
  const r = rank.trim() === '' ? undefined : Number(rank);
  const a = alpha.trim() === '' ? undefined : Number(alpha);
  const replacing = adapters.find((x) => x.baseModel === base);
  const errors = {
    file:
      file === undefined
        ? undefined
        : file.size > MAX_FILE
          ? `At most ${formatBytes(MAX_FILE)}; this one is ${formatBytes(file.size)}.`
          : /\.(bin|pt|pth|ckpt|pkl)$/i.test(file.name)
            ? 'A PyTorch file can run code when it is loaded: convert it to safetensors first.'
            : undefined,
    base: base === '' || (BASE.test(base) && ID.test(id)) ? undefined : 'As your local model server names it, e.g. llama3.2:3b.',
    rank: r === undefined || (Number.isInteger(r) && r >= 1 && r <= 4096) ? undefined : 'A whole number from 1 to 4096.',
    alpha: a === undefined || (Number.isFinite(a) && a > 0) ? undefined : 'A positive number.',
  };
  const ok = file !== undefined && base !== '' && Object.values(errors).every((e) => e === undefined);

  const add = async () => {
    if (file === undefined) return;
    setBusy('add');
    setProblem(undefined);
    setSaid(undefined);
    const bytes = await bytesOf(file);
    const res = await client.addXoDraftAdapter(
      props.ws,
      props.draftId,
      {
        adapterId: replacing?.id ?? id,
        baseModel: base,
        architecture,
        ...(r !== undefined ? { rank: r } : {}),
        ...(a !== undefined ? { alpha: a } : {}),
        ...(description.trim() !== '' ? { description: description.trim() } : {}),
      },
      bytes,
      props.detail.draft.revision,
    );
    setBusy(undefined);
    if (!res.ok) return setProblem(res.problem);
    const kept = res.value.draft.adapters.find((x) => x.baseModel === base);
    setSaid(
      `The adapter for ${base} is checked and kept${kept !== undefined ? ` (${kept.format}, ${kept.tensors} tensors, ${formatBytes(kept.bytes)})` : ''}. Signatures were over the XO without it: sign it again before you publish.`,
    );
    setFile(undefined);
    setBaseModel('');
    setRank('');
    setAlpha('');
    setDescription('');
    props.onChanged(res.value);
  };
  const remove = async (x: Adapter) => {
    setBusy(`remove:${x.id}`);
    setProblem(undefined);
    setSaid(undefined);
    const res = await client.removeXoDraftAdapter(props.ws, props.draftId, x.id, props.detail.draft.revision);
    setBusy(undefined);
    if (!res.ok) return setProblem(res.problem);
    setSaid(`The adapter for ${x.baseModel} is removed.`);
    props.onChanged(res.value);
  };

  return (
    <div className="stack" aria-label="Weight adapters for local models">
      <p className="muted small">
        If you have trained a LoRA adapter on a model your own server runs, it can travel with this XO. When the XO is used with that exact
        model on a local Ollama server, the adapter is applied to it; with any other model, the XO is used without it, and the reason is
        shown. Only safetensors and GGUF files are taken: they hold numbers and nothing that runs.
      </p>
      {adapters.length === 0 ? (
        <p className="muted small">This XO carries no weight adapter.</p>
      ) : (
        <DataTable<Adapter>
          caption="Weight adapters this XO carries"
          rows={adapters}
          rowKey={(x) => x.id}
          columns={[
            {
              id: 'base',
              header: 'For the model',
              cell: (x) => <code className="mono">{x.baseModel}</code>,
              primary: true,
              sortValue: (x) => x.baseModel,
            },
            { id: 'arch', header: 'Architecture', cell: (x) => x.architecture },
            {
              id: 'file',
              header: 'File',
              cell: (x) => (
                <span>
                  <Badge tone="neutral">{x.format}</Badge>{' '}
                  <span className="small muted">
                    {x.tensors} tensors, {formatBytes(x.bytes)}
                    {x.rank !== undefined ? `, rank ${x.rank}` : ''}
                    {x.alpha !== undefined ? `, alpha ${x.alpha}` : ''}
                  </span>
                </span>
              ),
            },
            { id: 'what', header: 'Trained for', cell: (x) => x.description ?? '' },
            { id: 'when', header: 'Added', cell: (x) => formatWhen(x.addedAt), sortValue: (x) => x.addedAt },
          ]}
          rowAction={(x) =>
            props.editable ? (
              <ConfirmButton
                variant="danger"
                consequence={`The XO will no longer carry the adapter for ${x.baseModel}. Its signatures go: the XO changes.`}
                confirmLabel="Remove the adapter"
                onConfirm={() => void remove(x)}
              >
                {busy === `remove:${x.id}` ? 'Removing…' : 'Remove'}
              </ConfirmButton>
            ) : null
          }
        />
      )}
      {props.editable ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) void add();
          }}
        >
          <h3>Add an adapter</h3>
          <Field label="The adapter file" hint="A .safetensors or .gguf file, at most 64 MB." error={errors.file}>
            <TextField type="file" accept=".safetensors,.gguf" onChange={(e) => setFile(e.target.files?.[0])} />
          </Field>
          <div className="row">
            <Field label="The model it was trained on" hint="As your local model server names it." error={errors.base}>
              <TextField value={baseModel} maxLength={192} placeholder="llama3.2:3b" onChange={(e) => setBaseModel(e.target.value)} />
            </Field>
            <Field label="Its architecture">
              <Select
                value={architecture}
                onChange={(e) => setArchitecture(e.target.value)}
                options={ARCHITECTURES.map((x) => ({ value: x, label: x }))}
              />
            </Field>
          </div>
          <div className="row">
            <Field label="Rank" optional hint="For a safetensors adapter: the r it was trained with." error={errors.rank}>
              <TextField inputMode="numeric" value={rank} onChange={(e) => setRank(e.target.value)} />
            </Field>
            <Field label="Alpha" optional error={errors.alpha}>
              <TextField inputMode="decimal" value={alpha} onChange={(e) => setAlpha(e.target.value)} />
            </Field>
            <Field label="What it was trained for" optional>
              <TextField value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
            </Field>
          </div>
          {replacing !== undefined ? (
            <p className="small muted" role="note">
              This XO already carries an adapter for {base}: this file replaces it.
            </p>
          ) : null}
          <div className="row">
            <Button type="submit" variant="primary" disabled={!ok} pending={busy === 'add'}>
              {replacing !== undefined ? 'Replace the adapter' : 'Add the adapter'}
            </Button>
          </div>
        </form>
      ) : null}
      {said !== undefined ? (
        <p className="notice notice-success small" role="status">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
