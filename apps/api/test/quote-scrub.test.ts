// S18: a personal-data canary in a quoted sentence is scrubbed on every surface that shows quotes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUOTE_WITHHELD, scrubQuote, scrubResponseBody } from '../src/protection/quote-scrub.js';

const CANARY_EMAIL = 'canary.person@example-mail.in';
const CANARY_PHONE = '98765 43210';
const CANARY_CARD = '4111 1111 1111 1111';

test('S18: personal identifiers in a quote are replaced; the sentence stays readable', () => {
  const q = `Escalate to ${CANARY_EMAIL} or call ${CANARY_PHONE} when the claim exceeds 50,000; card ${CANARY_CARD} on file.`;
  const s = scrubQuote(q);
  assert.ok(!s.includes(CANARY_EMAIL) && !s.includes(CANARY_PHONE) && !s.includes(CANARY_CARD), s);
  assert.match(s, /Escalate to \[EMAIL\] or call \[PHONE\] when the claim exceeds 50,000/);
});

test('S18: a credential-looking quote is withheld whole; business identifiers stay', () => {
  assert.equal(scrubQuote('Use the key sk-0123456789abcdefABCDEF0123456789 for uploads.'), QUOTE_WITHHELD);
  assert.equal(scrubQuote('Branch IFSC HDFC0001234 handles the account.'), 'Branch IFSC HDFC0001234 handles the account.');
});

test('S18: every quotation field in any response shape is scrubbed, and the value a quote supports stays readable', () => {
  const body = {
    reading: {
      fields: [{ name: 'contact', value: CANARY_EMAIL, quote: `Contact: ${CANARY_EMAIL}, phone ${CANARY_PHONE}` }],
    },
    items: [{ evidence: [{ sourceId: 's1', quote: `Paid by ${CANARY_EMAIL}` }] }],
    answer: { evidence: [{ excerpt: `Write to ${CANARY_EMAIL}` }] },
    workflows: [{ steps: [{ provenance: [`If unpaid, phone ${CANARY_PHONE}.`] }] }],
    untouched: { email: CANARY_EMAIL },
  };
  const before = JSON.stringify(body);
  const out = scrubResponseBody(body) as typeof body;
  assert.equal(JSON.stringify(body), before, 'the input is not changed');
  const f = out.reading.fields[0]!;
  assert.equal(f.value, CANARY_EMAIL);
  assert.equal(f.quote, `Contact: ${CANARY_EMAIL}, phone [PHONE]`);
  assert.equal(out.items[0]!.evidence[0]!.quote, 'Paid by [EMAIL]');
  assert.equal(out.answer.evidence[0]!.excerpt, 'Write to [EMAIL]');
  assert.deepEqual(out.workflows[0]!.steps[0]!.provenance, ['If unpaid, phone [PHONE].']);
  assert.equal(out.untouched.email, CANARY_EMAIL, 'only quotation fields are scrubbed');
  const clean = { quote: 'Approve when the amount is below 10,000.' };
  assert.equal(scrubResponseBody(clean), clean, 'nothing to scrub: the same object');
});
