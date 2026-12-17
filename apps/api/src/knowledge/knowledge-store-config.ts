/**
 * `XO_KNOWLEDGE_STORE` (+ `XO_KNOWLEDGE_DATABASE_URL`, `XO_KNOWLEDGE_DATABASE_POOL`): where the knowledge base lives. Invalid
 * configuration fails start-up. The API and the scheduler read it the same way, so both reach the same knowledge.
 */
export function knowledgeStoreConfig(env: Readonly<Record<string, string | undefined>>): {
  kind: 'sqlite' | 'postgres' | 'file';
  url?: string;
  poolSize?: number;
} {
  const v = (env['XO_KNOWLEDGE_STORE'] ?? '').trim();
  const kind = v === '' ? 'sqlite' : v;
  if (kind !== 'sqlite' && kind !== 'postgres' && kind !== 'file')
    throw new Error(`XO_KNOWLEDGE_STORE must be sqlite, postgres or file (got "${v}")`);
  if (kind === 'postgres') {
    const url = (env['XO_KNOWLEDGE_DATABASE_URL'] ?? '').trim();
    if (url === '') throw new Error('XO_KNOWLEDGE_DATABASE_URL is required with XO_KNOWLEDGE_STORE=postgres');
    // O3: connections per process; processes × this must stay under the database's max_connections
    const pool = (env['XO_KNOWLEDGE_DATABASE_POOL'] ?? '').trim();
    if (pool === '') return { kind, url };
    const poolSize = Number(pool);
    if (!Number.isInteger(poolSize) || poolSize < 1 || poolSize > 200)
      throw new Error(`XO_KNOWLEDGE_DATABASE_POOL must be a whole number from 1 to 200 (got "${pool}")`);
    return { kind, url, poolSize };
  }
  if (kind === 'file' && (env['NODE_ENV'] === 'production' || env['XO_ENV'] === 'production'))
    throw new Error('XO_KNOWLEDGE_STORE=file is for development; use sqlite or postgres in production');
  return { kind };
}
