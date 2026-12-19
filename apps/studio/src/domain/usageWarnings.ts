/**
 * U7 — warnings before a limit: a meter at 80% of its plan's allowance is near it, at 100% it is reached. Each says what happens
 * at the limit (the platform refuses what would go past it) and what to do (change the plan, or wait for the month to turn).
 */
import type { Meter, OrgUsage } from '../platform/wire-org';

export const METER_WORDS: Readonly<Record<Meter, string>> = {
  runsPerMonth: 'Workflow runs this month',
  modelCallsPerMonth: 'Model calls this month',
  storageBytes: 'Storage',
  connectedSources: 'Connected sources',
  members: 'Members',
};
const AT_LIMIT: Readonly<Record<Meter, string>> = {
  runsPerMonth: 'new runs will not start until next month',
  modelCallsPerMonth: 'steps that ask a model will wait until next month',
  storageBytes: 'new files will not be accepted',
  connectedSources: 'no more sources can be connected',
  members: 'no one else can join',
};
const MONTHLY = new Set<Meter>(['runsPerMonth', 'modelCallsPerMonth']);

export interface UsageWarning {
  readonly meter: Meter;
  readonly level: 'near' | 'reached';
  readonly text: string;
}

export const NEAR = 0.8;

export function usageWarnings(
  u: Pick<OrgUsage, 'planName' | 'meters'>,
  show: (m: Meter, n: number) => string = (_m, n) => String(n),
): UsageWarning[] {
  const out: UsageWarning[] = [];
  for (const m of u.meters) {
    if (m.allowed === null || m.allowed <= 0) continue;
    const share = m.used / m.allowed;
    if (share < NEAR) continue;
    const what = METER_WORDS[m.limit] ?? m.limit;
    const fix = MONTHLY.has(m.limit) ? 'Change the plan, or wait for the month to turn.' : 'Change the plan, or make room.';
    out.push(
      share >= 1
        ? {
            meter: m.limit,
            level: 'reached',
            text: `${what}: the ${u.planName} plan’s limit of ${show(m.limit, m.allowed)} is reached, so ${AT_LIMIT[m.limit]}. ${fix}`,
          }
        : {
            meter: m.limit,
            level: 'near',
            text: `${what}: ${show(m.limit, m.used)} of ${show(m.limit, m.allowed)} used (${Math.floor(share * 100)}%). At the limit, ${AT_LIMIT[m.limit]}. ${fix}`,
          },
    );
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'reached' ? -1 : 1));
}
