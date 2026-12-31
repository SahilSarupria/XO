/**
 * M8 — published case studies. Each is a file in `website/case-studies/`, exactly as Studio downloads it ("Download as data", the
 * `xo-case-study/1` format from `GET …/pilot/case-study`), committed by whoever publishes it. The build refuses a case study that
 * could not be published from Studio: no recorded consent, fewer than two measures against the baseline, a return not worked out,
 * or a return whose arithmetic does not add up. Every number on a case study page is the customer's, from that file.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export class CaseStudyError extends Error {}

interface Result {
  readonly measure: string;
  readonly unit: string;
  readonly baseline: number;
  readonly measured: number;
  readonly change?: number;
  readonly basis: string;
}
interface Input {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly unit: string;
  readonly source: 'measured' | 'baseline' | 'assumed';
  readonly basis: string;
}
export interface PublishedCaseStudy {
  readonly slug: string;
  readonly format: 'xo-case-study/1';
  readonly period: { readonly from: string; readonly to: string };
  readonly currency: string;
  readonly customer: { readonly named: true; readonly displayName: string } | { readonly named: false; readonly description: string };
  readonly consent: { readonly givenBy: string; readonly givenOn: string };
  readonly quote?: string;
  readonly baseline: { readonly from: string; readonly to: string; readonly source: string };
  readonly results: readonly Result[];
  readonly notMeasured: readonly string[];
  readonly satisfaction: { readonly mean: number; readonly answers: number } | null;
  readonly return: {
    readonly inputs: readonly Input[];
    readonly monthly: {
      readonly hoursSaved: number;
      readonly timeValue: number;
      readonly errorsAvoided: number;
      readonly errorValue: number | null;
      readonly runningCost: number;
      readonly price: number;
      readonly net: number;
    };
    readonly paybackMonths: number | null;
    readonly annualReturnPercent: number | null;
  };
  readonly publishable: true;
  readonly reportDigest: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const close = (a: number, b: number) => Math.abs(a - b) <= 0.011;

/** A case study file, checked: it must be one Studio would let you publish, and its return must add up. */
export function checkCaseStudy(slug: string, v: unknown): PublishedCaseStudy {
  const no = (why: string): never => {
    throw new CaseStudyError(`case study "${slug}": ${why}`);
  };
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) no('the file name is lower-case letters, digits and dashes');
  if (!isObj(v) || v['format'] !== 'xo-case-study/1') return no('not an xo-case-study/1 file (use "Download as data" in Studio)');
  if (v['publishable'] !== true) no('it is not publishable (Studio lists what stops it)');
  const customer = v['customer'];
  if (!isObj(customer)) return no('the customer is not named or described');
  const who = customer['named'] === true ? customer['displayName'] : customer['description'];
  if (typeof who !== 'string' || who.trim() === '') no('the customer is not named or described');
  const consent = v['consent'];
  if (!isObj(consent) || typeof consent['givenBy'] !== 'string' || typeof consent['givenOn'] !== 'string')
    no('there is no recorded consent');
  const results = v['results'];
  if (!Array.isArray(results) || results.length < 2) no('fewer than two measures against the baseline');
  for (const r of results as unknown[])
    if (!isObj(r) || typeof r['baseline'] !== 'number' || typeof r['measured'] !== 'number') no('a result without both its numbers');
  if (!(results as Result[]).some((r) => r.measure === 'Hours a month-end takes')) no('no logged hours against the baseline');
  const ret = v['return'];
  if (!isObj(ret) || !isObj(ret['monthly'])) return no('the return is not worked out');
  const m = ret['monthly'] as PublishedCaseStudy['return']['monthly'];
  const inputs = (Array.isArray(ret['inputs']) ? ret['inputs'] : []) as Input[];
  const val = (k: string) => inputs.find((i) => i.key === k)?.value;
  const [before, now, hourly, running, price] = ['hoursBefore', 'hoursNow', 'hourlyCost', 'runningCost', 'price'].map(val);
  if ([before, now, hourly, running, price].some((x) => typeof x !== 'number')) no('the return is missing an input');
  if (!close(m.hoursSaved, before! - now!)) no('hours saved is not hours before less hours now');
  if (!close(m.timeValue, m.hoursSaved * hourly!)) no('the time saved is not hours saved at the hourly cost');
  if (!close(m.runningCost, running!) || !close(m.price, price!)) no('the running cost or price differs from its input');
  const perError = val('costPerError');
  if ((m.errorValue === null) !== (perError === undefined))
    no('the mistakes avoided are counted without a cost per mistake, or the reverse');
  if (m.errorValue !== null && !close(m.errorValue, m.errorsAvoided * perError!))
    no('the mistakes avoided are not at the cost per mistake');
  if (!close(m.net, m.timeValue + (m.errorValue ?? 0) - m.runningCost - m.price)) no('the net a month does not add up');
  for (const i of inputs) if (!['measured', 'baseline', 'assumed'].includes(i.source)) no(`input "${i.label}" has no source`);
  if (typeof v['reportDigest'] !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(v['reportDigest'])) no('there is no report digest');
  return { ...(v as unknown as Omit<PublishedCaseStudy, 'slug'>), slug };
}

/** Every case study committed under `website/case-studies/`, checked, in file-name order. */
export function readCaseStudies(dir: string): PublishedCaseStudy[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => checkCaseStudy(basename(f, '.json'), JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const signed = (n: number) => `${n > 0 ? '+' : ''}${fmt(n)}`;
/** Paragraphs on a case study page are the customer's own numbers and words, from the file. */
const csP = (text: string, cls = '') => `<p${cls !== '' ? ` class="${cls}"` : ''} data-kind="case-study">${esc(text)}</p>`;
const SOURCE = { measured: 'Measured', baseline: 'Before XO', assumed: 'Assumed' } as const;

export const nameOf = (cs: PublishedCaseStudy): string => (cs.customer.named ? cs.customer.displayName : cs.customer.description);

export function caseStudyBody(cs: PublishedCaseStudy): string {
  const m = cs.return.monthly;
  const r = cs.return;
  const who = nameOf(cs);
  return `<section class="hero" aria-labelledby="cs-title">
<h1 id="cs-title">${esc(who.charAt(0).toUpperCase() + who.slice(1))}: a pilot of XO</h1>
${csP(`From ${cs.period.from} to ${cs.period.to}, measured against the team’s own numbers from before XO (${cs.baseline.from} to ${cs.baseline.to}; ${cs.baseline.source}).`, 'lede')}
${cs.quote !== undefined ? `<blockquote>${csP(`“${cs.quote}”`)}${csP(`${cs.consent.givenBy}`, 'note')}</blockquote>` : ''}
<div class="sample">
<table>
<caption data-kind="case-study">Results</caption>
<thead><tr><th scope="col">Measure</th><th scope="col">Before XO</th><th scope="col">With XO</th><th scope="col">Change</th></tr></thead>
<tbody>
${cs.results.map((x) => `<tr><th scope="row">${esc(x.measure)} (${esc(x.unit)})</th><td>${fmt(x.baseline)}</td><td>${fmt(x.measured)}</td><td>${x.change !== undefined ? `${signed(x.change)}%` : '—'}</td></tr>`).join('\n')}
</tbody>
</table>
</div>
${cs.notMeasured.length > 0 ? csP(`Not measured in this pilot: ${cs.notMeasured.map((x) => x.toLowerCase()).join(', ')}.`, 'note') : ''}
${cs.satisfaction !== null ? csP(`The team rated XO ${fmt(cs.satisfaction.mean)} out of 5 (${cs.satisfaction.answers} ${cs.satisfaction.answers === 1 ? 'answer' : 'answers'}).`) : ''}
</section>
<section class="band" aria-labelledby="return-title">
<h2 id="return-title">The return</h2>
<div class="sample">
<table>
<caption data-kind="case-study">What the return is worked out from</caption>
<thead><tr><th scope="col">Input</th><th scope="col">Value</th><th scope="col">Source</th></tr></thead>
<tbody>
${r.inputs.map((i) => `<tr><th scope="row">${esc(i.label)}</th><td>${fmt(i.value)} ${esc(i.unit)}</td><td>${SOURCE[i.source]}</td></tr>`).join('\n')}
</tbody>
</table>
</div>
${csP(
  `A month: ${fmt(m.hoursSaved)} hours saved, worth ${fmt(m.timeValue)} ${cs.currency}` +
    (m.errorValue !== null
      ? `; ${fmt(m.errorsAvoided)} fewer mistakes, worth ${fmt(m.errorValue)} ${cs.currency}`
      : `; ${fmt(m.errorsAvoided)} fewer mistakes, not counted as money`) +
    `; less ${fmt(m.runningCost + m.price)} ${cs.currency} for running XO and its price: ${signed(m.net)} ${cs.currency} a month.`,
)}
${csP(
  r.paybackMonths === null
    ? 'It does not pay back: XO costs more a month than it saves.'
    : r.paybackMonths === 0
      ? 'With no one-off cost, it pays back from the first month.'
      : `It pays back the one-off cost in ${fmt(r.paybackMonths)} months.`,
)}
${r.annualReturnPercent !== null ? csP(`Over a year the return is ${signed(r.annualReturnPercent)}% of what XO costs.`) : ''}
${csP(`Measured inputs come from the pilot’s records; inputs marked assumed were given when the return was worked out. Agreed for publishing by ${cs.consent.givenBy} on ${cs.consent.givenOn}. Built from pilot report ${cs.reportDigest.slice(0, 19)}….`, 'note')}
</section>`;
}

export function caseStudiesIndexBody(all: readonly PublishedCaseStudy[]): string {
  return `<section class="hero" aria-labelledby="cs-index-title">
<h1 id="cs-index-title">Case studies</h1>
${csP('Pilots of XO, each measured against the team’s own numbers from before it, published with the customer’s agreement.', 'lede')}
<ul class="studies">
${all.map((cs) => `<li><a href="${cs.slug}.html">${esc(nameOf(cs))}</a> <span class="note">${esc(cs.period.from)} to ${esc(cs.period.to)}; ${signed(cs.return.monthly.net)} ${esc(cs.currency)} a month</span></li>`).join('\n')}
</ul>
</section>`;
}
