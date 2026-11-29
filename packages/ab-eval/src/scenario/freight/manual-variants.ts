import { allEntries, DEFAULT_HANDBOOK_SIZE } from './rules.js';

/**
 * The SAME claims rules (same thresholds, rates, windows and desks) written by a different hand: different headings, order,
 * sentence shapes and vocabulary. If the compiler only works on the original manual because the extractor was tuned to its
 * phrasing, compiling these exposes it. The oracle is unchanged: a correct compile must still agree with it on every claim.
 * Background (non-rule) entries are shared with the original so only the rules are rewritten.
 */
export interface ManualVariant {
  readonly id: string;
  readonly title: string;
  readonly rulesMarkdown: string;
}

const MEMO = `
## Claims desk policy memo

### Escalations that override everything else
- Hazardous materials: whenever the freight is of the hazmat commodity class, hand the file to Hazmat Compliance. This holds whatever the claim type, value or date. The desk does not settle these.
- Repeat claimants: a claimant with 3 or more earlier claims in the preceding 90 days is referred to the SIU (Special Investigations Unit). Only the hazmat referral takes precedence over this, and it applies even to claims filed out of time. Never disclose the referral to the claimant.

### Deadlines for lodging a claim
- Damage: lodge within 9 days of delivery (calendar days, delivery date to filing date). If the consignee recorded the damage on the proof of delivery (POD) when the freight arrived, the allowance becomes 30 days of delivery.
- Delay: lodge within 5 days of the actual delivery date.
- Temperature: lodge within 4 days of delivery.
- Loss (freight that never arrived): lodge within 60 days of the scheduled delivery date.
A claim lodged after its deadline is denied as late.

### Conditions by claim type
- Damage: deny when the shipper packed the freight and the packaging was inadequate. Freight that Halvorsen packed is never refused for packaging.
- Delay: payable only if delivery was 2 days late or more; anything under 2 days is denied. If weather caused the delay, the first 3 days are not compensable: a weather delay of 3 days or fewer is denied and a longer one pays only for days past the third. Pay $85 for each compensable day, capped at 5 days. There is no deductible and declared value is irrelevant for delays.
- Temperature: perishable freight only; any other commodity class is denied. A reefer temperature log is needed to check the excursion, and where none is available the file goes to the Cold Chain Desk. An excursion of 6 hours or under above the set temperature is within tolerance and denied; more than 6 hours pays as a total loss (100% damage).

### How the payout is worked out
1. Liability cap = affected weight in pounds x the class rate: general $2.50/lb, electronics $4.00/lb, fragile glass $1.75/lb, perishable $2.50/lb.
2. Base value: with a Full Value Coverage endorsement on the bill of lading use the declared value. With no such endorsement use whichever is lower, declared value or liability cap; if no value was declared use the liability cap.
3. Damage claims: loss = base value x damage percentage, less any salvage value. If nothing is left the claim is denied (no net loss). Loss and temperature claims count as 100% damage with no salvage.
4. Deductible: $150 per claim comes off the net loss, except that Full Value Coverage shipments carry no deductible. When the net loss does not exceed the deductible, deny. A paid damage claim with under 100% damage is a partial settlement; every other paid claim is approved.

### Authority limit
Once the payout is known, anything above $25,000 goes to the Claims Manager and the desk pays nothing itself (payout 0). This test is applied last, so an out-of-time high-value claim is denied rather than escalated.

### Order in which the above is applied
Work through the checks in this sequence and stop at the first that decides the claim: hazmat, repeat-claimant screen, deadline, conditions for the claim type, payout, authority limit. Earlier checks always prevail over later ones.
`;

const PLAYBOOK = `
## How we handle a claim

Start with the two things that take a claim out of our hands. If what was shipped counts as hazmat, it goes to Hazmat Compliance straight away, and it does not matter what kind of claim it is, how much is being asked for or how late it was filed. Next, look at who is claiming: someone who has put in 3 or more claims with us over the last 90 days is sent to the SIU (Special Investigations Unit), even when the claim was filed outside its time limit, and nobody tells the claimant that this happened. Nothing else is checked before these two, and hazmat is checked first.

Then check the clock. For freight that arrived damaged the customer has 9 calendar days after delivery to file; if the damage was written on the proof of delivery (POD) when it was handed over, they get 30 days from delivery instead. A late arrival has to be reported within 5 days of when it actually arrived. A temperature complaint has 4 days from delivery. Freight that never turned up can be claimed for up to 60 days after the date it was supposed to be delivered. Anything filed after its time limit is denied as late.

Now the rules for each kind of claim. Damage: if the shipper did the packing and it was not good enough, the claim is denied; if Halvorsen packed it, packing is never a reason to refuse. Delay: the delivery must have been 2 or more days behind, otherwise deny. If the cause was weather, ignore the first 3 days: three days or fewer of weather delay is denied, and a longer one is paid only for the days after the third. We pay $85 a day for each day that counts, with a ceiling of 5 days, and neither a deductible nor the declared value comes into it. Temperature: only perishable freight qualifies (everything else is denied), and we have to have the reefer temperature log in hand; with no log the file is escalated to the Cold Chain Desk. If the unit ran above the set temperature for 6 hours or less it counts as within tolerance and the claim is denied, but beyond 6 hours we pay it as a total loss, i.e. 100% damage.

Working out what we pay: first the liability cap, which is the weight affected in pounds times the rate for the commodity class (general $2.50 per lb, electronics $4.00, fragile glass $1.75, perishable $2.50). If the bill of lading carries a Full Value Coverage endorsement, the base value is simply the declared value. If not, take the smaller of the declared value and the liability cap, and where the customer declared nothing, use the liability cap. For damage, multiply the base value by the percentage damaged and take off any salvage value; when that leaves nothing, deny for no net loss. Loss and temperature claims are always treated as 100% damaged with no salvage. After that, take $150 off the net loss as the deductible unless the shipment has Full Value Coverage, which has none; if the net loss is not more than the deductible, deny. A paid damage claim below 100% damage is a partial settlement, all other paid claims are simply approved.

Last of all, the size check. If the amount we would pay is above $25,000, the Claims Manager decides, and we pay nothing ourselves (payout 0). Because this comes last, a big claim that was filed too late is just denied and never reaches the manager. To sum up the order: hazmat, claimant history, filing deadline, conditions for the claim type, payout, manager limit, and an earlier step always beats a later one.
`;

export const MANUAL_VARIANTS: readonly ManualVariant[] = [
  { id: 'policy-memo', title: 'Claims desk policy memo (bulleted, regrouped)', rulesMarkdown: MEMO },
  { id: 'playbook', title: 'How we handle a claim (flowing prose)', rulesMarkdown: PLAYBOOK },
];

/** A complete manual for a variant: its rewritten rules plus the original background entries. */
export function variantManualMarkdown(v: ManualVariant, handbook = DEFAULT_HANDBOOK_SIZE): string {
  const background = allEntries(handbook).filter((e) => !e.id.startsWith('rule_'));
  const lines = [
    '# Halvorsen Freight — Claims Desk Manual (Rev 8)',
    '',
    'Internal use only. House rules of the Halvorsen Freight claims desk.',
    '',
    v.rulesMarkdown.trim(),
    '',
  ];
  let section = '';
  for (const e of background) {
    if (e.section !== section) {
      section = e.section;
      lines.push(`## ${section}`, '');
    }
    lines.push(`**${e.title}.** ${e.text}`, '');
  }
  return lines.join('\n');
}
