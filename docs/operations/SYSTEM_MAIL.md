# XO's own mail (O7)

XO sends a few messages of its own: sign-up codes, sign-in links, organization invitations, and (U9) notifications of approvals,
questions and failures. These never go through a workflow's email connection or need a person's approval; a workflow's email does.

## Choosing a provider

| `XO_SYSTEM_MAIL` | Needs                                                                  | Notes                                                                                                                  |
| ---------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `smtp`           | `XO_SYSTEM_MAIL_SMTP_HOST`, `_PORT` (465 or 587), `_USER`, `_PASSWORD` | Any relay: Amazon SES (Mumbai region for India), Zoho, Google Workspace relay. Bounces arrive as mail, not events.     |
| `postmark`       | `XO_SYSTEM_MAIL_API_KEY` (server token)                                | Event webhook with HTTP Basic: user anything, password the webhook secret.                                             |
| `resend`         | `XO_SYSTEM_MAIL_API_KEY`                                               | Event webhook signed by Svix: set the signing secret as `XO_SYSTEM_MAIL_WEBHOOK_SECRET`.                               |
| `sendgrid`       | `XO_SYSTEM_MAIL_API_KEY`                                               | Point the event webhook through a relay that signs with XO's HMAC (SendGrid's own ECDSA signature is not checked yet). |

Always set `XO_SYSTEM_MAIL_FROM` to an address on a domain with SPF and DKIM for the provider. Every call goes through the pinned
egress (C8). An instance with no provider says so wherever a feature needs mail.

## Bounces and complaints

Point the provider's event webhook at `https://<instance>/system-mail/events` and set `XO_SYSTEM_MAIL_WEBHOOK_SECRET` (24+
characters). A hard bounce or a spam complaint puts the address (as a SHA-256) on the instance's suppression list; XO refuses to
send it anything more, and the feature that wanted to send says why. Soft bounces and deliveries are counted only. An operator lifts a
suppression once the person has fixed their mailbox:

```bash
curl -s -H "$H" $B/instance/system-mail
curl -s -H "$H" -X DELETE $B/instance/system-mail/suppressions -d '{"address":"person@example.com"}'
```

Evidence: `apps/api/test/system-mail.test.ts` (each provider's request, SMTP, each provider's event shape and signature, suppression
through the API). Not shown here: a send through a provider's real account (needs the account; it is part of the pilot set-up).
