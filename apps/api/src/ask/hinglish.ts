import type { AskPlace } from './ask-types.js';

/**
 * A6 — what is said to the Ask box in Hindi or Hinglish (Hindi in English letters, mixed with English), recognised by words as
 * the English is: going somewhere in Studio, setting up new work, looking at the latest or failed run. Anything else goes to the
 * model, which reads Hindi and Hinglish as it reads English. Speech written by a browser comes in either script, so both are
 * read here. Nothing is translated or rewritten: the person's own words are what is kept and passed on.
 */

/** A place as it is said: its English name (also as Hindi speakers write it) or its Hindi word, in either script. */
const PLACES: readonly [AskPlace, readonly string[]][] = [
  ['home', ['home', 'होम', 'ghar', 'घर']],
  ['inbox', ['inbox', 'इनबॉक्स']],
  ['work', ['work', 'kaam', 'kam', 'काम', 'workflows', 'वर्कफ़्लो', 'वर्कफ्लो']],
  ['sources', ['sources', 'source', 'स्रोत', 'सोर्स', 'files', 'फ़ाइलें', 'फाइलें']],
  ['knowledge', ['knowledge', 'jankari', 'jaankari', 'जानकारी', 'नॉलेज']],
  ['activity', ['activity', 'गतिविधि', 'एक्टिविटी']],
  ['settings', ['settings', 'setting', 'सेटिंग्स', 'सेटिंग']],
];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PLACE_WORD = PLACES.flatMap(([, ws]) => ws)
  .sort((a, b) => b.length - a.length)
  .map(esc)
  .join('|');

/**
 * "kholo", "kholiye", "kholna hai", "dikhao", "dikhaao", "dikhana", "open karo", "par jao", "pe le chalo", and the same in
 * Devanagari ("खोलिए", "ओपन करो", "दिखाइए").
 */
const OPEN_VERB =
  '(?:khol(?:o|\\s+do|iye|ie|na(?:\\s+hai)?)|dikhaa?(?:o|\\s+do|iye|ie|na(?:\\s+hai)?)|open\\s+(?:karo|kar\\s+do|kijiye|kariye|karna(?:\\s+hai)?)|(?:par|pe|mein|me)\\s+(?:jao|chalo|le\\s+chalo|le\\s+jao)|खोल(?:ो|\\s+दो|िए|िये|ना(?:\\s+है)?)|दिखा(?:ओ|\\s+दो|इए|इये|ना(?:\\s+है)?)|ओपन\\s+(?:करो|कर\\s+दो|कीजिए|करिए)|(?:पर|पे|में)\\s+(?:जाओ|चलो|ले\\s+चलो|ले\\s+जाओ))';
const POLITE = '(?:(?:zara|please|plz|pls|ज़रा|जरा|कृपया|प्लीज़)\\s+)?';
/** "mujhe …", "mera …": who it is for, before the place. */
const MY =
  '(?:(?:mujhe|mujhko|hume|humein|hamein|मुझे|हमें)\\s+)?(?:mera\\s+|meri\\s+|mere\\s+|apna\\s+|apni\\s+|मेरा\\s+|मेरी\\s+|मेरे\\s+|अपना\\s+|अपनी\\s+)?';
const END = '\\s*(?:please|plz|pls|na|ना|प्लीज़)?\\s*[.!?।]?\\s*$';
const NAV = new RegExp(
  `^\\s*${POLITE}${MY}(${PLACE_WORD})(?:\\s+(?:(?:wala|wali|vala|वाला|वाली)\\s+)?(?:page|screen|tab|पेज|स्क्रीन))?\\s+${OPEN_VERB}${END}`,
  'iu',
);

export function hinglishPlace(text: string): AskPlace | undefined {
  const m = NAV.exec(text.normalize('NFC'));
  if (m?.[1] === undefined) return undefined;
  const said = m[1].toLowerCase();
  return PLACES.find(([, ws]) => ws.includes(said))?.[0];
}

/** "… ka workflow banao", "… automate karo", "… set up kar do", "… बनाओ". */
const MAKE =
  '(?:bana(?:o|\\s+do|iye|ie|na\\s+hai|ana\\s+hai)|set\\s*up\\s+(?:karo|kar\\s+do|kijiye|karna\\s+hai)|बना(?:ओ|\\s+दो|इए|इये|ना\\s+है)|सेट\\s*अप\\s+(?:करो|कर\\s+दो|कीजिए))';
const WORK_WORD = '(?:workflow|process|automation|वर्कफ़्लो|वर्कफ्लो|प्रोसेस|प्रक्रिया|ऑटोमेशन)';
const BUILD_HI = new RegExp(`\\S.{2,300}?\\s+${WORK_WORD}\\s+${MAKE}`, 'iu');
/** "ek workflow banao jo …", "naya process set up karo …": the work word first, what it is for after. */
const BUILD_HI_FIRST = new RegExp(
  `^\\s*${POLITE}(?:(?:ek|naya|nayi|new|एक|नया|नई)\\s+)?${WORK_WORD}\\s+${MAKE}(?:\\s+\\S.{2,300})?\\s*[.!?।]?\\s*$`,
  'iu',
);
const AUTOMATE_HI = new RegExp(
  `\\S.{2,300}?\\s+(?:automate|ऑटोमेट)\\s+(?:karo|kar\\s+do|kijiye|karna\\s+hai|करो|कर\\s+दो|कीजिए|करना\\s+है)`,
  'iu',
);
/** "har client ko … bhejo", "sabko … yaad dilao", "हर ग्राहक को … भेजो": something for each record of a list. */
const EACH = '(?:\\bhar\\b|\\bsab(?:ko|hi|\\s+ko)?\\b|\\bsabhi\\b|हर|सब(?:को|ही|\\s+को)?|सभी)';
const SEND =
  '(?:bhej(?:o|\\s+do|iye|na\\s+hai)|(?:e-?)?mail\\s+(?:karo|kar\\s+do|kijiye|bhejo)|yaad\\s+dila(?:o|\\s+do|iye)|remind\\s+(?:karo|kar\\s+do)|बता\\s+दो|भेज(?:ो|\\s+दो|िए|ना\\s+है)|(?:ई-?)?मेल\\s+(?:करो|कर\\s+दो|भेजो)|याद\\s+दिला(?:ओ|\\s+दो|इए))';
const FOR_EACH_HI = new RegExp(`${EACH}.{0,300}?${SEND}|${SEND}.{0,300}?${EACH}`, 'iu');

/** New ongoing work, said in Hindi or Hinglish. */
export function hinglishCompose(text: string): boolean {
  const t = text.normalize('NFC');
  return BUILD_HI.test(t) || BUILD_HI_FIRST.test(t) || AUTOMATE_HI.test(t) || FOR_EACH_HI.test(t);
}

const RUN = '(?:run|रन)';
const LATEST = '(?:last|latest|aakhri|akhri|pichla|pichhla|naya|आख़िरी|आखिरी|पिछला|नया|लेटेस्ट)';
const FAILED = '(?:fail\\s+(?:hua|huwa|hui|ho\\s+gaya)|failed|फ़ेल\\s+(?:हुआ|हुई|हो\\s+गया)|फेल\\s+(?:हुआ|हुई|हो\\s+गया)|असफल)';
const LOOK = `(?:${OPEN_VERB}|dekhna\\s+hai|देखना\\s+है|check\\s+(?:karo|kar\\s+do|kijiye|kariye)|चेक\\s+(?:करो|कर\\s+दो|कीजिए))`;
/** "fail wala run": failed, said before "wala". */
const FAIL_WALA = '(?:fail|फ़ेल|फेल)\\s+(?=(?:wala|wali|vala|वाला|वाली)\\b)';
const RUN_HI = new RegExp(
  `^\\s*${POLITE}(?:(?:jo|जो)\\s+)?(?:${LATEST}\\s+)?(?:${FAILED}\\s+|${FAIL_WALA})?(?:(?:wala|wali|vala|वाला|वाली)\\s+)?${RUN}(?:\\s+(?:(?:jo|जो)\\s+)?${FAILED})?\\s+(?:(?:wo|woh|usko|use|वो|वह|उसको|उसे)\\s+)?${LOOK}${END}`,
  'iu',
);
const FAILED_WORD = /(?:\bfail(?:ed)?\b|फ़ेल|फेल|असफल)/iu;

/** "last run dikhao", "last run check karo", "jo run fail hua usko kholo", "fail wala run dikhao", "पिछला रन दिखाओ". */
export function hinglishRunLookup(text: string): { readonly failedOnly: boolean } | undefined {
  const t = text.normalize('NFC');
  if (!RUN_HI.test(t)) return undefined;
  const failed = FAILED_WORD.test(t);
  const latest = new RegExp(LATEST, 'iu').test(t);
  return failed || latest ? { failedOnly: failed } : undefined;
}

/**
 * "Aaj kya karna hai?", "mere liye kya pending hai", "आज मुझे क्या देखना है": what needs the person, asked in Hindi or Hinglish.
 */
const ATTENTION_HI =
  /(?:\b(?:aaj|abhi)\b.{0,20}\b(?:kya|kaun\s*sa)\b.{0,20}\b(?:karna|dekhna|decide|approve)\b|\b(?:kya|kuch)\b.{0,12}\b(?:pending|baaki|baki)\b|(?:आज|अभी).{0,20}क्या.{0,20}(?:करना|देखना)|क्या.{0,12}(?:बाकी|बाक़ी|पेंडिंग))/iu;
export function hinglishAttention(text: string): boolean {
  return ATTENTION_HI.test(text.normalize('NFC'));
}
