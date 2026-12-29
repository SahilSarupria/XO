/**
 * Settings > Privacy and data: what this workspace keeps from hosted models (ADR 0037, A2), how long it keeps what (S12), who XO
 * may email (ADR 0042), and deleting the workspace with a signed certificate (S9). Each part says what it does in plain words,
 * shows what the platform reports, and changes only through the platform (revision-guarded, with a recent sign-in where the
 * platform asks for one).
 */
import { useEffect, useState } from 'react';
import { can } from '../domain/access';
import { downloadText } from '../domain/download';
import type { ApiProblem, Result } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { DeletionCertificate } from '../platform/wire-org';
import {
  KNOWN_VALUE_KINDS,
  RETENTION_CATEGORIES,
  type KnownValueKind,
  type ProtectionScan,
  type RetentionCategory,
  type SweepReport,
} from '../platform/wire-privacy';
import { Banner, ConfirmButton, DataTable, Disclosure, Field, Select, TextArea, TextField } from './kit';
import { Button, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const KIND_WORDS: Readonly<Record<KnownValueKind, string>> = {
  name: 'Person’s name',
  organization: 'Organisation',
  email: 'Email address',
  phone: 'Phone number',
  identifier: 'Identifier (PAN, policy no., …)',
  address: 'Postal address',
  other: 'Other',
};
const CATEGORY_WORDS: Readonly<Record<RetentionCategory, { title: string; what: string }>> = {
  runs: { title: 'Workflow runs', what: 'each run’s record: its steps, decisions, and what it sent' },
  previews: { title: 'Previews', what: 'what a workflow would have done, kept for a person to approve' },
  conversations: { title: 'Conversations', what: 'chats with XO' },
};

function useAct(after?: () => void) {
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const run = async <T,>(key: string, fn: () => Promise<Result<T>>): Promise<T | undefined> => {
    setBusy(key);
    setProblem(undefined);
    const r = await fn();
    setBusy(undefined);
    if (!r.ok) {
      setProblem(r.problem);
      return undefined;
    }
    after?.();
    return r.value;
  };
  return { busy, problem, run };
}

export function PrivacyPanel(props: { workspace: Workspace; onWorkspaceGone?: () => void }) {
  const manage = can(props.workspace.role, 'manage');
  return (
    <div className="stack">
      <Disclosure summary="What XO keeps from AI models" defaultOpen>
        <DataProtection workspaceId={props.workspace.workspaceId} manage={manage} />
      </Disclosure>
      <Disclosure summary="How long XO keeps things">
        <Retention workspaceId={props.workspace.workspaceId} manage={manage} />
      </Disclosure>
      <Disclosure summary="Who XO may email">
        <RecipientRules workspaceId={props.workspace.workspaceId} manage={manage} />
      </Disclosure>
      {props.workspace.isOwner === true ? (
        <Disclosure summary="Delete this workspace">
          <DeleteWorkspace
            workspace={props.workspace}
            {...(props.onWorkspaceGone !== undefined ? { onGone: props.onWorkspaceGone } : {})}
          />
        </Disclosure>
      ) : null}
    </div>
  );
}

/** A list of short texts that can be added to and taken from (column headers, addresses, domains). */
function ListEditor(props: {
  label: string;
  hint: string;
  items: readonly string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (t === '' || props.items.some((x) => x.toLowerCase() === t.toLowerCase())) return setText('');
    props.onChange([...props.items, t]);
    setText('');
  };
  return (
    <div className="stack" role="group" aria-label={props.label}>
      <div className="inline-add">
        <Field label={props.label} hint={props.hint}>
          <TextField
            value={text}
            disabled={props.disabled}
            placeholder={props.placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
          />
        </Field>
        <Button variant="secondary" disabled={props.disabled || text.trim() === ''} onClick={add}>
          Add
        </Button>
      </div>
      {props.items.length > 0 ? (
        <ul className="tags" aria-label={`${props.label}: list`}>
          {props.items.map((x) => (
            <li key={x} className="tag">
              {x}
              {!props.disabled ? (
                <button type="button" aria-label={`Remove ${x}`} onClick={() => props.onChange(props.items.filter((y) => y !== x))}>
                  ×
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">None yet.</p>
      )}
    </div>
  );
}

function DataProtection(props: { workspaceId: string; manage: boolean }) {
  return (
    <div className="stack">
      <p className="small">
        Before anything goes to a hosted AI model, XO replaces names, addresses, phone numbers and identifiers with their kind, so the model
        never sees them. It knows what to look for from the columns of your spreadsheets that identify people, from what you add here, and
        from detectors for Indian identifiers. Only the kind of each value is ever recorded, never the value.
      </p>
      {props.manage ? <ProtectionSettings workspaceId={props.workspaceId} /> : null}
      <Checker workspaceId={props.workspaceId} />
    </div>
  );
}

function ProtectionSettings(props: { workspaceId: string }) {
  const { client } = useSession();
  const view = useLoad(() => client.dataProtection(props.workspaceId), [client, props.workspaceId]);
  const act = useAct(view.reload);
  const v = loadedValue(view.state);
  const [values, setValues] = useState<{ value: string; kind: KnownValueKind }[]>([]);
  const [protect, setProtect] = useState<string[]>([]);
  const [ignore, setIgnore] = useState<string[]>([]);
  const [value, setValue] = useState('');
  const [kind, setKind] = useState<KnownValueKind>('name');
  const [saved, setSaved] = useState(false);
  // what stands in the form is what was loaded: until then there is nothing to save
  const [taken, setTaken] = useState<typeof v>(undefined);
  useEffect(() => {
    if (v === undefined) return;
    setValues([...v.values]);
    setProtect([...v.protectColumns]);
    setIgnore([...v.ignoreColumns]);
    setTaken(v);
  }, [v]);
  if (view.state.phase === 'loading') return <Skeleton label="Loading what is protected" rows={3} />;
  if (view.state.phase === 'error' && v === undefined) return <ProblemNotice problem={view.state.problem} onRetry={view.reload} />;
  const d = v!.dictionary;
  const changed =
    taken === v &&
    (JSON.stringify(values) !== JSON.stringify(v!.values) ||
      JSON.stringify(protect) !== JSON.stringify(v!.protectColumns) ||
      JSON.stringify(ignore) !== JSON.stringify(v!.ignoreColumns));
  return (
    <div className="stack">
      <p className="small">
        XO knows <strong>{d.knownValues}</strong> value{d.knownValues === 1 ? '' : 's'} to protect
        {d.truncated ? ' (the list reached its limit; the detectors still apply to everything)' : ''}.
      </p>
      {d.unreadableSources.length > 0 ? (
        <Banner
          tone="attention"
          title={`${d.unreadableSources.length} spreadsheet${d.unreadableSources.length === 1 ? '' : 's'} could not be read for this.`}
        >
          <p className="small">Their identifying columns are not in the list until they can be read again.</p>
        </Banner>
      ) : null}
      {d.columns.length > 0 ? (
        <DataTable
          caption="Columns of your spreadsheets that identify someone"
          rowKey={(c) => `${c.sourceId}:${c.recordSet}:${c.header}`}
          rows={d.columns}
          columns={[
            { id: 'h', header: 'Column', primary: true, cell: (c) => c.header, sortValue: (c) => c.header },
            { id: 't', header: 'Table', cell: (c) => c.recordSet.replace(/^#/, 'Table ') },
            { id: 'k', header: 'Kind', cell: (c) => KIND_WORDS[c.kind as KnownValueKind] ?? c.kind },
            { id: 'n', header: 'Values', cell: (c) => c.values, sortValue: (c) => c.values },
          ]}
        />
      ) : (
        <p className="small muted">No spreadsheet column has been recognised as identifying anyone yet.</p>
      )}
      <ListEditor
        label="Always protect these columns"
        hint="Column headers whose values are always protected, whatever they look like."
        items={protect}
        onChange={setProtect}
        disabled={false}
        placeholder="e.g. Client name"
      />
      <ListEditor
        label="Never treat these columns as identifying"
        hint="For a column that only looks like names, such as a product name."
        items={ignore}
        onChange={setIgnore}
        disabled={false}
        placeholder="e.g. Product name"
      />
      <div className="stack" role="group" aria-label="Values to protect">
        <p className="small muted">
          A value to protect that is in no spreadsheet: a client typed into a goal, a family name, a project code.
        </p>
        <div className="inline-add inline-add-3">
          <Field label="A value to protect">
            <TextField value={value} maxLength={200} onChange={(e) => setValue(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Kind">
            <Select
              value={kind}
              options={KNOWN_VALUE_KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] }))}
              onChange={(e) => setKind(e.target.value as KnownValueKind)}
            />
          </Field>
          <Button
            variant="secondary"
            disabled={value.trim() === '' || values.some((x) => x.value === value.trim())}
            onClick={() => {
              setValues([...values, { value: value.trim(), kind }]);
              setValue('');
            }}
          >
            Add the value
          </Button>
        </div>
        {values.length > 0 ? (
          <ul className="tags" aria-label="Values to protect: list">
            {values.map((x) => (
              <li key={x.value} className="tag">
                {x.value} <span className="muted small">({KIND_WORDS[x.kind]})</span>
                <button type="button" aria-label={`Remove ${x.value}`} onClick={() => setValues(values.filter((y) => y.value !== x.value))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="save-row" data-dirty={changed || undefined}>
        {changed ? <span className="small">Not saved yet.</span> : null}
        <Button
          variant={changed ? 'primary' : 'secondary'}
          disabled={!changed}
          pending={act.busy === 'save'}
          onClick={() =>
            void act
              .run('save', () =>
                client.saveDataProtection(props.workspaceId, { values, protectColumns: protect, ignoreColumns: ignore }, v!.revision),
              )
              .then((r) => setSaved(r !== undefined))
          }
        >
          Save what is protected
        </Button>
        {saved && !changed ? (
          <span role="status" className="small">
            Saved.
          </span>
        ) : null}
      </div>
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}

/** Paste a text and see it as a hosted model would: each protected value replaced by its kind. Nothing is stored. */
function Checker(props: { workspaceId: string }) {
  const { client } = useSession();
  const act = useAct();
  const [text, setText] = useState('');
  const [scan, setScan] = useState<ProtectionScan | undefined>(undefined);
  const kinds = scan === undefined ? [] : [...new Set(scan.hits.map((h) => h.entity))];
  return (
    <form
      className="stack"
      aria-label="Check a text"
      onSubmit={(e) => {
        e.preventDefault();
        void act.run('scan', () => client.scanForProtected(props.workspaceId, text)).then((r) => setScan(r));
      }}
    >
      <h4>Check a text</h4>
      <Field label="Text to check" hint="Paste an email or a note. XO shows what a hosted model would see; the text is not kept.">
        <TextArea rows={4} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="row">
        <Button type="submit" variant="secondary" disabled={text.trim() === ''} pending={act.busy === 'scan'}>
          Check
        </Button>
      </div>
      {scan !== undefined ? (
        <div className="stack" aria-label="What a model would see">
          <p role="status" className="small">
            {scan.hits.length === 0
              ? 'Nothing in it is protected: a model would see it as it is.'
              : `${scan.hits.length} protected value${scan.hits.length === 1 ? '' : 's'} (${kinds.join(', ')}) would be replaced.`}
          </p>
          <pre className="masked-text">{scan.masked}</pre>
        </div>
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </form>
  );
}

const sweepWords = (r: SweepReport): string => {
  const parts = RETENTION_CATEGORIES.map((c) =>
    r.removed[c].items > 0 ? `${r.removed[c].items} ${CATEGORY_WORDS[c].title.toLowerCase()}` : '',
  ).filter((x) => x !== '');
  const what = parts.length === 0 ? 'nothing' : parts.join(', ');
  const kept =
    r.keptUnfinished > 0 ? ` ${r.keptUnfinished} unfinished run${r.keptUnfinished === 1 ? ' is' : 's are'} kept until they finish.` : '';
  return `${r.dryRun ? `Past its limit now: ${what}.` : `Removed ${what}.`}${kept}`;
};

function Retention(props: { workspaceId: string; manage: boolean }) {
  const { client } = useSession();
  const view = useLoad(() => client.retention(props.workspaceId), [client, props.workspaceId]);
  const act = useAct(view.reload);
  const v = loadedValue(view.state);
  const [days, setDays] = useState<Partial<Record<RetentionCategory, string>>>({});
  const [report, setReport] = useState<SweepReport | undefined>(undefined);
  useEffect(() => {
    if (v === undefined) return;
    setDays(Object.fromEntries(RETENTION_CATEGORIES.map((c) => [c, v.workspace[c] !== undefined ? String(v.workspace[c]) : ''])));
  }, [v]);
  if (view.state.phase === 'loading') return <Skeleton label="Loading how long things are kept" rows={3} />;
  if (view.state.phase === 'error' && v === undefined) return <ProblemNotice problem={view.state.problem} onRetry={view.reload} />;
  const r = v!;
  const bad = RETENTION_CATEGORIES.find((c) => {
    const t = (days[c] ?? '').trim();
    if (t === '') return false;
    const n = Number(t);
    return !Number.isInteger(n) || n < 1 || n > r.instance.maxDays;
  });
  const changed = RETENTION_CATEGORIES.some((c) => (days[c] ?? '').trim() !== (r.workspace[c] !== undefined ? String(r.workspace[c]) : ''));
  const save = async () => {
    const current = await client.getSettings(props.workspaceId);
    if (!current.ok) return act.run('save', async () => current);
    const retention = Object.fromEntries(RETENTION_CATEGORIES.map((c) => [c, (days[c] ?? '').trim() === '' ? null : Number(days[c])]));
    return act.run('save', () =>
      client.updateSettings(props.workspaceId, { expectedRevision: current.value.settings.revision, retention }),
    );
  };
  return (
    <div className="stack">
      <p className="small">
        XO removes these once they are older than their limit. This instance keeps nothing longer than {r.instance.maxDays} days. Leave a
        box empty to use the instance’s default.
      </p>
      <div className="retention-grid">
        {RETENTION_CATEGORIES.map((c) => (
          <Field
            key={c}
            label={`${CATEGORY_WORDS[c].title} (days)`}
            hint={`${CATEGORY_WORDS[c].what.charAt(0).toUpperCase()}${CATEGORY_WORDS[c].what.slice(1)}. Default ${r.instance.defaults[c]}; kept now for ${r.effective[c]} days.`}
            {...(bad === c ? { error: `A whole number of days, 1 to ${r.instance.maxDays}.` } : {})}
          >
            <TextField
              inputMode="numeric"
              value={days[c] ?? ''}
              disabled={!props.manage}
              placeholder={String(r.instance.defaults[c])}
              onChange={(e) => setDays({ ...days, [c]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      {props.manage ? (
        <div className="save-row" data-dirty={changed || undefined}>
          {changed ? <span className="small">Not saved yet.</span> : null}
          <Button
            variant={changed ? 'primary' : 'secondary'}
            disabled={!changed || bad !== undefined}
            pending={act.busy === 'save'}
            onClick={() => void save()}
          >
            Save the limits
          </Button>
        </div>
      ) : null}
      <ul className="small stack" aria-label="Kept otherwise">
        {Object.entries(r.kept).map(([k, x]) => (
          <li key={k}>
            <strong>{k[0]!.toUpperCase() + k.slice(1)}</strong>: kept {x}.
          </li>
        ))}
      </ul>
      <p className="small muted">
        {r.lastSweep === null
          ? 'XO has not cleaned up this workspace yet.'
          : `Last clean-up ${formatWhen(r.lastSweep.at)}: ${sweepWords(r.lastSweep)}`}
      </p>
      {props.manage ? (
        <div className="row">
          <Button
            variant="secondary"
            pending={act.busy === 'dry'}
            onClick={() => void act.run('dry', () => client.sweepRetention(props.workspaceId, true)).then((x) => setReport(x))}
          >
            See what is past its limit
          </Button>
          <ConfirmButton
            consequence="Everything past its limit is removed now. It cannot be brought back."
            confirmLabel="Remove it now"
            onConfirm={() => void act.run('sweep', () => client.sweepRetention(props.workspaceId, false)).then((x) => setReport(x))}
          >
            Clean up now
          </ConfirmButton>
        </div>
      ) : null}
      {report !== undefined ? (
        <p role="status" className="small">
          {sweepWords(report)}
        </p>
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}

function RecipientRules(props: { workspaceId: string; manage: boolean }) {
  const { client } = useSession();
  const view = useLoad(() => client.recipientRules(props.workspaceId), [client, props.workspaceId]);
  const act = useAct(view.reload);
  const v = loadedValue(view.state);
  const [addresses, setAddresses] = useState<string[]>([]);
  const [domains, setDomains] = useState<string[]>([]);
  useEffect(() => {
    if (v === undefined) return;
    setAddresses([...v.addresses]);
    setDomains([...v.domains]);
  }, [v]);
  if (view.state.phase === 'loading') return <Skeleton label="Loading who XO may email" rows={2} />;
  if (view.state.phase === 'error' && v === undefined) return <ProblemNotice problem={view.state.problem} onRetry={view.reload} />;
  const changed =
    JSON.stringify([...addresses].sort()) !== JSON.stringify([...v!.addresses].sort()) ||
    JSON.stringify([...domains].sort()) !== JSON.stringify([...v!.domains].sort());
  return (
    <div className="stack">
      <p className="small">
        XO emails only people in your confirmed contact lists, and the addresses and domains below. Everyone else is refused before anything
        is sent.
      </p>
      <ListEditor
        label="Addresses XO may email"
        hint="One address at a time."
        items={addresses}
        onChange={setAddresses}
        disabled={!props.manage}
        placeholder="name@client.com"
      />
      <ListEditor
        label="Domains XO may email"
        hint="Everyone at the domain, such as your own company's."
        items={domains}
        onChange={setDomains}
        disabled={!props.manage}
        placeholder="client.com"
      />
      {props.manage ? (
        <div className="save-row" data-dirty={changed || undefined}>
          {changed ? <span className="small">Not saved yet.</span> : null}
          <Button
            variant={changed ? 'primary' : 'secondary'}
            disabled={!changed}
            pending={act.busy === 'save'}
            onClick={() =>
              void act.run('save', () =>
                client.saveRecipientRules(
                  props.workspaceId,
                  { addresses: addresses.map((a) => a.toLowerCase()), domains: domains.map((d) => d.toLowerCase()) },
                  v!.revision,
                ),
              )
            }
          >
            Save who XO may email
          </Button>
        </div>
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}

function DeleteWorkspace(props: { workspace: Workspace; onGone?: () => void }) {
  const { client } = useSession();
  const act = useAct();
  const [cert, setCert] = useState<DeletionCertificate | undefined>(undefined);
  const name = props.workspace.name ?? props.workspace.workspaceId;
  if (cert !== undefined)
    return (
      <Banner
        tone={cert.complete ? 'positive' : 'danger'}
        title={cert.complete ? `${name} was erased.` : `${name} was erased, but a check did not pass.`}
      >
        <p className="small">
          Certificate of deletion <code>{cert.certificateId}</code>, signed by this instance on {formatWhen(cert.erasedAt)}. Keep it: anyone
          can check with XO that it is genuine and unchanged.
        </p>
        <div className="row">
          <Button
            variant="secondary"
            onClick={() => downloadText(`${cert.certificateId}.json`, JSON.stringify(cert.raw, null, 2), 'application/json')}
          >
            Download the certificate
          </Button>
          {props.onGone !== undefined ? <Button onClick={props.onGone}>Back to your workspaces</Button> : null}
        </div>
      </Banner>
    );
  return (
    <div className="stack">
      <p className="small">
        Everything in this workspace is erased at once: its documents, knowledge, workflows, runs and settings. It cannot be undone. XO
        gives you a signed certificate of deletion. Export anything you need first.
      </p>
      <div className="row">
        <ConfirmButton
          variant="danger"
          consequence={`${name} and everything in it is erased now, for everyone in it.`}
          confirmLabel="Delete the workspace"
          typeToConfirm={name}
          onConfirm={() =>
            void act
              .run('delete', () => client.deleteWorkspace(props.workspace.workspaceId, name))
              .then((r) => {
                if (r !== undefined) setCert(r.certificate);
              })
          }
        >
          Delete this workspace
        </ConfirmButton>
      </div>
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}
