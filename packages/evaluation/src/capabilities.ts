/**
 * Plan G-0 — the capability status register (`evaluation/capabilities.json`, rendered to `docs/STATUS.md`).
 *
 * One row per capability of the XO vision, with how far it is known to work and how that is known, so that "implemented",
 * "integrated", "tested", "measured" and "production-validated" cannot be confused. The levels are ordered, and each one
 * asks for evidence of a kind (see LEVELS). The commercial readiness register (R1 to R18, `evaluation/register.json`)
 * stays separate: it is about a first pilot, this is about the product.
 */

export const LEVELS = ['absent', 'implemented', 'integrated', 'tested', 'measured', 'production-validated'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_MEANING: Readonly<Record<Level, string>> = {
  absent: 'Not built. The row names the plan item that builds it, or why it is deferred.',
  implemented: 'Code exists with its own unit tests, but the product does not reach it end to end.',
  integrated: 'Reachable through a product door (the API, the CLI or Studio), with tests there.',
  tested: 'Exercised end to end through a product door, against fakes where outside services are involved.',
  measured: 'Also scored by an evaluation suite on a labelled set; the row says what kind of labels.',
  'production-validated': 'Shown with real data, real providers or a real customer; the evidence is a report in docs/validation/.',
};

export const AREAS = [
  'understand',
  'know',
  'capabilities',
  'compose',
  'execute',
  'trust',
  'learn',
  'converse',
  'studio',
  'operate',
  'ecosystem',
] as const;
export type Area = (typeof AREAS)[number];

export const AREA_TITLE: Readonly<Record<Area, string>> = {
  understand: 'Understand the environment',
  know: 'Build organizational knowledge',
  capabilities: 'Discover capabilities',
  compose: 'Compose work',
  execute: 'Execute under governance',
  trust: 'Identity, security and data protection',
  learn: 'Learn and improve',
  converse: 'Conversation and model intelligence',
  studio: 'Studio',
  operate: 'Operate as a product',
  ecosystem: 'Experience Objects and the ecosystem',
};

/** The kinds of labelled set, from weakest to strongest. `synthetic` sets were written by us; `blind` ones by a session that had not seen the code under test (plan D-C7). */
export const LABELS = ['synthetic', 'curated-public', 'blind', 'customer'] as const;
export type Labels = (typeof LABELS)[number];

export interface CapabilityRow {
  readonly id: string;
  readonly area: Area;
  readonly capability: string;
  readonly level: Level;
  /** Repository paths (files or folders) that show the level. Pull requests may be cited as `#NN` in addition. */
  readonly evidence: readonly string[];
  /** For `measured` and above: the evaluation suite and the kind of labels it scores against. */
  readonly measure?: { readonly suite: string; readonly labels: Labels };
  /** What it cannot do yet, in plain words. */
  readonly limits?: string;
  /** The plan item that moves it on (`G-3`, `P-1`, `S1`, `T` for the owner's final tests). */
  readonly next?: string;
}

export interface CapabilityFile {
  readonly format: 'xo-capability-status/1';
  readonly note?: string;
  readonly capabilities: readonly CapabilityRow[];
}

const rank = (l: Level): number => LEVELS.indexOf(l);
const isPr = (e: string): boolean => /^#\d+$/.test(e);
const isProductTest = (e: string): boolean =>
  /^apps\/[^/]+\/(test|visual)(\/|$)/.test(e) || e === 'scripts/smoke-instance.mjs' || e.startsWith('docs/runtime/MANDATORY_SCENARIOS');
const isProductDoor = (e: string): boolean => e.startsWith('apps/') || e === 'scripts/smoke-instance.mjs';

/**
 * Checks the register's rules. `exists` says whether a repository path exists; `suites` lists the evaluation suite ids.
 * Returns the problems, empty when the register is sound.
 */
export function checkCapabilities(file: CapabilityFile, exists: (path: string) => boolean, suites: readonly string[]): readonly string[] {
  const problems: string[] = [];
  if (file.format !== 'xo-capability-status/1') problems.push(`format must be xo-capability-status/1`);
  const seen = new Set<string>();
  for (const r of file.capabilities) {
    const p = (m: string) => problems.push(`${r.id}: ${m}`);
    if (!/^[a-z]+\.[a-z0-9-]+$/.test(r.id)) p('id must be <area>.<name> in lower case');
    if (seen.has(r.id)) p('listed twice');
    seen.add(r.id);
    if (!AREAS.includes(r.area)) p(`unknown area ${r.area}`);
    else if (!r.id.startsWith(`${r.area}.`)) p(`id must start with its area (${r.area}.)`);
    if (!LEVELS.includes(r.level)) {
      p(`unknown level ${r.level}`);
      continue;
    }
    if (r.capability.trim() === '') p('needs a capability');
    const paths = r.evidence.filter((e) => !isPr(e));
    for (const e of paths) if (!exists(e)) p(`evidence ${e} does not exist`);
    if (r.level === 'absent') {
      if (r.evidence.length > 0) p('an absent capability has no evidence');
      if (r.next === undefined && r.limits === undefined)
        p('an absent capability names its plan item (next) or why it is deferred (limits)');
      if (r.measure !== undefined) p('an absent capability is not measured');
      continue;
    }
    if (paths.length === 0) p('needs at least one evidence path');
    if (rank(r.level) >= rank('integrated') && !paths.some(isProductDoor)) p(`${r.level} needs evidence under apps/ (a product door)`);
    if (rank(r.level) >= rank('tested') && !paths.some(isProductTest))
      p(`${r.level} needs an end-to-end test under apps/*/test or apps/studio/visual`);
    if (rank(r.level) >= rank('measured')) {
      if (r.measure === undefined) p(`${r.level} needs a measure (suite and labels)`);
      else {
        if (!suites.includes(r.measure.suite)) p(`unknown evaluation suite ${r.measure.suite}`);
        if (!LABELS.includes(r.measure.labels)) p(`unknown labels ${r.measure.labels}`);
      }
    } else if (r.measure !== undefined) p(`a measure makes it at least measured, not ${r.level}`);
    if (r.level === 'production-validated') {
      if (!paths.some((e) => e.startsWith('docs/validation/'))) p('production-validated needs a report under docs/validation/');
      if (r.measure !== undefined && r.measure.labels !== 'customer') p('production-validated is measured on customer labels');
    }
  }
  return problems;
}

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const LEVEL_WORDS: Readonly<Record<Level, string>> = {
  absent: 'Absent',
  implemented: 'Implemented',
  integrated: 'Integrated',
  tested: 'Tested',
  measured: 'Measured',
  'production-validated': 'Production-validated',
};

/** Renders `docs/STATUS.md` from the register. Deterministic: the test compares it with the committed file. */
export function renderStatusMarkdown(file: CapabilityFile): string {
  const rows = file.capabilities;
  const out: string[] = [
    '# XO capability status',
    '',
    '<!-- Generated from evaluation/capabilities.json by `npm run status -w @xo/evaluation -- --write`. Do not edit by hand. -->',
    '',
    'How far each capability of the XO vision is known to work, and how that is known. A capability is only as far as its',
    'weakest proof: a passing unit test is "implemented", not "works". What each part cannot do is in',
    '[`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md); how it is built is in [`ARCHITECTURE.md`](ARCHITECTURE.md); what blocks a',
    'first pilot with real customer data is the commercial readiness register (`evaluation/register.json`, R1 to R18,',
    'reported in `evaluation/REPORT.md`).',
    '',
    '## The levels',
    '',
    '| Level | Means |',
    '| --- | --- |',
    ...LEVELS.map((l) => `| ${LEVEL_WORDS[l]} | ${LEVEL_MEANING[l]} |`),
    '',
    'Labels on a measured row: **synthetic** (written by us), **curated-public** (public documents labelled by us), **blind**',
    "(labelled by a session that had not seen the code under test), **customer** (a customer's own data).",
    '',
    '## Summary',
    '',
    `| Area | ${LEVELS.map((l) => LEVEL_WORDS[l]).join(' | ')} |`,
    `| --- | ${LEVELS.map(() => '---:').join(' | ')} |`,
  ];
  for (const a of AREAS) {
    const inArea = rows.filter((r) => r.area === a);
    if (inArea.length === 0) continue;
    out.push(`| ${AREA_TITLE[a]} | ${LEVELS.map((l) => String(inArea.filter((r) => r.level === l).length || '')).join(' | ')} |`);
  }
  out.push(`| **All** | ${LEVELS.map((l) => `**${rows.filter((r) => r.level === l).length}**`).join(' | ')} |`, '');
  for (const a of AREAS) {
    const inArea = rows.filter((r) => r.area === a);
    if (inArea.length === 0) continue;
    out.push(`## ${AREA_TITLE[a]}`, '', '| Capability | Level | Evidence | Limits | Next |', '| --- | --- | --- | --- | --- |');
    for (const r of inArea) {
      const level = r.measure !== undefined ? `${LEVEL_WORDS[r.level]} (${r.measure.suite}, ${r.measure.labels})` : LEVEL_WORDS[r.level];
      const evidence = r.evidence.length === 0 ? '' : r.evidence.map((e) => (isPr(e) ? e : `\`${e}\``)).join('<br>');
      out.push(`| ${cell(r.capability)} | ${level} | ${evidence} | ${cell(r.limits ?? '')} | ${r.next ?? ''} |`);
    }
    out.push('');
  }
  return `${out.join('\n')}`;
}
