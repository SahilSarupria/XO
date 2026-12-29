/**
 * ADR 0180, 0181 — piles of comments as people write them. Fifteen sets were written with what each comment says, each read once before anything was changed for it; what
 * came out then stands in ADR 0180. What is held here is what the reader does now. All were written by the one who built it.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  add,
  answerVoices,
  aroundDay,
  byChance,
  dayFrom,
  did,
  EMPTY_BOOK,
  join,
  kept,
  lastTwo,
  markFrom,
  pastedPile,
  put,
  readVoices,
  rename,
  shiftOf,
  surelyPile,
  tallies,
  teach,
  voicesFromTable,
  wantsVoices,
  type Book,
  type Read,
  type Voice,
} from '../src/index.js';

const TODAY = '2026-12-29';
type Tone = 'good' | 'bad' | 'wish' | 'plain';
interface Told {
  readonly tag: string;
  readonly tone: Tone;
}
const dir = new URL('./sets/', import.meta.url);
/** text | what it says; or day | stars | text | what it says. */
function setOf(f: string): { voices: Voice[]; told: Told[][] } {
  const rows = readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#')).map((l) => l.split(' | ')); // prettier-ignore
  const TONE: Record<string, Tone> = { '+': 'good', '-': 'bad', '?': 'wish', '=': 'plain' };
  return {
    voices: rows.map((r, i) => ({ id: `v${i + 1}`, text: r.length === 4 ? r[2]! : r[0]!, ...(r.length === 4 ? { day: r[0]!, mark: { value: Number(r[1]), of: 5 } } : {}) })),
    told: rows.map((r) => r.at(-1)!.trim().split(/\s+/).filter((x) => x !== '-').map((x) => ({ tag: x.slice(0, -1), tone: TONE[x.at(-1)!]! }))),
  }; // prettier-ignore
}
const near = (a: string, b: string): boolean => a === b || (['bad', 'wish', 'ask'].includes(a) && ['bad', 'wish', 'ask'].includes(b));
/** Of what at least two of a set speak of: how much stands together, and is meant the way it was. */
function score(f: string): { things: number; right: number; tone: number; other: number; none: number } {
  const { voices, told } = setOf(f);
  const r = readVoices(voices);
  const who = (g: string): Set<string> => new Set(r.said.filter((s) => s.group === g).map((s) => s.voice));
  const flat = told.flat();
  const tags = [...new Set(flat.map((t) => t.tag))].filter((t) => flat.filter((x) => x.tag === t).length >= 2);
  const pairs = tags.flatMap((t) => { const vs = voices.filter((_v, i) => told[i]!.some((x) => x.tag === t)).map((v) => v.id); return r.groups.map((g) => { const m = who(g.id); const both = vs.filter((x) => m.has(x)).length; return { t, g: g.id, j: both / (vs.length + m.size - both), both }; }); }).filter((p) => p.both > 0).sort((a, b) => b.j - a.j); // prettier-ignore
  const of = new Map<string, string>();
  for (const p of pairs) if (!of.has(p.t) && ![...of.values()].includes(p.g)) of.set(p.t, p.g);
  const n = { things: 0, right: 0, tone: 0, other: 0, none: 0 };
  told.forEach((l, i) =>
    l.filter((x) => tags.includes(x.tag)).forEach((x) => {
      n.things += 1;
      const mine = r.said.filter((s) => s.voice === voices[i]!.id);
      const s = mine.find((y) => y.group !== undefined && y.group === of.get(x.tag));
      if (s !== undefined) n[near(s.tone, x.tone) ? 'right' : 'tone'] += 1;
      else n[mine.some((y) => y.group !== undefined) ? 'other' : 'none'] += 1;
    }),
  ); // prettier-ignore
  return n;
}
const texts = (f: string): string[] => setOf(f).voices.map((v) => v.text);
const pile = (l: readonly string[], more: Partial<Voice> = {}): Voice[] => l.map((text, i) => ({ id: `v${i + 1}`, text, ...more }));
const names = (r: Read): string[] => r.groups.map((g) => g.name);
const whereIs = (r: Read, v: string): (string | undefined)[] => r.said.filter((s) => s.voice === v).map((s) => r.groups.find((g) => g.id === s.group)?.name); // prettier-ignore

test('fifteen piles of comments: what several speak of stands together', () => {
  const all = { things: 0, right: 0, tone: 0, other: 0, none: 0 };
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.txt')).sort()) { const s = score(f); for (const k of Object.keys(all) as (keyof typeof all)[]) all[k] += s[k]; } // prettier-ignore
  assert.equal(all.things, 404);
  assert.ok(all.right >= 270, `right ${all.right}`);
  assert.ok(all.tone <= 24, `meant otherwise ${all.tone}`);
  assert.ok(all.other <= 64, `with others ${all.other}`);
});
test('every stretch is where the words stand, and nobody is lost', () => {
  for (const f of readdirSync(dir)) {
    const { voices } = setOf(f);
    const r = readVoices(voices);
    for (const v of voices) {
      const mine = r.said.filter((s) => s.voice === v.id);
      assert.ok(mine.length > 0, v.text);
      for (const s of mine) {
        assert.ok(s.from >= 0 && s.to <= v.text.length && s.from < s.to);
        if (s.lit !== undefined) assert.ok(s.lit.from >= s.from && s.lit.to <= s.to, v.text);
      }
    }
  }
});
test('one comment praises one thing and complains about another', () => {
  const r = readVoices(pile(['Lovely cakes but we waited 40 minutes.', 'The cakes are a dream.', 'Waited forever for the bill.']));
  assert.deepEqual(r.said.filter((s) => s.voice === 'v1').map((s) => s.tone), ['good', 'bad']); // prettier-ignore
  assert.ok(names(r).includes('Waiting'));
});
test('read again, it comes out the same; and what comes later moves nobody', () => {
  const files = readdirSync(dir).sort();
  let n = 0;
  for (const [i, f] of files.entries()) {
    const a = texts(f).map((text, k) => ({ id: `a${k}`, text, gen: 0 }));
    const r = readVoices(a);
    const book = kept(r, EMPTY_BOOK);
    assert.deepEqual(readVoices(a, book).said.map((s) => [s.id, s.group, s.tone]), r.said.map((s) => [s.id, s.group, s.tone])); // prettier-ignore
    const b = texts(files[(i + 1) % files.length]!).map((text, k) => ({ id: `b${k}`, text, gen: 1 }));
    const by = new Map(readVoices([...a, ...b], book).said.map((s) => [s.id, s]));
    for (const s of r.said) {
      n += 1;
      if (s.group !== undefined) assert.equal(by.get(s.id)?.group, s.group, `${f}: ${s.id}`);
      assert.equal(by.get(s.id)?.tone, s.tone);
    }
  }
  assert.ok(n > 500);
});
test('no group is made of the name of a person', () => {
  const r = readVoices(
    pile(['Mia is an artist.', 'We love Mia!', 'Ask for Mia, she is kind.', 'The colour is great.', 'Colour came out too dark.']),
  );
  assert.ok(!names(r).some((n) => /mia/i.test(n)), names(r).join(', '));
});
test('what must not wait is found among the others', () => {
  const kind = (t: string): string | undefined => readVoices(pile([t])).said.find((s) => s.serious !== undefined)?.serious;
  for (const t of ['My daughter had an allergic reaction.', 'I got an electric shock when I changed the bulb.', 'Front wheel came loose. I could have been killed.', 'He came home with a bruise and no one could say why.', 'They forgot to give him his inhaler.', 'My scalp was burning for two days.']) assert.equal(kind(t), 'hurt', t); // prettier-ignore
  for (const t of ['Someone took my bag while I was in the toilet.', 'A guard touched me.', 'The older kids push the small ones around.']) assert.equal(kind(t), 'wronged', t); // prettier-ignore
  assert.equal(kind('We are thinking of switching to another provider.'), 'leaving');
  for (const t of ['Nobody was hurt, thank god.', 'The first aid course was great.', 'Killer cakes!', 'Lost my heart to this place.']) assert.notEqual(kind(t), 'wronged', t); // prettier-ignore
  assert.equal(kind('Lovely cakes and a warm welcome.'), undefined);
});
test('a person puts it right, and the next ones follow', () => {
  const l = ['The lane was full.', 'Too many people in one lane.', 'Showers are cold.', 'Cold showers again.', 'Towels please.'];
  const v = pile(l);
  let b: Book = kept(readVoices(v), EMPTY_BOOK);
  const id = (n: RegExp): string => readVoices(v, b).groups.find((g) => n.test(g.name))!.id;
  b = rename(b, id(/lane/i), 'Crowded lanes');
  assert.equal(whereIs(readVoices(v, b), 'v1')[0], 'Crowded lanes');
  assert.throws(() => rename(b, id(/lanes/i), readVoices(v, b).groups.find((g) => !/lanes/.test(g.name))!.name), /same_name/);
  b = put(b, 'Towels please.', id(/lanes/i));
  assert.equal(whereIs(readVoices([...v, ...pile(['Towels please.']).map((x) => ({ ...x, id: 'n1' }))], b), 'n1')[0], 'Crowded lanes');
  b = add(b, 'Towels', [], 'o:1');
  b = teach(b, 'o:1', ['hooks']);
  const next = [...v, { id: 'n2', text: 'There are no hooks anywhere.' }];
  assert.equal(whereIs(readVoices(next, b), 'n2')[0], 'Towels');
});
test('two groups become one, under the name somebody gave or that of the larger', () => {
  const v = pile(['Great coffee.', 'Coffee was cold.', 'Best coffee in town.', 'The soup was salty.', 'Soup was lovely.']);
  const g = (id: string, name: string, size: number, own?: true) => ({
    id,
    name,
    words: [name.toLowerCase().replace(/e$/, '')],
    size,
    ...(own ? { own } : {}),
  });
  const b: Book = { groups: [g('w:soup', 'Soup', 2), g('w:coffee', 'Coffee', 3)], put: [] };
  const j = join(b, 'w:soup', 'w:coffee');
  assert.deepEqual(j.groups.map((x) => x.name), ['Coffee']); // prettier-ignore
  assert.equal(
    new Set(
      readVoices(v, j)
        .said.filter((s) => s.group === 'w:soup')
        .map((s) => s.voice),
    ).size,
    5,
  );
  assert.equal(join({ groups: [g('w:soup', 'Bowls', 2, true), g('w:coffee', 'Coffee', 3)], put: [] }, 'w:soup', 'w:coffee').groups[0]!.name, 'Bowls'); // prettier-ignore
});
test('a difference that chance could make is called one', () => {
  assert.ok(byChance(3, 5, 15, 22) > 0.5);
  assert.ok(Math.abs(byChance(1, 10, 8, 10) - 0.0055) < 0.0002);
  assert.equal(shiftOf({ people: 15, of: 22 }, { people: 3, of: 5 }).moved, 'unsure');
  assert.equal(shiftOf({ people: 20, of: 40 }, { people: 5, of: 40 }).moved, 'fewer');
  assert.equal(shiftOf({ people: 2, of: 40 }, { people: 12, of: 40 }).moved, 'more');
  assert.equal(shiftOf({ people: 10, of: 50 }, { people: 11, of: 50 }).moved, 'same');
  const day = (d: string, n: number): Voice[] => Array.from({ length: n }, (_x, i) => ({ id: `${d}-${i}`, text: 'Queue again.', day: d }));
  // three of December say nothing beside a full October and November
  assert.deepEqual(lastTwo([...day('2026-10-03', 9), ...day('2026-11-03', 8), ...day('2026-12-03', 3)])?.names.map((n) => n.key), ['2026-10', '2026-11']); // prettier-ignore
});
test('something done about it: before and after', () => {
  const q = (n: number, d: string, bad: number): Voice[] => Array.from({ length: n }, (_x, i) => ({ id: `${d}${i}`, day: d, text: i < bad ? 'The queue was endless.' : 'Lovely cakes.' })); // prettier-ignore
  const v = [...q(20, '2026-10-10', 12), ...q(20, '2026-11-20', 2)];
  let b = kept(readVoices(v), EMPTY_BOOK);
  const wait = b.groups.find((g) => g.name === 'Waiting')!.id;
  b = did(b, wait, '2026-11-01', 'a second till');
  assert.deepEqual(aroundDay(readVoices(v, b), v, wait, '2026-11-01'), { before: { people: 12, of: 20 }, now: { people: 2, of: 20 }, moved: 'fewer' }); // prettier-ignore
  const a = answerVoices('has the wait got better?', { read: readVoices(v, b), voices: v, today: TODAY });
  assert.match(a.say, /^Yes, better\. Not happy with waiting: 2 of 20 since 1 November, 12 of 20 before\.$/);
});
test('questions, answered with how many of how many', () => {
  const ask = (f: string, q: string) => { const { voices } = setOf(f); return answerVoices(q, { read: readVoices(voices), voices, today: TODAY }); }; // prettier-ignore
  const say = (f: string, q: string, re: RegExp): void => assert.match(ask(f, q).say, re, q);
  say('k.txt', "what's our average?", /^3\.4 of 5 on average, from 25/);
  say('k.txt', 'anything dangerous?', /^One is to be read first\.$/);
  say('k.txt', 'are they happy with the loan bikes?', /^1 of 25 praises loan bikes\.$/);
  say('k.txt', 'what do the one star reviews say?', /^With one star: most speak of /);
  assert.equal(ask('k.txt', 'show me the worst one').said.length, 3);
  say('k.txt', 'did anyone mention the coffee?', /^1 of 25 speaks of coffee/);
  say('l.txt', 'how many want English?', /^2 of 30 speak of English: 1 complains and 1 wishes for something\.$/);
  say('l.txt', 'do people find us?', /^2 of 30 speak of finding the way: 2 complain\.$/);
  say('m.txt', 'are they happy with the food?', /^Nobody does\. \d of 30 speak of food and drink/);
  say('m.txt', 'was any child hurt?', /^3 are to be read first\.$/);
  say('j.txt', 'what do parents say?', /^XO cannot tell who of them are parents\. Most speak of/);
  say('k.txt', 'how many speak of parking?', /^XO found nobody who speaks of parking\.$/);
  say('m.txt', 'what are parents worried about?', /^Most complain about: /);
  // each answer stands on things that were said
  for (const q of ['who had to wait?', 'how many complain about the price?', 'what about the phone?']) {
    const a = ask('k.txt', q);
    const r = readVoices(setOf('k.txt').voices);
    assert.ok(a.said.length > 0 && a.said.every((id) => r.said.some((s) => s.id === id)), q);
  }
});
test('piles in the shapes they come in', () => {
  const g = pastedPile('What do our guests say?\nLovely cakes ★★★★☆ 12/10/2026\nToo loud for us ★★☆☆☆ 13/10/2026\nGreat staff ★★★★★ 14/10/2026\nBest buns in town ★★★★★ 15/10/2026\nWaited 20 minutes ★★☆☆☆ 16/10/2026', TODAY); // prettier-ignore
  assert.equal(g?.ask, 'What do our guests say?');
  assert.deepEqual(g?.voices.map((v) => [v.text, v.mark?.value]), [['Lovely cakes', 4], ['Too loud for us', 2], ['Great staff', 5], ['Best buns in town', 5], ['Waited 20 minutes', 2]]); // prettier-ignore
  assert.equal(pastedPile('Dear Anna,\nthank you for your order.\nWe send it on Friday.\nKind regards\nTom', TODAY)?.sure ?? false, false);
  const sheet = pastedPile(`What do they complain about?\nWhen\tStars\tWhat they wrote\n${['2026-10-02\t5\tMia is an artist.', '2026-10-04\t2\tCame out too dark.', '2026-10-07\t1\tThe queue was endless.', '2026-10-09\t4\tLovely head massage.'].join('\n')}`, TODAY); // prettier-ignore
  assert.deepEqual(sheet?.voices.map((v) => [v.day, v.mark?.value, v.text])[2], ['2026-10-07', 1, 'The queue was endless.']);
  assert.deepEqual(
    [markFrom('4/5'), markFrom('4,5 of 5'), markFrom('3 stars')].map((m) => m?.value),
    [4, 4.5, 3],
  );
  assert.equal(dayFrom('3 Nov', TODAY), '2026-11-03');
  const rows = [['2026-11-02', 'The queue was long and nobody opened a till', 'North'], ['2026-11-03', 'Friendly people, good soup and a warm place', 'South'], ['2026-11-04', 'I would like to see more vegan food here', 'North']]; // prettier-ignore
  const t = voicesFromTable(['Date', 'Comment', 'Branch'], rows, TODAY);
  assert.equal(t?.voices.length, 3);
  assert.deepEqual(t?.voices[0]?.rest, { Branch: 'North' });
});
test('asked for in many words, and not where something else is meant', () => {
  for (const q of ['what do people complain about?', 'summarise these reviews', 'what are the main themes in the feedback?', 'how many mention the parking?', 'group these comments by topic', 'anything urgent in there?']) assert.ok(wantsVoices(q), q); // prettier-ignore
  for (const q of ['write a reply to Tom', 'what were our sales last month?', 'plan the summer party', 'remind me to call Anna', 'how much do we owe?']) assert.ok(!wantsVoices(q), q); // prettier-ignore
  assert.equal(surelyPile(pile(['Order 12', 'Order 13', 'Order 14'])), false);
});
test('five thousand comments are read in a few seconds, and each person is counted once', () => {
  const base = readdirSync(dir).flatMap(texts);
  const v = Array.from({ length: 5000 }, (_x, i) => ({
    id: `v${i}`,
    text: `${base[i % base.length]!}${i % 7 === 0 ? ' Again and again.' : ''}`,
  }));
  const t = Date.now();
  const r = readVoices(v);
  assert.ok(Date.now() - t < 8000);
  assert.ok(tallies(r, v).every((x) => x.people <= 5000));
  const one = readVoices(pile(['The queue! The queue! And again the queue.', 'Queue.']));
  assert.equal(tallies(one, pile(['', ''])).find((x) => x.group === 'u:wait')?.people, 2);
});
