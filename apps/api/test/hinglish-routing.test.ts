/**
 * A6 — what is said to the Ask box in Hindi or Hinglish is routed as the English is: to a place, to the latest or failed run, to
 * setting up new work, or (anything else) to the model. A synthetic set of everyday requests, as a browser writes speech in both
 * scripts; each must route exactly. Real recordings are the acceptance test (85% on 100), and need real speakers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeByWords, navigateByWords, runLookupByWords } from '../src/ask/interpret.js';

type Route = `navigate:${string}` | 'run:latest' | 'run:failed' | 'compose' | 'model';
const route = (text: string): Route => {
  const place = navigateByWords(text);
  if (place !== undefined) return `navigate:${place}`;
  const run = runLookupByWords(text);
  if (run !== undefined) return run.failedOnly ? 'run:failed' : 'run:latest';
  if (composeByWords(text) !== undefined) return 'compose';
  return 'model';
};

const SET: readonly [string, Route][] = [
  // going somewhere
  ['settings kholo', 'navigate:settings'],
  ['zara settings page kholo', 'navigate:settings'],
  ['mera inbox dikhao', 'navigate:inbox'],
  ['inbox dikha do na', 'navigate:inbox'],
  ['sources par jao', 'navigate:sources'],
  ['knowledge pe le chalo', 'navigate:knowledge'],
  ['jankari dikhao', 'navigate:knowledge'],
  ['activity kholo', 'navigate:activity'],
  ['home par chalo', 'navigate:home'],
  ['kaam dikhao', 'navigate:work'],
  ['सेटिंग्स खोलो', 'navigate:settings'],
  ['मेरा इनबॉक्स दिखाओ', 'navigate:inbox'],
  ['जानकारी पर ले चलो', 'navigate:knowledge'],
  ['स्रोत दिखाओ', 'navigate:sources'],
  ['होम पर जाओ।', 'navigate:home'],
  ['काम खोल दो', 'navigate:work'],
  ['open the inbox', 'navigate:inbox'],
  // the latest or failed run
  ['last run dikhao', 'run:latest'],
  ['pichla run kholo', 'run:latest'],
  ['aakhri run dekhna hai', 'run:latest'],
  ['jo run fail hua wo dikhao', 'run:failed'],
  ['fail hua run kholo', 'run:failed'],
  ['last failed run dikhao', 'run:failed'],
  ['पिछला रन दिखाओ', 'run:latest'],
  ['जो रन फ़ेल हुआ वो दिखाओ', 'run:failed'],
  ['आखिरी रन खोलो', 'run:latest'],
  ['show the run that failed', 'run:failed'],
  // new ongoing work
  ['renewal reminder ka workflow banao', 'compose'],
  ['commission reconciliation ka process bana do', 'compose'],
  ['ek monthly report ka automation set up karo', 'compose'],
  ['payment follow up automate karo', 'compose'],
  ['har client ko renewal ki date bhejo', 'compose'],
  ['sabko unka statement mail karo', 'compose'],
  ['jinka renewal agle mahine hai unko yaad dilao, har ek ko', 'compose'],
  ['हर ग्राहक को उसकी फ़ाइल भेजो', 'compose'],
  ['सबको नवीनीकरण की याद दिलाओ', 'compose'],
  ['रिन्यूअल रिमाइंडर का वर्कफ़्लो बनाओ', 'compose'],
  ['बकाया भुगतान ऑटोमेट करो', 'compose'],
  ['create a renewal reminder workflow', 'compose'],
  // questions and everything else: the model reads them
  ['kitne clients ka renewal is mahine hai?', 'model'],
  ['Asha Rao ka email kya hai', 'model'],
  ['kal kya hua', 'model'],
  ['mujhe batao ki kaunse runs pending hain', 'model'],
  ['settings mein kya badla?', 'model'],
  ['इस महीने कितने भुगतान आए?', 'model'],
  ['पिछले हफ़्ते क्या भेजा गया', 'model'],
  ['inbox mein kitne approvals hain', 'model'],
  ['run kyun fail hua?', 'model'],
  ['workflow kaise banta hai', 'model'],
  ['har cheez theek hai na?', 'model'],
];

test('A6: Hindi and Hinglish requests are routed as the English ones are, in both scripts', () => {
  const wrong = SET.filter(([t, r]) => route(t) !== r).map(([t, r]) => `${t} → ${route(t)} (expected ${r})`);
  assert.deepEqual(wrong, []);
  assert.ok(SET.length >= 50);
  // a compose keeps the person's own words, untranslated
  assert.equal(composeByWords('har client ko renewal ki date bhejo'), 'har client ko renewal ki date bhejo');
});

test('A6/U-fix: what needs the person, asked in English, Hinglish or Hindi, and what is not that', async () => {
  const { attentionByWords } = await import('../src/ask/interpret.js');
  for (const q of [
    'What needs my attention today?',
    "what's waiting for me",
    'anything pending for us?',
    'What should I decide today',
    'my to-do list for today',
    'aaj kya karna hai',
    'abhi kya approve karna hai?',
    'kuch pending hai kya',
    'आज मुझे क्या देखना है',
    'क्या बाकी है',
  ])
    assert.equal(attentionByWords(q), true, q);
  for (const q of [
    'Open the inbox',
    'what did XO understand from my documents?',
    'reconcile April commission',
    'who is waiting on the vendor?',
  ])
    assert.equal(attentionByWords(q), false, q);
});

test('K5: Hinglish chat routed as labelled at least 90% of the time, and never set to act when the request is a question', async () => {
  const { readFile } = await import('node:fs/promises');
  const { measureChatRouting } = await import('../scripts/chat-routing.js');
  const set = JSON.parse(await readFile(new URL('./fixtures/hinglish-chat-set.json', import.meta.url), 'utf8')) as {
    items: { text: string; route: string }[];
  };
  const m = measureChatRouting(set.items);
  assert.ok(m.items >= 80);
  assert.ok(m.accuracy >= 0.9, `${m.right} of ${m.items}`);
  // a question the words take for an instruction would open, run or set up something nobody asked for
  assert.equal(m.actedOnQuestions, 0);
  assert.equal(m.byRoute['model']!.items >= 25, true);
});
