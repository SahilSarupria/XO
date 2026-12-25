/** X14: the starter XOs a workspace can add from the Library (`GET /workspaces/:id/library/starters`). */
import { arr, bool, num, obj, str } from './wire';

export interface StarterInput {
  readonly name: string;
  readonly type: string;
  readonly description: string;
  readonly enum?: readonly string[];
}

export interface StarterView {
  readonly id: string;
  readonly collection: string;
  readonly name: string;
  readonly version: string;
  readonly title: string;
  readonly domain: string;
  readonly description: string;
  readonly scope: readonly string[];
  readonly limitations: readonly string[];
  readonly review: { readonly status: string; readonly by: string; readonly signedOff: boolean };
  readonly sources: readonly { readonly title: string; readonly url?: string }[];
  readonly checklist: readonly string[];
  readonly knowledge: number;
  readonly decision: { readonly id: string; readonly description: string; readonly inputs: readonly StarterInput[] };
  readonly judgment?: { readonly name: string; readonly description: string };
  readonly benchmark: { readonly cases: number; readonly categories: readonly string[] };
  readonly packageId: string;
  readonly inRegistry: boolean;
  readonly installed: boolean;
}

export interface StarterCollectionView {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly starters: readonly StarterView[];
}

export interface StarterList {
  readonly collections: readonly StarterCollectionView[];
  readonly unavailable: readonly { readonly id: string; readonly why: string }[];
}

const strs = (v: unknown, at: string): string[] => arr(v ?? [], at).map((x, i) => str(x, `${at}[${i}]`));

function parseStarter(v: unknown, at: string): StarterView {
  const o = obj(v, at);
  const review = obj(o['review'], `${at}.review`);
  const decision = obj(o['decision'], `${at}.decision`);
  const bench = obj(o['benchmark'], `${at}.benchmark`);
  const judgment = o['judgment'] === undefined ? undefined : obj(o['judgment'], `${at}.judgment`);
  return {
    id: str(o['id'], `${at}.id`),
    collection: str(o['collection'], `${at}.collection`),
    name: str(o['name'], `${at}.name`),
    version: str(o['version'], `${at}.version`),
    title: str(o['title'], `${at}.title`),
    domain: str(o['domain'], `${at}.domain`),
    description: str(o['description'], `${at}.description`),
    scope: strs(o['scope'], `${at}.scope`),
    limitations: strs(o['limitations'], `${at}.limitations`),
    review: {
      status: str(review['status'], 'review.status'),
      by: str(review['by'], 'review.by'),
      signedOff: bool(review['signedOff'], 'review.signedOff'),
    },
    sources: arr(o['sources'] ?? [], `${at}.sources`).map((x, i) => {
      const s = obj(x, `${at}.sources[${i}]`);
      return {
        title: str(s['title'], 'title'),
        ...(typeof s['url'] === 'string' && s['url'].startsWith('https://') ? { url: s['url'] } : {}),
      };
    }),
    checklist: strs(o['checklist'], `${at}.checklist`),
    knowledge: num(obj(o['knowledge'], `${at}.knowledge`)['count'], `${at}.knowledge.count`),
    decision: {
      id: str(decision['id'], 'decision.id'),
      description: str(decision['description'], 'decision.description'),
      inputs: arr(decision['inputs'] ?? [], 'decision.inputs').map((x, i) => {
        const p = obj(x, `decision.inputs[${i}]`);
        return {
          name: str(p['name'], 'name'),
          type: str(p['type'], 'type'),
          description: str(p['description'], 'description'),
          ...(Array.isArray(p['enum']) ? { enum: strs(p['enum'], 'enum') } : {}),
        };
      }),
    },
    ...(judgment !== undefined
      ? { judgment: { name: str(judgment['name'], 'judgment.name'), description: str(judgment['description'], 'judgment.description') } }
      : {}),
    benchmark: { cases: num(bench['cases'], 'benchmark.cases'), categories: strs(bench['categories'], 'benchmark.categories') },
    packageId: str(o['packageId'], `${at}.packageId`),
    inRegistry: bool(o['inRegistry'], `${at}.inRegistry`),
    installed: bool(o['installed'], `${at}.installed`),
  };
}

export function parseStarters(v: unknown): StarterList {
  const b = obj(v, 'body');
  return {
    collections: arr(b['collections'] ?? [], 'collections').map((x, i) => {
      const c = obj(x, `collections[${i}]`);
      return {
        id: str(c['id'], 'id'),
        title: str(c['title'], 'title'),
        description: typeof c['description'] === 'string' ? c['description'] : '',
        starters: arr(c['starters'] ?? [], `collections[${i}].starters`).map((s, j) => parseStarter(s, `collections[${i}].starters[${j}]`)),
      };
    }),
    unavailable: arr(b['unavailable'] ?? [], 'unavailable').map((x, i) => {
      const u = obj(x, `unavailable[${i}]`);
      return { id: str(u['id'], 'id'), why: str(u['why'], 'why') };
    }),
  };
}

export function parseStarterAdded(v: unknown): { readonly packageId: string; readonly alreadyInRegistry: boolean } {
  const b = obj(v, 'body');
  return { packageId: str(obj(b['package'], 'package')['id'], 'package.id'), alreadyInRegistry: b['alreadyInRegistry'] === true };
}
