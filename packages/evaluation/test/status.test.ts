// Plan G-0 — the capability status register and the architecture document tell the truth about main: every claim has the evidence
// its level asks for, docs/STATUS.md is generated from the register, and docs/ARCHITECTURE.md places every workspace package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { checkCapabilities, renderStatusMarkdown, type CapabilityFile, type CapabilityRow } from '../src/index.js';
import { SUITES } from '../suites/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const file = JSON.parse(readFileSync(`${ROOT}evaluation/capabilities.json`, 'utf8')) as CapabilityFile;
const exists = (p: string) => existsSync(`${ROOT}${p}`);
const suites = SUITES.map((s) => s.id);
const check = (rows: readonly CapabilityRow[]) =>
  checkCapabilities({ format: 'xo-capability-status/1', capabilities: rows }, exists, suites);

test('G-0: the capability register follows its rules, and every evidence path exists on this branch', () => {
  assert.deepEqual(checkCapabilities(file, exists, suites), []);
  assert.ok(file.capabilities.length >= 40, 'the register covers the vision, not a sample of it');
});

test('G-0: docs/STATUS.md is generated from the register (regenerate with `npm run status -w @xo/evaluation -- --write`)', async () => {
  const fresh = await format(renderStatusMarkdown(file), { ...(await resolveConfig(`${ROOT}docs/STATUS.md`)), parser: 'markdown' });
  assert.equal(readFileSync(`${ROOT}docs/STATUS.md`, 'utf8'), fresh, 'docs/STATUS.md is stale');
});

test('G-0: a row moves on only through a known plan item', () => {
  for (const r of file.capabilities) if (r.next !== undefined) assert.match(r.next, /^(S1|T|G-[0-9]|P-[0-9])$/, r.id);
});

test('G-0: docs/ARCHITECTURE.md places every workspace package, and no longer calls the system "interfaces only"', () => {
  const doc = readFileSync(`${ROOT}docs/ARCHITECTURE.md`, 'utf8');
  const names = ['packages', 'apps'].flatMap((dir) =>
    readdirSync(`${ROOT}${dir}`)
      .filter((d) => existsSync(`${ROOT}${dir}/${d}/package.json`))
      .map((d) => (JSON.parse(readFileSync(`${ROOT}${dir}/${d}/package.json`, 'utf8')) as { name: string }).name),
  );
  assert.ok(names.length > 40);
  const missing = names.filter((n) => !doc.includes(`\`${n}\``));
  assert.deepEqual(missing, [], 'add each new package to the table in docs/ARCHITECTURE.md');
  assert.doesNotMatch(doc, /compiler-core \(interfaces only\)|registry-core \(interfaces only\)|runtime-core \(interfaces only\)/);
});

test('G-0: each level asks for its own kind of evidence', () => {
  const row = (over: Partial<CapabilityRow>): CapabilityRow => ({
    id: 'know.x',
    area: 'know',
    capability: 'x',
    level: 'implemented',
    evidence: ['packages/knowledge-base/test'],
    ...over,
  });
  assert.deepEqual(check([row({})]), []);
  assert.match(check([row({ evidence: ['packages/nope'] })]).join(), /does not exist/);
  assert.match(check([row({ level: 'absent' })]).join(), /absent capability has no evidence/);
  assert.match(check([row({ level: 'absent', evidence: [] })]).join(), /names its plan item/);
  assert.match(check([row({ level: 'integrated' })]).join(), /needs evidence under apps\//);
  assert.match(check([row({ level: 'tested', evidence: ['apps/api/src'] })]).join(), /needs an end-to-end test/);
  assert.match(check([row({ level: 'measured', evidence: ['apps/api/test'] })]).join(), /needs a measure/);
  assert.match(
    check([row({ level: 'measured', evidence: ['apps/api/test'], measure: { suite: 'nope', labels: 'synthetic' } })]).join(),
    /unknown evaluation suite/,
  );
  assert.match(check([row({ measure: { suite: 'v1-vertical', labels: 'synthetic' } })]).join(), /a measure makes it at least measured/);
  assert.match(
    check([
      row({ level: 'production-validated', evidence: ['apps/api/test'], measure: { suite: 'v1-vertical', labels: 'customer' } }),
    ]).join(),
    /needs a report under docs\/validation\//,
  );
  assert.match(check([row({}), row({})]).join(), /listed twice/);
  assert.match(check([row({ id: 'trust.x' })]).join(), /must start with its area/);
  assert.deepEqual(check([row({ evidence: ['packages/knowledge-base/test', '#62'] })]), [], 'a pull request may be cited beside a path');
});
