// Plan G-0: renders docs/STATUS.md from evaluation/capabilities.json, after checking the register's rules.
//   npm run status -w @xo/evaluation              check, and say whether docs/STATUS.md is current
//   npm run status -w @xo/evaluation -- --write   check, then write docs/STATUS.md
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { fileURLToPath } from 'node:url';
import { checkCapabilities, renderStatusMarkdown, type CapabilityFile } from '../src/index.js';
import { SUITES } from './index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const file = JSON.parse(readFileSync(`${ROOT}evaluation/capabilities.json`, 'utf8')) as CapabilityFile;
const problems = checkCapabilities(
  file,
  (p) => existsSync(`${ROOT}${p}`),
  SUITES.map((s) => s.id),
);
if (problems.length > 0) {
  process.stderr.write(`evaluation/capabilities.json has problems:\n  - ${problems.join('\n  - ')}\n`);
  process.exit(1);
}
// Formatted as the repository's format check expects, so the committed file passes `npm run format:check`.
const markdown = await format(renderStatusMarkdown(file), { ...(await resolveConfig(`${ROOT}docs/STATUS.md`)), parser: 'markdown' });
if (process.argv.includes('--write')) {
  writeFileSync(`${ROOT}docs/STATUS.md`, markdown);
  process.stderr.write('wrote docs/STATUS.md\n');
} else {
  const current = existsSync(`${ROOT}docs/STATUS.md`) && readFileSync(`${ROOT}docs/STATUS.md`, 'utf8') === markdown;
  process.stderr.write(current ? 'docs/STATUS.md is current\n' : 'docs/STATUS.md is out of date: run with --write\n');
  if (!current) process.exit(1);
}
