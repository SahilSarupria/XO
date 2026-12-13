/** The default phrases that say what a reply means, by intent (data; a pack supplies its own, in its customers' languages). */
import type { ReplyIntent } from '../cases.js';

export const DEFAULT_PHRASES: Readonly<Record<Exclude<ReplyIntent, 'unclear'>, readonly string[]>> = {
  paid: [
    'already paid',
    'has been paid',
    'have paid',
    'payment made',
    'payment has been made',
    'remitted',
    'transferred',
    'paid on',
    'utr',
  ],
  will_pay: [
    'will pay',
    'will be paid',
    'will release',
    'will be released',
    'will transfer',
    'will be transferred',
    'will be remitted',
    'by next week',
    'shall pay',
    'will remit',
  ],
  dispute: ['dispute', 'disagree', 'not agree', 'incorrect', 'not payable', 'wrong amount', 'not due', 'already cancelled'],
  needs_document: [
    'please send',
    'please share',
    'kindly share',
    'kindly send',
    'send us the',
    'copy of the',
    'need the statement',
    'need the invoice',
  ],
  acknowledged: ['noted', 'received your', 'will check', 'looking into', 'checking with', 'acknowledge'],
};
