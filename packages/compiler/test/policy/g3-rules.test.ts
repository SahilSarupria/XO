// G-3 (D-C9): the policy extractor fails closed on wording it was not written against, and model readings are checked per rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkProposal,
  extendWithModel,
  extractProgram,
  kindScope,
  scopeByKind,
  segmentPolicyText,
  type ClauseProposal,
} from '../../src/policy/index.js';

const entriesOf = (md: string) => segmentPolicyText(md).map((e, index) => ({ ...e, index }));

test('a list item is its own passage: its number is not a sentence and an item without a full stop does not run into the next', () => {
  const e = entriesOf('# M\n\n## Pay\n1. Cap = weight x rate\n2. Deny when nothing is left.\n- Escalate big claims to the Manager\n');
  const sentences = e.flatMap((x) => x.sentences);
  assert.deepEqual(sentences, ['Cap = weight x rate', 'Deny when nothing is left.', 'Escalate big claims to the Manager']);
});

test('sentences that route a case or compute a figure are decision sentences, so an unread one is listed and holds approvals', () => {
  const x = extractProgram(
    entriesOf(
      '# M\n\n## Rules\n\nWhenever the freight is hazardous, hand the file to Hazmat Compliance.\n\nLoss = base value x damage share.\n',
    ),
    'M',
  );
  assert.equal(x.decisionSentences, 2);
  assert.equal(x.unrecognized.length, 2);
});

test('a yes/no condition that hides a figure is left for review instead of dropping the figure', () => {
  const x = extractProgram(entriesOf('# M\n\n## Rules\n\nA claimant with 3 or more earlier claims is referred to the SIU.\n'), 'M');
  assert.equal(x.program.steps.length, 0, 'no rule with a made-up yes/no fact');
  assert.equal(x.unrecognized.length, 1);
});

const doc =
  '# M\n\n## Rules\n\nDelay: claims under 2 days late are denied; weather delays of 3 days or fewer are denied too.\n\nLoss and temperature claims count as 100% damage.\n';

test('several rules in one sentence: all are checked against the same quote, and one bad rule refuses the sentence', () => {
  const ex = extractProgram(entriesOf(doc), 'M');
  const s = 'Delay: claims under 2 days late are denied; weather delays of 3 days or fewer are denied too.';
  const p: ClauseProposal = {
    quote: s.slice(0, -1),
    facts: [
      { name: 'claim_type', type: 'string', description: 'kind of claim', enum: ['delay', 'loss', 'temperature'] },
      { name: 'days_late', type: 'number', description: 'days late' },
      { name: 'weather', type: 'boolean', description: 'weather caused it' },
    ],
    step: { kind: 'gate', when: "claim_type == 'delay' && days_late < 2", decision: 'deny', reason: 'MIN' },
    more: [{ kind: 'gate', when: "claim_type == 'delay' && weather == true && days_late <= 3", decision: 'deny', reason: 'WEATHER' }],
  };
  assert.deepEqual(checkProposal(p, s, ex.program, doc), []);
  const bad = { ...p, more: [{ ...p.more![0]!, when: "claim_type == 'delay' && weather == true && days_late <= 4" }] } as ClauseProposal;
  assert.ok(checkProposal(bad, s, ex.program, doc).some((r) => /number 4/.test(r)));
});

test('closed-set values must appear in the document; once they do, a later rule may name one without quoting it', () => {
  const ex = extractProgram(entriesOf(doc), 'M');
  const s = 'Loss and temperature claims count as 100% damage.';
  const invented: ClauseProposal = {
    quote: 'Loss and temperature claims count as 100% damage',
    facts: [{ name: 'claim_type', type: 'string', description: 'kind', enum: ['loss', 'temperature', 'theft'] }],
    step: { kind: 'assign', when: "claim_type == 'loss' || claim_type == 'temperature'", set: { damage_pct: '100' } },
  };
  assert.ok(checkProposal(invented, s, ex.program, doc).some((r) => /"theft" does not appear in the document/.test(r)));
  const named: ClauseProposal = { ...invented, facts: [{ ...invented.facts[0]!, enum: ['loss', 'temperature', 'delay'] }] };
  assert.deepEqual(checkProposal(named, s, ex.program, doc), []);
  // without the document, only the quote grounds a string ("delay" is not in this quote)
  const other: ClauseProposal = { ...named, step: { kind: 'gate', when: "claim_type != 'delay'", decision: 'deny', reason: 'X' } };
  assert.ok(checkProposal(other, s, ex.program).some((r) => /"delay"/.test(r)));
  assert.deepEqual(checkProposal(other, s, ex.program, doc), []);
});

test('an assignment may read the names it defines earlier in the same step, and a percentage divides by 100', () => {
  const ex = extractProgram(entriesOf(doc), 'M');
  const s = 'Loss and temperature claims count as 100% damage.';
  const p: ClauseProposal = {
    quote: 'Loss and temperature claims count as 100% damage',
    facts: [{ name: 'weight', type: 'number', description: 'w' }],
    step: { kind: 'assign', set: { share: 'weight * 100 / 100', doubled: 'share + share' } },
  };
  assert.deepEqual(checkProposal(p, s, ex.program, doc), []);
  const selfRef: ClauseProposal = { ...p, step: { kind: 'assign', set: { loop: 'loop + 1' } } };
  assert.ok(checkProposal(selfRef, s, ex.program, doc).some((r) => /undeclared name "loop"/.test(r)));
});

test("an assignment's condition may only name kinds of case, and becomes its scope", () => {
  const facts = new Map([['claim_type', { enum: ['damage', 'loss', 'delay'] }]]);
  assert.deepEqual(kindScope("claim_type == 'loss' || claim_type == 'delay'", facts), { var: 'claim_type', values: ['loss', 'delay'] });
  assert.deepEqual(kindScope("claim_type != 'delay'", facts), { var: 'claim_type', values: ['damage', 'loss'] });
  assert.equal(kindScope("claim_type == 'loss' && weight > 3", facts), undefined);
  assert.equal(kindScope("claim_type == 'theft'", facts), undefined);
});

test('model steps that lead with a kind are scoped to it, so other kinds are never asked for their facts', async () => {
  const md = '# M\n\n## Rules\n\nDelay claims under 2 days late are denied.\n\nDamage claims with inadequate packing are denied.\n';
  const entries = entriesOf(md);
  const ex = extractProgram(entries, 'M');
  const answers: Record<string, ClauseProposal> = {
    'Delay claims under 2 days late are denied.': {
      quote: 'Delay claims under 2 days late are denied',
      facts: [
        { name: 'claim_type', type: 'string', description: 'kind', enum: ['delay', 'damage'] },
        { name: 'days_late', type: 'number', description: 'days late' },
      ],
      step: { kind: 'gate', when: "claim_type == 'delay' && days_late < 2", decision: 'deny', reason: 'MIN' },
    },
    'Damage claims with inadequate packing are denied.': {
      quote: 'Damage claims with inadequate packing are denied',
      facts: [{ name: 'bad_packing', type: 'boolean', description: 'packing inadequate' }],
      step: { kind: 'gate', when: "claim_type == 'damage' && bad_packing == true", decision: 'deny', reason: 'PACK' },
    },
  };
  const r = await extendWithModel(
    ex,
    async (prompt) => JSON.stringify(answers[/^Sentence: (.*)$/m.exec(prompt)![1]!] ?? { skip: true }),
    entries,
  );
  assert.equal(r.accepted, 2);
  assert.equal(r.extraction.program.kindVar, 'claim_type');
  assert.deepEqual(
    r.extraction.program.steps.map((s) => s.scope?.values),
    [['delay'], ['damage']],
  );
  // idempotent, and a pattern-chosen kind variable is kept
  assert.deepEqual(scopeByKind(r.extraction.program), r.extraction.program);
});

test('the prompt states the expression language and gives the section as context only', async () => {
  const entries = entriesOf(doc);
  const ex = extractProgram(entries, 'M');
  let prompt = '';
  await extendWithModel(ex, async (p) => ((prompt ||= p), '{"skip":true}'), entries);
  assert.match(prompt, /&& \|\| !/);
  assert.match(prompt, /Not "and", "or", "not" or "in"/);
  assert.match(prompt, /for context only/);
});
