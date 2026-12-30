/**
 * G2g — filing a workflow's documents into a person's own drive (Google Drive, OneDrive), through a sign-in that has the
 * `files.write` capability.
 *
 * Every request goes through the UW-9 broker (`use`: the token is revealed only into the request's header) and the pinned egress
 * transport, to the provider's own API host only. Microsoft's upload-session addresses carry their own short-lived authorisation:
 * they are sent WITHOUT the token, and only to Microsoft storage hosts.
 */
import {
  DRIVE_API_HOSTS,
  MICROSOFT_DOWNLOAD_HOSTS,
  type CloudDriveProvider,
  type DriveFilingHttp,
  type DriveFilingResponse,
} from '@xo/connect';
import { CredentialError, OAUTH_PROVIDERS, egress, revealSecret, type EgressPolicy, type EgressResponse } from '@xo/connectors';
import { workspaceBroker, type CredentialsConfig } from '../credentials/credentials.js';
import type { ReaderContext } from './readers.js';

const TIMEOUT_MS = 120_000;
/** The largest document XO files in one piece: the largest a workspace keeps (25 MB), with room for a request's framing. */
export const FILING_MAX_BYTES = 26 * 1024 * 1024;
/** Where Microsoft's upload sessions live: SharePoint (work and school) and OneDrive personal storage. */
const MICROSOFT_UPLOAD_HOSTS: readonly string[] = [...MICROSOFT_DOWNLOAD_HOSTS, 'api.onedrive.com'];

/** A drive a plan may file into: a sign-in that can file there. */
export interface FilingDrive {
  readonly credentialId: string;
  readonly provider: CloudDriveProvider;
  /** "Google Drive of ops@acme.example". */
  readonly name: string;
}

const DRIVE_NAMES: Readonly<Record<CloudDriveProvider, string>> = { google: 'Google Drive', microsoft: 'OneDrive' };

export const filingScopes = (provider: CloudDriveProvider): readonly string[] =>
  OAUTH_PROVIDERS[provider].capabilityScopes['files.write'] ?? [];

/** The drives this workspace's sign-ins can file into, newest first. */
export async function filingDrives(ctx: Pick<ReaderContext, 'workspace' | 'dataConfig'>): Promise<FilingDrive[]> {
  const cfg: CredentialsConfig | undefined = await ctx.dataConfig.credentials?.();
  if (cfg === undefined) return [];
  const all = await workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, cfg).list();
  return all
    .filter((c) => c.state === 'active' && (c.provider === 'google' || c.provider === 'microsoft'))
    .filter((c) => {
      const need = filingScopes(c.provider as CloudDriveProvider);
      const norm = OAUTH_PROVIDERS[c.provider as CloudDriveProvider].normalizeScope;
      const granted = new Set(c.scopes.map(norm));
      return need.length > 0 && need.every((s) => granted.has(norm(s)));
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((c) => ({
      credentialId: c.credentialId,
      provider: c.provider as CloudDriveProvider,
      name: `${DRIVE_NAMES[c.provider as CloudDriveProvider]} of ${c.accountLabel ?? 'the connected account'}`,
    }));
}

/** Authorised drive HTTP for filing with one sign-in: every call a broker `use` that needs `files.write`. */
export async function driveFilingHttp(ctx: ReaderContext, credentialId: string, provider: CloudDriveProvider): Promise<DriveFilingHttp> {
  const cfg: CredentialsConfig | undefined = await ctx.dataConfig.credentials?.();
  if (cfg === undefined) throw new CredentialError('unavailable', 'connections are not configured on this instance (XO_CREDENTIALS_KEY)');
  const broker = workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, cfg, ctx.audit);
  const scopes = filingScopes(provider);
  if (scopes.length === 0)
    throw new CredentialError('scope_insufficient', `${OAUTH_PROVIDERS[provider].displayName} cannot file documents`);
  const need = { scopes, purpose: 'filing:write' };
  const policy = (hosts: readonly string[]): EgressPolicy => ({
    allowedHosts: hosts,
    maxRequestBytes: FILING_MAX_BYTES,
    maxResponseBytes: 1024 * 1024,
  });
  const deps = cfg.oauth ?? {};
  const answer = (r: EgressResponse): DriveFilingResponse => {
    let body: unknown;
    if (r.body.trim() !== '')
      try {
        body = JSON.parse(r.body) as unknown;
      } catch {
        body = undefined;
      }
    return { status: r.status, headers: r.headers, body };
  };
  return {
    async send(req) {
      const r = await broker.use(credentialId, need, async (h) => {
        if (h.accessToken === undefined) throw new CredentialError('kind_mismatch', 'the credential has no access token');
        return egress(
          {
            url: req.url,
            method: req.method,
            headers: {
              ...(req.headers ?? {}),
              ...(req.json !== undefined ? { 'content-type': 'application/json; charset=UTF-8' } : {}),
              ...(req.bytes !== undefined ? { 'content-type': req.contentType ?? 'application/octet-stream' } : {}),
              authorization: `Bearer ${revealSecret(h.accessToken)}`,
              accept: 'application/json',
            },
            ...(req.json !== undefined ? { body: JSON.stringify(req.json) } : req.bytes !== undefined ? { body: req.bytes } : {}),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
          policy(DRIVE_API_HOSTS[provider].filter((x) => x !== 'docs.google.com')),
          deps,
        );
      });
      return answer(r);
    },
    async sendUnauthorised(req) {
      if (provider !== 'microsoft') throw new Error('only Microsoft uploads go to an address of their own');
      // No Authorization header: the upload address carries its own short-lived authorisation.
      const r = await egress(
        {
          url: req.url,
          method: 'PUT',
          headers: { ...req.headers, 'content-type': 'application/octet-stream' },
          body: req.bytes,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
        policy(MICROSOFT_UPLOAD_HOSTS),
        deps,
      );
      return answer(r);
    },
  };
}
