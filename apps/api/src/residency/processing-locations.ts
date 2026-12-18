/**
 * S5 — every outside service this instance is configured to send something to, what it sends there, and where that service
 * processes it, with how XO knows:
 *
 *   this_instance        runs on this instance's own machine or network (a loopback or private address)
 *   endpoint             read from the configured address, which names its cloud region (email-smtp.ap-south-1.amazonaws.com)
 *   provider_statement   what the provider publishes about where it processes (the source is given; docs/RESIDENCY.md)
 *   operator_statement   the operator stated it (`XO_PROCESSING_LOCATIONS`), for a service XO cannot see into
 *   unknown              none of these
 *
 * Only services that are configured are listed. Nothing here sends anything: it reads settings.
 */
import { providerLocality } from '@xo/ai-core';
import { countryOfCloudRegion, countryOfRegion, type LocationCheck } from './instance-location.js';

export type Basis = 'this_instance' | 'endpoint' | 'provider_statement' | 'operator_statement' | 'unknown';

export interface ProcessingLocation {
  readonly id: string;
  readonly kind: 'instance' | 'model' | 'mail' | 'sign_in' | 'database' | 'backup' | 'keys' | 'billing';
  readonly name: string;
  /** What XO sends there, in plain words. */
  readonly receives: string;
  /** Whether it receives the customer's own data (documents, records, messages), as opposed to keys, sign-ins or masked requests. */
  readonly customerData: boolean;
  readonly where: string;
  /** ISO 3166-1 alpha-2, or `GLOBAL` for any country, when known. */
  readonly country?: string;
  readonly basis: Basis;
  readonly source?: string;
  /** Against the instance's declared country: true, false, or null (unknown, or no region declared). */
  readonly inCountry: boolean | null;
}

type Env = Readonly<Record<string, string | undefined>>;
const set = (env: Env, k: string): string | undefined => {
  const v = env[k]?.trim();
  return v === undefined || v === '' ? undefined : v;
};

const AWS_REGION_IN_HOST =
  /(?:^|[.-])((?:us|eu|ap|ca|sa|me|af|il|mx)-(?:north|south|east|west|central|northeast|southeast|northwest|southwest)-\d)(?:\.|$)/;
const GCP_REGION_IN_HOST = /^((?:asia|europe|us|australia|northamerica|southamerica|me|africa)-[a-z]+\d)-/;

/** The country a service's address names: an AWS or Google Cloud regional host. */
export function countryOfHost(host: string): { country: string; region: string } | undefined {
  const h = host.toLowerCase();
  const aws = h.endsWith('.amazonaws.com') || h.endsWith('.api.aws') ? AWS_REGION_IN_HOST.exec(h)?.[1] : undefined;
  if (aws !== undefined) {
    const c = countryOfCloudRegion('aws', aws);
    return c === undefined ? undefined : { country: c, region: aws };
  }
  const gcp = h.endsWith('.googleapis.com') ? GCP_REGION_IN_HOST.exec(h)?.[1] : undefined;
  if (gcp !== undefined) {
    const c = countryOfCloudRegion('gcp', gcp);
    return c === undefined ? undefined : { country: c, region: gcp };
  }
  return undefined;
}

const hostOf = (url: string): string | undefined => {
  try {
    return new URL(url.includes('://') ? url : `x://${url}`).hostname || undefined;
  } catch {
    return undefined;
  }
};

/** `XO_PROCESSING_LOCATIONS`: `mail=IN,knowledge-database=IN` — the operator's statement for services XO cannot see into. */
export function operatorStatements(env: Env): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const part of (set(env, 'XO_PROCESSING_LOCATIONS') ?? '').split(',')) {
    const m = /^\s*([a-z][a-z0-9-]{1,40})\s*=\s*([A-Z]{2})\s*$/.exec(part);
    if (m !== null) out.set(m[1]!, m[2]!);
  }
  return out;
}

const SOURCES = {
  anthropic: 'https://platform.claude.com/docs/en/manage-claude/data-residency',
  openai: 'https://developers.openai.com/api/docs/guides/data-residency',
  gemini: 'https://firebase.google.com/docs/ai-logic/locations',
  azure: 'https://learn.microsoft.com/azure/ai-services/openai/how-to/deployment-types',
  postmark: 'https://postmarkapp.com/euprivacy',
  resend: 'https://resend.com/security/gdpr',
  sendgrid: 'https://www.twilio.com/docs/sendgrid/data-residency/faq',
  razorpay: 'https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=11244',
} as const;

/**
 * Every configured outside service, with where it processes. `instanceCountry` is the declared region's country (undefined: none
 * declared); `check` is what the start-up location check found.
 */
export function processingLocations(env: Env, check: LocationCheck | undefined): ProcessingLocation[] {
  const region = set(env, 'XO_INSTANCE_REGION');
  const instanceCountry = region !== undefined ? countryOfRegion(region) : undefined;
  const stated = operatorStatements(env);
  const residency = set(env, 'XO_RESIDENCY') ?? 'strict_local';
  const contracted = new Set(
    (set(env, 'XO_HOSTED_MODEL_PROVIDERS') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
  );
  const verdict = (country: string | undefined): boolean | null =>
    instanceCountry === undefined || country === undefined ? null : country === instanceCountry;
  const out: ProcessingLocation[] = [];
  const add = (p: Omit<ProcessingLocation, 'inCountry'>) => {
    const s = stated.get(p.id);
    const q =
      s !== undefined && (p.basis === 'unknown' || p.basis === 'operator_statement')
        ? { ...p, country: s, basis: 'operator_statement' as const, where: `${p.where}; the operator states ${s}` }
        : p;
    out.push({ ...q, inCountry: q.country === 'GLOBAL' ? (instanceCountry === undefined ? null : false) : verdict(q.country) });
  };
  /** A service at an address: on this instance's network, in the region its host names, or unknown. */
  const byAddress = (
    id: string,
    kind: ProcessingLocation['kind'],
    name: string,
    receives: string,
    customerData: boolean,
    address: string,
  ) => {
    const host = hostOf(address);
    // the same rule residency uses for a model's address: loopback, a private range, or a name that cannot be a public host
    const local =
      host !== undefined &&
      providerLocality('ollama', `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}`) === 'local';
    const named = host === undefined ? undefined : countryOfHost(host);
    add({
      id,
      kind,
      name,
      receives,
      customerData,
      ...(local
        ? {
            where: 'this instance’s own network',
            basis: 'this_instance' as const,
            ...(instanceCountry !== undefined ? { country: instanceCountry } : {}),
          }
        : named !== undefined
          ? { where: `${host} (${named.region})`, basis: 'endpoint' as const, country: named.country }
          : { where: host ?? address, basis: 'unknown' as const }),
    });
  };

  // the instance itself: its data directory, every workspace's documents, records and audit
  add({
    id: 'instance',
    kind: 'instance',
    name: 'This XO instance (its data directory)',
    receives: 'everything: documents, records, knowledge, audit',
    customerData: true,
    ...(check?.verified === true
      ? {
          where: `${check.cloud} ${check.cloudRegion}`,
          basis: 'endpoint' as const,
          ...(check.country !== undefined ? { country: check.country } : {}),
        }
      : region !== undefined && /^(1|true)$/i.test(set(env, 'XO_INSTANCE_LOCATION_ATTESTED') ?? '')
        ? {
            where: `declared ${region}, attested by the operator`,
            basis: 'operator_statement' as const,
            ...(instanceCountry !== undefined ? { country: instanceCountry } : {}),
          }
        : {
            where:
              region !== undefined
                ? `declared ${region}, not verified (${check?.verified === false ? check.reason : 'not checked'})`
                : 'not declared',
            basis: 'unknown' as const,
          }),
  });

  // models: what each one may receive depends on residency (docs/RESIDENCY.md)
  const hosted = (id: string): string =>
    residency === 'strict_local'
      ? 'nothing: residency strict_local sends no request to a hosted model'
      : residency === 'masked_hosted'
        ? contracted.has(id)
          ? 'typed requests only: descriptions of data, synthetic and tokenised records, never a value'
          : 'nothing: it is not a contracted provider (XO_HOSTED_MODEL_PROVIDERS)'
        : 'any request, as written (residency open, development only)';
  // a typed request carries no customer value (docs/RESIDENCY.md); only `open` sends requests as written
  const hostedCarriesData = (_id: string): boolean => residency === 'open';
  if (set(env, 'ANTHROPIC_API_KEY') !== undefined)
    add({
      id: 'anthropic',
      kind: 'model',
      name: 'Anthropic API',
      receives: hosted('anthropic'),
      customerData: hostedCarriesData('anthropic'),
      where: 'any geography (requests are sent with the default, global, inference geography; the other choice is the United States)',
      country: 'GLOBAL',
      basis: 'provider_statement',
      source: SOURCES.anthropic,
    });
  if (set(env, 'OPENAI_API_KEY') !== undefined)
    add({
      id: 'openai',
      kind: 'model',
      name: 'OpenAI API',
      receives: hosted('openai'),
      customerData: hostedCarriesData('openai'),
      where: 'decided by the OpenAI project; XO calls api.openai.com, not a regional endpoint, so processing is not kept in one country',
      country: 'GLOBAL',
      basis: 'provider_statement',
      source: SOURCES.openai,
    });
  if (set(env, 'GEMINI_API_KEY') !== undefined)
    add({
      id: 'gemini',
      kind: 'model',
      name: 'Gemini Developer API',
      receives: hosted('gemini'),
      customerData: hostedCarriesData('gemini'),
      where: 'Google’s global pool (the Gemini Developer API offers no regional processing)',
      country: 'GLOBAL',
      basis: 'provider_statement',
      source: SOURCES.gemini,
    });
  if (set(env, 'AZURE_OPENAI_ENDPOINT') !== undefined) {
    const az = set(env, 'AZURE_OPENAI_REGION');
    const c = az !== undefined ? countryOfCloudRegion('azure', az) : undefined;
    add({
      id: 'azure-openai',
      kind: 'model',
      name: 'Azure OpenAI',
      receives: hosted('azure-openai'),
      customerData: hostedCarriesData('azure-openai'),
      ...(c !== undefined
        ? {
            where: `the resource’s geography (${az}), for a Standard (regional) deployment; a Global or Data Zone deployment may process elsewhere`,
            country: c,
            basis: 'operator_statement' as const,
            source: SOURCES.azure,
          }
        : {
            where: 'the resource’s Azure geography for a Standard deployment; set AZURE_OPENAI_REGION to state it',
            basis: 'unknown' as const,
            source: SOURCES.azure,
          }),
    });
  }
  const ollama = set(env, 'OLLAMA_BASE_URL');
  if (ollama !== undefined || /^(1|true)$/i.test(set(env, 'XO_API_OLLAMA_ENABLED') ?? ''))
    byAddress(
      'ollama',
      'model',
      'Ollama',
      'chat and model steps, with their real inputs (a local model)',
      true,
      ollama ?? 'http://localhost:11434',
    );

  // XO's own mail: addresses and the message (sign-up codes, invitations, notifications)
  const mail = set(env, 'XO_SYSTEM_MAIL');
  const mailReceives = 'people’s addresses and XO’s messages to them (codes, invitations, notifications)';
  if (mail === 'postmark')
    add({
      id: 'mail',
      kind: 'mail',
      name: 'Postmark (XO’s mail)',
      receives: mailReceives,
      customerData: true,
      where: 'the United States (a data centre near Chicago and AWS)',
      country: 'US',
      basis: 'provider_statement',
      source: SOURCES.postmark,
    });
  else if (mail === 'resend')
    add({
      id: 'mail',
      kind: 'mail',
      name: 'Resend (XO’s mail)',
      receives: mailReceives,
      customerData: true,
      where: 'the United States (the sending region does not move stored data)',
      country: 'US',
      basis: 'provider_statement',
      source: SOURCES.resend,
    });
  else if (mail === 'sendgrid')
    add({
      id: 'mail',
      kind: 'mail',
      name: 'Twilio SendGrid (XO’s mail)',
      receives: mailReceives,
      customerData: true,
      where: 'SendGrid’s global platform (api.sendgrid.com; its only regional option is the EU)',
      country: 'GLOBAL',
      basis: 'provider_statement',
      source: SOURCES.sendgrid,
    });
  else if (mail === 'smtp' && set(env, 'XO_SYSTEM_MAIL_SMTP_HOST') !== undefined)
    byAddress('mail', 'mail', 'Mail relay (SMTP, XO’s mail)', mailReceives, true, set(env, 'XO_SYSTEM_MAIL_SMTP_HOST')!);

  // sign-in and connected accounts: identities, and what a person connects (their own Google or Microsoft data)
  if (set(env, 'XO_API_GOOGLE_CLIENT_ID') !== undefined || set(env, 'XO_OAUTH_GOOGLE_CLIENT_ID') !== undefined)
    add({
      id: 'google',
      kind: 'sign_in',
      name: 'Google (sign-in, connected accounts)',
      receives: 'sign-ins, and requests to the Google accounts a workspace connects (their data stays in that account)',
      customerData: false,
      where: 'Google’s global infrastructure',
      country: 'GLOBAL',
      basis: 'provider_statement',
    });
  if (set(env, 'XO_OAUTH_MICROSOFT_CLIENT_ID') !== undefined)
    add({
      id: 'microsoft',
      kind: 'sign_in',
      name: 'Microsoft (sign-in, connected accounts)',
      receives: 'sign-ins, and requests to the Microsoft 365 tenants a workspace connects (their data stays in that tenant)',
      customerData: false,
      where: 'Microsoft’s cloud (each tenant’s data in its own geography)',
      country: 'GLOBAL',
      basis: 'provider_statement',
    });

  // the knowledge database, backups, the key service, billing
  if (set(env, 'XO_KNOWLEDGE_STORE') === 'postgres' && set(env, 'XO_KNOWLEDGE_DATABASE_URL') !== undefined)
    byAddress(
      'knowledge-database',
      'database',
      'Knowledge database (PostgreSQL)',
      'the knowledge base: every approved fact and its evidence',
      true,
      set(env, 'XO_KNOWLEDGE_DATABASE_URL')!,
    );
  if (set(env, 'XO_BACKUP_STORE') === 's3') {
    const endpoint = set(env, 'XO_BACKUP_S3_ENDPOINT');
    const r = set(env, 'XO_BACKUP_S3_REGION');
    const c = endpoint === undefined && r !== undefined ? countryOfCloudRegion('aws', r) : undefined;
    if (c !== undefined)
      add({
        id: 'backups',
        kind: 'backup',
        name: 'Off-site backups (S3)',
        receives: 'encrypted backups of the whole data directory',
        customerData: true,
        where: `AWS ${r}`,
        country: c,
        basis: 'endpoint',
      });
    else
      byAddress(
        'backups',
        'backup',
        'Off-site backups (S3-compatible)',
        'encrypted backups of the whole data directory',
        true,
        endpoint ?? r ?? 'unknown',
      );
  }
  if (set(env, 'XO_KMS') === 'vault-transit' && set(env, 'XO_KMS_URL') !== undefined)
    byAddress(
      'kms',
      'keys',
      'Key service (Vault Transit)',
      'the wrapped instance key, to unwrap it at start',
      false,
      set(env, 'XO_KMS_URL')!,
    );
  if (set(env, 'XO_BILLING_PROVIDER') === 'razorpay')
    add({
      id: 'billing',
      kind: 'billing',
      name: 'Razorpay (billing)',
      receives: 'subscriptions and payments of organisations that pay',
      customerData: false,
      where: 'India (payment system data is stored only in India, by RBI direction)',
      country: 'IN',
      basis: 'provider_statement',
      source: SOURCES.razorpay,
    });
  return out;
}
