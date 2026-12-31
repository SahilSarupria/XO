/**
 * P-6 — everything the public site says. Every statement about what XO does is a `Claim`: its text, and the capability-register
 * rows (`evaluation/capabilities.json`) that back it. The build refuses a claim whose rows are unknown or below "tested", and
 * the test refuses a page paragraph that is neither a claim nor marked as plain copy (a label, a legal placeholder, sample data
 * or a price). Change what the site says here, not in the HTML.
 */

export interface Claim {
  readonly text: string;
  /** Register ids at "tested" or above. */
  readonly backedBy: readonly string[];
}

export interface Example {
  readonly id: 'payments' | 'freight' | 'certificates';
  readonly industry: string;
  readonly title: string;
  readonly summary: Claim;
  /** A made-up policy passage; the highlighted phrases are what became checks. Use [[…]] to mark a highlight. */
  readonly excerpt: string;
  readonly excerptSource: string;
  readonly steps: readonly string[];
  readonly stepsClaim: Claim;
  readonly table: { readonly caption: string; readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] };
}

export const SITE = {
  name: 'XO',
  /** The one sentence. */
  promise: {
    text: 'XO reads the procedures your team already follows and runs them: it checks each case against your rules, asks a person before anything goes out, and keeps a record of why.',
    backedBy: ['capabilities.rule-extraction', 'execute.batch-approval', 'execute.evidence'],
  } satisfies Claim,
  sub: {
    text: 'Start from the documents you have: a procedure manual, a spreadsheet of clients, a rate sheet. XO proposes the work; a person approves it.',
    backedBy: ['understand.source-roles', 'compose.intent', 'execute.batch-approval'],
  } satisfies Claim,
  hero: {
    excerpt:
      'Match each bank credit to an open invoice [[by its reference]]. If the amount [[differs by more than 2%]], hold it and ask the account owner. [[Never match one credit to two invoices.]]',
    excerptSource: 'Payments procedure, section 4 (sample)',
    checks: [
      'Pair credit and invoice by reference',
      'Hold when the amount is off by more than 2%; ask the owner',
      'One credit, one invoice, always',
    ],
    claim: {
      text: 'Each rule in the passage becomes a check that runs the same way every time. A sentence XO cannot read with confidence is shown to you, not guessed.',
      backedBy: ['capabilities.rule-extraction'],
    } satisfies Claim,
  },
  how: [
    {
      title: 'Checked before it starts',
      claim: {
        text: 'Before a run, XO confirms that every step it needs is present and issues a readiness certificate. Without one, nothing starts.',
        backedBy: ['capabilities.inventory-and-certificate'],
      },
    },
    {
      title: 'Approved before it goes out',
      claim: {
        text: 'You see the batch exactly as it will be sent. What you approve is bound to what goes out, and a sensitive approval asks you to sign in again.',
        backedBy: ['execute.batch-approval'],
      },
    },
    {
      title: 'Recorded after',
      claim: {
        text: 'Every run leaves a manifest of what was decided and on what evidence, which you can replay and explain later.',
        backedBy: ['execute.evidence', 'trust.audit'],
      },
    },
    {
      title: 'Better the next time',
      claim: {
        text: 'When you correct a result, the correction is reviewed like any other change, and the next run follows it.',
        backedBy: ['learn.executable', 'know.change-sets'],
      },
    },
  ],
  apart: {
    text: 'Each organization on XO is kept apart from every other: its workspaces, members, records and knowledge.',
    backedBy: ['operate.organizations'],
  } satisfies Claim,
  examples: [
    {
      id: 'payments',
      industry: 'Accounts receivable',
      title: 'Payments desk',
      summary: {
        text: 'Match the day’s bank credits to expected payments without a false match, and name the evidence for every match.',
        backedBy: ['execute.reconciliation'],
      },
      excerpt:
        'Match each credit to an open invoice [[by its reference]]. If the amount [[differs by more than 2%]], hold it and ask the account owner.',
      excerptSource: 'Payments procedure (sample)',
      steps: [
        'Read the bank statement and the open invoices',
        'Pair each credit with its invoice by reference',
        'Hold any pair more than 2% apart and ask the owner',
        'Post the confirmed matches once you approve them',
      ],
      stepsClaim: {
        text: 'The confirmed matches are shown as one batch for your approval before anything is posted.',
        backedBy: ['execute.reconciliation', 'execute.batch-approval'],
      },
      table: {
        caption: 'Sample data, made up for this page',
        head: ['Credit', 'Amount', 'Invoice', 'Outcome'],
        rows: [
          ['NEFT 40817', '₹1,20,000', 'INV-2291', 'Matched'],
          ['NEFT 40822', '₹46,500', 'INV-2304', 'Held: 3.1% short, owner asked'],
          ['IMPS 77310', '₹9,800', 'none', 'No invoice: sent to review'],
        ],
      },
    },
    {
      id: 'freight',
      industry: 'Logistics',
      title: 'Freight invoices',
      summary: {
        text: 'Check carrier invoices against the rate sheet you signed, and route the exceptions to the person who decides them.',
        backedBy: ['capabilities.rule-extraction', 'understand.process-map'],
      },
      excerpt:
        'Pay a carrier invoice only if [[the lane rate matches the signed rate sheet]]. A fuel surcharge [[above 18% needs the transport manager]].',
      excerptSource: 'Freight payment policy (sample)',
      steps: [
        'Read the invoices and the signed rate sheet',
        'Check each lane rate against the sheet',
        'Send surcharges above 18% to the transport manager',
        'Approve the rest in one batch',
      ],
      stepsClaim: {
        text: 'Exceptions go to a named person; the rest wait for one approval.',
        backedBy: ['execute.batch-approval'],
      },
      table: {
        caption: 'Sample data, made up for this page',
        head: ['Invoice', 'Lane', 'Rate', 'Outcome'],
        rows: [
          ['CR-1182', 'Pune to Chennai', 'as signed', 'Ready to approve'],
          ['CR-1190', 'Nagpur to Delhi', '+6% over sheet', 'Held: rate differs'],
          ['CR-1193', 'Surat to Kolkata', 'surcharge 21%', 'Sent to transport manager'],
        ],
      },
    },
    {
      id: 'certificates',
      industry: 'Professional services',
      title: 'Client certificates',
      summary: {
        text: 'Send every client their own certificate, and only theirs, with a record of each delivery.',
        backedBy: ['execute.v1-vertical', 'execute.email'],
      },
      excerpt:
        'Each quarter, send every client [[their own certificate]], to [[the address on file]]. Do not send a certificate to anyone else.',
      excerptSource: 'Client communications policy (sample)',
      steps: [
        'Read the client list and the folder of certificates',
        'Pair each client with their own document',
        'Show the whole batch for one approval',
        'Send, and record each delivery',
      ],
      stepsClaim: {
        text: 'Mail goes through your own Gmail, Microsoft or SMTP account, and each message’s delivery is tracked.',
        backedBy: ['execute.email'],
      },
      table: {
        caption: 'Sample data, made up for this page',
        head: ['Client', 'Document', 'Address', 'Outcome'],
        rows: [
          ['Asha Example', 'Q3 certificate', 'on file', 'Delivered'],
          ['Ravi Sample', 'Q3 certificate', 'on file', 'Delivered'],
          ['Meera Placeholder', 'none found', 'on file', 'Held: no document'],
        ],
      },
    },
  ] satisfies readonly Example[],
  start: {
    title: 'Try it with a sample workspace',
    claim: {
      text: 'Sign up free and open one of the three examples above as a workspace of your own, with its sample documents already in it.',
      backedBy: ['operate.signup-and-billing'],
    } satisfies Claim,
  },
  pricingNote:
    'Prices are placeholders until launch and may change. The limits are the ones the service enforces today; a run past a limit is refused with a plain message, never billed by surprise.',
  pricingClaim: {
    text: 'When a limit is reached, XO says which one and how to raise it.',
    backedBy: ['operate.signup-and-billing'],
  } satisfies Claim,
  /** M9: the comparison page, built from the benchmark's committed reports (evaluation/reports). */
  compare: {
    title: 'XO next to the other ways of doing the same work',
    lede: {
      text: 'The same reconciliation was given to XO, to an automation tool built once, to a model given the files and to a general agent with tools, and every answer was scored the same way.',
      backedBy: ['execute.benchmark-baselines'],
    } satisfies Claim,
    drift: {
      text: 'In the last month one sender changed the layout of its statement. XO asked about the new layout and had the month exactly right; the automation tool stopped on that statement and left it unanswered.',
      backedBy: ['execute.benchmark-baselines', 'execute.reconciliation'],
    } satisfies Claim,
    method: [
      'XO composes the work from the goal and asks a person what a document is and which column holds what, once per layout. It keeps what it learns, so it is scored on everything reconciled so far.',
      'The automation tool is a flow a person builds once from the first month: the columns of each statement and of the register, and two rules. It never guesses; a column it was built on that is missing stops it.',
      'The model is given each month’s files whole, with the same rules, in one call. The general agent gets the same rules and general tools (list the files, read rows, arithmetic) and starts each month afresh.',
    ],
    limits:
      'Everything in this benchmark is generated: invented insurers, policies and amounts, one kind of work. It shows how each way of working behaves, not how any of them does on your documents. The automation tool and the agent are built for the benchmark; they are not any named product.',
  },
  legal: [
    { slug: 'terms', title: 'Terms of service' },
    { slug: 'privacy', title: 'Privacy policy' },
    { slug: 'dpa', title: 'Data processing agreement' },
  ],
} as const;
