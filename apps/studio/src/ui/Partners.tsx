/**
 * M10 — the partner channel in Studio. An organisation's owners offer a firm an agreement (the catalogue's commission, the name prefix
 * it publishes under, how long), give the firm its id and one-time code, see who signed for it and the XOs it publishes, and end it.
 * A firm signs the agreement from its own server, then — as a partner of that catalogue — prices the XOs it resells and sees their
 * sales and what its people are owed.
 */
import { useState } from 'react';
import { can } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import { formatMinor, priceWords, type HostedRegistry, type PartnerAgreement } from '../platform/wire-registries';
import { LicenseEditor } from './CatalogueSales';
import { ConfirmButton, DataTable, Disclosure, Field, TextField } from './kit';
import { Badge, Button, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const pct = (bps: number) => `${(bps / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;
const STATE_WORDS = { offered: 'Waiting for their signature', in_force: 'In force', ended: 'Ended' } as const;
const STATE_TONE = { offered: 'neutral', in_force: 'success', ended: 'neutral' } as const;

export function CataloguePartners(props: { orgId: string }) {
  const { client } = useSession();
  const list = useLoad(() => client.cataloguePartners(props.orgId), [client, props.orgId]);
  const [partner, setPartner] = useState('');
  const [commission, setCommission] = useState('20');
  const [namespace, setNamespace] = useState('');
  const [months, setMonths] = useState('12');
  const [made, setMade] = useState<{ agreementId: string; code: string; partner: string } | undefined>(undefined);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const rows = loadedValue(list.state) ?? [];
  const c = Number(commission);
  const m = Number(months);
  const ns = namespace.trim().toLowerCase();
  const errors = {
    commission: Number.isFinite(c) && c >= 0 && c <= 90 ? undefined : 'From 0 to 90 percent.',
    namespace:
      ns === '' || (/^[a-z0-9][a-z0-9._-]{1,40}$/.test(ns) && /[-._]$/.test(ns))
        ? undefined
        : 'Lower case, ending in -, . or _ (e.g. lex-).',
    months: Number.isInteger(m) && m >= 1 && m <= 60 ? undefined : 'From 1 to 60 months.',
  };
  const ok = partner.trim() !== '' && ns !== '' && Object.values(errors).every((e) => e === undefined);
  const offer = async () => {
    setBusy('offer');
    setProblem(undefined);
    const r = await client.offerPartnerAgreement(props.orgId, {
      partner: partner.trim(),
      commissionBps: Math.round(c * 100),
      namespace: ns,
      months: m,
    });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setMade({ agreementId: r.value.agreement.agreementId, code: r.value.code, partner: partner.trim() });
    setPartner('');
    setNamespace('');
    list.reload();
  };
  const end = async (a: PartnerAgreement) => {
    setBusy(`end:${a.agreementId}`);
    setProblem(undefined);
    const r = await client.endPartnerAgreement(props.orgId, a.agreementId, (reason[a.agreementId] ?? '').trim());
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    list.reload();
  };
  if (list.state.phase === 'loading' && rows.length === 0) return <Skeleton label="Loading the partners" rows={2} />;
  if (list.state.phase === 'error') return <ProblemNotice problem={list.state.problem} onRetry={list.reload} />;
  return (
    <div className="stack" aria-label="Partners">
      <p className="small muted">
        Consultants and firms can write XOs and resell them through this catalogue under an agreement both sides sign: this catalogue keeps
        a share of each sale, and the firm publishes only under its own name prefix.
      </p>
      {rows.length === 0 ? (
        <p className="small muted">No partner yet.</p>
      ) : (
        <DataTable<PartnerAgreement>
          caption="Partner agreements"
          rows={rows}
          rowKey={(a) => a.agreementId}
          columns={[
            { id: 'firm', header: 'Partner', cell: (a) => a.partner, primary: true, sortValue: (a) => a.partner },
            { id: 'cut', header: 'Commission', cell: (a) => pct(a.terms.commissionBps), sortValue: (a) => a.terms.commissionBps },
            { id: 'ns', header: 'Publishes as', cell: (a) => <code>{a.terms.namespace}…</code> },
            { id: 'xos', header: 'XOs', cell: (a) => (a.xos.length === 0 ? 'none yet' : a.xos.join(', ')) },
            { id: 'until', header: 'Until', cell: (a) => formatWhen(a.terms.endsAt), sortValue: (a) => a.terms.endsAt },
            {
              id: 'state',
              header: 'State',
              cell: (a) => (
                <span>
                  <Badge tone={STATE_TONE[a.state]}>{STATE_WORDS[a.state]}</Badge>
                  {a.signedBy !== null ? <span className="small muted"> signed by {a.signedBy}</span> : null}
                </span>
              ),
              sortValue: (a) => a.state,
            },
          ]}
          rowAction={(a) =>
            a.state !== 'ended' ? (
              <span className="row">
                <input
                  aria-label={`Why the agreement with ${a.partner} ends`}
                  value={reason[a.agreementId] ?? ''}
                  maxLength={300}
                  placeholder="Why it ends"
                  onChange={(e) => setReason({ ...reason, [a.agreementId]: e.target.value })}
                />
                <ConfirmButton
                  variant="danger"
                  consequence={`${a.partner} can no longer publish or price here, and its XOs are no longer sold. Licences already bought stay in force.`}
                  confirmLabel="End the agreement"
                  disabledReason={(reason[a.agreementId] ?? '').trim().length < 3 ? 'Say why it ends first.' : undefined}
                  onConfirm={() => void end(a)}
                >
                  {busy === `end:${a.agreementId}` ? 'Ending…' : 'End it'}
                </ConfirmButton>
              </span>
            ) : null
          }
        />
      )}
      <Disclosure summary="Offer a firm an agreement">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) void offer();
          }}
        >
          <div className="row">
            <Field label="The firm">
              <TextField value={partner} maxLength={120} onChange={(e) => setPartner(e.target.value)} />
            </Field>
            <Field label="This catalogue keeps (%)" error={errors.commission}>
              <TextField inputMode="decimal" value={commission} onChange={(e) => setCommission(e.target.value)} />
            </Field>
            <Field label="Its XO names start with" hint="Only the firm publishes names with this prefix." error={errors.namespace}>
              <TextField value={namespace} maxLength={41} onChange={(e) => setNamespace(e.target.value)} placeholder="lex-" />
            </Field>
            <Field label="For (months)" error={errors.months}>
              <TextField inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
            </Field>
          </div>
          <div className="row">
            <Button type="submit" variant="primary" disabled={!ok} pending={busy === 'offer'}>
              Offer the agreement
            </Button>
          </div>
        </form>
      </Disclosure>
      {made !== undefined ? (
        <div className="notice notice-success small" role="status">
          <p>
            The agreement for {made.partner} is signed on this side. Give the firm this catalogue’s address, the agreement and the code —
            the code is not shown again. They sign it from their own XO server, under Library → Other XO registries → Join a catalogue as a
            partner.
          </p>
          <p>
            Agreement: <code className="mono">{made.agreementId}</code>
          </p>
          <p>
            Code: <code className="mono">{made.code}</code>
          </p>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

/** A firm signs an agreement it was offered, from its own server. */
export function JoinAsPartner(props: { workspace: Workspace; onJoined: () => void }) {
  const { client } = useSession();
  const [url, setUrl] = useState('');
  const [agreementId, setAgreementId] = useState('');
  const [code, setCode] = useState('');
  const [signedBy, setSignedBy] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [done, setDone] = useState<string | undefined>(undefined);
  const join = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.acceptPartnerAgreement(props.workspace.workspaceId, {
      url: url.trim(),
      agreementId: agreementId.trim(),
      code: code.trim(),
      signedBy: signedBy.trim(),
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setDone(
      `You are a partner of ${r.value.catalogue}: you publish XOs whose names start with "${r.value.terms.namespace}", and ${r.value.catalogue} keeps ${pct(r.value.terms.commissionBps)} of each sale, until ${r.value.terms.endsAt.slice(0, 10)}. Both sides have signed.`,
    );
    setUrl('');
    setAgreementId('');
    setCode('');
    props.onJoined();
  };
  return (
    <Disclosure summary="Join a catalogue as a partner">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void join();
        }}
      >
        <p className="small muted">
          A catalogue’s owners give you its address, an agreement and a code. XO checks they signed it, signs it for you with this server’s
          key, and connects the catalogue so you can publish and price your XOs there.
        </p>
        <Field label="The catalogue’s address">
          <TextField value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xo.acme.example/registry/v1/catalogues/…" />
        </Field>
        <div className="row">
          <Field label="Agreement">
            <TextField value={agreementId} onChange={(e) => setAgreementId(e.target.value)} placeholder="pag_…" />
          </Field>
          <Field label="Code">
            <TextField type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
        </div>
        <Field label="Signed for the firm by" hint="Your name and role, as it will stand on the agreement.">
          <TextField value={signedBy} maxLength={120} onChange={(e) => setSignedBy(e.target.value)} />
        </Field>
        <div className="row">
          <Button
            type="submit"
            variant="primary"
            disabled={url.trim() === '' || agreementId.trim() === '' || code.trim() === '' || signedBy.trim() === ''}
            pending={busy}
          >
            Sign the agreement
          </Button>
        </div>
        {done !== undefined ? (
          <p className="small" role="status">
            {done}
          </p>
        ) : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </form>
    </Disclosure>
  );
}

/** As a partner of a catalogue: the agreement, the XOs you resell and their prices, their sales, what your people are owed. */
export function PartnerPanel(props: { workspace: Workspace; registry: HostedRegistry }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const view = useLoad(() => client.partnerOverview(ws, props.registry.registryId), [client, ws, props.registry.registryId]);
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const v = loadedValue(view.state);
  if (view.state.phase === 'loading' && v === undefined) return <Skeleton label="Loading your partner business" rows={2} />;
  if (view.state.phase === 'error')
    return view.state.problem.status === 404 ? null : <ProblemNotice problem={view.state.problem} onRetry={view.reload} />;
  if (v === undefined) return null;
  const manages = can(props.workspace.role, 'manage');
  return (
    <section className="stack" aria-label={`Partner of ${props.registry.name}`}>
      <h5>As a partner of {props.registry.name}</h5>
      <p className="small">
        <Badge tone={v.state === 'in_force' ? 'success' : 'neutral'}>{STATE_WORDS[v.state]}</Badge> You publish XOs whose names start with{' '}
        <code>{v.terms.namespace}</code>; {props.registry.name} keeps {pct(v.terms.commissionBps)} of each sale, until{' '}
        {formatWhen(v.terms.endsAt)}.
      </p>
      {v.xos.length === 0 ? (
        <p className="small muted">You have published no XO here yet: publish one under your prefix below.</p>
      ) : (
        <ul className="bare-list stack small" aria-label={`Your XOs in ${props.registry.name}`}>
          {v.xos.map((x) => (
            <li key={x.name} className="stack">
              <div className="row between">
                <span>
                  <strong>{x.name}</strong> · {priceWords(x.license)}
                </span>
                {manages && v.state === 'in_force' ? (
                  <Button
                    variant="quiet"
                    aria-label={`Set the price of ${x.name}`}
                    onClick={() => setEditing(editing === x.name ? undefined : x.name)}
                  >
                    {editing === x.name ? 'Close' : 'Set the price'}
                  </Button>
                ) : null}
              </div>
              {editing === x.name ? (
                <LicenseEditor
                  name={x.name}
                  license={x.license}
                  save={(body) => client.setPartnerLicense(ws, props.registry.registryId, x.name, body)}
                  onSaved={() => {
                    setEditing(undefined);
                    view.reload();
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {v.orders.length > 0 ? (
        <ul className="bare-list small" aria-label={`Your sales in ${props.registry.name}`}>
          {v.orders.map((o) => (
            <li key={o.orderId}>
              {o.name} to {o.licensee}: {formatMinor(o.amount, o.currency)} · {o.status}
            </li>
          ))}
        </ul>
      ) : null}
      {v.balances.length > 0 ? (
        <ul className="bare-list small" aria-label={`What your people are owed by ${props.registry.name}`}>
          {v.balances.map((b) => (
            <li key={`${b.recipient}-${b.currency}`}>
              {b.recipient}: {formatMinor(b.owed, b.currency)} owed ({formatMinor(b.earned, b.currency)} earned,{' '}
              {formatMinor(b.paidOut, b.currency)} paid)
              {v.ledger === 'test' ? ' · test payments' : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
