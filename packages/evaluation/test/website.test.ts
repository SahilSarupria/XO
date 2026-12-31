/**
 * P-6 — the public site claims nothing that docs/STATUS.md does not support at "tested" or above, its pricing comes from the
 * plans configuration, every page meets the static budgets (no scripts, no third-party requests, size, accessibility basics),
 * and every sample link opens sign-up on the free plan.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ClaimError,
  CLAIM_LEVELS,
  allClaims,
  buildSite,
  checkClaims,
  checkCompareSentence,
  formatLimit,
  formatPrice,
  readBenchNumbers,
  type ArmNumbers,
  type BenchNumbers,
} from '../../../website/build.js';
import { SITE } from '../../../website/content.js';
import { CaseStudyError, checkCaseStudy, readCaseStudies } from '../../../website/case-studies.js';
import { caseStudy } from '../../../apps/api/src/ledgers/case-study.js';
import { pilotReport, recordFacts } from '../../../apps/api/src/ledgers/pilot-report.js';
import { EMPTY_PILOT, parseBaseline, parseConsent, parseEntry, type PilotRecord } from '../../../apps/api/src/ledgers/pilot.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const capabilities = (
  JSON.parse(readFileSync(`${REPO}evaluation/capabilities.json`, 'utf8')) as { capabilities: { id: string; level: string }[] }
).capabilities;
const status = readFileSync(`${REPO}docs/STATUS.md`, 'utf8');
const site = buildSite({ appUrl: 'https://app.example.com' });

test('P-6: every claim on the site is backed by register rows at "tested" or above, and those rows are in docs/STATUS.md', () => {
  const level = new Map(capabilities.map((c) => [c.id, c]));
  for (const { where, claim } of allClaims()) {
    assert.ok(claim.backedBy.length > 0, where);
    for (const id of claim.backedBy) {
      const c = level.get(id);
      assert.ok(c !== undefined, `${where}: ${id} is not in the register`);
      assert.ok(CLAIM_LEVELS.has(c.level), `${where}: ${id} is ${c.level}`);
    }
  }
  // the generated status page shows the same levels (it is regenerated from the register and checked current by status.test.ts)
  assert.match(status, /\| Tested\s+\|/);
  // the build refuses a claim the register does not support
  const weaker = capabilities.map((c) => (c.id === 'execute.batch-approval' ? { ...c, level: 'implemented' } : c));
  assert.throws(
    () => checkClaims(weaker),
    (e: unknown) => e instanceof ClaimError && /execute\.batch-approval.*only "implemented"/.test((e as Error).message),
  );
  assert.throws(() => checkClaims(capabilities.filter((c) => c.id !== 'execute.evidence')), /execute\.evidence" is not in/);
});

test('P-6: every paragraph and headline on every page is either a backed claim or marked as plain copy', () => {
  for (const [path, html] of site.pages) {
    const main = /<main id="main">([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';
    assert.ok(main.length > 0, path);
    for (const m of main.matchAll(/<(p|h1)\b([^>]*)>/g)) {
      const attrs = m[2]!;
      if (m[1] === 'h1' && !/data-claim=/.test(attrs)) continue; // page titles (Pricing, Terms of service) assert nothing
      assert.match(attrs, /data-(claim|kind)="[^"]+"/, `${path}: <${m[1]}${attrs}> is neither a claim nor marked copy`);
      const ids = /data-claim="([^"]+)"/.exec(attrs)?.[1]?.split(' ') ?? [];
      for (const id of ids)
        assert.ok(
          capabilities.some((c) => c.id === id && CLAIM_LEVELS.has(c.level)),
          `${path}: ${id}`,
        );
    }
    for (const m of main.matchAll(/data-kind="([^"]+)"/g))
      assert.ok(
        ['label', 'sample', 'price', 'legal'].includes(m[1]!) || (m[1] === 'case-study' && path.startsWith('case-studies/')),
        `${path}: kind ${m[1]}`,
      );
  }
});

test('P-6: the examples are clearly labelled sample data, and each opens sign-up on the free plan with its sample', () => {
  const home = site.pages.get('index.html')!;
  assert.equal(SITE.examples.length, 3);
  assert.equal(new Set(SITE.examples.map((e) => e.industry)).size, 3, 'three different industries');
  for (const e of SITE.examples) {
    assert.match(e.table.caption, /^Sample data, made up/);
    assert.match(e.excerptSource, /\(sample\)$/);
    assert.ok(home.includes(`href="https://app.example.com/signup?plan=free&amp;sample=${e.id}"`), e.id);
  }
  assert.match(home, /Every name, number and document in these examples is made up\./);
});

test('P-6: the pricing page is the plans configuration, with the placeholder notice', () => {
  const plans = JSON.parse(readFileSync(`${REPO}apps/api/config/plans.json`, 'utf8')) as {
    plans: Record<
      string,
      { name: string; price: { amount: number; currency: string; per: string } | null; limits: Record<string, number | null> }
    >;
  };
  const pricing = site.pages.get('pricing.html')!;
  for (const p of Object.values(plans.plans)) {
    assert.ok(pricing.includes(`>${p.name}</th>`), p.name);
    assert.ok(pricing.includes(formatPrice(p.price)), `${p.name} price`);
    for (const [k, v] of Object.entries(p.limits)) assert.ok(pricing.includes(`<td>${formatLimit(k, v)}</td>`), `${p.name} ${k}`);
  }
  assert.match(pricing, /Prices are placeholders until launch/);
  assert.equal(formatPrice(null), 'Free');
  assert.equal(formatPrice({ amount: 1900, currency: 'USD', per: 'month' }), '$19 a month');
  assert.equal(formatLimit('storageBytes', 524288000), '500 MB');
  assert.equal(formatLimit('members', null), 'Unlimited');
  // a changed plan changes the page: nothing is hard-coded
  const other = buildSite({
    appUrl: 'https://app.example.com',
    plans: { default: 'x', plans: { x: { name: 'Starter', price: null, limits: { members: 7 } } } },
  });
  assert.match(other.pages.get('pricing.html')!, />Starter<\/th>[\s\S]*<td>7<\/td>/);
});

test('P-6: the legal pages are placeholders that say so', () => {
  for (const l of SITE.legal) {
    const html = site.pages.get(`legal/${l.slug}.html`)!;
    assert.match(html, new RegExp(`<h1 id="legal-title">${l.title}</h1>`));
    assert.match(html, /This page is a placeholder\. Counsel is writing it/);
  }
});

test('P-6: static budgets on every page: no scripts, no third-party requests, small, and accessible basics', () => {
  for (const [path, html] of site.pages) {
    assert.ok(Buffer.byteLength(html) < 30_000, `${path} is ${Buffer.byteLength(html)} bytes (budget 30 kB, CSS included)`);
    assert.doesNotMatch(html, /<script\b/i, `${path}: no scripts`);
    assert.doesNotMatch(html, /\b(src|href)="(https?:)?\/\/(?!app\.example\.com)/i, `${path}: no third-party requests or links`);
    assert.doesNotMatch(html, /@import|url\(http|fonts\.googleapis/i, `${path}: no web fonts`);
    assert.match(html, /^<!doctype html>\n<html lang="en">/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.match(html, /<title>[^<]{5,70}<\/title>/);
    assert.match(html, /<meta name="description" content="[^"]{20,200}">/);
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, `${path}: one h1`);
    assert.match(html, /<a class="skip" href="#main">/);
    for (const img of html.matchAll(/<img\b[^>]*>/g)) assert.match(img[0], /\balt="/, `${path}: images have alt text`);
    // heading levels never skip (h1 → h3 without an h2)
    let last = 0;
    for (const h of html.matchAll(/<h([1-6])\b/g)) {
      const n = Number(h[1]);
      assert.ok(n <= last + 1, `${path}: h${n} after h${last}`);
      last = n;
    }
  }
});

test('M9: the comparison page is the committed benchmark report, every arm from the same run, and an unrun arm says so', () => {
  const html = site.pages.get('compare.html')!;
  const report = JSON.parse(readFileSync(`${REPO}evaluation/reports/reconcile-baselines.json`, 'utf8')) as {
    seeds: number[];
    months: string[];
    arms: { xo: ArmNumbers; automation: ArmNumbers };
  };
  const n = readBenchNumbers();
  const live = n.live !== undefined;
  const rowOf = (label: string) => new RegExp(`<tr><th scope="row">${label}</th>((?:<td>[^<]*</td>){4})</tr>`).exec(html)?.[1] ?? '';
  const cells = (label: string) => [...rowOf(label).matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);
  if (!live) {
    // without a recorded live run the XO and automation columns are E1's and E5's deterministic arms, word for word
    const { xo, automation } = report.arms;
    assert.deepEqual(cells('Months exactly right').slice(0, 2), [
      `${xo.exactRuns} of ${xo.runs}`,
      `${automation.exactRuns} of ${automation.runs}`,
    ]);
    assert.deepEqual(cells('Records right').slice(0, 2), [
      `${(xo.recordAccuracy * 100).toFixed(1)}%`,
      `${(automation.recordAccuracy * 100).toFixed(1)}%`,
    ]);
    assert.deepEqual(cells('Steps a person took').slice(0, 2), [String(xo.personSteps), String(automation.personSteps)]);
    assert.deepEqual(cells('Wrong claims').slice(0, 2), [String(xo.wrongClaims), String(automation.wrongClaims)]);
    assert.deepEqual(cells('Steps that stopped').slice(0, 2), [String(xo.failures), String(automation.failures)]);
    assert.deepEqual(cells('Model calls').slice(2), ['Not measured', 'Not measured']);
    assert.match(html, /Not measured yet: the model given the files and the general agent\./);
    assert.ok(html.includes(`seed ${report.seeds.join(', ')}`));
  }
  // the page links from every page and says what the data is, and who the other arms are not
  for (const [path, page] of site.pages) assert.match(page, /href="(\.\.\/)?compare\.html">Compare<\/a>/, path);
  assert.match(html, /Everything in this benchmark is generated/);
  assert.match(html, /they are not any named product/);

  // a live run fills every column from that run, with the model and the date
  const arm = (o: Partial<ArmNumbers>): ArmNumbers => ({
    runs: 3,
    exactRuns: 3,
    recordAccuracy: 1,
    wrongClaims: 0,
    fabricated: 0,
    modelCalls: 0,
    personSteps: 6,
    failures: 0,
    byMonth: ['April', 'May', 'June'].map((month) => ({ month, exact: 1, runs: 1 })),
    ...o,
  });
  const stopped = arm({
    exactRuns: 2,
    failures: 1,
    byMonth: ['April', 'May', 'June'].map((month) => ({ month, exact: month === 'June' ? 0 : 1, runs: 1 })),
  });
  const withLive: BenchNumbers = {
    seeds: [1, 2, 3],
    months: ['April', 'May', 'June'],
    live: { at: '2027-01-04T10:00:00.000Z', model: 'anthropic:some-model' },
    arms: {
      xo: arm({}),
      automation: stopped,
      model: arm({ exactRuns: 1, recordAccuracy: 0.8125, wrongClaims: 4, modelCalls: 3 }),
      agent: arm({ exactRuns: 0, modelCalls: 41 }),
    },
  };
  const other = buildSite({ appUrl: 'https://app.example.com', bench: withLive }).pages.get('compare.html')!;
  assert.match(other, /<tr><th scope="row">Records right<\/th><td>100\.0%<\/td><td>100\.0%<\/td><td>81\.3%<\/td><td>100\.0%<\/td><\/tr>/);
  assert.match(other, /<tr><th scope="row">Model calls<\/th><td>0<\/td><td>0<\/td><td>3<\/td><td>41<\/td><\/tr>/);
  assert.match(other, /Generated reconciliation, April, May, June, seeds 1, 2, 3; model anthropic:some-model, run 2027-01-04/);
  assert.doesNotMatch(other, /Not measured/);

  // the sentence about the changed layout is checked against the numbers beside it
  assert.doesNotThrow(() => checkCompareSentence(withLive));
  assert.throws(() => checkCompareSentence({ ...withLive, arms: { ...withLive.arms, automation: arm({}) } }), ClaimError);
  assert.throws(
    () => checkCompareSentence({ ...withLive, arms: { ...withLive.arms, xo: arm({ byMonth: [{ month: 'June', exact: 0, runs: 1 }] }) } }),
    /not what the benchmark report says/,
  );
});

test('M8: a case study downloaded from Studio is what the site publishes; one that could not be published stops the build', () => {
  // the committed ones (none until a pilot customer agrees) are all valid, or the build above would have stopped
  assert.doesNotThrow(() => readCaseStudies(`${REPO}website/case-studies`));
  const rec = { by: 'u1', at: '2026-12-02T00:00:00.000Z' };
  const record: PilotRecord = {
    ...EMPTY_PILOT,
    baselines: [
      {
        ...parseBaseline({
          from: '2026-09-01',
          to: '2026-10-31',
          source: 'timesheets for September and October',
          monthEndHours: 40,
          daysToClose: 12,
          errorsCaught: 2,
          errorsMade: 3,
          hourlyCost: 500,
        }),
        ...rec,
      },
    ],
    entries: [
      parseEntry({ kind: 'time', period: '2026-11', hours: 12 }, rec, '2026-12-31'),
      parseEntry({ kind: 'month_closed', period: '2026-11', closedOn: '2026-12-03' }, rec, '2026-12-31'),
      parseEntry({ kind: 'running_cost', period: '2026-11', amount: 1200 }, rec, '2026-12-31'),
    ],
    satisfaction: { u1: { score: 5, ...rec } },
  };
  const facts = recordFacts(record, '2026-11-01', '2026-11-30', 'INR');
  const report = pilotReport({
    from: '2026-11-01',
    to: '2026-11-30',
    record,
    criteria: [],
    events: [],
    cases: [],
    policy: { currency: 'INR' },
    unexplainedBalance: 0,
    facts,
  });
  const consent = parseConsent(
    {
      named: false,
      description: 'a twelve-person finance team',
      givenBy: 'A. Rao, finance lead',
      givenOn: '2026-12-20',
      quote: 'Month-end is a morning now.',
    },
    rec,
    '2026-12-31',
  );
  const downloaded = JSON.parse(
    JSON.stringify(
      caseStudy({
        report,
        facts,
        currency: 'INR',
        assumptions: { priceMonthly: 3000, costPerError: 2000 },
        consent,
        now: '2026-12-31T00:00:00.000Z',
      }),
    ),
  ) as Record<string, unknown>;
  const cs = checkCaseStudy('finance-team', downloaded);
  const built = buildSite({ appUrl: 'https://app.example.com', caseStudies: [cs] });
  const html = built.pages.get('case-studies/finance-team.html')!;
  assert.ok(html !== undefined);
  assert.match(html, /<h1 id="cs-title">A twelve-person finance team: a pilot of XO<\/h1>/);
  assert.match(html, /<tr><th scope="row">Hours a month-end takes \(hours a month\)<\/th><td>40<\/td><td>12<\/td><td>-70%<\/td><\/tr>/);
  assert.match(html, /<td>3,000 INR a month<\/td><td>Assumed<\/td>/);
  assert.match(html, /<td>12 hours a month<\/td><td>Measured<\/td>/);
  assert.match(html, /\+15,800 INR a month\./, '28 h × 500 + 3 × 2,000 − 1,200 − 3,000');
  assert.match(html, /Agreed for publishing by A\. Rao, finance lead on 2026-12-20/);
  assert.match(built.pages.get('case-studies/index.html')!, /<a href="finance-team\.html">a twelve-person finance team<\/a>/);
  for (const [path, page] of built.pages) assert.match(page, /case-studies\/index\.html">Case studies<\/a>/, `${path}: in the navigation`);
  assert.doesNotMatch(site.pages.get('index.html')!, /Case studies/, 'no case studies committed: no link to an empty page');

  // what Studio would not let you publish, the build refuses
  const without = (k: string) => Object.fromEntries(Object.entries(downloaded).filter(([key]) => key !== k));
  assert.throws(() => checkCaseStudy('x', { ...downloaded, publishable: false }), /not publishable/);
  assert.throws(() => checkCaseStudy('x', { ...without('consent'), consent: null }), /no recorded consent/);
  assert.throws(() => checkCaseStudy('x', { ...downloaded, results: (downloaded['results'] as unknown[]).slice(0, 1) }), /fewer than two/);
  const ret = downloaded['return'] as { monthly: Record<string, number> };
  assert.throws(
    () => checkCaseStudy('x', { ...downloaded, return: { ...ret, monthly: { ...ret.monthly, net: ret.monthly['net']! + 1000 } } }),
    (e: unknown) => e instanceof CaseStudyError && /does not add up/.test((e as Error).message),
  );
  assert.throws(() => checkCaseStudy('Finance Team', downloaded), /file name/);
  assert.throws(() => checkCaseStudy('x', { format: 'something-else' }), /not an xo-case-study\/1 file/);
});
