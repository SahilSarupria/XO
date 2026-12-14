/**
 * E10 — KNOWN_LIMITATIONS and STATUS stay true: every known limitation names the register item that owns it (or says plainly
 * why it is accepted), the lines found stale are gone, and STATUS lists the benchmark against a model (ADR 0086).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p: string) => readFileSync(`${ROOT}${p}`, 'utf8');

test('E10: every limitation names the register item that owns it, or why it is accepted', () => {
  const ids = new Set((JSON.parse(read('evaluation/register-ids.json')) as { ids: string[] }).ids);
  const lines = read('docs/KNOWN_LIMITATIONS.md').split('\n');
  const bullets = lines.map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.startsWith('- '));
  assert.ok(bullets.length > 50);
  const problems: string[] = [];
  for (const { l, n } of bullets) {
    const m = /^- \[([^\]]+)\] \S/.exec(l);
    if (m === null) {
      problems.push(`line ${n}: names no owner: ${l.slice(0, 80)}`);
      continue;
    }
    const tag = m[1]!;
    if (tag.startsWith('accepted: ')) {
      if (tag.length < 'accepted: '.length + 20) problems.push(`line ${n}: an acceptance needs its reason`);
    } else if (!ids.has(tag)) problems.push(`line ${n}: "${tag}" is not a register item`);
  }
  assert.deepEqual(problems, []);
});

test('E10: the stale lines are gone, and STATUS lists the benchmark against a model (ADR 0086)', () => {
  const limits = read('docs/KNOWN_LIMITATIONS.md');
  for (const stale of [
    'No cancel operation',
    'reports the parent as `failed` even when the other items completed',
    'Orphaned workflow runs',
    'there is no picker yet',
    'Studio has no column picker yet',
    'Studio does not yet show usage',
    'forEach conformance vectors are not written',
    'No production mail adapter',
    'Invite codes are bearer codes',
  ])
    assert.ok(!limits.includes(stale), `stale: ${stale}`);
  assert.match(read('docs/STATUS.md'), /ADR 0086/);
});
