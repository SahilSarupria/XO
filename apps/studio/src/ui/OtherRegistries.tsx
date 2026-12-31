/**
 * X4 — other XO servers' catalogues, from the Library: connect one (with the token its organisation gave you), search it by what
 * you need done, bring an XO in and install it (with the XOs it needs), see and take newer versions of what is installed, and
 * publish this workspace's XOs to it. Everything brought in is checked by this server before it is added; installing is the
 * ordinary install, with its recorded versions.
 *
 * X5: a paid XO shows its price, what its license allows and who is paid. An admin orders a license (seats, and who it is for);
 * it is paid at once on a server taking test payments, or at the payment page its catalogue gives, and checked here when issued.
 * A licensed XO is brought in as any other.
 *
 * X6: each XO shows the score standing for it and how far it can be trusted; its history and challenges, and a challenge of your
 * own, are a click away. Publishers publish the score their own suite run measured. A connection made with a runner token lists the
 * challenges waiting and re-runs them, step by step.
 *
 * M10: a firm signs a catalogue's partner agreement here; as a partner it prices the XOs it resells and sees their sales.
 *
 * X20: an XO mirrored from another catalogue says where it came from; any connection can be checked against the protocol's Registry
 * conformance suite.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import { formatMinor, priceWords, type HostedRegistry, type RemoteXo, type WorkspaceLicense } from '../platform/wire-registries';
import { allowsWords, splitWords } from './CatalogueSales';
import { BeARunner, LazyDisclosure, RunnerPanel, ScoreDetails, ScoreLine } from './ScoreChecks';
import { ConformanceCheck } from './Federation';
import { JoinAsPartner, PartnerPanel } from './Partners';
import type { LibraryItem } from '../platform/wire-studio';
import { Badge, Button, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';
import { Disclosure } from './kit';

export function OtherRegistries(props: { workspace: Workspace; local: readonly LibraryItem[]; onChanged: () => void }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const registries = useLoad(() => client.hostedRegistries(ws), [client, ws]);
  const licenses = useLoad(() => client.workspaceLicenses(ws), [client, ws]);
  const agreements = useLoad(() => client.signedAgreements(ws), [client, ws]);
  const partnerOf = new Set((loadedValue(agreements.state) ?? []).map((a) => a.registryId));
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const manages = can(props.workspace.role, 'manage');
  const list = loadedValue(registries.state) ?? [];

  if (registries.state.phase === 'loading') return <Skeleton label="Loading other registries" rows={1} />;
  // a server without hosted-registry support says nothing here
  if (registries.state.phase === 'error')
    return registries.state.problem.status === 404 ? null : (
      <ProblemNotice problem={registries.state.problem} onRetry={registries.reload} />
    );

  const connect = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.connectHostedRegistry(ws, url.trim(), token.trim());
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setUrl('');
    setToken('');
    registries.reload();
  };

  return (
    <section className="starters" aria-labelledby="other-registries-h">
      <h3 id="other-registries-h" className="starters-h">
        Other XO registries
      </h3>
      <p className="muted small">
        Another organization’s XO server can share its catalogue with you. XO checks everything it brings in before it is added here, and
        you install it as any XO in this library.
      </p>
      {list.map((r) => (
        <RegistryCard
          key={r.registryId}
          workspace={props.workspace}
          registry={r}
          local={props.local}
          licenses={(loadedValue(licenses.state) ?? []).filter((l) => l.registryId === r.registryId)}
          partner={partnerOf.has(r.registryId)}
          onLicensed={licenses.reload}
          onChanged={props.onChanged}
          onRemoved={registries.reload}
        />
      ))}
      {manages ? (
        <Disclosure summary="Connect a catalogue">
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void connect();
            }}
          >
            <label className="small">
              Its address{' '}
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://xo.partner.example/registry/v1/catalogues/…"
                aria-label="Catalogue address"
              />
            </label>
            <label className="small">
              Token (if it is private){' '}
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                aria-label="Registry token"
                autoComplete="off"
              />
            </label>
            <div className="row">
              <Button type="submit" variant="primary" disabled={url.trim() === ''} pending={busy}>
                Connect
              </Button>
            </div>
          </form>
        </Disclosure>
      ) : list.length === 0 ? (
        <p className="muted small">{whyNot(props.workspace.role, 'manage', 'connecting another registry')}</p>
      ) : null}
      {manages ? <BeARunner workspace={props.workspace} /> : null}
      {manages ? (
        <JoinAsPartner
          workspace={props.workspace}
          onJoined={() => {
            registries.reload();
            agreements.reload();
          }}
        />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function RegistryCard(props: {
  workspace: Workspace;
  registry: HostedRegistry;
  local: readonly LibraryItem[];
  licenses: readonly WorkspaceLicense[];
  /** M10: this workspace is a partner of this catalogue. */
  partner: boolean;
  onLicensed: () => void;
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const r = props.registry;
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState<string | undefined>(undefined);
  const found = useLoad(
    () =>
      query === undefined
        ? Promise.resolve({ ok: true as const, value: [] as RemoteXo[] })
        : client.hostedRegistryXos(ws, r.registryId, query),
    [client, ws, r.registryId, query],
  );
  const updates = useLoad(() => client.registryUpdates(ws, r.registryId), [client, ws, r.registryId]);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [done, setDone] = useState<string | undefined>();
  const [publishing, setPublishing] = useState('');
  const [buying, setBuying] = useState<string | undefined>(undefined);
  const licenseOf = (name: string): WorkspaceLicense | undefined => {
    const mine = props.licenses.filter((l) => l.name === name);
    return mine.find((l) => l.status === 'paid') ?? mine.find((l) => l.status === 'pending');
  };
  const check = async (l: WorkspaceLicense) => {
    setBusy(`check:${l.orderId}`);
    setProblem(undefined);
    setDone(undefined);
    const c = await client.checkLicense(ws, l.orderId);
    setBusy(undefined);
    if (!c.ok) return setProblem(c.problem);
    setDone(
      c.value.status === 'paid'
        ? `The license for ${l.name} is paid. You can bring it in now.`
        : `${r.name} has not had the payment for ${l.name} yet.`,
    );
    props.onLicensed();
  };
  const authors = can(props.workspace.role, 'author');
  const manages = can(props.workspace.role, 'manage');

  const bringIn = async (name: string, version: string, verb: 'installed' | 'updated') => {
    setBusy(`${name}@${version}`);
    setProblem(undefined);
    setDone(undefined);
    const got = await client.fetchFromRegistry(ws, r.registryId, name, version);
    if (!got.ok) {
      setBusy(undefined);
      return setProblem(got.problem);
    }
    const inst = await client.installPackage(ws, got.value.root.packageId);
    setBusy(undefined);
    if (!inst.ok) return setProblem(inst.problem);
    const with_ = got.value.dependencies.filter((d) => d.state === 'fetched');
    setDone(`${name} ${version} is ${verb}${with_.length > 0 ? `, with ${with_.map((d) => `${d.name} ${d.version}`).join(', ')}` : ''}.`);
    found.reload();
    updates.reload();
    props.onChanged();
  };
  const publish = async () => {
    setBusy('publish');
    setProblem(undefined);
    setDone(undefined);
    const item = props.local.find((i) => i.id === publishing);
    const p = await client.publishToRegistry(ws, r.registryId, publishing);
    setBusy(undefined);
    if (!p.ok) return setProblem(p.problem);
    setDone(
      p.value.alreadyPublished
        ? `${item?.name ?? 'It'} was already in ${r.name}.`
        : `${item?.name ?? 'It'} ${item?.version ?? ''} is published to ${r.name}.`,
    );
    setPublishing('');
  };
  const publishScore = async () => {
    setBusy('score');
    setProblem(undefined);
    setDone(undefined);
    const item = props.local.find((i) => i.id === publishing);
    const p = await client.publishScore(ws, r.registryId, publishing);
    setBusy(undefined);
    if (!p.ok) return setProblem(p.problem);
    setDone(
      `${item?.name ?? 'Its'} score is published to ${r.name}: ${p.value.withXo}% with it${p.value.alone !== null ? `, ${p.value.alone}% alone` : ''} on ${p.value.model} (self-reported until an independent runner re-runs it).`,
    );
  };
  const remove = async () => {
    setBusy('remove');
    const x = await client.disconnectHostedRegistry(ws, r.registryId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    props.onRemoved();
  };

  const results = loadedValue(found.state) ?? [];
  const ups = loadedValue(updates.state) ?? [];
  return (
    <div className="xoi-card stack" role="region" aria-label={`Registry ${r.name}`}>
      <div className="row between">
        <h4>{r.name}</h4>
        <Badge tone="neutral">{r.visibility === 'public' ? 'Public' : 'Private'}</Badge>
      </div>
      <p className="small muted mono">{r.url}</p>
      {ups.length > 0 ? (
        <ul className="bare-list small" aria-label={`Updates from ${r.name}`}>
          {ups.map((u) => (
            <li key={u.name} className="row">
              <span>
                {u.name} {u.installed} → <strong>{u.available}</strong>
              </span>
              {authors ? (
                <Button pending={busy === `${u.name}@${u.available}`} onClick={() => void bringIn(u.name, u.available, 'updated')}>
                  Update
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="row"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(draft.trim());
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="What do you need done?"
          aria-label={`Search ${r.name}`}
        />
        <Button variant="quiet" type="submit">
          Search
        </Button>
      </form>
      {found.state.phase === 'error' ? <ProblemNotice problem={found.state.problem} onRetry={found.reload} /> : null}
      {query !== undefined && found.state.phase !== 'loading' && results.length === 0 && found.state.phase !== 'error' ? (
        <p className="muted small">Nothing in {r.name} matches that.</p>
      ) : null}
      {results.length > 0 ? (
        <ul className="bare-list stack" aria-label={`Found in ${r.name}`}>
          {results.map((x) => {
            const paidFor = x.license.licenseType !== 'free';
            const lic = paidFor ? licenseOf(x.name) : undefined;
            const usable = !paidFor || x.here || lic?.status === 'paid';
            return (
              <li key={x.id} className="stack">
                <div className="row between">
                  <span>
                    <strong>{x.name}</strong> <span className="mono small">{x.version}</span>
                    {x.summary !== null ? <span className="small muted"> — {x.summary}</span> : null}
                    {x.needs.length > 0 ? <span className="small muted"> · needs {x.needs.join(', ')}</span> : null}
                    {!x.signed ? <span className="small muted"> · not signed</span> : null}
                    {paidFor ? <span className="small"> · {priceWords(x.license)}</span> : null}
                    {x.mirroredFrom !== undefined ? <span className="small muted"> · mirrored from {x.mirroredFrom}</span> : null}
                    {lic?.status === 'paid' ? (
                      <>
                        {' '}
                        <Badge tone="success">{lic.test ? 'Licensed (test)' : 'Licensed'}</Badge>
                      </>
                    ) : null}
                  </span>
                  {authors && usable ? (
                    <Button
                      aria-label={`Bring in and install ${x.name} ${x.version}`}
                      pending={busy === `${x.name}@${x.version}`}
                      onClick={() => void bringIn(x.name, x.version, 'installed')}
                    >
                      {x.here ? 'Install' : 'Bring in and install'}
                    </Button>
                  ) : null}
                  {!usable && lic?.status === 'pending' ? (
                    <span className="row">
                      {lic.checkoutUrl !== undefined ? (
                        <a className="small" href={lic.checkoutUrl} target="_blank" rel="noopener noreferrer">
                          Pay {formatMinor(lic.amount, lic.currency)}
                        </a>
                      ) : null}
                      {authors ? (
                        <Button variant="quiet" pending={busy === `check:${lic.orderId}`} onClick={() => void check(lic)}>
                          Check payment
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                  {!usable && lic === undefined && manages ? (
                    <Button aria-label={`Buy a license for ${x.name}`} onClick={() => setBuying(buying === x.name ? undefined : x.name)}>
                      {buying === x.name ? 'Close' : 'Buy a license'}
                    </Button>
                  ) : null}
                </div>
                <ScoreLine scores={x.scores} />
                <LazyDisclosure summary={`Scores and challenges for ${x.name}`}>
                  {() => <ScoreDetails workspace={props.workspace} registry={r} xo={x} />}
                </LazyDisclosure>
                {!usable && lic === undefined && !manages ? (
                  <p className="small muted">{whyNot(props.workspace.role, 'manage', 'buying a license')}</p>
                ) : null}
                {buying === x.name ? (
                  <BuyLicense
                    workspace={props.workspace}
                    registry={r}
                    xo={x}
                    onOrdered={(l) => {
                      setBuying(undefined);
                      setDone(
                        l.status === 'paid'
                          ? `${x.name} is licensed to ${l.licensee}${l.test ? ' (a test payment: nothing was charged)' : ''}. You can bring it in now.`
                          : `Your order for ${x.name} is waiting for payment: pay at ${r.name}’s payment page, then check the payment.`,
                      );
                      props.onLicensed();
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {manages && r.withToken && props.local.length > 0 ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void publish();
          }}
        >
          <label className="small">
            Publish{' '}
            <select value={publishing} onChange={(e) => setPublishing(e.target.value)} aria-label={`XO to publish to ${r.name}`}>
              <option value="">choose an XO</option>
              {props.local.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} {i.version}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={publishing === ''} pending={busy === 'publish'}>
            Publish to {r.name}
          </Button>
          <Button variant="quiet" disabled={publishing === ''} pending={busy === 'score'} onClick={() => void publishScore()}>
            Publish its score
          </Button>
        </form>
      ) : null}
      {r.access === 'runner' ? <RunnerPanel workspace={props.workspace} registry={r} /> : null}
      {props.partner ? <PartnerPanel workspace={props.workspace} registry={r} /> : null}
      {authors ? <ConformanceCheck workspaceId={ws} registry={r} /> : null}
      {props.licenses.length > 0 ? (
        <ul className="bare-list small" aria-label={`Licenses from ${r.name}`}>
          {props.licenses.map((l) => (
            <li key={l.orderId} className="row">
              <span>
                {l.name}: {l.seats === null ? 'for your organization' : `${l.seats} seat${l.seats === 1 ? '' : 's'}`},{' '}
                {formatMinor(l.amount, l.currency)}
              </span>
              <Badge tone={l.status === 'paid' ? 'success' : l.status === 'pending' ? 'neutral' : 'warning'}>
                {l.status === 'paid'
                  ? l.test
                    ? 'Paid (test)'
                    : 'Paid'
                  : l.status === 'pending'
                    ? 'Waiting for payment'
                    : l.status === 'cancelled'
                      ? 'Lapsed'
                      : l.status === 'refunded'
                        ? 'Refunded'
                        : 'Revoked'}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {done !== undefined ? (
        <p className="small" role="status">
          {done}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {manages ? (
        <div className="row">
          <Button variant="quiet" pending={busy === 'remove'} onClick={() => void remove()}>
            Disconnect {r.name}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function BuyLicense(props: { workspace: Workspace; registry: HostedRegistry; xo: RemoteXo; onOrdered: (l: WorkspaceLicense) => void }) {
  const { client } = useSession();
  const l = props.xo.license;
  const perSeat = l.licenseType === 'commercial_per_seat';
  const [seats, setSeats] = useState('1');
  const [licensee, setLicensee] = useState(props.workspace.name ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const n = Number(seats);
  const max = l.maxSeats ?? 1000;
  const seatsOk = !perSeat || (Number.isInteger(n) && n >= 1 && n <= max);
  const total = l.price === null ? undefined : l.price.amount * (perSeat ? (seatsOk ? n : 0) : 1);
  const order = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.orderLicense(props.workspace.workspaceId, props.registry.registryId, {
      name: props.xo.name,
      licensee: licensee.trim(),
      ...(perSeat ? { seats: n } : {}),
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    props.onOrdered(r.value);
  };
  return (
    <form
      className="stack xoi-card"
      aria-label={`Buy a license for ${props.xo.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (seatsOk && licensee.trim() !== '') void order();
      }}
    >
      <p className="small">{allowsWords(l)}</p>
      {l.royaltySplit.length > 0 ? <p className="small muted">What you pay goes to: {splitWords(l)}.</p> : null}
      <div className="row">
        {perSeat ? (
          <label className="small">
            Seats{' '}
            <input
              inputMode="numeric"
              value={seats}
              onChange={(e) => setSeats(e.target.value)}
              aria-label="Seats"
              aria-describedby={`seats-hint-${props.xo.id}`}
              aria-invalid={!seatsOk || undefined}
            />
          </label>
        ) : null}
        <label className="small">
          Licensed to <input value={licensee} maxLength={120} onChange={(e) => setLicensee(e.target.value)} aria-label="Licensed to" />
        </label>
      </div>
      {perSeat ? (
        <p id={`seats-hint-${props.xo.id}`} className="small muted">
          Each workspace that uses it takes a seat; at most {max} in one order.
        </p>
      ) : null}
      <div className="row">
        <Button type="submit" variant="primary" disabled={!seatsOk || licensee.trim() === ''} pending={busy}>
          {total !== undefined && l.price !== null ? `Order for ${formatMinor(total, l.price.currency)}` : 'Order the license'}
        </Button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </form>
  );
}
