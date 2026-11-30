// The dummy shadow run: the made-up broker's last three months replayed day by day through the product's own API, in shadow (sending
// off). Mail arrives in three mailboxes on the day it was sent, statements are downloaded into the folder days later, the
// connections sync and the installed workflow runs every day. Each day, the chasers XO would have drafted are checked against what
// really happened (the broker's truth), and at the end the ledger and the pilot scorecard are compared with it.
//
// One insurer pays last month late (after the policies fell due), as real months have. Set XO_SHADOW_REPORT=<file> to write the
// report people read (docs/pilot/DUMMY_SHADOW_RUN.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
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
import { caseViews, draftChaser, ledgerState, type FollowUpPolicy } from '@xo/ledger';
import { madeUpBroker } from '../../../packages/evaluation/sets/broker/made-up-broker.js';
import { ledgerStore } from '../src/routes/ledger-routes.js';
import { TestServer, withTempDir } from './test-helpers.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';

const idToken = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const TID = '11111111-2222-3333-4444-555555555555';
const dayOf = (iso: string) => iso.slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

interface Conn {
  connectionId: string;
  items: { key: string; name: string; sourceId: string }[];
}

test('dummy shadow run: three months replayed day by day, nothing sent, every would-be chaser checked against what happened', async () => {
  const today = new Date();
  const broker = madeUpBroker(today, { latePayer: true });
  const webmail = fakeMailStore(broker.addresses.webmail, 'webmail-pass');
  const company = fakeMailStore(broker.addresses.company, 'company-pass');
  const pop = await fakePop3Server(webmail);
  const imap = await fakeImapServer(company);
  const hotmail = broker.mail.filter((x) => x.mailbox === 'hotmail').map((m, i) => ({ id: `AAMkHot${i}`, ...m }));
  let simDay = '';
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
      const arrived = hotmail.filter((m) => dayOf(m.receivedAt) <= simDay);
      const p = req.url.pathname;
      if (p === '/v1.0/me/mailFolders/inbox/messages')
        return j(200, { value: arrived.map((m) => ({ id: m.id, subject: m.subject, receivedDateTime: m.receivedAt })) });
      const raw = /^\/v1\.0\/me\/messages\/([^/]+)\/\$value$/.exec(p);
      const msg = raw === null ? undefined : arrived.find((m) => m.id === decodeURIComponent(raw[1]!));
      if (msg !== undefined)
        return { status: 200, headers: { 'content-type': 'message/rfc822' }, body: '', bytes: new TextEncoder().encode(msg.raw) };
      return j(404, {});
    },
  };

  // what really happened: each policy's payment day
  const paidOn = new Map<string, string>();
  for (const m of broker.mail) for (const p of m.truth!.pays) paidOn.set(p, m.truth!.paymentDate);
  const paysOf = new Map(broker.mail.map((m) => [m.truth!.utr, new Set(m.truth!.pays)]));

  try {
    await withTempDir('xo-shadow-', async (dir) => {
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
        const first = dayOf(broker.policies.map((p) => p.issued).sort()[0]!);
        const end = dayOf(today.toISOString());

        // ---- day 0: the register is uploaded and the three mailboxes and the folder are connected (reading from the first day)
        const register = await ok<{ sourceId: string }>(
          'POST',
          `${base}/sources?filename=Policy%20register.csv`,
          Buffer.from(broker.register),
        );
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
        const mailbox = async (mb: Record<string, unknown>) =>
          (
            await ok<{ connection: Conn }>('POST', `${base}/source-connections`, {
              kind: 'mailbox',
              mailbox: { folders: [], since: first, ...mb },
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
        const folder = (await ok<{ connection: Conn }>('POST', `${base}/source-connections`, { kind: 'local_folder', root: downloads }))
          .connection;
        const connections = [popConn, imapConn, hotConn, folder];

        let extensionId: string | undefined;
        let installedOn = first;
        let ledgerId: string | undefined;
        let followUp: FollowUpPolicy | undefined;
        const pack = JSON.parse(
          await readFile(fileURLToPath(new URL('../config/blueprint-packs/insurance-broking.json', import.meta.url)), 'utf8'),
        ) as { blueprints: { ledger: { followUp: Record<string, unknown> } }[] };
        const wouldChase: { day: string; party: string; items: string[]; wrong: string[] }[] = [];
        const daily: { day: string; arrived: number; read: number; recorded: number; matched: number; notRecorded: number }[] = [];
        const workspace = { workspaceId: ws } as WorkspaceRecord;
        const dataConfig = { dataRootDir: join(dir, 'data') } as Parameters<typeof ledgerStore>[1];

        for (let d = first; d <= end; d = addDays(d, 1)) {
          simDay = d;
          // what arrives today: advices in their mailboxes, statements downloaded into the folder
          let arrived = 0;
          for (const m of broker.mail.filter((x) => dayOf(x.receivedAt) === d)) {
            arrived++;
            if (m.mailbox === 'webmail') deliver(webmail, m.raw, m.receivedAt);
            if (m.mailbox === 'company') deliver(company, m.raw, m.receivedAt);
          }
          for (const s of broker.statements.filter((x) => dayOf(x.downloadedAt) === d)) {
            arrived++;
            const f = join(downloads, s.filename);
            await writeFile(f, s.content);
            await utimes(f, new Date(s.downloadedAt), new Date(s.downloadedAt));
          }
          if (arrived > 0) for (const c of connections) await ok('POST', `${base}/source-connections/${c.connectionId}/sync`, {});

          // the broker sets XO up once the first month's statements are in, labelling that month for the shadow score
          if (extensionId === undefined && broker.statements.filter((s) => s.month === 'A').every((s) => dayOf(s.downloadedAt) <= d)) {
            const items = (
              await Promise.all(connections.map((c) => ok<{ connection: Conn }>('GET', `${base}/source-connections/${c.connectionId}`)))
            ).flatMap((r) => r.connection.items);
            const statementA = items.filter((i) => broker.statements.some((s) => s.month === 'A' && s.filename === i.name));
            const adviceA = items.filter((i) => i.name.includes(broker.months.A) && !i.name.endsWith('.xlsx'));
            const composed = await ok<{
              composition: {
                compositionId: string;
                candidates: { digest: string; shadow?: { falseMatches: number; eligible: boolean } }[];
              };
            }>('POST', `${base}/compositions`, {
              goal: 'create a brokerage reconciliation workflow',
              labelled: {
                sourceIds: [register.sourceId, ...adviceA.map((i) => i.sourceId), ...statementA.map((i) => i.sourceId)],
                labels: {
                  matches: statementA.map((i) => ({
                    sourceId: i.sourceId,
                    references: broker.statements.find((s) => s.filename === i.name)!.policies,
                  })),
                },
                asOf: d,
              },
            });
            const best = composed.composition.candidates[0]!;
            assert.equal(best.shadow?.falseMatches, 0);
            const approved = await ok<{ extension: { extensionId: string; ledgerId: string } }>(
              'POST',
              `${base}/compositions/${composed.composition.compositionId}/approve`,
              { digest: best.digest },
            );
            extensionId = approved.extension.extensionId;
            installedOn = d;
            ledgerId = approved.extension.ledgerId;
            followUp = {
              ...(pack.blueprints[0]!.ledger.followUp as unknown as FollowUpPolicy),
              contacts: Object.fromEntries(broker.insurers.map((i) => [i.name, [i.contact]])),
            };
            await ok('PUT', `${base}/ledgers/${ledgerId}/follow-up`, { followUp });
          }
          if (extensionId === undefined || ledgerId === undefined || followUp === undefined) continue;

          // the scheduled run for the day (sending is off: shadow)
          const run = await ok<{ read: number; recorded: number; matched: number; notRecorded: unknown[] }>(
            'POST',
            `${base}/extensions/${extensionId}/run?asOf=${d}`,
            {},
          );
          daily.push({
            day: d,
            arrived,
            read: run.read,
            recorded: run.recorded,
            matched: run.matched,
            notRecorded: run.notRecorded.length,
          });

          // the chasers XO would draft today, checked against what really happened by today
          const store = ledgerStore(workspace, dataConfig);
          const def = (await store.get(ledgerId))!;
          const st = ledgerState(await store.events(ledgerId), def.policy, d);
          for (const c of caseViews(await store.caseEvents(ledgerId), st, followUp, d)) {
            if (c.status !== 'needs_chaser' && c.status !== 'chase_again' && c.status !== 'promise_broken') continue;
            const draft = draftChaser(c, st, followUp, def.policy.currency, `${d}T10:00:00.000Z`);
            if (!('draftId' in draft)) continue;
            const items = (draft.items ?? []).map((it) => st.expected.find((x) => x.id === it.expectedId)!.reference);
            const wrong = items.filter((ref) => {
              const paid = paidOn.get(ref);
              return paid !== undefined && paid <= d && ref !== broker.shortPaid;
            });
            wouldChase.push({ day: d, party: c.party, items, wrong });
          }
        }
        assert.ok(ledgerId !== undefined && extensionId !== undefined);
        const L = `${base}/ledgers/${ledgerId}`;

        // ---- at the end: the ledger against the truth ---------------------------------------------------------------------------
        const st = await ok<{
          expected: { id: string; reference: string; status: string }[];
          received: { id: string; paymentReference?: string; status: string }[];
          matches: { receivedId: string; allocations: { expectedId: string }[] }[];
        }>('GET', `${L}?asOf=${end}`);
        const refOf = new Map(st.expected.map((x) => [x.id, x.reference]));
        let falseMatches = 0;
        let allocations = 0;
        for (const m of st.matches ?? []) {
          const r = st.received.find((x) => x.id === m.receivedId);
          const pays = paysOf.get(r?.paymentReference ?? '') ?? new Set<string>();
          for (const a of m.allocations) {
            allocations++;
            if (!pays.has(refOf.get(a.expectedId) ?? '')) falseMatches++;
          }
        }
        const status = (ref: string) => st.expected.find((x) => x.reference === ref)?.status;
        const unpaidRight = broker.unpaid.filter((r) => status(r) === 'overdue').length;
        const card = await ok<{
          criteria: { n: number; measure: string; target: string; gate: string; value?: number; met: boolean | null; basis: string }[];
        }>('GET', `${L}/scorecard?from=${addDays(installedOn, 1)}&asOf=${end}`);

        const sug = await ok<{ suggestions: { title: string; evidence: string[]; saving: { minutesPerMonth: number } }[] }>(
          'GET',
          `${L}/suggestions?from=${first}&asOf=${end}`,
        );
        const wrongDrafts = wouldChase.filter((w) => w.wrong.length > 0);
        const totals = daily.reduce(
          (t, x) => ({ read: t.read + x.read, recorded: t.recorded + x.recorded, notRecorded: t.notRecorded + x.notRecorded }),
          { read: 0, recorded: 0, notRecorded: 0 },
        );

        // ---- the report ---------------------------------------------------------------------------------------------------------
        const reportPath = process.env['XO_SHADOW_REPORT'];
        if (reportPath !== undefined) {
          const firstChase = new Map<string, (typeof wouldChase)[number]>();
          for (const w of wouldChase) {
            const k = `${w.party}|${w.items.join(',')}`;
            if (!firstChase.has(k)) firstChase.set(k, w);
          }
          const lines = [
            '# Dummy shadow run',
            '',
            `Run on ${end}, replaying ${first} to ${end} (${daily.length} days with the workflow installed). Generated by`,
            '`apps/api/test/dummy-shadow-run.test.ts` with `XO_SHADOW_REPORT`. Nothing was sent: sending was off throughout.',
            '',
            '## What was replayed',
            '',
            `- ${broker.broker}: ${broker.insurers.length} insurers, ${broker.policies.length} policies in the register.`,
            `- ${broker.mail.length} payment advices by mail, across POP3, IMAP and Microsoft Graph mailboxes, on the day each was sent.`,
            `- ${broker.statements.length} statements, downloaded by hand into the folder 3 to 4 days after each payment.`,
            '- One insurer paid last month late, on the 20th, after its policies fell due.',
            `- The workflow was composed and approved on ${installedOn}, once the first month was in, scored on that month as the broker labelled it. It then ran once a day, at the end of the day.`,
            '',
            '## Results',
            '',
            '| Check | Result |',
            '| --- | --- |',
            `| Documents read, recorded | ${totals.read} read, ${totals.recorded} items recorded |`,
            `| Documents read but not recorded | ${totals.notRecorded} |`,
            `| Automatic matches checked against the truth | ${allocations} allocations, ${falseMatches} false |`,
            `| Unpaid policies found overdue at the end | ${unpaidRight} of ${broker.unpaid.length} |`,
            `| Paid-short policy | ${status(broker.shortPaid)} |`,
            `| Would-be chasers (first draft of each) | ${firstChase.size} |`,
            `| Would-be chasers asking for money already paid | ${[...firstChase.values()].filter((w) => w.wrong.length > 0).length} (on ${wrongDrafts.length} chaser-days in all) |`,
            '',
            '## Would-be chasers',
            '',
            '| First drafted | Insurer | Asks for | Already paid by then |',
            '| --- | --- | --- | --- |',
            ...[...firstChase.values()].map((w) => `| ${w.day} | ${w.party} | ${w.items.join(', ')} | ${w.wrong.join(', ') || 'none'} |`),
            '',
            '## What XO suggested, by itself',
            '',
            ...(sug.suggestions.length === 0
              ? ['Nothing.']
              : sug.suggestions.map((x) => `- **${x.title}.** ${x.evidence.join(' ')} About ${x.saving.minutesPerMonth} minutes a month.`)),
            '',
            `## The pilot scorecard, ${addDays(installedOn, 1)} to ${end}`,
            '',
            'Latency (criterion 8) reflects the replay running once a day at the end of the day; a live instance runs after each sync.',
            '',
            '| # | Criterion | Target | Value | Met | How |',
            '| --- | --- | --- | --- | --- | --- |',
            ...card.criteria.map(
              (c) =>
                `| ${c.n} | ${c.measure} | ${c.target} | ${c.value ?? ''} | ${c.met === null ? 'not measured' : c.met ? 'yes' : 'no'} | ${c.basis.replace(/\|/g, '/')} |`,
            ),
            '',
          ];
          await writeFile(reportPath, lines.join('\n'));
        }

        // ---- what must hold ------------------------------------------------------------------------------------------------------
        assert.equal(falseMatches, 0, 'no false match');
        assert.equal(totals.notRecorded, 0, 'every document reached the ledger');
        assert.equal(unpaidRight, broker.unpaid.length, 'every unpaid policy is found overdue');
        assert.deepEqual(wrongDrafts, [], 'no chaser would have asked for money already paid');
      } finally {
        await server.stop();
      }
    });
  } finally {
    await pop.close();
    await imap.close();
  }
});
