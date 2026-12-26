/** ADR 0117: what a company's page says, in sentences. Each kind of line has one, and none says more than was recorded. */
import type { CompanyPageView, FactsView, KnowView } from '../platform/wire-lasting';
import { formatDate, formatMoney, formatNumber } from './locale';

const many = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${formatNumber(n)} ${more}`);
export const accountEnds = (shown: string): string => (shown.includes('@') ? shown : `ending ${shown}`);
/** `kept 3 of 4 promises`, said of them. */
export const wordSaid = (inWords: string): string => (inWords === '' ? '' : `They ${inWords.replace(/\.$/, '')}.`);
/** What somebody wrote, as the end of a sentence: their own full stop is enough. */
export const quoted = (why: string): string => `“${why}”${/[.!?…]$/.test(why.trim()) ? '' : '.'}`;
export const factsInWords = (f: FactsView): string => f.map((x) => `${x.name} ${x.value}`).join(', ');

/** The sentence, and whether it is one to act on before anything else. */
export function knowInWords(k: KnowView, company: string): { readonly say: string; readonly urgent: boolean } | undefined {
  const t = (n: string) => k.text[n] ?? '';
  const n = (x: string) => k.number[x] ?? 0;
  const amount = () => formatMoney(n('amount'), t('currency'));
  switch (k.kind) {
    case 'account_against_their_word':
      return {
        urgent: true,
        say: `A paper names an account ${accountEnds(t('shown'))}. ${company} itself says, from its own XO, that it is paid at the one ${accountEnds(t('theirs'))}.`,
      };
    case 'account_changed':
      return {
        urgent: true,
        say: `A paper names an account ${accountEnds(t('shown'))} that nobody has confirmed${t('was') !== '' ? `. The usual one is ${accountEnds(t('was'))}` : ''}.`,
      };
    case 'answered':
      return {
        urgent: false,
        say: `They answered ${many(n('lines'), 'line', 'lines')} on ${formatDate(t('at'))}, and nobody here has read it.`,
      };
    case 'disputes':
      return { urgent: false, say: `They do not accept ${many(n('lines'), 'line', 'lines')}.` };
    case 'promise_broken':
      return { urgent: false, say: `They said they would pay ${amount()} by ${formatDate(t('payBy'))}, and it has not come.` };
    case 'promise_ahead':
      return { urgent: false, say: `They said they will pay ${amount()} by ${formatDate(t('payBy'))}.` };
    case 'overdue':
      return {
        urgent: false,
        say: `${amount()} is overdue on ${many(n('lines'), 'line', 'lines')}, the oldest by ${many(n('longest'), 'day', 'days')}.`,
      };
    case 'word':
      return { urgent: false, say: wordSaid(t('inWords')) };
    case 'short_of_agreed':
      return { urgent: false, say: `${amount()} is short of the rate agreed, on ${many(n('lines'), 'line', 'lines')}.` };
    case 'waits_for_them':
      return {
        urgent: false,
        say: `They were asked about ${many(n('lines'), 'line', 'lines')} on ${formatDate(t('since'))} and have not answered.`,
      };
    case 'exception':
      return {
        urgent: false,
        say: `On ${formatDate(t('at'))} somebody here said ${t('said') === 'go_ahead' ? 'go ahead' : 'no'} to an exception for them: ${quoted(t('why'))}`,
      };
    case 'asked_us':
      return { urgent: false, say: `They asked on ${formatDate(t('at'))}, and nobody here has answered: ${quoted(t('text'))}` };
    case 'our_word_late':
      return { urgent: false, say: `We said we would do this by ${formatDate(t('by'))}, and it is not done: ${quoted(t('what'))}` };
    case 'our_word':
      return { urgent: false, say: `We said we would do this by ${formatDate(t('by'))}: ${quoted(t('what'))}` };
    case 'quiet':
      return {
        urgent: false,
        say: `Something usually comes ${t('every')}, and nothing has since ${formatDate(t('last'))}.`,
      };
    default:
      return undefined;
  }
}

export function happenedInWords(h: CompanyPageView['happened'][number]): string {
  const money = h.amount !== null ? formatMoney(h.amount, h.currency ?? undefined) : '';
  switch (h.kind) {
    case 'paid':
      return `${money} came in`;
    case 'promised':
      return `They said they would pay ${money}${h.text !== null ? ` by ${formatDate(h.text)}` : ''}`;
    case 'disputed':
      return 'A line was put in dispute';
    case 'written_off':
      return 'A line was written off';
    case 'letter':
      return 'A letter went to them';
    case 'reply':
      return 'They replied';
    case 'told':
      return 'Somebody here asked them in person';
    case 'asked':
      return `They were asked to check ${many(Number(h.text ?? 0), 'line', 'lines')}`;
    case 'answered':
      return `They answered ${many(Number(h.text ?? 0), 'line', 'lines')} themselves`;
    case 'rate':
      return `A rate of ${h.text ?? ''} was recorded`;
    case 'account':
      return `A paper named an account ${accountEnds(h.text ?? '')}`;
    case 'exception':
      return `An exception was decided: “${h.text ?? ''}”`;
    case 'note':
      return 'A colleague left a note about them';
    case 'asked_us':
      return `They asked: “${h.text ?? ''}”`;
    case 'we_said':
      return `We said we would: “${h.text ?? ''}”`;
    case 'we_did':
      return `We did what we said: “${h.text ?? ''}”`;
    case 'quiet':
      return `Their work had stopped. Somebody here wrote: “${h.text ?? ''}”`;
    default:
      return 'Something was recorded';
  }
}
