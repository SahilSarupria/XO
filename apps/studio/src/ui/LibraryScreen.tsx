import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { StartTarget } from '../domain/start';
import { shortDid, type XoItem } from '../domain/xo';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { InstallPlanView, LibraryDetail, LibraryItem, LibrarySearchHit } from '../platform/wire-studio';
import { Badge, Button, EmptyState, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';
import { StarterXos } from './StarterXos';
import { OtherRegistries } from './OtherRegistries';
import { SuiteOnYourModel } from './SuiteOnYourModel';
import { ModelPortability } from './ModelPortability';
import { XoDrafts } from './XoDrafts';
import { XoEditor } from './XoEditor';

const FILTERS = ['All', 'Installed', 'Made by me'] as const;
type Filter = (typeof FILTERS)[number];

const SWATCHES = ['var(--accent)', 'var(--info)', 'var(--warning)', 'var(--violet)'] as const;
/** A colour square beside a name is decoration only; it carries no meaning. It is chosen from the name so it stays the same. */
const swatch = (name: string): string => SWATCHES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % SWATCHES.length]!;

/**
 * Library. Two real sources: XOs made from your own documents (not yet packaged) and the packages published to THIS
 * workspace's registry. There is no public catalog behind it, so there are no ratings, prices or marketplace entries
 * here, and none are shown.
 *
 * Trust lines say only what the records say:
 *  - "Signature entries present" is exactly that. XO has no way to check a signature or know whose key it is, so a
 *    signed package is NEVER shown as verified.
 *  - A score is the mean of the latest benchmark run in each category. Runs do not record who ran them, so a score is
 *    never shown as independently verified.
 *  - X3: "On your model" is XO's own measurement: the XO's tests run here on this workspace's model, with it and without it.
 */
export function LibraryScreen(props: {
  workspace: Workspace;
  goTo: (t: StartTarget) => void;
  onOpenPackage: (id: string) => void;
  mine: readonly XoItem[];
  onOpenMine: (compilationId: string) => void;
}) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const [filter, setFilter] = useState<Filter>('All');
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const library = useLoad(() => client.listLibrary(ws, query === '' ? {} : { q: query }), [client, ws, query]);
  const [problems, setProblems] = useState<Readonly<Record<string, ApiProblem>>>({});
  const [busy, setBusy] = useState<string | undefined>();
  const [open, setOpen] = useState<string | undefined>();
  // X1: an XO being written opens in the editor, in place of the library
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [customising, setCustomising] = useState<ApiProblem | undefined>(undefined);
  const canInstall = can(props.workspace.role, 'author');
  const installHint = canInstall ? undefined : whyNot(props.workspace.role, 'author', 'installing or removing XOs');

  // X23: an XO that needs others shows what it brings with it before anything is installed
  const [confirming, setConfirming] = useState<
    { readonly id: string; readonly plan: InstallPlanView; readonly relock: boolean } | undefined
  >();

  async function act(
    item: LibraryItem,
    action: 'install' | 'uninstall',
    options: { readonly relock?: boolean; readonly confirmed?: boolean } = {},
  ) {
    setBusy(item.id);
    setProblems(({ [item.id]: _gone, ...rest }) => rest);
    if (action === 'install' && options.confirmed !== true) {
      const plan = await client.planInstall(ws, item.id, options.relock === true ? { relock: true } : {});
      if (!plan.ok) {
        setBusy(undefined);
        const problem = plan.problem;
        setProblems((p) => ({ ...p, [item.id]: problem }));
        return;
      }
      if (plan.value.problem !== undefined || plan.value.dependencies.some((d) => d.state === 'to_install') || options.relock === true) {
        setBusy(undefined);
        setConfirming({ id: item.id, plan: plan.value, relock: options.relock === true });
        return;
      }
    }
    const r =
      action === 'install'
        ? await client.installPackage(ws, item.id, options.relock === true ? { relock: true } : {})
        : await client.uninstallPackage(ws, item.name, item.version);
    setBusy(undefined);
    setConfirming(undefined);
    if (!r.ok) {
      const problem = r.problem;
      setProblems((p) => ({ ...p, [item.id]: problem }));
      return;
    }
    library.reload();
  }

  if (editing !== undefined)
    return (
      <XoEditor
        ws={ws}
        role={props.workspace.role}
        draftId={editing}
        onClose={() => {
          setEditing(undefined);
          library.reload();
        }}
      />
    );
  const customise = async (starter: string) => {
    setCustomising(undefined);
    const r = await client.createXoDraft(ws, { from: { starter } });
    if (!r.ok) return setCustomising(r.problem);
    setEditing(r.value.draft.draftId);
  };

  const loaded = loadedValue(library.state);
  const needle = query.toLowerCase();
  const analysed = props.mine.filter((x) => needle === '' || x.label.toLowerCase().includes(needle));
  const registry = (loaded?.items ?? []).filter((i) =>
    filter === 'Installed' ? i.installed : filter === 'Made by me' ? i.madeByMe : true,
  );
  const showAnalysed = filter === 'All' || filter === 'Made by me';
  const nothing = loaded !== undefined && registry.length === 0 && (!showAnalysed || analysed.length === 0);

  return (
    <section className="section" aria-labelledby="library-h">
      <header className="section-head">
        <h2 id="library-h">Library</h2>
        <div className="section-actions">
          <Button variant="primary" onClick={() => props.goTo('create')}>
            + Create XO
          </Button>
        </div>
      </header>
      <form
        className="lib-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(draft.trim());
        }}
      >
        <label className="visually-hidden" htmlFor="lib-q">
          Search the library
        </label>
        <input
          id="lib-q"
          className="searchbox"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Search by what you need done, e.g. “an expert in acquisitions”…"
        />
        <Button variant="quiet" type="submit">
          Search
        </Button>
        {query !== '' ? (
          <Button
            variant="quiet"
            onClick={() => {
              setDraft('');
              setQuery('');
            }}
          >
            Clear
          </Button>
        ) : null}
      </form>
      <div className="chips-row" role="group" aria-label="Filter the library">
        {FILTERS.map((f) => (
          <button key={f} type="button" className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f}
            {loaded !== undefined && f !== 'All' ? (
              <span className="muted small"> {f === 'Installed' ? loaded.counts.installed : loaded.counts.mine + analysed.length}</span>
            ) : null}
          </button>
        ))}
      </div>
      {loaded?.search !== undefined && registry.length > 0 ? (
        <p className="muted small">
          Ranked for {loaded.search.terms.length > 0 ? loaded.search.terms.map((t) => `“${t}”`).join(', ') : `“${query}”`}: by how well each
          matches what it is built from, how far it can be trusted here, and how much of it{' '}
          {loaded.search.host !== null
            ? `${loaded.search.host.provider}/${loaded.search.host.model} can use`
            : 'your model can use (no model is selected, so that is not measured)'}
          .
        </p>
      ) : null}
      {library.state.phase === 'loading' ? <Skeleton label="Loading the library" rows={3} /> : null}
      {library.state.phase === 'error' ? <ProblemNotice problem={library.state.problem} onRetry={library.reload} /> : null}
      <ul className="xo-grid bare-list" aria-label="XOs">
        {showAnalysed
          ? analysed.map((x) => (
              <li key={`m-${x.id}`} className="xo-card">
                <div className="row between">
                  <h3>
                    <span className="xo-swatch" style={{ background: swatch(x.label) }} aria-hidden="true" />
                    {x.label}
                  </h3>
                  <Badge tone="neutral">Analysed</Badge>
                </div>
                <p className="xo-card-meta">You · this workspace</p>
                <p className="xo-card-text">Built from your own document. Open it to see the rules XO found.</p>
                <div className="xo-card-foot">
                  <span className="muted small">Not published</span>
                  <span className="xo-card-buttons">
                    <Button variant="secondary" aria-label={`Open ${x.label}`} onClick={() => props.onOpenMine(x.id)}>
                      Open
                    </Button>
                  </span>
                </div>
              </li>
            ))
          : null}
        {registry.map((item) => (
          <li key={item.id} className="xo-card">
            <div className="row between">
              <h3>
                <span className="xo-swatch" style={{ background: swatch(item.name) }} aria-hidden="true" />
                {item.name}
              </h3>
              <Badge tone="neutral">v{item.version}</Badge>
            </div>
            <p className="xo-card-meta">{item.madeByMe ? 'You' : shortDid(item.creatorDid)} · this workspace</p>
            <p className="xo-card-text">
              {item.summary ?? `${item.capabilities.length} ${item.capabilities.length === 1 ? 'capability' : 'capabilities'} declared`}
            </p>
            {item.search !== undefined ? <WhyFound name={item.name} hit={item.search} /> : null}
            <ul className="bare-list xo-trust" aria-label={`What is recorded about ${item.name}`}>
              <li>{item.trust.signed ? `Signature entries present (${item.trust.signerCount}) — not checked` : 'No signature entries'}</li>
              <li>
                {item.trust.benchmarked
                  ? `Benchmark score ${item.trust.overallScore ?? '—'} — recorded by the publisher, not independently verified`
                  : 'No benchmark runs recorded'}
              </li>
              {item.onYourModel !== null ? (
                <li>
                  On your model: {item.onYourModel.withXo ?? '—'}% with it, {item.onYourModel.alone ?? '—'}% alone (
                  {item.onYourModel.scored} {item.onYourModel.scored === 1 ? 'task' : 'tasks'})
                </li>
              ) : null}
            </ul>
            <button
              type="button"
              className="k-link small xo-card-more"
              aria-expanded={open === item.id}
              aria-label={`Details for ${item.name}`}
              onClick={() => setOpen(open === item.id ? undefined : item.id)}
            >
              {open === item.id ? 'Hide details' : 'Details'}
            </button>
            {open === item.id ? (
              <PackageDetails
                workspaceId={ws}
                id={item.id}
                name={item.name}
                canRun={canInstall}
                cannotRunWhy={canInstall ? undefined : whyNot(props.workspace.role, 'author', 'running an XO’s tests on your model')}
                onTested={library.reload}
              />
            ) : null}
            {problems[item.id] !== undefined ? <ProblemNotice problem={problems[item.id]!} /> : null}
            {confirming?.id === item.id ? (
              <InstallConfirm
                name={item.name}
                plan={confirming.plan}
                relock={confirming.relock}
                busy={busy === item.id}
                onInstall={() => void act(item, 'install', { confirmed: true, relock: confirming.relock })}
                onRelock={() => void act(item, 'install', { relock: true })}
                onCancel={() => setConfirming(undefined)}
              />
            ) : null}
            <div className="xo-card-foot">
              {item.installed ? <Badge tone="success">Installed</Badge> : <span className="muted small">In your registry</span>}
              <span className="xo-card-buttons">
                <Button variant="quiet" aria-label={`Open ${item.name}`} onClick={() => props.onOpenPackage(item.id)}>
                  Open
                </Button>
                {item.installed ? (
                  <Button
                    variant="secondary"
                    disabled={!canInstall || busy === item.id}
                    title={installHint}
                    aria-label={`Uninstall ${item.name}`}
                    onClick={() => act(item, 'uninstall')}
                  >
                    {busy === item.id ? 'Removing…' : 'Uninstall'}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    disabled={!canInstall || busy === item.id}
                    title={installHint}
                    aria-label={`Install ${item.name}`}
                    onClick={() => act(item, 'install')}
                  >
                    {busy === item.id ? 'Installing…' : 'Install'}
                  </Button>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {nothing ? (
        <EmptyState
          title={query !== '' ? `Nothing matches “${query}”` : filter === 'Installed' ? 'Nothing is installed yet' : 'No XOs here yet'}
        >
          {query !== ''
            ? 'Try different words, or clear the search.'
            : 'XOs appear here when they are published to this workspace, or when you build one from your own document with + Create XO.'}
        </EmptyState>
      ) : null}
      {filter === 'All' || filter === 'Made by me' ? <XoDrafts workspace={props.workspace} onOpen={setEditing} /> : null}
      {customising !== undefined ? <ProblemNotice problem={customising} /> : null}
      {filter === 'All' ? (
        <StarterXos workspace={props.workspace} query={query} onAdded={library.reload} onCustomise={(id) => void customise(id)} />
      ) : null}
      {filter === 'All' ? <OtherRegistries workspace={props.workspace} local={loaded?.items ?? []} onChanged={library.reload} /> : null}
      <p className="muted small">
        This library is this workspace&apos;s own registry: there is no public catalog, price or rating. A signature entry is shown as
        present, never as verified, because XO cannot check who signed a package. A benchmark score comes from runs the publisher recorded;
        XO does not record who ran them. “On your model” is different: XO ran the XO’s own tests on this workspace’s model itself, with the
        XO and without it.
      </p>
    </section>
  );
}

/** X19: where a search found each word in an XO, in words. */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  name: 'its name',
  domain: 'what it covers',
  scope: 'its scope',
  tags: 'its tags',
  capability: 'what it can do',
  capabilityDescription: 'what it can do',
  decision: 'a decision it makes',
  knowledge: 'what it knows',
  test: 'what its tests cover',
  workflow: 'its workflows',
  description: 'its description',
};

/** X19: why a search found this XO, and what ranks it: the words it matched, its trust here, and its fit with your model. */
function WhyFound(props: { name: string; hit: LibrarySearchHit }) {
  const { hit } = props;
  return (
    <ul className="bare-list small" aria-label={`Why ${props.name} was found`}>
      {hit.byName && hit.matched.length === 0 ? <li>Its name or author matches what you searched for.</li> : null}
      {hit.matched.map((m) => (
        <li key={m.term}>
          “{m.term}” in {FIELD_WORDS[m.field] ?? m.field}
          {m.in !== '' ? `: ${m.in}` : ''}
        </li>
      ))}
      <li className="muted">Trust here: {hit.trust.because.join('; ')}.</li>
      <li className="muted">Fit: {hit.fit.because.join('; ')}.</li>
    </ul>
  );
}

/** X23: what installing an XO brings with it, for the person to agree to (or why it cannot be installed as things are). */
function InstallConfirm(props: {
  name: string;
  plan: InstallPlanView;
  relock: boolean;
  busy: boolean;
  onInstall: () => void;
  onRelock: () => void;
  onCancel: () => void;
}) {
  const { plan } = props;
  const toInstall = plan.dependencies.filter((d) => d.state === 'to_install');
  const already = plan.dependencies.filter((d) => d.state !== 'to_install');
  return (
    <div className="xo-details" role="region" aria-label={`Installing ${props.name}`}>
      {plan.problem !== undefined ? (
        <>
          <p className="notice notice-warning small" role="alert">
            {props.name} can’t be installed as things are: {plan.problem}
          </p>
          <div className="row">
            <Button variant="secondary" onClick={props.onCancel}>
              Close
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="small">
            {toInstall.length === 0
              ? `Everything ${props.name} needs is already installed.`
              : `Installing ${props.name} also installs ${toInstall.length === 1 ? 'the XO it needs' : `the ${toInstall.length} XOs it needs`}:`}
          </p>
          {toInstall.length > 0 ? (
            <ul className="bare-list small" aria-label={`XOs ${props.name} needs`}>
              {toInstall.map((d) => (
                <li key={d.name}>
                  {d.name} <span className="mono">{d.version}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {already.length > 0 ? (
            <p className="muted small">Already installed: {already.map((d) => `${d.name} ${d.version}`).join(', ')}.</p>
          ) : null}
          {plan.skippedOptional.length > 0 ? (
            <p className="muted small">
              Left out (it can do without them): {plan.skippedOptional.map((s) => `${s.name} (${s.reason})`).join('; ')}.
            </p>
          ) : null}
          <p className="muted small">
            {plan.lock === 'followed'
              ? `These are the versions recorded when ${props.name} was first installed here, so it installs exactly as it did then.`
              : plan.lock === 'renewed'
                ? 'Chosen afresh: the newest versions that fit. XO records them in place of the earlier ones.'
                : 'XO records these versions, so installing it again later gives exactly the same.'}
          </p>
          <div className="row">
            <Button variant="primary" onClick={props.onInstall} disabled={props.busy}>
              {props.busy ? 'Installing…' : toInstall.length === 0 ? 'Install' : 'Install all'}
            </Button>
            {plan.lock === 'followed' ? (
              <Button variant="quiet" onClick={props.onRelock} disabled={props.busy}>
                Use the newest versions instead
              </Button>
            ) : null}
            <Button variant="quiet" onClick={props.onCancel} disabled={props.busy}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function PackageDetails(props: {
  workspaceId: string;
  id: string;
  name: string;
  canRun: boolean;
  cannotRunWhy: string | undefined;
  onTested: () => void;
}) {
  const { client } = useSession();
  const detail = useLoad(() => client.getLibraryPackage(props.workspaceId, props.id), [client, props.workspaceId, props.id]);
  const d: LibraryDetail | undefined = loadedValue(detail.state);
  return (
    <div className="xo-details" role="region" aria-label="Package details">
      {detail.state.phase === 'loading' ? <Skeleton label="Loading details" rows={2} /> : null}
      {detail.state.phase === 'error' ? <ProblemNotice problem={detail.state.problem} onRetry={detail.reload} /> : null}
      {d !== undefined ? (
        <>
          {Object.keys(d.byCategory).length === 0 ? (
            <p className="muted small">No benchmark scores recorded.</p>
          ) : (
            <ul className="bare-list small" aria-label="Latest score per category">
              {Object.entries(d.byCategory).map(([cat, score]) => (
                <li key={cat} className="row between">
                  <span>{cat.replace(/_/g, ' ')}</span>
                  <span className="mono">{score}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">
            {d.runs} {d.runs === 1 ? 'run' : 'runs'} recorded.{' '}
            {d.signers.length === 0
              ? 'No signature entries.'
              : `Signature entries from ${d.signers.length} ${d.signers.length === 1 ? 'signer' : 'signers'} are present but not checked.`}
          </p>
          <SuiteOnYourModel
            workspaceId={props.workspaceId}
            packageId={props.id}
            packageName={props.name}
            latest={d.onYourModel}
            running={d.suiteRunning}
            canRun={props.canRun && d.installable}
            cannotRunWhy={props.cannotRunWhy ?? (d.installable ? undefined : 'The original package file was not kept for this XO')}
            onFinished={() => {
              detail.reload();
              props.onTested();
            }}
          />
          {d.installable ? (
            <ModelPortability
              key={`${props.id}:${d.onYourModel?.runId ?? ''}`}
              workspaceId={props.workspaceId}
              packageId={props.id}
              packageName={props.name}
              canRun={props.canRun}
              cannotRunWhy={props.cannotRunWhy}
              onTested={() => {
                detail.reload();
                props.onTested();
              }}
            />
          ) : null}
          {d.installable ? null : (
            <p className="notice notice-warning small">
              The original package file was not kept for this XO, so it cannot be installed from here. Publish it again to make it
              installable.
            </p>
          )}
        </>
      ) : null}
    </div>
  );
}
