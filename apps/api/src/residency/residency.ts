/**
 * S5 — data residency by region: the instance's declared region, whether it is verified, where each outside service processes, and
 * (with `XO_DATA_RESIDENCY=enforce`) the refusals that keep customer data in the region's country.
 */
import { regionLabel } from '../workspace/regions.js';
import { checkInstanceLocation, countryOfRegion, type LocationCheck } from './instance-location.js';
import { processingLocations, type ProcessingLocation } from './processing-locations.js';

type Env = Readonly<Record<string, string | undefined>>;
export type ResidencyMode = 'none' | 'state' | 'enforce';

export function residencyMode(env: Env): ResidencyMode {
  if ((env['XO_INSTANCE_REGION'] ?? '').trim() === '') return 'none';
  return (env['XO_DATA_RESIDENCY'] ?? '').trim() === 'enforce' ? 'enforce' : 'state';
}

let known: Promise<LocationCheck> | undefined;

/** Where this machine is, asked once per process (start-up asks first; a route asks only when start-up did not). */
export function instanceLocation(): Promise<LocationCheck> {
  known ??= checkInstanceLocation();
  return known;
}

/** Start-up (and tests) record what was found, so routes never ask again. */
export function setInstanceLocation(check: LocationCheck): void {
  known = Promise.resolve(check);
}

export interface ResidencyReport {
  readonly mode: ResidencyMode;
  readonly region: string | null;
  readonly regionLabel: string | null;
  readonly country: string | null;
  readonly instance: LocationCheck & { readonly attested: boolean };
  readonly services: readonly ProcessingLocation[];
  /** Services that receive customer data outside the country, or where it is unknown. */
  readonly outside: readonly string[];
}

export function residencyReport(env: Env, check: LocationCheck): ResidencyReport {
  const region = (env['XO_INSTANCE_REGION'] ?? '').trim() || null;
  const services = processingLocations(env, check);
  return {
    mode: residencyMode(env),
    region,
    regionLabel: region === null ? null : (regionLabel(region) ?? null),
    country: region === null ? null : (countryOfRegion(region) ?? null),
    instance: { ...check, attested: /^(1|true)$/i.test((env['XO_INSTANCE_LOCATION_ATTESTED'] ?? '').trim()) },
    services,
    outside: services.filter((s) => s.customerData && s.inCountry !== true).map((s) => s.id),
  };
}

/**
 * With `enforce`, the instance does not start unless it is verified (or attested) in its region's country and every service that
 * receives customer data processes there. Returns the problems, one per line; none means it may start.
 */
export function residencyProblems(env: Env, check: LocationCheck): string[] {
  if (residencyMode(env) !== 'enforce') return [];
  const r = residencyReport(env, check);
  const problems: string[] = [];
  const self = r.services.find((s) => s.id === 'instance')!;
  if (self.inCountry !== true)
    problems.push(
      check.verified
        ? `this machine is in ${check.cloud} ${check.cloudRegion} (${check.country ?? 'an unknown country'}), not in ${r.country} as XO_INSTANCE_REGION=${r.region} declares`
        : `where this machine is cannot be verified (${check.reason}); on a server no cloud can place, the operator attests it with XO_INSTANCE_LOCATION_ATTESTED=1`,
    );
  for (const s of r.services)
    if (s.id !== 'instance' && s.customerData && s.inCountry !== true)
      problems.push(
        s.inCountry === false
          ? `${s.name} processes outside ${r.country} (${s.where}) and receives ${s.receives}`
          : `where ${s.name} processes is unknown (${s.where}); state it with XO_PROCESSING_LOCATIONS=${s.id}=<COUNTRY> once its contract says so`,
      );
  return problems;
}

/** Whether a workspace may declare this region here: with `enforce`, only one in the instance's country. */
export function workspaceRegionProblem(env: Env, regionId: string): string | undefined {
  if (residencyMode(env) !== 'enforce') return undefined;
  const here = countryOfRegion((env['XO_INSTANCE_REGION'] ?? '').trim());
  const there = countryOfRegion(regionId);
  return here !== undefined && there === here
    ? undefined
    : `this instance keeps data in ${here ?? 'its region'}: a workspace here may declare only a region in that country`;
}
