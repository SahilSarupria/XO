/**
 * ADR 0121 and 0125 — the team's memory in the forms assistants take in: one text of plain lines, and one folder for each way of doing
 * something in the open Agent Skills format, which Claude, ChatGPT and others read. Each copy carries a label, so that XO knows it again
 * when it comes back and can say whether it is out of date or was changed there.
 */
import { createHash } from 'node:crypto';
import type { Fact, HowTo } from './service.js';

export function asOneFile(facts: readonly Fact[], howTos: readonly HowTo[]): string {
  return [
    '# What our team knows',
    ...linesByTopic(facts, true),
    ...(howTos.length > 0
      ? ['# How we do it here', ...howTos.map((h) => [`## ${h.title}`, `Use this when: ${h.when}`, h.body].join('\n\n'))]
      : []),
  ]
    .join('\n\n')
    .concat('\n');
}
function linesByTopic(facts: readonly Fact[], dated: boolean): string[] {
  const topics = new Map<string, Fact[]>();
  for (const f of facts) topics.set(f.topic ?? 'General', [...(topics.get(f.topic ?? 'General') ?? []), f]);
  return [...topics]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([t, fs]) => [`## ${t}`, ...fs.map((f) => `- ${dated ? `[${(f.holds ?? f.at).slice(0, 10)}] ` : ''}${f.text}`)].join('\n'));
}
const short = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);
/** When to use it, as the format takes it: one line, no angle brackets, not too long. */
const inOneLine = (when: string) => when.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1024).trim();
/** What a way of doing something says, as one mark: the same words, the same mark, here and in a browser (`arrivals/marks.ts`). */
export const markOfHowTo = (h: Pick<HowTo, 'when' | 'body'>): string =>
  short(`${inOneLine(h.when)}\n${h.body.replace(/\r\n?/g, '\n').trim()}`);
export const markOfFacts = (facts: readonly Fact[]): string =>
  short(
    facts
      .map((f) => `${f.topic ?? ''}\t${f.text}`)
      .sort()
      .join('\n'),
  );
/** Letters, digits and single hyphens, as the format asks; the makers keep their own names for themselves. */
export function folderNameOf(title: string, id: string): string {
  const name = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\b(?:claude|anthropic)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)
    .replace(/-+$/, '');
  // a title in another alphabet has a name made from what XO calls it
  return name.length >= 3 ? name : `how-to-${id.slice(-8)}`;
}
const skill = (name: string, description: string, xo: string, mark: string, body: string) =>
  `---\nname: ${name}\ndescription: ${JSON.stringify(inOneLine(description))}\nmetadata:\n  xo: ${JSON.stringify(xo)}\n  xo-copy: ${JSON.stringify(mark)}\n---\n\n${body.trim()}\n`;
/** The file an assistant keeps one way of doing something in: a name, when to use it, and the instructions. */
export const asSkill = (h: HowTo): string => skill(folderNameOf(h.title, h.howToId), h.when, h.howToId, markOfHowTo(h), h.body);

export interface CopyFile {
  /** `folder/SKILL.md`: the folder is named as the skill is. */
  readonly path: string;
  readonly title: string;
  readonly text: string;
}
export const KNOWN_FOLDER = 'what-our-team-knows';
/** Everything for an assistant that cannot sign in: a folder for each way of doing something, and one with the lines. */
export function asFolders(facts: readonly Fact[], howTos: readonly HowTo[]): CopyFile[] {
  const used = new Set<string>([KNOWN_FOLDER]);
  const out: CopyFile[] = [];
  if (facts.length > 0)
    out.push({
      path: `${KNOWN_FOLDER}/SKILL.md`,
      title: 'What our team knows',
      text: skill(
        KNOWN_FOLDER,
        `What our company has written down about itself: its people, customers, rules and habits. Read it before answering anything about how we work. It covers ${[...new Set(facts.map((f) => f.topic).filter((t) => t !== undefined))].slice(0, 30).join(', ') || 'the way we work'}.`,
        'team-memory',
        markOfFacts(facts),
        `These lines were true when this copy was taken. Where the person says otherwise, the person is right.\n\n${linesByTopic(facts, false).join('\n\n')}`,
      ),
    });
  for (const h of howTos) {
    let name = folderNameOf(h.title, h.howToId);
    if (used.has(name)) name = `${name.slice(0, 50)}-${h.howToId.slice(-6)}`;
    used.add(name);
    out.push({ path: `${name}/SKILL.md`, title: h.title, text: asSkill(h).replace(/^name: .*$/m, `name: ${name}`) });
  }
  return out;
}
