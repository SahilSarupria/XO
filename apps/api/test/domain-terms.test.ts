/**
 * Understanding workstream (ADR 0079), cross-phase gate: generic code carries no domain words. The list of words comes from the
 * packs themselves (`domainTerms` in each blueprint pack), so a new pack extends the guard by adding its own.
 *
 * K13: the guard runs over every package's source, the API and the CLI (and the Studio files listed). Domain words live only in
 * the places made for them: packs, scenarios and evaluation sets, and folders named `lexicon/` (the words an engine reads by,
 * as data) or `domain/` (a pilot's or a demo's own content).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const GUARDED = [
  'packages/understanding/src',
  'packages/decision-ledger/src',
  'packages/database-creator/src',
  'apps/api/src/understanding',
  'apps/api/src/routes/understanding-routes.ts',
  'apps/studio/src/ui/Understanding.tsx',
  'apps/studio/src/platform/wire-understanding.ts',
  'packages/compiler/src/tabular/xlsb.ts',
  'apps/studio/src/ui/ExtensionsPanel.tsx',
  'apps/api/src/constructed',
  'apps/api/src/routes/constructed-workflow-routes.ts',
  'apps/studio/src/ui/StepsAndApprovals.tsx',
  'apps/api/src/goals',
  'apps/studio/src/ui/PlanDesigns.tsx',
  'apps/api/src/organisation',
  'apps/api/src/routes/organisation-routes.ts',
  'apps/studio/src/ui/HowXoSeesYourBusiness.tsx',
  'apps/studio/src/platform/wire-organisation.ts',
  'packages/capability-registry/src',
  'apps/api/src/capabilities',
  'apps/api/src/routes/capability-routes.ts',
  'apps/studio/src/ui/Capabilities.tsx',
  'apps/studio/src/platform/wire-capabilities.ts',
  'apps/api/src/routes/application-routes.ts',
  'apps/api/src/routes/xo-routes.ts',
  'packages/app-sdk/src',
  'apps/studio/src/ui/InstalledXos.tsx',
  'apps/studio/src/ui/OrganisationRules.tsx',
  'apps/studio/src/ui/Applications.tsx',
  'apps/studio/src/platform/wire-applications.ts',
  'apps/studio/src/ui/SuiteOnYourModel.tsx',
  'apps/studio/src/platform/wire-suite.ts',
];

/** K13: where domain words belong (data, not engine code). */
const DOMAIN_CONTENT: readonly RegExp[] = [
  /\/packs\//,
  /\/scenario\//,
  /\/lexicon\//,
  /\/domain\//,
  /^packages\/(?:ab-eval|benchmark|intelligence-eval|evaluation)\//,
];

/** Every package's source, the API and the CLI. */
const EVERY_PACKAGE = (): string[] => [
  ...readdirSync(join(ROOT, 'packages'))
    .map((p) => `packages/${p}/src`)
    .filter((p) => {
      try {
        return statSync(join(ROOT, p)).isDirectory();
      } catch {
        return false;
      }
    }),
  'apps/api/src',
  'apps/cli/src',
];

const files = (p: string): string[] => {
  const full = join(ROOT, p);
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full)
    .filter((f) => f !== 'node_modules' && f !== 'dist')
    .flatMap((f) => files(join(p, f)));
};

test('no pack’s domain words in any package’s generic code (K13)', () => {
  const packs = readdirSync(join(ROOT, 'apps/api/config/blueprint-packs')).filter((f) => f.endsWith('.json'));
  const terms = packs.flatMap(
    (f) =>
      (JSON.parse(readFileSync(join(ROOT, 'apps/api/config/blueprint-packs', f), 'utf8')) as { domainTerms?: string[] }).domainTerms ?? [],
  );
  assert.ok(terms.length >= 10, 'the packs declare their domain words');
  const found: string[] = [];
  const all = [...new Set([...GUARDED, ...EVERY_PACKAGE()].flatMap(files))]
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .filter((f) => !DOMAIN_CONTENT.some((r) => r.test(f.slice(ROOT.length))));
  assert.ok(all.length > 1000, `the guard reads every package (${all.length} files)`);
  for (const f of all) {
    const text = readFileSync(f, 'utf8');
    for (const t of terms)
      if (new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) found.push(`${f.slice(ROOT.length)}: “${t}”`);
  }
  assert.deepEqual(found, []);
});
