import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { CompanyDomain, OrganizationSummary } from '../platform/wire-sources';
import { Badge, Button, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const STATE_LABEL = {
  waiting_for_dns: 'Waiting for the DNS record',
  verified: 'Verified',
  lapsed: 'Record missing: joining paused',
} as const;
const STATE_TONE = { waiting_for_dns: 'neutral', verified: 'success', lapsed: 'warning' } as const;

/**
 * The person's organizations, and for an organization they own or administer, its company domains (ADR 0077): once a domain is
 * verified, colleagues who sign in with a verified address there join as members by themselves.
 */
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
        <section key={o.orgId} className="xoi-card stack" aria-label={o.name}>
          <div className="row">
            <h3>{o.name}</h3>
            <Badge tone="neutral">{o.role}</Badge>
            <span className="small muted">{o.memberCount === 1 ? '1 member' : `${o.memberCount} members`}</span>
          </div>
          {!o.personal && (o.role === 'owner' || o.role === 'admin') ? <Domains org={o} /> : null}
        </section>
      ))}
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
      <h4>Company domains</h4>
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
                  onClick={() => void run(`v:${d.domain}`, () => client.verifyCompanyDomain(props.org.orgId, d.domain))}
                >
                  Check the record
                </Button>
              ) : null}
              {props.org.role === 'owner' ? (
                <Button
                  variant="quiet"
                  pending={busy === `r:${d.domain}`}
                  onClick={() => void run(`r:${d.domain}`, () => client.releaseCompanyDomain(props.org.orgId, d.domain))}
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
