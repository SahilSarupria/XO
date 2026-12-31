/**
 * X5 — what an organisation's XO catalogue sells and what it owes. For each XO: its license (free, per seat, or for a whole
 * organisation), what the license allows, and who is paid what share of each sale. The orders other servers made, each revocable or
 * refundable. The settlement ledger, checked as it is read, with what each contributor has earned, been paid and is still owed, and
 * a payout recorded by an owner once the money is sent. Nothing here moves money: payments go through the payment provider, and
 * payouts are made outside XO and recorded here.
 */
import { useState } from 'react';
import type { ApiProblem, Result, XoClient } from '../platform/client';
import {
  formatMinor,
  minorUnits,
  priceWords,
  type CatalogueSales as Sales,
  type LicenseType,
  type RoyaltyRole,
  type SaleOrder,
  type XoLicense,
} from '../platform/wire-registries';
import { Banner, Checkbox, ConfirmButton, DataTable, Field, Select, TextField } from './kit';
import { Badge, Button, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const TYPE_WORDS: Readonly<Record<LicenseType, string>> = {
  free: 'Free',
  commercial_per_seat: 'Paid, per seat',
  commercial_org: 'Paid, for a whole organization',
};
const ROLE_WORDS: Readonly<Record<RoyaltyRole, string>> = {
  primary_author: 'Author',
  co_author: 'Co-author',
  reviewer: 'Reviewer',
  dataset_contributor: 'Data contributor',
  platform: 'Platform',
};
const STATUS_WORDS = {
  pending: 'Waiting for payment',
  paid: 'Paid',
  cancelled: 'Lapsed',
  refunded: 'Refunded',
  revoked: 'Revoked',
} as const;
const STATUS_TONE = { pending: 'neutral', paid: 'success', cancelled: 'neutral', refunded: 'warning', revoked: 'warning' } as const;

/** What a license allows, in a sentence. */
export function allowsWords(l: Pick<XoLicense, 'terms'>): string {
  const t = l.terms;
  if (t === null) return 'No terms set.';
  const yes = [
    t.redistribution && 'share it on',
    t.derivativeWorks && 'build their own XOs on it',
    t.trainingOnOutputs && 'train models on what it answers',
  ].filter((x): x is string => typeof x === 'string');
  const no = [
    !t.redistribution && 'share it on',
    !t.derivativeWorks && 'build on it',
    !t.trainingOnOutputs && 'train models on its answers',
  ].filter((x): x is string => typeof x === 'string');
  const parts = [
    yes.length > 0 ? `Buyers may ${yes.join(', ')}.` : '',
    no.length > 0 ? `They may not ${no.join(', ')}.` : '',
    t.jurisdictionRestrictions.length > 0 ? `Not for use in ${t.jurisdictionRestrictions.join(', ')}.` : '',
  ];
  return parts.filter((p) => p !== '').join(' ');
}

/** Who is paid what share, in words: "Author did:xo:asha 70% · Reviewer Ravi 30%". */
export function splitWords(l: Pick<XoLicense, 'royaltySplit'>): string {
  return l.royaltySplit.map((s) => `${ROLE_WORDS[s.role]} ${s.recipient} ${percent(s.bps)}`).join(' · ');
}
const percent = (bps: number) => `${(bps / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;

export function CatalogueSales(props: { orgId: string; owner: boolean }) {
  const { client } = useSession();
  const [ledger, setLedger] = useState<'test' | 'live' | undefined>(undefined);
  const sales = useLoad(() => client.catalogueSales(props.orgId, ledger), [client, props.orgId, ledger]);
  const s = loadedValue(sales.state);
  if (sales.state.phase === 'loading' && s === undefined) return <Skeleton label="Loading what the catalogue sells" rows={3} />;
  if (sales.state.phase === 'error') return <ProblemNotice problem={sales.state.problem} onRetry={sales.reload} />;
  if (s === undefined) return null;
  return (
    <div className="stack" aria-label="Licenses and royalties">
      <PaymentsNote sales={s} />
      <Prices orgId={props.orgId} sales={s} onChanged={sales.reload} />
      <Orders orgId={props.orgId} sales={s} onChanged={sales.reload} />
      <Royalties orgId={props.orgId} owner={props.owner} sales={s} onChanged={sales.reload} onLedger={(l) => setLedger(l)} />
    </div>
  );
}

function PaymentsNote(props: { sales: Sales }) {
  const s = props.sales;
  const fee = s.platformBps > 0 ? ` This server keeps ${percent(s.platformBps)} of each sale; the rest is shared by each XO’s split.` : '';
  if (s.payments === 'test')
    return (
      <Banner tone="attention" title="Test payments">
        Orders are paid at once and nothing is charged. Their sales go to a test ledger, kept apart from real money, and their licenses say
        they are tests.{fee}
      </Banner>
    );
  if (s.payments === 'razorpay')
    return <p className="small muted">Buyers pay through Razorpay; a license is issued when Razorpay confirms the payment.{fee}</p>;
  return (
    <Banner tone="info" title="This server takes no payments">
      You can set prices now, but nothing can be bought until the server’s operator turns payments on (XO_REGISTRY_PAYMENTS).
    </Banner>
  );
}

function Prices(props: { orgId: string; sales: Sales; onChanged: () => void }) {
  const { client } = useSession();
  const [editing, setEditing] = useState<string | undefined>(undefined);
  if (props.sales.xos.length === 0) return <p className="small muted">No XOs are in the catalogue yet, so there is nothing to price.</p>;
  return (
    <section className="stack" aria-labelledby="xo-prices-h">
      <h4 id="xo-prices-h">What each XO costs</h4>
      <ul className="bare-list stack">
        {props.sales.xos.map((x) => (
          <li key={x.name} className="stack">
            <div className="row between">
              <span>
                <strong>{x.name}</strong> <span className="small">{priceWords(x.license)}</span>
              </span>
              <Button
                variant="quiet"
                aria-label={`Change the license of ${x.name}`}
                onClick={() => setEditing(editing === x.name ? undefined : x.name)}
              >
                {editing === x.name ? 'Close' : 'Change'}
              </Button>
            </div>
            {x.license.licenseType !== 'free' ? (
              <p className="small muted">
                {allowsWords(x.license)} Paid to: {splitWords(x.license)}.
              </p>
            ) : null}
            {editing === x.name ? (
              <LicenseEditor
                name={x.name}
                license={x.license}
                save={(body) => client.setXoLicense(props.orgId, x.name, body)}
                onSaved={() => {
                  setEditing(undefined);
                  props.onChanged();
                }}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface ShareRow {
  readonly role: RoyaltyRole;
  readonly recipient: string;
  /** As typed: a percentage. */
  readonly percent: string;
}

/** The license of one XO: free or paid, its price, what it allows and who is paid what share. */
export function LicenseEditor(props: {
  name: string;
  license: XoLicense;
  save: (body: Parameters<XoClient['setXoLicense']>[2]) => Promise<Result<XoLicense>>;
  onSaved: () => void;
}) {
  const l = props.license;
  const [type, setType] = useState<LicenseType>(l.licenseType);
  const currency0 = l.price?.currency ?? 'INR';
  const [currency, setCurrency] = useState(currency0);
  const [price, setPrice] = useState(l.price !== null ? String(l.price.amount / minorUnits(l.price.currency)) : '');
  const [maxSeats, setMaxSeats] = useState(String(l.maxSeats ?? 1000));
  const [share, setShare] = useState(l.terms?.redistribution ?? false);
  const [derive, setDerive] = useState(l.terms?.derivativeWorks ?? false);
  const [train, setTrain] = useState(l.terms?.trainingOnOutputs ?? false);
  const [countries, setCountries] = useState((l.terms?.jurisdictionRestrictions ?? []).join(', '));
  const [rows, setRows] = useState<ShareRow[]>(
    l.royaltySplit.length > 0
      ? l.royaltySplit.map((r) => ({ role: r.role, recipient: r.recipient, percent: String(r.bps / 100) }))
      : [{ role: 'primary_author', recipient: '', percent: '100' }],
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);

  const paid = type !== 'free';
  const bps = rows.map((r) => Math.round(Number(r.percent) * 100));
  const total = bps.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const cur = currency.trim().toUpperCase();
  const minor = Math.round(Number(price) * minorUnits(cur));
  const codes = countries
    .split(/[\s,]+/)
    .map((c) => c.trim().toUpperCase())
    .filter((c) => c !== '');
  const errors = {
    price: paid && !(Number.isFinite(minor) && minor >= 100) ? 'Enter a price of at least 1.00.' : undefined,
    currency: paid && !/^[A-Z]{3}$/.test(cur) ? 'A three-letter currency code, such as INR or USD.' : undefined,
    seats:
      type === 'commercial_per_seat' && !(Number.isInteger(Number(maxSeats)) && Number(maxSeats) >= 1)
        ? 'A whole number, at least 1.'
        : undefined,
    countries: codes.some((c) => !/^[A-Z]{2}$/.test(c)) ? 'Two-letter country codes, such as US or DE, separated by commas.' : undefined,
    split:
      paid && total !== 10_000
        ? `The shares add up to ${percent(total)}; they must add up to 100%.`
        : paid && rows.some((r) => r.recipient.trim() === '')
          ? 'Name who is paid each share.'
          : undefined,
  };
  const ok = Object.values(errors).every((e) => e === undefined);

  const save = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await props.save({
      licenseType: type,
      ...(paid ? { price: { amount: minor, currency: cur } } : {}),
      ...(type === 'commercial_per_seat' ? { maxSeats: Number(maxSeats) } : {}),
      terms: { redistribution: share, derivativeWorks: derive, trainingOnOutputs: train, jurisdictionRestrictions: codes },
      royaltySplit:
        paid || rows.some((r) => r.recipient.trim() !== '')
          ? rows.map((r, i) => ({ role: r.role, recipient: r.recipient.trim(), bps: bps[i]! }))
          : [],
      expectedRevision: l.revision,
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    props.onSaved();
  };

  return (
    <form
      className="stack xoi-card"
      aria-label={`License of ${props.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) void save();
      }}
    >
      <Field label="License">
        <Select
          value={type}
          onChange={(e) => setType(e.target.value as LicenseType)}
          options={(Object.keys(TYPE_WORDS) as LicenseType[]).map((t) => ({ value: t, label: TYPE_WORDS[t] }))}
        />
      </Field>
      {paid ? (
        <div className="row">
          <Field label={type === 'commercial_per_seat' ? 'Price of one seat' : 'Price for an organization'} error={errors.price}>
            <TextField inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Field label="Currency" error={errors.currency}>
            <TextField value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} />
          </Field>
          {type === 'commercial_per_seat' ? (
            <Field label="Most seats in one order" hint="Each workspace that uses it takes a seat." error={errors.seats}>
              <TextField inputMode="numeric" value={maxSeats} onChange={(e) => setMaxSeats(e.target.value)} />
            </Field>
          ) : null}
        </div>
      ) : null}
      <fieldset className="stack">
        <legend className="small">Those who use it may</legend>
        <Checkbox label="Share it on to others" checked={share} onChange={setShare} />
        <Checkbox label="Build their own XOs on it" checked={derive} onChange={setDerive} />
        <Checkbox label="Train models on what it answers" checked={train} onChange={setTrain} />
      </fieldset>
      <Field label="Countries it may not be used in" optional hint="Two-letter codes, separated by commas." error={errors.countries}>
        <TextField value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="e.g. KP, IR" />
      </Field>
      <fieldset className="stack">
        <legend className="small">Who is paid from each sale</legend>
        {rows.map((r, i) => (
          <div key={i} className="row">
            <Field label="Role">
              <Select
                value={r.role}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, role: e.target.value as RoyaltyRole } : x)))}
                options={(Object.keys(ROLE_WORDS) as RoyaltyRole[]).map((k) => ({ value: k, label: ROLE_WORDS[k] }))}
              />
            </Field>
            <Field label="Paid to" hint={i === 0 ? 'Their XO identity (did:…) or name.' : undefined}>
              <TextField
                value={r.recipient}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, recipient: e.target.value } : x)))}
              />
            </Field>
            <Field label="Share (%)">
              <TextField
                inputMode="decimal"
                value={r.percent}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, percent: e.target.value } : x)))}
              />
            </Field>
            {rows.length > 1 ? (
              <Button variant="quiet" aria-label={`Remove share ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                Remove
              </Button>
            ) : null}
          </div>
        ))}
        {rows.length < 20 ? (
          <div className="row">
            <Button variant="quiet" onClick={() => setRows([...rows, { role: 'co_author', recipient: '', percent: '' }])}>
              Add someone
            </Button>
            <span className="small muted">Shares add up to {percent(total)}.</span>
          </div>
        ) : null}
        {errors.split !== undefined ? <p className="k-error small">{errors.split}</p> : null}
      </fieldset>
      <div className="row">
        <Button type="submit" variant="primary" disabled={!ok} pending={busy}>
          Save the license
        </Button>
        <span className="small muted">Licenses already sold keep the terms they were bought under.</span>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </form>
  );
}

function Orders(props: { orgId: string; sales: Sales; onChanged: () => void }) {
  const { client } = useSession();
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const orders = props.sales.orders;
  if (orders.length === 0) return <p className="small muted">No licenses have been ordered yet.</p>;
  const end = async (o: SaleOrder, how: 'revoked' | 'refunded') => {
    setBusy(`${how}:${o.orderId}`);
    setProblem(undefined);
    setNote(undefined);
    const r = await client.endLicenseOrder(
      props.orgId,
      o.orderId,
      how,
      how === 'refunded' ? 'Refunded from Studio' : 'Revoked from Studio',
    );
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    if (r.value.note !== undefined) setNote(r.value.note);
    props.onChanged();
  };
  return (
    <section className="stack" aria-labelledby="xo-orders-h">
      <h4 id="xo-orders-h">Licenses sold</h4>
      <DataTable<SaleOrder>
        caption="Licenses other servers ordered, newest first"
        rows={orders}
        rowKey={(o) => o.orderId}
        columns={[
          { id: 'xo', header: 'XO', cell: (o) => o.name, primary: true, sortValue: (o) => o.name },
          { id: 'for', header: 'Licensed to', cell: (o) => o.licensee, sortValue: (o) => o.licensee },
          {
            id: 'seats',
            header: 'Seats in use',
            cell: (o) => (o.seats === null ? 'Whole organization' : `${o.seatsInUse} of ${o.seats}`),
          },
          { id: 'paid', header: 'Amount', cell: (o) => formatMinor(o.amount, o.currency), sortValue: (o) => o.amount },
          {
            id: 'status',
            header: 'State',
            cell: (o) => (
              <span>
                <Badge tone={STATUS_TONE[o.status]}>{STATUS_WORDS[o.status]}</Badge>
                {o.provider === 'test' ? <span className="small muted"> test</span> : null}
              </span>
            ),
            sortValue: (o) => o.status,
          },
          { id: 'when', header: 'Ordered', cell: (o) => formatWhen(o.createdAt), sortValue: (o) => o.createdAt },
        ]}
        rowAction={(o) =>
          o.status === 'paid' ? (
            <span className="row">
              <ConfirmButton
                consequence={`${o.licensee} can no longer bring ${o.name} in or update it. What they already installed keeps working.`}
                confirmLabel="Revoke the license"
                onConfirm={() => void end(o, 'revoked')}
              >
                {busy === `revoked:${o.orderId}` ? 'Revoking…' : 'Revoke'}
              </ConfirmButton>
              <ConfirmButton
                variant="danger"
                consequence={`The license ends and its sale is reversed in the ledger: each contributor's share is taken back. ${
                  o.provider === 'razorpay' ? 'Send the money back from the Razorpay dashboard.' : ''
                }`}
                confirmLabel="Refund it"
                onConfirm={() => void end(o, 'refunded')}
              >
                {busy === `refunded:${o.orderId}` ? 'Refunding…' : 'Refund'}
              </ConfirmButton>
            </span>
          ) : null
        }
      />
      {note !== undefined ? (
        <p className="small" role="status">
          {note}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function Royalties(props: { orgId: string; owner: boolean; sales: Sales; onChanged: () => void; onLedger: (l: 'test' | 'live') => void }) {
  const { client } = useSession();
  const st = props.sales.settlement;
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const chosen = st.balances.find((b) => `${b.recipient}\u0000${b.currency}` === recipient);
  const minor = chosen === undefined ? NaN : Math.round(Number(amount) * minorUnits(chosen.currency));
  const amountError =
    chosen === undefined || amount === ''
      ? undefined
      : !(Number.isFinite(minor) && minor > 0)
        ? 'Enter the amount sent.'
        : minor > chosen.owed
          ? `They are owed ${formatMinor(chosen.owed, chosen.currency)}.`
          : undefined;

  const pay = async () => {
    if (chosen === undefined) return;
    setBusy(true);
    setProblem(undefined);
    const r = await client.recordPayout(props.orgId, {
      recipient: chosen.recipient,
      amount: minor,
      currency: chosen.currency,
      reference: reference.trim(),
      ledger: st.ledger,
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setAmount('');
    setReference('');
    props.onChanged();
  };

  return (
    <section className="stack" aria-labelledby="xo-royalties-h">
      <div className="row between">
        <h4 id="xo-royalties-h">Royalties{st.ledger === 'test' ? ' (test ledger)' : ''}</h4>
        <Button variant="quiet" onClick={() => props.onLedger(st.ledger === 'test' ? 'live' : 'test')}>
          {st.ledger === 'test' ? 'Show the real ledger' : 'Show the test ledger'}
        </Button>
      </div>
      {st.verified ? (
        <p className="small muted">
          The ledger checks out: {st.entryCount === 1 ? '1 entry' : `${st.entryCount} entries`}, each linked to the one before, so a changed
          or missing entry would show here.
        </p>
      ) : (
        <Banner tone="danger" title="The ledger does not check out">
          {st.problem ?? 'An entry was changed or removed.'} Payouts cannot be trusted until it is restored from a backup.
        </Banner>
      )}
      {st.balances.length === 0 ? (
        <p className="small muted">Nothing has been earned yet.</p>
      ) : (
        <DataTable
          caption="What each contributor has earned, been paid and is owed"
          rows={st.balances}
          rowKey={(b) => `${b.recipient}\u0000${b.currency}`}
          columns={[
            { id: 'who', header: 'Paid to', cell: (b) => b.recipient, primary: true, sortValue: (b) => b.recipient },
            { id: 'earned', header: 'Earned', cell: (b) => formatMinor(b.earned, b.currency), sortValue: (b) => b.earned },
            { id: 'paid', header: 'Paid out', cell: (b) => formatMinor(b.paidOut, b.currency), sortValue: (b) => b.paidOut },
            {
              id: 'owed',
              header: 'Owed',
              cell: (b) =>
                b.owed < 0 ? <span>{formatMinor(-b.owed, b.currency)} owed back</span> : <strong>{formatMinor(b.owed, b.currency)}</strong>,
              sortValue: (b) => b.owed,
            },
          ]}
        />
      )}
      {props.owner && st.verified && st.balances.some((b) => b.owed > 0) ? (
        <form
          className="stack"
          aria-label="Record a payout"
          onSubmit={(e) => {
            e.preventDefault();
            if (chosen !== undefined && amountError === undefined && reference.trim() !== '') void pay();
          }}
        >
          <p className="small muted">Send the money first (a bank transfer), then record it here with the transfer’s reference.</p>
          <div className="row">
            <Field label="Paid to">
              <Select
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                options={[
                  { value: '', label: 'Choose who was paid' },
                  ...st.balances
                    .filter((b) => b.owed > 0)
                    .map((b) => ({
                      value: `${b.recipient}\u0000${b.currency}`,
                      label: `${b.recipient} (owed ${formatMinor(b.owed, b.currency)})`,
                    })),
                ]}
              />
            </Field>
            <Field label={`Amount sent${chosen !== undefined ? ` (${chosen.currency})` : ''}`} error={amountError}>
              <TextField inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Transfer reference">
              <TextField value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
          <div className="row">
            <Button
              type="submit"
              disabled={chosen === undefined || amount === '' || amountError !== undefined || reference.trim() === ''}
              pending={busy}
            >
              Record the payout
            </Button>
          </div>
        </form>
      ) : null}
      {!props.owner && st.balances.some((b) => b.owed > 0) ? (
        <p className="small muted">An owner of this organization records payouts.</p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
