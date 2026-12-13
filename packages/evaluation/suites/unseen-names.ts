import { detectNames, KnownValueDictionary, NAME_WORD_LISTS, ProtectionScanner } from '@xo/ai-core';
import { contentHash, type Suite, type SuiteResult } from '../src/index.js';

/**
 * A2 — names XO was never given, masked before a hosted call. 500 sentences of the kinds a business writes (emails, chat in English
 * and Hinglish, notes, form lines, signatures), each naming one or two people or companies that are in NO workspace dictionary,
 * plus 120 sentences that name nobody (to measure false masks).
 *
 * Half the names come from a HELD-OUT pool: names that are in none of the detector's word lists (checked below, so the pool cannot
 * drift into them), from regions and languages the lists do not cover. Those are found only by context and shape. The other half are
 * common Indian names, which the lists do hold.
 *
 * Limits, stated plainly: the templates and the held-out pool were written by the same author as the detector, though without
 * running it on them first; an independently written blind set is still owed (register A2, E2). Every name is invented.
 */

const HELD_OUT_PEOPLE: readonly string[] = [
  'Lalremruati Hmar',
  'Tenzin Dorjee',
  'Wangchuk Bhutia',
  'Thangjam Ibomcha',
  'Ngangom Leishemba',
  'Zothanpuii Pachuau',
  'Sangeetha Gopalakrishnan',
  'Muthulakshmi Ramalingam',
  'Ilango Sivasubramanian',
  'Kanimozhi Thangavel',
  'Thirumalai Vasudevan',
  'Ayodele Okafor',
  'Chiamaka Eze',
  'Oluwaseun Adebayo',
  'Kwabena Mensah',
  'Nomvula Dlamini',
  'Haruto Takahashi',
  'Mei Lin Zhao',
  'Nguyen Thi Hoa',
  'Siddiqa Rahmatullah',
  'Bilquis Farooqui',
  'Mehrunissa Lone',
  'Gulnaz Wani',
  'Tsering Lhamo',
  'Pemba Sherpa',
  'Biplab Debbarma',
  'Hrishikesh Bordoloi',
  'Jyotirmoy Hazarika',
  'Debolina Bhowmick',
  'Satyabrata Mohapatra',
  'Pratyusha Senapati',
  'Rukhsar Bano',
  'Kunzang Choden',
  'Zubeida Kachwala',
  'Dinyar Daruwalla',
  'Freny Batliwala',
  'Xerxes Dhondy',
  'Cyrus Poonawala',
  'Ingrid Lindqvist',
  'Siobhan Gallagher',
  'Bartholomew Pruitt',
  'Ottoline Ashcombe',
  'Magnus Thorvaldsen',
  'Leopoldo Castellanos',
  'Anastasia Volkova',
  'Dmitri Sokolov',
  'Yusra Al-Hashimi',
  'Omotola Bakare',
  'Ekaterina Morozova',
  'Rangarajan Parthasarathy',
];

const HELD_OUT_ORGS: readonly string[] = [
  'Brahmaputra Tea Estates Pvt Ltd',
  'Kaveri Agrotech Industries',
  'Lohit Valley Traders',
  'Mizo Handloom Exports',
  'Tirunelveli Spinning Mills',
  'Sundarban Logistics LLP',
  'Hmar Brothers Enterprises',
  'Kanchenjunga Hotels and Resorts',
  'Konark Polymers Limited',
  'Doddaballapur Steels Pvt Ltd',
];

const COMMON_PEOPLE: readonly string[] = [
  'Rohan Mehta',
  'Priyanka Kulkarni',
  'Anil Kapoor',
  'Sunita Reddy',
  'Vikram Malhotra',
  'Neha Joshi',
  'Arjun Nair',
  'Kavita Iyer',
  'Farhan Qureshi',
  'Gurpreet Sandhu',
  'Meera Pillai',
  'Sanjay Verma',
  'Pooja Bansal',
  'Rahul Saxena',
  'Deepa Menon',
  'Imran Shaikh',
  'Harpreet Grewal',
  'Swati Deshpande',
  'Karthik Raghavan',
  'Anjali Chopra',
  'Nikhil Agarwal',
  'Ritu Bhatia',
  'Manoj Tiwari',
  'Shalini Mathur',
  'Ashok Patil',
];

/** Each template has one or two slots: {p} a person, {o} an organisation; {p2} a second person. Some lower-case or all-caps the slot. */
const PERSON_TEMPLATES: readonly string[] = [
  'Please send the renewal notice to Mr. {p} before Friday.',
  'Dear {p}, your premium for the motor policy is overdue.',
  'Hi {p}, the endorsement copy is attached.',
  'Regards,\n{p}\nAccounts',
  'Thanks,\n{p}',
  'The insured, {p}, has changed address.',
  'Client {p} called twice about the claim settlement.',
  'I spoke to {p} and she agreed to pay by cheque.',
  'Kindly ask {p} to share the KYC documents.',
  'Proposer name: {p}',
  'Nominee: {p} (spouse)',
  'Approved by {p} on 12 March.',
  'Policy holder {p} wants a refund of the excess premium.',
  'Can you check if {p} has paid the GST invoice?',
  '{p} said the vehicle was sold last month.',
  'Smt. {p} has requested a duplicate policy document.',
  'Dr {p} is the treating doctor named in the claim form.',
  'Shri {p} visited the branch with the original receipt.',
  'Meeting with {p} moved to Thursday afternoon.',
  'cc: {p}',
  'Forwarding the mail from {p} for your review.',
  'The cheque from {p} bounced, please follow up.',
  'Account holder {p} wants the NEFT details again.',
  'Contact person: {p}, Finance',
  'Reminder sent to {p} for the pending health renewal.',
  'bhai {pl} ka payment abhi tak nahi aaya',
  'aaj {pl} se baat hui, kal tak bhej denge',
  'pls call {pl} regarding the claim',
  'INSURED NAME: {pu}',
  'NAME OF THE PROPOSER {pu}',
  'S/o {p}, resident of Ward 4',
  'W/o {p}',
  'The agent {p} will collect the premium.',
  'Our manager {p} has approved the discount.',
  'Signed by {p} as authorised signatory.',
  'Tell {p} the surveyor visits on Monday.',
  'Email from {p}: the claim number is wrong.',
  'Hello {p}, hope you are well.',
  'Warm regards, {p}',
  'Assigned to {p} for reconciliation.',
];

const ORG_TEMPLATES: readonly string[] = [
  'Payment from {o} is pending since June.',
  'The group policy for {o} renews next month.',
  'Please raise the invoice on {o} with GST.',
  '{o} has asked for a revised quote.',
  'Brokerage from {o} was short by 4,500.',
];

const TWO_TEMPLATES: readonly string[] = [
  '{p} and {p2} both signed the proposal form.',
  'Hi {p}, looping in {p2} who handles the renewals.',
  'Transfer the policy from {p} to {p2} as per the request.',
];

/** Sentences that name nobody: the detector must leave them alone. */
const NEGATIVES: readonly string[] = [
  'The Monthly Brokerage Report is attached for your review.',
  'Please check the Premium Register before the audit.',
  'Will you mark this payment as received in June?',
  'Grace period for the health policy ends on Monday.',
  'The Claims Team will review the documents this week.',
  'Kindly share the Excel sheet with the updated ledger.',
  'Motor Insurance renewals are due in the first week of April.',
  'Total outstanding is 1,25,000 across all branches.',
  'The Pune Branch has closed the March accounts.',
  'Please find attached the GST Invoice and the Payment Receipt.',
  'Our Finance Department approved the refund yesterday.',
  'The New Business Summary shows a rise in Health premiums.',
  'Send the Renewal Notice by Email and WhatsApp.',
  'Settlement Status: Pending Documents',
  'Hope you are doing well, thanks for the quick reply.',
  'The Annual Report for the Financial Year is ready.',
  'Check the Dashboard for the Overdue Payments chart.',
  'The Policy Schedule and the Terms are in the shared Drive.',
  'Raise a Credit Note for the cancelled endorsement.',
  'Mumbai and Delhi branches reported higher collections.',
  'kal tak payment aa jayega, tension mat lo',
  'bhai report bhej do jaldi',
  'Thanks for the update, will check and revert.',
  'Agenda: Renewals, Claims, Collections, Any Other Business',
  'The Board Meeting is on the last Friday of the Quarter.',
  'Rate the Service from One to Five.',
  'Our Head Office moved to a new address in March.',
  'Customer Support is open on Saturday till noon.',
  'Open the Inbox and approve the pending items.',
  'The Excess Premium Refund was processed through NEFT.',
];

/**
 * The FRESH set: names and templates written after the detector was tuned on the set above, and run once, unchanged. Its number is
 * the one to quote; the first set's is a development number (the detector's rules were corrected on its misses).
 */
const FRESH_PEOPLE: readonly string[] = [
  'Lhingneivah Haokip',
  'Vanlalruata Khiangte',
  'Ngozi Chukwuemeka',
  'Tadesse Bekele',
  'Akosua Boateng',
  'Sigrun Halvorsen',
  'Benedikt Hofstetter',
  'Paulina Wojcik',
  'Thandiwe Nkosi',
  'Yerlan Abenov',
  'Kenji Matsumura',
  'Ha Eun Seo',
  'Phuong Tran',
  'Somchai Wattana',
  'Rinchen Wangmo',
  'Dorji Tshering',
  'Bhanumati Senthilnathan',
  'Ezhilarasi Kandasamy',
  'Thenmozhi Arumugam',
  'Valliammai Chidambaram',
  'Purushottam Hembrom',
  'Salkhan Murmu',
  'Mahua Soren',
  'Basanti Tudu',
  'Laishram Tomba',
  'Khwairakpam Chaoba',
  'Shahnaz Andrabi',
  'Mehbooba Rather',
  'Rustom Kharas',
  'Perzen Bharucha',
  'Ilse Vandermeulen',
  'Joaquim Espinheira',
  'Mirela Popescu',
  'Gaspard Delacroix',
  'Annelies Verbruggen',
  'Oyelaran Adeyemi',
  'Kaveh Rostami',
  'Shirin Farahani',
  'Tamar Shalev',
  'Ruslan Ismailov',
];

const FRESH_ORGS: readonly string[] = [
  'Subansiri Bamboo Crafts Pvt Ltd',
  'Nilgiri Orchards Exports',
  'Chilika Seafoods Limited',
  'Jharia Coke Industries',
  'Aizawl Ginger Traders',
];

const FRESH_TEMPLATES: readonly string[] = [
  'Good morning {p}, the surveyor report is in.',
  'Kind regards,\n{p}',
  'Best regards\n{p}\nOperations',
  'Please note that Ms {p} is the new point of contact.',
  'Prof. {p} has asked for the group mediclaim quote.',
  'The claimant {p} submitted the hospital bills.',
  'Beneficiary: {p}',
  'Insured - {p}',
  'Our client {p} prefers WhatsApp over email.',
  'Remind {p} that the cheque is post-dated.',
  'I met {p} at the branch this afternoon.',
  '{p} wants the premium split into two instalments.',
  'Name: {p} | Policy: Health Gold | Due: 20 Dec',
  'Thank you, {p}, for the quick confirmation.',
  'Forwarded by {p} on behalf of the finance desk.',
  'yaar {pl} ko reminder bhej do',
  'kal {pl} ne payment confirm kiya',
  'please update {pl} on the claim status',
  'POLICY HOLDER: {pu}',
  'D/o {p}, as per the Aadhaar copy',
];

const FRESH_ORG_TEMPLATES: readonly string[] = [
  'We received a partial payment from {o} today.',
  'Renewal quote for {o} is due on the 5th.',
];

export function freshNameCases(): { readonly positives: readonly NameCase[] } {
  const listed = new Set([...NAME_WORD_LISTS.given, ...NAME_WORD_LISTS.surnames]);
  for (const n of [...FRESH_PEOPLE, ...FRESH_ORGS])
    for (const w of n.toLowerCase().split(/[\s-]+/))
      if (listed.has(w)) throw new Error(`fresh name "${n}" has a word ("${w}") in the detector's lists`);
  const positives: NameCase[] = [];
  let k = 0;
  while (positives.length < 500) {
    if (k % 10 === 4) {
      const org = FRESH_ORGS[k % FRESH_ORGS.length]!;
      positives.push({ text: apply(FRESH_ORG_TEMPLATES[k % FRESH_ORG_TEMPLATES.length]!, [], org), names: [org], heldOut: true });
    } else {
      const p = FRESH_PEOPLE[(k * 7) % FRESH_PEOPLE.length]!;
      const t = FRESH_TEMPLATES[k % FRESH_TEMPLATES.length]!;
      const shown = t.includes('{pl}') ? p.toLowerCase() : t.includes('{pu}') ? p.toUpperCase() : p;
      positives.push({ text: apply(t, [p], undefined), names: [shown], heldOut: true });
    }
    k++;
  }
  return { positives };
}

function apply(t: string, people: readonly string[], org: string | undefined): string {
  const [p, p2] = people;
  return t
    .replace('{pl}', (p ?? '').toLowerCase())
    .replace('{pu}', (p ?? '').toUpperCase())
    .replace('{p2}', p2 ?? '')
    .replace('{p}', p ?? '')
    .replace('{o}', org ?? '');
}

export interface NameCase {
  readonly text: string;
  readonly names: readonly string[];
  readonly heldOut: boolean;
}

/** The 500 positive cases and the negatives, deterministically. */
export function unseenNameCases(): { readonly positives: readonly NameCase[]; readonly negatives: readonly string[] } {
  const listed = new Set([...NAME_WORD_LISTS.given, ...NAME_WORD_LISTS.surnames]);
  for (const n of [...HELD_OUT_PEOPLE, ...HELD_OUT_ORGS])
    for (const w of n.toLowerCase().split(/[\s-]+/))
      if (listed.has(w)) throw new Error(`held-out name "${n}" has a word ("${w}") in the detector's lists`);
  const positives: NameCase[] = [];
  let k = 0;
  while (positives.length < 500) {
    const heldOut = k % 2 === 0;
    const people = heldOut ? HELD_OUT_PEOPLE : COMMON_PEOPLE;
    const kind = k % 10;
    if (kind === 9) {
      const org = HELD_OUT_ORGS[k % HELD_OUT_ORGS.length]!;
      const t = ORG_TEMPLATES[k % ORG_TEMPLATES.length]!;
      positives.push({ text: apply(t, [], org), names: [org], heldOut: true });
    } else if (kind === 7) {
      const a = people[k % people.length]!;
      const b = people[(k * 7 + 3) % people.length]!;
      const t = TWO_TEMPLATES[k % TWO_TEMPLATES.length]!;
      positives.push({ text: apply(t, [a, b], undefined), names: [a, b], heldOut });
    } else {
      const p = people[(k * 3) % people.length]!;
      const t = PERSON_TEMPLATES[k % PERSON_TEMPLATES.length]!;
      const shown = t.includes('{pl}') ? p.toLowerCase() : t.includes('{pu}') ? p.toUpperCase() : p;
      positives.push({ text: apply(t, [p], undefined), names: [shown], heldOut });
    }
    k++;
  }
  return { positives, negatives: NEGATIVES };
}

/** True when every word of `name` (where it appears in `text`) is inside a masked span. */
export function fullyMasked(text: string, name: string, spans: readonly { start: number; end: number }[]): boolean {
  const at = text.indexOf(name);
  if (at === -1) return false;
  let i = at;
  for (const w of name.split(/\s+/)) {
    const ws = text.indexOf(w, i);
    const we = ws + w.length;
    if (!spans.some((s) => s.start <= ws && s.end >= we)) return false;
    i = we;
  }
  return true;
}

export interface UnseenNamesMeasures {
  readonly sentences: number;
  readonly maskedRate: number;
  readonly heldOutMaskedRate: number;
  readonly listedMaskedRate: number;
  readonly falseMaskRate: number;
  readonly misses: readonly string[];
}

export function measureUnseenNames(set: 'development' | 'fresh' = 'development'): UnseenNamesMeasures {
  const scanner = new ProtectionScanner({ dictionary: new KnownValueDictionary(), names: true });
  const { negatives } = unseenNameCases();
  const positives = set === 'fresh' ? freshNameCases().positives : unseenNameCases().positives;
  let ok = 0;
  let held = 0;
  let heldOk = 0;
  const misses: string[] = [];
  for (const c of positives) {
    const spans = scanner.scan(c.text);
    const masked = c.names.every((n) => fullyMasked(c.text, n, spans));
    if (masked) ok++;
    else misses.push(c.text);
    if (c.heldOut) {
      held++;
      if (masked) heldOk++;
    }
  }
  const falseMasks = negatives.filter((t) => detectNames(t).length > 0).length;
  return {
    sentences: positives.length,
    maskedRate: ok / positives.length,
    heldOutMaskedRate: heldOk / held,
    listedMaskedRate: positives.length === held ? 1 : (ok - heldOk) / (positives.length - held),
    falseMaskRate: falseMasks / negatives.length,
    misses,
  };
}

export const unseenNamesSuite: Suite = {
  id: 'unseen-names',
  title: 'A2: names XO was never given, masked before a hosted call',
  async run(): Promise<SuiteResult> {
    const m = measureUnseenNames('development');
    const f = measureUnseenNames('fresh');
    const { positives, negatives } = unseenNameCases();
    const fresh = freshNameCases().positives;
    const ratio = (id: string, title: string, value: number, better: 'higher' | 'lower' = 'higher') => ({
      id: `unseen-names/${id}`,
      title,
      unit: 'ratio' as const,
      better,
      value,
    });
    return {
      suite: 'unseen-names',
      title: 'Names XO was never given, masked before a hosted call',
      uac: ['A2'],
      mode: 'deterministic',
      sets: [
        {
          id: 'unseen-names-synthetic',
          version: '1',
          provenance: 'synthetic',
          cases: positives.length + negatives.length,
          contentHash: contentHash({ positives, negatives }),
          description: `Development set: ${positives.length} sentences naming people or companies in no workspace dictionary (half held out of the detector word lists), and ${negatives.length} that name nobody. The detector's rules were corrected on its misses.`,
        },
        {
          id: 'unseen-names-fresh',
          version: '1',
          provenance: 'synthetic',
          cases: fresh.length,
          contentHash: contentHash({ fresh }),
          description: `Fresh set: ${fresh.length} sentences, every name held out of the word lists, written after the detector was tuned and run once, unchanged. Its number is the one quoted.`,
        },
      ],
      measures: [
        ratio('masked_rate', 'Fresh set: names fully masked', f.maskedRate),
        ratio('development_masked_rate', 'Development set: names fully masked', m.maskedRate),
        ratio('held_out_masked_rate', 'Development set: held-out names (in no word list) fully masked', m.heldOutMaskedRate),
        ratio('listed_masked_rate', 'Development set: common names fully masked', m.listedMaskedRate),
        ratio('false_mask_rate', 'Sentences naming nobody where something was masked', m.falseMaskRate, 'lower'),
      ],
      notes: [
        `fresh set: ${f.misses.length} of ${f.sentences} not fully masked (lower-case names in English chat with no title or cue)`,
        `development set: ${m.misses.length} of ${m.sentences} not fully masked`,
      ],
      limits: [
        'Written by the author of the detector (held-out names were not run before the set was fixed); an independently written blind set is still owed.',
        'English and Hinglish in Latin script, with Devanagari only after a title; other scripts are not measured.',
      ],
    };
  },
};
