import { strict as assert } from 'node:assert';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { decideByRules, questionId, stepId, type JudgmentStep, type LearnedRule } from '@xo/judgments';
import {
  BROWSER_DECIDE,
  BROWSER_SEAL,
  checkSeal,
  keyIdOf,
  makeProof,
  proofPage,
  seal,
  sealedIn,
  since,
  takeoutPage,
  type ProofEntry,
  type SealingKey,
  type TakenStep,
} from '../src/index.js';

function newKey(): SealingKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return {
    keyId: keyIdOf(createPublicKey(pem).export({ type: 'spki', format: 'der' })),
    publicKeyPem: pem,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}
const key = newKey();
const e = (at: string, voice: ProofEntry['voice'], kind: ProofEntry['kind'], document?: string): ProofEntry => ({
  at,
  voice,
  kind,
  words: `${kind} </script><script>alert(1)</script>`,
  ...(document !== undefined ? { document } : {}),
});
const line = (entries: ProofEntry[], outstanding = 100) => ({ party: 'Kettle & Co', reference: 'K-1', amount: 100, outstanding, entries });
const proof = (lines: ReturnType<typeof line>[]) =>
  makeProof({
    proofId: 'pf_1',
    from: 'Northside',
    madeFor: 'A bank',
    currency: 'INR',
    asOf: '2026-12-26',
    madeAt: '2026-12-26T10:00:00.000Z',
    leftOut: 2,
    lines,
  });

/** The page's own functions, run as a browser runs them. */
const inBrowser = (body: string, file: unknown) =>
  new Function('document', `${BROWSER_SEAL}${BROWSER_DECIDE}${body}`)({
    getElementById: () => ({ textContent: JSON.stringify(file) }),
  }) as Promise<unknown>;

test('a changed character, a swapped key and a borrowed key name all break the seal, here and in a browser', async () => {
  const good = seal(proof([line([e('2026-12-01', 'document', 'recorded', 'ab')])]), key);
  assert.deepEqual(checkSeal(good), { ok: true, keyId: key.keyId });
  assert.equal(await inBrowser('return checkSeal(file)', good), 'whole');
  const more = structuredClone(good) as { body: { lines: { outstanding: number }[] } } & typeof good;
  more.body.lines[0]!.outstanding = 1000;
  const other = newKey();
  const forged = seal(more.body, other);
  const cases = [
    more,
    { ...good, seal: { ...good.seal, value: forged.seal.value } },
    { ...forged, seal: { ...forged.seal, keyId: good.seal.keyId } },
    { ...more, seal: { ...good.seal, digest: forged.seal.digest } },
  ];
  for (const x of cases) {
    assert.equal(checkSeal(x).ok, false);
    assert.equal(await inBrowser('return checkSeal(file)', x), 'changed');
  }
  // a file somebody else sealed is whole, and says whose key it is: that is why a reader is sent to XO's own address
  assert.deepEqual(checkSeal(forged), { ok: true, keyId: other.keyId });
  assert.deepEqual(
    [checkSeal(null), checkSeal({ body: 1 })].map((x) => x.ok),
    [false, false],
  );
});

test('what they said last is where a line stands; a document outranks our word and nothing we record is theirs', () => {
  const at = (...entries: ProofEntry[]) => proof([line(entries)]).lines[0]!.standing;
  assert.equal(at(e('2026-12-01', 'here', 'recorded')), 'our_word');
  assert.equal(at(e('2026-12-01', 'here', 'recorded', 'ab')), 'on_paper');
  assert.equal(at(e('2026-12-01', 'here', 'promised')), 'our_word', 'a promise we wrote down is our word for it');
  assert.equal(at(e('2026-12-01', 'them', 'promised')), 'they_promised');
  assert.equal(at(e('2026-12-01', 'them', 'agreed'), e('2026-12-05', 'them', 'promised')), 'they_agree');
  assert.equal(at(e('2026-12-09', 'them', 'disputed'), e('2026-12-01', 'them', 'agreed')), 'in_dispute', 'in the order it happened');
  assert.equal(at(e('2026-12-01', 'them', 'disputed'), e('2026-12-09', 'them', 'agreed')), 'they_agree');
  const p = proof([line([e('2026-12-01', 'them', 'agreed')], 70.1), line([e('2026-12-01', 'here', 'recorded')], 0.2)]);
  assert.deepEqual([p.total, p.inTheirWords], [70.3, 70.1]);
});

test('what happened to a line since is said plainly', () => {
  const then = { outstanding: 100, standing: 'they_agree' as const };
  const now = (outstanding: number, standing: 'they_agree' | 'in_dispute' = 'they_agree', closed = false) =>
    since(then, { outstanding, standing, closed });
  assert.deepEqual(
    [now(100), now(0), now(40), now(100, 'in_dispute'), now(100, 'they_agree', true), since(then, undefined), now(120)],
    ['stands', 'paid', 'part_paid', 'disputed', 'gone', 'gone', 'changed'],
  );
});

test('the page carries the data so that nothing in it can run, loads nothing, and gives the data back', () => {
  const sealed = seal(proof([line([e('2026-12-01', 'them', 'agreed')])]), key);
  const html = proofPage(sealed, { link: 'https://xo.example/proofs/x', check: 'https://xo.example/proofs/check' });
  assert.equal(html.match(/<script/g)!.length, 2, 'the data and the page’s own script');
  assert.ok(!html.includes('alert(1)</script>'));
  assert.match(html, /default-src 'none'; script-src 'sha256-/);
  assert.doesNotMatch(html, /(src|href)="http/);
  assert.deepEqual(sealedIn(html), sealed);
  assert.equal(checkSeal(sealedIn(html)).ok, true);
  assert.equal(sealedIn('not one'), undefined);
});

const shape: JudgmentStep = { task: 'classify', instruction: 'Which  team?', into: ['Team'], labels: ['billing', 'support'] };
const id = stepId(shape);
const rules: LearnedRule[] = [
  { id: 'r1', step: id, when: { column: 'Type', op: 'is', value: 'refund' }, column: 'Team', then: 'support' },
  { id: 'r2', step: id, when: { column: 'Note', op: 'says', value: 'damaged' }, column: 'Team', then: 'support' },
  { id: 'r3', step: id, when: { column: 'Note', op: 'says', value: 'rent' }, column: 'Team', then: 'billing' },
  { id: 'r4', step: id, when: { column: '(document)', op: 'says', value: 'overdue' }, column: 'Team', then: 'billing' },
];

test('the file answers a question exactly as XO would, or says nobody has settled it', async () => {
  const asked = [
    { fields: { Type: ' Key\u00a0 lost ', Note: '' } },
    { fields: { Note: 'x', Type: 'Key lost' } },
    { fields: { Type: 'REFUND' } },
    { fields: { Type: 'Order', Note: 'It came DAMAGED, twice' } },
    { fields: { Type: 'Order', Note: 'damaged and rent unpaid' } },
    { fields: { Type: 'Order', Note: 'about their order' } },
    { fields: { Type: 'Cafe\u0301' }, text: 'This is  overdue.\n' },
    { fields: {}, text: '   ' },
  ];
  const step: TakenStep = {
    id,
    instruction: shape.instruction,
    into: shape.into,
    columns: ['Type', 'Note'],
    readsDocument: true,
    answers: { [questionId(id, { fields: { Type: 'Key lost' } })]: { Team: 'support' } },
    rules: rules.map((r) => ({ when: r.when, column: r.column, then: r.then, words: r.id })),
  };
  const page = (await inBrowser(
    `return Promise.all(file.asked.map(async a=>[await questionId(file.step.id,a.fields,a.text),(await decide(file.step,a.fields,a.text))?.answer??null]))`,
    { asked, step },
  )) as [string, unknown][];
  assert.deepEqual(
    page,
    asked.map((q) => [questionId(id, q), step.answers[questionId(id, q)] ?? decideByRules(rules, shape.into, q)?.answer ?? null]),
  );
  assert.deepEqual(
    page.map(([, a]) => (a as { Team?: string } | null)?.Team ?? null),
    ['support', null, 'support', 'support', null, null, 'billing', null],
  );
});

test('a list goes in and comes out as the same list, and no cell of it runs in a spreadsheet', async () => {
  const text = '\uFEFFType,Note\r\n"a, ""b""\nc",=1+1\n-5,-cmd\n\n';
  const rows = (await inBrowser('return parseCsv(file)', text)) as string[][];
  assert.deepEqual(rows, [
    ['Type', 'Note'],
    ['a, "b"\nc', '=1+1'],
    ['-5', '-cmd'],
  ]);
  assert.equal(await inBrowser('return toCsv(file)', rows), 'Type,Note\r\n"a, ""b""\nc",\'=1+1\r\n-5,\'-cmd\r\n');
  const page = takeoutPage(
    seal(
      { format: 'xo.takeout.v1' as const, from: 'Northside', madeAt: '2026-12-26T10:00:00.000Z', steps: [], tables: [], records: {} },
      key,
    ),
  );
  assert.equal(checkSeal(sealedIn(page)).ok, true);
});
