#!/usr/bin/env node
/**
 * V5 — verifies an XO auditor bundle with nothing but Node (18 or later): no XO software, no network, no dependencies.
 *
 *   node verify-auditor-bundle.mjs <bundle.json> [--key-id <id the operator gave you>]
 *
 * Checks, and says which failed:
 *   1. each section's SHA-256 (of its canonical JSON: keys sorted, no spaces) equals its digest;
 *   2. the Ed25519 signature verifies over the canonical JSON of { digests, format, generatedAt, workspaceId };
 *   3. the key id is the first 32 hex of SHA-256 of the public key's SPKI DER (and, with --key-id, equals the one given);
 *   4. the audit history's hash chain: each entry's hash is SHA-256 of its canonical JSON without the hash, each prevHash the
 *      previous entry's hash, sequence numbers consecutive, and the last hash the head the server recorded.
 * Exit code 0 when every check passes, 1 otherwise.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}
const sha = (s) => createHash('sha256').update(s).digest('hex');

export function verifyAuditorBundle(bundle, expectedKeyId) {
  const problems = [];
  const passed = [];
  if (bundle?.format !== 'xo.auditor-bundle.v1')
    return { ok: false, problems: ['this is not an XO auditor bundle (xo.auditor-bundle.v1)'], passed };
  for (const name of ['history', 'rules', 'approvals', 'modelCalls', 'maskedFields']) {
    const want = bundle.digests?.[name];
    const got = `sha256:${sha(canonicalJson(bundle.sections?.[name]))}`;
    if (want !== got) problems.push(`section "${name}" does not match its digest`);
    else passed.push(`section "${name}" matches its digest`);
  }
  let key;
  try {
    key = createPublicKey(bundle.signature.publicKeyPem);
  } catch {
    problems.push('the public key cannot be read');
  }
  if (key !== undefined) {
    const keyId = sha(key.export({ type: 'spki', format: 'der' })).slice(0, 32);
    if (keyId !== bundle.signature.keyId) problems.push('the key id does not belong to the public key');
    else passed.push(`the key id ${keyId} belongs to the public key`);
    if (expectedKeyId !== undefined && expectedKeyId !== keyId)
      problems.push(`the key id is not the one you were given (${expectedKeyId})`);
    else if (expectedKeyId !== undefined) passed.push('the key id is the one you were given');
    const signed = canonicalJson({
      format: bundle.format,
      workspaceId: bundle.workspaceId,
      generatedAt: bundle.generatedAt,
      digests: bundle.digests,
    });
    let good = false;
    try {
      good = verify(null, Buffer.from(signed, 'utf8'), key, Buffer.from(bundle.signature.value, 'base64'));
    } catch {
      good = false;
    }
    if (!good) problems.push('the signature does not verify');
    else passed.push('the Ed25519 signature verifies');
  }
  // the history's hash chain
  const h = bundle.sections?.history;
  const entries = Array.isArray(h?.entries) ? h.entries : [];
  let prev;
  let broken;
  for (const e of entries) {
    const { hash, ...rest } = e;
    if (`sha256:${sha(canonicalJson(rest))}` !== hash) {
      broken = `entry ${e.seq}: its hash does not recompute`;
      break;
    }
    if (prev !== undefined && (e.seq !== prev.seq + 1 || e.prevHash !== prev.hash)) {
      broken = `entry ${e.seq}: it does not follow entry ${prev.seq}`;
      break;
    }
    prev = e;
  }
  if (broken !== undefined) problems.push(`the audit history's chain is broken at ${broken}`);
  else if (prev !== undefined && h?.integrity?.headHash !== undefined && h.integrity.headHash !== prev.hash)
    problems.push('the last entry is not the head the server recorded');
  else passed.push(`the audit history's chain holds over ${entries.length} entries`);
  return { ok: problems.length === 0, problems, passed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (file === undefined) {
    process.stderr.write('usage: node verify-auditor-bundle.mjs <bundle.json> [--key-id <id>]\n');
    process.exit(2);
  }
  const i = process.argv.indexOf('--key-id');
  const r = verifyAuditorBundle(JSON.parse(readFileSync(file, 'utf8')), i > 0 ? process.argv[i + 1] : undefined);
  for (const p of r.passed) process.stdout.write(`ok    ${p}\n`);
  for (const p of r.problems) process.stdout.write(`FAIL  ${p}\n`);
  process.stdout.write(r.ok ? 'The bundle verifies.\n' : 'The bundle does NOT verify.\n');
  process.exit(r.ok ? 0 : 1);
}
