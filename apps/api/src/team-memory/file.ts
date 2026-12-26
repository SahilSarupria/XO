/** ADR 0121 — the team's memory as one text, in the plain form assistants take in: headings, one line each, and the ways of doing things. */
import type { Fact, HowTo } from './service.js';

export function asOneFile(facts: readonly Fact[], howTos: readonly HowTo[]): string {
  const topics = new Map<string, Fact[]>();
  for (const f of facts) topics.set(f.topic ?? 'General', [...(topics.get(f.topic ?? 'General') ?? []), f]);
  return [
    '# What our team knows',
    ...[...topics]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([t, fs]) => [`## ${t}`, ...fs.map((f) => `- [${(f.holds ?? f.at).slice(0, 10)}] ${f.text}`)].join('\n')),
    ...(howTos.length > 0
      ? ['# How we do it here', ...howTos.map((h) => [`## ${h.title}`, `Use this when: ${h.when}`, h.body].join('\n\n'))]
      : []),
  ]
    .join('\n\n')
    .concat('\n');
}
/** The file an assistant keeps one way of doing something in: a name, when to use it, and the instructions. */
export const asSkill = (h: HowTo): string =>
  `---\nname: ${
    h.title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64) || 'how-to'
  }\ndescription: ${JSON.stringify(h.when.replace(/\s+/g, ' '))}\n---\n\n${h.body}\n`;
