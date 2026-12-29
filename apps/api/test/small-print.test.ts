/**
 * ADR 0176 to 0178 — letters and contracts others wrote: read out of a file or a text, kept, asked about in any conversation, put right by a person, held against the
 * next version and answered; what an assistant asks and hands over. In a sandbox; no model is connected but where it says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import type { PrintLine, PrintShown } from '../src/small-print/view.js';
import { assistant, said as spoken, world } from './assistant-world.js';
import { TestServer, withTempDir } from './test-helpers.js';

interface Answer {
  kind: string;
  printId?: string;
  said?: string;
  open?: string;
  lit?: string[];
  topic?: string;
  none?: true;
  print?: PrintShown;
  lines?: PrintLine[];
  choices?: string[];
  draft?: { draftId: string; text: string; to?: { name: string; email?: string }; blanks?: { label: string }[] };
}
const at = (n: number): Date => new Date(Date.now() + n * 86_400_000);
const iso = (d: Date): string => d.toISOString().slice(0, 10);
const words = (d: Date): string => `${d.getUTCDate()} ${'January February March April May June July August September October November December'.split(' ')[d.getUTCMonth()]!} ${d.getUTCFullYear()}`; // prettier-ignore
const [SEND, VISIT] = [at(12), at(20)];
const LETTER = `Northgate Property Management
14 Mill Lane, Leeds LS2 8AA

${words(at(-10))}

Dear Tenant,

If you wish to renew your lease, please tell us in writing by ${words(at(25))}. If we do not hear from you by that date, we will offer the unit to other parties.

Please also send us a copy of your insurance certificate by ${words(SEND)}. An inspection takes place on ${words(VISIT)} between 9 am and 11 am.

The new rent will be £1,450 per month. The hallway key sticks a little in winter.

If you have any questions, call Dana Whitfield on 0113 496 0021 or write to lettings@northgate.example.

Yours faithfully,
Dana Whitfield`;
const supply = (o: { kg: string; pay: string; notice: string; extra?: string }): string => `SUPPLY AGREEMENT

This agreement is made on ${words(at(-3))} between Beanstalk Roasters Ltd ("the Supplier") and Harbour Café ("the Customer").

1. Supply
1.1 The Supplier shall deliver ${o.kg} of roasted coffee each month to the Customer's premises.
1.2 The Customer shall check each delivery and report any fault within 5 working days.

2. Price and payment
2.1 The price is £14.20 per kg.
2.2 The Customer shall pay each invoice within ${o.pay} of the invoice date.
2.3 The Supplier may raise the price once a year.

3. Equipment
3.1 The Customer shall keep the machine clean and insure it.${o.extra === undefined ? '' : `\n3.2 ${o.extra}`}

4. Term
4.1 This agreement starts on ${words(at(10))} and runs for 12 months.
4.2 It renews automatically for further periods of 12 months unless either party gives at least ${o.notice} written notice before the end of the current period.`;
const FIRST = supply({ kg: '40 kg', pay: '30 days', notice: "3 months'" });
const NEXT = supply({ kg: '45 kg', pay: '14 days', notice: "6 months'", extra: 'The Supplier may take the machine back at any time.' });

async function team(server: TestServer) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Café' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
    .workspace;
  const base = `/workspaces/${made.workspaceId}`;
  let conversationId = '';
  const talk = async () => {
    conversationId = (await server.request('POST', `${base}/intelligence/conversations`, {})).json<{ conversationId: string }>()
      .conversationId;
  };
  await talk();
  const ask = async (text: string, fresh = false, documents?: readonly string[]): Promise<Answer> => {
    if (fresh) await talk();
    const r = await server.request('POST', `${base}/ask`, {
      text,
      context: { place: 'home', ...(text === '' && documents?.length === 1 ? { documentId: documents[0] } : {}) },
      timezone: 'UTC',
      conversationId,
      ...(documents !== undefined ? { documents } : {}),
    });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: Answer }>().answer;
  };
  const post = async <T = { print: PrintShown }>(path: string, b: unknown = {}, status = 200): Promise<T> => {
    const r = await server.request('POST', `${base}${path}`, b);
    assert.equal(r.status, status, `${path}: ${r.bodyText}`);
    return r.json<T>();
  };
  const get = async <T>(path: string): Promise<T> => {
    const r = await server.request('GET', `${base}${path}`);
    assert.equal(r.status, 200, r.bodyText);
    return r.json<T>();
  };
  const up = async (name: string, body: string): Promise<string> => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(body) as never);
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  return { base, ask, post, get, up, cnv: () => conversationId };
}
const withTeam = (f: (s: Awaited<ReturnType<typeof team>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-prints-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws`, env: {}, ...o } as never);
    try {
      await f(await team(server), server);
    } finally {
      await server.stop();
    }
  });

test('a letter dropped without a word: what it wants, by when, and what follows; kept, it is asked about in any conversation', () =>
  withTeam(async (s, server) => {
    const id = await s.up('northgate.txt', LETTER);
    const a = await s.ask('', true, [id]);
    assert.equal(a.kind, 'print', JSON.stringify(a).slice(0, 300));
    const p = a.print!;
    assert.deepEqual([p.kind, p.kept, p.them.name], ['letter', false, 'Northgate Property Management']);
    const mine = p.points.filter((x) => x.kind === 'do' && x.who === 'us');
    assert.deepEqual(mine.map((x) => [x.day, /^(Tell|Send)/.exec(x.what)?.[1]]), [[iso(at(25)), 'Tell'], [iso(SEND), 'Send']]); // prettier-ignore
    assert.match(p.sum, /^2 things for you, next by /);
    // every point has the words it was read from behind it
    for (const x of p.points) assert.equal(p.blocks[x.at.b]!.text.slice(x.at.from, x.at.to).replace(/\s+/g, ' ').trim(), x.quote);
    assert.deepEqual(p.left.map((x) => x.text), ['The hallway key sticks a little in winter.']); // prettier-ignore
    assert.deepEqual(p.flags.filter((f) => f.kind === 'day').map((f) => f.day), [iso(VISIT)]); // prettier-ignore

    // nobody kept it: it is on no list
    assert.deepEqual((await s.get<{ prints: PrintLine[] }>('/prints')).prints, []);
    const kept = await s.ask('keep it');
    assert.deepEqual([kept.kind, kept.print!.kept], ['print', true]);
    const [l] = (await s.get<{ prints: PrintLine[] }>('/prints')).prints;
    assert.deepEqual([l!.printId, l!.next!.day, l!.next!.near], [p.printId, iso(SEND), true]);

    const when = await s.ask('when is the inspection at our unit?', true);
    assert.deepEqual([when.kind, when.printId], ['print', p.printId]);
    assert.match(when.said!, /^On .*9 am to 11 am/);
    const who = await s.ask('what does Northgate want us to send?', true);
    assert.deepEqual([who.printId, who.lit!.length > 0], [p.printId, true]);
    const nothing = await s.ask('what does Northgate say about parking?', true);
    assert.deepEqual([nothing.kind, nothing.none], ['print', true], 'it says that nothing stands there, and makes nothing up');
    assert.equal((await s.ask('who is in the team?', true)).kind === 'print', false, 'a question about something else goes elsewhere');

    // one thing is seen to
    const send = mine.find((x) => x.day === iso(SEND))!;
    const done = await s.post(`/prints/${p.printId}/done`, { point: send.id });
    assert.equal(done.print.points.find((x) => x.id === send.id)!.done !== undefined, true);
    assert.equal((await s.get<{ prints: PrintLine[] }>('/prints')).prints[0]!.next!.day, iso(at(25)));
    await s.post(`/prints/${p.printId}/done`, { point: 'p99' }, 412);
    await s.post(`/prints/${p.printId}/done`, { point: '../x' }, 400);

    // the days, for any calendar
    const ics = await server.request('GET', `${s.base}/prints/${p.printId}/days`);
    assert.equal(ics.status, 200);
    assert.match(ics.bodyText, /^BEGIN:VCALENDAR\r\n[\s\S]*\r\nDTSTART;VALUE=DATE:\d{8}\r\n[\s\S]*\r\nEND:VCALENDAR\r\n$/);
    for (const l of ics.bodyText.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75, l);
    assert.equal(ics.bodyText.includes(iso(SEND).replace(/-/g, '')), false, 'what is done is in no calendar');

    // the conversation shows it again when it is opened later
    const card = (await s.get<{ messages: { card?: { kind: string; printId?: string } }[] }>(`/intelligence/conversations/${s.cnv()}`)).messages; // prettier-ignore
    assert.equal(card.some((m) => m.card?.kind === 'answer'), false); // prettier-ignore
    const done2 = await s.get<{ pieces: Record<string, number>; from: { name: string; count: number }[] }>(`/work-done`);
    assert.deepEqual(done2.from.filter((x) => /Letters/.test(x.name)), [{ name: 'Letters and contracts kept', count: 1 }]); // prettier-ignore

    // with everything ticked off it says so, and not that there was nothing to do
    let all = done;
    for (const x of mine.filter((y) => y.id !== send.id)) all = await s.post(`/prints/${p.printId}/done`, { point: x.id });
    assert.equal(all.print.sum, 'All that was yours in it is done');

    // the record of it holds no word of the letter
    const log = (await s.get<{ events: { event: string }[] }>('/audit/events?limit=200')).events.filter((e) =>
      e.event.startsWith('print.'),
    );
    assert.ok(new Set(log.map((e) => e.event)).size >= 4, JSON.stringify(log.map((e) => e.event)));
    assert.doesNotMatch(JSON.stringify(log), /Northgate|Whitfield|insurance|rent/i);
  }));

test('two versions: what was changed, the newer one kept in the place of the older, and found again when it is dropped weeks later', () =>
  withTeam(async (s) => {
    const [one, two] = [await s.up('coffee.txt', FIRST), await s.up('coffee v2.txt', NEXT)];
    const old = await s.ask('What do we have to do under this contract?', true, [one]);
    assert.equal(old.kind, 'print');
    await s.ask('keep it');
    const out = await s.ask('when can we get out of the coffee contract?', true);
    assert.deepEqual([out.kind, out.topic], ['print', 'out']);

    // dropped by itself, in a conversation of its own, without a word on the older one
    const a = await s.ask('', true, [two]);
    const g = a.print!.against!;
    assert.deepEqual([a.open, g.printId], ['changes', old.printId]);
    const swaps = g.changes.flatMap((x) => x.swaps.map((y) => [y.from, y.to, y.by]));
    assert.ok(
      swaps.some(([f, t, b]) => f === '40 kg' && t === '45 kg' && b === '5 kg more'),
      JSON.stringify(swaps),
    );
    assert.ok(
      swaps.some(([f, t, b]) => f === '30 days' && t === '14 days' && b === '16 days shorter'),
      JSON.stringify(swaps),
    );
    assert.ok(g.changes.some((x) => x.kind === 'new' && /take the machine back/.test(x.parts.map((y) => y.text).join(''))));
    assert.equal(g.changes.length, 4);
    assert.deepEqual(g.tiles.map((t) => t.topic).includes('out'), true, 'the last day to tell them is another one');
    // each side of a pair is a paragraph that is there
    for (const p of g.pairs) assert.ok((p.a === undefined || p.a < g.was.length) && (p.b === undefined || p.b < a.print!.blocks.length));

    await s.ask('keep it');
    const lines = (await s.get<{ prints: PrintLine[] }>('/prints')).prints;
    assert.deepEqual(lines.map((l) => l.printId), [a.printId], 'one of the two counts'); // prettier-ignore
    const now = await s.ask('how much coffee do we get each month from Beanstalk?', true);
    assert.match(now.said!, /45 kg/);
    // both at once, the newer one named so
    const both = await s.ask('What did they change?', true, [two, one]);
    assert.deepEqual([both.open, both.print!.against!.changes.length], ['changes', 4]);
    // the same file once more is no third paper
    assert.equal((await s.ask('', true, [two])).printId, a.printId);
  }));

test('put right in the conversation: when it began and who is who; and letters that only a person sends', () =>
  withTeam(async (s, server) => {
    const a = await s.ask(`What should we ask before signing this?\n\n${FIRST}`, true);
    assert.deepEqual([a.kind, a.open], ['print', 'asks'], JSON.stringify(a).slice(0, 200));
    const before = a.print!.flags.find((f) => f.kind === 'tell')!.day;
    const start = await s.ask(`it started on ${words(at(40))}`);
    assert.equal(start.open, 'days');
    assert.equal(start.print!.start!.day, iso(at(40)));
    assert.notEqual(start.print!.flags.find((f) => f.kind === 'tell')!.day, before, 'what hangs on it moved along');
    const turned = await s.ask('we are the supplier');
    assert.equal(turned.print!.us.called, 'Supplier');
    assert.ok(turned.print!.points.some((x) => x.who === 'us' && /45 kg|40 kg/.test(x.what)));
    await s.ask('no, we are the customer');

    // a question about the notice is no notice
    const q = await s.ask('ask them about the notice period');
    assert.equal(q.kind, 'draft');
    assert.doesNotMatch(q.draft!.text, /we give notice/);
    const own = await s.ask('ask them whether the price is fixed for a year');
    assert.match(own.draft!.text, /Could you tell us whether the price is fixed for a year\?/);
    const n = await s.ask('give them notice');
    assert.match(n.draft!.text, /we give notice to end the supply agreement/);
    assert.match(n.draft!.text, /It is to end on \d{1,2} \p{L}+ \d{4}\./u);
    // ticked questions, and what was changed
    const l = await s.post<{ draft: { text: string } }>(`/prints/${a.printId}/letter`, { kind: 'ask', asks: [a.print!.opens[0]!.id], changes: ['30 days became 14 days'] }, 201); // prettier-ignore
    assert.ok(l.draft.text.includes(a.print!.opens[0]!.ask) && l.draft.text.includes('30 days became 14 days'));
    await s.post(`/prints/${a.printId}/letter`, { kind: 'ask', asks: [] }, 412);
    await s.post(`/prints/${a.printId}/letter`, { kind: 'sue' }, 400);
    await s.post(`/prints/${a.printId}/turn`, { start: 'soon' }, 400);
    await s.post(`/prints/${a.printId}/turn`, {}, 400);
    await s.post('/prints', { text: 'x', documentId: 'y' }, 400);
    assert.equal((await server.request('GET', `${s.base}/prints/pp_none`)).status, 404);

    // it is over: it comes up no longer, and can be read
    await s.post(`/prints/${a.printId}/keep`, {});
    await s.post(`/prints/${a.printId}/end`, {});
    assert.deepEqual((await s.get<{ prints: PrintLine[] }>('/prints')).prints, []);
    assert.equal((await s.get<{ print: PrintShown }>(`/prints/${a.printId}`)).print.ended, true);
    assert.equal((await server.request('DELETE', `${s.base}/prints/${a.printId}`)).status, 200);
    assert.equal((await server.request('GET', `${s.base}/prints/${a.printId}`)).status, 404);
  }));

test('several are kept: asked by name, asked of all, and which one is meant is asked back', () =>
  withTeam(async (s) => {
    for (const [text, name] of [
      [FIRST, ''],
      [FIRST.replace(/Beanstalk Roasters/g, 'Clearview Windows').replace('roasted coffee', 'cleaning cloths'), ''],
    ] as const) {
      // prettier-ignore
      const r = await s.post<{ print: PrintShown }>('/prints', { text, timezone: 'UTC' }, 201);
      await s.post(`/prints/${r.print.printId}/keep`, {});
      if (name !== '') await s.post(`/prints/${r.print.printId}/name`, { name });
    }
    const all = await s.ask('which contracts renew by themselves?', true);
    assert.deepEqual([all.kind, all.lines!.length], ['prints', 2]);
    const one = await s.ask('when can we get out of the Clearview contract?', true);
    assert.deepEqual([one.kind, one.print!.them.name], ['print', 'Clearview Windows Ltd']);
    const cloth = await s.ask('how long does the cloths contract run?', true);
    assert.equal(cloth.print?.them.name, 'Clearview Windows Ltd', 'by a word that stands only inside');
    const which = await s.ask('when do we have to pay the invoices of the agreement?', true);
    assert.equal(which.kind, 'clarify', JSON.stringify(which).slice(0, 200));
    const back = await s.ask(which.choices![0]!, true);
    assert.equal(back.kind, 'print', 'the choice is a whole question');
  }));

test('a name that is to be left out is gone from every paper, and what was read still stands where it is said to stand', () =>
  world(async (x) => {
    const made = (await x.ok('POST', `${x.base}/prints`, { text: LETTER })).print as PrintShown;
    await x.ok('POST', `${x.base}/prints/${made.printId}/keep`, {});
    const subject = { names: ['Dana Whitfield'], emails: ['lettings@northgate.example'], phones: [] };
    const r = (await x.ok('POST', `${x.base}/data-requests`, { kind: 'erasure', subject, verification: 'by phone' })).request;
    const found = (await x.ok('POST', `${x.base}/data-requests/${r.requestId}/search`, {})).request as { findings: { area: string }[] };
    assert.deepEqual([...new Set(found.findings.map((f) => f.area))], ['print']);
    await x.ok('POST', `${x.base}/data-requests/${r.requestId}/erase`, { deleteSources: [] });
    const p = (await x.ok('GET', `${x.base}/prints/${made.printId}`)).print as PrintShown;
    assert.doesNotMatch(JSON.stringify(p), /Whitfield|lettings@/);
    assert.equal(p.points.length, made.points.length);
    for (const y of p.points) assert.equal(p.blocks[y.at.b]!.text.slice(y.at.from, y.at.to).replace(/\s+/g, ' ').trim(), y.quote);
  }));

test('a model points at sentences by their number; its words are thrown away, and it can point at nothing that is not there', () => {
  const answers = [
    JSON.stringify({ found: [{ line: 1, kind: 'do', who: 'us', what: 'Pay £9,999' }, { line: 7, kind: 'do', who: 'us' }, { line: 1, kind: 'not', who: 'them' }] }),
    'no JSON at all',
  ]; // prettier-ignore
  const provider = {
    capabilities: { json: true, streaming: false },
    complete: async () => ({ text: answers.shift() ?? '{}', modelUsed: 'llama', usage: { inputTokens: 1, outputTokens: 1 }, finishReason: 'stop' as const }),
  } as unknown as ModelProvider; // prettier-ignore
  return withTeam(
    async (s, server) => {
      const set = await server.request('PUT', `${s.base}/settings`, { model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null } }); // prettier-ignore
      assert.equal(set.status, 200, set.bodyText);
      const a = await s.ask(`What does this letter want from us?\n\n${LETTER}`, true);
      assert.equal(a.kind, 'print');
      const by = a.print!.points.filter((x) => x.byModel === true);
      assert.deepEqual(by.map((x) => [x.kind, x.quote]), [['do', 'The hallway key sticks a little in winter.']]); // prettier-ignore
      assert.doesNotMatch(JSON.stringify(a), /9,999/);
      assert.deepEqual(a.print!.left, []);
      // a model that answers anything else changes nothing
      const b = await s.ask(`What does this letter want from us?\n\n${LETTER.replace('sticks a little', 'sticks badly')}`, true);
      assert.deepEqual([b.kind, b.print!.left.length], ['print', 1]);
    },
    { chatProviderFactory: (x: string) => (x === 'ollama' ? provider : undefined) },
  );
});

test('an assistant asks what a paper says and hands one over; keeping it, notice and signing stay with a person', () =>
  world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => spoken(await client.callTool({ name, arguments: args }));
    assert.match(await call('our_papers'), /No letter or contract is kept/);
    const handed = await call('keep_paper', { text: FIRST, name: 'Coffee supply' });
    assert.match(handed, /Handed over: “Coffee supply”/);
    assert.match(await call('our_papers'), /No letter or contract is kept/, 'handed over is not kept');
    const [l] = (await x.ok('GET', `${x.base}/prints`)).prints as PrintLine[];
    assert.deepEqual([l!.kept, l!.handed, l!.name], [false, 'Claude', 'Coffee supply']);
    await x.ok('POST', `${x.base}/prints/${l!.printId}/keep`, {});
    assert.match(await call('our_papers'), /- Coffee supply: .*last day to say that you end it/i);
    const out = await call('our_papers', { question: 'when can we get out of the coffee contract?' });
    assert.match(out, /Coffee supply: Tell them by .*\nIts words: “It renews automatically/);
    assert.match(await call('our_papers', { question: 'who insures the machine?', paper: 'coffee' }), /insure it/);
    assert.match(
      await call('our_papers', { question: 'what about parking?', paper: 'coffee' }),
      /found nothing on that in “Coffee supply”/,
    );
    assert.match(await call('our_papers', { paper: 'the gym' }), /No paper kept here goes by that/);
  }));
