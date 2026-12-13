/**
 * G7 — message templates through the product: a body and subject that vary per item, with fields and conditions, render for 100
 * items; an item whose row leaves a needed field empty is held with the reason, never sent with a hole.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

const rows = Array.from({ length: 100 }, (_, i) => {
  const n = i + 1;
  const overdue = n % 4 === 0;
  // member 8 is overdue with no amount: the reminder needs it, so that one is held
  return [`M-${1000 + n}`, `member ${n}`, `m${n}@club.example`, overdue ? 'overdue' : 'paid', overdue && n !== 8 ? String(500 + n) : ''];
});
const CSV = ['Member No,Member,Email,Status,Amount Due', ...rows.map((r) => r.join(','))].join('\n') + '\n';

type Msg = { to: string[]; subject: string; body: string };

test('G7: a template with fields and a condition renders for 100 items; a missing field holds the item with a reason', async () => {
  await withTempDir('xo-g7-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(CSV))).status, 201);
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Send every member a note about their membership' });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { designId: string; trace: { kind: string } }[] }>().designs[0]!;
      assert.equal(d.trace.kind, 'plan');
      const W = `${base}/workflow-designs/${d.designId}/wording`;

      const broken = await server.request('POST', W, { subject: 'Hello {Member}', body: '{#if Status = overdue}pay{/unless}' });
      assert.equal(broken.status, 400);
      assert.match(broken.bodyText, /closes nothing that is open/);
      const unknown = await server.request('POST', W, { subject: 'Hello', body: '{#if Plan = gold}x{/if}' });
      assert.equal(unknown.status, 400);
      assert.match(unknown.bodyText, /no column “Plan”/);

      const re = await server.request('POST', W, {
        subject: '{#if Status = overdue}Payment reminder{else}Thank you{/if}, {Member:title}',
        body: 'Dear {Member:title},\n\n{#if Status = overdue}₹{Amount Due:money} is still due on membership {Member No}.{else}Your membership {Member No} is paid up. Thank you.{/if}\n\nThe club office',
      });
      assert.equal(re.status, 201, re.bodyText);
      const d2 = re.json<{ design: { designId: string; digest: string; trace: { preview: Msg[] } } }>().design;
      assert.deepEqual(
        d2.trace.preview.map((m) => m.subject),
        ['Thank you, Member 1', 'Thank you, Member 2', 'Thank you, Member 3'],
      );

      const ap = await server.request('POST', `${base}/workflow-designs/${d2.designId}/approve`, {
        digest: d2.digest,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const wf = ap.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const run = (await server.request('POST', `${base}/constructed-workflows/${wf}/runs`, {})).json<{ run: { runId: string } }>().run;
      const msgs = (await server.request('GET', `${base}/constructed-workflows/${wf}/runs/${run.runId}/messages`)).json<{
        messages: { drafts: (Msg & { status: string })[]; notDrafted: { label: string; why: string }[] };
      }>().messages;
      assert.equal(msgs.drafts.length, 99, 'every row but the held one');
      const by = (n: number) => msgs.drafts.find((m) => m.to[0] === `m${n}@club.example`)!;
      assert.equal(by(4).subject, 'Payment reminder, Member 4');
      assert.equal(by(4).body, 'Dear Member 4,\n\n₹504.00 is still due on membership M-1004.\n\nThe club office');
      assert.equal(by(5).body, 'Dear Member 5,\n\nYour membership M-1005 is paid up. Thank you.\n\nThe club office');
      assert.equal(by(100).subject, 'Payment reminder, Member 100');
      assert.equal(msgs.drafts.filter((m) => m.subject.startsWith('Payment reminder')).length, 24);
      assert.ok(!msgs.drafts.some((m) => /\{|\}/.test(m.body)), 'nothing left unfilled');
      const held = msgs.notDrafted.find((x) => x.label.includes('8'));
      assert.match(held?.why ?? JSON.stringify(msgs.notDrafted), /the message needs “Amount Due”, which this row leaves empty/);
    } finally {
      await server.stop();
    }
  });
});
