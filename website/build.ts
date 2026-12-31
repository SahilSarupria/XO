/**
 * P-6 — builds the public site into static pages: no scripts, no web fonts, no third-party requests.
 *
 *   node --import tsx website/build.ts [--out website/dist] [--app-url https://app.example.com]
 *
 * Inputs: `website/content.ts` (the words), `apps/api/config/plans.json` (the pricing page, from P-3's configuration) and
 * `evaluation/capabilities.json` (every claim must be backed by rows at "tested" or above; the build stops otherwise).
 * `XO_SITE_APP_URL` (or `--app-url`) is where sign-up lives; each "try a sample" link opens sign-up on the free plan with the
 * sample named, and the app creates the sample workspace (`POST /organizations/{orgId}/sample-workspaces`).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE, type Claim, type Example } from './content.js';
import { caseStudiesIndexBody, caseStudyBody, nameOf, readCaseStudies, type PublishedCaseStudy } from './case-studies.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
export const CLAIM_LEVELS = new Set(['tested', 'measured', 'production-validated']);

interface Capability {
  readonly id: string;
  readonly level: string;
}
interface Plan {
  readonly name: string;
  readonly price: { readonly amount: number; readonly currency: string; readonly per: string } | null;
  readonly limits: Readonly<Record<string, number | null>>;
}
interface PlansFile {
  readonly default: string;
  readonly plans: Readonly<Record<string, Plan>>;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export class ClaimError extends Error {}

/** Every claim on the site, with where it appears. */
export function allClaims(): { where: string; claim: Claim }[] {
  return [
    { where: 'promise', claim: SITE.promise },
    { where: 'sub', claim: SITE.sub },
    { where: 'hero', claim: SITE.hero.claim },
    ...SITE.how.map((h) => ({ where: `how: ${h.title}`, claim: h.claim })),
    { where: 'apart', claim: SITE.apart },
    ...SITE.examples.flatMap((e) => [
      { where: `${e.id}: summary`, claim: e.summary },
      { where: `${e.id}: steps`, claim: e.stepsClaim },
    ]),
    { where: 'start', claim: SITE.start.claim },
    { where: 'pricing', claim: SITE.pricingClaim },
    { where: 'compare: lede', claim: SITE.compare.lede },
    { where: 'compare: drift', claim: SITE.compare.drift },
  ];
}

export function checkClaims(capabilities: readonly Capability[]): void {
  const level = new Map(capabilities.map((c) => [c.id, c.level]));
  const problems: string[] = [];
  for (const { where, claim } of allClaims()) {
    if (claim.backedBy.length === 0) problems.push(`${where}: a claim with nothing behind it`);
    for (const id of claim.backedBy) {
      const l = level.get(id);
      if (l === undefined) problems.push(`${where}: "${id}" is not in evaluation/capabilities.json`);
      else if (!CLAIM_LEVELS.has(l)) problems.push(`${where}: "${id}" is only "${l}"; the site claims only what is tested or better`);
    }
  }
  if (problems.length > 0) throw new ClaimError(`the site would claim more than docs/STATUS.md supports:\n  - ${problems.join('\n  - ')}`);
}

const claimP = (c: Claim, cls = '') => `<p${cls !== '' ? ` class="${cls}"` : ''} data-claim="${c.backedBy.join(' ')}">${esc(c.text)}</p>`;
const copyP = (kind: string, text: string, cls = '') => `<p${cls !== '' ? ` class="${cls}"` : ''} data-kind="${kind}">${esc(text)}</p>`;

/** `[[phrase]]` becomes a numbered highlight. */
function marked(excerpt: string): string {
  let n = 0;
  return esc(excerpt).replace(/\[\[(.+?)\]\]/g, (_m, phrase: string) => `<mark>${phrase}<sup>${++n}</sup></mark>`);
}

function page(o: { title: string; description: string; path: string; body: string; css: string; studies?: boolean }): string {
  const depth = o.path.split('/').length - 1;
  const up = depth === 0 ? '' : '../'.repeat(depth);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description)}">
<meta name="theme-color" content="#f5f6f8">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23172033'/%3E%3Ctext x='16' y='22' font-family='Georgia,serif' font-size='16' font-weight='700' fill='%23ffe27a' text-anchor='middle'%3EXO%3C/text%3E%3C/svg%3E">
<style>${o.css}</style>
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<div class="wrap">
<header class="site">
<a class="wordmark" href="${up}index.html">XO</a>
<nav class="site" aria-label="Site"><a href="${up}index.html#examples">Examples</a><a href="${up}compare.html">Compare</a>${o.studies === true ? `<a href="${up}case-studies/index.html">Case studies</a>` : ''}<a href="${up}pricing.html">Pricing</a><a href="${up}index.html#start">Try it</a></nav>
</header>
<main id="main">
${o.body}
</main>
<footer class="site">
${SITE.legal.map((l) => `<a href="${up}legal/${l.slug}.html">${esc(l.title)}</a>`).join('')}
</footer>
</div>
</body>
</html>
`;
}

function sampleLink(appUrl: string, id: string): string {
  const u = new URL('/signup', appUrl);
  u.searchParams.set('plan', 'free');
  u.searchParams.set('sample', id);
  return u.toString();
}

const outcomeClass = (s: string) => (/^(Matched|Delivered|Ready)/.test(s) ? 'ok' : /^(Held|No |Sent to)/.test(s) ? 'held' : '');

function exampleSection(e: Example): string {
  return `<section class="example" id="${e.id}" aria-labelledby="${e.id}-title">
${copyP('label', e.industry, 'industry')}
<h3 id="${e.id}-title">${esc(e.title)}</h3>
${claimP(e.summary)}
<div class="compile">
<figure class="sheet"><blockquote data-kind="sample">${marked(e.excerpt)}</blockquote><figcaption class="source">${esc(e.excerptSource)}</figcaption></figure>
<div>
<ol class="steps">${e.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
${claimP(e.stepsClaim, 'note')}
</div>
</div>
<div class="sample">
<table>
<caption data-kind="sample">${esc(e.table.caption)}</caption>
<thead><tr>${e.table.head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
<tbody>${e.table.rows
    .map(
      (r) =>
        `<tr>${r.map((c, i) => (i === r.length - 1 ? `<td class="${outcomeClass(c)}">${esc(c)}</td>` : `<td>${esc(c)}</td>`)).join('')}</tr>`,
    )
    .join('')}</tbody>
</table>
</div>
</section>`;
}

function homeBody(appUrl: string): string {
  const h = SITE.hero;
  return `<section class="hero" aria-labelledby="promise">
<h1 id="promise" data-claim="${SITE.promise.backedBy.join(' ')}">${esc(SITE.promise.text)}</h1>
${claimP(SITE.sub, 'lede')}
<div class="actions"><a class="button" href="#start">Try a sample workspace</a><a href="pricing.html">See pricing</a></div>
<div class="compile" aria-label="A procedure passage and the checks it became">
<figure class="sheet"><blockquote data-kind="sample">${marked(h.excerpt)}</blockquote><figcaption class="source">${esc(h.excerptSource)}</figcaption></figure>
<div>
<ol class="checks">${h.checks.map((c, i) => `<li><span class="n">${i + 1}</span><span>${esc(c)}</span></li>`).join('')}</ol>
${claimP(h.claim, 'note')}
</div>
</div>
</section>
<section class="band" aria-labelledby="how">
<h2 id="how">How a run works</h2>
<div class="how">${SITE.how.map((x) => `<div><h3>${esc(x.title)}</h3>${claimP(x.claim)}</div>`).join('')}</div>
</section>
<section class="band" id="examples" aria-labelledby="examples-title">
<h2 id="examples-title">Three desks, one way of working</h2>
${copyP('label', 'Every name, number and document in these examples is made up.', 'note')}
${SITE.examples.map(exampleSection).join('\n')}
</section>
<section class="band" id="start" aria-labelledby="start-title">
<h2 id="start-title">${esc(SITE.start.title)}</h2>
${claimP(SITE.start.claim)}
${claimP(SITE.apart, 'note')}
<div class="samples">${SITE.examples.map((e, i) => `<a class="button${i === 0 ? '' : ' quiet'}" href="${esc(sampleLink(appUrl, e.id))}">Open the ${esc(e.title.toLowerCase())} sample</a>`).join('')}</div>
</section>`;
}

export function formatLimit(key: string, v: number | null): string {
  if (v === null) return 'Unlimited';
  if (key === 'storageBytes') return v >= 1024 ** 3 ? `${Math.round(v / 1024 ** 3)} GB` : `${Math.round(v / 1024 ** 2)} MB`;
  return v.toLocaleString('en-US');
}
const LIMIT_LABELS: Readonly<Record<string, string>> = {
  runsPerMonth: 'Runs a month',
  modelCallsPerMonth: 'Model calls a month',
  storageBytes: 'Storage',
  connectedSources: 'Connected sources',
  members: 'Members',
};
export function formatPrice(p: Plan['price']): string {
  if (p === null) return 'Free';
  const amount = (p.amount / 100).toLocaleString('en-US', { style: 'currency', currency: p.currency, maximumFractionDigits: 0 });
  return `${amount} a ${p.per}`;
}

function pricingBody(plans: PlansFile, appUrl: string): string {
  const ids = Object.keys(plans.plans);
  const keys = Object.keys(LIMIT_LABELS);
  return `<section class="hero" aria-labelledby="pricing-title">
<h1 id="pricing-title">Pricing</h1>
${copyP('price', SITE.pricingNote, 'lede')}
<div class="sample plans">
<table>
<caption data-kind="price">Plans and their limits</caption>
<thead><tr><td></td>${ids.map((id) => `<th scope="col">${esc(plans.plans[id]!.name)}</th>`).join('')}</tr></thead>
<tbody>
<tr><th scope="row">Price</th>${ids.map((id) => `<td class="price">${esc(formatPrice(plans.plans[id]!.price))}</td>`).join('')}</tr>
${keys.map((k) => `<tr><th scope="row">${LIMIT_LABELS[k]}</th>${ids.map((id) => `<td>${esc(formatLimit(k, plans.plans[id]!.limits[k] ?? null))}</td>`).join('')}</tr>`).join('\n')}
</tbody>
</table>
</div>
${claimP(SITE.pricingClaim, 'note')}
<div class="actions"><a class="button" href="${esc(sampleLink(appUrl, SITE.examples[0]!.id))}">Start free with a sample workspace</a></div>
</section>`;
}

/** M9: one arm's measured summary, as the benchmark's reports write it (apps/api/test/bench/baseline-report.ts). */
export interface ArmNumbers {
  readonly runs: number;
  readonly exactRuns: number;
  readonly recordAccuracy: number;
  readonly wrongClaims: number;
  readonly fabricated: number;
  readonly modelCalls: number;
  readonly personSteps: number;
  readonly failures: number;
  readonly byMonth: readonly { readonly month: string; readonly exact: number; readonly runs: number }[];
}
/** The numbers on the comparison page: one run of the benchmark, every arm from the same seeds. */
export interface BenchNumbers {
  readonly seeds: readonly number[];
  readonly months: readonly string[];
  /** Set when the model and agent arms ran: which model, and when. */
  readonly live?: { readonly at: string; readonly model: string };
  readonly arms: {
    readonly xo: ArmNumbers | null;
    readonly automation: ArmNumbers | null;
    readonly model: ArmNumbers | null;
    readonly agent: ArmNumbers | null;
  };
}

/**
 * The committed reports: `evaluation/reports/reconcile-vs-model.json` when someone has run the model and agent arms (E1, E5)
 * and committed the result, otherwise `evaluation/reports/reconcile-baselines.json` (the arms that need no model, checked
 * current by apps/api/test/agent-baseline.test.ts). The page never mixes runs: every column comes from the same report.
 */
export function readBenchNumbers(): BenchNumbers {
  try {
    const l = JSON.parse(readFileSync(join(REPO, 'evaluation/reports/reconcile-vs-model.json'), 'utf8')) as {
      at?: string;
      model?: string;
      seeds?: number[];
      xo?: ArmNumbers;
      automation?: ArmNumbers;
      modelArm?: ArmNumbers;
      agent?: ArmNumbers;
    };
    if (
      typeof l.at === 'string' &&
      typeof l.model === 'string' &&
      !l.model.startsWith('none') &&
      ((l.modelArm ?? null) !== null || (l.agent ?? null) !== null) &&
      l.xo !== undefined
    )
      return {
        seeds: l.seeds ?? [],
        months: l.xo.byMonth.map((m) => m.month),
        live: { at: l.at, model: l.model },
        arms: { xo: l.xo, automation: l.automation ?? null, model: l.modelArm ?? null, agent: l.agent ?? null },
      };
  } catch {
    // no live report committed: the baselines below
  }
  const b = JSON.parse(readFileSync(join(REPO, 'evaluation/reports/reconcile-baselines.json'), 'utf8')) as {
    format: string;
    seeds: number[];
    months: string[];
    arms: { xo: ArmNumbers | null; automation: ArmNumbers | null };
  };
  if (b.format !== 'xo-bench-baselines/1') throw new Error('evaluation/reports/reconcile-baselines.json is not a baselines report');
  return { seeds: b.seeds, months: b.months, arms: { ...b.arms, model: null, agent: null } };
}

/**
 * The page's one sentence about the changed layout is checked against the numbers it sits beside: XO had the last month
 * exactly right and the automation tool did not and stopped. A report that says otherwise stops the build.
 */
export function checkCompareSentence(n: BenchNumbers): void {
  const last = n.months.at(-1);
  const month = (a: ArmNumbers | null) => a?.byMonth.find((m) => m.month === last);
  const xo = month(n.arms.xo);
  const auto = month(n.arms.automation);
  if (
    xo === undefined ||
    auto === undefined ||
    xo.exact !== xo.runs ||
    auto.exact === auto.runs ||
    (n.arms.automation?.failures ?? 0) === 0
  )
    throw new ClaimError(
      `compare: the sentence about ${last ?? 'the last month'} is not what the benchmark report says; change the sentence or the product`,
    );
}

const percent = (x: number) => `${(x * 100).toFixed(1)}%`;

function compareBody(n: BenchNumbers): string {
  checkCompareSentence(n);
  const c = SITE.compare;
  const arms: { name: string; a: ArmNumbers | null }[] = [
    { name: 'XO', a: n.arms.xo },
    { name: 'Automation tool', a: n.arms.automation },
    { name: 'Model given the files', a: n.arms.model },
    { name: 'General agent', a: n.arms.agent },
  ];
  const rows: [string, (x: ArmNumbers) => string][] = [
    ['Months exactly right', (x) => `${x.exactRuns} of ${x.runs}`],
    ['Records right', (x) => percent(x.recordAccuracy)],
    ['Wrong claims', (x) => String(x.wrongClaims)],
    ['Reconciliations invented', (x) => String(x.fabricated)],
    ['Model calls', (x) => String(x.modelCalls)],
    ['Steps a person took', (x) => String(x.personSteps)],
    ['Steps that stopped', (x) => String(x.failures)],
  ];
  const source = `Generated reconciliation, ${n.months.join(', ')}, seed${n.seeds.length === 1 ? '' : 's'} ${n.seeds.join(', ')}${
    n.live !== undefined ? `; model ${n.live.model}, run ${n.live.at.slice(0, 10)}` : ''
  }`;
  const unmeasured = arms.filter((x) => x.a === null).map((x) => x.name.toLowerCase());
  return `<section class="hero" aria-labelledby="compare-title">
<h1 id="compare-title">${esc(c.title)}</h1>
${claimP(c.lede, 'lede')}
<div class="sample">
<table>
<caption data-kind="label">The same generated work, scored one way</caption>
<thead><tr><td></td>${arms.map((x) => `<th scope="col">${esc(x.name)}</th>`).join('')}</tr></thead>
<tbody>
${rows.map(([label, f]) => `<tr><th scope="row">${esc(label)}</th>${arms.map((x) => `<td>${x.a === null ? 'Not measured' : esc(f(x.a))}</td>`).join('')}</tr>`).join('\n')}
</tbody>
</table>
</div>
${copyP('label', source, 'note')}
${claimP(c.drift)}
${
  unmeasured.length > 0
    ? copyP(
        'label',
        `Not measured yet: the ${unmeasured.join(' and the ')}. Those runs need a model and its key, and the page shows only a run that has been recorded.`,
        'note',
      )
    : ''
}
</section>
<section class="band" aria-labelledby="method-title">
<h2 id="method-title">How each one was run</h2>
${c.method.map((m) => copyP('label', m)).join('\n')}
${copyP('label', c.limits, 'note')}
</section>`;
}

function legalBody(title: string): string {
  return `<section class="hero" aria-labelledby="legal-title">
<h1 id="legal-title">${esc(title)}</h1>
<div class="placeholder">${copyP('legal', 'This page is a placeholder. Counsel is writing it; until then nothing on this page is a term, a policy or an agreement.')}</div>
</section>`;
}

export interface BuiltSite {
  readonly pages: ReadonlyMap<string, string>;
}

export function buildSite(
  o: {
    appUrl: string;
    plans?: PlansFile;
    capabilities?: readonly Capability[];
    bench?: BenchNumbers;
    /** M8: the published case studies; by default every file in website/case-studies/, checked. */
    caseStudies?: readonly PublishedCaseStudy[];
  } = {
    appUrl: 'https://app.example.com',
  },
): BuiltSite {
  const capabilities =
    o.capabilities ??
    (JSON.parse(readFileSync(join(REPO, 'evaluation/capabilities.json'), 'utf8')) as { capabilities: Capability[] }).capabilities;
  checkClaims(capabilities);
  const plans = o.plans ?? (JSON.parse(readFileSync(join(REPO, 'apps/api/config/plans.json'), 'utf8')) as PlansFile);
  const css = readFileSync(join(HERE, 'styles.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\n\s*/g, '')
    .replace(/\s*([{}:;,])\s*/g, '$1');
  const studies = o.caseStudies ?? readCaseStudies(join(HERE, 'case-studies'));
  const pages = new Map<string, string>();
  const set = (path: string, p: Omit<Parameters<typeof page>[0], 'css' | 'path' | 'studies'>) =>
    pages.set(path, page({ ...p, path, css, studies: studies.length > 0 }));
  pages.set(
    'index.html',
    page({
      title: 'XO: your procedures, run as written',
      description: SITE.promise.text,
      path: 'index.html',
      body: homeBody(o.appUrl),
      css,
      studies: studies.length > 0,
    }),
  );
  pages.set(
    'pricing.html',
    page({
      title: 'Pricing | XO',
      description: 'XO plans and the limits each one enforces.',
      path: 'pricing.html',
      body: pricingBody(plans, o.appUrl),
      css,
      studies: studies.length > 0,
    }),
  );
  pages.set(
    'compare.html',
    page({
      title: 'Compare | XO',
      description: 'XO next to an automation tool, a model and a general agent, on the same generated reconciliation.',
      path: 'compare.html',
      body: compareBody(o.bench ?? readBenchNumbers()),
      css,
      studies: studies.length > 0,
    }),
  );
  for (const l of SITE.legal)
    pages.set(
      `legal/${l.slug}.html`,
      page({
        title: `${l.title} | XO`,
        description: `${l.title} for XO (placeholder).`,
        path: `legal/${l.slug}.html`,
        body: legalBody(l.title),
        css,
        studies: studies.length > 0,
      }),
    );
  if (studies.length > 0) {
    set('case-studies/index.html', {
      title: 'Case studies | XO',
      description: 'Pilots of XO measured against the team’s own numbers from before it, published with the customer’s agreement.',
      body: caseStudiesIndexBody(studies),
    });
    for (const cs of studies)
      set(`case-studies/${cs.slug}.html`, {
        title: `${nameOf(cs).slice(0, 50)} | XO case study`,
        description: `A pilot of XO from ${cs.period.from} to ${cs.period.to}, measured against the team’s own numbers from before it.`,
        body: caseStudyBody(cs),
      });
  }
  return { pages };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i === -1 ? undefined : process.argv[i + 1];
  };
  const out = arg('out') ?? join(HERE, 'dist');
  const appUrl = arg('app-url') ?? process.env['XO_SITE_APP_URL'] ?? 'https://app.example.com';
  const site = buildSite({ appUrl });
  for (const [path, html] of site.pages) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), html);
  }
  process.stdout.write(`built ${site.pages.size} pages into ${out}\n`);
}
