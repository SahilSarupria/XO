// A2: finding people and organisations XO was never given, in free text, before a hosted call.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectNames, KnownValueDictionary, ProtectionScanner, TokenVault, tokeniseRecord } from '../src/index.js';

const found = (t: string) => detectNames(t).map((h) => t.slice(h.start, h.end));

describe('A2: names XO was never given', () => {
  it('finds a person by title, salutation, signature, role and kin, in any of them', () => {
    assert.deepEqual(found('Please send it to Mr. R. K. Sharma today.'), ['R. K. Sharma']);
    assert.deepEqual(found('Dear Tenzin Dorjee, your policy is due.'), ['Tenzin Dorjee']);
    assert.deepEqual(found('Regards,\nLalremruati Hmar'), ['Lalremruati Hmar']);
    assert.deepEqual(found('The insured, Ayodele Okafor, has moved.'), ['Ayodele Okafor']);
    assert.deepEqual(found('S/o Ilango Sivasubramanian, Ward 4'), ['Ilango Sivasubramanian']);
    assert.deepEqual(found('Nominee: Pratyusha Senapati (spouse)'), ['Pratyusha Senapati']);
  });

  it('finds known given names and surnames, alone or paired, in lower-case chat and in capitals', () => {
    assert.deepEqual(found('Priyanka said the premium is overdue.'), ['Priyanka']);
    assert.deepEqual(found('spoke to rohan mehta about the claim'), ['rohan mehta']);
    assert.deepEqual(found('INSURED NAME: ANJALI CHOPRA'), ['ANJALI CHOPRA']);
    assert.deepEqual(found('aaj debolina bhowmick se baat hui'), ['debolina bhowmick']);
  });

  it('finds an organisation by its company word, and a Devanagari name after a title', () => {
    assert.deepEqual(found('Payment from Shree Balaji Textiles Pvt Ltd is pending.'), ['Shree Balaji Textiles Pvt Ltd']);
    assert.deepEqual(found('श्री रमेश कुमार का भुगतान बाकी है'), ['रमेश कुमार']);
  });

  it('leaves ordinary business writing alone: headings, months, words that are also names, placeholders', () => {
    for (const t of [
      'The Monthly Brokerage Report is attached.',
      'Will you mark this as paid in June?',
      'Grace period for the health policy ends on Monday.',
      'Rate the Service from One to Five.',
      'kal tak payment aa jayega, tension mat lo',
      'Draft a reminder for Mr. PERSON_0001, due Friday.',
      'Payment from ORG_0003 is pending',
    ])
      assert.deepEqual(found(t), [], t);
  });

  it('is off by default (a synthetic-value check must not see invented names) and on when asked', () => {
    const t = 'Dear Tenzin Dorjee';
    assert.equal(new ProtectionScanner().scan(t).length, 0);
    const hits = new ProtectionScanner({ names: true }).scan(t);
    assert.deepEqual(
      hits.map((h) => [h.detector, h.entity, t.slice(h.start, h.end)]),
      [['names/person', 'PERSON', 'Tenzin Dorjee']],
    );
    assert.match(hits[0]!.hash, /^sha256:[0-9a-f]{16}$/);
  });

  it('tokenises an unseen name into a vault placeholder, and the same name gets the same placeholder', () => {
    const scanner = new ProtectionScanner({ dictionary: new KnownValueDictionary(), names: true });
    const vault = TokenVault.create('wf', new Date(), 30);
    const rec = tokeniseRecord('message', { text: 'Dear Tenzin Dorjee, Tenzin Dorjee owes 4,500.' }, scanner, vault);
    const text = JSON.stringify(rec);
    assert.ok(!text.includes('Tenzin') && !text.includes('Dorjee'), text);
    const ph = /PERSON_\d{4}/g;
    const all = text.match(ph) ?? [];
    assert.equal(all.length, 2);
    assert.equal(all[0], all[1]);
  });
});
