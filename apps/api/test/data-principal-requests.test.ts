// S3 (production-readiness register): a data-principal request (access, correction, erasure) runs end to end through the API.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkMailRecipients } from '@xo/connectors';
import { ScriptableTestProvider } from '@xo/ai-core';
import { certificatePuts, pdfOf } from './paper-files.js';
import { TestServer, withTempDir } from './test-helpers.js';
import { isSuppressed, suppressedContacts } from '../src/protection/data-requests.js';

const NO_OCR = { extraction: { pageTiers: [], ocr: { mode: 'off' as const } } };
const REGISTER = [
  'Client name,Email,Mobile,Policy',
  'Zephyrine Okonkwo,zephyrine.o@clientmail.in,9876501234,POL-1',
  'Tarquin Vellodi,t.vellodi@clientmail.in,9123405678,POL-2',
].join('\n');
const LETTER = '# Renewal\n\nDear Zephyrine Okonkwo, your policy POL-1 renews in March.\n';

async function setup(dir: string) {
  const model = new ScriptableTestProvider(
    'anthropic',
    Array.from({ length: 10 }, () => ({
      kind: 'success' as const,
      response: { text: 'Noted.', usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' as const },
    })),
  );
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    workspacesDir: join(dir, 'w'),
    ...NO_OCR,
    chatProviderFactory: (id) => (id === 'anthropic' ? model : undefined),
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const reg = (await server.request('POST', `${base}/sources?filename=clients.csv`, Buffer.from(REGISTER))).json<{ sourceId: string }>();
  const letter = (await server.request('POST', `${base}/sources?filename=zephyrine-letter.md`, Buffer.from(LETTER))).json<{
    sourceId: string;
  }>();
  await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'anthropic', model: 'claude' } } });
  const thread = (await server.request('POST', `${base}/chats`, {})).json<{ threadId: string }>().threadId;
  // a chat that names her (the reply comes from the stand-in provider; the user's words are what matter here)
  const sent = await server.request('POST', `${base}/chats/${thread}/messages`, {
    content: 'Remind Zephyrine Okonkwo (zephyrine.o@clientmail.in) about POL-1',
  });
  assert.equal(sent.status, 201, sent.bodyText);
  return { server, ws, base, register: reg.sourceId, letter: letter.sourceId, thread };
}

const SUBJECT = { names: ['Zephyrine Okonkwo'], emails: ['zephyrine.o@clientmail.in'], phones: ['9876501234'] };

test('S3: access: the request is recorded, the person is found everywhere XO holds them, and gets a copy', async () => {
  await withTempDir('xo-s3-access-', async (dir) => {
    const t = await setup(dir);
    try {
      assert.equal(
        (await t.server.request('POST', `${t.base}/data-requests`, { kind: 'access', subject: SUBJECT })).status,
        400,
        'verification is required',
      );
      const created = await t.server.request('POST', `${t.base}/data-requests`, {
        kind: 'access',
        subject: SUBJECT,
        verification: 'matched mobile OTP and policy number on a call, by the desk',
        reference: 'DPR-2026-001',
      });
      assert.equal(created.status, 201, created.bodyText);
      const id = created.json<{ request: { requestId: string; dueBy: string } }>().request.requestId;
      const searched = await t.server.request('POST', `${t.base}/data-requests/${id}/search`, {});
      assert.equal(searched.status, 200, searched.bodyText);
      const findings = searched.json<{ request: { findings: { area: string; ref: string; matches: number }[] } }>().request.findings;
      const areas = new Set(findings.map((f) => f.area));
      assert.ok(areas.has('document') && areas.has('chat'), JSON.stringify(findings));
      assert.ok(findings.some((f) => f.ref === t.register) && findings.some((f) => f.ref === t.letter));
      // the request record holds where, never what
      const stored = (await t.server.request('GET', `${t.base}/data-requests/${id}`)).json<{ request: { findings: unknown[] } }>();
      assert.ok(!JSON.stringify(stored.request.findings).includes('renews'));
      // her copy has the matching lines, and nothing about the other client
      const copy = await t.server.request('POST', `${t.base}/data-requests/${id}/export`, {});
      assert.equal(copy.status, 200, copy.bodyText);
      assert.match(copy.headers['content-disposition'] ?? '', /attachment/);
      const text = copy.bodyText;
      assert.ok(text.includes('Zephyrine Okonkwo') && text.includes('renews in March'));
      assert.ok(!text.includes('Vellodi'), 'nothing about anyone else');
      const list = (await t.server.request('GET', `${t.base}/data-requests`)).json<{ requests: { status: string; overdue: boolean }[] }>();
      assert.deepEqual([list.requests[0]!.status, list.requests[0]!.overdue], ['responded', false]);
      assert.ok(!JSON.stringify(list).includes('Zephyrine'), 'the list never names the person');
      const close = await t.server.request('POST', `${t.base}/data-requests/${id}/close`, {
        outcome: 'completed',
        note: 'copy sent by email on 14 Dec',
      });
      assert.equal(close.status, 200);
      const log = (await t.server.request('GET', `${t.base}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      for (const e of ['data-request.received', 'data-request.searched', 'data-request.exported', 'data-request.closed'])
        assert.ok(log.includes(e), e);
      assert.ok(!JSON.stringify(log).includes('Zephyrine'));
    } finally {
      await t.server.stop();
    }
  });
});

test('S3: correction: chats are corrected in place, and what came from her own systems is listed to correct there', async () => {
  await withTempDir('xo-s3-correct-', async (dir) => {
    const t = await setup(dir);
    try {
      const id = (
        await t.server.request('POST', `${t.base}/data-requests`, {
          kind: 'correction',
          subject: SUBJECT,
          verification: 'email from her registered address',
        })
      ).json<{ request: { requestId: string } }>().request.requestId;
      const res = await t.server.request('POST', `${t.base}/data-requests/${id}/correct`, {
        corrections: [{ from: 'zephyrine.o@clientmail.in', to: 'z.okonkwo@newmail.in' }],
      });
      assert.equal(res.status, 200, res.bodyText);
      const r = res.json<{
        request: { retained: { area: string; ref: string; why: string }[]; actions: { counts?: { replaced: number } }[] };
      }>().request;
      assert.ok((r.actions.at(-1)!.counts?.replaced ?? 0) >= 1);
      const chat = (await t.server.request('GET', `${t.base}/chats/${t.thread}`)).bodyText;
      assert.ok(chat.includes('z.okonkwo@newmail.in') && !chat.includes('zephyrine.o@clientmail.in'));
      assert.ok(r.retained.some((x) => x.ref === t.register && /correct it there/.test(x.why)));
    } finally {
      await t.server.stop();
    }
  });
});

test('S3: erasure: removed from chats, her own letter deleted, the register kept with why, and she is never emailed again', async () => {
  await withTempDir('xo-s3-erase-', async (dir) => {
    const t = await setup(dir);
    try {
      const id = (
        await t.server.request('POST', `${t.base}/data-requests`, {
          kind: 'erasure',
          subject: SUBJECT,
          verification: 'signed request form, ID checked',
        })
      ).json<{ request: { requestId: string } }>().request.requestId;
      // only documents she was found in can be deleted through the request
      const stray = await t.server.request('POST', `${t.base}/data-requests/${id}/erase`, { deleteSources: ['src_0000'] });
      assert.equal(stray.status, 400);
      const res = await t.server.request('POST', `${t.base}/data-requests/${id}/erase`, { deleteSources: [t.letter] });
      assert.equal(res.status, 200, res.bodyText);
      const r = res.json<{
        request: { status: string; retained: { area: string; ref: string }[]; actions: { counts?: Record<string, number> }[] };
      }>().request;
      const counts = r.actions.at(-1)!.counts!;
      assert.equal(counts['documentsDeleted'], 1);
      assert.ok(counts['redacted']! >= 1);
      assert.equal(counts['doNotContact'], 1);
      assert.equal((await t.server.request('GET', `${t.base}/sources/${t.letter}`)).status, 404, 'her letter is gone');
      assert.equal((await t.server.request('GET', `${t.base}/sources/${t.register}`)).status, 200, 'the register of many stays');
      assert.deepEqual(
        r.retained.map((x) => x.ref),
        [t.register],
        'what is kept on purpose is listed: only the register',
      );
      const chat = (await t.server.request('GET', `${t.base}/chats/${t.thread}`)).bodyText;
      assert.ok(!chat.includes('Zephyrine') && !chat.includes('clientmail') && chat.includes('[erased]'));
      // do not contact: a send to her is refused before anything else
      const sup = await suppressedContacts({ workspaceId: t.ws } as never, { dataRootDir: join(dir, 'd') } as never);
      assert.ok(isSuppressed(sup, 'Zephyrine.O@clientmail.in'));
      assert.throws(
        () =>
          checkMailRecipients('zephyrine.o@clientmail.in', {
            confirmed: new Set(['zephyrine.o@clientmail.in']),
            rules: { addresses: [], domains: [] },
            suppressed: sup,
          }),
        /asked for their data to be erased/,
      );
      assert.deepEqual(
        checkMailRecipients('t.vellodi@clientmail.in', {
          confirmed: new Set(['t.vellodi@clientmail.in']),
          rules: { addresses: [], domains: [] },
          suppressed: sup,
        }),
        ['t.vellodi@clientmail.in'],
      );
    } finally {
      await t.server.stop();
    }
  });
});

test('S3: a table made of papers that name her is found, and erased with the rest', async () => {
  await withTempDir('xo-s3-papers-', async (dir) => {
    const t = await setup(dir);
    try {
      const put = async (name: string, who: string) =>
        (await t.server.request('POST', `${t.base}/sources?filename=${name}`, pdfOf([certificatePuts(who, 'FA120934')]) as never)).json<{
          sourceId: string;
        }>().sourceId;
      const paper = await put('hers.pdf', 'Zephyrine Okonkwo');
      const other = await put('his.pdf', 'Tarquin Vellodi');
      const { answer } = (
        await t.server.request('POST', `${t.base}/ask`, {
          text: 'make a table with name and certificate number',
          context: { place: 'home' },
          documents: [paper, other],
        })
      ).json<{ answer: { kind: string; tableId: string } }>();
      assert.equal(answer.kind, 'papers');
      const table = async () => (await t.server.request('GET', `${t.base}/papers/${answer.tableId}`)).bodyText;
      assert.match(await table(), /Zephyrine Okonkwo/);
      const id = (
        await t.server.request('POST', `${t.base}/data-requests`, {
          kind: 'erasure',
          subject: SUBJECT,
          verification: 'signed request form',
        })
      ).json<{ request: { requestId: string } }>().request.requestId;
      const found = (await t.server.request('POST', `${t.base}/data-requests/${id}/search`, {})).json<{
        request: { findings: { area: string }[] };
      }>().request.findings;
      assert.ok(
        found.some((f) => f.area === 'paper_table'),
        JSON.stringify(found.map((f) => f.area)),
      );
      const res = await t.server.request('POST', `${t.base}/data-requests/${id}/erase`, { deleteSources: [t.letter, paper] });
      assert.equal(res.status, 200, res.bodyText);
      const now = await table();
      assert.ok(!/Zephyrine|Okonkwo/.test(now) && /Tarquin Vellodi/.test(now), now.slice(0, 600));
    } finally {
      await t.server.stop();
    }
  });
});
