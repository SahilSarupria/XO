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
  /** C9: the contracts it defined itself, and whether a manager accepted each. */
  readonly contracts: readonly OwnContractView[];
  /** C9: how often XO looks for changes, in minutes. */
  readonly syncEveryMinutes: number;
  /** C9: false when XO could not reach it the last time it looked. */
  readonly reachable?: boolean;
  readonly syncedAt?: string;
  readonly pending?: {
    readonly digest: string;
    readonly version: string;
    readonly added: readonly string[];
    readonly removed: readonly string[];
    readonly changed: readonly string[];
    /** C9: its own contracts that the new version adds, removes or changes (a changed one is reviewed again). */
    readonly contracts: { readonly added: readonly string[]; readonly removed: readonly string[]; readonly changed: readonly string[] };
  };
}

export type ContractReview = 'proposed' | 'accepted' | 'rejected';

export interface OwnContractView {
  readonly name: string;
  readonly capability: string;
  readonly title: string;
  readonly sideEffect: 'none' | 'write' | 'irreversible';
  readonly digest: string;
  readonly review: ContractReview;
  readonly reviewedAt?: string;
}

const REVIEWS: readonly ContractReview[] = ['proposed', 'accepted', 'rejected'];
function parseOwnContract(v: unknown, at: string): OwnContractView {
  const c = obj(v, at);
  const review = str(c['review'], `${at}.review`) as ContractReview;
  const sideEffect = str(c['sideEffect'], `${at}.sideEffect`) as OwnContractView['sideEffect'];
  return {
    name: str(c['name'], `${at}.name`),
    capability: str(c['capability'], `${at}.capability`),
    title: str(c['title'], `${at}.title`),
    sideEffect: ['none', 'write', 'irreversible'].includes(sideEffect) ? sideEffect : 'write',
    digest: str(c['digest'], `${at}.digest`),
    review: REVIEWS.includes(review) ? review : 'proposed',
    ...(typeof c['reviewedAt'] === 'string' ? { reviewedAt: c['reviewedAt'] } : {}),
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
    contracts: arr(a['contracts'] ?? [], 'contracts').map((x, i) => parseOwnContract(x, `contracts[${i}]`)),
    syncEveryMinutes: typeof a['syncEveryMinutes'] === 'number' ? a['syncEveryMinutes'] : 60,
    ...(typeof a['reachable'] === 'boolean' ? { reachable: a['reachable'] } : {}),
    ...(typeof a['syncedAt'] === 'string' ? { syncedAt: a['syncedAt'] } : {}),
    ...(p !== undefined && d !== undefined
      ? {
          pending: {
            digest: str(p['digest'], 'digest'),
            version: str(p['version'], 'version'),
            added: strs(d['added'], 'added'),
            removed: strs(d['removed'], 'removed'),
            changed: strs(d['changed'], 'changed'),
            contracts: ((c) => ({
              added: strs(c['added'], 'contracts.added'),
              removed: strs(c['removed'], 'contracts.removed'),
              changed: strs(c['changed'], 'contracts.changed'),
            }))(d['contracts'] === undefined ? {} : obj(d['contracts'], 'diff.contracts')),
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
  /** ADR 0094: the earlier version with exactly the same content, when there is one. */
  readonly sameAs?: string;
  readonly publicKeyPem?: string;
  readonly contents: Readonly<Record<string, number>>;
}

export function parseSnapshot(v: unknown): SnapshotView {
  const s = obj(v, 'snapshot');
  const c = obj(s['contents'] ?? {}, 'contents');
  return {
    version: str(s['version'], 'version'),
    createdAt: str(s['createdAt'], 'createdAt'),
    signerDid: str(s['signerDid'], 'signerDid'),
    ...(typeof s['sameAs'] === 'string' ? { sameAs: s['sameAs'] } : {}),
    ...(typeof s['publicKeyPem'] === 'string' ? { publicKeyPem: s['publicKeyPem'] } : {}),
    contents: Object.fromEntries(Object.entries(c).filter(([, n]) => typeof n === 'number')) as Record<string, number>,
  };
}
export const parseSnapshots = (v: unknown): SnapshotView[] => arr(obj(v, 'body')['snapshots'] ?? [], 'snapshots').map(parseSnapshot);

// ---------------------------------------------------------------------------------------------------------------------------
// ADR 0094

/** C9: one of the application's own contracts in full, for a manager deciding whether to accept it. */
export interface OwnContractDetail extends OwnContractView {
  readonly reviewedBy?: string;
  readonly inputs: readonly { readonly name: string; readonly type: string; readonly required: boolean; readonly description: string }[];
  readonly outputs: readonly { readonly name: string; readonly type: string; readonly description: string }[];
  /** How XO checks a change happened, in words. */
  readonly checked: string;
  /** Whether it can be taken back, in words. */
  readonly undone: string;
  readonly approval: 'never' | 'per_run';
  readonly postconditions: readonly string[];
  /** The operations that do it. */
  readonly operations: readonly string[];
}

export interface ApplicationDetail {
  readonly contracts: readonly OwnContractDetail[];
  readonly operations: readonly { readonly id: string; readonly label: string; readonly checked: boolean }[];
  readonly waitingForCheck: readonly { readonly workflowId: string; readonly name: string }[];
  readonly needsRedesign: readonly { readonly workflowId: string; readonly name: string }[];
  readonly affects: readonly { readonly workflowId: string; readonly name: string }[];
  readonly entityMap: readonly { readonly entity: string; readonly list: string; readonly key?: string; readonly fields: number }[];
  readonly subscriptionList: readonly { readonly event: string; readonly workflowId: string }[];
}

const briefs = (v: unknown, at: string) =>
  arr(v ?? [], at).map((x, i) => {
    const o = obj(x, `${at}[${i}]`);
    return { workflowId: str(o['workflowId'], 'workflowId'), name: str(o['name'], 'name') };
  });

/** What an application's screen shows beyond its summary: checked operations, the workflows each change touches, the mapping. */
export function parseApplicationDetail(v: unknown): ApplicationDetail {
  const a = obj(v, 'application');
  const p = a['pending'] === undefined ? undefined : obj(a['pending'], 'pending');
  return {
    contracts: arr(a['contracts'] ?? [], 'contracts').map((x, i) => parseOwnContractDetail(x, `contracts[${i}]`)),
    operations: arr(a['operations'] ?? [], 'operations').map((x, i) => {
      const o = obj(x, `operations[${i}]`);
      return { id: str(o['id'], 'id'), label: str(o['label'], 'label'), checked: o['checked'] === true };
    }),
    waitingForCheck: briefs(a['waitingForCheck'], 'waitingForCheck'),
    needsRedesign: briefs(a['needsRedesign'], 'needsRedesign'),
    affects: p === undefined ? [] : briefs(p['affects'], 'pending.affects'),
    entityMap: arr(a['entityMap'] ?? [], 'entityMap').map((x, i) => {
      const m = obj(x, `entityMap[${i}]`);
      const k = m['key'] === undefined ? undefined : obj(m['key'], 'key');
      return {
        entity: str(m['entity'], 'entity'),
        list: str(m['list'], 'list'),
        ...(k !== undefined ? { key: str(k['column'], 'column') } : {}),
        fields: arr(m['fields'] ?? [], 'fields').length,
      };
    }),
    subscriptionList: arr(a['subscriptions'] ?? [], 'subscriptions').map((x, i) => {
      const s = obj(x, `subscriptions[${i}]`);
      return { event: str(s['event'], 'event'), workflowId: str(s['workflowId'], 'workflowId') };
    }),
  };
}

function parseOwnContractDetail(v: unknown, at: string): OwnContractDetail {
  const c = obj(v, at);
  const field = (x: unknown, i: number, what: string) => {
    const f = obj(x, `${at}.${what}[${i}]`);
    return {
      name: str(f['name'], 'name'),
      type: typeof f['type'] === 'string' ? f['type'] : 'string',
      required: f['required'] === true,
      description: typeof f['description'] === 'string' ? f['description'] : '',
    };
  };
  const v0 = c['verification'] === undefined ? {} : obj(c['verification'], `${at}.verification`);
  const r0 = c['reversibility'] === undefined ? {} : obj(c['reversibility'], `${at}.reversibility`);
  const checked =
    v0['kind'] === 'receipt'
      ? `XO checks the application’s answer says “${String(v0['field'])}”`
      : v0['kind'] === 'read_back'
        ? `XO reads it back afterwards${Array.isArray(v0['compare']) && v0['compare'].length > 0 ? ` and compares ${(v0['compare'] as unknown[]).map((k) => `“${String(k)}”`).join(', ')}` : ''}`
        : 'It only reads: nothing to check';
  const undone =
    r0['kind'] === 'reversible'
      ? 'It can be undone when a person cancels a run'
      : r0['kind'] === 'irreversible'
        ? 'It cannot be taken back'
        : r0['kind'] === 'changeable'
          ? 'It can be changed again, not undone by XO'
          : 'It changes nothing';
  return {
    ...parseOwnContract(v, at),
    ...(typeof c['reviewedBy'] === 'string' ? { reviewedBy: c['reviewedBy'] } : {}),
    inputs: arr(c['inputs'] ?? [], `${at}.inputs`).map((x, i) => field(x, i, 'inputs')),
    outputs: arr(c['outputs'] ?? [], `${at}.outputs`).map((x, i) => {
      const { required: _r, ...f } = field(x, i, 'outputs');
      return f;
    }),
    checked,
    undone,
    approval: c['approval'] === 'per_run' ? 'per_run' : 'never',
    postconditions: strs(c['postconditions'], `${at}.postconditions`),
    operations: strs(c['operations'], `${at}.operations`),
  };
}

export interface InstalledXoView {
  readonly name: string;
  readonly version: string;
  readonly safetyRules: number;
  readonly decisions: readonly {
    readonly decision: string;
    readonly title: string;
    readonly facts: readonly { readonly name: string; readonly type: string; readonly description: string }[];
    readonly answers: readonly string[];
  }[];
  readonly judgments: readonly {
    readonly judgment: string;
    readonly title: string;
    readonly facts: readonly { readonly name: string }[];
  }[];
  readonly workflows: readonly {
    readonly workflowId: string;
    readonly name: string;
    readonly approvedWith: string;
    readonly current: boolean;
  }[];
}

export function parseInstalledXos(v: unknown): InstalledXoView[] {
  return arr(obj(v, 'body')['xos'] ?? [], 'xos').map((x, i) => {
    const o = obj(x, `xos[${i}]`);
    return {
      name: str(o['name'], 'name'),
      version: str(o['version'], 'version'),
      safetyRules: Number(o['safetyRules'] ?? 0),
      decisions: arr(o['decisions'] ?? [], 'decisions').map((y, j) => {
        const d = obj(y, `decisions[${j}]`);
        return {
          decision: str(d['decision'], 'decision'),
          title: str(d['title'], 'title'),
          facts: arr(d['facts'] ?? [], 'facts').map((f, k) => {
            const ff = obj(f, `facts[${k}]`);
            return {
              name: str(ff['name'], 'name'),
              type: str(ff['type'], 'type'),
              description: str(ff['description'] ?? '', 'description'),
            };
          }),
          answers: strs(d['answers'], 'answers'),
        };
      }),
      judgments: arr(o['judgments'] ?? [], 'judgments').map((y, j) => {
        const d = obj(y, `judgments[${j}]`);
        return {
          judgment: str(d['judgment'], 'judgment'),
          title: str(d['title'], 'title'),
          facts: arr(d['facts'] ?? [], 'facts').map((f, k) => ({ name: str(obj(f, `facts[${k}]`)['name'], 'name') })),
        };
      }),
      workflows: arr(o['workflows'] ?? [], 'workflows').map((y, j) => {
        const w = obj(y, `workflows[${j}]`);
        return {
          workflowId: str(w['workflowId'], 'workflowId'),
          name: str(w['name'], 'name'),
          approvedWith: str(w['approvedWith'] ?? '', 'approvedWith'),
          current: w['current'] === true,
        };
      }),
    };
  });
}

export interface DecisionTryView {
  readonly results: readonly {
    readonly decision: string;
    readonly package: string;
    readonly version: string;
    readonly decided: boolean;
    readonly answer: Readonly<Record<string, string>>;
    readonly withheld?: string;
  }[];
  readonly agreement: readonly { readonly answer: string; readonly values: Readonly<Record<string, string>>; readonly agree: boolean }[];
}

const strMap = (v: unknown, at: string): Record<string, string> =>
  Object.fromEntries(Object.entries(obj(v ?? {}, at)).map(([k, x]) => [k, typeof x === 'string' ? x : String(x)]));

export function parseDecisionTry(v: unknown): DecisionTryView {
  const b = obj(v, 'body');
  return {
    results: arr(b['results'] ?? [], 'results').map((x, i) => {
      const r = obj(x, `results[${i}]`);
      return {
        decision: str(r['decision'], 'decision'),
        package: str(r['package'], 'package'),
        version: str(r['version'], 'version'),
        decided: r['decided'] === true,
        answer: strMap(r['answer'], 'answer'),
        ...(typeof r['withheld'] === 'string' ? { withheld: r['withheld'] } : {}),
      };
    }),
    agreement: arr(b['agreement'] ?? [], 'agreement').map((x, i) => {
      const a = obj(x, `agreement[${i}]`);
      return { answer: str(a['answer'], 'answer'), values: strMap(a['values'], 'values'), agree: a['agree'] === true };
    }),
  };
}

export interface PolicyView {
  readonly policyId: string;
  readonly name: string;
  /** V10: `prohibit` (XO does not do it) or `review` (a person checks it first). */
  readonly effect: 'prohibit' | 'review';
  /** V10: where it comes in the order rules are applied in (1 first); unordered rules come after. */
  readonly order?: number;
  readonly applies: { readonly kind: 'capability' | 'family' | 'any'; readonly id?: string };
  readonly when: string;
  readonly because: string;
  readonly from?: string;
  readonly until?: string;
  readonly statedAt: string;
  readonly basis: string;
}

export function parsePolicies(v: unknown): PolicyView[] {
  return arr(obj(v, 'body')['policies'] ?? [], 'policies').map((x, i) => {
    const p = obj(x, `policies[${i}]`);
    const a = obj(p['applies'] ?? {}, 'applies');
    const kind = a['kind'] === 'capability' || a['kind'] === 'family' ? a['kind'] : 'any';
    return {
      policyId: str(p['policyId'], 'policyId'),
      name: str(p['name'], 'name'),
      effect: p['effect'] === 'review' ? 'review' : 'prohibit',
      ...(typeof p['order'] === 'number' ? { order: p['order'] } : {}),
      applies: kind === 'any' ? { kind } : { kind, id: str(a['id'] ?? '', 'id') },
      when: str(p['when'], 'when'),
      because: str(p['because'], 'because'),
      ...(typeof p['from'] === 'string' ? { from: p['from'] } : {}),
      ...(typeof p['until'] === 'string' ? { until: p['until'] } : {}),
      statedAt: str(p['statedAt'] ?? '', 'statedAt'),
      basis: str(p['basis'] ?? '', 'basis'),
    };
  });
}

/** V10: two rules in force on some of the same days, over some of the same work, whose conditions one record can meet. */
export interface PolicyOverlapView {
  readonly policyIds: readonly [string, string];
  readonly names: readonly [string, string];
  readonly conditions: 'same' | 'may';
  readonly decidedBy: string;
  readonly inWords: string;
}
export interface RulesView {
  readonly policies: readonly PolicyView[];
  readonly overlaps: readonly PolicyOverlapView[];
}
export function parseRules(v: unknown): RulesView {
  const overlaps = arr(obj(v, 'body')['overlaps'] ?? [], 'overlaps').map((x, i) => {
    const o = obj(x, `overlaps[${i}]`);
    const ids = arr(o['policyIds'], `overlaps[${i}].policyIds`).map((y) => str(y, 'policyId'));
    const names = arr(o['names'], `overlaps[${i}].names`).map((y) => str(y, 'name'));
    return {
      policyIds: [ids[0] ?? '', ids[1] ?? ''] as const,
      names: [names[0] ?? '', names[1] ?? ''] as const,
      conditions: o['conditions'] === 'same' ? ('same' as const) : ('may' as const),
      decidedBy: str(o['decidedBy'], `overlaps[${i}].decidedBy`),
      inWords: str(o['inWords'], `overlaps[${i}].inWords`),
    };
  });
  return { policies: parsePolicies(v), overlaps };
}

export interface ImportOutcomeView {
  readonly name: string;
  readonly version: string;
  readonly signature: string;
  readonly fromThisWorkspace: boolean;
  readonly proposed: number;
  readonly alreadyHeld: number;
  readonly policiesProposed: number;
  readonly integrations: readonly string[];
  readonly applications: readonly string[];
  readonly packages: readonly string[];
}

export function parseImportOutcome(v: unknown): ImportOutcomeView {
  const i = obj(obj(v, 'body')['import'], 'import');
  const names = (x: unknown, at: string) =>
    arr(x ?? [], at).map((y, k) => {
      const o = obj(y, `${at}[${k}]`);
      return typeof o['version'] === 'string' && o['version'] !== '' ? `${str(o['name'], 'name')} ${o['version']}` : str(o['name'], 'name');
    });
  return {
    name: str(i['name'], 'name'),
    version: str(i['version'], 'version'),
    signature: str(i['signature'], 'signature'),
    fromThisWorkspace: i['fromThisWorkspace'] === true,
    proposed: Number(i['proposed'] ?? 0),
    alreadyHeld: Number(i['alreadyHeld'] ?? 0),
    policiesProposed: Number(obj(i['policies'] ?? {}, 'policies')['proposed'] ?? 0),
    integrations: names(i['integrations'], 'integrations'),
    applications: names(i['applications'], 'applications'),
    packages: names(i['packages'], 'packages'),
  };
}

/** RT8: past runs' decisions made again with what is known now. */
export interface WhatIfView {
  readonly since: string;
  readonly version?: { readonly name: string; readonly version: string };
  readonly totals: {
    readonly runs: number;
    readonly decisions: number;
    readonly same: number;
    readonly changed: number;
    readonly newlyWithheld: number;
    readonly noLongerWithheld: number;
  };
  readonly changes: readonly {
    readonly workflow: string;
    readonly runId: string;
    readonly at: string;
    readonly row: string;
    readonly step: string;
    readonly before: Readonly<Record<string, string>>;
    readonly after: Readonly<Record<string, string>>;
    readonly because: 'version' | 'rules' | 'both';
  }[];
  readonly more: number;
  readonly notReplayed: readonly { readonly workflow: string; readonly step: string; readonly rows: number; readonly why: string }[];
}
const record = (v: unknown, path: string): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(obj(v ?? {}, path)).map(([k, x]) => [k, String(x)]));
export function parseWhatIf(v: unknown): WhatIfView {
  const o = obj(v, 'body');
  const t = obj(o['totals'], 'totals');
  const n = (k: string) => (typeof t[k] === 'number' ? (t[k] as number) : 0);
  const ver = o['version'] !== undefined ? obj(o['version'], 'version') : undefined;
  return {
    since: str(o['since'], 'since'),
    ...(ver !== undefined ? { version: { name: str(ver['name'], 'version.name'), version: str(ver['version'], 'version.version') } } : {}),
    totals: {
      runs: n('runs'),
      decisions: n('decisions'),
      same: n('same'),
      changed: n('changed'),
      newlyWithheld: n('newlyWithheld'),
      noLongerWithheld: n('noLongerWithheld'),
    },
    changes: arr(o['changes'] ?? [], 'changes').map((x, i) => {
      const c = obj(x, `changes[${i}]`);
      const because = c['because'] === 'version' || c['because'] === 'both' ? c['because'] : 'rules';
      return {
        workflow: str(c['workflow'], 'workflow'),
        runId: str(c['runId'], 'runId'),
        at: str(c['at'], 'at'),
        row: str(c['row'], 'row'),
        step: str(c['step'], 'step'),
        before: record(c['before'], 'before'),
        after: record(c['after'], 'after'),
        because,
      };
    }),
    more: typeof o['more'] === 'number' ? o['more'] : 0,
    notReplayed: arr(o['notReplayed'] ?? [], 'notReplayed').map((x, i) => {
      const r = obj(x, `notReplayed[${i}]`);
      return {
        workflow: str(r['workflow'], 'workflow'),
        step: str(r['step'], 'step'),
        rows: typeof r['rows'] === 'number' ? r['rows'] : 0,
        why: str(r['why'], 'why'),
      };
    }),
  };
}
