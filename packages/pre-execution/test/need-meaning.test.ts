/**
 * G-2b — the meaning tier of need matching: measured on the labelled set (packages/evaluation/sets/need-matching.json; not blind,
 * see its provenance), and its checks under models that misbehave. Live precision and recall with a real model are wave T
 * (`xo need-matching --mode meaning`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkNeedReply, matchNeeds, scoreNeedMatching, type NeedMatchingSet, type NeedModel } from '../src/index.js';

const SET = JSON.parse(readFileSync(new URL('../../evaluation/sets/need-matching.json', import.meta.url), 'utf8')) as NeedMatchingSet;

test('G-2b: the free tiers on the labelled set: what they match is right, and the loosely named needs are left as gaps', async () => {
  const rows = await scoreNeedMatching(SET);
  console.log(
    `G-2b need matching, free tiers (name + words):\n${rows
      .map(
        (r) =>
          `  ${r.domain}: precision ${r.freeTiers.precision}, recall ${r.freeTiers.recall} (${r.freeTiers.correct}/${r.freeTiers.labelled}; spurious ${r.freeTiers.spurious})`,
      )
      .join('\n')}`,
  );
  for (const r of rows) {
    assert.equal(r.freeTiers.wrong + r.freeTiers.spurious, 0, `${r.domain}: the free tiers never match wrongly`);
    assert.ok(r.freeTiers.recall < 1, `${r.domain}: loosely named needs are gaps for the free tiers (why a meaning tier is needed)`);
  }
});

/** A model that answers from a fixed table; anything else is "{}". */
const table =
  (answers: Record<string, string>): NeedModel =>
  async (ask) =>
    answers[ask.need] ?? '{}';

test('G-2b: the checks: membership, usability, a grounded reason, the asked shape; a refusal is never shown', () => {
  const inv = {
    capabilities: [
      {
        capabilityId: 'p5',
        name: 'Send a reminder to an overdue account',
        description: 'An overdue account gets a payment reminder.',
        status: 'accepted' as const,
        readiness: { runnable: true, blockers: [] } as never,
      },
      {
        capabilityId: 'p9',
        name: 'Old export',
        description: 'Retired.',
        status: 'rejected' as const,
        readiness: { runnable: false, blockers: [] } as never,
      },
    ],
    gaps: [],
  };
  const ok = checkNeedReply(
    'chase late payers',
    '{"capabilityId":"p5","why":"it sends a reminder to an overdue account","sure":"medium"}',
    inv,
  );
  assert.ok('capabilityId' in ok && ok.capabilityId === 'p5');
  assert.deepEqual(checkNeedReply('x', '{"capabilityId":"p77","why":"reminder","sure":"high"}', inv), {
    need: 'x',
    reason: 'not_in_catalogue',
  });
  assert.deepEqual(checkNeedReply('x', '{"capabilityId":"p9","why":"old export","sure":"high"}', inv), { need: 'x', reason: 'unusable' });
  assert.deepEqual(checkNeedReply('x', '{"capabilityId":"p5","why":"because it feels right","sure":"high"}', inv), {
    need: 'x',
    reason: 'why_ungrounded',
  });
  assert.deepEqual(checkNeedReply('x', '{"capabilityId":"p5","why":"reminder","sure":"certain"}', inv), {
    need: 'x',
    reason: 'unreadable',
  });
  assert.deepEqual(checkNeedReply('x', 'sure, p5', inv), { need: 'x', reason: 'unreadable' });
  assert.deepEqual(checkNeedReply('x', '{"capabilityId":null}', inv), { need: 'x', reason: 'none_offered' });
});

test('G-2b property: whatever a model says, no proposal outside the catalogue is ever shown', async () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const junk: NeedModel = async (ask) => {
    const pick = rnd();
    const id =
      pick < 0.3
        ? `zz${Math.floor(rnd() * 1000)}`
        : pick < 0.4
          ? null
          : ask.catalogue[Math.floor(rnd() * ask.catalogue.length)]!.capabilityId;
    const why = rnd() < 0.5 ? ask.catalogue[0]!.name : 'no reason at all';
    return rnd() < 0.1 ? 'not json' : JSON.stringify({ capabilityId: id, why, sure: rnd() < 0.9 ? 'low' : 'very' });
  };
  for (let i = 0; i < 20; i++) {
    const rows = await scoreNeedMatching(SET, junk); // throws if a shown proposal is outside the catalogue
    for (const r of rows) assert.equal(r.withMeaning!.outsideCatalogue, 0);
  }
});

test('G-2b: with a model that reads well, the meaning tier raises recall; spurious proposals for unanswerable needs are counted', async () => {
  // a stand-in reader answering from the set's labels with a reason built from the capability's own words (a ceiling, not a model
  // measurement), plus one deliberate mistake per domain: a proposal for an unanswerable need
  const answers: Record<string, string> = {};
  for (const d of SET.domains) {
    const byId = new Map(d.catalogue.map((c) => [c.id, c]));
    for (const n of d.needs)
      answers[n.need] =
        n.label !== null
          ? JSON.stringify({ capabilityId: n.label, why: `it does this: ${byId.get(n.label)!.name}`, sure: 'medium' })
          : '{"capabilityId":null}';
    const un = d.needs.find((n) => n.label === null)!;
    answers[un.need] = JSON.stringify({ capabilityId: d.catalogue[0]!.id, why: d.catalogue[0]!.name, sure: 'low' });
  }
  const rows = await scoreNeedMatching(SET, table(answers));
  for (const r of rows) {
    assert.ok(r.withMeaning!.recall > r.freeTiers.recall, r.domain);
    assert.equal(r.withMeaning!.spurious, 1, `${r.domain}: a proposal for a need nothing does is counted against it`);
    assert.ok(r.withMeaning!.refused.none_offered > 0);
  }
});

test("G-2b: a person's choice is the confirmed tier, and only for a usable capability of the catalogue", () => {
  const caps = [
    { capabilityId: 'a', name: 'Send a reminder', status: 'accepted' as const },
    { capabilityId: 'b', name: 'Old thing', status: 'rejected' as const },
  ];
  const r = matchNeeds(caps, ['chase late payers', 'x', 'y'], { 'chase late payers': 'a', x: 'b', y: 'nope' });
  assert.deepEqual(r.needMatches, [
    { need: 'chase late payers', capabilityId: 'a', name: 'Send a reminder', tier: 'confirmed', why: 'a person chose it for this need' },
  ]);
  assert.deepEqual(
    r.gaps.map((g) => g.reason),
    ['the capability chosen for it is rejected, a duplicate or unsupported', 'the capability chosen for it is not in the catalogue'],
  );
});
