/**
 * S5 — where this instance runs, declared and checked.
 *
 * `XO_INSTANCE_REGION` declares it (one of `GET /regions`, for example `in-mumbai`). At start-up the instance asks its cloud's
 * metadata service where it is: AWS (IMDSv2), Google Cloud, Microsoft Azure and Oracle Cloud each answer from a link-local address
 * only reachable from the machine itself, within a second. The answer is mapped to a country and compared with the declaration.
 * Off a cloud (a company's own server), nothing answers: the location is then declared, not verified, unless the operator attests
 * it (`XO_INSTANCE_LOCATION_ATTESTED=1`).
 */
import { REGIONS } from '../workspace/regions.js';

export type Cloud = 'aws' | 'gcp' | 'azure' | 'oci';

export type LocationCheck =
  | { readonly verified: true; readonly cloud: Cloud; readonly cloudRegion: string; readonly country: string | undefined }
  | { readonly verified: false; readonly reason: string };

/** Cloud regions by country (ISO 3166-1 alpha-2): the ones XO's regions sit in, and the main others. */
const CLOUD_COUNTRY: Readonly<Record<Cloud, Readonly<Record<string, string>>>> = {
  aws: {
    'ap-south-1': 'IN',
    'ap-south-2': 'IN',
    'us-east-1': 'US',
    'us-east-2': 'US',
    'us-west-1': 'US',
    'us-west-2': 'US',
    'eu-central-1': 'DE',
    'eu-west-1': 'IE',
    'eu-west-2': 'GB',
    'eu-west-3': 'FR',
    'ap-southeast-1': 'SG',
    'ap-southeast-2': 'AU',
    'ap-northeast-1': 'JP',
    'me-central-1': 'AE',
  },
  gcp: {
    'asia-south1': 'IN',
    'asia-south2': 'IN',
    'us-central1': 'US',
    'us-east1': 'US',
    'us-east4': 'US',
    'us-west1': 'US',
    'europe-west3': 'DE',
    'europe-west1': 'BE',
    'europe-west2': 'GB',
    'europe-west4': 'NL',
    'asia-southeast1': 'SG',
    'asia-northeast1': 'JP',
    'australia-southeast1': 'AU',
  },
  azure: {
    centralindia: 'IN',
    southindia: 'IN',
    westindia: 'IN',
    jioindiawest: 'IN',
    jioindiacentral: 'IN',
    eastus: 'US',
    eastus2: 'US',
    westus: 'US',
    westus2: 'US',
    centralus: 'US',
    germanywestcentral: 'DE',
    northeurope: 'IE',
    westeurope: 'NL',
    uksouth: 'GB',
    southeastasia: 'SG',
    japaneast: 'JP',
    australiaeast: 'AU',
  },
  oci: {
    'ap-mumbai-1': 'IN',
    'ap-hyderabad-1': 'IN',
    'us-ashburn-1': 'US',
    'us-phoenix-1': 'US',
    'eu-frankfurt-1': 'DE',
    'uk-london-1': 'GB',
    'ap-singapore-1': 'SG',
    'ap-tokyo-1': 'JP',
  },
};

/** The country of a cloud region; a Google zone (`asia-south1-a`) counts as its region. */
export function countryOfCloudRegion(cloud: Cloud, region: string): string | undefined {
  const r = region.trim().toLowerCase();
  const table = CLOUD_COUNTRY[cloud];
  return table[r] ?? (cloud === 'gcp' ? table[r.replace(/-[a-z]$/, '')] : undefined);
}

/** The country of one of XO's declared regions. */
export function countryOfRegion(regionId: string): string | undefined {
  return REGIONS.find((r) => r.id === regionId)?.country;
}

type Fetch = (
  url: string,
  init: { method?: string; headers?: Record<string, string>; signal: AbortSignal },
) => Promise<{
  ok: boolean;
  text(): Promise<string>;
}>;

async function ask(
  fetcher: Fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  method = 'GET',
): Promise<string | undefined> {
  try {
    const r = await fetcher(url, { method, headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return undefined;
    const t = (await r.text()).trim();
    return t === '' || t.length > 200 ? undefined : t;
  } catch {
    return undefined;
  }
}

/**
 * Asks the cloud metadata services, all at once, where this machine is. `fetcher` is the global fetch in production (it never follows
 * a redirect off the link-local address: a metadata service does not redirect).
 */
export async function checkInstanceLocation(fetcher: Fetch = fetch as unknown as Fetch, timeoutMs = 1000): Promise<LocationCheck> {
  const aws = (async () => {
    const token = await ask(
      fetcher,
      'http://169.254.169.254/latest/api/token',
      { 'x-aws-ec2-metadata-token-ttl-seconds': '60' },
      timeoutMs,
      'PUT',
    );
    if (token === undefined) return undefined;
    const region = await ask(
      fetcher,
      'http://169.254.169.254/latest/meta-data/placement/region',
      { 'x-aws-ec2-metadata-token': token },
      timeoutMs,
    );
    return region === undefined ? undefined : { cloud: 'aws' as const, region };
  })();
  const gcp = (async () => {
    const zone = await ask(
      fetcher,
      'http://metadata.google.internal/computeMetadata/v1/instance/zone',
      { 'metadata-flavor': 'Google' },
      timeoutMs,
    );
    const z = zone?.split('/').pop();
    return z === undefined ? undefined : { cloud: 'gcp' as const, region: z.replace(/-[a-z]$/, '') };
  })();
  const azure = (async () => {
    const region = await ask(
      fetcher,
      'http://169.254.169.254/metadata/instance/compute/location?api-version=2021-02-01&format=text',
      { metadata: 'true' },
      timeoutMs,
    );
    return region === undefined ? undefined : { cloud: 'azure' as const, region };
  })();
  const oci = (async () => {
    const region = await ask(
      fetcher,
      'http://169.254.169.254/opc/v2/instance/canonicalRegionName',
      { authorization: 'Bearer Oracle' },
      timeoutMs,
    );
    return region === undefined ? undefined : { cloud: 'oci' as const, region };
  })();
  const found = (await Promise.all([aws, gcp, azure, oci])).filter(
    (x): x is { cloud: Cloud; region: string } => x !== undefined && /^[a-z0-9-]{2,40}$/i.test(x.region),
  );
  if (found.length === 0)
    return {
      verified: false,
      reason: 'no cloud metadata service answered: this is not a supported cloud machine, or its metadata is blocked',
    };
  if (found.length > 1)
    return {
      verified: false,
      reason: `more than one cloud answered (${found.map((f) => f.cloud).join(', ')}); the location cannot be told`,
    };
  const f = found[0]!;
  return { verified: true, cloud: f.cloud, cloudRegion: f.region.toLowerCase(), country: countryOfCloudRegion(f.cloud, f.region) };
}
