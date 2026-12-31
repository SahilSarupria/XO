/**
 * Organisation admin (P-1, P-2, P-3, P-6, S4, S9). For each organization the person belongs to: who is in it and with which role,
 * invites by code, its workspaces, its plan and this month's usage, its keys, its company domains, its activity, and — for an
 * owner — a complete export and deletion with a grace period. Every action is the platform's: this screen shows what it answers,
 * says what each action does before it is taken, and asks for the name before anything that cannot be undone.
 */
import { METER_WORDS, usageWarnings } from '../domain/usageWarnings';
import { downloadBlob } from '../domain/download';
import { useState } from 'react';
import { downloadText } from '../domain/download';
import type { ApiProblem, Result } from '../platform/client';
import type { CompanyDomain, OrganizationSummary } from '../platform/wire-sources';
import type { CreatedInvite, Meter, OrgDetail, OrgRole } from '../platform/wire-org';
import type { OrgCatalogue } from '../platform/wire-registries';
import { Banner, Button as KitButton, ConfirmButton, DataTable, Disclosure, Field, Progress, Select, TextArea, TextField } from './kit';
import { Badge, Button, formatBytes, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';
import { formatDate, formatMoney } from '../domain/locale';
import { CatalogueSales } from './CatalogueSales';
import { OrgScoreChecks } from './ScoreChecks';
import { CatalogueFederation } from './Federation';
import { CataloguePartners } from './Partners';
import { CatalogueSigners } from './TrustLists';

const STATE_LABEL = {
  waiting_for_dns: 'Waiting for the DNS record',
  verified: 'Verified',
  lapsed: 'Record missing: joining paused',
} as const;
const STATE_TONE = { waiting_for_dns: 'neutral', verified: 'success', lapsed: 'warning' } as const;
const ROLE_WORDS: Readonly<Record<OrgRole, string>> = { owner: 'Owner', admin: 'Admin', member: 'Member' };
const ROLE_HELP =
  'Owners can do everything, including deleting the organization. Admins manage members and workspaces. Members use the workspaces they are given.';

type Act = () => Promise<Result<unknown>>;
/** Runs one action at a time; keeps the platform's refusal to show next to the action. */
function useAct(after?: () => void) {
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const run = async (key: string, fn: Act): Promise<unknown> => {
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
  return { busy, problem, run, clear: () => setProblem(undefined) };
}

export function OrganizationPanel() {
  const { client } = useSession();
  const orgs = useLoad(() => client.organizations(), [client]);
  const list = loadedValue(orgs.state) ?? [];
  if (orgs.state.phase === 'loading') return <Skeleton label="Loading your organizations" rows={2} />;
  if (orgs.state.phase === 'error') return <ProblemNotice problem={orgs.state.problem} onRetry={orgs.reload} />;
  return (
    <div className="stack">
      {list.length === 0 ? <p className="muted small">You are not in an organization yet.</p> : null}
      {list.map((o) => (
        <OrgCard key={o.orgId} org={o} onChanged={orgs.reload} />
      ))}
      <JoinOrCreate onChanged={orgs.reload} />
    </div>
  );
}

/** Join an organization with the code an owner or admin gave you, or start a new one. */
function JoinOrCreate(props: { onChanged: () => void }) {
  const { client } = useSession();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState<string | undefined>(undefined);
  const act = useAct();
  return (
    <section className="xoi-card stack" aria-label="Join or start an organization">
      <h3>Join or start an organization</h3>
      <form
        className="inline-add"
        onSubmit={(e) => {
          e.preventDefault();
          void act
            .run('join', () => client.acceptOrgInvite(code))
            .then((v) => {
              if (v === undefined) return;
              const j = v as { name: string; role: OrgRole };
              setNote(`You joined ${j.name} as ${ROLE_WORDS[j.role].toLowerCase()}.`);
              setCode('');
              props.onChanged();
            });
        }}
      >
        <Field label="Invite code" hint="An owner or admin of the organization gives you this code. It works once, for 7 days.">
          <TextField value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Button type="submit" disabled={code.trim().length < 20} pending={act.busy === 'join'}>
          Join
        </Button>
      </form>
      <form
        className="inline-add"
        onSubmit={(e) => {
          e.preventDefault();
          void act
            .run('create', () => client.createOrganization(name.trim()))
            .then((v) => {
              if (v === undefined) return;
              setNote(`${name.trim()} is ready. You are its owner.`);
              setName('');
              props.onChanged();
            });
        }}
      >
        <Field label="New organization's name" hint="You become its owner. Workspaces you create in it belong to it.">
          <TextField value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button type="submit" variant="secondary" disabled={name.trim() === ''} pending={act.busy === 'create'}>
          Start the organization
        </Button>
      </form>
      {note !== undefined ? (
        <p role="status" className="small">
          {note}
        </p>
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </section>
  );
}

function OrgCard(props: { org: OrganizationSummary; onChanged: () => void }) {
  const { client } = useSession();
  const o = props.org;
  const detail = useLoad(() => client.organization(o.orgId), [client, o.orgId]);
  const d = loadedValue(detail.state);
  const manages = o.role === 'owner' || o.role === 'admin';
  const owner = o.role === 'owner';
  // X4: the organisation's XO catalogue, where this server hosts them
  const catalogue = useLoad(
    () => (manages ? client.orgCatalogue(o.orgId) : Promise.resolve({ ok: true as const, value: { hosting: false as const } })),
    [client, o.orgId, manages],
  );
  const hosted = loadedValue(catalogue.state);
  const reload = () => {
    detail.reload();
    props.onChanged();
  };
  return (
    <section className="xoi-card stack" aria-label={o.name}>
      <div className="row">
        <h3>{o.name}</h3>
        <Badge tone="neutral">{ROLE_WORDS[o.role as OrgRole] ?? o.role}</Badge>
        <span className="small muted">{o.memberCount === 1 ? '1 member' : `${o.memberCount} members`}</span>
        {o.personal ? <span className="small muted">Your personal organization</span> : null}
      </div>
      {d?.deletion !== undefined ? <DeletionPending org={d} canCancel={owner} onChanged={reload} /> : null}
      {detail.state.phase === 'error' ? <ProblemNotice problem={detail.state.problem} onRetry={detail.reload} /> : null}
      {d !== undefined && manages ? (
        <Disclosure summary={`Members (${d.members.length})`}>
          <Members org={d} onChanged={reload} />
        </Disclosure>
      ) : null}
      {manages && !o.personal ? (
        <Disclosure summary="Invite people">
          <Invites org={o} />
        </Disclosure>
      ) : null}
      {manages ? (
        <Disclosure summary="Workspaces">
          <Workspaces orgId={o.orgId} />
        </Disclosure>
      ) : null}
      <Disclosure summary="Plan and usage">
        <PlanAndUsage orgId={o.orgId} owner={owner} bills={manages} />
      </Disclosure>
      {manages ? (
        <Disclosure summary="Encryption keys">
          <Keys org={o} owner={owner} />
        </Disclosure>
      ) : null}
      {!o.personal && manages ? (
        <Disclosure summary="Company domains">
          <Domains org={o} />
        </Disclosure>
      ) : null}
      {manages && hosted?.hosting === true ? (
        <Disclosure summary="XO catalogue">
          <Catalogue orgId={o.orgId} catalogue={hosted} onChanged={catalogue.reload} />
        </Disclosure>
      ) : null}
      {manages && hosted?.hosting === true ? (
        <Disclosure summary="Partners">
          <CataloguePartners orgId={o.orgId} />
        </Disclosure>
      ) : null}
      {manages && hosted?.hosting === true ? (
        <Disclosure summary="Signers we vouch for">
          <CatalogueSigners orgId={o.orgId} />
        </Disclosure>
      ) : null}
      {manages && hosted?.hosting === true ? (
        <Disclosure summary="Mirrors and peers">
          <CatalogueFederation orgId={o.orgId} />
        </Disclosure>
      ) : null}
      {manages && hosted?.hosting === true ? (
        <Disclosure summary="Score checks">
          <OrgScoreChecks orgId={o.orgId} />
        </Disclosure>
      ) : null}
      {manages && hosted?.hosting === true ? (
        <Disclosure summary="Licenses and royalties">
          <CatalogueSales orgId={o.orgId} owner={owner} />
        </Disclosure>
      ) : null}
      {manages ? (
        <Disclosure summary="Activity">
          <Activity orgId={o.orgId} />
        </Disclosure>
      ) : null}
      {owner && d !== undefined && d.deletion === undefined ? (
        <Disclosure summary="Export or delete">
          <ExportAndDelete org={d} onChanged={reload} />
        </Disclosure>
      ) : null}
    </section>
  );
}

function DeletionPending(props: { org: OrgDetail; canCancel: boolean; onChanged: () => void }) {
  const { client } = useSession();
  const act = useAct(props.onChanged);
  const del = props.org.deletion!;
  return (
    <Banner
      tone="danger"
      title={`This organization will be deleted after ${formatWhen(del.purgeAfter)}.`}
      action={
        props.canCancel ? (
          <Button
            variant="secondary"
            pending={act.busy === 'cancel'}
            onClick={() => act.run('cancel', () => client.cancelOrgDeletion(props.org.orgId))}
          >
            Cancel the deletion
          </Button>
        ) : undefined
      }
    >
      <p>
        Its workspaces are closed until then. Nothing is removed yet: an owner can still export everything or cancel.
        {del.certificateId !== undefined ? ` The certificate of deletion will be ${del.certificateId}.` : ''}
      </p>
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </Banner>
  );
}

function Members(props: { org: OrgDetail; onChanged: () => void }) {
  const { client } = useSession();
  const act = useAct(props.onChanged);
  const [who, setWho] = useState('');
  const [role, setRole] = useState<OrgRole>('member');
  const owner = props.org.role === 'owner';
  // an admin moves members and admins, never an owner; only an owner makes an owner
  const choices = (owner ? ['owner', 'admin', 'member'] : ['admin', 'member']) as OrgRole[];
  const owners = props.org.members.filter((m) => m.role === 'owner').length;
  return (
    <div className="stack">
      <p className="small muted">{ROLE_HELP}</p>
      <DataTable
        caption={`Members of ${props.org.name}`}
        rowKey={(m) => m.identityId}
        rows={props.org.members}
        columns={[
          { id: 'who', header: 'Person', primary: true, cell: (m) => <code>{m.identityId}</code>, sortValue: (m) => m.identityId },
          {
            id: 'role',
            header: 'Role',
            sortValue: (m) => m.role,
            cell: (m) =>
              m.role === 'owner' && !owner ? (
                ROLE_WORDS[m.role]
              ) : (
                <Field label={`Role of ${m.identityId}`}>
                  <Select
                    value={m.role}
                    options={(owner ? (['owner', 'admin', 'member'] as OrgRole[]) : choices).map((r) => ({
                      value: r,
                      label: ROLE_WORDS[r],
                    }))}
                    disabled={act.busy !== undefined || (m.role === 'owner' && owners === 1)}
                    onChange={(e) =>
                      void act.run(`role:${m.identityId}`, () =>
                        client.setOrgMemberRole(props.org.orgId, m.identityId, e.target.value as OrgRole),
                      )
                    }
                  />
                </Field>
              ),
          },
          {
            id: 'since',
            header: 'Since',
            cell: (m) => (m.addedAt !== undefined ? formatWhen(m.addedAt) : '—'),
            sortValue: (m) => m.addedAt ?? '',
          },
        ]}
        rowAction={(m) =>
          m.role === 'owner' && (!owner || owners === 1) ? null : (
            <ConfirmButton
              variant="danger"
              consequence={`${m.identityId} leaves the organization and every workspace of it.`}
              confirmLabel="Remove"
              onConfirm={() => void act.run(`rm:${m.identityId}`, () => client.removeOrgMember(props.org.orgId, m.identityId))}
            >
              Remove
            </ConfirmButton>
          )
        }
      />
      <form
        className="stack"
        aria-label="Add a member by sign-in id"
        onSubmit={(e) => {
          e.preventDefault();
          void act.run('add', () => client.addOrgMember(props.org.orgId, who.trim(), role)).then((v) => v !== undefined && setWho(''));
        }}
      >
        <div className="row">
          <Field
            label="Add someone by their sign-in id"
            hint="The id XO shows for them in a workspace. To add someone who has not signed in yet, invite them instead."
          >
            <TextField value={who} onChange={(e) => setWho(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="As">
            <Select
              value={role}
              options={choices.map((r) => ({ value: r, label: ROLE_WORDS[r] }))}
              onChange={(e) => setRole(e.target.value as OrgRole)}
            />
          </Field>
        </div>
        <div className="row">
          <Button type="submit" variant="secondary" disabled={who.trim() === ''} pending={act.busy === 'add'}>
            Add
          </Button>
        </div>
      </form>
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}

function Invites(props: { org: OrganizationSummary }) {
  const { client } = useSession();
  const invites = useLoad(() => client.orgInvites(props.org.orgId), [client, props.org.orgId]);
  const act = useAct(invites.reload);
  const [role, setRole] = useState<OrgRole>('member');
  const [email, setEmail] = useState('');
  const [made, setMade] = useState<CreatedInvite | undefined>(undefined);
  const roles = (props.org.role === 'owner' ? ['member', 'admin', 'owner'] : ['member', 'admin']) as OrgRole[];
  const list = loadedValue(invites.state) ?? [];
  return (
    <div className="stack">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void act
            .run('make', () => client.createOrgInvite(props.org.orgId, role, email))
            .then((v) => {
              if (v === undefined) return;
              setMade(v as CreatedInvite);
              setEmail('');
            });
        }}
      >
        <div className="row">
          <Field label="Role">
            <Select
              value={role}
              options={roles.map((r) => ({ value: r, label: ROLE_WORDS[r] }))}
              onChange={(e) => setRole(e.target.value as OrgRole)}
            />
          </Field>
          <Field
            label="Their email"
            optional
            hint="XO emails them the code when this instance can send mail. Either way you see the code once."
          >
            <TextField type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </Field>
        </div>
        <div className="row">
          <Button type="submit" pending={act.busy === 'make'}>
            Make an invite
          </Button>
        </div>
      </form>
      {made !== undefined ? (
        <Banner tone="attention" title="Copy this code now: it is shown once.">
          <p>
            <code className="invite-code">{made.code}</code>
          </p>
          <p className="small">
            It makes the person a {ROLE_WORDS[made.role].toLowerCase()} and works until {formatWhen(made.expiresAt)}.
            {made.mailed ? ' XO also emailed it to them.' : ' Send it to them yourself.'} They sign in to XO, open Settings, Organization,
            and enter it.
          </p>
          <Button variant="quiet" onClick={() => void navigator.clipboard?.writeText(made.code)}>
            Copy the code
          </Button>
        </Banner>
      ) : null}
      {invites.state.phase === 'error' ? <ProblemNotice problem={invites.state.problem} onRetry={invites.reload} /> : null}
      {list.length === 0 && invites.state.phase !== 'loading' ? <p className="small muted">No invite is waiting.</p> : null}
      {list.length > 0 ? (
        <DataTable
          caption="Invites waiting"
          rowKey={(i) => i.inviteId}
          rows={list}
          columns={[
            { id: 'role', header: 'Role', primary: true, cell: (i) => ROLE_WORDS[i.role] },
            { id: 'made', header: 'Made', cell: (i) => formatWhen(i.createdAt), sortValue: (i) => i.createdAt },
            { id: 'until', header: 'Works until', cell: (i) => formatWhen(i.expiresAt), sortValue: (i) => i.expiresAt },
            { id: 'mailed', header: 'Emailed', cell: (i) => (i.mailed ? 'Yes' : 'No') },
          ]}
          rowAction={(i) => (
            <Button
              variant="quiet"
              pending={act.busy === i.inviteId}
              onClick={() => act.run(i.inviteId, () => client.revokeOrgInvite(props.org.orgId, i.inviteId))}
            >
              Revoke
            </Button>
          )}
        />
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}

function Workspaces(props: { orgId: string }) {
  const { client } = useSession();
  const ws = useLoad(() => client.orgWorkspaces(props.orgId), [client, props.orgId]);
  if (ws.state.phase === 'loading') return <Skeleton label="Loading its workspaces" rows={2} />;
  if (ws.state.phase === 'error') return <ProblemNotice problem={ws.state.problem} onRetry={ws.reload} />;
  const list = ws.state.value;
  if (list.length === 0) return <p className="small muted">It has no workspace yet.</p>;
  return (
    <DataTable
      caption="Workspaces of the organization"
      rowKey={(w) => w.workspaceId}
      rows={list}
      columns={[
        { id: 'name', header: 'Workspace', primary: true, cell: (w) => w.name ?? w.workspaceId, sortValue: (w) => w.name ?? w.workspaceId },
        { id: 'owner', header: 'Owner', cell: (w) => <code>{w.owner}</code> },
        { id: 'members', header: 'People', cell: (w) => w.memberCount, sortValue: (w) => w.memberCount },
        { id: 'created', header: 'Created', cell: (w) => formatWhen(w.createdAt), sortValue: (w) => w.createdAt },
      ]}
    />
  );
}

function PlanAndUsage(props: { orgId: string; owner: boolean; bills: boolean }) {
  const { client } = useSession();
  const usage = useLoad(() => client.orgUsage(props.orgId), [client, props.orgId]);
  const catalog = useLoad(() => client.plans(), [client]);
  const act = useAct(usage.reload);
  const [checkout, setCheckout] = useState<string | undefined>(undefined);
  const u = loadedValue(usage.state);
  const c = loadedValue(catalog.state);
  if (usage.state.phase === 'loading') return <Skeleton label="Loading the plan and usage" rows={3} />;
  if (usage.state.phase === 'error') return <ProblemNotice problem={usage.state.problem} onRetry={usage.reload} />;
  return (
    <div className="stack">
      <p>
        Plan: <strong>{u!.planName}</strong> <span className="small muted">({u!.month})</span>
      </p>
      {usageWarnings(u!, (m, n) => (m === 'storageBytes' ? formatBytes(n) : String(n))).map((w) => (
        <Banner
          key={w.meter}
          tone={w.level === 'reached' ? 'danger' : 'attention'}
          title={w.level === 'reached' ? 'A limit is reached' : 'Near a limit'}
        >
          <p className="small">{w.text}</p>
        </Banner>
      ))}
      <div className="stack" aria-label="Usage">
        {u!.meters.map((m) =>
          m.allowed === null ? (
            <p key={m.limit} className="small">
              {METER_WORDS[m.limit] ?? m.limit}: {m.limit === 'storageBytes' ? formatBytes(m.used) : m.used} (no limit)
            </p>
          ) : m.limit === 'storageBytes' ? (
            <div key={m.limit} className="stack">
              <Progress
                label={`${METER_WORDS.storageBytes}: ${formatBytes(m.used)} of ${formatBytes(m.allowed)}`}
                done={Math.round(m.used / 1024)}
                total={Math.max(1, Math.round(m.allowed / 1024))}
              />
            </div>
          ) : (
            <Progress key={m.limit} label={METER_WORDS[m.limit] ?? m.limit} done={m.used} total={m.allowed} />
          ),
        )}
      </div>
      {props.owner && c !== undefined ? (
        <div className="stack" aria-label="Change the plan">
          <h4>Change the plan</h4>
          <ul className="stack">
            {c.plans.map((p) => (
              <li key={p.id} className="row">
                <strong>{p.name}</strong>
                <span className="small muted">{p.price === null ? 'Free' : `${p.price.amount} ${p.price.currency} a ${p.price.per}`}</span>
                {p.id === u!.plan ? (
                  <Badge tone="success">Current</Badge>
                ) : (
                  <KitButton
                    variant="secondary"
                    loading={act.busy === p.id}
                    disabledReason={
                      p.price !== null && c.billing === 'not configured'
                        ? 'This instance takes no payments, so paid plans cannot be bought here.'
                        : undefined
                    }
                    onClick={() =>
                      void act
                        .run(p.id, () => client.changeOrgPlan(props.orgId, p.id))
                        .then((v) => {
                          const r = v as { kind: string; url?: string } | undefined;
                          if (r?.kind === 'checkout' && r.url !== undefined) setCheckout(r.url);
                        })
                    }
                  >
                    Choose
                  </KitButton>
                )}
              </li>
            ))}
          </ul>
          {checkout !== undefined ? (
            <Banner tone="info" title="Finish the payment to change the plan.">
              <p className="small">The plan changes once the payment provider confirms it.</p>
              <a href={checkout} target="_blank" rel="noreferrer noopener">
                Continue to payment
              </a>
            </Banner>
          ) : null}
        </div>
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
      {props.bills ? <Bills orgId={props.orgId} /> : null}
    </div>
  );
}

/** U7: the organisation's bills, newest first; each opens as the platform renders it, to read or print. */
function Bills(props: { orgId: string }) {
  const { client } = useSession();
  const bills = useLoad(() => client.orgInvoices(props.orgId), [client, props.orgId]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const list = [...(loadedValue(bills.state) ?? [])].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  const money = (n: number, currency: string) => formatMoney(n, currency, { minor: true, fractionDigits: 2 });
  async function open(id: string, number: string) {
    setProblem(undefined);
    const r = await client.invoiceHtml(props.orgId, id);
    if (!r.ok) return setProblem(r.problem);
    downloadBlob(`${number.replace(/[^A-Za-z0-9_-]+/g, '-')}.html`, new Blob([r.value], { type: 'text/html' }));
  }
  return (
    <div className="stack" aria-label="Bills">
      <h4>Bills</h4>
      {bills.state.phase === 'loading' ? <Skeleton label="Loading the bills" rows={2} /> : null}
      {bills.state.phase === 'error' ? <ProblemNotice problem={bills.state.problem} onRetry={bills.reload} /> : null}
      {bills.state.phase !== 'loading' && bills.state.phase !== 'error' && list.length === 0 ? (
        <p className="small muted">No bills yet. A bill is issued for each payment.</p>
      ) : null}
      <ul className="stack bare-list">
        {list.map((b) => (
          <li key={b.invoiceId} className="row between">
            <span>
              <strong>{b.number}</strong> <span className="small muted">{formatDate(b.issuedAt)}</span>
            </span>
            <span className="row">
              <span>{money(b.total, b.currency)}</span>
              <KitButton variant="secondary" aria-label={`Download bill ${b.number}`} onClick={() => void open(b.invoiceId, b.number)}>
                Download
              </KitButton>
            </span>
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

/** A new random 256-bit key, made in this browser (crypto.getRandomValues), as base64. */
function newKey(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
}

function Keys(props: { org: OrganizationSummary; owner: boolean }) {
  const { client } = useSession();
  const enc = useLoad(() => client.orgEncryption(props.org.orgId), [client, props.org.orgId]);
  const act = useAct(enc.reload);
  const [key, setKey] = useState('');
  const [made, setMade] = useState(false);
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState<string | undefined>(undefined);
  if (enc.state.phase === 'loading') return <Skeleton label="Loading the keys" rows={2} />;
  if (enc.state.phase === 'error') return <ProblemNotice problem={enc.state.problem} onRetry={enc.reload} />;
  const e = enc.state.value;
  const sealed = e.atRest === 'on';
  const k = e.key;
  const locked = e.workspaces.filter((w) => !w.readable).length;
  return (
    <div className="stack">
      {!sealed ? (
        <p className="small">
          This instance does not encrypt data at rest, so there are no keys to manage here. Its operator turns that on.
        </p>
      ) : (
        <>
          <p className="small">
            Data at rest is encrypted.{' '}
            {k.mode === 'instance'
              ? "The instance's key protects it. An owner can put the organization's own key in charge instead."
              : k.revokedAt !== undefined
                ? `The organization's key ${k.keyId} was revoked ${formatWhen(k.revokedAt)}: every workspace is locked until the same key is given again.`
                : `The organization's own key ${k.keyId} protects it${k.installedAt !== undefined ? ` (since ${formatWhen(k.installedAt)})` : ''}.`}
          </p>
          {locked > 0 ? (
            <Banner tone="danger" title={`${locked === 1 ? '1 workspace is' : `${locked} workspaces are`} locked.`}>
              <p className="small">They cannot be read until the organization's key is given again.</p>
            </Banner>
          ) : null}
          {props.owner ? (
            <form
              className="stack"
              aria-label="The organization's own key"
              onSubmit={(ev) => {
                ev.preventDefault();
                void act
                  .run('install', () => client.installOrgKey(props.org.orgId, key))
                  .then((v) => {
                    if (v === undefined) return;
                    setNote('The key is in place. Every workspace of the organization is now protected by it.');
                    setKey('');
                    setMade(false);
                    setSaved(false);
                  });
              }}
            >
              <Field
                label={
                  k.mode === 'customer' && k.revokedAt !== undefined ? 'Give the revoked key again to unlock' : "The organization's own key"
                }
                hint="256 bits, as base64 or hex. Keep a copy somewhere safe: if it is revoked and lost, the data it protects cannot be read by anyone."
              >
                <TextArea rows={2} value={key} onChange={(ev) => setKey(ev.target.value)} autoComplete="off" spellCheck={false} />
              </Field>
              <div className="row">
                <Button
                  variant="quiet"
                  onClick={() => {
                    setKey(newKey());
                    setMade(true);
                    setSaved(false);
                  }}
                >
                  Make a new key here
                </Button>
              </div>
              {made ? (
                <label className="row small">
                  <input type="checkbox" checked={saved} onChange={(ev) => setSaved(ev.target.checked)} /> I saved a copy of this key
                  somewhere safe
                </label>
              ) : null}
              <div className="row">
                <Button type="submit" disabled={key.trim() === '' || (made && !saved)} pending={act.busy === 'install'}>
                  Use this key
                </Button>
              </div>
            </form>
          ) : null}
          {props.owner ? (
            <div className="row">
              <ConfirmButton
                consequence="Every workspace gets new data keys and everything is encrypted again under them. Nothing is lost."
                confirmLabel="Rotate the data keys"
                onConfirm={() =>
                  void act
                    .run('rotate', () => client.rotateOrgDataKeys(props.org.orgId))
                    .then((v) => {
                      const r = v as { workspaces: number; resealed: number } | undefined;
                      if (r !== undefined)
                        setNote(
                          `New data keys for ${r.workspaces} workspace${r.workspaces === 1 ? '' : 's'}; ${r.resealed} files encrypted again.`,
                        );
                    })
                }
              >
                Rotate the data keys
              </ConfirmButton>
              {k.mode === 'customer' && k.revokedAt === undefined ? (
                <ConfirmButton
                  variant="danger"
                  consequence="XO destroys its copy of the organization's key. Every workspace of the organization is locked until an owner gives the same key again."
                  confirmLabel="Revoke the key"
                  typeToConfirm={props.org.name}
                  onConfirm={() => void act.run('revoke', () => client.revokeOrgKey(props.org.orgId, props.org.name))}
                >
                  Revoke the key
                </ConfirmButton>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {note !== undefined ? (
        <p role="status" className="small">
          {note}
        </p>
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}

function Activity(props: { orgId: string }) {
  const { client } = useSession();
  const page = useLoad(() => client.orgAuditEvents(props.orgId), [client, props.orgId]);
  if (page.state.phase === 'loading') return <Skeleton label="Loading the activity" rows={3} />;
  if (page.state.phase === 'error') return <ProblemNotice problem={page.state.problem} onRetry={page.reload} />;
  const events = [...page.state.value.events].reverse();
  if (events.length === 0) return <p className="small muted">Nothing has happened in the organization yet.</p>;
  return (
    <DataTable
      caption="What happened in the organization (newest first)"
      rowKey={(e) => String(e.seq)}
      rows={events}
      columns={[
        { id: 'at', header: 'When', primary: true, cell: (e) => formatWhen(e.at), sortValue: (e) => e.at },
        { id: 'what', header: 'What', cell: (e) => e.event.replace(/^organization\./, '').replace(/_/g, ' ') },
        { id: 'who', header: 'Who', cell: (e) => <code>{e.actor.identityId}</code> },
        { id: 'result', header: 'Result', cell: (e) => e.result },
      ]}
    />
  );
}

function ExportAndDelete(props: { org: OrgDetail; onChanged: () => void }) {
  const { client } = useSession();
  const act = useAct();
  const [note, setNote] = useState<string | undefined>(undefined);
  return (
    <div className="stack">
      <h4>Export everything</h4>
      <p className="small">
        One file with every workspace of the organization: its records, documents and settings. It needs a recent sign-in.
      </p>
      <div className="row">
        <Button
          variant="secondary"
          pending={act.busy === 'export'}
          onClick={() =>
            void act
              .run('export', () => client.exportOrganization(props.org.orgId))
              .then((v) => {
                if (typeof v !== 'string') return;
                downloadText(`${props.org.orgId}-export.json`, v, 'application/json');
                setNote('The export was downloaded.');
              })
          }
        >
          Download the export
        </Button>
      </div>
      <h4>Delete the organization</h4>
      <p className="small">
        Every workspace closes at once. Nothing is removed during the grace period: you can still export or cancel. After it, XO erases
        everything and issues a signed certificate of deletion.
      </p>
      <ConfirmButton
        variant="danger"
        consequence={`${props.org.name} and all its workspaces close now and are erased when the grace period ends.`}
        confirmLabel="Delete the organization"
        typeToConfirm={props.org.name}
        onConfirm={() =>
          void act
            .run('delete', () => client.requestOrgDeletion(props.org.orgId, props.org.name))
            .then((v) => {
              if (v !== undefined) props.onChanged();
            })
        }
      >
        Delete the organization
      </ConfirmButton>
      {note !== undefined ? (
        <p role="status" className="small">
          {note}
        </p>
      ) : null}
      {act.problem !== undefined ? <ProblemNotice problem={act.problem} /> : null}
    </div>
  );
}

/**
 * X4: the organisation's catalogue of XOs on this server, for other XO servers: its address, who can read it, and the tokens other
 * servers use to read it or publish to it (each shown once, revocable at once).
 */
function Catalogue(props: { orgId: string; catalogue: Extract<OrgCatalogue, { hosting: true }>; onChanged: () => void }) {
  const { client } = useSession();
  const { busy, problem, run } = useAct(props.onChanged);
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<'read' | 'publish' | 'runner'>('read');
  const [runnerKey, setRunnerKey] = useState('');
  const [made, setMade] = useState<{ label: string; secret: string } | undefined>(undefined);
  const c = props.catalogue;
  const inForce = c.tokens.filter((t) => t.revokedAt === undefined);
  return (
    <div className="stack" aria-label="XO catalogue">
      <p className="small muted">
        Other XO servers can find, install and update this organization’s XOs here, and publish to it. It holds{' '}
        {c.packages === 1 ? '1 XO' : `${c.packages} XOs`}.
      </p>
      {c.url !== null ? (
        <p className="small">
          Its address: <code>{c.url}</code>
        </p>
      ) : (
        <p className="small muted">This server has no public address set (XO_PUBLIC_BASE_URL), so other servers cannot reach it yet.</p>
      )}
      <div className="row">
        <span className="small">{c.visibility === 'public' ? 'Anyone can read it.' : 'Only servers with a token can read it.'}</span>
        <Button
          variant="quiet"
          pending={busy === 'vis'}
          onClick={() => run('vis', () => client.setOrgCatalogueVisibility(props.orgId, c.visibility === 'public' ? 'private' : 'public'))}
        >
          {c.visibility === 'public' ? 'Make it private' : 'Let anyone read it'}
        </Button>
      </div>
      {inForce.length > 0 ? (
        <ul className="stack" aria-label="Registry tokens">
          {inForce.map((t) => (
            <li key={t.tokenId} className="row">
              <strong>{t.label}</strong>
              <Badge tone="neutral">
                {t.scope === 'publish' ? 'Reads and publishes' : t.scope === 'runner' ? 'Verified runner' : 'Reads'}
              </Badge>
              <span className="small muted">{t.lastUsedAt !== undefined ? `last used ${formatWhen(t.lastUsedAt)}` : 'not used yet'}</span>
              <Button
                variant="quiet"
                aria-label={`Revoke the token for ${t.label}`}
                pending={busy === `rev:${t.tokenId}`}
                onClick={() => run(`rev:${t.tokenId}`, () => client.revokeRegistryToken(props.orgId, t.tokenId))}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">No tokens yet.</p>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const forLabel = label.trim();
          void run('make', () =>
            client.makeRegistryToken(props.orgId, scope, forLabel, scope === 'runner' ? runnerKey.trim() : undefined),
          ).then((v) => {
            const r = v as { secret?: string } | undefined;
            if (r?.secret !== undefined) {
              setMade({ label: forLabel, secret: r.secret });
              setLabel('');
              setRunnerKey('');
            }
          });
        }}
      >
        <label className="small">
          For{' '}
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Partner firm’s XO server"
            aria-label="Who the token is for"
          />
        </label>
        <label className="small">
          It may{' '}
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value === 'publish' || e.target.value === 'runner' ? e.target.value : 'read')}
            aria-label="What the token may do"
          >
            <option value="read">read</option>
            <option value="publish">read and publish</option>
            <option value="runner">re-run challenged scores (a verified runner)</option>
          </select>
        </label>
        {scope === 'runner' ? (
          <label className="small">
            Its server’s signing key{' '}
            <textarea
              value={runnerKey}
              onChange={(e) => setRunnerKey(e.target.value)}
              rows={3}
              aria-label="The runner server’s signing key"
              placeholder="-----BEGIN PUBLIC KEY-----"
            />
          </label>
        ) : null}
        <Button
          type="submit"
          disabled={label.trim() === '' || (scope === 'runner' && !runnerKey.includes('PUBLIC KEY'))}
          pending={busy === 'make'}
        >
          Make a token
        </Button>
      </form>
      {made !== undefined ? (
        <div className="notice notice-success small" role="status">
          <p>The token for {made.label} — copy it now; it is not shown again:</p>
          <code className="mono">{made.secret}</code>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function Domains(props: { org: OrganizationSummary }) {
  const { client } = useSession();
  const domains = useLoad(() => client.companyDomains(props.org.orgId), [client, props.org.orgId]);
  const [domain, setDomain] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const list: readonly CompanyDomain[] = loadedValue(domains.state) ?? [];
  const run = async (key: string, fn: () => Promise<{ ok: true; value: unknown } | { ok: false; problem: ApiProblem }>) => {
    setBusy(key);
    setProblem(undefined);
    const r = await fn();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    const v = r.value as CompanyDomain | undefined;
    if (v?.problem !== undefined) setNotes((n) => ({ ...n, [v.domain]: v.problem! }));
    domains.reload();
  };
  return (
    <div className="stack" aria-label="Company domains">
      <p className="small muted">
        Colleagues who sign in with a verified address at a verified domain join this organization as members. Public mail domains (Gmail,
        Outlook, Rediffmail) cannot be claimed.
      </p>
      <ul className="stack">
        {list.map((d) => (
          <li key={d.domain} className="stack">
            <div className="row">
              <strong>{d.domain}</strong>
              <Badge tone={STATE_TONE[d.state]}>{STATE_LABEL[d.state]}</Badge>
            </div>
            {d.state !== 'verified' ? (
              <span className="small">
                Add a TXT record named <code>{d.record.name}</code> with the value <code>{d.record.value}</code>, then check it.
              </span>
            ) : null}
            {notes[d.domain] !== undefined ? <span className="small muted">{notes[d.domain]}</span> : null}
            <div className="row">
              {props.org.role === 'owner' || props.org.role === 'admin' ? (
                <Button
                  pending={busy === `v:${d.domain}`}
                  onClick={() => run(`v:${d.domain}`, () => client.verifyCompanyDomain(props.org.orgId, d.domain))}
                >
                  Check the record
                </Button>
              ) : null}
              {props.org.role === 'owner' ? (
                <Button
                  variant="quiet"
                  pending={busy === `r:${d.domain}`}
                  onClick={() => run(`r:${d.domain}`, () => client.releaseCompanyDomain(props.org.orgId, d.domain))}
                >
                  Release
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {props.org.role === 'owner' ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void run('claim', () => client.claimCompanyDomain(props.org.orgId, domain.trim())).then(() => setDomain(''));
          }}
        >
          <label className="small">
            Domain{' '}
            <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="yourcompany.com" aria-label="Domain to claim" />
          </label>
          <Button type="submit" disabled={domain.trim() === ''} pending={busy === 'claim'}>
            Claim
          </Button>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
