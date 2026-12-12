/**
 * ADR 0093 — what Studio reads about attached applications and the organisation's kept versions. Never a key, an address or a
 * value: only names, versions, counts and what an upgrade would change.
 */
import { arr, obj, str } from './wire';

export interface ApplicationView {
  readonly applicationId: string;
  readonly integrationId: string;
  readonly name: string;
  readonly version: string;
  readonly system: string;
  readonly description?: string;
  readonly operations: readonly { readonly id: string; readonly label: string; readonly operationId?: string }[];
  readonly events: readonly string[];
  readonly entities: readonly string[];
  readonly subscriptions: number;
  readonly pending?: {
    readonly digest: string;
    readonly version: string;
    readonly added: readonly string[];
    readonly removed: readonly string[];
    readonly changed: readonly string[];
  };
}

const strs = (v: unknown, what: string): string[] => arr(v ?? [], what).map((x, i) => str(x, `${what}[${i}]`));

export function parseApplication(v: unknown): ApplicationView {
  const a = obj(v, 'application');
  const p = a['pending'] === undefined ? undefined : obj(a['pending'], 'pending');
  const d = p === undefined ? undefined : obj(p['diff'], 'diff');
  return {
    applicationId: str(a['applicationId'], 'applicationId'),
    integrationId: str(a['integrationId'], 'integrationId'),
    name: str(a['name'], 'name'),
    version: str(a['version'], 'version'),
    system: str(a['system'], 'system'),
    ...(typeof a['description'] === 'string' ? { description: a['description'] } : {}),
    operations: arr(a['operations'] ?? [], 'operations').map((x, i) => {
      const o = obj(x, `operations[${i}]`);
      return {
        id: str(o['id'], 'id'),
        label: str(o['label'], 'label'),
        ...(typeof o['operationId'] === 'string' ? { operationId: o['operationId'] } : {}),
      };
    }),
    events: arr(a['events'] ?? [], 'events').map((x, i) => str(obj(x, `events[${i}]`)['name'], 'name')),
    entities: arr(a['entities'] ?? [], 'entities').map((x, i) => str(obj(x, `entities[${i}]`)['name'], 'name')),
    subscriptions: arr(a['subscriptions'] ?? [], 'subscriptions').length,
    ...(p !== undefined && d !== undefined
      ? {
          pending: {
            digest: str(p['digest'], 'digest'),
            version: str(p['version'], 'version'),
            added: strs(d['added'], 'added'),
            removed: strs(d['removed'], 'removed'),
            changed: strs(d['changed'], 'changed'),
          },
        }
      : {}),
  };
}

export const parseApplications = (v: unknown): ApplicationView[] =>
  arr(obj(v, 'body')['applications'] ?? [], 'applications').map(parseApplication);

export function parseAttached(v: unknown): { readonly application: ApplicationView; readonly appKey: string } {
  const b = obj(v, 'body');
  return { application: parseApplication(b['application']), appKey: str(b['appKey'], 'appKey') };
}

export interface SnapshotView {
  readonly version: string;
  readonly createdAt: string;
  readonly signerDid: string;
  readonly contents: Readonly<Record<string, number>>;
}

export function parseSnapshot(v: unknown): SnapshotView {
  const s = obj(v, 'snapshot');
  const c = obj(s['contents'] ?? {}, 'contents');
  return {
    version: str(s['version'], 'version'),
    createdAt: str(s['createdAt'], 'createdAt'),
    signerDid: str(s['signerDid'], 'signerDid'),
    contents: Object.fromEntries(Object.entries(c).filter(([, n]) => typeof n === 'number')) as Record<string, number>,
  };
}
export const parseSnapshots = (v: unknown): SnapshotView[] => arr(obj(v, 'body')['snapshots'] ?? [], 'snapshots').map(parseSnapshot);
