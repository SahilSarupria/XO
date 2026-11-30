# Connecting the pilot's real mailboxes

XO has been tested against fake IMAP, POP3, Microsoft Graph and Gmail servers. This page covers connecting real mailboxes: first
test each one, then connect it, then check that it keeps syncing. A mailbox is ready for shadow running only once all three steps
pass.

The settings below were checked on 30 November 2026. Studio suggests them as you type an address
(`GET …/source-connections/mail-provider`).

| Mailbox                     | Provider (how it was told)                                                | How XO reads it                                                | Before connecting                                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| aastha9ins@rediffmail.com   | Rediffmail (by its domain)                                                | POP3, `pop.rediffmail.com:995`, TLS, with the mailbox password | Free Rediffmail allows POP3 only, and POP3 access may have to be switched on (or bought) in Rediffmail's settings. If the account is Rediffmail Pro, choose IMAP with `imap.rediffmailpro.com:993`. |
| sukhvinder@instaraksha.com  | Google Workspace (the domain's mail is delivered to `aspmx.l.google.com`) | Gmail API, with a Google sign-in (read-only scope)             | The Workspace administrator may have to allow XO's Google app once (Admin console → Security → API controls).                                                                                       |
| aasthainsurance@hotmail.com | Outlook.com (by its domain)                                               | Microsoft Graph, with a Microsoft sign-in (`Mail.Read`)        | Since September 2024, Outlook.com and Hotmail refuse passwords from other mail apps, so a password will not work.                                                                                   |

## 1. Test from your own computer (POP3 and IMAP)

You can do this before XO is deployed. The password is used for this one sign-in; it is never printed or stored.

```sh
MAIL_PASSWORD='…' npm run mail:probe -w @xo/api -- aastha9ins@rediffmail.com
```

The command signs in and counts the last seven days' mail. It reads no message and changes nothing on the server. Possible
results:

- **Signed in:** the mailbox is ready to connect.
- **`sign_in`:** check the password, and check that POP3 is switched on for the account.
- **`not_reachable`:** check the server name. A network that blocks port 995 also gives this result.

The workspace this was built in has no route to outside mail servers, so this command has not been run against Rediffmail yet.

## 2. Connect in Studio, then test the connection

1. Open Connect → Connect a mailbox and type the address. Studio says who runs the mailbox, the suggested way to read it, and
   anything to switch on first.
2. Rediffmail: enter the password. Instaraksha: choose Sign in to Gmail. Hotmail: choose Sign in to Outlook. Set the read-from
   date to the start of the month to be labelled.
3. On the connection's page, press **Test the connection**. It answers with the number of messages in the last seven days and how
   long the check took, or with what went wrong.

Gmail and Microsoft sign-ins need the instance's OAuth clients configured (`docs/CREDENTIALS.md`):

- **Microsoft:** the app registration must accept personal Microsoft accounts. The default tenant `common` does.
- **Google:** `gmail.readonly` is a restricted scope. Until Google verifies the app, it runs in testing mode for up to 100 named
  test users. Add the pilot's Google account as a test user.

## 3. What to check after the first week

- Every connection shows **Up to date**, and its last sync shows no failures.
- On each extension, the **Not recorded** list is empty, or each entry in it has been decided. That list holds payment documents
  that were read but did not reach the ledger.
- For POP3, the server's sign-in limits are respected. A sync reads all its messages over one session, and it finds where the
  read-from date falls in a few round trips rather than one round trip per message.
