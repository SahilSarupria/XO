/**
 * X19 — what an XO is found by: the words of its structure, field by field (`capability-search.ts`). Read from its manifest, its
 * `metadata.json` and its components as packages lay them out (decision trees, knowledge graph nodes, test items, workflows);
 * a component in another shape, or unreadable, adds nothing rather than failing the search.
 */
import type { XoManifest, XoMetadata } from '@xo/types';
import type { SearchField, SearchProfile } from './capability-search.js';

export interface ProfileComponent {
  readonly kind: string;
  readonly data: Uint8Array;
}

const MAX_PER_FIELD = 2_000;

function parse(data: Uint8Array): unknown {
  const text = new TextDecoder().decode(data);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // JSON lines (reasoning traces and the like)
    const out: unknown[] = [];
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        return undefined;
      }
    }
    return out;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strs = (...vs: unknown[]): string[] => vs.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
/** An identifier as words: `renewal_eligibility` → "renewal eligibility". */
const idWords = (v: unknown): string[] => (typeof v === 'string' ? [v.replace(/[_\-.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')] : []);
const listOf = (v: unknown, key: string): unknown[] =>
  isObj(v) && Array.isArray(v[key]) ? (v[key] as unknown[]) : Array.isArray(v) ? v : [];

/** The words an XO is found by. */
export function profileOf(manifest: XoManifest, metadata?: XoMetadata, components: readonly ProfileComponent[] = []): SearchProfile {
  const fields: Partial<Record<SearchField, string[]>> = {};
  const add = (field: SearchField, values: readonly string[]) => {
    const list = (fields[field] ??= []);
    for (const v of values) if (list.length < MAX_PER_FIELD) list.push(v);
  };
  add('name', [...idWords(manifest.name)]);
  for (const c of manifest.capabilities ?? []) {
    add('capability', [...strs(c.name), ...idWords(c.id)]);
    add('capabilityDescription', strs(c.description));
  }
  if (metadata !== undefined) {
    add('domain', strs(metadata.domain));
    add('scope', strs(...metadata.scope));
    add('tags', strs(...(metadata.tags ?? [])));
    add('description', strs(metadata.description));
  }
  for (const c of components) {
    const v = parse(c.data);
    if (v === undefined) continue;
    switch (c.kind) {
      case 'decision_trees':
        for (const t of listOf(v, 'trees'))
          if (isObj(t)) {
            add('decision', [...strs(t['description'], t['title']), ...idWords(t['id'])]);
            for (const i of listOf(t, 'inputs')) if (isObj(i)) add('decision', strs(i['description']));
          }
        break;
      case 'knowledge_graph':
      case 'long_term_memory_graph':
        for (const n of listOf(v, 'nodes')) if (isObj(n)) add('knowledge', strs(n['label'], n['name'], n['title']));
        break;
      case 'benchmark_suite':
        for (const i of [...listOf(v, 'items'), ...listOf(v, 'tasks')]) if (isObj(i)) add('test', strs(i['category']));
        for (const cat of listOf(v, 'categories')) if (isObj(cat)) add('test', strs(cat['name'], cat['category']));
        break;
      case 'workflows':
        for (const w of listOf(v, 'workflows'))
          if (isObj(w)) add('workflow', [...strs(w['name'], w['title'], w['description']), ...idWords(w['id'])]);
        break;
      default:
        break;
    }
  }
  return { name: manifest.name, creatorDid: manifest.creatorDid, fields };
}
