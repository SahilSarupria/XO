/**
 * C9 — the catalogue XO's application SDKs for Python, Java and Go check a manifest against, generated from XO's own capability
 * contracts so the four SDKs never disagree with XO about what a contract takes and gives.
 *
 *   node --import tsx scripts/generate-catalogue.ts          # writes sdks/app/catalogue.json and each SDK's bundled copy
 *   node --import tsx scripts/generate-catalogue.ts --check  # exits 1 when what is committed differs (a test runs this)
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGUE, FAMILIES, ROLES } from '@xo/capability-registry';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const COPIES = [
  'sdks/app/catalogue.json',
  'sdks/app/python/xo_app/catalogue.json',
  'sdks/app/java/src/main/resources/xo/app/catalogue.json',
  'sdks/app/go/catalogue.json',
] as const;

/** What an SDK needs of each contract to check a manifest: its shape, never its words for goals. */
export function catalogueJson(): string {
  const doc = {
    format: 'xo.app-sdk-catalogue/1',
    families: FAMILIES,
    roles: ROLES,
    types: ['string', 'number', 'boolean', 'date', 'file'],
    contracts: CATALOGUE.map((c) => ({
      id: c.id,
      family: c.family,
      title: c.title,
      permission: c.permission,
      sideEffect: c.sideEffect,
      inputs: c.inputs.map((i) => ({ name: i.name, required: i.required, ...(i.role !== undefined ? { role: i.role } : {}) })),
      outputs: c.outputs.map((o) => ({ name: o.name, ...(o.role !== undefined ? { role: o.role } : {}) })),
      ...(c.moneyInput !== undefined ? { moneyInput: c.moneyInput } : {}),
      verification: c.verification,
    })),
  };
  return `${JSON.stringify(doc, null, 1)}\n`;
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const want = catalogueJson();
  let stale = 0;
  for (const rel of COPIES) {
    const path = join(ROOT, rel);
    if (check) {
      const have = await readFile(path, 'utf8').catch(() => '');
      if (have !== want) {
        process.stderr.write(`${rel} is not what XO's contracts generate: run scripts/generate-catalogue.ts\n`);
        stale++;
      }
    } else {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, want);
    }
  }
  if (stale > 0) process.exit(1);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) await main();
