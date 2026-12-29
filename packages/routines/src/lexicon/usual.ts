/**
 * ADR 0168 — what people often put on a list for a situation any business has, as tiles to tap where somebody asks for a checklist and names no steps. They are
 * offered as ideas and say so: none of them is on the list until a person taps it.
 */
export interface Usual {
  readonly id: string;
  readonly called: string;
  readonly said: RegExp;
  /** For each new one, where it is not said how often. */
  readonly each?: string;
  readonly steps: readonly string[];
}
export const USUAL: readonly Usual[] = [
  {
    id: 'closing',
    called: 'Closing',
    said: /\bclos(?:e|ing)\b|\block(?:ing)? up\b|\bend of (?:the )?(?:day|shift)\b|\bevening\b/i,
    steps: [
      'Windows and back door closed',
      'Machines switched off',
      'Surfaces wiped',
      'Rubbish taken out',
      'number|Money counted',
      'Lights off',
      'Alarm set',
      'photo|Photo of how it was left',
      'words|Anything the next person has to know?',
    ],
  },
  {
    id: 'opening',
    called: 'Opening',
    said: /\bopen(?:ing)?\b|\bstart of (?:the )?(?:day|shift)\b|\bmorning\b/i,
    steps: [
      'Alarm off, doors unlocked',
      'Lights and heating on',
      'Machines switched on',
      'Entrance and walkways clear',
      'number:°C|Fridge temperature',
      'number|Money in the till',
      'photo|Photo of the entrance',
      'yes_no|Anything left over from yesterday?',
    ],
  },
  {
    id: 'joining',
    called: 'New colleague',
    said: /\bonboard\w*\b|\bnew (?:colleague|employee|staff|starter|hire|member|joiner|person|team member|volunteer|intern|trainee)s?\b|\bfirst (?:day|week)\b/i,
    each: 'new colleague',
    steps: [
      'Contract signed',
      'Key or badge handed over',
      'Accounts created',
      'Shown around the building',
      'Introduced to everybody',
      'Emergency exits and first aid shown',
      'Working hours and breaks explained',
      'words|Name of the person to ask',
      'Talk after the first week',
    ],
  },
  {
    id: 'leaving',
    called: 'Somebody leaves',
    said: /\boffboard\w*\b|\b(?:leaves?|leaving|leaver|last day)\b.*\b(?:colleague|employee|staff|team|person|somebody|someone|member)\b|\b(?:colleague|employee|staff|person|somebody|someone|member) (?:leaves|is leaving|leaving)\b|\blast day\b/i,
    each: 'person who leaves',
    steps: [
      'Key or badge handed back',
      'Accounts closed',
      'Open work handed over',
      'Devices handed back',
      'Passwords changed that were shared',
      'Farewell planned',
      'words|What should the next one know?',
    ],
  },
  {
    id: 'customer',
    called: 'New customer',
    said: /\bnew (?:customer|client|member|guest|tenant|patient|student|supplier|partner)s?\b/i,
    each: 'new customer',
    steps: [
      'Contact details written down',
      'words|What they need in one sentence',
      'Agreement signed',
      'Welcome message sent',
      'Person to call named',
      'First date agreed',
      'Asked after two weeks how it goes',
    ],
  },
  {
    id: 'event',
    called: 'Before the event',
    said: /\bevents?\b|\b(?:wedding|party|fair|market|concert|workshop|conference|exhibition|meeting room|course|class|tour)\b/i,
    each: 'event',
    steps: [
      'Place confirmed',
      'Helpers know their times',
      'Things packed and counted',
      'Sound, light and power tested',
      'Signs hung up',
      'number|Number of guests expected',
      'Emergency exits clear',
      'photo|Photo when everything is set up',
    ],
  },
  {
    id: 'handover',
    called: 'Handover',
    said: /\bhand-?over\b|\bshift change\b|\bhanding over\b/i,
    steps: [
      'words|What was finished',
      'words|What is still open',
      'yes_no|Anything out of order?',
      'Keys handed over',
      'number|Money handed over',
      'words|Who has to be called back',
    ],
  },
  {
    id: 'machine',
    called: 'Machine check',
    said: /\b(?:machines?|equipment|vehicles?|vans?|cars?|trucks?|bikes?|tools?|devices?|engine|maintenance|inspection|service)\b/i,
    steps: [
      'yes_no|Any damage to be seen?',
      'Clean',
      'Oil, water and battery level looked at',
      'yes_no|Unusual noise?',
      'number|Counter or mileage',
      'Safety parts in place',
      'photo|Photo of the whole of it',
      'words|Next service due on',
    ],
  },
  {
    id: 'cleaning',
    called: 'Cleaning',
    said: /\bclean(?:ing)?\b|\btidy(?:ing)?\b|\bhygiene\b/i,
    steps: [
      'Floors swept and mopped',
      'Surfaces wiped',
      'Bins emptied',
      'Bathroom cleaned',
      'Paper and soap refilled',
      'Handles and switches wiped',
      'photo|Photo when done',
      'yes_no|Anything broken or running out?',
    ],
  },
  {
    id: 'away',
    called: 'Before the trip',
    said: /\b(?:trip|travel|journey|holiday|leaving the house|delivery round|site visit)\b/i,
    each: 'trip',
    steps: [
      'Tickets and papers packed',
      'Phone and charger packed',
      'Address and times written down',
      'Somebody knows where you are',
      'Out-of-office note set',
      'number|Mileage at the start',
    ],
  },
];
/** Before the bar: what the step is answered with, and its unit; nothing for a tick. What nearly every list is better for, where none of the above fits. */
export const ANY: readonly string[] = [
  'Everything needed is at hand',
  'Checked by a second person',
  'photo|Photo when done',
  'number|Number counted',
  'Put back where it belongs',
  'words|Anything somebody has to know?',
];
