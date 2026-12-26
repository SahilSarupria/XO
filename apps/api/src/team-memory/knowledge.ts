/** ADR 0121 — the team's memory as a place XO looks for an answer: a line is evidence with who wrote it, where it came from and when. */
import type { Evidence, KnowledgeCatalog, KnowledgePort, KnowledgeQuery, KnowledgeResult } from '@xo/intelligence';
import { nameOf } from '../know-how/service.js';
import { rank } from './lines.js';
import { doubtInWords, doubtsOf } from './doubt.js';
import { listFacts, listHowTos, type Fact, type Where } from './service.js';

const EXCERPT = 1000;
const FROM_WORDS = {
  claude: 'brought from Claude',
  chatgpt: 'brought from ChatGPT',
  file: 'brought from a file',
  assistant: 'suggested through an assistant',
  person: 'written here',
} as const;
export const whereFrom = (c: Where, f: Pick<Fact, 'from' | 'by' | 'at'>): string =>
  `${FROM_WORDS[f.from.kind]}${f.from.label !== undefined ? ` (${f.from.label})` : ''}, ${nameOf(c.workspace, f.by) !== undefined ? `kept by ${nameOf(c.workspace, f.by)!} ` : ''}on ${f.at.slice(0, 10)}`;

export class TeamMemoryKnowledgePort implements KnowledgePort {
  constructor(private readonly c: Where) {}

  async retrieve(q: KnowledgeQuery): Promise<KnowledgeResult> {
    if (q.scope !== undefined && q.scope.length > 0) return { status: 'ok', method: 'lexical', evidence: [] };
    const [facts, howTos] = [await listFacts(this.c), await listHowTos(this.c)];
    // a doubt that cannot be worked out just now does not keep the line back
    const doubts = await doubtsOf(this.c).catch(() => new Map<string, never>());
    const doubt = (f: Fact) => {
      const d = doubts.get(f.factId);
      return d === undefined ? '' : `; ${doubtInWords(d)}`;
    };
    const found = rank<Evidence>(
      q.query,
      [
        ...facts.map((f) => ({
          text: `${f.topic ?? ''} ${f.text}`,
          of: {
            id: `tm:${f.factId}`,
            sourceId: f.factId,
            sourceName: 'Team memory',
            sourceType: 'team-memory',
            excerpt: `${f.text.slice(0, 500)} (${whereFrom(this.c, f)}${doubt(f)})`.slice(0, EXCERPT),
            asOf: f.holds ?? f.at,
          } as Evidence,
        })),
        ...howTos.map((h) => ({
          text: `${h.title} ${h.when}`,
          of: {
            id: `ht:${h.howToId}`,
            sourceId: h.howToId,
            sourceName: `How we do it: ${h.title}`,
            sourceType: 'team-memory',
            excerpt: `${h.when}\n${h.body}`.slice(0, EXCERPT),
            asOf: h.at,
          } as Evidence,
        })),
      ],
      q.limit,
    );
    // a line that shares one common word with the question is no answer to it
    return { status: 'ok', method: 'lexical', evidence: found.filter((x) => x.score >= 0.3).map((x) => ({ ...x.of, score: x.score })) };
  }

  async describe(): Promise<KnowledgeCatalog> {
    const [facts, howTos] = [await listFacts(this.c), await listHowTos(this.c)];
    if (facts.length + howTos.length === 0) return { sources: [] };
    return {
      sources: [
        {
          name: 'Team memory',
          kind: 'what the team wrote down',
          detail: `${facts.length} line(s), ${howTos.length} way(s) of doing something`,
        },
      ],
      searchMethod: 'keyword matching',
    };
  }
}
