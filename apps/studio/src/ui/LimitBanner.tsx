import { useState } from 'react';
import { loadedValue, Button, formatBytes } from './primitives';
import { Banner } from './kit';
import { useQuery, wsKey } from '../platform/query';
import { useSession } from './session';
import { usageWarnings } from '../domain/usageWarnings';

/**
 * U7 — one line on every screen when the organisation that owns this workspace is near a plan limit (80%) or has reached one,
 * before the platform starts refusing work. What is shown is what the platform reports; if usage cannot be read, nothing is
 * claimed. A "near" line can be put away for this visit; a reached limit stays until it is no longer reached.
 */
export function LimitBanner(props: { workspaceId: string; orgId: string | undefined; onOpen: () => void }) {
  if (props.orgId === undefined) return null;
  return <OrgLimitBanner workspaceId={props.workspaceId} orgId={props.orgId} onOpen={props.onOpen} />;
}

function OrgLimitBanner(props: { workspaceId: string; orgId: string; onOpen: () => void }) {
  const { client } = useSession();
  const [putAway, setPutAway] = useState<string | undefined>();
  const usage = useQuery(wsKey(props.workspaceId, `org-usage/${props.orgId}`), () => client.orgUsage(props.orgId), { pollMs: 300_000 });
  const u = loadedValue(usage.state);
  if (u === undefined) return null;
  const warnings = usageWarnings(u, (m, n) => (m === 'storageBytes' ? formatBytes(n) : String(n)));
  if (warnings.length === 0) return null;
  const reached = warnings.some((w) => w.level === 'reached');
  const key = warnings.map((w) => `${w.meter}:${w.level}`).join(',');
  if (!reached && putAway === key) return null;
  const first = warnings[0]!;
  return (
    <div className="stop-banner">
      <Banner tone={reached ? 'danger' : 'attention'} title={reached ? 'A plan limit is reached' : 'Near a plan limit'}>
        {first.text}
        {warnings.length > 1 ? ` ${warnings.length - 1} more ${warnings.length === 2 ? 'limit is' : 'limits are'} close too.` : ''}{' '}
        <Button variant="quiet" onClick={props.onOpen}>
          See plan and usage
        </Button>
        {!reached ? (
          <Button variant="quiet" onClick={() => setPutAway(key)}>
            Not now
          </Button>
        ) : null}
      </Banner>
    </div>
  );
}
