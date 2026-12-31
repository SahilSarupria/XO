/** X20: `xo conformance` runs the role suites and says, check by check, what held. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conformanceCommand } from '../src/commands/registry/conformance.js';

test('xo conformance distribution and loader pass, and print each check with its requirement', async () => {
  let out = '';
  const code = await conformanceCommand({ role: 'all', json: false, write: (s) => (out += s) });
  assert.equal(code, 0, out);
  assert.match(out, /distribution — @xo\/package-sdk: conformant/);
  assert.match(out, /✓ distribution\.reject-tampered-component {2}§9\.2 each component is checked against its declared hash/);
  assert.match(out, /loader — @xo\/capability-layer: conformant/);
});

test('xo conformance registry needs an address, and fails an address that is not a catalogue', async () => {
  let out = '';
  assert.equal(await conformanceCommand({ role: 'registry', json: false, write: (s) => (out += s) }), 1);
  assert.match(out, /needs the catalogue’s address/);
  out = '';
  assert.equal(
    await conformanceCommand({
      role: 'registry',
      catalogue: 'https://example.invalid/not-a-catalogue',
      json: true,
      write: (s) => (out += s),
    }),
    1,
  );
  const report = JSON.parse(out) as { passed: boolean; checks: { id: string; ok: boolean }[] };
  assert.equal(report.passed, false);
  assert.deepEqual(
    report.checks.map((c) => c.id),
    ['registry.address'],
  );
  out = '';
  assert.equal(await conformanceCommand({ role: 'nonsense', json: false, write: (s) => (out += s) }), 1);
  assert.match(out, /xo conformance registry <catalogue-address>/);
});
