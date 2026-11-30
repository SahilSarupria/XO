// Phase 3.3 — the dress rehearsal: a made-up broker, end to end, through the product's own API.
//
// Three mailboxes (POP3 webmail, the company's IMAP, a Hotmail-like address through Microsoft Graph), a folder the statements are
// downloaded into by hand, and the broker's register. The broker asks for "a brokerage reconciliation workflow"; XO composes it from
// the insurance-broking pack, scores the candidates on a labelled month, a person approves one, and it runs: payments matched,
// statuses with reasons, overdue followed up, a reply read. Then XO finds, by itself, how the broker could save time. Nothing in the
// suggestion engine knows about insurance or this broker; the test checks that too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deliver,
  fakeImapServer,
  fakeMailStore,
  fakePop3Server,
  type EgressDeps,
  type EgressResponse,
  type VettedRequest,
} from '@xo/connectors';
import { runDueSchedules, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';
import { madeUpBroker } from '../../../packages/evaluation/sets/broker/made-up-broker.js';
import { TestServer, withTempDir } from './test-helpers.js';

const idToken = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const TID = '11111111-2222-3333-4444-555555555555';

interface Conn {
  connectionId: string;
  items: { key: string; name: string; sourceId: string }[];
  lastSync: { outcome: string; added: number };
}

test('dress rehearsal: a made-up broker, from three mailboxes and a download folder to a reconciled ledger and its suggestions', async () => {
  const broker = madeUpBroker();
  const webmail = fakeMailStore(broker.addresses.webmail, 'webmail-pass');
  const company = fakeMailStore(broker.addresses.company, 'company-pass');
  for (const m of broker.mail.filter((x) => x.mailbox === 'webmail')) deliver(webmail, m.raw, m.receivedAt);
  for (const m of broker.mail.filter((x) => x.mailbox === 'company')) deliver(company, m.raw, m.receivedAt);
  const hotmail = broker.mail.filter((x) => x.mailbox === 'hotmail').map((m, i) => ({ id: `AAMkHot${i}`, ...m }));
  const pop = await fakePop3Server(webmail);
  const imap = await fakeImapServer(company);

  // Microsoft sign-in and Graph, faked at the egress boundary
  const oauth: EgressDeps = {
    resolve: async () => ['20.190.160.1'],
    transport: async (req: VettedRequest): Promise<EgressResponse> => {
      const j = (status: number, body: unknown): EgressResponse => ({
        status,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (req.url.hostname === 'login.microsoftonline.com')
        return j(200, {
          access_token: 'graph-SECRET',
          refresh_token: 'r',
          expires_in: 3599,
          token_type: 'Bearer',
          scope: 'openid email profile offline_access https://graph.microsoft.com/Mail.Read',
          id_token: idToken({
            iss: `https://login.microsoftonline.com/${TID}/v2.0`,
            tid: TID,
            aud: 'ms-client',
            oid: 'o-1',
            sub: 's-1',
            email: broker.addresses.hotmail,
          }),
        });
      if (req.headers['authorization'] !== 'Bearer graph-SECRET') return j(401, {});
      const p = req.url.pathname;
      if (p === '/v1.0/me/mailFolders/inbox/messages')
        return j(200, { value: hotmail.map((m) => ({ id: m.id, subject: m.subject, receivedDateTime: m.receivedAt })) });
      const raw = /^\/v1\.0\/me\/messages\/([^/]+)\/\$value$/.exec(p);
      const msg = raw === null ? undefined : hotmail.find((m) => m.id === decodeURIComponent(raw[1]!));
      if (msg !== undefined)
        return { status: 200, headers: { 'content-type': 'message/rfc822' }, body: '', bytes: new TextEncoder().encode(msg.raw) };
      return j(404, {});
    },
  };

  try {
    await withTempDir('xo-rehearsal-', async (dir) => {
      const downloads = join(dir, 'files', 'Brokerage statements');
      await mkdir(downloads, { recursive: true });
      const server = await TestServer.start({
        workspaceDataDir: join(dir, 'data'),
        workspacesDir: join(dir, 'workspaces'),
        env: { XO_SOURCE_FOLDER_ROOTS: join(dir, 'files') },
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
          redirectUri: 'https://xo.sahyog.example/oauth/callback',
          oauth,
          mailTest: { loopbackPlainText: true },
        },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        const ok = async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
          const r = await server.request(method, path, body);
          assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
          return r.json<T>();
        };

        // ---- connect: three mailboxes, the download folder, the register ------------------------------------------------------
        const basic = async (provider: 'pop3' | 'imap', user: string, password: string, host: string) =>
          (
            await ok<{ credential: { credentialId: string } }>('POST', `${base}/credentials/basic`, {
              provider,
              capabilities: ['message.read'],
              username: user,
              host,
              password,
            })
          ).credential.credentialId;
        const since = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
        const mailbox = async (mb: Record<string, unknown>) =>
          (
            await ok<{ connection: Conn }>('POST', `${base}/source-connections`, {
              kind: 'mailbox',
              mailbox: { folders: [], since, ...mb },
            })
          ).connection;
        const popConn = await mailbox({
          protocol: 'pop3',
          port: pop.port,
          address: broker.addresses.webmail,
          credentialId: await basic('pop3', webmail.user, webmail.password, 'pop.webmail.example'),
        });
        const imapConn = await mailbox({
          protocol: 'imap',
          port: imap.port,
          address: broker.addresses.company,
          credentialId: await basic('imap', company.user, company.password, 'imap.sahyog-brokers.example'),
        });
        const start = await ok<{ authorizationUrl: string }>('POST', `${base}/credentials/oauth`, {
          provider: 'microsoft',
          capabilities: ['mail.read'],
        });
        const state = new URL(start.authorizationUrl).searchParams.get('state')!;
        assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' })).status, 200);
        const msCred = (
          await ok<{ credentials: { credentialId: string; provider: string }[] }>('GET', `${base}/credentials`)
        ).credentials.find((c) => c.provider === 'microsoft')!;
        const hotConn = await mailbox({
          protocol: 'microsoft_graph',
          address: broker.addresses.hotmail,
          credentialId: msCred.credentialId,
        });
        for (const c of [popConn, imapConn, hotConn]) assert.equal(c.lastSync.outcome, 'complete', JSON.stringify(c.lastSync));
        assert.equal(popConn.items.length + imapConn.items.length + hotConn.items.length, broker.mail.length, 'every advice arrived');

        // statements downloaded by hand: month A now, month B later
        const download = async (month: 'A' | 'B') => {
          for (const s of broker.statements.filter((x) => x.month === month)) {
            const f = join(downloads, s.filename);
            await writeFile(f, s.content);
            const t = new Date(s.downloadedAt);
            await utimes(f, t, t);
          }
        };
        await download('A');
        const folder = await ok<{ connection: Conn }>('POST', `${base}/source-connections`, {
          kind: 'local_folder',
          root: downloads,
          sync: { mode: 'interval', everyMinutes: 60 },
        });
        const register = await ok<{ sourceId: string }>(
          'POST',
          `${base}/sources?filename=Policy%20register.csv`,
          Buffer.from(broker.register),
        );

        // ---- compose: "I want a brokerage reconciliation workflow", scored on month A as labelled by the broker ------------------
        const statementA = folder.connection.items.filter((i) => i.name.includes(broker.months.A));
        const adviceA = [...popConn.items, ...imapConn.items, ...hotConn.items].filter((i) => i.name.includes(broker.months.A));
        assert.equal(statementA.length, 5);
        const labels = {
          matches: statementA.map((i) => ({
            sourceId: i.sourceId,
            references: broker.statements.find((s) => s.filename === i.name)!.policies,
          })),
        };
        const composed = await ok<{
          composition: {
            compositionId: string;
            candidates: {
              digest: string;
              from: string;
              blueprint: { id: string };
              problems: string[];
              shadow?: { correct: number; falseMatches: number; missed: number; eligible: boolean };
            }[];
            modelUnavailable?: string;
          };
        }>('POST', `${base}/compositions`, {
          goal: 'now i wanna create a brokerage reconciliation workflow',
          labelled: { sourceIds: [register.sourceId, ...adviceA.map((i) => i.sourceId), ...statementA.map((i) => i.sourceId)], labels },
        });
        const best = composed.composition.candidates[0]!;
        assert.equal(best.blueprint.id, 'insurance_broking.brokerage_reconciliation');
        assert.deepEqual(best.problems, []);
        assert.deepEqual([best.shadow?.correct, best.shadow?.falseMatches, best.shadow?.missed, best.shadow?.eligible], [15, 0, 0, true]);
        const approved = await ok<{ extension: { extensionId: string; ledgerId: string; digest: string } }>(
          'POST',
          `${base}/compositions/${composed.composition.compositionId}/approve`,
          { digest: best.digest },
        );
        const { extensionId, ledgerId } = approved.extension;
        const L = `${base}/ledgers/${ledgerId}`;

        // the broker adds who to write to at each insurer
        const ledger = await ok<{ ledger: { name: string } }>('GET', L);
        assert.equal(ledger.ledger.name, 'Brokerage receivable');
        const pack = JSON.parse(
          await readFile(fileURLToPath(new URL('../config/blueprint-packs/insurance-broking.json', import.meta.url)), 'utf8'),
        ) as {
          blueprints: { ledger: { followUp: Record<string, unknown> } }[];
        };
        await ok('PUT', `${L}/follow-up`, {
          followUp: {
            ...pack.blueprints[0]!.ledger.followUp,
            contacts: Object.fromEntries(broker.insurers.map((i) => [i.name, [i.contact]])),
          },
        });

        // ---- month B arrives: new advices by mail, statements downloaded later --------------------------------------------------
        await download('B');
        for (const c of [popConn, imapConn, hotConn, folder.connection])
          await ok('POST', `${base}/source-connections/${c.connectionId}/sync`, {});

        // ---- run the extension --------------------------------------------------------------------------------------------------
        const run = await ok<{ read: number; recorded: number; matched: number; unrouted: string[]; casesChanged: number }>(
          'POST',
          `${base}/extensions/${extensionId}/run`,
          {},
        );
        assert.equal(run.read, 21, 'the register, ten advices and ten statements');
        assert.deepEqual(run.unrouted, []);
        assert.equal(run.matched, 10);
        assert.equal(run.casesChanged, 5, 'a case for every insurer with something overdue');

        const st = await ok<{
          expected: { reference: string; status: string; because: string }[];
          received: { status: string; evidence: unknown[] }[];
          exceptions: { kind: string }[];
          summary: { outstanding: number; overdue: number };
        }>('GET', L);
        const status = (ref: string) => st.expected.find((x) => x.reference === ref)!;
        for (const ref of broker.unpaid) assert.equal(status(ref).status, 'overdue', ref);
        assert.equal(status(broker.shortPaid).status, 'part_paid', status(broker.shortPaid).because);
        assert.equal(st.expected.filter((x) => x.status === 'short_by_deduction').length, 24, 'paid less TDS, as the statements show');
        assert.ok(
          st.received.every((r) => r.status === 'matched' && r.evidence.length === 2),
          'each payment: its advice by mail and its statement',
        );
        assert.deepEqual(st.exceptions, []);

        // ---- follow up: a chaser for Northstar, its reply in the company mailbox ----------------------------------------------
        const cases = (await ok<{ cases: { caseId: string; party: string; status: string }[] }>('GET', `${L}/cases`)).cases;
        const northstar = cases.find((c) => c.party === 'Northstar General Insurance')!;
        assert.equal(northstar.status, 'needs_chaser');
        const draft = (
          await ok<{ draft: { draftId: string; to: string[]; body: string } }>('POST', `${L}/cases/${northstar.caseId}/chasers`, {})
        ).draft;
        assert.deepEqual(draft.to, ['payments@northstar-gi.example']);
        await ok('POST', `${L}/cases/${northstar.caseId}/chasers/${draft.draftId}/sent`, {
          messageId: '<xo.chaser.1@sahyog-brokers.example>',
        });
        const promised = new Date(Date.now() + 10 * 86_400_000);
        deliver(
          company,
          `From: Northstar Accounts <payments@northstar-gi.example>\r\nTo: ${broker.addresses.company}\r\nSubject: RE: Brokerage outstanding\r\nDate: ${new Date(Date.now() + 60_000).toUTCString()}\r\nMessage-ID: <reply-1@northstar-gi.example>\r\nIn-Reply-To: <xo.chaser.1@sahyog-brokers.example>\r\nContent-Type: text/plain\r\n\r\nDear Sir,\r\nThe payment is under process and will be released by ${promised.getUTCDate()} ${promised.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })}.\r\nRegards\r\n`,
          new Date(Date.now() + 60_000).toISOString(),
        );
        await ok('POST', `${base}/source-connections/${imapConn.connectionId}/sync`, {});
        const second = await ok<{ replies: number; unrouted: string[] }>('POST', `${base}/extensions/${extensionId}/run`, {});
        assert.equal(second.replies, 1);
        const after = (await ok<{ cases: { caseId: string; status: string; next: string }[] }>('GET', `${L}/cases`)).cases.find(
          (c) => c.caseId === northstar.caseId,
        )!;
        assert.equal(after.status, 'promised', after.next);

        // ---- what XO suggests, by itself ----------------------------------------------------------------------------------------
        const from = new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10);
        const sug = await ok<{
          suggestions: {
            kind: string;
            title: string;
            action: string;
            evidence: string[];
            saving: { minutesPerMonth: number; basis: string };
          }[];
        }>('GET', `${L}/suggestions?from=${from}`);
        const held = sug.suggestions.find((s) => s.kind === 'manual_documents_hold_up_matching');
        assert.ok(held !== undefined, JSON.stringify(sug.suggestions, null, 2));
        assert.equal(held.title, 'Fetch each brokerage statement when its payment arrives');
        assert.match(
          held.evidence[0]!,
          /^10 payments could only be matched once a brokerage statement fetched by hand arrived, on average 3\.\d days after the payment was known by email\.$/,
        );
        assert.ok(
          sug.suggestions.some((s) => s.kind === 'manual_intake_on_a_cadence'),
          'and the monthly download days',
        );

        // the engine is generic: no insurance or broker words in its code
        const engine = await readFile(fileURLToPath(new URL('../../../packages/improvements/src/index.ts', import.meta.url)), 'utf8');
        assert.ok(!/insur|brokerage|statement|sahyog|aastha|portal/i.test(engine), 'the suggestion engine knows nothing of this domain');

        // ---- the numbers: measures and the dashboard ----------------------------------------------------------------------------
        const measures = (
          await ok<{
            measures: {
              documents: { byChannel: Record<string, number> };
              matching: { automaticShare: number };
              arrivalToLedgerMinutes: { count: number };
            };
          }>('GET', `${L}/measures`)
        ).measures;
        assert.deepEqual(measures.documents.byChannel, { upload: 1, mailbox: 10, server_folder: 10 });
        assert.equal(measures.matching.automaticShare, 1);
        const dash = await ok<{ view: { tiles: { title: string; value?: number }[] } }>('GET', `${L}/dashboard?role=accounts`);
        assert.ok((dash.view.tiles.find((t) => t.title === 'Overdue')?.value ?? 0) > 0);

        // ---- and with nobody pressing a button: a statement saved later is taken in after the scheduled sync --------------------
        const late = broker.statements.find((x) => x.month === 'B')!;
        await writeFile(join(downloads, `Copy of ${late.filename}`), late.content);
        await runDueSchedules(
          {
            ...schedulerDepsFrom(join(dir, 'workspaces'), join(dir, 'data'), {
              permissionManager: undefined as never,
              audit: { tryRecord: async () => true } as never,
              packageTrustPolicy: undefined as never,
            }),
            env: { XO_SOURCE_FOLDER_ROOTS: join(dir, 'files') },
          },
          new Date(Date.now() + 61 * 60_000),
        );
        const ext = (await ok<{ extensions: { extensionId: string; processed: string[] }[] }>('GET', `${base}/extensions`)).extensions[0]!;
        const copy = (
          await ok<{ connection: Conn }>('GET', `${base}/source-connections/${folder.connection.connectionId}`)
        ).connection.items.find((i) => i.name.startsWith('Copy of'))!;
        assert.ok(ext.processed.includes(copy.sourceId), 'the scheduler ran the extension on the new document');
        const again = await ok<{ received: { status: string }[] }>('GET', L);
        assert.equal(again.received.length, 10, 'a second copy of a statement adds evidence, not a payment');

        // ---- a retyped statement that does not add up waits for a person; nothing of it reaches the ledger -----------------
        const beforeBad = (await ok<{ events: unknown[] }>('GET', `${L}/events`)).events.length;
        await writeFile(join(downloads, broker.badStatement.filename), broker.badStatement.content);
        await ok('POST', `${base}/source-connections/${folder.connection.connectionId}/sync`, {});
        const ran = await ok<{ notRecorded: { sourceId: string; why: string }[] }>('POST', `${base}/extensions/${ext.extensionId}/run`, {});
        assert.equal(ran.notRecorded.length, 1, 'the retyped statement is held');
        assert.match(ran.notRecorded[0]!.why, /a check failed/);
        assert.equal(
          (await ok<{ events: unknown[] }>('GET', `${L}/events`)).events.length,
          beforeBad,
          'nothing of it was recorded or matched',
        );
        const decided = await ok<{ extension: { notRecorded: unknown[]; dismissed: unknown[] } }>(
          'POST',
          `${base}/extensions/${ext.extensionId}/waiting/${ran.notRecorded[0]!.sourceId}`,
          { decision: 'not_relevant' },
        );
        assert.equal(decided.extension.notRecorded.length, 0);
        assert.equal(decided.extension.dismissed.length, 1);

        // write the rehearsal's own report, for people to read
        const report = process.env['XO_REHEARSAL_REPORT'];
        if (report !== undefined)
          await writeFile(
            report,
            JSON.stringify(
              {
                broker: broker.broker,
                months: broker.months,
                run,
                statuses: st.summary,
                cases: (await ok<{ cases: unknown[] }>('GET', `${L}/cases`)).cases,
                suggestions: sug.suggestions,
                measures,
              },
              null,
              2,
            ),
          );
        void readdir;
      } finally {
        await server.stop();
      }
    });
  } finally {
    await pop.close();
    await imap.close();
  }
});
