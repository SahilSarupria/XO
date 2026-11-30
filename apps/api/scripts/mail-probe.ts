/**
 * Tests a real mailbox from this computer, before XO is deployed: signs in, lists the last week's mail (subjects are never printed)
 * and says how the sync would go. Reads no message and changes nothing on the server.
 *
 *   MAIL_PASSWORD='…' npm run mail:probe -w @xo/api -- accounts@rediffmail.com
 *   MAIL_PASSWORD='…' npm run mail:probe -w @xo/api -- someone@company.example --protocol imap --host imap.company.example
 *
 * Outlook.com, Hotmail and Gmail need a sign-in with the provider: test them from Studio once the instance is running.
 */
import { imapMailboxReader, pop3MailboxReader } from '@xo/connectors';
import { mailProviderFor } from '@xo/connect';
import { mailHostsOf, probeMailbox } from '../src/source-connections/mail-probe.js';

const args = process.argv.slice(2);
const address = args.find((a) => a.includes('@'));
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (address === undefined) {
  console.error(
    'usage: MAIL_PASSWORD=… npm run mail:probe -w @xo/api -- <address> [--protocol pop3|imap] [--host h] [--port n] [--user u]',
  );
  process.exit(2);
}
const suggestion = mailProviderFor(address, await mailHostsOf(address.split('@')[1]!, process.env));
console.log(`${address}: ${suggestion.provider} (${suggestion.basis === 'unknown' ? 'not recognised' : 'recognised'})`);
for (const n of suggestion.notes) console.log(`  - ${n}`);
const protocol = (flag('protocol') ?? suggestion.protocol) as string;
if (protocol !== 'pop3' && protocol !== 'imap') {
  console.log(
    `\nThis mailbox is read through ${protocol === 'gmail_api' ? 'Google' : 'Microsoft'}'s API with a sign-in: test it from Studio.`,
  );
  process.exit(0);
}
const password = process.env['MAIL_PASSWORD'];
if (password === undefined || password === '') {
  console.error('\nSet MAIL_PASSWORD to the mailbox password (it is used for this sign-in only and never printed or stored).');
  process.exit(2);
}
const host = flag('host') ?? suggestion.host;
if (host === undefined) {
  console.error('\nGive the server with --host.');
  process.exit(2);
}
const port = Number(flag('port') ?? (protocol === 'imap' ? 993 : 995));
const server = { host, port, security: 'tls' as const, user: flag('user') ?? address, password };
console.log(`\nSigning in to ${host}:${port} (${protocol.toUpperCase()}, TLS)…`);
const r = await probeMailbox(
  async () => (protocol === 'imap' ? imapMailboxReader(server, ['INBOX']) : pop3MailboxReader(server)),
  new Date(),
);
if (r.ok) {
  console.log(
    `Signed in. ${r.messages}${r.more ? '+' : ''} message(s) in the last seven days${r.newest !== undefined ? `, newest ${r.newest}` : ''}.`,
  );
  console.log(`Took ${(r.elapsedMs / 1000).toFixed(1)} s. This mailbox is ready to connect in XO with these settings.`);
} else {
  console.log(`Not connected (${r.kind}): ${r.problem}`);
  process.exitCode = 1;
}
