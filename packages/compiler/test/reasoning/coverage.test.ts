import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uncoveredNormativeSentences } from '../../src/reasoning/coverage.js';
import { compileSources } from '../../src/pipeline/compile-sources.js';

// Domain-neutral wording.
test('a normative sentence with no matching extracted node is reported; a covered one is not', () => {
  const units = ['Approve every request. If the widget count exceeds 5, approve the request.'];
  const nodes = [{ texts: ['the widget count exceeds 5', 'approve the request'] }];
  const out = uncoveredNormativeSentences(units, nodes);
  assert.deepEqual(
    out.map((s) => s.sentence),
    ['Approve every request.'],
  );
});

test('non-normative sentences (reference, definition, heading) are never reported as uncovered', () => {
  const out = uncoveredNormativeSentences(['## 1. Overview\nThe study enrolled 240 participants. A widget means a unit of work.'], []);
  assert.deepEqual(out, []);
});

test('a node whose text is a fragment of the sentence still counts as covering it', () => {
  const out = uncoveredNormativeSentences(
    ['The operator must log each event within one hour.'],
    [{ texts: ['the operator must log each event'] }],
  );
  assert.deepEqual(out, []);
});

test('compile surfaces uncovered normative sentences as an info diagnostic that names the sentence', async () => {
  const r = await compileSources(
    [
      {
        kind: 'document',
        text: '# Rules\nThe party responsible for reviewing the annual compliance summary may sign off.\nIf the widget count exceeds 5, approve the request.\n',
        sourcePath: 'r.md',
      },
    ],
    {},
  );
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const d = r.value.diagnostics.filter((x) => x.code === 'coverage/normative-sentence-not-extracted');
  assert.equal(d.length, 1);
  assert.match(d[0]!.message, /party responsible for reviewing/);
  assert.match(d[0]!.message, /^An? (?:rule|obligation|permission|prohibition|procedure) sentence/);
});

test('a fully covered document produces no coverage diagnostics', async () => {
  const r = await compileSources(
    [{ kind: 'document', text: '# Rules\nIf the widget count exceeds 5, approve the request.\n', sourcePath: 'r.md' }],
    {},
  );
  assert.equal(r.ok, true);
  if (r.ok)
    assert.equal(
      r.value.diagnostics.some((x) => x.code === 'coverage/normative-sentence-not-extracted'),
      false,
    );
});

test('G-3: every sentence no output accounts for is listed as not read, whatever the classifier makes of it', async () => {
  const { unreadSentences } = await import('../../src/reasoning/coverage.js');
  const units = [
    'Use dashes. Specify code owners in each repository. The team was founded in 2019 to help agencies.',
    'Why does this matter?',
  ];
  const nodes = [{ texts: ['Specify code owners in each repository'] }];
  const out = unreadSentences(units, nodes);
  assert.deepEqual(
    out.map((u) => u.sentence),
    ['Use dashes.', 'The team was founded in 2019 to help agencies.'],
    'a short imperative and a descriptive sentence are both reported; the read one and the question are not',
  );
  // a short output that shares a word with a long sentence does not count as reading it
  assert.equal(unreadSentences(['Use uppercase for abbreviations in every heading of the guide.'], [{ texts: ['use guide'] }]).length, 1);
});

test('G-3: a compilation carries its not-read list', async () => {
  const { compileSources } = await import('../../src/pipeline/compile-sources.js');
  const r = await compileSources(
    [
      {
        kind: 'document',
        text: '# Guide\n\nUse dashes.\n\nThe desk opened in 2019 to serve agencies.\n',
        title: 'Guide',
        sourcePath: 'g.md',
      },
    ],
    {},
  );
  assert.ok(r.ok);
  const notRead = (r.value.notRead ?? []).map((u) => u.sentence);
  assert.ok(notRead.includes('The desk opened in 2019 to serve agencies.'), JSON.stringify(notRead));
});
