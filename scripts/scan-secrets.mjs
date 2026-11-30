#!/usr/bin/env node
/**
 * P-4 — a secret scan over every tracked file, with no download and no network: high-signal patterns only (live credentials of
 * well-known services and private keys), so a finding is worth stopping for. Test material is allowed where it is marked as such:
 * private keys under test/ or fixtures/ directories (throwaway, generated for tests), and lines carrying `secret-scan: allow`.
 *
 *   node scripts/scan-secrets.mjs            # scan the tracked files; exit 1 on a finding
 *   node scripts/scan-secrets.mjs --self-test
 *
 * A finding prints the file, the line and the kind, never the matched value.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

export const PATTERNS = [
  { kind: 'AWS access key id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { kind: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/ },
  { kind: 'Slack token', re: /\bxox[abprs]-[0-9A-Za-z-]{20,}\b/ },
  { kind: 'Stripe live key', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/ },
  { kind: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{40,}\b/ },
  { kind: 'OpenAI API key', re: /\bsk-(?:proj-)?[A-Za-z0-9]{40,}\b/ },
  { kind: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { kind: 'private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/, testMaterialAllowed: true },
];

const TEST_PATH = /(^|\/)(test|tests|fixtures|__fixtures__|testdata)\//;
const ALLOW = /secret-scan: allow/;

export function scanText(path, text) {
  const findings = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (ALLOW.test(line)) continue;
    for (const p of PATTERNS) {
      if (!p.re.test(line)) continue;
      if (p.testMaterialAllowed === true && TEST_PATH.test(path)) continue;
      findings.push({ path, line: i + 1, kind: p.kind });
    }
  }
  return findings;
}

function selfTest() {
  const k = (s) => s.join(''); // built at run time so this file holds no literal secret
  const cases = [
    [k(['AKIA', 'ABCDEFGHIJKLMNOP']), 'AWS access key id'],
    [k(['ghp_', 'a'.repeat(36)]), 'GitHub token'],
    [k(['xoxb-', '1'.repeat(24)]), 'Slack token'],
    [k(['sk_live_', 'b'.repeat(24)]), 'Stripe live key'],
    [k(['-----BEGIN ', 'PRIVATE KEY-----']), 'private key'],
  ];
  for (const [text, kind] of cases) {
    const f = scanText('src/app.ts', `const x = "${text}";`);
    if (f.length !== 1 || f[0].kind !== kind) throw new Error(`self-test: ${kind} was not found`);
  }
  if (scanText('packages/x/test/pki.ts', k(['-----BEGIN ', 'PRIVATE KEY-----'])).length !== 0)
    throw new Error('self-test: test keys are allowed');
  if (scanText('src/a.ts', `${k(['AKIA', 'ABCDEFGHIJKLMNOP'])} // secret-scan: allow`).length !== 0)
    throw new Error('self-test: allow marker');
  if (scanText('src/a.ts', 'sk_test_123 and AKIA-not-a-key').length !== 0) throw new Error('self-test: false positive');
  process.stdout.write('secret scan self-test: ok\n');
}

if (process.argv.includes('--self-test')) selfTest();
else {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter((f) => f !== '');
  const findings = [];
  for (const f of files) {
    let st;
    try {
      st = statSync(f);
    } catch {
      continue; // deleted in the working tree
    }
    if (!st.isFile() || st.size > 2_000_000) continue;
    const buf = readFileSync(f);
    if (buf.subarray(0, 8000).includes(0)) continue; // binary
    findings.push(...scanText(f, buf.toString('utf8')));
  }
  for (const x of findings) process.stdout.write(`${x.path}:${x.line}: looks like a ${x.kind}\n`);
  process.stdout.write(`secret scan: ${files.length} tracked files, ${findings.length} finding${findings.length === 1 ? '' : 's'}\n`);
  process.exit(findings.length === 0 ? 0 : 1);
}
