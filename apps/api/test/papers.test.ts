/**
 * ADR 0144, 0145: papers through the chat: a pile becomes a table with every value's place; what is settled holds, what is shown once is
 * known on the next paper; more papers come by themselves; and nobody sees another's.
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { shutdownPdfium, shutdownTesseract } from '@xo/compiler';
import { LocalFsBlobStore } from '@xo/storage';
import { papersCome } from '../src/papers/daily.js';
import { asksForTable, type TableShown } from '../src/papers/service.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { billPuts, certificatePuts, pdfOf, scanOf } from './paper-files.js';
import { TestServer, withTempDir } from './test-helpers.js';

after(async () => {
  await shutdownTesseract();
  await shutdownPdfium();
});

interface Answer {
  readonly kind: string;
  readonly tableId?: string;
  readonly name?: string;
  readonly table?: TableShown;
  readonly items?: readonly { readonly kind: string; readonly tableId?: string; readonly line?: string; readonly count?: number }[];
}
const bill = (no: string, day: string, due: string, total: string, more: { from?: string; job?: string } = {}) =>
  pdfOf([billPuts({ no, day, due, total, ...more })]);

async function studio(server: TestServer, dir: string) {
  const ok = async <T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, status = 200): Promise<T> => {
    const r = await server.request(method, path, body as never);
    assert.equal(r.status, status, `${method} ${path}: ${r.bodyText.slice(0, 300)}`);
    return r.json<T>();
  };
  const { workspaceId } = await ok<{ workspaceId: string }>('POST', '/workspaces', { name: 'Kiln Street' }, 201);
  const base = `/workspaces/${workspaceId}`;
  const put = async (name: string, bytes: Buffer) => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, bytes as never);
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  const { conversationId } = await ok<{ conversationId: string }>('POST', `${base}/intelligence/conversations`, {}, 201);
  const ask = async (text: string, documents?: readonly string[]): Promise<Answer> =>
    (
      await ok<{ answer: Answer }>('POST', `${base}/ask`, {
        text,
        context: { place: 'home' },
        conversationId,
        ...(documents !== undefined ? { documents } : {}),
      })
    ).answer;
  const table = async (id: string): Promise<TableShown> => {
    for (let i = 0; i < 200; i++) {
      const t = (await ok<{ table: TableShown }>('GET', `${base}/papers/${id}`)).table;
      if (t.state === 'ready') return t;
      await new Promise((r) => setTimeout(r, 100));
    }
    return assert.fail('the papers were not read in time');
  };
  const come = (days = 0) =>
    papersCome(
      {
        workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)),
        dataConfig: { dataRootDir: dir } as never,
        env: {},
        log: (m) => assert.fail(m),
      },
      new Date(Date.now() + days * 86_400_000),
      true,
    );
  return { base, ok, put, ask, table, come };
}
const withStudio = (f: (s: Awaited<ReturnType<typeof studio>>, server: TestServer) => Promise<void>) =>
  withTempDir('xo-papers-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      await f(await studio(server, dir), server);
    } finally {
      await server.stop();
    }
  });
const cells = (t: TableShown) => t.rows.map((r) => r.cells.map((c) => c?.value ?? null));
const heads = (t: TableShown) => t.columns.map((c) => c.title);

test('a pile dropped with a few words is a table, every value with its place on the paper, and goes on in the chat', async () => {
  await withStudio(async ({ base, ok, put, ask }, server) => {
    const ids = [
      await put('HF-2041.pdf', bill('HF-2041', '14 November 2026', '14 December 2026', '£84.00')),
      await put('HF-2077.pdf', bill('HF-2077', '20 November 2026', '20 December 2026', '£120.50')),
    ];
    const a = await ask('put these in a table with who sent it, the invoice number and the total', ids);
    assert.equal(a.kind, 'papers');
    const t = a.table!;
    assert.deepEqual([t.state, t.read, t.of, t.asks, t.name], ['ready', 2, 2, 0, 'Invoices from Harbour & Finch Ltd']);
    assert.deepEqual(heads(t), ['Sender', 'Invoice number', 'Total']);
    assert.deepEqual(cells(t), [
      ['Harbour & Finch Ltd', 'HF-2041', 84],
      ['Harbour & Finch Ltd', 'HF-2077', 120.5],
    ]);
    assert.deepEqual([t.columns[2]!.sum, t.columns[2]!.currency], [204.5, '£']);
    const total = t.rows[0]!.cells[2]!;
    assert.equal(total.label, 'Total due');
    assert.ok(total.spot!.page === 1 && total.spot!.x0 > 0.8 && total.spot!.y0 > 0.32 && total.spot!.y1 < 0.36, JSON.stringify(total.spot));
    // the page itself, for a person to look at
    const page = await server.request('GET', `${base}/papers/${t.tableId}/page/${ids[0]}/1`);
    assert.deepEqual([page.status, page.headers['content-type']], [200, 'image/png']);
    assert.equal((await server.request('GET', `${base}/papers/${t.tableId}/page/${ids[0]}/2`)).status, 404);

    // said after it: a column more, one less, a name, a row for each line
    const more = (await ask('add the due date')).table!;
    assert.deepEqual(heads(more), ['Sender', 'Invoice number', 'Total', 'Due date']);
    assert.deepEqual(cells(more)[1], ['Harbour & Finch Ltd', 'HF-2077', 120.5, '2026-12-20']);
    assert.deepEqual(heads((await ask('take out the invoice number')).table!), ['Sender', 'Total', 'Due date']);
    assert.equal((await ask('call it Bills')).name, 'Bills');
    const lines = (await ask('one row for each item')).table!;
    assert.equal(lines.lines, true);
    assert.deepEqual(heads(lines), ['Sender', 'Date', 'Description', 'Qty', 'Amount']);
    assert.deepEqual(cells(lines)[1], ['Harbour & Finch Ltd', '2026-11-14', 'Brass hinge pair', 3, 30]);
    assert.equal((await ask('show my bills')).tableId, t.tableId);

    // as Excel: days are days, amounts add up, and each row says which paper it is from
    const f = await server.request('GET', `${base}/papers/${t.tableId}/file`);
    assert.equal(f.status, 200);
    assert.match(f.headers['content-disposition'] ?? '', /Bills\.xlsx/);
    const raw = await fetch(`${server.baseUrl}${base}/papers/${t.tableId}/file`, {
      headers: { authorization: `Bearer ${(server as unknown as { apiKey: string }).apiKey}` },
    });
    const xml = unzipped(Buffer.from(await raw.arrayBuffer()));
    assert.ok(xml.includes('HF-2041.pdf') && xml.includes('Oak shelf'));
    const done = (
      await ok<{ answer: { done: { total: number; by: { kind: string; count: number }[] } } }>('POST', `${base}/ask`, {
        text: 'what did XO do this month?',
        context: { place: 'home' },
      })
    ).answer.done;
    assert.equal(done.by.find((x) => x.kind === 'paper')?.count, 2, 'each paper counts once, however often the table is taken');
  });
});
/** Every part of a small workbook, one after the other. */
function unzipped(b: Buffer): string {
  let out = '';
  for (let i = 0; i + 30 < b.length;) {
    if (b.readUInt32LE(i) !== 0x04034b50) break;
    const [method, size, name, extra] = [b.readUInt16LE(i + 8), b.readUInt32LE(i + 18), b.readUInt16LE(i + 26), b.readUInt16LE(i + 28)];
    const from = i + 30 + name + extra;
    const part = b.subarray(from, from + size);
    out += (method === 8 ? inflateRawSync(part) : part).toString('utf8');
    i = from + size;
  }
  return out;
}

test('a mixed pile without a word is sorted, a paper that is there twice is counted once, and what cannot be read is said', async () => {
  await withStudio(async ({ base, ok, put, ask, table }) => {
    const one = bill('HF-2041', '14 November 2026', '14 December 2026', '£84.00');
    const ids = [
      await put('a.pdf', one),
      await put('b.pdf', bill('HF-2077', '20 November 2026', '20 December 2026', '£120.50')),
      await put(
        'resent.pdf',
        pdfOf([[...billPuts({ no: 'HF-2041', day: '14 November 2026', due: '14 December 2026', total: '£84.00' }), [40, 700, 'Copy']]]),
      ),
      await put('c1.pdf', pdfOf([certificatePuts('Ben Hartley', 'FA120934')])),
      await put('c2.pdf', pdfOf([certificatePuts('Orla Quigley', 'FA120977')])),
      await put('empty.pdf', pdfOf([[]])),
    ];
    const a = await ask('', ids);
    const t = a.table!;
    assert.equal(t.name, 'Invoices from Harbour & Finch Ltd');
    assert.deepEqual(
      t.also.map((x) => [x.name, x.papers]),
      [['Certificates', 2]],
    );
    const twice = t.papers.find((p) => p.name === 'resent.pdf')!;
    assert.equal(twice.twice, ids[0]);
    assert.equal(t.rows.length, 2);
    assert.equal(t.papers.find((p) => p.name === 'empty.pdf')?.state, 'unread');
    const c = await table(t.also[0]!.tableId);
    assert.ok(
      ['Name', 'Course', 'Certificate no'].every((x) => heads(c).includes(x)),
      heads(c).join(),
    );
    assert.deepEqual(
      c.rows.map((r) => r.cells[heads(c).indexOf('Name')]!.value),
      ['Ben Hartley', 'Orla Quigley'],
    );
    // it is another one after all: counted
    const both = (await ok<{ table: TableShown }>('POST', `${base}/papers/${t.tableId}/papers`, { count: ids[2] })).table;
    assert.equal(both.rows.length, 3);
  });
});

test('shown once on one paper, known on the others of that make and on the next one; what a person settled holds', async () => {
  await withStudio(async ({ base, ok, put, ask, table, come }) => {
    const ids = await Promise.all(
      [
        ['HF-2041', '14 November 2026', '14 December 2026', '£84.00', 'KS-31'],
        ['HF-2077', '20 November 2026', '20 December 2026', '£120.50', 'KS-44'],
      ].map(([no, day, due, total, job]) => put(`${no}.pdf`, bill(no!, day!, due!, total!, { job: job! }))),
    );
    const t = (await ask('invoice number, job code and total', ids)).table!;
    const job = heads(t).findIndex((h) => /job/i.test(h));
    assert.deepEqual(
      cells(t).map((r) => r[job]),
      [null, null],
      'no word on the paper says which that is',
    );
    // a tap on it, on the first paper
    const spot = { page: 1, x0: 0.84, y0: 0.205, x1: 0.85, y1: 0.207 };
    const r = await ok<{ table: TableShown; also: number }>('POST', `${base}/papers/${t.tableId}/value`, {
      paper: ids[0],
      column: job,
      spot,
    });
    assert.deepEqual([cells(r.table).map((x) => x[job]), r.also, r.table.shown], [['KS-31', 'KS-44'], 1, 1]);
    // a value typed by hand holds, whatever is read again
    const v = await ok<{ table: TableShown }>('POST', `${base}/papers/${t.tableId}/value`, { paper: ids[1], column: 2, value: '£121' });
    assert.deepEqual([v.table.rows[1]!.cells[2]!.value, v.table.rows[1]!.cells[2]!.by], [121, 'person']);
    assert.deepEqual(cells((await ask('add the due date')).table!)[1], ['HF-2077', 'KS-44', 121, '2026-12-20']);

    // from now on the next paper adds its row by itself, and a paper of another kind does not
    const kept = (await ok<{ table: TableShown }>('POST', `${base}/papers/${t.tableId}/keep`, { every: true })).table;
    assert.ok(kept.every && kept.kept !== undefined);
    await put('HF-2100.pdf', bill('HF-2100', '1 December 2026', '1 January 2027', '£60.00', { job: 'KS-58' }));
    await put('certificate.pdf', pdfOf([certificatePuts('Ben Hartley', 'FA120934')]));
    assert.equal(await come(), 1);
    assert.equal(await come(1), 0, 'each paper once');
    const now = await table(t.tableId);
    assert.deepEqual(cells(now)[2], ['HF-2100', 'KS-58', 60, '2027-01-01']);
    const waiting = await ask('what needs me today?');
    assert.deepEqual(
      waiting.items!.filter((i) => i.kind === 'papers').map((i) => [i.tableId, i.count]),
      [[t.tableId, 1]],
    );
    await ok('POST', `${base}/papers/${t.tableId}/seen`, {});
    assert.equal((await ask('what needs me today?')).items!.filter((i) => i.kind === 'papers').length, 0);
    // the list here says what the table says: a question about it is answered from its rows
    const drawn = (
      await ok<{ answer: { kind: string; picture?: { says?: string; marks?: unknown } } }>('POST', `${base}/ask`, {
        text: 'how much is the total of all invoices?',
        context: { place: 'home' },
      })
    ).answer;
    assert.equal(drawn.kind, 'show', JSON.stringify(drawn).slice(0, 300));
    assert.match(JSON.stringify(drawn), /265/, '84 and 121 and 60');
  });
});

test('what is dropped later goes where it belongs, and a place that somebody shows who may only look holds for them alone', async () => {
  await withStudio(async ({ base, ok, put, ask, table }, server) => {
    const make = (no: string, job: string) => bill(no, '14 November 2026', '14 December 2026', '£84.00', { job });
    const first = [await put('1.pdf', make('HF-2041', 'KS-31')), await put('2.pdf', make('HF-2077', 'KS-44'))];
    // Vera may look, and makes a table of her own
    const { apiKey } = await server.issueAdditionalIdentity('vera');
    await ok('POST', `${base}/members`, { identityId: 'vera', role: 'viewer', displayName: 'Vera' }, 201);
    const as = TestServer.authHeader(apiKey);
    const hers = async <T>(path: string, body: unknown, status = 200): Promise<T> => {
      const r = await server.request('POST', `${base}${path}`, body as never, as);
      assert.equal(r.status, status, r.bodyText.slice(0, 200));
      return r.json<T>();
    };
    const asked = { text: 'invoice number and job code', context: { place: 'home' }, documents: first };
    const spot = { page: 1, x0: 0.84, y0: 0.205, x1: 0.85, y1: 0.207 };
    const vera = (await hers<{ answer: Answer }>('/ask', asked)).answer.table!;
    const shown = await hers<{ also: number }>(`/papers/${vera.tableId}/value`, { paper: first[0], column: 1, spot });
    assert.equal(shown.also, 1);
    await hers(`/papers/${vera.tableId}/keep`, {}, 403);
    const t = (await ask('invoice number and job code', first)).table!;
    assert.deepEqual(
      cells(t).map((r) => r[1]),
      [null, null],
      'hers are not everybody’s',
    );
    await ok('POST', `${base}/papers/${t.tableId}/value`, { paper: first[0], column: 1, spot });
    await ok('POST', `${base}/papers/${t.tableId}/keep`, { every: true });
    // two more, without a word: into the table that goes on with papers like these, marked as new
    const more = [await put('3.pdf', make('HF-2100', 'KS-58')), await put('4.pdf', make('HF-2113', 'KS-60'))];
    const a = await ask('', more);
    assert.equal(a.tableId, t.tableId);
    const now = await table(t.tableId);
    assert.deepEqual(cells(now).slice(2), [
      ['HF-2100', 'KS-58'],
      ['HF-2113', 'KS-60'],
    ]);
    assert.deepEqual(
      now.papers.map((p) => p.fresh === true),
      [false, false, true, true],
    );
    assert.equal((await ok<{ tables: unknown[] }>('GET', `${base}/papers`)).tables.length, 1);
    // a question about more papers than can be talked about at once: a table, and what is still open is said
    const five = [...first, ...more, await put('5.pdf', make('HF-2120', 'KS-61'))];
    const q = (await ask('which of these are overdue?', five)).table!;
    assert.deepEqual([q.left, q.rows.length], [['which of these are overdue?'], 5]);
  });
});

test('a scan is read on this machine, and what is not clear is asked with its place', async () => {
  await withStudio(async ({ base, ok, put, ask, table }) => {
    const scan = await scanOf(bill('HF-2041', '14 November 2026', '14 December 2026', '£84.00'));
    const id = await put('scan.png', scan);
    const a = await ask('who sent it, the date and the total', [id]);
    const t = await table(a.tableId!);
    assert.equal(t.papers[0]!.from, 'picture');
    assert.deepEqual(cells(t), [['Harbour & Finch Ltd', '2026-11-14', 84]]);
    const s = t.rows[0]!.cells[2]!.spot!;
    assert.ok(s.x0 > 0.78 && Math.abs(s.y0 - 0.335) < 0.02, JSON.stringify(s));
    // all that is asked, right as it stands
    const all = (await ok<{ table: TableShown }>('POST', `${base}/papers/${t.tableId}/right`, {})).table;
    assert.equal(all.asks, 0);
  });
});

test('what the words on a paper leave open goes to the workspace’s model, once, and counts only with its place on the paper', async () => {
  await withTempDir('xo-papers-model-', async (dir) => {
    const seen: string[] = [];
    const model = {
      id: 'ollama',
      describeCapabilities: () => ({
        providerId: 'ollama',
        models: ['m'],
        supportsStreaming: false,
        supportsStructuredOutput: true,
        supportsVision: false,
        maxContextTokens: 10_000,
      }),
      complete: async (r: { messages: readonly { content?: unknown }[] }) => {
        const said = JSON.stringify(r.messages);
        seen.push(said);
        const job = /KS-\d+/.exec(said)?.[0] ?? '';
        // on the second paper it names something that does not stand there
        const answer = job === 'KS-44' ? { c0: { value: 'KS-99', quote: 'KS-99' } } : { c0: { value: job, quote: job } };
        return { text: JSON.stringify(answer), usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' };
      },
    };
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      chatProviderFactory: (id: string) => (id === 'ollama' ? model : undefined),
    } as never);
    try {
      const { base, ok, put, ask, table } = await studio(server, dir);
      const make = (no: string, job: string) => bill(no, '14 November 2026', '14 December 2026', '£84.00', { job });
      const ids = [await put('1.pdf', make('HF-2041', 'KS-31')), await put('2.pdf', make('HF-2077', 'KS-44'))];
      // without a model that may read documents nothing is sent
      const t = await table((await ask('invoice number and job code', ids)).tableId!);
      assert.deepEqual([cells(t).map((r) => r[1]), seen.length], [[null, null], 0]);
      const set = await server.request('PUT', `${base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'm' } },
        modelSteps: { mode: 'local', dailyCalls: 50 },
      } as never);
      assert.equal(set.status, 200, set.bodyText);
      const next = await table((await ask('invoice number, job code and total', ids)).tableId!);
      const job = next.rows.map((r) => r.cells[1]);
      assert.deepEqual([job[0]?.value, job[0]?.by, job[0]?.doubt, job[1]], ['KS-31', 'model', 'guess', null]);
      assert.ok(job[0]!.spot!.x0 > 0.7, 'with its place on the paper');
      const calls = seen.length;
      // another column is another question; what was found stays, and nothing is asked again
      const more = (await ask('add the due date')).table!;
      assert.deepEqual([more.rows[0]!.cells[1]?.value, seen.length], ['KS-31', calls]);
      const right = (
        await ok<{ table: TableShown }>('POST', `${base}/papers/${next.tableId}/value`, { paper: ids[0], column: 1, right: true })
      ).table;
      assert.deepEqual([right.rows[0]!.cells[1]?.by, right.asks], ['person', 0]);
    } finally {
      await server.stop();
    }
  });
});

test('what was asked with papers: a table, or a conversation about what they say', () => {
  for (const t of [
    '',
    'make a table of these',
    'what is the total on this?',
    'supplier, date and amount',
    'type these up',
    'what do these add up to?',
    'every item on these',
    'add these to my bills',
  ])
    assert.ok(asksForTable(t, 2) !== undefined, t);
  for (const t of [
    'summarise this for me',
    'what does clause 4 mean?',
    'is this contract fair?',
    'write a reply to this letter',
    'compare these two offers',
    'translate this',
  ])
    assert.equal(asksForTable(t, 1), undefined, t);
});

test('a table is its person’s own, and what is asked of it is checked', async () => {
  await withStudio(async ({ base, ok, put, ask }, server) => {
    const id = await put('a.pdf', bill('HF-2041', '14 November 2026', '14 December 2026', '£84.00'));
    const t = (await ask('who sent it and the total', [id])).table!;
    const { apiKey } = await server.issueAdditionalIdentity('tom');
    await ok('POST', `${base}/members`, { identityId: 'tom', role: 'admin', displayName: 'Tom' }, 201);
    const tom = await server.request('GET', `${base}/papers/${t.tableId}`, undefined, TestServer.authHeader(apiKey));
    assert.equal(tom.status, 404);
    const status = async (path: string, body: unknown) =>
      (await server.request('POST', `${base}/papers/${t.tableId}/${path}`, body as never)).status;
    assert.equal(await status('value', { paper: id, column: 9, right: true }), 404);
    assert.equal(await status('value', { paper: id, column: 1, right: true, value: 'x' }), 400);
    assert.equal(await status('value', { paper: id, column: 1, value: 'a lot' }), 400);
    assert.equal(await status('value', { paper: id, column: 1, spot: { page: 1, x0: 0.5, y0: 0.9, x1: 0.51, y1: 0.91 } }), 412);
    assert.equal(await status('columns', { columns: ['of the'] }), 400);
    assert.equal(await status('papers', { add: ['src_0123456789abcdef'] }), 404);
    // more than three files are papers only
    const csv = await put('list.csv', Buffer.from('Name,Paid\nAsha,Yes\n'));
    const r = await server.request('POST', `${base}/ask`, {
      text: 'what is this?',
      context: { place: 'home' },
      documents: [id, csv, id, csv].map((x) => x),
    } as never);
    assert.equal(r.status, 200, 'the same two files named twice are two');
    await ok('DELETE', `${base}/papers/${t.tableId}`);
    assert.equal((await server.request('GET', `${base}/papers/${t.tableId}`)).status, 404);
    assert.equal((await server.request('GET', `${base}/sources/${id}/content`)).status, 200, 'the paper stays');
  });
});
