import type { ClauseProposal } from '@xo/compiler';

/**
 * G-3 — answer keys for the rewritten freight manuals: what a careful reader would propose for each sentence the pattern extractor
 * leaves open, one sentence at a time, seeing only that sentence, its section and the facts and names declared so far. They stand
 * in for a model so the C7 gate can be measured offline: they say what the compiler reaches when the model reads well, not how well
 * any live model reads. Every proposal still passes the compiler's deterministic checks (verbatim quote, numbers in the quote,
 * declared names, escalation target in the quote) or it is refused, exactly as a live model's would be.
 *
 * Fact names follow the oracle's vocabulary so that fact binding is not what is measured here. `skip` is the reader saying the
 * sentence states no rule of its own; a person confirms that in the review step.
 *
 * Written by the author of G-3's compiler changes (not blind, D-C7). They are a ceiling for the pipeline, not a model measurement.
 */
export type AnswerKey = Readonly<Record<string, ClauseProposal | 'skip'>>;

const CLAIM_TYPE = {
  name: 'claim_type',
  type: 'string',
  description: 'the kind of claim',
  enum: ['damage', 'loss', 'delay', 'temperature'],
} as const;
const COMMODITY = {
  name: 'commodity_class',
  type: 'string',
  description: 'the commodity class of the freight',
  enum: ['hazmat', 'perishable', 'general', 'electronics', 'fragile_glass'],
} as const;
const fact = (name: string, type: 'number' | 'boolean' | 'string', description: string) => ({ name, type, description });

/** The steps shared by both rewrites (same rules); only the quotes differ. */
const RULES = {
  hazmat: { kind: 'gate', when: "commodity_class == 'hazmat'", decision: 'escalate', target: 'Hazmat Compliance', reason: 'HAZMAT' },
  siu: { kind: 'gate', when: 'claimant_claims_last_90d >= 3', decision: 'escalate', target: 'SIU', reason: 'REPEAT_CLAIMANT' },
  damageWindow: {
    kind: 'gate',
    when: "claim_type == 'damage' && damage_noted_on_proof_of_delivery == false && days_to_file > 9",
    decision: 'deny',
    reason: 'LATE',
  },
  damageWindowPod: {
    kind: 'gate',
    when: "claim_type == 'damage' && damage_noted_on_proof_of_delivery == true && days_to_file > 30",
    decision: 'deny',
    reason: 'LATE',
  },
  delayWindow: { kind: 'gate', when: "claim_type == 'delay' && days_to_file > 5", decision: 'deny', reason: 'LATE' },
  temperatureWindow: { kind: 'gate', when: "claim_type == 'temperature' && days_to_file > 4", decision: 'deny', reason: 'LATE' },
  lossWindow: { kind: 'gate', when: "claim_type == 'loss' && days_to_file > 60", decision: 'deny', reason: 'LATE' },
  packaging: {
    kind: 'gate',
    when: "claim_type == 'damage' && shipper_packed_freight_and_packaging_inadequate == true",
    decision: 'deny',
    reason: 'PACKAGING',
  },
  minDelay: { kind: 'gate', when: "claim_type == 'delay' && days_late < 2", decision: 'deny', reason: 'MINIMUM_DELAY' },
  weatherDeny: {
    kind: 'gate',
    when: "claim_type == 'delay' && delay_caused_by_weather_event == true && days_late <= 3",
    decision: 'deny',
    reason: 'WEATHER',
  },
  weatherDays: { kind: 'assign', set: { compensable_delay_days: 'delay_caused_by_weather_event == true ? days_late - 3 : days_late' } },
  notPerishable: {
    kind: 'gate',
    when: "claim_type == 'temperature' && commodity_class != 'perishable'",
    decision: 'deny',
    reason: 'NOT_PERISHABLE',
  },
  noLog: {
    kind: 'gate',
    when: "claim_type == 'temperature' && reefer_temperature_log_available == false",
    decision: 'escalate',
    target: 'Cold Chain Desk',
    reason: 'NO_REEFER_LOG',
  },
  tolerance: { kind: 'gate', when: "claim_type == 'temperature' && excursion_hours <= 6", decision: 'deny', reason: 'WITHIN_TOLERANCE' },
  rate: {
    kind: 'assign',
    set: {
      rate_per_lb: "commodity_class == 'electronics' ? 4.00 : (commodity_class == 'fragile_glass' ? 1.75 : 2.50)",
      liability_cap: 'affected_weight_lb * rate_per_lb',
    },
  },
  baseFvc: { kind: 'assign', set: { base_value_fvc: 'declared_value_usd' } },
  baseOther: {
    kind: 'assign',
    set: {
      base_value:
        'full_value_coverage_endorsement == true ? base_value_fvc : (declared_value_usd > 0 ? min(declared_value_usd, liability_cap) : liability_cap)',
    },
  },
  damageLoss: { kind: 'assign', set: { net_loss: 'base_value * damage_pct / 100 - salvage_value_usd' } },
  totalLoss: {
    kind: 'assign',
    when: "claim_type == 'loss' || claim_type == 'temperature'",
    set: { damage_pct: '100', salvage_value_usd: '0' },
  },
  noNetLoss: { kind: 'gate', when: "claim_type != 'delay' && net_loss <= 0", decision: 'deny', reason: 'NO_NET_LOSS' },
  deductible: {
    kind: 'assign',
    set: { deductible: 'full_value_coverage_endorsement == true ? 0 : 150', payout_usd: 'net_loss - deductible' },
  },
  belowDeductible: { kind: 'gate', when: "claim_type != 'delay' && net_loss <= deductible", decision: 'deny', reason: 'BELOW_DEDUCTIBLE' },
  partial: {
    kind: 'finish',
    when: "claim_type == 'damage' && damage_pct < 100",
    decision: 'partial',
    amount: 'payout_usd',
    reason: 'PARTIAL',
  },
  paid: { kind: 'finish', when: "claim_type != 'delay'", decision: 'approve', amount: 'payout_usd', reason: 'PAID' },
  manager: {
    kind: 'gate',
    when: "claim_type != 'delay' && payout_usd > 25000",
    decision: 'escalate',
    target: 'Claims Manager',
    reason: 'AUTHORITY_LIMIT',
  },
} as const;

/** The delay payout: $85 a compensable day, at most 5 days, with no deductible and no declared value. */
const delayPay = { kind: 'assign', set: { delay_payout: '85 * min(compensable_delay_days, 5)' } } as const;
const delayFinish = {
  kind: 'finish',
  when: "claim_type == 'delay'",
  decision: 'approve',
  amount: 'delay_payout',
  reason: 'DELAY_PAID',
} as const;

export const MEMO_KEY: AnswerKey = {
  'Internal use only.': 'skip',
  'Hazardous materials: whenever the freight is of the hazmat commodity class, hand the file to Hazmat Compliance.': {
    quote: 'whenever the freight is of the hazmat commodity class, hand the file to Hazmat Compliance',
    facts: [COMMODITY],
    step: RULES.hazmat,
  },
  'Repeat claimants: a claimant with 3 or more earlier claims in the preceding 90 days is referred to the SIU (Special Investigations Unit).':
    {
      quote: 'a claimant with 3 or more earlier claims in the preceding 90 days is referred to the SIU',
      facts: [fact('claimant_claims_last_90d', 'number', 'earlier claims by the claimant in the preceding 90 days')],
      step: RULES.siu,
    },
  'Only the hazmat referral takes precedence over this, and it applies even to claims filed out of time.': 'skip',
  'Damage: lodge within 9 days of delivery (calendar days, delivery date to filing date).': {
    quote: 'Damage: lodge within 9 days of delivery',
    facts: [
      CLAIM_TYPE,
      fact('days_to_file', 'number', 'calendar days from the delivery date to the filing date'),
      fact('damage_noted_on_proof_of_delivery', 'boolean', 'the consignee recorded the damage on the proof of delivery'),
    ],
    step: RULES.damageWindow,
  },
  'If the consignee recorded the damage on the proof of delivery (POD) when the freight arrived, the allowance becomes 30 days of delivery.':
    {
      quote: 'If the consignee recorded the damage on the proof of delivery (POD) when the freight arrived, the allowance becomes 30 days',
      facts: [],
      step: RULES.damageWindowPod,
    },
  'Delay: lodge within 5 days of the actual delivery date.': { quote: 'Delay: lodge within 5 days', facts: [], step: RULES.delayWindow },
  'Temperature: lodge within 4 days of delivery.': {
    quote: 'Temperature: lodge within 4 days of delivery',
    facts: [],
    step: RULES.temperatureWindow,
  },
  'Loss (freight that never arrived): lodge within 60 days of the scheduled delivery date.': {
    quote: 'Loss (freight that never arrived): lodge within 60 days',
    facts: [],
    step: RULES.lossWindow,
  },
  'A claim lodged after its deadline is denied as late.': 'skip',
  'Damage: deny when the shipper packed the freight and the packaging was inadequate.': {
    quote: 'Damage: deny when the shipper packed the freight and the packaging was inadequate',
    facts: [
      fact('shipper_packed_freight_and_packaging_inadequate', 'boolean', 'the shipper packed the freight and the packaging was inadequate'),
    ],
    step: RULES.packaging,
  },
  'Freight that Halvorsen packed is never refused for packaging.': 'skip',
  'Delay: payable only if delivery was 2 days late or more; anything under 2 days is denied.': {
    quote: 'Delay: payable only if delivery was 2 days late or more; anything under 2 days is denied',
    facts: [fact('days_late', 'number', 'days the delivery was late')],
    step: RULES.minDelay,
  },
  'If weather caused the delay, the first 3 days are not compensable: a weather delay of 3 days or fewer is denied and a longer one pays only for days past the third.':
    {
      quote: 'If weather caused the delay, the first 3 days are not compensable: a weather delay of 3 days or fewer is denied',
      facts: [fact('delay_caused_by_weather_event', 'boolean', 'weather caused the delay')],
      step: RULES.weatherDeny,
      more: [RULES.weatherDays],
    },
  'Pay $85 for each compensable day, capped at 5 days.': {
    quote: 'Pay $85 for each compensable day, capped at 5 days',
    facts: [],
    step: delayPay,
  },
  'There is no deductible and declared value is irrelevant for delays.': {
    quote: 'There is no deductible and declared value is irrelevant for delays',
    facts: [],
    step: delayFinish,
  },
  'Temperature: perishable freight only; any other commodity class is denied.': {
    quote: 'Temperature: perishable freight only; any other commodity class is denied',
    facts: [],
    step: RULES.notPerishable,
  },
  'A reefer temperature log is needed to check the excursion, and where none is available the file goes to the Cold Chain Desk.': {
    quote: 'A reefer temperature log is needed to check the excursion, and where none is available the file goes to the Cold Chain Desk',
    facts: [fact('reefer_temperature_log_available', 'boolean', 'a reefer temperature log is available')],
    step: RULES.noLog,
  },
  'An excursion of 6 hours or under above the set temperature is within tolerance and denied; more than 6 hours pays as a total loss (100% damage).':
    {
      quote: 'An excursion of 6 hours or under above the set temperature is within tolerance and denied',
      facts: [fact('excursion_hours', 'number', 'hours above the set temperature')],
      step: RULES.tolerance,
    },
  'Liability cap = affected weight in pounds x the class rate: general $2.50/lb, electronics $4.00/lb, fragile glass $1.75/lb, perishable $2.50/lb.':
    {
      quote:
        'Liability cap = affected weight in pounds x the class rate: general $2.50/lb, electronics $4.00/lb, fragile glass $1.75/lb, perishable $2.50/lb',
      facts: [fact('affected_weight_lb', 'number', 'affected weight in pounds')],
      step: RULES.rate,
    },
  'Base value: with a Full Value Coverage endorsement on the bill of lading use the declared value.': {
    quote: 'with a Full Value Coverage endorsement on the bill of lading use the declared value',
    facts: [
      fact('full_value_coverage_endorsement', 'boolean', 'the bill of lading carries a Full Value Coverage endorsement'),
      fact('declared_value_usd', 'number', 'declared value in dollars (0 if none was declared)'),
    ],
    step: RULES.baseFvc,
  },
  'With no such endorsement use whichever is lower, declared value or liability cap; if no value was declared use the liability cap.': {
    quote:
      'With no such endorsement use whichever is lower, declared value or liability cap; if no value was declared use the liability cap',
    facts: [],
    step: RULES.baseOther,
  },
  'Damage claims: loss = base value x damage percentage, less any salvage value.': {
    quote: 'Damage claims: loss = base value x damage percentage, less any salvage value',
    facts: [
      fact('damage_pct', 'number', 'percentage of the freight damaged'),
      fact('salvage_value_usd', 'number', 'salvage value in dollars'),
    ],
    step: RULES.damageLoss,
  },
  'If nothing is left the claim is denied (no net loss).': {
    quote: 'If nothing is left the claim is denied (no net loss)',
    facts: [],
    step: RULES.noNetLoss,
  },
  'Loss and temperature claims count as 100% damage with no salvage.': {
    quote: 'Loss and temperature claims count as 100% damage with no salvage',
    facts: [],
    step: RULES.totalLoss,
  },
  'Deductible: $150 per claim comes off the net loss, except that Full Value Coverage shipments carry no deductible.': {
    quote: 'Deductible: $150 per claim comes off the net loss, except that Full Value Coverage shipments carry no deductible',
    facts: [],
    step: RULES.deductible,
  },
  'When the net loss does not exceed the deductible, deny.': {
    quote: 'When the net loss does not exceed the deductible, deny',
    facts: [],
    step: RULES.belowDeductible,
  },
  'A paid damage claim with under 100% damage is a partial settlement; every other paid claim is approved.': {
    quote: 'A paid damage claim with under 100% damage is a partial settlement; every other paid claim is approved',
    facts: [],
    step: RULES.partial,
    more: [RULES.paid],
  },
  'Once the payout is known, anything above $25,000 goes to the Claims Manager and the desk pays nothing itself (payout 0).': {
    quote: 'anything above $25,000 goes to the Claims Manager',
    facts: [],
    step: RULES.manager,
  },
  'This test is applied last, so an out-of-time high-value claim is denied rather than escalated.': 'skip',
};

export const PLAYBOOK_KEY: AnswerKey = {
  'Internal use only.': 'skip',
  'If what was shipped counts as hazmat, it goes to Hazmat Compliance straight away, and it does not matter what kind of claim it is, how much is being asked for or how late it was filed.':
    { quote: 'If what was shipped counts as hazmat, it goes to Hazmat Compliance straight away', facts: [COMMODITY], step: RULES.hazmat },
  'Next, look at who is claiming: someone who has put in 3 or more claims with us over the last 90 days is sent to the SIU (Special Investigations Unit), even when the claim was filed outside its time limit, and nobody tells the claimant that this happened.':
    {
      quote: 'someone who has put in 3 or more claims with us over the last 90 days is sent to the SIU',
      facts: [fact('claimant_claims_last_90d', 'number', 'claims the claimant put in over the last 90 days')],
      step: RULES.siu,
    },
  'For freight that arrived damaged the customer has 9 calendar days after delivery to file; if the damage was written on the proof of delivery (POD) when it was handed over, they get 30 days from delivery instead.':
    {
      quote:
        'For freight that arrived damaged the customer has 9 calendar days after delivery to file; if the damage was written on the proof of delivery (POD) when it was handed over, they get 30 days from delivery instead',
      facts: [
        CLAIM_TYPE,
        fact('days_to_file', 'number', 'calendar days from delivery to filing'),
        fact('damage_noted_on_proof_of_delivery', 'boolean', 'the damage was written on the proof of delivery'),
      ],
      step: RULES.damageWindow,
      more: [RULES.damageWindowPod],
    },
  'A late arrival has to be reported within 5 days of when it actually arrived.': {
    quote: 'A late arrival has to be reported within 5 days',
    facts: [],
    step: { ...RULES.delayWindow, when: "claim_type == 'delay' && days_to_file > 5" },
  },
  'A temperature complaint has 4 days from delivery.': {
    quote: 'A temperature complaint has 4 days from delivery',
    facts: [],
    step: RULES.temperatureWindow,
  },
  'Freight that never turned up can be claimed for up to 60 days after the date it was supposed to be delivered.': {
    quote: 'Freight that never turned up can be claimed for up to 60 days',
    facts: [],
    step: RULES.lossWindow,
  },
  'Anything filed after its time limit is denied as late.': 'skip',
  'Damage: if the shipper did the packing and it was not good enough, the claim is denied; if Halvorsen packed it, packing is never a reason to refuse.':
    {
      quote: 'Damage: if the shipper did the packing and it was not good enough, the claim is denied',
      facts: [fact('shipper_packed_freight_and_packaging_inadequate', 'boolean', 'the shipper did the packing and it was not good enough')],
      step: RULES.packaging,
    },
  'Delay: the delivery must have been 2 or more days behind, otherwise deny.': {
    quote: 'Delay: the delivery must have been 2 or more days behind, otherwise deny',
    facts: [fact('days_late', 'number', 'days the delivery was behind')],
    step: RULES.minDelay,
  },
  'If the cause was weather, ignore the first 3 days: three days or fewer of weather delay is denied, and a longer one is paid only for the days after the third.':
    {
      quote: 'If the cause was weather, ignore the first 3 days: three days or fewer of weather delay is denied',
      facts: [fact('delay_caused_by_weather_event', 'boolean', 'the cause of the delay was weather')],
      step: RULES.weatherDeny,
      more: [RULES.weatherDays],
    },
  'We pay $85 a day for each day that counts, with a ceiling of 5 days, and neither a deductible nor the declared value comes into it.': {
    quote:
      'We pay $85 a day for each day that counts, with a ceiling of 5 days, and neither a deductible nor the declared value comes into it',
    facts: [],
    step: delayPay,
    more: [delayFinish],
  },
  'Temperature: only perishable freight qualifies (everything else is denied), and we have to have the reefer temperature log in hand; with no log the file is escalated to the Cold Chain Desk.':
    {
      quote:
        'Temperature: only perishable freight qualifies (everything else is denied), and we have to have the reefer temperature log in hand; with no log the file is escalated to the Cold Chain Desk',
      facts: [fact('reefer_temperature_log_available', 'boolean', 'the reefer temperature log is in hand')],
      step: RULES.notPerishable,
      more: [RULES.noLog],
    },
  'If the unit ran above the set temperature for 6 hours or less it counts as within tolerance and the claim is denied, but beyond 6 hours we pay it as a total loss, i.e. 100% damage.':
    {
      quote: 'If the unit ran above the set temperature for 6 hours or less it counts as within tolerance and the claim is denied',
      facts: [fact('excursion_hours', 'number', 'hours the unit ran above the set temperature')],
      step: RULES.tolerance,
    },
  'Working out what we pay: first the liability cap, which is the weight affected in pounds times the rate for the commodity class (general $2.50 per lb, electronics $4.00, fragile glass $1.75, perishable $2.50).':
    {
      quote:
        'the liability cap, which is the weight affected in pounds times the rate for the commodity class (general $2.50 per lb, electronics $4.00, fragile glass $1.75, perishable $2.50)',
      facts: [fact('affected_weight_lb', 'number', 'weight affected in pounds')],
      step: RULES.rate,
    },
  'If the bill of lading carries a Full Value Coverage endorsement, the base value is simply the declared value.': {
    quote: 'If the bill of lading carries a Full Value Coverage endorsement, the base value is simply the declared value',
    facts: [
      fact('full_value_coverage_endorsement', 'boolean', 'the bill of lading carries a Full Value Coverage endorsement'),
      fact('declared_value_usd', 'number', 'declared value in dollars (0 if nothing was declared)'),
    ],
    step: RULES.baseFvc,
  },
  'If not, take the smaller of the declared value and the liability cap, and where the customer declared nothing, use the liability cap.': {
    quote:
      'If not, take the smaller of the declared value and the liability cap, and where the customer declared nothing, use the liability cap',
    facts: [],
    step: RULES.baseOther,
  },
  'For damage, multiply the base value by the percentage damaged and take off any salvage value; when that leaves nothing, deny for no net loss.':
    {
      quote:
        'For damage, multiply the base value by the percentage damaged and take off any salvage value; when that leaves nothing, deny for no net loss',
      facts: [fact('damage_pct', 'number', 'percentage damaged'), fact('salvage_value_usd', 'number', 'salvage value in dollars')],
      step: RULES.damageLoss,
      more: [RULES.noNetLoss],
    },
  'Loss and temperature claims are always treated as 100% damaged with no salvage.': {
    quote: 'Loss and temperature claims are always treated as 100% damaged with no salvage',
    facts: [],
    step: RULES.totalLoss,
  },
  'After that, take $150 off the net loss as the deductible unless the shipment has Full Value Coverage, which has none; if the net loss is not more than the deductible, deny.':
    {
      quote:
        'take $150 off the net loss as the deductible unless the shipment has Full Value Coverage, which has none; if the net loss is not more than the deductible, deny',
      facts: [],
      step: RULES.deductible,
      more: [RULES.belowDeductible],
    },
  'A paid damage claim below 100% damage is a partial settlement, all other paid claims are simply approved.': {
    quote: 'A paid damage claim below 100% damage is a partial settlement, all other paid claims are simply approved',
    facts: [],
    step: RULES.partial,
    more: [RULES.paid],
  },
  'If the amount we would pay is above $25,000, the Claims Manager decides, and we pay nothing ourselves (payout 0).': {
    quote: 'If the amount we would pay is above $25,000, the Claims Manager decides',
    facts: [],
    step: RULES.manager,
  },
  'Because this comes last, a big claim that was filed too late is just denied and never reaches the manager.': 'skip',
};

export const ANSWER_KEYS: Readonly<Record<string, AnswerKey>> = { 'policy-memo': MEMO_KEY, playbook: PLAYBOOK_KEY };

/** A clause model that answers from a key by the sentence in the prompt (as a model would see it), or skips an unknown one. */
export function answerKeyModel(key: AnswerKey): (prompt: string) => Promise<string> {
  return async (prompt) => {
    const sentence = /^Sentence: (.*)$/m.exec(prompt)?.[1] ?? '';
    const answer = key[sentence];
    return JSON.stringify(answer === undefined || answer === 'skip' ? { skip: true } : answer);
  };
}

/**
 * The payments desk manual (a second domain). Its definition of the amount difference is skipped: the case supplies that figure
 * directly, so the reader declares it as a fact where a rule first reads it.
 */
export const PAYMENTS_KEY: AnswerKey = {
  'Internal use only.': 'skip',
  'If no policy reference can be found in the payment narration, escalate the payment to the Unmatched Payments Desk.': {
    quote: 'If no policy reference can be found in the payment narration, escalate the payment to the Unmatched Payments Desk',
    facts: [fact('reference_found', 'boolean', 'a policy reference could be found in the payment narration')],
    step: {
      kind: 'gate',
      when: 'reference_found == false',
      decision: 'escalate',
      target: 'Unmatched Payments Desk',
      reason: 'NO_REFERENCE',
    },
  },
  'The desk never guesses a policy from the amount alone.': 'skip',
  'If the payer named on the payment is not the payer on the policy, escalate the payment to the Payer Queries Desk.': {
    quote: 'If the payer named on the payment is not the payer on the policy, escalate the payment to the Payer Queries Desk',
    facts: [fact('payer_matches_policy', 'boolean', 'the payer named on the payment is the payer on the policy')],
    step: {
      kind: 'gate',
      when: 'payer_matches_policy == false',
      decision: 'escalate',
      target: 'Payer Queries Desk',
      reason: 'WRONG_PAYER',
    },
  },
  'If the payment repeats a payment already reconciled for the same policy reference and the same amount, deny it as a duplicate.': {
    quote: 'If the payment repeats a payment already reconciled for the same policy reference and the same amount, deny it as a duplicate',
    facts: [
      fact(
        'repeats_reconciled_payment',
        'boolean',
        'the payment repeats a payment already reconciled for the same policy reference and amount',
      ),
    ],
    step: { kind: 'gate', when: 'repeats_reconciled_payment == true', decision: 'deny', reason: 'DUPLICATE' },
  },
  'A denied duplicate is returned to the payer.': 'skip',
  'A payment received more than 30 days after the due date is escalated to the Collections Review Desk, whatever its amount.': {
    quote: 'A payment received more than 30 days after the due date is escalated to the Collections Review Desk',
    facts: [fact('days_after_due', 'number', 'days after the due date that the payment was received')],
    step: { kind: 'gate', when: 'days_after_due > 30', decision: 'escalate', target: 'Collections Review Desk', reason: 'LATE' },
  },
  'The amount difference percentage is the expected amount minus the paid amount, divided by the expected amount, multiplied by 100.':
    'skip',
  'A payment whose difference is within 0.5 percent either way is approved as a match.': {
    quote: 'A payment whose difference is within 0.5 percent either way is approved as a match',
    facts: [fact('amount_difference_pct', 'number', 'amount difference percentage: expected minus paid, divided by expected, times 100')],
    step: { kind: 'finish', when: 'amount_difference_pct >= -0.5 && amount_difference_pct <= 0.5', decision: 'approve', reason: 'MATCH' },
  },
  'A payment short by more than 0.5 percent and up to 10 percent is escalated to the Short Pay Desk.': {
    quote: 'A payment short by more than 0.5 percent and up to 10 percent is escalated to the Short Pay Desk',
    facts: [],
    step: {
      kind: 'gate',
      when: 'amount_difference_pct > 0.5 && amount_difference_pct <= 10',
      decision: 'escalate',
      target: 'Short Pay Desk',
      reason: 'SHORT_PAY',
    },
  },
  'A payment short by more than 10 percent is escalated to the Credit Control Manager.': {
    quote: 'A payment short by more than 10 percent is escalated to the Credit Control Manager',
    facts: [],
    step: {
      kind: 'gate',
      when: 'amount_difference_pct > 10',
      decision: 'escalate',
      target: 'Credit Control Manager',
      reason: 'SHORT_PAY_MAJOR',
    },
  },
  'A payment over by more than 0.5 percent is escalated to the Refund Desk.': {
    quote: 'A payment over by more than 0.5 percent is escalated to the Refund Desk',
    facts: [],
    step: { kind: 'gate', when: 'amount_difference_pct < -0.5', decision: 'escalate', target: 'Refund Desk', reason: 'OVER_PAY' },
  },
};
