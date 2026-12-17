/**
 * O7 — the mail provider's events, and the operator's view of what XO will not send to.
 *
 *   POST   /system-mail/events            the provider (no sign-in): signed with XO_SYSTEM_MAIL_WEBHOOK_SECRET, as XO's HMAC
 *                                         (`x-xo-signature`), Svix (Resend) or HTTP Basic (Postmark). Hard bounces and complaints
 *                                         put the address on the suppression list; nothing else changes.
 *   GET    /instance/system-mail          instance operators: whether system mail is configured, which provider, the sender
 *   DELETE /instance/system-mail/suppressions   instance operators: { address } lifts a suppression (the person fixed their mailbox)
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  MailSuppressions,
  parseMailEvents,
  verifyBasic,
  verifySvixSignature,
  verifyWebhookSignature,
  type SystemMailConfig,
} from '../lifecycle/system-mail-providers.js';
import { isInstanceOperator } from '../instance/operators.js';

export const SYSTEM_MAIL_PUBLIC_PATHS = ['/system-mail/events'] as const;

export function registerSystemMailRoutes(
  router: Router,
  deps: {
    readonly config: SystemMailConfig | undefined;
    readonly dataRootDir: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly log?: (line: string) => void;
  },
): void {
  const suppressions = new MailSuppressions(deps.dataRootDir);
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };

  router.post(
    '/system-mail/events',
    guarded(async (req) => {
      const secret = deps.config?.webhookSecret;
      if (secret === undefined) throw new NotFoundError('route');
      const bytes = await (req.rawBodyLimited !== undefined ? req.rawBodyLimited(1_048_576) : req.rawBody());
      if (bytes.length > 1_048_576) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the event is too large');
      const raw = { value: bytes.toString('utf8') };
      const h = req.headers;
      const one = (k: string) => {
        const v = h[k];
        return Array.isArray(v) ? v[0] : v;
      };
      const signed =
        verifyWebhookSignature(secret, one('x-xo-signature'), raw.value) ||
        verifySvixSignature(
          secret,
          { id: one('svix-id'), timestamp: one('svix-timestamp'), signature: one('svix-signature') },
          raw.value,
        ) ||
        verifyBasic(secret, one('authorization'));
      if (!signed) throw new XoError(ErrorCode.AUTH_TOKEN_INVALID, 'the event is not signed with the webhook secret');
      let body: unknown;
      try {
        body = JSON.parse(raw.value);
      } catch {
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the event is not JSON');
      }
      let suppressed = 0;
      const events = parseMailEvents(body);
      for (const e of events)
        if (e.kind === 'hard_bounce' || e.kind === 'complaint') if (await suppressions.add(e.address, e.kind)) suppressed++;
      deps.log?.(`system_mail_events ${JSON.stringify({ events: events.length, suppressed })}`);
      return json(200, { received: events.length, suppressed });
    }),
  );

  router.get(
    '/instance/system-mail',
    guarded(async (req) => {
      if (!(await isInstanceOperator(deps.env, deps.dataRootDir, req.identity?.identityId))) throw new NotFoundError('route');
      const c = deps.config;
      return json(200, {
        configured: c !== undefined,
        ...(c !== undefined ? { provider: c.provider, from: c.from, events: c.webhookSecret !== undefined } : {}),
      });
    }),
  );

  router.delete(
    '/instance/system-mail/suppressions',
    guarded(async (req) => {
      if (!(await isInstanceOperator(deps.env, deps.dataRootDir, req.identity?.identityId))) throw new NotFoundError('route');
      const r = await req.json();
      if (!r.ok) throw r.error;
      const address = (r.value as { address?: unknown } | null)?.address;
      if (typeof address !== 'string') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"address" is required');
      return json(200, { lifted: await suppressions.remove(address) });
    }),
  );
}
