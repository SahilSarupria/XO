/**
 * A9 — the daily brief: what needs the person, what XO did, what is at risk, mailed once a day at the hour they choose in their
 * own time zone, written from what the platform records and nothing more.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { FakeMailSink } from '../src/lifecycle/system-mail.js';
import { peopleStoreFor } from '../src/people/people-store.js';
import { dailyBriefsDue, schedulerDepsFrom } from '../src/workflow-controls/scheduler.js';
import { briefDue, briefMail, composeBrief, localDayHour, startingDay, type BriefInput } from '../src/notifications/daily-brief.js';

const NOW = new Date('2026-12-19T03:30:00.000Z'); // 9:00 in Asia/Kolkata
const base: BriefInput = {
  now: NOW,
  since: new Date(NOW.getTime() - 86_400_000),
  tasks: [],
  plans: [],
  audit: [],
  setAside: { total: 0, groups: [] },
  stops: { instance: false, workspacePaused: false, named: 0 },
  limits: [],
};

test('A9: the brief says what needs you, what XO did and what is at risk, in words, from the records only', () => {
  const b = composeBrief(
    {
      ...base,
      tasks: [
        {
          workflow: 'Renewal reminders',
          summary: 'Do these? Email 3 clients about their renewal. Then file it.',
          mine: true,
          dueAt: '2026-12-19T06:00:00.000Z',
        },
        { workflow: 'Payment follow-up', summary: 'Send 2 reminders', overdue: true },
      ],
      plans: [
        { name: 'Renewal reminders', runs: 2, sent: 5, records: 12 },
        { name: 'Quiet one', runs: 0, sent: 0, records: 0 },
      ],
      audit: [
        { event: 'workflow.started', result: 'succeeded', detail: { status: 'succeeded' } },
        { event: 'workflow.started', result: 'failed' },
        { event: 'extension.ran', result: 'succeeded' },
        { event: 'constructed_workflow.decided', result: 'succeeded' },
      ],
      setAside: {
        total: 3,
        groups: [
          { reason: 'no email address on the row', count: 2 },
          { reason: 'the message bounced', count: 1 },
        ],
      },
      stops: { instance: false, workspacePaused: true, named: 1 },
      limits: ['Workflow runs this month: 85% of the Team plan’s limit is used.'],
    },
    'Asia/Kolkata',
  );
  assert.deepEqual(b.needsYou, [
    '2 approvals wait for a decision you may take, 1 of them handed to you:',
    '  - Renewal reminders: Email 3 clients about their renewal (due 11:30 am)',
    '  - Payment follow-up: Send 2 reminders (overdue)',
  ]);
  assert.deepEqual(b.xoDid, [
    'Renewal reminders: ran 2 times, went through 12 rows, sent 5 messages.',
    '1 other workflow run finished.',
    'Workflows set up from a goal were brought up to date once.',
    '1 decision was recorded on waiting steps.',
  ]);
  assert.deepEqual(b.atRisk, [
    '1 approval is overdue; it goes to the person your workspace names for overdue approvals.',
    '1 approval is due in the next day.',
    '1 run failed.',
    '3 items were set aside by runs: no email address on the row (2); the message bounced (1).',
    'This workspace is paused: nothing starts, by hand or on a schedule, until someone resumes it.',
    'Workflow runs this month: 85% of the Team plan’s limit is used.',
  ]);
  assert.equal(b.empty, false);
  const m = briefMail(b, 'Ops\r\nInjected: header', 'https://xo.example.com/workspaces/ws_1');
  assert.equal(m.subject, 'Ops Injected: header: 2 approvals wait');
  assert.match(m.text, /^Your daily brief for "Ops Injected: header"\./);
  assert.match(m.text, /What needs you\n2 approvals/);
  assert.match(m.text, /What is at risk\n1 approval is overdue/);
  assert.match(m.text, /Open XO: https:\/\/xo\.example\.com\/workspaces\/ws_1/);

  const quiet = composeBrief(base);
  assert.equal(quiet.empty, true);
  assert.match(briefMail(quiet, 'Ops', undefined).text, /Nothing waits for you\.[\s\S]*Nothing ran\.[\s\S]*Nothing XO can see\./);
});

test('A9: at the hour chosen in the person’s own time zone, at most once a day; turned on after the hour, it starts tomorrow', () => {
  assert.deepEqual(localDayHour(NOW, 'Asia/Kolkata'), { day: '2026-12-19', hour: 9 });
  assert.deepEqual(localDayHour(NOW, 'America/New_York'), { day: '2026-12-18', hour: 22 });
  const p = { on: true, hour: 8, timeZone: 'Asia/Kolkata' };
  assert.deepEqual(briefDue(p, NOW), { due: true, day: '2026-12-19' });
  assert.equal(briefDue({ ...p, lastDay: '2026-12-19' }, NOW).due, false, 'once a day');
  assert.equal(briefDue({ ...p, hour: 10 }, NOW).due, false, 'not before the hour');
  assert.equal(briefDue({ ...p, on: false }, NOW).due, false);
  assert.equal(startingDay(p, NOW), '2026-12-19', 'past today’s hour: today counts as done');
  assert.equal(startingDay({ ...p, hour: 10 }, NOW), undefined, 'before the hour: today’s still comes');
});

test('A9: a member chooses a brief, sees today’s, gets it by mail at their hour (once), and a leaver gets no more', async () => {
  await withTempDir('xo-a9-', async (dir) => {
    const mail = new FakeMailSink();
    const opts = { workspaceDataDir: join(dir, 'd'), workspacesDir: join(dir, 'w') };
    const server = await TestServer.start({ ...opts, systemMail: mail, env: { XO_PUBLIC_BASE_URL: 'https://xo.example.com' } });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Firm' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
        .workspace.workspaceId;
      const W0 = `/workspaces/${ws}`;
      await server.request('POST', `/organizations/${org}/members`, { identityId: 'rev-a', role: 'member' });
      assert.equal((await server.request('POST', `${W0}/members`, { identityId: 'rev-a', role: 'reviewer' })).status, 201);
      await server.request('POST', `/organizations/${org}/members`, { identityId: 'view-b', role: 'member' });
      assert.equal((await server.request('POST', `${W0}/members`, { identityId: 'view-b', role: 'viewer' })).status, 201);
      const rev = TestServer.authHeader((await server.issueAdditionalIdentity('rev-a')).apiKey);
      const viewer = TestServer.authHeader((await server.issueAdditionalIdentity('view-b')).apiKey);
      await peopleStoreFor(opts.workspaceDataDir).setVerifiedEmail('rev-a', 'rhea@firm.example');

      await server.request(
        'POST',
        `${W0}/sources?filename=clients.csv`,
        Buffer.from('Client,Email\nAsha Rao,asha@a.example\nRavi Shah,ravi@a.example\n'),
      );
      const d = (await server.request('POST', `${W0}/workflow-designs`, { goal: 'Email every client a reminder' })).json<{
        designs: { designId: string; digest: string }[];
      }>().designs[0]!;
      const ap = await server.request('POST', `${W0}/workflow-designs/${d.designId}/approve`, {
        digest: d.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string; name: string } }>().workflow;
      const run = await server.request('POST', `${W0}/constructed-workflows/${wf.workflowId}/runs`, {});
      assert.equal(run.status, 201, run.bodyText);

      type View = {
        preference: { on: boolean; hour: number; timeZone: string; todayDone: boolean; dueNow: boolean };
        mail: string;
        address: boolean;
        brief: { needsYou: string[]; xoDid: string[]; atRisk: string[]; empty: boolean };
      };
      const v = await server.request('GET', `${W0}/daily-brief`, undefined, rev);
      assert.equal(v.status, 200, v.bodyText);
      const view = v.json<View>();
      assert.equal(view.preference.on, false, 'opt-in');
      assert.equal(view.mail, 'on');
      assert.equal(view.address, true);
      assert.match(view.brief.needsYou[0] ?? '', /^1 approval waits for a decision you may take/);
      assert.ok(
        view.brief.xoDid.some((l) => l.startsWith(`${wf.name}: ran once`)),
        view.brief.xoDid.join('\n'),
      );
      assert.ok(!v.bodyText.includes('asha@') && !v.bodyText.includes('Asha'), 'no row or address in the brief');

      assert.equal((await server.request('PUT', `${W0}/daily-brief`, { on: true, hour: 24, timeZone: 'Asia/Kolkata' }, rev)).status, 400);
      assert.equal((await server.request('PUT', `${W0}/daily-brief`, { on: true, hour: 8, timeZone: 'Mars/Olympus' }, rev)).status, 400);
      const set = await server.request('PUT', `${W0}/daily-brief`, { on: true, hour: 8, timeZone: 'Asia/Kolkata' }, rev);
      assert.equal(set.status, 200, set.bodyText);
      assert.equal(set.json<View>().preference.on, true);

      // the sweep at 8:00 Kolkata tomorrow sends rev-a's brief, once; the viewer has none
      const deps = schedulerDepsFrom(opts.workspacesDir, opts.workspaceDataDir, {
        permissionManager: undefined as never,
        audit: { tryRecord: async () => true } as never,
        packageTrustPolicy: undefined as never,
      });
      const { day } = localDayHour(new Date(), 'Asia/Kolkata');
      const tomorrow8 = new Date(Date.parse(`${day}T08:00:00+05:30`) + 86_400_000);
      assert.equal(await dailyBriefsDue(deps, new Date(tomorrow8.getTime() - 60_000), true), 0, 'not before the hour');
      assert.equal(await dailyBriefsDue(deps, tomorrow8, true), 1);
      assert.equal(await dailyBriefsDue(deps, new Date(tomorrow8.getTime() + 3_600_000), true), 0, 'once a day');
      const briefs = () => mail.sent.filter((m) => m.to === 'rhea@firm.example' && m.text.startsWith('Your daily brief'));
      const sent = briefs().at(-1);
      assert.ok(sent !== undefined, 'mailed');
      assert.match(sent.subject, /: 1 approval waits$/);
      assert.match(sent.text, /What needs you\n1 approval waits/);
      assert.match(sent.text, new RegExp(`Open XO: https://xo\\.example\\.com/workspaces/${ws}`));
      assert.ok(!sent.text.includes('asha@') && !sent.text.includes('Ravi'), 'no row, name or address in the mail');
      const log = (await server.request('GET', `${W0}/audit/events?limit=100`)).bodyText;
      assert.match(log, /daily_brief\.sent/);
      assert.match(log, /daily_brief\.preference_set/);
      assert.ok(!log.includes('rhea@'), 'no address in the audit');

      // "send me one now": the viewer has no address, and is told so
      const now = await server.request('POST', `${W0}/daily-brief/send`, {}, viewer);
      assert.equal(now.status, 412, now.bodyText);
      assert.match(now.bodyText, /no email address for you/);
      assert.equal((await server.request('POST', `${W0}/daily-brief/send`, {}, rev)).status, 200);
      assert.equal(briefs().length, 2);

      // someone who leaves the workspace gets no more briefs from it
      assert.equal((await server.request('DELETE', `${W0}/members/rev-a`)).status, 200);
      assert.equal(await dailyBriefsDue(deps, new Date(tomorrow8.getTime() + 86_400_000), true), 0);
      assert.equal(briefs().length, 2);
    } finally {
      await server.stop();
    }
  });
});

test('A9: a waiting item reads cleanly: no trailing comma on the workflow, and its rows counted rather than listed', () => {
  const b = composeBrief({
    ...base,
    tasks: [
      {
        workflow: 'Find policies due for renewal, decide which are eligible,',
        summary:
          'Create a record in another system through PolicyDesk, where “Eligible” is yes: 4 rows: Anika Rao (reference: HB-1001, name: Anika Rao, email: a@x.example)',
      },
    ],
  });
  assert.equal(
    b.needsYou[1],
    '  - Find policies due for renewal, decide which are eligible: Create a record in another system through PolicyDesk, where “Eligible” is yes (4 rows)',
  );
});
