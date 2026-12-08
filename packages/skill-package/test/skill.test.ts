import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  checkStructureOnly,
  digestOf,
  headersOf,
  signSkill,
  SKILL_FORMAT,
  SkillPackageError,
  verifySkill,
  type SkillContent,
  type SkillLayout,
} from '../src/index.js';

const keys = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
};
const layout: SkillLayout = {
  id: 'lay_abc',
  schemaId: 'pack.lines',
  schemaVersion: 1,
  keys: ['policy no', 'total brkg'],
  columnMaps: { lines: { policy_number: 'POLICY_NO', brokerage: 'TOTAL_BRKG' } },
  record: { decisions: 12, confirmed: 3, corrected: 0 },
};
const content = (over: Partial<SkillContent> = {}): SkillContent => ({
  format: SKILL_FORMAT,
  id: 'skl_1',
  name: 'Statement reconciliation',
  version: 1,
  createdAt: '2026-12-08T10:00:00Z',
  workflow: { blueprintId: 'pack.reconcile', goal: 'Reconcile statements', blueprint: { id: 'pack.reconcile', schemas: [] } },
  knowledge: {
    layouts: [layout],
    relationship: { referenceColumn: 'policy_number', reportedColumn: 'policy_number' },
    tolerance: { minor: 1 },
  },
  discloses: { headers: headersOf([layout]) },
  ...over,
});

describe('a skill package', () => {
  it('is signed and verifies; its digest is its content', () => {
    const p = signSkill(content(), keys());
    assert.equal(verifySkill(JSON.parse(JSON.stringify(p))).digest, digestOf(content()));
  });

  it('refuses content changed after signing, a wrong key, and a forged key id', () => {
    const p = signSkill(content(), keys());
    const changed = { ...p, content: { ...p.content, name: 'Other' } };
    assert.throws(() => verifySkill(changed), /changed after it was signed/);
    const other = keys();
    assert.throws(
      () => verifySkill({ ...p, publisher: { keyId: p.publisher.keyId, publicKeyPem: other.publicKeyPem } }),
      /does not verify|does not match/,
    );
    assert.throws(() => verifySkill({ ...p, publisher: { ...p.publisher, keyId: 'x' } }), /key id/);
  });

  it('carries structure only: every header is disclosed, and runs, free text and odd counts are refused', () => {
    assert.throws(() => checkStructureOnly(content({ discloses: { headers: ['policy no'] } })), /listed in discloses/);
    assert.throws(
      () => checkStructureOnly(content({ workflow: { blueprintId: 'b', goal: 'g', blueprint: { proven: { documents: 3 } } } })),
      /record of its own runs/,
    );
    const free = { ...layout, columnMaps: { lines: { policy_number: 'a value\nwith lines' } } };
    assert.throws(
      () => checkStructureOnly(content({ knowledge: { layouts: [free] }, discloses: { headers: headersOf([free]) } })),
      SkillPackageError,
    );
    const neg = { ...layout, record: { decisions: -1, confirmed: 0, corrected: 0 } };
    assert.throws(() => checkStructureOnly(content({ knowledge: { layouts: [neg] } })), /counts/);
    assert.throws(
      () => checkStructureOnly(content({ knowledge: { layouts: [], relationship: { referenceColumn: 'a b', reportedColumn: 'x' } } })),
      /by id/,
    );
  });

  it('refuses another format and an unsigned object', () => {
    assert.throws(
      () =>
        verifySkill({
          content: { ...content(), format: 'xo-skill/9' },
          digest: 'x',
          signature: 'y',
          publisher: { keyId: 'k', publicKeyPem: 'p' },
        }),
      /reads xo-skill\/1/,
    );
    assert.throws(() => verifySkill({ content: content() }), /a digest, a publisher and a signature/);
  });
});
