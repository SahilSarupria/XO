#!/usr/bin/env node
// Screenshots of the Experience Object screens in a running demo (npm run demo), driven in Chromium/Chrome by Playwright.
//
//   npm i --no-save playwright-core   (once; or have it anywhere on NODE_PATH)
//   node scripts/demo/screenshots.mjs [--out docs/screenshots/experience-objects] [--chrome /usr/bin/google-chrome]
//
// It signs in with the demo's access key, walks the screens a person would, and writes one PNG per screen. It reads, tries a
// decision and designs a workflow; it approves nothing.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const opt = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const out = resolve(root, opt('out', 'docs/screenshots/experience-objects'));
const studio = opt('studio', `http://127.0.0.1:${process.env.DEMO_STUDIO_PORT ?? 5180}`);
let chromium;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  console.error('playwright-core is not installed: run `npm i --no-save playwright-core` first');
  process.exit(1);
}
const key = readFileSync(join(root, '.xo-dev/demo/access-key.txt'), 'utf8').trim();
const ws = JSON.parse(readFileSync(join(root, '.xo-dev/demo/seeded.json'), 'utf8')).workspaceId;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: opt('chrome', process.env.CHROME_PATH ?? '/usr/bin/google-chrome'),
  args: ['--no-sandbox', '--no-proxy-server'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error' && !/status of 404/.test(m.text())) problems.push(m.text().slice(0, 200));
});
const pause = (ms = 1500) => page.waitForTimeout(ms);
const go = async (path) => {
  await page.evaluate((p) => {
    history.pushState({}, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, `/w/${ws}/${path}`);
  await pause();
};
const click = async (text, exact = true) => {
  await page.getByText(text, { exact }).first().click();
  await pause();
};
const shot = async (name, opts = {}) => {
  if (opts.scrollTo !== undefined) {
    await page.getByText(opts.scrollTo, { exact: opts.exact ?? false }).first().scrollIntoViewIfNeeded();
    await pause(500);
  }
  await page.screenshot({ path: join(out, `${name}.png`), fullPage: opts.full ?? false });
  console.log(`  ${name}.png`);
};

await page.goto(`${studio}/?dev=1`);
await pause(1500);
await page.fill('#api-key', key);
await page.locator('form[aria-label="Development sign-in"] button').first().click();
await pause(2500);

// 1. home and its dashboard
await go('home');
await shot('01-home');
await page.mouse.wheel(0, 900);
await pause(1200);
await shot('02-home-dashboard');

// the approvals inbox: what waits for a person, wherever it came from
await go('inbox');
await shot('02b-inbox');

// 2. chat
await go('ask');
await shot('03-chat');

// 3. Settings → What XO can do → installed XOs, and trying a decision
await go('settings');
await click('What XO can do');
await shot('04-installed-xos', { scrollTo: 'Expertise installed here' });
const tryBox = page.getByText('Try a decision', { exact: true }).first();
await tryBox.scrollIntoViewIfNeeded();
const inputs = page.locator('[aria-label="Try a decision"] input:not([type=checkbox])');
const values = ['25', '1', 'yes', '24800'];
for (let i = 0; i < Math.min(await inputs.count(), values.length); i++) await inputs.nth(i).fill(values[i]);
await page.locator('[aria-label="Try a decision"]').getByRole('button', { name: 'Ask', exact: true }).click();
await pause(1500);
await shot('05-xo-try-decision', { scrollTo: 'Try a decision', exact: true });

// 4. applications, one application's detail (what it can do, how its data maps, what its events start), and kept versions
const el = async (name, locator) => {
  await locator.first().scrollIntoViewIfNeeded();
  await pause(400);
  await locator.first().screenshot({ path: join(out, `${name}.png`) });
  console.log(`  ${name}.png`);
};
await el('06-applications', page.locator('section[aria-labelledby="apps-h"]'));
await el('07-application-detail', page.locator('[aria-label="Application: PolicyDesk"]'));
await el('08-kept-versions', page.locator('section:has([aria-label="Kept versions"])').last());

await go('settings');
await click('What XO can do');
await el('08b-proposed-xos', page.locator('section[aria-labelledby="xop-h"]'));

// 5. organisation rules
await go('knowledge');
await el('09-organisation-rules', page.locator('section:has-text("Landlord renewals go to a person")').last());

// 6. a new workflow design: who does each part
await go('work');
await page
  .locator('section[aria-labelledby="steps-h"] textarea')
  .fill('Find policies due for renewal, decide which are eligible, then create a renewal quote in PolicyDesk for each eligible policy');
await page.getByRole('button', { name: 'Design it' }).click();
await page.getByText('Who does each part').first().waitFor({ timeout: 20000 });
await pause(800);
await el('10-design-who-does-each-part', page.locator('section[aria-labelledby="steps-h"] article.cmp-card').first());
await el('10b-design-needs-an-xo', page.locator('[aria-label="Does this need an XO?"]').first());
// a goal no installed XO covers: the gap, and the proposal it is noted as
await page.locator('section[aria-labelledby="steps-h"] textarea').fill('Review each supplier contract and flag those whose indemnity clause is unlimited');
await page.getByRole('button', { name: 'Design it' }).click();
await page.getByText('No installed XO covers this').first().waitFor({ timeout: 20000 });
await pause(800);
await el('10c-design-no-xo-covers-this', page.locator('[aria-label="Does this need an XO?"]').first());

// 7. the run waiting for approval: what is done, what is left out and why, what is for a person
await go('work');
await page.getByText(/Open the run of/).first().click();
await page.getByRole('group', { name: 'Approve these changes' }).waitFor({ timeout: 15000 });
await el('11-run-approval', page.locator('.plan-run:has([aria-label="Approve these changes"])'));

await browser.close();
if (problems.length > 0) console.log(`console errors:\n  ${[...new Set(problems)].join('\n  ')}`);
