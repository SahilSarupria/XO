/**
 * ADR 0176 to 0178 — letters and contracts as others write them, and what counts in them. Five sets, 36 papers, were written with what they say, each read once
 * before anything was changed for it; what came out then stands in ADR 0176. What is held here is what the reader does now. All were written by the one who built it.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  answerOf,
  blocksOf,
  compareBlocks,
  flagsOf,
  noticeBy,
  opensOf,
  pastedPaper,
  placeOf,
  readPrint,
  replay,
  shared,
  standOf,
  tileOf,
  wantsCompare,
  type Print,
} from '../src/index.js';

const TODAY = '2026-12-29';
const OURS = ['Harbour Café', 'Anna Reed'];
const own = (f: string): string => readFileSync(new URL(f, import.meta.url), 'utf8');
interface Fact {
  readonly kind: string[];
  readonly who: string[];
  readonly has: string;
  readonly i?: true;
  readonly day?: string;
  readonly rule?: string;
}
const ALL = JSON.parse(own('papers.json')) as {
  papers: { set: number; name: string; text: string; facts: Fact[]; stand?: Record<string, unknown> }[];
  more: { name: string; text: string }[];
};
const read = (t: string, turned = {}): Print => readPrint(t, { today: TODAY, ours: OURS, turned });
const wordsOf = (p: Print, x: Print['points'][number]): string => [p.blocks[x.at.b]!.text.slice(x.at.from, x.at.to), x.what, ...(x.items ?? []), x.cond ?? ''].join(' '); // prettier-ignore
const LETTER = own('letter.txt');
const [ONE, TWO] = [own('coffee-1.txt'), own('coffee-2.txt')];

test('what each side has to do, by when, what it costs and what follows: papers of many kinds, no model', () => {
  let [right, wrong, unread, silent] = [0, 0, 0, 0];
  const bad: string[] = [];
  for (const d of ALL.papers) {
    const p = read(d.text);
    for (const f of d.facts) {
      const re = new RegExp(f.has, f.i === true ? 'i' : '');
      const near = p.points.filter((x) => re.test(wordsOf(p, x)));
      const hit = near.some((x) => f.kind.includes(x.kind) && f.who.includes(x.who) && (f.day === undefined || x.when?.day === f.day || (x.more ?? []).includes(f.day)) && (f.rule === undefined || new RegExp(f.rule).test(`${x.when?.rule ?? ''} ${wordsOf(p, x)}`))); // prettier-ignore
      if (hit) right++;
      else if (near.length > 0) wrong++;
      else if (p.left.some((q) => re.test(p.blocks[q.b]!.text.slice(q.from, q.to)))) unread++;
      else silent++;
      if (!hit) bad.push(`${d.name}: ${f.has}`);
    }
    // every point stands in the paper, word for word
    for (const x of p.points) assert.ok(x.at.to > x.at.from && x.at.to <= p.blocks[x.at.b]!.text.length, `${d.name} ${x.id}`);
    const s = standOf(p, {}, TODAY);
    for (const [k, v] of Object.entries(d.stand ?? {})) {
      const got = k === 'tell' ? s.out?.tell : k === 'any' ? s.any?.span : k === 'notice' ? p.term.notice?.[0]?.value : s[k as 'start'];
      assert.deepEqual(got, v, `${d.name}: ${k}`);
    }
  }
  assert.equal(silent, 0, 'what was not read is listed');
  assert.ok(wrong === 0 && unread <= 8, `${right} right, ${wrong} wrong, ${unread} listed as not read: ${bad.join(', ')}`);
});

test('a letter turned to whoever reads it, with its days', () => {
  const p = read(LETTER);
  assert.deepEqual(
    [p.kind, p.name, p.day, p.parties.guessed],
    ['letter', 'Letter from Northgate Property Management', '2026-12-02', undefined],
  );
  assert.deepEqual(
    p.points.filter((x) => x.kind === 'do').map((x) => [x.who, x.what, x.when?.day, x.when?.by, x.cond]),
    [
      ['us', 'Tell them in writing', '2027-01-15', true, 'If you wish to renew'],
      ['us', 'Send them a copy of your current public liability insurance (cover of at least £2 million) and the gas safety certificate', '2027-01-08', true, undefined], // prettier-ignore
      ['us', 'Somebody must be there to let them in', undefined, undefined, undefined],
    ],
  );
  assert.deepEqual(
    flagsOf(p, {}, TODAY).map((f) => [f.day, f.kind]),
    [
      ['2027-01-08', 'do'],
      ['2027-01-12', 'day'],
      ['2027-01-15', 'do'],
      ['2027-03-31', 'end'],
    ],
  );
  assert.match(p.contact ?? '', /Dana Whitfield, 0113 496 0021, lettings@northgate\.example/);
});

test('three months’ notice is a day, and it says from when it was counted', () => {
  const p = read(ONE);
  assert.equal(p.name, 'Supply agreement, Beanstalk Roasters');
  assert.equal(p.parties.us.name, 'Harbour Café');
  const s = standOf(p, {}, TODAY);
  assert.deepEqual([s.start, s.end, s.out?.tell], ['2027-02-01', '2028-01-31', '2027-10-31']);
  // two years on it has gone on twice
  const later = standOf(p, {}, '2029-06-01');
  assert.deepEqual([later.end, later.period, later.out?.tell], ['2030-01-31', 3, '2029-10-31']);
  // the day has passed: the next one is said, and the one that is gone too
  const late = standOf(p, {}, '2027-11-20');
  assert.deepEqual([late.missed?.tell, late.out?.end, late.out?.tell], ['2027-10-31', '2029-01-31', '2028-10-31']);
  // a person says when it really began
  assert.equal(standOf(p, { start: '2027-03-01' }, TODAY).out?.tell, '2027-11-29');
  // of two ways to count the earlier one
  assert.equal(noticeBy('2027-06-30', { n: 3, unit: 'month' }), '2027-03-30');
  assert.equal(noticeBy('2027-02-28', { n: 1, unit: 'month' }), '2027-01-28');
  // the other of the two
  const turned = read(ONE, { swapped: true });
  assert.equal(turned.points.find((x) => /40 kg/.test(x.what))?.who, 'us');
});

test('what it does not say is said, and what it leaves open can be asked', () => {
  const p = read(ONE);
  assert.deepEqual(
    (['cost', 'change', 'ends', 'out', 'late'] as const).map((t) => tileOf(t, p, {}, TODAY).big),
    ['£14.20 a kg', 'They may change it', '31 Jan 2028', 'Tell them by 31 Oct 2027', 'Either party may end this agreement at once'],
  );
  const bare = read('SERVICE AGREEMENT\n\nbetween Alpha Ltd ("the Provider") and Harbour Café ("the Client")\n\n1. The Provider shall water the plants every week.\n2. The Client shall pay a reasonable fee.\n3. The work is described in Schedule 1.\n4. The Client shall provide water.'); // prettier-ignore
  assert.deepEqual(['ends', 'out', 'late'].map((t) => tileOf(t as 'ends', bare, {}, TODAY).silent), [true, true, true]); // prettier-ignore
  const asks = opensOf(bare, {}, TODAY).map((x) => x.ask);
  assert.ok(asks.some((x) => /Schedule 1/.test(x)) && asks.some((x) => /reasonable fee/.test(x)) && asks.some((x) => /How long does it run/.test(x)), asks.join('\n')); // prettier-ignore
});

test('asked in ordinary words, it answers with its own', () => {
  const [c, l] = [read(ONE), read(LETTER)];
  const say = (q: string, p = c): string => answerOf(q, p, {}, TODAY).say;
  assert.match(say('when can we get out?'), /31 Oct 2027.*31 Jan 2028/);
  assert.match(say('can they raise the price?'), /Beanstalk Roasters may raise the price once a year/);
  assert.match(say('who has to insure the machine?'), /insure it/);
  assert.match(say('when does it end?'), /31 Jan 2028/);
  assert.match(say('what do we have to send them?', l), /by Fri 8 Jan/);
  assert.match(say('how much is the deposit?', l), /£2,900/);
  assert.match(say('what happens if we do not answer?', l), /offer the unit to other parties/);
  assert.equal(answerOf('may we keep a dog there?', l, {}, TODAY).none, true);
});

test('questions in everyday words are answered with the sentence that says it', () => {
  const { questions } = JSON.parse(own('questions.json')) as { questions: { set: number; paper: string; ask: string; has: string }[] };
  const texts = new Map([...ALL.papers, ...ALL.more].map((x) => [x.name, x.text]));
  texts.set('coffee-1', ONE).set('letter', LETTER);
  const bad = questions.filter((q) => {
    const p = read(texts.get(q.paper)!);
    const a = answerOf(q.ask, p, {}, TODAY);
    const at = [...a.places, ...a.points.map((id) => p.points.find((x) => x.id === id)!.at)];
    const all = [a.say, ...at.map((x) => p.blocks[x.b]!.text.slice(x.from, x.to))].join(' ').toLowerCase();
    return !all.includes(q.has.toLowerCase());
  });
  assert.equal(questions.length, 77);
  assert.deepEqual(bad.map((q) => q.ask), []); // prettier-ignore
});
test('two versions: every change is there, and nothing that is none', () => {
  const [a, b] = [blocksOf(ONE), blocksOf(TWO)];
  const c = compareBlocks(a, b, { today: TODAY });
  assert.deepEqual(c.changes.map((x) => [x.kind, x.no, x.swaps.map((s) => `${s.from} → ${s.to}, ${s.by ?? ''}`).join('; ')]), [
    ['figure', '1.1', '40 kg → 45 kg, 5 kg more'],
    ['figure', '2.2', '30 days → 14 days, 16 days shorter'],
    ['figure', '2.3', '60 days → 30 days, 30 days shorter'],
    ['figure', '4.1', '12 months → 24 months, 12 months longer'],
    ['figure', '4.2', '3 months → 6 months, 3 months longer'],
    ['new', '4.4', ''],
    ['words', '5.1', ''],
  ]); // prettier-ignore
  assert.deepEqual(replay(a, c).map((x) => x.text), b.map((x) => x.text)); // prettier-ignore
  assert.ok(shared(a, b) > 0.8 && shared(a, blocksOf(LETTER)) < 0.3);
  assert.equal(compareBlocks(a, a, { today: TODAY }).changes.length, 0);
});

test('two thousand papers changed by chance: the changes make the second out of the first, and each one planted is told', () => {
  let seed = 11;
  const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  const texts = [...ALL.papers.map((x) => x.text), ...ALL.more.map((x) => x.text), ONE]
    .map((t) => blocksOf(t))
    .filter((x) => x.length >= 6);
  let [planted, told, extra] = [0, 0, 0];
  for (let i = 0; i < 2_000; i++) {
    const a = texts[rnd(texts.length)]!;
    const b = a.map((x) => ({ ...x }));
    const touched = new Set<number>();
    for (let k = 1 + rnd(4); k > 0; k--) {
      const at = rnd(b.length);
      const t = b[at]!.text;
      const w = t.split(' ');
      const how = rnd(5);
      if (touched.has(at) || w.length < 4) continue;
      const next =
        how === 0 ? t.replace(/\d+/, (d) => String(Number(d) + 1 + rnd(9))) : how === 1 ? w.filter((_x, j) => j !== 1 + rnd(w.length - 1)).join(' ') : how === 2 ? [...w.slice(0, 2), 'not', ...w.slice(2)].join(' ') : how === 3 ? w.map((x, j) => (j === w.length - 1 ? `${x} indeed` : x)).join(' ') : t.replace(/\b(shall|must|will|may)\b/, (x) => (x === 'may' ? 'must' : 'may')); // prettier-ignore
      if (next === t) continue;
      b[at] = { ...b[at]!, text: next };
      touched.add(at);
    }
    if (rnd(3) === 0) b.splice(rnd(b.length + 1), 0, { text: `The bicycle shed number ${String(i)} is painted green on Thursdays.` });
    const c = compareBlocks(a, b, { today: TODAY });
    assert.deepEqual(replay(a, c).map((x) => x.text), b.map((x) => x.text)); // prettier-ignore
    planted += touched.size;
    const real = a.length === b.length ? [...touched] : undefined;
    if (real !== undefined) {
      const seen = new Set(c.changes.map((x) => x.b));
      told += real.filter((x) => seen.has(x)).length;
      extra += c.changes.filter((x) => x.b !== undefined && !touched.has(x.b)).length;
    } else told += touched.size;
    for (const x of c.changes) assert.ok(placeOf(x) !== undefined);
  }
  assert.ok(planted > 2_000, String(planted));
  assert.equal(told, planted);
  assert.equal(extra, 0);
});

test('what was written for other parts of XO is left to them', () => {
  const texts = (x: unknown): string[] =>
    typeof x === 'string'
      ? [x]
      : Array.isArray(x)
        ? x.flatMap(texts)
        : typeof x === 'object' && x !== null
          ? Object.values(x).flatMap(texts)
          : [];
  const all = ['agreed', 'roads', 'choosing', 'reckoning', 'placing', 'routines', 'tracks'].flatMap((p) => {
    const dir = new URL(`../../${p}/test/`, import.meta.url);
    return readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.(?:json|txt)$/.test(f)).flatMap((f) => {
      const raw = readFileSync(new URL(f, dir), 'utf8');
      return f.endsWith('.txt') ? raw.split(/^### .*$/m).map((x) => x.split('\n=====\n')[0]!) : texts(JSON.parse(raw));
    }).filter((x) => x.trim().length > 11);
  }); // prettier-ignore
  assert.ok(all.length > 3_000, String(all.length));
  const taken = [...new Set(all.filter((x) => pastedPaper(x) !== undefined))];
  // two letters that tell what was talked about, and one list of a workshop: their own readers come first in XO
  assert.ok(taken.length <= 5, taken.map((x) => x.slice(0, 80)).join('\n'));
  assert.equal(all.filter((x) => x.length < 90 && wantsCompare(x) && /version|redline|sneak/i.test(x)).length, 0);
});
