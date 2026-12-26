import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  asciiDigits,
  datesFrom,
  datesIn,
  devanagariSkeleton,
  enumOptionIn,
  headerKey,
  labelSays,
  latinSkeletons,
  numbersIn,
  quoteSupports,
  readDocumentFields,
  type DocumentSchema,
  type FieldDef,
} from '../src/index.js';

const receipt: DocumentSchema = {
  id: 'receipt',
  version: 1,
  label: 'Receipt',
  description: 'A receipt for money received.',
  fields: [
    { name: 'customer_name', type: 'text', label: 'Customer name', required: true },
    { name: 'policy_number', type: 'identifier', label: 'Policy number', aliases: ['Policy No'], required: true },
    { name: 'amount', type: 'money', label: 'Amount', required: true },
    { name: 'payment_date', type: 'date', label: 'Payment date', required: true },
    { name: 'mode', type: 'enum', label: 'Mode', options: ['cash', 'cheque', 'upi'], optionAliases: { cash: ['नकद'], cheque: ['चेक'] } },
  ],
  tables: [],
  checks: [],
};

describe('K5: values written in Indian languages', () => {
  it('reads the digits of every Indian script as 0–9, and nothing else', () => {
    assert.equal(asciiDigits('१२३४५६७८९०'), '1234567890');
    assert.equal(asciiDigits('৫০ ੫੦ ૫૦ ୫୦ ௫௦ ౫౦ ೫೦ ൫൦ ٥٠ ۵۰'), '50 50 50 50 50 50 50 50 50 50');
    assert.equal(asciiDigits('नाम: राम'), 'नाम: राम');
  });

  it('reads amounts with the rupee in words and Indian digits; a number glued to letters of any script is not one', () => {
    assert.deepEqual(numbersIn('रु. १,२३,४५६.५०'), [123456.5]);
    assert.deepEqual(numbersIn('₹ 5,000/-'), [5000]);
    assert.deepEqual(numbersIn('5,000 रुपये'), [5000]);
    assert.deepEqual(numbersIn('ரூ. 2,500'), [2500]);
    assert.deepEqual(numbersIn('৫,০০০ টাকা'), [5000]);
    assert.deepEqual(numbersIn('क्र2026'), []);
    assert.deepEqual(numbersIn('रुचि 12'), [12], 'a word that begins like the rupee is not the rupee');
  });

  it('reads dates with the months as Indian languages write them', () => {
    assert.deepEqual(datesIn('भुगतान १५ दिसंबर २०२६ को हुआ'), ['2026-12-15']);
    assert.deepEqual(datesIn('15 दिसम्बर, 2026'), ['2026-12-15'], 'either spelling');
    assert.deepEqual(datesIn('3 फ़रवरी 2027'), ['2027-02-03']);
    assert.deepEqual(datesIn('दिनांक ०५/११/२०२६'), ['2026-11-05']);
    assert.deepEqual(datesIn('१० जानेवारी २०२७'), ['2027-01-10'], 'Marathi');
    assert.deepEqual(datesIn('৫ ডিসেম্বর ২০২৬'), ['2026-12-05'], 'Bengali');
    assert.deepEqual(datesIn('૫ ડિસેમ્બર ૨૦૨૬'), ['2026-12-05'], 'Gujarati');
    assert.deepEqual(datesIn('5 டிசம்பர் 2026'), ['2026-12-05'], 'Tamil');
    assert.deepEqual(datesIn('5 డిసెంబర్ 2026'), ['2026-12-05'], 'Telugu');
    assert.deepEqual(datesIn('5 ಡಿಸೆಂಬರ್ 2026'), ['2026-12-05'], 'Kannada');
    assert.deepEqual(datesIn('5 ഡിസംബർ 2026'), ['2026-12-05'], 'Malayalam');
    assert.deepEqual(datesIn('5 ਦਸੰਬਰ 2026'), ['2026-12-05'], 'Punjabi');
    assert.deepEqual(datesIn('दिसंबर 5, 2026'), ['2026-12-05']);
    assert.deepEqual(datesIn('31 फरवरी 2026'), [], 'not a date');
    assert.deepEqual(datesFrom('हम 5 दिसंबर तक भुगतान करेंगे', '2026-11-22'), ['2026-12-05']);
    assert.equal(quoteSupports({ name: 'd', type: 'date', label: 'D' }, '2026-12-15', 'दिनांक: १५ दिसंबर २०२६'), true);
  });

  it('an option said in Hindi is a whole word', () => {
    const mode = receipt.fields.find((f) => f.name === 'mode') as FieldDef;
    assert.equal(enumOptionIn(mode, 'भुगतान का माध्यम: नकद'), 'cash');
    assert.equal(enumOptionIn(mode, 'नकदी'), undefined, 'not inside a longer word');
  });
});

describe('K5: labels in Hindi, Marathi and mixed Hindi-English', () => {
  it('keeps the words of a label in any script; two different Hindi labels are not the same label', () => {
    assert.equal(headerKey('ग्राहक का नाम :'), 'ग्राहक का नाम');
    assert.notEqual(headerKey('नाम'), headerKey('पता'));
    assert.equal(headerKey('Amount (₹)'), 'amount');
    assert.equal(headerKey('क्रमांक १२'), 'क्रमांक 12');
  });

  it('a loanword in Devanagari has the consonants of its English word', () => {
    assert.equal(devanagariSkeleton('पॉलिसी'), 'PLS');
    assert.ok(latinSkeletons('policy').includes('PLS'));
    for (const [hi, en] of [
      ['प्रीमियम', 'premium'],
      ['कमीशन', 'commission'],
      ['इनवॉइस', 'invoice'],
      ['कंपनी', 'company'],
      ['फ़ोन', 'phone'],
      ['स्टेशन', 'station'],
      ['बैंक', 'bank'],
      ['नंबर', 'number'],
      ['एजेंट', 'agent'],
      ['रिन्यूअल', 'renewal'],
    ] as const)
      assert.ok(
        latinSkeletons(en).includes(devanagariSkeleton(hi)),
        `${hi} ~ ${en}: ${devanagariSkeleton(hi)} vs ${latinSkeletons(en).join('/')}`,
      );
  });

  it('compares a label word by word: common words of forms, loanwords, abbreviations, joining words left out', () => {
    assert.equal(labelSays(headerKey('ग्राहक का नाम'), headerKey('Customer name')), true);
    assert.equal(labelSays(headerKey('पॉलिसी संख्या'), headerKey('Policy number')), true);
    assert.equal(labelSays(headerKey('पॉलिसी नंबर'), headerKey('Policy No')), true);
    assert.equal(labelSays(headerKey('Policy संख्या'), headerKey('Policy number')), true, 'mixed');
    assert.equal(labelSays(headerKey('भुगतान की तारीख'), headerKey('Payment date')), true);
    assert.equal(labelSays(headerKey('राशि (₹)'), headerKey('Amount')), true);
    assert.equal(labelSays(headerKey('ग्राहक का पता'), headerKey('Customer name')), false);
    assert.equal(labelSays(headerKey('बिल'), headerKey('Bill')), false, 'two consonants alone are too few to compare');
    assert.equal(labelSays(headerKey('बिल संख्या'), headerKey('Bill number')), true, 'beside a word that is the same');
    assert.equal(labelSays(headerKey('Grahak ka naam'), headerKey('Customer name')), true, 'Hindi in English letters');
    assert.equal(labelSays(headerKey('Bhugtan ki tareekh'), headerKey('Payment date')), true);
    assert.equal(labelSays(headerKey('Name of ka'), headerKey('Name')), false, 'no Hindi word: English words stay English');
  });

  it('reads a Hindi receipt, with Hindi digits and months, as it reads the English one', async () => {
    const hi = await readDocumentFields(
      {
        text: [
          'रसीद',
          'ग्राहक का नाम : सुनीता शर्मा',
          'पॉलिसी संख्या :- 12/34/5678',
          'राशि (₹): रु. २५,०००/-',
          'भुगतान की तारीख: १५ दिसंबर २०२६',
          'माध्यम: नकद',
        ].join('\n'),
      },
      receipt,
    );
    const en = await readDocumentFields(
      {
        text: [
          'Receipt',
          'Customer name: Sunita Sharma',
          'Policy No: 12/34/5678',
          'Amount: Rs. 25,000',
          'Payment date: 15 December 2026',
          'Mode: cash',
        ].join('\n'),
      },
      receipt,
    );
    const values = (r: typeof hi) => Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, v.value]));
    assert.deepEqual(values(hi), { ...values(en), customer_name: 'सुनीता शर्मा' });
    assert.equal(hi.status, 'read');
    assert.equal(hi.fields['amount']!.quote, 'राशि (₹): रु. २५,०००/-', 'quoted as written');
  });

  it('a label that could be two fields reads as neither; a pack alias in Hindi is matched exactly', async () => {
    const two: DocumentSchema = {
      ...receipt,
      fields: [
        { name: 'policy_number', type: 'identifier', label: 'Policy number' },
        { name: 'place_number', type: 'identifier', label: 'Place number' },
        { name: 'insurer', type: 'text', label: 'Insurer', aliases: ['बीमा कंपनी'] },
      ],
    };
    const r = await readDocumentFields({ text: 'पॉलिसी संख्या: 77\nबीमा कंपनी: अ ब स लिमिटेड' }, two);
    assert.equal(r.fields['policy_number'], undefined, '"PLS" is both policy and place');
    assert.equal(r.fields['place_number'], undefined);
    assert.equal(r.fields['insurer']?.value, 'अ ब स लिमिटेड');
  });

  it('reads a table headed in Hindi, and leaves out its total row', async () => {
    const schema: DocumentSchema = {
      id: 'statement',
      version: 1,
      label: 'Statement',
      description: 'Lines of a statement.',
      fields: [],
      tables: [
        {
          name: 'lines',
          label: 'Lines',
          columns: [
            { name: 'customer_name', type: 'text', label: 'Customer name', required: true },
            { name: 'amount', type: 'money', label: 'Amount', required: true },
            { name: 'due_date', type: 'date', label: 'Due date' },
          ],
        },
      ],
      checks: [],
    };
    const r = await readDocumentFields(
      {
        text: '',
        tables: [
          {
            rows: [
              ['ग्राहक का नाम', 'राशि (रु.)', 'देय तिथि'],
              ['राम कुमार', '१,२००', '०५/०१/२०२७'],
              ['सीता देवी', '८००', '१० जनवरी २०२७'],
              ['कुल', '२,०००', ''],
            ],
          },
        ],
      },
      schema,
    );
    assert.deepEqual(
      r.tables['lines']!.map((row) => [row['customer_name']?.value, row['amount']?.value, row['due_date']?.value]),
      [
        ['राम कुमार', 1200, '2027-01-05'],
        ['सीता देवी', 800, '2027-01-10'],
      ],
    );
    assert.deepEqual(r.summaryRows, { lines: [4] });
  });
});
