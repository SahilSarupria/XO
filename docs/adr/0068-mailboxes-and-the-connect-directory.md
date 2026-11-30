# ADR 0068: mailboxes are source connections, and XO Connect lists every connector

- Status: accepted (Phase 1.1; decided by Claude under the owner's delegation, 30 November 2026)
- Date: 2026-11-30

## Context

The first pilot (brokerage reconciliation, `docs/pilot/AASTHA_BROKERAGE_RECONCILIATION.md`) gets its evidence by email. Statements,
payment advices and replies arrive in several mailboxes on different providers:

- a free Rediffmail address, which offers POP3 only;
- a company domain;
- a Hotmail address, where Microsoft no longer accepts passwords.

Some statements are downloaded by hand from insurer portals into a folder. XO could read folders and drives, and send mail. It could
not read a mailbox.

The owner also asked that every outside system XO uses be visible in XO Connect. Before this change, the Connect catalog still
called Microsoft 365 and Google Workspace "coming soon" after drives had shipped. The workflow connectors appeared nowhere a person
could see them.

## Decision

1. **A mailbox is a source connection** (`kind: "mailbox"`). Each message is one `.eml` item, stored through the same door as an
   upload. The decisions follow from that:
   - UW-3's reading of emails and nested attachments, evidence, retirement and discovery apply unchanged.
   - No mail-specific store is needed.
   - No message is parsed outside the door.
2. **Four protocols, one port.** `@xo/connect` defines `MailboxPort`: list the oldest _n_ messages since a date, and read one
   message's raw bytes. It has four implementations:
   - IMAP and POP3 come from `@xo/connectors` (`imapMailboxReader`, `pop3MailboxReader`): minimal clients, pinned to the resolved
     address, private addresses refused, TLS only.
   - Graph and Gmail run over the authorised HTTP the drives use, restricted to `graph.microsoft.com` and `gmail.googleapis.com`.
3. **Read-only by construction.** Each protocol is held to read-only access, and the tests check every command sent:
   - IMAP uses `EXAMINE` and `BODY.PEEK` only.
   - POP3 never sends `DELE`.
   - The new OAuth capability `mail.read` asks for `Mail.Read` (Microsoft) and `gmail.readonly` (Google). It is asked for
     separately, like every capability.
   - Password credentials gain the provider `pop3`. A connection's credential must match its protocol and carry `message.read`.
4. **A window that walks forward.** Mail is append-only to XO.
   - The listing is marked `window: true`, so the sync keeps what falls outside it instead of retiring it.
   - Each sync starts three days before the newest message already held (or at the connection's `since`).
   - It reads oldest first, up to 500 messages. A large mailbox is read over several syncs with no cursor to store.
   - Reaching the limit is progress, not a partial sync.
5. **The XO Connect directory** (`CONNECTOR_DIRECTORY`, `GET /workspaces/{ws}/connect/directory`, "Everything XO can connect to"
   in Studio) lists every outside system XO talks to:
   - documents it reads (upload, server folder, computer folder, OneDrive/SharePoint, Google Drive);
   - mailboxes it reads (IMAP, POP3, Outlook/Hotmail/Microsoft 365, Gmail);
   - ways it sends mail (SMTP, Microsoft, Gmail);
   - systems a workflow step uses (HTTPS, webhook, Slack webhook, SMTP step, database, files, MCP).

   Each entry says what XO does there and what it never does, whether this instance can use it, and how many this workspace has
   connected. A test fails when a connection kind, mailbox protocol, sign-in capability, password provider or workflow connector is
   added without an entry.

6. **Forwarding is the fallback, not an XO inbox.** Receiving mail at an XO address would need MX records and an SMTP listener on
   every instance. A mailbox XO cannot sign in to can forward to one it can.

## Consequences

- The pilot's three mailboxes connect the same way, with or without a password:
  - Rediffmail: POP3, or IMAP on Rediffmail Pro.
  - The company domain: IMAP.
  - Hotmail: Microsoft sign-in.
- The manually downloaded statements remain a folder connection (`agent_folder`). That difference in channel is what Phase 2.3
  uses, as evidence, to propose an improvement. Nothing about it is hard-coded.
- Tests use in-repo fake IMAP and POP3 servers (`fakeImapServer`, `fakePop3Server`), exported for the rehearsals and the dummy
  experiment.
- No provider has been tried for real yet. The capability register says so.
- The older C7 `/connect/catalog` (desktop folder service) is unchanged. The directory is the complete list.
