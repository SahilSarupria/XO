// ADR 0127: finished documents that say when they are not true any more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistant, joins, said, world, type World } from './assistant-world.js';

const put = (x: World, name: string, text: string) =>
  x.server.request('POST', `${x.base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(text));
const sheet = (north: number, extra = '') =>
  `Region,Paid on,Amount\nNorth,2026-11-03,${north}\nSouth,2026-11-09,18150\nNorth,2026-10-21,7300\nSouth,2026-10-28,4410\n${extra}`;
const REPORT = `# November report

We took ₹45,470 in November. North made ₹34,620 of the amount in all.

| Region | Amount |
| --- | --- |
| North | 34,620 |
| South | 22,560 |

We expect about 9,000 visitors next year.
`;

test('a document kept here says which figures are not true any more, and a person puts them right', async () => {
  await world(async (x) => {
    assert.equal((await put(x, 'payments.csv', sheet(27320))).status, 201);
    const kept = await x.ok('POST', `${x.base}/finished`, {
      title: 'November report',
      madeWith: 'claude',
      text: REPORT,
      madeOn: '2026-12-01',
      from: ['payments.csv'],
    });
    assert.deepEqual([kept.figures, kept.known, kept.wrong, kept.here], [5, 4, 0, false]);
    // the same file twice is one document
    assert.equal((await x.ok('POST', `${x.base}/finished`, { title: 'Again', madeWith: 'other', text: REPORT })).docId, kept.docId);

    // a payment was corrected: the file comes again under its name
    assert.equal((await put(x, 'payments.csv', sheet(29000))).status, 201);
    const one = await x.ok('GET', `${x.base}/finished/${kept.docId}`);
    assert.deepEqual(
      one.places.map((p: any) => [p.raw, p.state, p.now]),
      [
        ['₹45,470', 'wrong', '₹47,150'],
        ['₹34,620', 'wrong', '₹36,300'],
        ['34,620', 'wrong', '36,300'],
        ['22,560', 'right', null],
      ],
    );
    assert.deepEqual(one.places[0].place, {
      kind: 'table',
      of: 'sum',
      column: 'Amount',
      sheet: null,
      where: [{ column: 'Paid on', is: '2026-11', by: 'month' }],
    });
    assert.deepEqual((await x.ok('GET', `${x.base}/companies/attention`)).finished, {
      wrong: [{ title: 'November report', docId: kept.docId, figures: 3 }],
      waiting: 0,
    });

    // a person leaves one as it is and puts the others right; the file changes nowhere else
    const change = (p: any) => ({ piece: p.piece, from: p.from, to: p.to, was: p.raw, now: p.now });
    await x.ok('POST', `${x.base}/finished/${kept.docId}/leave`, {
      places: [{ piece: one.places[0].piece, from: one.places[0].from, n: one.places[0].n }],
    });
    const next = await x.ok('POST', `${x.base}/finished/${kept.docId}/put-right`, {
      version: 1,
      changes: one.places.slice(1, 3).map(change),
    });
    assert.deepEqual([next.version, next.wrong, next.versions[0].how, next.versions[0].changed], [2, 1, 'put_right', 2]);
    const file = await x.ok('GET', `${x.base}/finished/${kept.docId}/file`);
    assert.equal(file.name, 'November report.md');
    assert.equal(Buffer.from(file.base64, 'base64').toString(), REPORT.replaceAll('34,620', '36,300'));
    assert.equal(Buffer.from((await x.ok('GET', `${x.base}/finished/${kept.docId}/file?version=1`)).base64, 'base64').toString(), REPORT);
    // meant for a version that is not the one here any more
    assert.equal(
      (
        await x.server.request('POST', `${x.base}/finished/${kept.docId}/put-right`, {
          version: 1,
          changes: one.places.slice(1, 2).map(change),
        } as never)
      ).status,
      412,
    );

    // a record of its day is right as it stands
    const day = await x.ok('POST', `${x.base}/finished/${kept.docId}`, { ofItsDay: true });
    assert.equal(day.wrong, 0);
    assert.deepEqual((await x.ok('GET', `${x.base}/companies/attention`)).finished.wrong, []);

    // whoever may only read, reads; nobody from elsewhere does
    const viewer = await joins(x, 'vera', 'viewer');
    assert.equal((await x.ok('GET', `${x.base}/finished`, undefined, viewer)).documents.length, 1);
    assert.equal(
      (await x.server.request('POST', `${x.base}/finished`, { title: 'x', madeWith: 'person', text: 'y' } as never, viewer)).status,
      403,
    );
    // the audit log holds ids and counts, never a name or a figure
    const log = JSON.stringify(
      (await x.ok('GET', `${x.base}/audit/events?limit=200`)).events.filter((e: any) => e.event.startsWith('finished_document.')),
    );
    assert.ok(log.includes('finished_document.put_right') && !/November|34,620|36,300/.test(log), log);

    await x.ok('POST', `${x.base}/finished/${kept.docId}/end`);
    assert.equal((await x.server.request('GET', `${x.base}/finished/${kept.docId}`)).status, 404);
  });
});

test('a document brought in after its source had changed is told so at once, from the version before', async () => {
  await world(async (x) => {
    await put(x, 'payments.csv', sheet(27320));
    await put(x, 'payments.csv', sheet(29000, 'North,2026-11-30,1000\n'));
    const kept = await x.ok('POST', `${x.base}/finished`, { title: 'Old report', madeWith: 'claude', text: REPORT });
    assert.deepEqual([kept.known, kept.wrong], [4, 3]);
  });
});

test('an assistant hands a document over, a person keeps it, and any assistant is given it with what is not true in it', async () => {
  await world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    await put(x, 'payments.csv', sheet(27320));
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => said(await client.callTool({ name, arguments: args }));
    const tools = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(tools.includes('finished_document') && tools.includes('keep_finished_document'));
    assert.match(
      await call('keep_finished_document', { title: 'November report', content: REPORT, made_from: 'payments.csv' }),
      /where 4 of its 5 figures came from/,
    );
    // nobody is given it before a person kept it
    assert.match(await call('finished_document'), /No finished document/);
    const [d] = (await x.ok('GET', `${x.base}/finished`)).documents;
    assert.deepEqual([d.waiting, d.madeWith, d.app], [true, 'claude', 'Claude']);
    assert.equal((await x.ok('GET', `${x.base}/companies/attention`)).finished.waiting, 1);
    await x.ok('POST', `${x.base}/finished/${d.docId}/accept`);
    await put(x, 'payments.csv', sheet(29000));
    const text = await call('finished_document', { name: 'november report' });
    assert.match(text, /3 figures are not true any more/);
    assert.match(text, /\[NOT TRUE ANY MORE: “₹45,470” is ₹47,150 now, by “payments.csv” of \d{4}-\d\d-\d\d/);
    // and who searches is told as well
    assert.match(
      await call('search_company_knowledge', { question: 'What did North make of the amount in November?' }),
      /IN DOUBT: “₹45,470” is ₹47,150 now, by “payments.csv” of/,
    );
    assert.match(await call('keep_finished_document', { title: 'Keys', content: 'The password is: Tr0ub4dor&3x' }), /password or a key/);
    await client.close();
  });
});

test('what a person asks to have erased is taken out of what the team remembers, and finished documents are named', async () => {
  await world(async (x) => {
    await x.ok('POST', `${x.base}/team-memory`, { lines: [{ text: 'Meera Kulkarni signs the quotes' }] });
    const d = await x.ok('POST', `${x.base}/finished`, {
      title: 'Letter',
      madeWith: 'claude',
      text: 'Dear Meera Kulkarni,\n\nyour course begins on 14 March 2027.',
    });
    const r = (
      await x.ok('POST', `${x.base}/data-requests`, {
        kind: 'erasure',
        subject: { names: ['Meera Kulkarni'], emails: [], phones: [] },
        verification: 'by phone',
      })
    ).request;
    const found = (await x.ok('POST', `${x.base}/data-requests/${r.requestId}/search`, {})).request;
    assert.deepEqual([...new Set(found.findings.map((f: any) => f.area))].sort(), ['finished_document', 'team_memory']);
    const done = (await x.ok('POST', `${x.base}/data-requests/${r.requestId}/erase`, { deleteSources: [] })).request;
    assert.deepEqual(
      done.findings.map((f: any) => f.ref),
      [`${d.docId}/1`],
    );
    assert.match(done.retained[0].why, /take it out/);
    assert.match((await x.ok('GET', `${x.base}/team-memory`)).lines[0].text, /\[erased\] signs the quotes/);
  });
});
