/**
 * ADR 0089 end to end, in a domain no pack or other test describes (a climbing gym): a goal becomes a workflow of XO's own steps.
 *
 *   - Read from the goal's words with no model: the members' list, each member's own files (named by their member number, some
 *     in an uploaded folder, one found only by what it says), one email each, an approval XO adds before any send, the send.
 *   - Nothing is sent while sending is off; switched on, each email goes once with its files, and the next run drafts nothing new.
 *   - A model's plan is checked against the documents: its wording is used, what the documents do not support is dropped and
 *     said, and it saw the list's structure, never a member's name or address.
 *   - What XO cannot do is named, not built; a list for the person is a table to download, not an email to every record.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScriptableTestProvider } from '@xo/ai-core';
import type { EgressDeps, EgressResponse, VettedRequest } from '@xo/connectors';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { fakeGraph, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { deliver, fakeImapServer, fakeMailStore } from '@xo/connectors';
import { TestServer, withTempDir } from './test-helpers.js';

const MEMBERS = xlsx('Members', [
  ['Member No', 'Member', 'Email', 'Renews On', 'Visits'],
  ['GY-2201', 'Noor Achebe', 'noor@climb.example', '2026-05-10', 14],
  ['GY-2202', 'Otto Lind', 'otto.lind@climb.example', '2026-08-01', 3],
  ['GY-2203', 'Pia Serra', 'pia@climb.example', '2026-05-03', 22],
  ['GY-2204', 'Quin Doyle', '', '2026-04-01', 9],
]);
const PDF = (s: string) => Buffer.from(`%PDF-1.4 ${s}`);

type Design = {
  designId: string;
  digest: string;
  name: string;
  trace: {
    kind: string;
    steps: string[];
    evidence: string[];
    warnings: string[];
    notBuilt: string[];
    dropped?: string[];
    origin?: string;
    modelNote?: string;
    preview?: { to: string[]; subject: string; body: string; attachments: { name: string }[] }[];
    plan?: { message?: { to: string; send: boolean }; stages?: { op: string; columns?: string[] }[]; report?: unknown };
  };
};
type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  outputs?: Record<string, unknown>;
};

const TID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims: Record<string, unknown>) =>
  `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims })}.sig`;

async function gym(server: TestServer) {
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const up = async (name: string, bytes: Uint8Array, folder?: string) => {
    const r = await server.request(
      'POST',
      `${base}/sources?filename=${encodeURIComponent(name)}${folder !== undefined ? `&folder=${encodeURIComponent(folder)}` : ''}`,
      Buffer.from(bytes),
    );
    assert.equal(r.status, 201, r.bodyText);
  };
  await up('members_2026.xlsx', MEMBERS);
  await up('Training plan GY-2201.pdf', PDF('plan one'), 'Plans/Spring');
  await up('plan.pdf', PDF('plan two'), 'Plans/Spring/GY-2202 Otto');
  await up('notes_77.txt', Buffer.from('Training plan for member GY-2203, Pia Serra. Focus: endurance.'));
  await up('house_rules.pdf', PDF('rules'));
  return { ws, base };
}

test('goal plan: each member’s own files by email, approved first, never sent while sending is off, then once', async () => {
  const box = newMailbox();
  const graph = await fakeGraph(box);
  const oauth: EgressDeps = {
    resolve: async () => ['20.190.160.1'],
    transport: async (_req: VettedRequest): Promise<EgressResponse> => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        access_token: 'fake-token',
        refresh_token: 'r',
        expires_in: 3599,
        token_type: 'Bearer',
        scope: 'openid email profile offline_access https://graph.microsoft.com/Mail.Send',
        id_token: idToken({
          iss: `https://login.microsoftonline.com/${TID}/v2.0`,
          tid: TID,
          aud: 'ms-client',
          oid: 'o-1',
          sub: 's-1',
          email: 'desk@gym.example',
        }),
      }),
    }),
  };
  try {
    await withTempDir('xo-goal-plan-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
          redirectUri: 'https://xo.gym.example/oauth/callback',
          oauth,
          mailTest: { loopbackPlainText: true },
        },
        env: { XO_MAIL_MX_LOOKUP: 'off' },
        emailEndpoints: {
          graph: graph.baseUrl,
          egress: { allowPrivateNetwork: true, allowedPorts: [Number(new URL(graph.baseUrl).port)] },
        },
      });
      try {
        const { base } = await gym(server);
        const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Send every member their own training plan' });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{ designs: Design[] }>().designs[0]!;
        assert.equal(d.trace.kind, 'plan');
        assert.equal(d.trace.origin, 'goal');
        assert.deepEqual(d.trace.plan?.stages?.find((x) => x.op === 'match_files')?.columns, ['Member No']);
        assert.equal(d.trace.plan?.message?.to, 'Email');
        assert.ok(
          d.trace.steps.some((s) => s.startsWith('A person approves exactly what would leave the workspace')),
          d.trace.steps.join(' | '),
        );
        const preview = d.trace.preview!;
        assert.deepEqual(
          preview.map((m) => [m.to[0], m.attachments.map((a) => a.name)]),
          [
            ['noor@climb.example', ['Training plan GY-2201.pdf']],
            ['otto.lind@climb.example', ['plan.pdf']],
            ['pia@climb.example', ['notes_77.txt']],
          ],
          'by name, by folder, and by what the file says; the house rules go to no one',
        );
        assert.match(preview[0]!.body, /Noor Achebe/);
        assert.ok(d.trace.warnings.some((w) => w.includes('found only by what the file says')));
        assert.ok(d.trace.warnings.some((w) => w.includes('XO added an approval before anything leaves')));

        // other wording: a new design; a column the list does not have is refused
        const bad = await server.request('POST', `${base}/workflow-designs/${d.designId}/wording`, { subject: 'Hi {Nickname}', body: 'x' });
        assert.equal(bad.status, 400);
        assert.match(bad.bodyText, /no column “Nickname”/);
        const re = await server.request('POST', `${base}/workflow-designs/${d.designId}/wording`, {
          subject: 'Your plan, {Member}',
          body: 'Hello {Member},\n\nYour training plan is attached.\n\nSee you on the wall',
        });
        assert.equal(re.status, 201, re.bodyText);
        const d2 = re.json<{ design: Design }>().design;
        assert.notEqual(d2.digest, d.digest);
        assert.equal(d2.trace.preview![0]!.subject, 'Your plan, Noor Achebe');

        assert.equal((await server.request('POST', `${base}/workflow-designs/${d2.designId}/approve`, { digest: d2.digest })).status, 412);
        const ap = await server.request('POST', `${base}/workflow-designs/${d2.designId}/approve`, {
          digest: d2.digest,
          acknowledgeWarnings: true,
        });
        assert.equal(ap.status, 201, ap.bodyText);
        const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;

        // a run waits for a person, who sees every email that would go
        const run1 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run1.state, 'waiting', JSON.stringify(run1));
        assert.match(run1.waitingFor[0]!.summary, /3 emails: Noor Achebe → noor@climb\.example \(Training plan GY-2201\.pdf\)/);
        assert.match(run1.waitingFor[0]!.summary, /Not drafted: Quin Doyle \(no address in “Email”\)/);
        const msgs = (await server.request('GET', `${W}/runs/${run1.runId}/messages`)).json<{
          messages: { drafts: { status: string }[] };
        }>().messages;
        assert.deepEqual(
          msgs.drafts.map((x) => x.status),
          ['drafted', 'drafted', 'drafted'],
        );

        // approved while sending is off: nothing goes
        const a = run1.waitingFor[0]!;
        const dec = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
        assert.equal(dec.status, 200, dec.bodyText);
        assert.equal(dec.json<{ run: Run }>().run.state, 'completed');
        assert.equal(box.messages.length, 0, 'sending is off');

        // a connection, switched on by a manager; the next run sends each email once, with its files
        const start = await server.request('POST', `${base}/credentials/oauth`, { provider: 'microsoft', capabilities: ['message.send'] });
        const state = new URL(start.json<{ authorizationUrl: string }>().authorizationUrl).searchParams.get('state')!;
        assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' })).status, 200);
        const credentialId = (await server.request('GET', `${base}/credentials`)).json<{ credentials: { credentialId: string }[] }>()
          .credentials[0]!.credentialId;
        assert.equal((await server.request('PUT', `${W}/sending`, { state: 'on', credentialId })).status, 200);
        const run2 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        const a2 = run2.waitingFor[0]!;
        const sent = await server.request('POST', `${W}/runs/${a2.runId}/approvals/${a2.approvalId}`, {
          action: 'approve',
          digest: a2.digest,
        });
        assert.equal(sent.json<{ run: Run }>().run.state, 'completed', sent.bodyText);
        assert.equal(box.messages.length, 3);
        assert.ok(box.messages.some((m) => /noor@climb\.example/.test(m.data) && /Training plan GY-2201\.pdf/.test(m.data)));
        assert.ok(!box.messages.some((m) => /house_rules/.test(m.data)));
        const after = (await server.request('GET', `${W}/runs/${run2.runId}/messages`)).json<{
          messages: { drafts: { status: string }[] };
        }>().messages;
        assert.deepEqual(
          after.drafts.map((x) => x.status),
          ['sent', 'sent', 'sent'],
        );

        // never twice: the next run has nothing new to send, and does not wait for anyone
        const run3 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run3.state, 'completed', JSON.stringify(run3));
        assert.equal(run3.waitingFor.length, 0);
        const m3 = (await server.request('GET', `${W}/runs/${run3.runId}/messages`)).json<{ messages: { alreadySent: unknown[] } }>()
          .messages;
        assert.equal(m3.alreadySent.length, 3);
        assert.equal(box.messages.length, 3);

        // C6: the gym's mailbox receives a bounce for Noor's email; the next sync marks that one email bounced, the others stay sent
        const noorMsg = box.messages.find((m) => /noor@climb\.example/.test(m.data))!;
        const noorId = /^Message-ID: (<[^>]+>)/im.exec(noorMsg.data)![1]!;
        const mail = fakeMailStore('desk@gym.example', 'app-pw');
        const dsn =
          `From: Mail Delivery System <MAILER-DAEMON@mail.gym.example>\r\nTo: desk@gym.example\r\nSubject: Undelivered Mail Returned to Sender\r\n` +
          `Date: ${new Date().toUTCString()}\r\nMessage-ID: <dsn-1@mail.gym.example>\r\nMIME-Version: 1.0\r\n` +
          `Content-Type: multipart/report; report-type=delivery-status; boundary="r1"\r\n\r\n` +
          `--r1\r\nContent-Type: text/plain\r\n\r\nYour message could not be delivered.\r\n` +
          `--r1\r\nContent-Type: message/delivery-status\r\n\r\nReporting-MTA: dns; mail.gym.example\r\n\r\n` +
          `Final-Recipient: rfc822; noor@climb.example\r\nAction: failed\r\nStatus: 5.1.1\r\nDiagnostic-Code: smtp; 550 5.1.1 user unknown\r\n` +
          `--r1\r\nContent-Type: text/rfc822-headers\r\n\r\nMessage-ID: ${noorId}\r\nSubject: Your plan, Noor Achebe\r\n--r1--\r\n`;
        deliver(mail, dsn, new Date().toISOString());
        const imap = await fakeImapServer(mail);
        try {
          const basic = await server.request('POST', `${base}/credentials/basic`, {
            provider: 'imap',
            capabilities: ['message.read'],
            username: mail.user,
            host: 'imap.gym.example',
            password: mail.password,
          });
          assert.equal(basic.status, 201, basic.bodyText);
          const conn = await server.request('POST', `${base}/source-connections`, {
            kind: 'mailbox',
            mailbox: {
              protocol: 'imap',
              port: imap.port,
              credentialId: basic.json<{ credential: { credentialId: string } }>().credential.credentialId,
              address: 'desk@gym.example',
              folders: ['INBOX'],
              since: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
            },
          });
          assert.equal(conn.status, 201, conn.bodyText);
        } finally {
          await imap.close();
        }
        const bounced = (await server.request('GET', `${W}/runs/${run2.runId}/messages`)).json<{
          messages: { drafts: { status: string; to: string[]; why?: string }[] };
        }>().messages;
        assert.deepEqual(
          bounced.drafts.map((x) => [x.to[0], x.status]),
          [
            ['noor@climb.example', 'bounced'],
            ['otto.lind@climb.example', 'sent'],
            ['pia@climb.example', 'sent'],
          ],
        );
        assert.match(bounced.drafts[0]!.why ?? '', /could not deliver it \(status 5\.1\.1\)/);

        // C7: the sends were counted in the workspace's send ledger (one record for the sending address, no address in it)
        const ws = base.split('/')[2]!;
        const ledgerDir = join(dir, ws, 'state', 'send-ledger');
        const [ledgerFile] = (await readdir(ledgerDir)).filter((n) => n.endsWith('.json'));
        const day = JSON.parse(await readFile(join(ledgerDir, ledgerFile!), 'utf8')) as { count: number; cap: number };
        assert.equal(day.count, 3);
        assert.ok(!(await readFile(join(ledgerDir, ledgerFile!), 'utf8')).includes('@'), 'no address in the ledger');

        // G14: a stop on what the workflow calls refuses the start itself, with the reason, before any run exists
        const runsBefore = (await server.request('GET', `${W}/runs`)).bodyText;
        assert.equal(
          (await server.request('POST', `${base}/emergency-stops`, { scope: 'capability', target: 'xo.send_messages', reason: 'audit' }))
            .status,
          201,
        );
        const stopped = await server.request('POST', `${W}/runs`, {});
        assert.equal(stopped.status, 412, stopped.bodyText);
        assert.match(stopped.bodyText, /emergency_stop/);
        assert.match(stopped.bodyText, /xo\.send_messages/);
        await server.request('POST', `${base}/emergency-stops/release`, { scope: 'capability', target: 'xo.send_messages' });

        // G14: the daily cap reached on every sending connection refuses the start, and says when sending resumes
        await writeFile(join(ledgerDir, ledgerFile!), JSON.stringify({ ...day, count: day.cap }));
        const capped = await server.request('POST', `${W}/runs`, {});
        assert.equal(capped.status, 412, capped.bodyText);
        assert.match(capped.bodyText, /daily_cap/);
        assert.match(capped.bodyText, /daily send cap was reached for today; sending resumes at 00:00 UTC/);
        assert.equal((await server.request('GET', `${W}/runs`)).bodyText, runsBefore, 'no run was recorded for a refused start');
      } finally {
        await server.stop();
      }
    });
  } finally {
    await graph.close();
  }
});

test('goal plan: a list for the person is a table to download; what XO cannot do is named, not built', async () => {
  await withTempDir('xo-goal-report-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const { base } = await gym(server);
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Give me a list of members with more than 10 visits, and text them a thank-you',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: Design[] }>().designs[0]!;
      assert.equal(d.trace.plan?.message, undefined);
      assert.ok(d.trace.plan?.report !== undefined);
      assert.ok(
        d.trace.notBuilt.some((x) => x.includes('XO sends email only')),
        d.trace.notBuilt.join(' | '),
      );
      const wf = (
        await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
      ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const run = (await server.request('POST', `${base}/constructed-workflows/${wf}/runs`, {})).json<{ run: Run }>().run;
      assert.equal(run.state, 'completed');
      const csv = await server.request('GET', `${base}/constructed-workflows/${wf}/runs/${run.runId}/report`);
      assert.equal(csv.status, 200);
      const lines = csv.bodyText.replace(/^﻿/, '').trim().split(/\r\n/);
      assert.equal(lines.length, 3, csv.bodyText);
      assert.match(lines[1]!, /Noor Achebe/);
      assert.match(lines[2]!, /Pia Serra/);
    } finally {
      await server.stop();
    }
  });
});

test('goal plan: a model’s plan is checked against the documents and saw no value; what they do not support is dropped', async () => {
  const answer = JSON.stringify({
    name: 'Renewal reminders',
    steps: [
      { op: 'records', dataset: 'Members' },
      { op: 'filter', column: 'Renews On', test: 'date_within', days: 30 },
      { op: 'filter', column: 'Belt Colour', test: 'equals', value: 'red' },
      {
        op: 'draft_messages',
        to: 'Email',
        subject: 'Your membership renews on {Renews On}',
        body: 'Hi {Member},\n\nYour membership renews on {Renews On}. {Coach}\n\nThe front desk',
        attach: false,
      },
      { op: 'approve' },
      { op: 'send_messages' },
    ],
    notPossible: [],
  });
  const model = new ScriptableTestProvider('ollama', [
    { kind: 'success', response: { text: answer, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'l', finishReason: 'stop' } },
  ]);
  await withTempDir('xo-goal-model-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? model : undefined) });
    try {
      const { base } = await gym(server);
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Remind members whose membership renews this month' });
      assert.equal(made.status, 201, made.bodyText);
      const designs = made.json<{ designs: Design[] }>().designs;
      const m = designs.find((x) => x.trace.origin === 'model')!;
      assert.ok(m !== undefined, JSON.stringify(designs.map((x) => [x.trace.origin, x.trace.modelNote])));
      assert.equal(m.name, 'Renewal reminders');
      assert.ok(m.trace.dropped!.some((x) => x.includes('Belt Colour')));
      assert.ok(m.trace.dropped!.some((x) => x.includes('{Coach}')));
      // today's date decides who is within 30 days: the plan keeps the condition, whatever today is
      assert.ok(m.trace.steps.some((s) => s.includes('“Renews On” falls within the next 30 days')));
      const sent = JSON.stringify(model.callLog[0]);
      for (const v of ['Noor', 'noor@climb.example', 'GY-2201', 'Training plan GY-2201.pdf'])
        assert.ok(!sent.includes(v), `the model saw “${v}”`);
      assert.ok(sent.includes('Renews On'), 'it saw the headers');
    } finally {
      await server.stop();
    }
  });
});
