/**
 * L6 — trust across the ecosystem, in Studio.
 *
 * - An organisation that hosts a catalogue vouches for signers (an author's or reviewer's public key) on the catalogue's trust list,
 *   revokes a key as retired (what it signed stays valid where it was installed) or compromised (nothing it signed is trusted
 *   anywhere), and says how long readers may rely on the list before reading it again.
 * - A workspace relies on connected catalogues' trust lists: the signers they vouch for then verify XOs here, as its own keys do. It
 *   sees, per list, whether it is still fresh (a list not read in time verifies nothing), reads one again, and stops relying on one.
 *   Its own signing keys are listed here too, and can be revoked.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { RevocationReason, TrustAnchorView, TrustRefresh, VouchedSignerView } from '../platform/wire-registries';
import { ConfirmButton, DataTable, Disclosure, Field, Select, TextArea, TextField } from './kit';
import { Badge, Button, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const DID = /^[A-Za-z0-9][A-Za-z0-9._:%@-]{0,255}$/;
const PEM = /^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----\s*$/;

function signerState(k: VouchedSignerView): { words: string; tone: 'success' | 'neutral' | 'warning' | 'danger' } {
  if (k.status === 'revoked')
    return k.revocation?.reason === 'retired' ? { words: 'Retired', tone: 'neutral' } : { words: 'Compromised', tone: 'danger' };
  return k.inForce ? { words: 'In force', tone: 'success' } : { words: `From ${formatWhen(k.notBefore)}`, tone: 'warning' };
}

const shortKey = (keyId: string) => `${keyId.replace(/^ed25519:/, '').slice(0, 12)}…`;

/** The organisation's side: the signers its catalogue vouches for. */
export function CatalogueSigners(props: { orgId: string }) {
  const { client } = useSession();
  const list = useLoad(() => client.catalogueSigners(props.orgId), [client, props.orgId]);
  const [did, setDid] = useState('');
  const [pem, setPem] = useState('');
  const [comment, setComment] = useState('');
  const [reason, setReason] = useState<Record<string, RevocationReason>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const [hours, setHours] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const view = loadedValue(list.state);
  if (list.state.phase === 'loading' && view === undefined) return <Skeleton label="Loading the signers" rows={2} />;
  if (list.state.phase === 'error') return <ProblemNotice problem={list.state.problem} onRetry={list.reload} />;
  if (view === undefined) return null;
  const errors = {
    did: did.trim() === '' || DID.test(did.trim()) ? undefined : 'An identity such as did:xo:jane.',
    pem:
      pem.trim() === '' || PEM.test(pem.trim())
        ? undefined
        : 'Paste the whole public key, from -----BEGIN PUBLIC KEY----- to its END line.',
  };
  const h = Number(hours ?? view.maxAgeHours);
  const hoursError = Number.isInteger(h) && h >= 1 && h <= 720 ? undefined : 'From 1 to 720 hours.';
  const first = !view.signers.some((k) => k.signerDid === did.trim());
  const run = async <T,>(
    key: string,
    f: () => Promise<{ ok: true; value: T } | { ok: false; problem: ApiProblem }>,
    done?: (v: T) => void,
  ) => {
    setBusy(key);
    setProblem(undefined);
    setSaid(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    done?.(r.value);
    list.reload();
  };
  return (
    <div className="stack" aria-label="Signers this catalogue vouches for">
      <p className="small muted">
        Workspaces that rely on this catalogue’s trust list accept XOs signed by the people you vouch for here, as if they had registered
        their keys themselves. They read the list again at least every {view.maxAgeHours} hours, so a key you revoke stops counting there
        within that time. List {view.sequence}.
      </p>
      {view.signers.length === 0 ? (
        <p className="small muted">You vouch for no one yet.</p>
      ) : (
        <DataTable<VouchedSignerView>
          caption="Signers this catalogue vouches for"
          rows={view.signers}
          rowKey={(k) => k.keyId}
          columns={[
            { id: 'who', header: 'Signer', cell: (k) => k.signerDid, primary: true, sortValue: (k) => k.signerDid },
            { id: 'key', header: 'Key', cell: (k) => <code className="mono">{shortKey(k.keyId)}</code> },
            {
              id: 'state',
              header: 'State',
              cell: (k) => {
                const st = signerState(k);
                return (
                  <span>
                    <Badge tone={st.tone}>{st.words}</Badge>
                    {k.revocation?.comment !== undefined ? <span className="small muted"> {k.revocation.comment}</span> : null}
                  </span>
                );
              },
              sortValue: (k) => `${k.status}${k.notBefore}`,
            },
            { id: 'note', header: 'Note', cell: (k) => k.comment ?? '' },
          ]}
          rowAction={(k) =>
            k.status === 'active' || k.revocation?.reason === 'retired' ? (
              <span className="row">
                {k.status === 'active' ? (
                  <select
                    aria-label={`Why ${k.signerDid}’s key is revoked`}
                    value={reason[k.keyId] ?? 'retired'}
                    onChange={(e) => setReason({ ...reason, [k.keyId]: e.target.value === 'compromised' ? 'compromised' : 'retired' })}
                  >
                    <option value="retired">No longer used (retired)</option>
                    <option value="compromised">Someone else may have it (compromised)</option>
                  </select>
                ) : null}
                <input
                  aria-label={`A note on revoking ${k.signerDid}’s key`}
                  value={why[k.keyId] ?? ''}
                  maxLength={300}
                  placeholder="Note (optional)"
                  onChange={(e) => setWhy({ ...why, [k.keyId]: e.target.value })}
                />
                {(() => {
                  const r: RevocationReason = k.status === 'revoked' ? 'compromised' : (reason[k.keyId] ?? 'retired');
                  return (
                    <ConfirmButton
                      variant="danger"
                      consequence={
                        r === 'retired'
                          ? `XOs ${k.signerDid} signed with this key stay trusted where they are installed; nothing new signed with it is.`
                          : `Nothing ${k.signerDid} signed with this key is trusted any more, wherever it is installed, once those workspaces read the list again.`
                      }
                      confirmLabel={r === 'retired' ? 'Retire the key' : 'Mark it compromised'}
                      onConfirm={() =>
                        void run(`revoke:${k.keyId}`, () =>
                          client.revokeVouchedSigner(props.orgId, k.keyId, r, (why[k.keyId] ?? '').trim()),
                        )
                      }
                    >
                      {busy === `revoke:${k.keyId}` ? 'Revoking…' : k.status === 'revoked' ? 'Found compromised' : 'Revoke'}
                    </ConfirmButton>
                  );
                })()}
              </span>
            ) : null
          }
        />
      )}
      <Disclosure summary="Vouch for a signer">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (did.trim() !== '' && pem.trim() !== '' && errors.did === undefined && errors.pem === undefined)
              void run(
                'vouch',
                () =>
                  client.vouchForSigner(props.orgId, {
                    signerDid: did.trim(),
                    publicKeyPem: pem.trim(),
                    ...(comment.trim() !== '' ? { comment: comment.trim() } : {}),
                  }),
                (k) => {
                  setSaid(
                    k.inForce
                      ? `${k.signerDid}’s key is on the list and in force now.`
                      : `${k.signerDid}’s new key is on the list; it is in force from ${formatWhen(k.notBefore)}.`,
                  );
                  setDid('');
                  setPem('');
                  setComment('');
                },
              );
          }}
        >
          <Field label="Their identity" hint="As it appears in the signatures they make, e.g. did:xo:jane." error={errors.did}>
            <TextField value={did} maxLength={256} onChange={(e) => setDid(e.target.value)} />
          </Field>
          <Field
            label="Their public key"
            hint="An Ed25519 public key in PEM form. Check it with them in person or on a call."
            error={errors.pem}
          >
            <TextArea value={pem} onChange={(e) => setPem(e.target.value)} />
          </Field>
          <Field label="How you checked it" optional>
            <TextField value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} />
          </Field>
          {!first && did.trim() !== '' ? (
            <p className="small muted" role="note">
              {did.trim()} already has a key on the list: a new one is in force only after {view.delayHours} hours, so a key added from a
              taken-over account cannot be used at once.
            </p>
          ) : null}
          <div className="row">
            <Button
              type="submit"
              variant="primary"
              disabled={did.trim() === '' || pem.trim() === '' || errors.did !== undefined || errors.pem !== undefined}
              pending={busy === 'vouch'}
            >
              Vouch for this key
            </Button>
          </div>
        </form>
      </Disclosure>
      <Disclosure summary="How long the list may be relied on">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (hoursError === undefined)
              void run(
                'hours',
                () => client.setTrustListMaxAge(props.orgId, h),
                () => setHours(undefined),
              );
          }}
        >
          <Field
            label="Hours"
            hint="Readers read the list again at half this; past it, a list they could not read verifies nothing."
            error={hoursError}
          >
            <TextField inputMode="numeric" value={hours ?? String(view.maxAgeHours)} onChange={(e) => setHours(e.target.value)} />
          </Field>
          <Button type="submit" disabled={hoursError !== undefined || h === view.maxAgeHours} pending={busy === 'hours'}>
            Save
          </Button>
        </form>
      </Disclosure>
      {said !== undefined ? (
        <p className="notice notice-success small" role="status">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function refreshWords(r: TrustRefresh): string {
  const parts = [`${r.anchor.catalogue.name}’s list ${r.anchor.sequence} is read.`];
  if (r.added > 0) parts.push(`${r.added} key${r.added === 1 ? '' : 's'} added.`);
  for (const k of r.revoked)
    parts.push(
      k.reason === 'retired'
        ? `${k.signerDid}’s key is retired: XOs installed before stay trusted, nothing new it signed is.`
        : `${k.signerDid}’s key is compromised: nothing it signed is trusted here any more.`,
    );
  if (r.added === 0 && r.revoked.length === 0) parts.push('Nothing changed.');
  return parts.join(' ');
}

/** A workspace's side: the trust lists it relies on, and its own signing keys. */
export function WorkspaceTrust(props: { workspace: Workspace }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const anchors = useLoad(() => client.trustAnchors(ws), [client, ws]);
  const registries = useLoad(() => client.hostedRegistries(ws), [client, ws]);
  const keys = useLoad(() => client.signingKeys(ws), [client, ws]);
  const [registryId, setRegistryId] = useState('');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const manages = can(props.workspace.role, 'manage');
  const authors = can(props.workspace.role, 'author');
  const rows = loadedValue(anchors.state) ?? [];
  const relied = new Set(rows.map((a) => a.registryId));
  const choices = (loadedValue(registries.state) ?? []).filter((r) => !relied.has(r.registryId) && r.withToken);
  const chosen = registryId !== '' && choices.some((r) => r.registryId === registryId) ? registryId : (choices[0]?.registryId ?? '');
  const run = async <T,>(
    key: string,
    f: () => Promise<{ ok: true; value: T } | { ok: false; problem: ApiProblem }>,
    done?: (v: T) => void,
  ) => {
    setBusy(key);
    setProblem(undefined);
    setSaid(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) {
      anchors.reload();
      return setProblem(r.problem);
    }
    done?.(r.value);
    anchors.reload();
    keys.reload();
  };
  const ownKeys = loadedValue(keys.state) ?? [];
  return (
    <div className="stack">
      <h3>Trust lists from catalogues</h3>
      <p className="small muted">
        A catalogue you rely on vouches for the people whose signatures it trusts. Their keys then verify XOs here as your own keys do —
        wherever the XO came from — for as long as the list is fresh. XO reads each list again on its own; a list it cannot read in time
        verifies nothing until it can, and a key the catalogue revokes stops counting at the next read.
      </p>
      {anchors.state.phase === 'loading' && rows.length === 0 ? (
        <Skeleton label="Loading the trust lists" rows={1} />
      ) : anchors.state.phase === 'error' ? (
        <ProblemNotice problem={anchors.state.problem} onRetry={anchors.reload} />
      ) : rows.length === 0 ? (
        <p className="small muted">This workspace relies on no catalogue’s trust list.</p>
      ) : (
        <DataTable<TrustAnchorView>
          caption="Trust lists this workspace relies on"
          rows={rows}
          rowKey={(a) => a.anchorId}
          columns={[
            { id: 'cat', header: 'Catalogue', cell: (a) => a.catalogue.name, primary: true, sortValue: (a) => a.catalogue.name },
            {
              id: 'state',
              header: 'State',
              cell: (a) => (
                <span>
                  {a.stale ? <Badge tone="danger">Out of date — verifies nothing</Badge> : <Badge tone="success">Fresh</Badge>}
                  <span className="small muted">
                    {' '}
                    list {a.sequence}, read {formatWhen(a.fetchedAt)}
                  </span>
                  {a.lastError !== undefined ? <span className="small danger-text"> Last read failed: {a.lastError.message}</span> : null}
                </span>
              ),
              sortValue: (a) => (a.stale ? 0 : 1),
            },
            {
              id: 'who',
              header: 'Vouches for',
              cell: (a) => {
                const live = a.signers.filter((k) => k.status === 'active');
                const gone = a.signers.length - live.length;
                return (
                  <span>
                    {live.length === 0 ? 'no one in force' : [...new Set(live.map((k) => k.signerDid))].join(', ')}
                    {gone > 0 ? <span className="small muted"> ({gone} revoked)</span> : null}
                  </span>
                );
              },
            },
          ]}
          rowAction={(a) => (
            <span className="row">
              <Button
                disabled={!authors}
                title={authors ? undefined : whyNot(props.workspace.role, 'author', 'reading a trust list again')}
                pending={busy === `read:${a.anchorId}`}
                onClick={() =>
                  void run(
                    `read:${a.anchorId}`,
                    () => client.refreshTrustAnchor(ws, a.anchorId),
                    (r) => setSaid(refreshWords(r)),
                  )
                }
              >
                Read it again
              </Button>
              {manages ? (
                <ConfirmButton
                  variant="danger"
                  consequence={`The people ${a.catalogue.name} vouches for no longer verify XOs here, unless you registered their keys yourself. XOs that relied on them stop deciding.`}
                  confirmLabel="Stop relying on it"
                  onConfirm={() =>
                    void run(
                      `remove:${a.anchorId}`,
                      () => client.removeTrustAnchor(ws, a.anchorId),
                      () => setSaid(`This workspace no longer relies on ${a.catalogue.name}’s trust list.`),
                    )
                  }
                >
                  {busy === `remove:${a.anchorId}` ? 'Removing…' : 'Stop relying on it'}
                </ConfirmButton>
              ) : null}
            </span>
          )}
        />
      )}
      {manages ? (
        choices.length === 0 ? (
          <p className="small muted">
            To rely on another catalogue’s trust list, connect it first with a token, under Library → Other XO registries.
          </p>
        ) : (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (chosen !== '')
                void run(
                  'add',
                  () => client.addTrustAnchor(ws, chosen),
                  (a) =>
                    setSaid(
                      `This workspace now relies on ${a.catalogue.name}’s trust list (list ${a.sequence}, ${a.signers.filter((k) => k.status === 'active').length} key${a.signers.length === 1 ? '' : 's'} in it). Its signature was checked against the keys it names, which are now pinned: later lists must be signed by one of them.`,
                    ),
                );
            }}
          >
            <Field label="Rely on the trust list of">
              <Select
                value={chosen}
                onChange={(e) => setRegistryId(e.target.value)}
                options={choices.map((r) => ({ value: r.registryId, label: r.name }))}
              />
            </Field>
            <Button type="submit" variant="primary" pending={busy === 'add'}>
              Rely on its list
            </Button>
          </form>
        )
      ) : (
        <p className="small muted">{whyNot(props.workspace.role, 'manage', 'relying on a catalogue’s trust list')}</p>
      )}

      <h3>Signing keys registered here</h3>
      {keys.state.phase === 'loading' && ownKeys.length === 0 ? (
        <Skeleton label="Loading the signing keys" rows={1} />
      ) : keys.state.phase === 'error' ? (
        <ProblemNotice problem={keys.state.problem} onRetry={keys.reload} />
      ) : ownKeys.length === 0 ? (
        <p className="small muted">
          No key is registered in this workspace. An author or reviewer registers their own from an XO they sign, in the XO editor.
        </p>
      ) : (
        <DataTable
          caption="Signing keys registered in this workspace"
          rows={ownKeys}
          rowKey={(k) => k.keyId}
          columns={[
            { id: 'who', header: 'Signer', cell: (k) => k.signerDid, primary: true, sortValue: (k) => k.signerDid },
            { id: 'key', header: 'Key', cell: (k) => <code className="mono">{shortKey(k.keyId)}</code> },
            {
              id: 'state',
              header: 'State',
              cell: (k) =>
                k.status === 'revoked' ? (
                  <Badge tone="neutral">Revoked</Badge>
                ) : k.inForce ? (
                  <Badge tone="success">In force</Badge>
                ) : (
                  <Badge tone="warning">From {formatWhen(k.notBefore)}</Badge>
                ),
            },
          ]}
          rowAction={(k) =>
            k.status === 'active' && manages ? (
              <ConfirmButton
                variant="danger"
                consequence={`Nothing ${k.signerDid} signed with this key verifies here any more, unless a trust list you rely on vouches for it.`}
                confirmLabel="Revoke the key"
                onConfirm={() =>
                  void run(
                    `key:${k.keyId}`,
                    () => client.revokeSigningKey(ws, k.keyId),
                    () => setSaid(`${k.signerDid}’s key is revoked here.`),
                  )
                }
              >
                {busy === `key:${k.keyId}` ? 'Revoking…' : 'Revoke'}
              </ConfirmButton>
            ) : null
          }
        />
      )}
      {said !== undefined ? (
        <p className="notice notice-success small" role="status">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
